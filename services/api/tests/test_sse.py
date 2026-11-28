"""SSE tests against a real uvicorn server (TestClient cannot stream infinite responses reliably)."""
import json
import socket
import threading
import time

import httpx
import pytest
import uvicorn
from conftest import ORIGIN

from app.main import app


@pytest.fixture(scope="module")
def server():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    cfg = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    srv = uvicorn.Server(cfg)
    t = threading.Thread(target=srv.run, daemon=True)
    t.start()
    for _ in range(100):
        if srv.started:
            break
        time.sleep(0.05)
    yield f"http://127.0.0.1:{port}"
    srv.should_exit = True
    t.join(timeout=5)


def login(base, persona):
    c = httpx.Client(base_url=base, headers={"origin": ORIGIN}, timeout=10)
    c.post("/api/v1/auth/demo-login", json={"persona": persona}).raise_for_status()
    c.headers["x-csrf-token"] = c.cookies.get("cv_csrf")
    return c


def collect(client, out: list, stop: threading.Event, headers=None):
    with client.stream("GET", "/api/v1/me/events", headers=headers or {}, timeout=20) as r:
        out.append(("status", r.status_code))
        buf = ""
        for chunk in r.iter_text():
            buf += chunk
            while "\n\n" in buf:
                block, buf = buf.split("\n\n", 1)
                data = [ln[6:] for ln in block.splitlines() if ln.startswith("data: ")]
                eid = [ln[4:] for ln in block.splitlines() if ln.startswith("id: ")]
                if data:
                    out.append(("event", json.loads(data[0]), eid[0] if eid else None))
            if stop.is_set():
                return


def wait_for(pred, timeout=8):
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.05)
    return False


def test_sse_routes_only_to_owner_and_staff(server):
    a, b, s = login(server, "resident_a"), login(server, "resident_b"), login(server, "staff")
    ea, eb, es, stop = [], [], [], threading.Event()
    for c, out in ((a, ea), (b, eb), (s, es)):
        threading.Thread(target=collect, args=(c, out, stop), daemon=True).start()
    assert wait_for(lambda: all(any(e[0] == "event" and e[1]["type"] == "hello" for e in x) for x in (ea, eb, es)))
    r = a.post("/api/v1/issues", json={"town_id": "st-jacobs", "description": "Streetlight out by the theatre door",
                                       "category": "lighting", "location": {"lat": 43.5395, "lon": -80.5544},
                                       "consent_ack": True})
    iid = r.json()["id"]
    assert wait_for(lambda: any(e[0] == "event" and e[1].get("kind") == "issue_created" for e in es))
    s.post(f"/api/v1/admin/issues/{iid}/transition", json={"to": "acknowledged", "expected_version": 1}).raise_for_status()
    assert wait_for(lambda: any(e[0] == "event" and e[1].get("status") == "acknowledged" and e[1]["type"] == "notification"
                                for e in ea))
    time.sleep(0.3)
    assert not any(e[0] == "event" and e[1].get("issue_id") == iid for e in eb)  # B never sees A's events
    # payloads carry no description/photos
    assert all("description" not in json.dumps(e[1]) for e in ea if e[0] == "event")
    stop.set()


def test_sse_requires_auth_and_replays_after_last_event_id(server):
    anon = httpx.Client(base_url=server, timeout=5)
    assert anon.get("/api/v1/me/events").status_code == 401
    a, s = login(server, "resident_a"), login(server, "staff")
    r = a.post("/api/v1/issues", json={"town_id": "st-jacobs", "description": "Pothole at the corner of Front St",
                                       "category": "roads", "location": {"lat": 43.539, "lon": -80.5536}, "consent_ack": True})
    iid = r.json()["id"]
    first = a.get("/api/v1/me/notifications").json()["items"][0]["id"]
    s.post(f"/api/v1/admin/issues/{iid}/transition", json={"to": "acknowledged", "expected_version": 1}).raise_for_status()
    out, stop = [], threading.Event()
    threading.Thread(target=collect, args=(a, out, stop, {"Last-Event-ID": first}), daemon=True).start()
    assert wait_for(lambda: any(e[0] == "event" and e[1].get("replayed") and e[1].get("status") == "acknowledged" for e in out))
    stop.set()
