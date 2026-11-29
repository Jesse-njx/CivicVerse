from conftest import make_client, new_issue


def test_only_admin_can_publish_content():
    r_, s, adm = make_client("resident_a"), make_client("staff"), make_client("admin")
    body = {"title": "Test notice about a test", "body": "This is a test announcement body.", "severity": "info"}
    assert r_.post("/api/v1/admin/content/announcements", json=body).status_code == 403
    assert s.post("/api/v1/admin/content/announcements", json=body).status_code == 403
    r = adm.post("/api/v1/admin/content/announcements", json=body)
    assert r.status_code == 201 and r.json()["status"] == "draft"
    item = r.json()
    pub = make_client()
    assert all(a["id"] != item["id"] for a in pub.get("/api/v1/towns/st-jacobs/announcements").json()["items"])
    # resident/staff cannot publish an existing draft
    for c in (r_, s):
        assert c.post(f"/api/v1/admin/content/announcements/{item['id']}/publish",
                      json={"action": "publish", "expected_version": 1, "confirm": True}).status_code == 403
    # admin must confirm after preview
    r = adm.post(f"/api/v1/admin/content/announcements/{item['id']}/publish", json={"action": "publish", "expected_version": 1})
    assert r.status_code == 422 and r.json()["code"] == "confirmation_required"
    r = adm.post(f"/api/v1/admin/content/announcements/{item['id']}/publish",
                 json={"action": "publish", "expected_version": 1, "confirm": True})
    assert r.status_code == 200 and r.json()["status"] == "published"
    assert any(a["id"] == item["id"] for a in pub.get("/api/v1/towns/st-jacobs/announcements").json()["items"])
    hits = pub.post("/api/v1/search", json={"town_id": "st-jacobs", "query": "test announcement"}).json()["results"]
    assert any(h["record_id"] == item["id"] for h in hits)
    r = adm.post(f"/api/v1/admin/content/announcements/{item['id']}/publish",
                 json={"action": "archive", "expected_version": 1, "confirm": True})
    assert r.status_code == 409


def test_metrics_and_heatmap_staff_only():
    a, s = make_client("resident_a"), make_client("staff")
    new_issue(a)
    assert a.get("/api/v1/admin/metrics").status_code == 403
    m = s.get("/api/v1/admin/metrics").json()
    assert m["status_counts"]["submitted"] >= 1 and sum(m["status_counts"].values()) >= 8
    assert s.get("/api/v1/admin/heatmap").json()["cells"]
    assert make_client().get("/api/v1/admin/heatmap").status_code == 401


def test_demo_reset_only_demo_workspace_and_privileged():
    a, s = make_client("resident_a"), make_client("staff")
    new_issue(a)
    assert a.post("/api/v1/demo/reset").status_code == 403
    assert make_client().post("/api/v1/demo/reset").status_code == 401
    r = s.post("/api/v1/demo/reset")
    assert r.status_code == 200
    # only Resident A's seeded sample tickets are left
    assert [i for i in a.get("/api/v1/me/issues").json()["items"] if not i["public_ref"].startswith("SJ-SAMP")] == []
    ids1 = sorted(i["id"] for i in s.get("/api/v1/admin/issues").json()["items"])
    s.post("/api/v1/demo/reset")
    ids2 = sorted(i["id"] for i in s.get("/api/v1/admin/issues").json()["items"])
    assert ids1 == ids2 and len(ids1) == 9  # deterministic seeded sample tickets


def test_import_job_rejects_non_allowlisted_and_is_admin_only():
    s, adm = make_client("staff"), make_client("admin")
    assert s.post("/api/v1/admin/imports", json={"source_key": "official-pages"}).status_code == 403
    assert adm.post("/api/v1/admin/imports", json={"source_key": "http://169.254.169.254/"}).status_code == 422
    from app.providers.data import MunicipalOpenDataProvider as P
    assert not P.allowed("http://www.woolwich.ca/")
    assert not P.allowed("https://169.254.169.254/latest/meta-data")
    assert not P.allowed("https://www.woolwich.ca.evil.com/")
    assert P.allowed("https://www.woolwich.ca/learn-about/report-it/")
