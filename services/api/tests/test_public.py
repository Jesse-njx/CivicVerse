from conftest import make_client


def test_health_ready_capabilities():
    c = make_client()
    assert c.get("/healthz").json() == {"status": "ok"}
    assert c.get("/readyz").status_code == 200
    cap = c.get("/api/v1/capabilities").json()
    assert cap["vision"]["available"] is False
    assert cap["ai"]["available"] is False  # disabled in tests
    assert "key" not in str(cap).lower() or "token_required" in str(cap)


def test_unpublished_never_leaks():
    c = make_client()
    ann = c.get("/api/v1/towns/st-jacobs/announcements").json()["items"]
    titles = [a["title"] for a in ann]
    assert any("Winter parking ban" in t for t in titles)
    assert not any("DRAFT" in t for t in titles)
    res = c.post("/api/v1/search", json={"town_id": "st-jacobs", "query": "internal staffing draft"}).json()
    assert not any("DRAFT" in r["title"] for r in res["results"])
    ans = c.post("/api/v1/ai/concierge", json={"town_id": "st-jacobs", "message": "internal staffing note"}).json()
    assert "staffing" not in ans["answer"].lower()


def test_public_records_carry_sources_and_no_pii():
    c = make_client()
    places = c.get("/api/v1/towns/st-jacobs/places").json()["items"]
    assert places and all(p["source"] and p["source"]["retrieved_at"] for p in places)
    lib = next(p for p in places if "St. Jacobs Library" in p["name"])
    assert lib["source"]["url"].startswith("https://www.woolwich.ca/")
    # no rating/live-status fields are invented
    assert "rating" not in lib and "open_now" not in lib
    # public heatmap only aggregates, never descriptions or exact points with low counts
    hm = c.get("/api/v1/towns/st-jacobs/issue-heatmap").json()
    assert all(cell["count"] >= 3 for cell in hm["cells"])
    assert "description" not in str(hm)


def test_event_timezone_and_ics():
    c = make_client()
    items = c.get("/api/v1/towns/st-jacobs/events?range=weekend").json()["items"]
    story = next(e for e in items if e["title"] == "Saturday family storytime")
    assert story["start_local"] == "2026-11-28T09:30:00-05:00"
    assert story["start_at"].startswith("2026-11-28T14:30:00")  # UTC
    assert story["is_sample"] is True
    ics = c.get(f"/api/v1/events/{story['id']}/calendar.ics")
    assert ics.status_code == 200 and "text/calendar" in ics.headers["content-type"]
    assert "DTSTART:20261128T143000Z" in ics.text and "SAMPLE" in ics.text
    cancelled = next(e for e in items if e["event_status"] == "cancelled")
    assert "STATUS:CANCELLED" in c.get(f"/api/v1/events/{cancelled['id']}/calendar.ics").text


def test_bad_datetime_and_bbox_rejected():
    c = make_client()
    assert c.get("/api/v1/towns/st-jacobs/events?from=2026-11-28T00:00").status_code == 422
    r = c.get("/api/v1/towns/st-jacobs/places?bbox=1,2,3")
    assert r.status_code == 422 and r.json()["code"] == "bad_bbox"
    assert r.headers["content-type"].startswith("application/problem+json")


def test_bbox_and_query_consistent():
    c = make_client()
    bbox = "-80.556,43.538,-80.552,43.541"
    inbox = c.get(f"/api/v1/towns/st-jacobs/places?bbox={bbox}").json()["items"]
    w, s, e, n = map(float, bbox.split(","))
    assert inbox and all(w <= p["location"]["lon"] <= e and s <= p["location"]["lat"] <= n for p in inbox)
    q = c.get(f"/api/v1/towns/st-jacobs/places?bbox={bbox}&q=library").json()["items"]
    assert {p["id"] for p in q} <= {p["id"] for p in inbox}
    assert any("Library" in p["name"] for p in q)


def test_etag_304():
    c = make_client()
    r = c.get("/api/v1/towns/st-jacobs/services")
    assert r.status_code == 200 and r.headers.get("etag")
    r2 = c.get("/api/v1/towns/st-jacobs/services", headers={"if-none-match": r.headers["etag"]})
    assert r2.status_code == 304


def test_near_sort_labels_straight_line():
    c = make_client()
    d = c.get("/api/v1/towns/st-jacobs/places?near=43.5392,-80.5546&include_businesses=false").json()
    assert "Straight-line" in d["distance_note"]
    dists = [p["distance_m"] for p in d["items"] if "distance_m" in p]
    assert dists == sorted(dists)


def test_unknown_town_404_problem():
    r = make_client().get("/api/v1/towns/nowhere")
    assert r.status_code == 404 and r.json()["code"] == "town_not_found" and r.json()["request_id"]
