"""Staff dashboard figures, needs-attention rules, weekly report, public summary and the weather strip."""
from __future__ import annotations

import httpx
from conftest import make_client, new_issue, staff_id

from app.providers import weather


def _walk(s, iid: str, sam: str) -> None:
    v = 1
    for to in ("acknowledged", "assigned", "in_progress", "resolved"):
        if to == "assigned":
            r = s.post(f"/api/v1/admin/issues/{iid}/assign", json={"staff_id": sam, "expected_version": v})
        else:
            r = s.post(f"/api/v1/admin/issues/{iid}/transition", json={"to": to, "expected_version": v})
        assert r.status_code == 200, r.text
        v = r.json()["version"]


def test_metrics_durations_need_enough_data():
    s = make_client("staff")
    m = s.get("/api/v1/admin/metrics").json()
    d = m["durations"]
    # Seed: seven tickets reached "acknowledged", three reached "resolved" (SAMP02, SAMP06, SAMP08), so the demo
    # already shows a median to resolve (it needs 3).
    assert d["acknowledge"]["sample_size"] == 7 and d["acknowledge"]["median_hours"] == 3.0
    assert d["resolve"]["sample_size"] == 3 and d["resolve"]["median_hours"] == 12.0
    assert d["resolve"]["min_sample"] == 3
    # Resolving one live ticket adds a fourth data point.
    a = make_client("resident_a")
    iss = new_issue(a)
    _walk(s, iss["id"], staff_id(s))
    d = s.get("/api/v1/admin/metrics").json()["durations"]
    assert d["resolve"]["sample_size"] == 4 and d["resolve"]["median_hours"] is not None
    assert m["by_category"]["roads"]["total"] == 3


def test_attention_rules_and_access():
    a, s = make_client("resident_a"), make_client("staff")
    assert a.get("/api/v1/admin/attention").status_code == 403
    assert make_client().get("/api/v1/admin/attention").status_code == 401
    iss = new_issue(a, category="accessibility", description="Sandwich board blocks the ramp at the corner store")
    body = s.get("/api/v1/admin/attention").json()
    assert {r["rule"] for r in body["rules"]} == {"unacknowledged", "high_priority", "accessibility", "stale"}
    row = next(x for x in body["items"] if x["id"] == iss["id"])
    assert {r["rule"] for r in row["reasons"]} == {"unacknowledged", "accessibility"}
    # Only open tickets are listed, and resolving removes the ticket.
    assert all(x["status"] not in ("resolved", "closed") for x in body["items"])
    _walk(s, iss["id"], staff_id(s))
    assert all(x["id"] != iss["id"] for x in s.get("/api/v1/admin/attention").json()["items"])


def test_weekly_report_staff_only_and_from_db():
    a, s = make_client("resident_a"), make_client("staff")
    assert a.get("/api/v1/admin/report").status_code == 403
    iss = new_issue(a)
    r = s.get("/api/v1/admin/report?days=7").json()
    assert r["period"]["days"] == 7
    assert sum(r["status_counts"].values()) == 10
    assert any(o["id"] == iss["id"] for o in r["open_items"])
    assert all(o["status"] not in ("resolved", "closed") for o in r["open_items"])
    assert r["in_period"]["new_reports"] >= 1
    assert "not sent to municipal authorities" in r["notice"]


def test_public_summary_is_aggregate_only():
    a = make_client("resident_a")
    new_issue(a)
    j = make_client().get("/api/v1/towns/st-jacobs/summary").json()
    assert j["reports"]["open"] == 7 and j["reports"]["resolved_or_closed"] == 3
    assert j["events_weekend"]["total"] == j["events_weekend"]["official"] + j["events_weekend"]["sample"]
    assert j["services"]["total"] >= j["services"]["verified_source"] > 0
    text = str(j)
    assert "lat" not in text and "description" not in text and "King Street" not in text


def _ok_transport(calls: list):
    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(req)
        return httpx.Response(200, json={"timezone": "America/Toronto", "current": {
            "time": "2026-11-28T14:15", "temperature_2m": -1.4, "apparent_temperature": -5.9, "weather_code": 71,
            "wind_speed_10m": 17.2, "precipitation": 0.1, "is_day": 1}})
    return httpx.MockTransport(handler)


def test_weather_live_cached_and_fixed_host():
    calls: list = []
    weather.set_transport(_ok_transport(calls))
    c = make_client()
    j = c.get("/api/v1/towns/st-jacobs/weather").json()
    assert j["status"] == "live" and j["condition"] == "Light snow" and j["temperature_c"] == -1.4
    assert j["observed_local"] == "2026-11-28T14:15" and j["source"]["name"] == "Open-Meteo"
    assert "not the fixed demo date" in j["label"]
    assert c.get("/api/v1/towns/st-jacobs/weather").json()["cached"] is True
    assert len(calls) == 1
    assert calls[0].url.host == "api.open-meteo.com" and "latitude=43.5395" in str(calls[0].url)


def test_weather_unavailable_and_stale_fallback(monkeypatch):
    # Default test transport answers 503: labelled unavailable, never invented.
    j = make_client().get("/api/v1/towns/st-jacobs/weather").json()
    assert j["status"] == "unavailable" and "unavailable" in j["reason"] and "temperature_c" not in j
    # A good reading followed by a failed refresh is served as stale.
    calls: list = []
    weather.set_transport(_ok_transport(calls))
    make_client().get("/api/v1/towns/st-jacobs/weather")
    monkeypatch.setattr(weather, "CACHE_SECONDS", 0)
    weather._transport = httpx.MockTransport(lambda r: httpx.Response(500))  # keep the cached reading
    j = make_client().get("/api/v1/towns/st-jacobs/weather").json()
    assert j["status"] == "stale" and j["temperature_c"] == -1.4 and "Refresh failed" in j["reason"]
