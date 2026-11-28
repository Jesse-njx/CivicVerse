import uuid

from conftest import make_client, new_issue, staff_id
from sqlalchemy import select

from app.db import session_factory
from app.models import AuditLog, Issue, IssueTransition, Notification, Town, TownMembership, User


def test_auth_required_and_csrf_and_origin():
    anon = make_client()
    r = anon.post("/api/v1/issues", json={})
    assert r.status_code in (401, 422)
    assert anon.get("/api/v1/me/issues").status_code == 401
    a = make_client("resident_a")
    tok = a.headers.pop("x-csrf-token")
    r = a.post("/api/v1/issues", json={"town_id": "st-jacobs", "description": "x" * 20, "category": "roads",
                                       "location": {"lat": 43.54, "lon": -80.553}, "consent_ack": True})
    assert r.status_code == 403 and r.json()["code"] == "csrf_failed"
    a.headers["x-csrf-token"] = tok
    r = a.post("/api/v1/issues", headers={"origin": "https://evil.example"},
               json={"town_id": "st-jacobs", "description": "x" * 20, "category": "roads",
                     "location": {"lat": 43.54, "lon": -80.553}, "consent_ack": True})
    assert r.status_code == 403 and r.json()["code"] == "bad_origin"


def test_session_cookie_flags_and_logout():
    c = make_client()
    r = c.post("/api/v1/auth/demo-login", json={"persona": "resident_a"})
    sc = r.headers.get_list("set-cookie")
    sess = next(x for x in sc if x.startswith("cv_session="))
    assert "HttpOnly" in sess and "SameSite=lax" in sess.replace("Lax", "lax")
    c.headers["x-csrf-token"] = c.cookies.get("cv_csrf")
    # only the hash is stored
    token = c.cookies.get("cv_session")
    db = session_factory()()
    from app.models import AuthSession
    assert db.scalar(select(AuthSession).where(AuthSession.token_hash == token)) is None
    db.close()
    assert c.post("/api/v1/auth/logout").status_code == 200
    c.cookies.set("cv_session", token)
    assert c.get("/api/v1/me/issues").status_code == 401


def test_role_cannot_be_invented():
    r = make_client().post("/api/v1/auth/demo-login", json={"persona": "superadmin"})
    assert r.status_code == 422


def test_full_ticket_loop_with_ai_disabled_and_consistency():
    a, s = make_client("resident_a"), make_client("staff")
    iss = new_issue(a)
    assert iss["status"] == "submitted" and iss["public_ref"].startswith("SJ-") and iss["version"] == 1
    # staff sees it
    assert any(i["id"] == iss["id"] for i in s.get("/api/v1/admin/issues").json()["items"])
    sam = staff_id(s)
    r = s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "acknowledged", "expected_version": 1})
    assert r.status_code == 200 and r.json()["version"] == 2
    r = s.post(f"/api/v1/admin/issues/{iss['id']}/assign", json={"staff_id": sam, "expected_version": 2})
    assert r.status_code == 200 and r.json()["status"] == "assigned"
    for to, v in (("in_progress", 3), ("resolved", 4), ("closed", 5)):
        r = s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": to, "expected_version": v})
        assert r.status_code == 200, r.text
    mine = a.get(f"/api/v1/issues/{iss['id']}").json()
    assert mine["status"] == "closed" and mine["version"] == 6
    tl = a.get(f"/api/v1/issues/{iss['id']}/timeline").json()["items"]
    assert [t["new_state"] for t in tl] == ["submitted", "acknowledged", "assigned", "in_progress", "resolved", "closed"]
    notes = a.get("/api/v1/me/notifications").json()["items"]
    assert len([n for n in notes if n["issue_id"] == iss["id"]]) == 6  # submitted + 5 staff changes
    db = session_factory()()
    n_tr = len(db.scalars(select(IssueTransition).where(IssueTransition.issue_id == iss["id"])).all())
    n_audit = len(db.scalars(select(AuditLog).where(AuditLog.resource_id == iss["id"], AuditLog.result == "ok")).all())
    assert n_tr == 6 and n_audit == 6
    db.close()
    # staff can view the audit record for the demo
    au = s.get(f"/api/v1/admin/issues/{iss['id']}/audit").json()
    assert [x["action"] for x in au["audit"]][:3] == ["issue.create", "issue.transition.acknowledged", "issue.assign"]


def test_idor_between_residents():
    a, b = make_client("resident_a"), make_client("resident_b")
    iss = new_issue(a)
    assert b.get(f"/api/v1/issues/{iss['id']}").status_code == 404
    assert b.get(f"/api/v1/issues/{iss['id']}/timeline").status_code == 404
    assert b.patch(f"/api/v1/issues/{iss['id']}/description", json={"addition": "hijack", "expected_version": 1}).status_code == 404
    assert all(i["id"] != iss["id"] for i in b.get("/api/v1/me/issues").json()["items"])
    # B cannot read A's notifications
    nid = a.get("/api/v1/me/notifications").json()["items"][0]["id"]
    assert b.post(f"/api/v1/me/notifications/{nid}/read").status_code == 404
    # residents cannot use staff endpoints
    assert b.get("/api/v1/admin/issues").status_code == 403
    assert b.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "acknowledged", "expected_version": 1}).status_code == 403
    assert a.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "acknowledged", "expected_version": 1}).status_code == 403


def test_illegal_transitions_and_reason_rules():
    a, s = make_client("resident_a"), make_client("staff")
    iss = new_issue(a)
    for bad in ("in_progress", "resolved"):
        r = s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": bad, "expected_version": 1})
        assert r.status_code == 409 and r.json()["code"] == "illegal_transition"
        assert r.json()["allowed"] == ["acknowledged", "closed"]
    r = s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "assigned", "expected_version": 1})
    assert r.status_code == 422 and r.json()["code"] == "use_assign"
    r = s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "closed", "expected_version": 1})
    assert r.status_code == 422 and r.json()["code"] == "reason_required"
    r = s.post(f"/api/v1/admin/issues/{iss['id']}/assign", json={"staff_id": staff_id(s), "expected_version": 1})
    assert r.status_code == 409  # must acknowledge first
    # denied attempts are audited
    db = session_factory()()
    assert db.scalars(select(AuditLog).where(AuditLog.resource_id == iss["id"], AuditLog.result == "denied")).first()
    db.close()


def test_version_conflict_409_and_idempotency():
    a, s1, s2 = make_client("resident_a"), make_client("staff"), make_client("staff_parks")
    iss = new_issue(a)
    r1 = s1.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "acknowledged", "expected_version": 1})
    assert r1.status_code == 200
    r2 = s2.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "acknowledged", "expected_version": 1})
    assert r2.status_code in (409,) and r2.json()["code"] in ("version_conflict", "illegal_transition")
    r3 = s2.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "closed", "reason": "dup", "expected_version": 1})
    assert r3.status_code == 409 and r3.json()["code"] == "version_conflict" and r3.json()["current_version"] == 2
    # Idempotency-Key: same body replays, different body conflicts
    key = str(uuid.uuid4())
    body = {"town_id": "st-jacobs", "description": "Overflowing bin at the park entrance gate", "category": "waste",
            "location": {"lat": 43.542, "lon": -80.5533}, "consent_ack": True}
    x = a.post("/api/v1/issues", json=body, headers={"idempotency-key": key})
    y = a.post("/api/v1/issues", json=body, headers={"idempotency-key": key})
    assert x.status_code == 201 and y.json()["id"] == x.json()["id"]
    z = a.post("/api/v1/issues", json=dict(body, category="parks"), headers={"idempotency-key": key})
    assert z.status_code == 409 and z.json()["code"] == "idempotency_conflict"


def test_owner_can_add_details_only_in_editable_states():
    a, s = make_client("resident_a"), make_client("staff")
    iss = new_issue(a)
    r = a.patch(f"/api/v1/issues/{iss['id']}/description", json={"addition": "It is the second pole.", "expected_version": 1})
    assert r.status_code == 200 and "second pole" in r.json()["description"] and r.json()["version"] == 2
    s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "acknowledged", "expected_version": 2})
    s.post(f"/api/v1/admin/issues/{iss['id']}/assign", json={"staff_id": staff_id(s), "expected_version": 3})
    r = a.patch(f"/api/v1/issues/{iss['id']}/description", json={"addition": "more", "expected_version": 4})
    assert r.status_code == 409 and r.json()["code"] == "not_editable"


def test_reopen_rule():
    a, s = make_client("resident_a"), make_client("staff")
    iss = new_issue(a)
    v = 1
    s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "acknowledged", "expected_version": v})
    v += 1
    s.post(f"/api/v1/admin/issues/{iss['id']}/assign", json={"staff_id": staff_id(s), "expected_version": v})
    v += 1
    s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "in_progress", "expected_version": v})
    v += 1
    s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "resolved", "expected_version": v})
    v += 1
    r = s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "acknowledged", "expected_version": v})
    assert r.status_code == 422 and r.json()["code"] == "reason_required"
    r = s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "acknowledged", "reason": "Light failed again",
                                                                    "expected_version": v})
    assert r.status_code == 200 and r.json()["status"] == "acknowledged" and r.json()["assigned_staff"] is None


def test_input_validation():
    a = make_client("resident_a")
    base = {"town_id": "st-jacobs", "description": "Broken bench in the park near the swings", "category": "parks",
            "location": {"lat": 43.54, "lon": -80.553}, "consent_ack": True}
    assert a.post("/api/v1/issues", json=dict(base, category="admin")).status_code == 422
    assert a.post("/api/v1/issues", json=dict(base, location={"lat": 45.0, "lon": -75.0})).json()["code"] == "out_of_bounds"
    assert a.post("/api/v1/issues", json=dict(base, consent_ack=False)).json()["code"] == "consent_required"
    assert a.post("/api/v1/issues", json=dict(base, description="<b></b>          ")).status_code == 422
    r = a.post("/api/v1/issues", json=dict(base, description="<script>alert(1)</script>Bench is broken in half"))
    assert r.status_code == 201
    assert "<script>" not in a.get(f"/api/v1/issues/{r.json()['id']}").json()["description"]
    assert a.post("/api/v1/issues", json=dict(base, description="x" * 2001)).status_code == 422


def test_staff_cannot_cross_town():
    db = session_factory()()
    other = Town(slug="test-elsewhere", name="Elsewhere (test)", bounds=[0, 0, 1, 1], center=[0.5, 0.5],
                 branding_json={}, is_demo_workspace=False)
    db.add(other)
    db.flush()
    outsider = User(display_name="Outsider staff (test)", persona=None, is_demo=True)
    db.add(outsider)
    db.flush()
    db.add(TownMembership(user_id=outsider.id, town_id=other.id, role="staff"))
    db.commit()
    from app.security import sessions
    token, csrf, _ = sessions.create_session(db, outsider.id)
    db.commit()
    db.close()
    a = make_client("resident_a")
    iss = new_issue(a)
    o = make_client()
    o.cookies.set("cv_session", token)
    o.cookies.set("cv_csrf", csrf)
    o.headers["x-csrf-token"] = csrf
    assert o.get("/api/v1/admin/issues?town_id=st-jacobs").status_code == 403
    assert o.get(f"/api/v1/issues/{iss['id']}").status_code == 404
    assert o.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "acknowledged", "expected_version": 1}).status_code == 403
    # and St. Jacobs staff cannot be assigned an issue by passing a foreign user
    s = make_client("staff")
    s.post(f"/api/v1/admin/issues/{iss['id']}/transition", json={"to": "acknowledged", "expected_version": 1})
    r = s.post(f"/api/v1/admin/issues/{iss['id']}/assign", json={"staff_id": outsider_id(), "expected_version": 2})
    assert r.status_code == 422 and r.json()["code"] == "bad_assignee"
    db = session_factory()()
    db.query(TownMembership).filter(TownMembership.town_id == other.id).delete()
    db.query(Town).filter(Town.id == other.id).delete()
    db.commit()
    db.close()


def outsider_id() -> str:
    db = session_factory()()
    try:
        return db.scalar(select(User.id).where(User.display_name == "Outsider staff (test)"))
    finally:
        db.close()


def test_notification_rows_owner_only():
    a = make_client("resident_a")
    new_issue(a)
    db = session_factory()()
    a_id = db.scalar(select(User.id).where(User.persona == "resident_a"))
    rows = db.scalars(select(Notification)).all()
    issues = {i.id: i.owner_id for i in db.scalars(select(Issue))}
    assert all(issues[n.issue_id] == n.user_id for n in rows)
    assert any(n.user_id == a_id for n in rows)
    db.close()
