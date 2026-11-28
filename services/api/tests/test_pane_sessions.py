"""Live demo view: per-pane demo sessions in one browser profile (one cookie jar).

Each pane has its own HttpOnly session cookie and its own CSRF cookie. The pane name only selects which
cookie pair is read; the server validates the session like any other, and additionally requires the stored
scope to match the pane, a demo user, and DEMO_MODE.
"""
from __future__ import annotations

from conftest import ORIGIN, new_issue
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import get_settings
from app.db import session_factory
from app.main import app
from app.models import AuthSession, User
from app.security import sessions

ISSUE = {"town_id": "st-jacobs", "description": "Street light out on King Street North near the bakery",
         "category": "lighting", "location": {"lat": 43.5395, "lon": -80.5533}, "consent_ack": True}


def jar() -> TestClient:
    """One cookie jar = one browser profile."""
    return TestClient(app, headers={"origin": ORIGIN})


def pane_login(c: TestClient, pane: str, persona: str) -> str:
    r = c.post("/api/v1/auth/demo-login", json={"persona": persona}, headers={"x-cv-pane": pane})
    assert r.status_code == 200, r.text
    return c.cookies.get(f"cv_csrf__{pane}")


def as_pane(pane: str, csrf: str | None = None) -> dict:
    h = {"x-cv-pane": pane}
    if csrf:
        h["x-csrf-token"] = csrf
    return h


def test_two_panes_in_one_profile_keep_separate_sessions():
    c = jar()
    # A normal (main) sign-in in the same profile must survive the pane sign-ins.
    r = c.post("/api/v1/auth/demo-login", json={"persona": "resident_b"})
    assert r.status_code == 200
    left_csrf = pane_login(c, "left", "resident_a")
    right_csrf = pane_login(c, "right", "staff")
    assert left_csrf and right_csrf and left_csrf != right_csrf

    sc_names = {k for k in c.cookies.keys()}
    assert {"cv_session", "cv_session__left", "cv_session__right", "cv_csrf__left", "cv_csrf__right"} <= sc_names

    assert c.get("/api/v1/auth/session").json()["user"]["persona"] == "resident_b"
    assert c.get("/api/v1/auth/session", headers=as_pane("left")).json()["user"]["persona"] == "resident_a"
    assert c.get("/api/v1/auth/session", headers=as_pane("right")).json()["user"]["persona"] == "staff"
    # EventSource / <img> cannot send headers, so safe GETs may name the pane in the query string.
    assert c.get("/api/v1/auth/session?pane=right").json()["user"]["persona"] == "staff"

    # The full loop works pane-to-pane: resident (left) files, staff (right) acknowledges.
    r = c.post("/api/v1/issues", json=ISSUE, headers=as_pane("left", left_csrf))
    assert r.status_code == 201, r.text
    iid = r.json()["id"]
    r = c.post(f"/api/v1/admin/issues/{iid}/transition", json={"to": "acknowledged", "expected_version": 1},
               headers=as_pane("right", right_csrf))
    assert r.status_code == 200 and r.json()["status"] == "acknowledged"
    assert c.get(f"/api/v1/issues/{iid}", headers=as_pane("left")).json()["status"] == "acknowledged"


def test_pane_cookie_flags():
    c = jar()
    r = c.post("/api/v1/auth/demo-login", json={"persona": "staff"}, headers={"x-cv-pane": "right"})
    cookies = r.headers.get_list("set-cookie")
    sess = next(x for x in cookies if x.startswith("cv_session__right="))
    csrf = next(x for x in cookies if x.startswith("cv_csrf__right="))
    assert "HttpOnly" in sess and "samesite=lax" in sess.lower()
    assert "HttpOnly" not in csrf and "samesite=strict" in csrf.lower()
    # The main cookies are not touched by a pane sign-in.
    assert not any(x.startswith(("cv_session=", "cv_csrf=")) for x in cookies)


def test_pane_requests_need_the_pane_csrf_token():
    c = jar()
    left_csrf = pane_login(c, "left", "resident_a")
    right_csrf = pane_login(c, "right", "resident_b")
    # No token, the other pane's token, or a made-up token: all rejected.
    for tok in (None, right_csrf, "forged"):
        r = c.post("/api/v1/issues", json=ISSUE, headers=as_pane("left", tok))
        assert r.status_code == 403 and r.json()["code"] == "csrf_failed", tok
    assert c.post("/api/v1/issues", json=ISSUE, headers=as_pane("left", left_csrf)).status_code == 201
    # Origin is still checked for pane requests.
    r = c.post("/api/v1/issues", json=ISSUE, headers={**as_pane("left", left_csrf), "origin": "https://evil.example"})
    assert r.status_code == 403 and r.json()["code"] == "bad_origin"


def test_unsafe_requests_cannot_select_a_pane_by_query_string():
    c = jar()
    left_csrf = pane_login(c, "left", "resident_a")
    # Without the header, ?pane= is ignored for POST: there is no main session, so this is unauthenticated.
    r = c.post("/api/v1/issues?pane=left", json=ISSUE, headers={"x-csrf-token": left_csrf})
    assert r.status_code in (401, 403)


def test_scope_mismatch_is_rejected_both_ways():
    c = jar()
    pane_login(c, "left", "resident_a")
    pane_token = c.cookies.get("cv_session__left")
    r = c.post("/api/v1/auth/demo-login", json={"persona": "resident_b"})
    main_token = c.cookies.get("cv_session")

    # A pane token placed in the main cookie is not a valid main session.
    x = jar()
    x.cookies.set("cv_session", pane_token)
    assert x.get("/api/v1/auth/session").json()["authenticated"] is False
    # A main token placed in a pane cookie is not a valid pane session.
    y = jar()
    y.cookies.set("cv_session__left", main_token)
    assert y.get("/api/v1/auth/session", headers=as_pane("left")).json()["authenticated"] is False
    # And a left-pane token is not valid for the right pane.
    z = jar()
    z.cookies.set("cv_session__right", pane_token)
    assert z.get("/api/v1/auth/session", headers=as_pane("right")).json()["authenticated"] is False
    assert r.status_code == 200


def test_unknown_pane_name_is_rejected():
    c = jar()
    r = c.post("/api/v1/auth/demo-login", json={"persona": "staff"}, headers={"x-cv-pane": "evil"})
    assert r.status_code == 400 and r.json()["code"] == "bad_pane"
    assert c.get("/api/v1/auth/session?pane=../x").status_code == 400


def test_pane_sessions_require_demo_mode_and_demo_user():
    c = jar()
    pane_login(c, "left", "staff")
    s = get_settings()
    s.demo_mode = False
    try:
        assert c.get("/api/v1/auth/session", headers=as_pane("left")).status_code == 403
        r = c.post("/api/v1/auth/demo-login", json={"persona": "staff"}, headers={"x-cv-pane": "left"})
        assert r.status_code == 403
    finally:
        s.demo_mode = True
    # A pane session for a non-demo user is never accepted, even with a valid token.
    db = session_factory()()
    real = User(display_name="Non-demo user (test)", persona=None, is_demo=False)
    db.add(real)
    db.flush()
    token, _, _ = sessions.create_session(db, real.id, scope="pane:left")
    db.commit()
    rid = real.id
    db.close()
    x = jar()
    x.cookies.set("cv_session__left", token)
    assert x.get("/api/v1/auth/session", headers=as_pane("left")).json()["authenticated"] is False
    db = session_factory()()
    db.query(AuthSession).filter(AuthSession.user_id == rid).delete()
    db.query(User).filter(User.id == rid).delete()
    db.commit()
    db.close()


def test_pane_logout_only_ends_that_pane():
    c = jar()
    left_csrf = pane_login(c, "left", "resident_a")
    pane_login(c, "right", "staff")
    assert c.post("/api/v1/auth/logout", headers=as_pane("left", left_csrf)).status_code == 200
    assert c.get("/api/v1/auth/session", headers=as_pane("left")).json()["authenticated"] is False
    assert c.get("/api/v1/auth/session", headers=as_pane("right")).json()["user"]["persona"] == "staff"
    db = session_factory()()
    scopes = {s.scope for s in db.scalars(select(AuthSession).where(AuthSession.revoked_at.is_(None)))}
    db.close()
    assert "pane:right" in scopes


def test_idor_still_enforced_between_resident_panes():
    c = jar()
    left_csrf = pane_login(c, "left", "resident_a")
    pane_login(c, "right", "resident_b")
    r = c.post("/api/v1/issues", json=ISSUE, headers=as_pane("left", left_csrf))
    iid = r.json()["id"]
    assert c.get(f"/api/v1/issues/{iid}", headers=as_pane("right")).status_code == 404
    assert c.get(f"/api/v1/issues/{iid}?pane=right").status_code == 404
    assert all(i["id"] != iid for i in c.get("/api/v1/me/issues", headers=as_pane("right")).json()["items"])
    # Resident pane cannot reach staff endpoints.
    assert c.get("/api/v1/admin/issues", headers=as_pane("left")).status_code == 403


def test_main_session_helpers_unchanged(client):
    a = client("resident_a")
    assert new_issue(a)["status"] == "submitted"
