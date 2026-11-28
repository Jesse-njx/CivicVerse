"""Private image uploads.

* JPEG / PNG / WebP only, verified by magic bytes (the client Content-Type is ignored).
* Size cap enforced while streaming; pixel cap checked from the header before decoding
  (decompression-bomb guard).
* Fully decoded and re-encoded with Pillow, which drops EXIF/GPS/XMP metadata. Orientation
  is applied first so the stripped image still displays upright.
* Stored under a random object key outside any web root; served only through an
  authenticated endpoint.
"""
from __future__ import annotations

import hashlib
import io
import uuid
from pathlib import Path

from PIL import Image, ImageOps

from ..config import get_settings
from ..errors import ApiError

MAGIC = {
    "image/jpeg": [b"\xff\xd8\xff"],
    "image/png": [b"\x89PNG\r\n\x1a\n"],
}


def sniff(head: bytes) -> str | None:
    for mime, sigs in MAGIC.items():
        if any(head.startswith(s) for s in sigs):
            return mime
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    return None


def process(data: bytes) -> tuple[bytes, str, int, int]:
    s = get_settings()
    if len(data) > s.max_upload_bytes:
        raise ApiError(413, "file_too_large", f"Images must be at most {s.max_upload_bytes // (1024 * 1024)} MB.")
    if len(data) < 16:
        raise ApiError(415, "unsupported_type", "Only JPEG, PNG or WebP images are accepted.")
    mime = sniff(data[:16])
    if mime is None:
        raise ApiError(415, "unsupported_type", "Only JPEG, PNG or WebP images are accepted.")
    Image.MAX_IMAGE_PIXELS = s.max_image_pixels
    try:
        with Image.open(io.BytesIO(data)) as probe:
            fmt = (probe.format or "").upper()
            w, h = probe.size
    except Image.DecompressionBombError as exc:
        raise ApiError(413, "too_many_pixels", "Image dimensions are too large.") from exc
    except Exception as exc:
        raise ApiError(415, "unreadable_image", "The image could not be read.") from exc
    if {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}.get(fmt) != mime:
        raise ApiError(415, "type_mismatch", "File content does not match an accepted image type.")
    if w * h > s.max_image_pixels or w < 8 or h < 8:
        raise ApiError(413, "too_many_pixels", "Image dimensions are outside the accepted range.")
    try:
        with Image.open(io.BytesIO(data)) as im:
            im.load()
            im = ImageOps.exif_transpose(im)
            has_alpha = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
            im = im.convert("RGBA" if has_alpha else "RGB")
            im.thumbnail((s.max_image_edge, s.max_image_edge))
            out = io.BytesIO()
            if has_alpha:
                im.save(out, format="PNG", optimize=True)  # no info/exif passed -> metadata dropped
                out_mime = "image/png"
            else:
                im.save(out, format="JPEG", quality=85, optimize=True)
                out_mime = "image/jpeg"
            return out.getvalue(), out_mime, im.width, im.height
    except Image.DecompressionBombError as exc:
        raise ApiError(413, "too_many_pixels", "Image dimensions are too large.") from exc
    except ApiError:
        raise
    except Exception as exc:
        raise ApiError(415, "unreadable_image", "The image could not be decoded.") from exc


def store(clean: bytes) -> tuple[str, str]:
    key = uuid.uuid4().hex
    d = Path(get_settings().upload_dir)
    d.mkdir(parents=True, exist_ok=True)
    (d / f"{key}.bin").write_bytes(clean)
    return key, hashlib.sha256(clean).hexdigest()


def path_for(object_key: str) -> Path:
    if not object_key.isalnum():
        raise ApiError(404, "not_found", "Attachment not found.")
    return Path(get_settings().upload_dir) / f"{object_key}.bin"
