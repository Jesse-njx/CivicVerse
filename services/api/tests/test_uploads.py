import io
import struct
import zlib

from conftest import make_client, new_issue
from PIL import Image


def _jpeg_with_gps() -> bytes:
    im = Image.new("RGB", (64, 48), (200, 120, 40))
    exif = Image.Exif()
    exif[0x010F] = "TestCamMaker"  # Make
    exif[0x0110] = "SecretPhoneModel"
    gps = {1: "N", 2: (43.0, 32.0, 20.0), 3: "W", 4: (80.0, 33.0, 10.0)}
    exif[0x8825] = gps
    buf = io.BytesIO()
    im.save(buf, format="JPEG", exif=exif.tobytes())
    return buf.getvalue()


def _png_bomb_header(w: int, h: int) -> bytes:
    """A tiny PNG whose header claims enormous dimensions (decompression-bomb shape)."""
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(b"\x00" * 64)) + chunk(b"IEND", b"")


def up(c, data, name="x.jpg", ctype="image/jpeg"):
    return c.post("/api/v1/issues/attachments", files={"file": (name, data, ctype)})


def test_exif_is_stripped_and_attachment_private():
    a, b, s = make_client("resident_a"), make_client("resident_b"), make_client("staff")
    raw = _jpeg_with_gps()
    assert b"SecretPhoneModel" in raw
    r = up(a, raw)
    assert r.status_code == 201, r.text
    att = r.json()
    assert att["redaction_status"] == "exif_stripped"
    got = a.get(att["url"])
    assert got.status_code == 200 and got.headers["cache-control"].startswith("private")
    assert b"SecretPhoneModel" not in got.content and b"Exif" not in got.content
    assert not Image.open(io.BytesIO(got.content)).getexif()
    # B cannot fetch A's unlinked upload; anonymous cannot either; staff cannot see an unlinked draft upload
    assert b.get(att["url"]).status_code == 404
    assert make_client().get(att["url"]).status_code == 401
    assert s.get(att["url"]).status_code == 404
    # B cannot attach A's upload to B's issue
    r = b.post("/api/v1/issues", json={"town_id": "st-jacobs", "description": "Pothole on Front Street by the shop",
                                       "category": "roads", "location": {"lat": 43.539, "lon": -80.5536},
                                       "attachment_ids": [att["id"]], "consent_ack": True})
    assert r.status_code == 422 and r.json()["code"] == "bad_attachment"
    iss = new_issue(a, attachment_ids=[att["id"]])
    assert s.get(att["url"]).status_code == 200  # authorised staff, once linked
    assert b.get(att["url"]).status_code == 404
    assert a.get(f"/api/v1/issues/{iss['id']}").json()["attachments"][0]["id"] == att["id"]


def test_rejects_wrong_types_and_spoofing():
    a = make_client("resident_a")
    assert up(a, b"GIF89a" + b"\x00" * 100, "x.gif", "image/gif").status_code == 415
    assert up(a, b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', "x.svg", "image/svg+xml").status_code == 415
    assert up(a, b"<html><body>hi</body></html>" * 3, "x.jpg", "image/jpeg").status_code == 415
    # JPEG magic but garbage body
    r = up(a, b"\xff\xd8\xff\xe0" + b"\x00" * 200)
    assert r.status_code == 415
    # PNG content uploaded with a .jpg name/content-type is judged by bytes, and re-encoded
    buf = io.BytesIO()
    Image.new("RGB", (32, 32), "blue").save(buf, "PNG")
    r = up(a, buf.getvalue(), "fake.jpg", "image/jpeg")
    assert r.status_code == 201 and r.json()["mime"] == "image/jpeg"


def test_size_and_pixel_limits():
    a = make_client("resident_a")
    big = b"\xff\xd8\xff" + b"\x00" * (8 * 1024 * 1024 + 10)
    assert up(a, big).status_code == 413
    r = up(a, _png_bomb_header(30000, 30000), "bomb.png", "image/png")
    assert r.status_code == 413 and r.json()["code"] == "too_many_pixels"


def test_upload_requires_login():
    assert up(make_client(), _jpeg_with_gps()).status_code == 401
