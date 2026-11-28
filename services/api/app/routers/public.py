"""Public read API: only PUBLISHED records, each with source + updated_at. No private data."""
from __future__ import annotations

import datetime as dt
from pathlib import Path
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db, utcnow
from ..errors import ApiError
from ..models import Announcement, Business, Event, Issue, Place, Service, Source, Town
from ..providers import weather as weather_provider
from ..security.deps import get_town
from ..services import search as search_svc
from ..services.concierge import demo_weekend
from ..services.state_machine import OPEN_STATES
from .common import haversine_m, parse_bbox, public_json

router = APIRouter(prefix="/api/v1", tags=["public"])

PLACE_CATEGORIES = ["community", "library", "parks", "food_shops", "public_services", "transit", "accessibility"]
SERVICE_CATEGORIES = ["waste", "roads", "permits", "community_support", "library", "recreation", "accessibility",
                      "town_contacts"]


def _sources(db: Session, town_id: str) -> dict[str, Source]:
    return {s.id: s for s in db.scalars(select(Source).where(Source.town_id == town_id))}


def src_out(s: Source | None) -> dict | None:
    if s is None:
        return None
    return {"key": s.key, "title": s.title, "url": s.url, "publisher": s.publisher, "license": s.license,
            "retrieved_at": s.retrieved_at.isoformat(), "verification_status": s.verification_status}


def place_out(p: Place, srcs: dict[str, Source]) -> dict:
    return {"id": p.id, "name": p.name, "category": p.category, "description": p.description,
            "location": {"lat": p.lat, "lon": p.lon} if p.lat is not None else None,
            "address": p.address, "phone": p.phone, "website": p.website, "landmark": p.landmark,
            "accessibility": p.accessibility_json, "hours": p.hours_json, "photo": p.photo_json,
            "osm_id": p.osm_id, "source": src_out(srcs.get(p.source_id)), "updated_at": p.updated_at.isoformat()}


def service_out(s: Service, srcs: dict[str, Source], full: bool = True) -> dict:
    d = {"id": s.id, "title": s.title, "category": s.category, "summary": s.summary, "official_url": s.official_url,
         "locale": s.locale, "place_id": s.place_id, "source": src_out(srcs.get(s.source_id)),
         "updated_at": s.updated_at.isoformat(), "version": s.version}
    if full:
        d["body"] = s.body_json
        d["related_sources"] = [src_out(x) for x in srcs.values() if x.key in (s.body_json or {}).get("related_sources", [])]
    return d


def event_out(e: Event, srcs: dict[str, Source], places: dict[str, Place], tz: ZoneInfo) -> dict:
    v = places.get(e.venue_id) if e.venue_id else None
    return {"id": e.id, "title": e.title, "description": e.description, "kind": e.kind, "is_sample": e.kind == "sample",
            "category": e.category, "start_at": e.start_at.isoformat(), "end_at": e.end_at.isoformat() if e.end_at else None,
            "start_local": e.start_at.astimezone(tz).isoformat(), "end_local": e.end_at.astimezone(tz).isoformat() if e.end_at else None,
            "timezone": e.timezone, "organizer": e.organizer, "registration_url": e.registration_url,
            "event_status": e.event_status, "accessibility_note": e.accessibility_note,
            "venue": {"id": v.id, "name": v.name, "location": {"lat": v.lat, "lon": v.lon} if v.lat is not None else None,
                      "photo": v.photo_json} if v else None,
            "source": src_out(srcs.get(e.source_id)), "updated_at": e.updated_at.isoformat()}


@router.get("/towns/{slug}")
def town_info(slug: str, request: Request, db: Session = Depends(get_db)):
    t = get_town(db, slug)
    w_start, w_end, today = demo_weekend(t)
    tz = ZoneInfo(t.timezone)
    counts = {
        "places": db.scalar(select(func.count()).select_from(Place).where(Place.town_id == t.id, Place.status == "published")),
        "services": db.scalar(select(func.count()).select_from(Service).where(Service.town_id == t.id, Service.status == "published")),
        "events": db.scalar(select(func.count()).select_from(Event).where(Event.town_id == t.id, Event.status == "published")),
    }
    return public_json(request, {
        "id": t.id, "slug": t.slug, "name": t.name, "parent_municipality": t.parent_municipality, "timezone": t.timezone,
        "bounds": t.bounds, "center": t.center, "branding": t.branding_json, "is_demo_workspace": t.is_demo_workspace,
        "demo_notice": "Demo portal - not sent to municipal authorities. Not an official Township of Woolwich service.",
        "demo_calendar": {"today": today.isoformat(), "weekend_start": w_start.astimezone(tz).date().isoformat(),
                          "weekend_end": w_end.astimezone(tz).date().isoformat(),
                          "note": "Sample events use a fixed demo calendar so the demo is repeatable."},
        "counts": counts, "place_categories": PLACE_CATEGORIES, "service_categories": SERVICE_CATEGORIES,
    })


@router.get("/towns/{slug}/basemap.geojson")
def basemap(slug: str, db: Session = Depends(get_db)):
    get_town(db, slug)
    path = Path(get_settings().fixtures_dir) / "geo" / "st-jacobs-base.geojson"
    return FileResponse(path, media_type="application/geo+json", headers={"Cache-Control": "public, max-age=3600"})


@router.get("/towns/{slug}/places")
def list_places(slug: str, request: Request, bbox: str | None = None, categories: str | None = None,
                q: str | None = Query(default=None, max_length=120), near: str | None = None,
                limit: int = Query(default=100, ge=1, le=300), include_businesses: bool = True,
                db: Session = Depends(get_db)):
    t = get_town(db, slug)
    srcs = _sources(db, t.id)
    stmt = select(Place).where(Place.town_id == t.id, Place.status == "published")
    cats = [c for c in (categories or "").split(",") if c]
    if bbox is not None:
        b = parse_bbox(bbox)
        if b is None:
            raise ApiError(422, "bad_bbox", "bbox must be 'west,south,east,north' in degrees.")
        stmt = stmt.where(Place.lon >= b[0], Place.lat >= b[1], Place.lon <= b[2], Place.lat <= b[3])
    rows = db.scalars(stmt.order_by(Place.landmark.desc(), Place.name)).all()
    if not include_businesses:
        biz = set(db.scalars(select(Business.place_id).where(Business.town_id == t.id)))
        rows = [p for p in rows if p.id not in biz]
    if cats:
        want = set(cats)
        rows = [p for p in rows if p.category in want or ("accessibility" in want and p.accessibility_json)]
    if q:
        hits = search_svc.search(db, t.id, q, types=["place", "business"], limit=50)
        ids = {h["record_id"] for h in hits}
        biz_map = dict(db.execute(select(Business.id, Business.place_id).where(Business.id.in_(ids))).all())
        ids |= set(biz_map.values())
        order = {rid: i for i, rid in enumerate([biz_map.get(h["record_id"], h["record_id"]) for h in hits])}
        rows = sorted([p for p in rows if p.id in ids], key=lambda p: order.get(p.id, 999))
    items = [place_out(p, srcs) for p in rows]
    distance_note = None
    if near:
        try:
            lat, lon = (float(x) for x in near.split(","))
        except ValueError as exc:
            raise ApiError(422, "bad_near", "near must be 'lat,lon'.") from exc
        for it in items:
            if it["location"]:
                it["distance_m"] = round(haversine_m(lat, lon, it["location"]["lat"], it["location"]["lon"]))
        items.sort(key=lambda it: it.get("distance_m", 1e12))
        distance_note = "Straight-line distance (Haversine, approximate). Not a walking or driving time."
    return public_json(request, {"items": items[:limit], "next_cursor": None, "distance_note": distance_note,
                                 "geo_engine": "haversine+bbox (approximate, no PostGIS)"})


@router.get("/places/{place_id}")
def get_place(place_id: str, request: Request, db: Session = Depends(get_db)):
    p = db.get(Place, place_id)
    if p is None or p.status != "published":
        raise ApiError(404, "not_found", "Place not found.")
    srcs = _sources(db, p.town_id)
    data = place_out(p, srcs)
    tz = ZoneInfo(db.get(Town, p.town_id).timezone)
    evs = db.scalars(select(Event).where(Event.venue_id == p.id, Event.status == "published").order_by(Event.start_at)).all()
    data["events"] = [event_out(e, srcs, {p.id: p}, tz) for e in evs]
    data["services"] = [service_out(s, srcs, full=False) for s in
                        db.scalars(select(Service).where(Service.place_id == p.id, Service.status == "published"))]
    return public_json(request, data)


@router.get("/towns/{slug}/services")
def list_services(slug: str, request: Request, category: str | None = None,
                  q: str | None = Query(default=None, max_length=200), locale: str = "en",
                  db: Session = Depends(get_db)):
    t = get_town(db, slug)
    srcs = _sources(db, t.id)
    stmt = select(Service).where(Service.town_id == t.id, Service.status == "published")
    if category:
        stmt = stmt.where(Service.category == category)
    rows = db.scalars(stmt.order_by(Service.category, Service.title)).all()
    if q:
        hits = search_svc.search(db, t.id, q, types=["service"], limit=30)
        order = {h["record_id"]: i for i, h in enumerate(hits)}
        rows = sorted([s for s in rows if s.id in order], key=lambda s: order[s.id])
    # Service text is English-only (official wording); locale only affects UI chrome.
    return public_json(request, {"items": [service_out(s, srcs, full=False) for s in rows], "next_cursor": None,
                                 "content_locale": "en",
                                 "locale_note": None if locale == "en" else "Service text is available in English only; the official text prevails."})


@router.get("/services/{service_id}")
def get_service(service_id: str, request: Request, db: Session = Depends(get_db)):
    s = db.get(Service, service_id)
    if s is None or s.status != "published":
        raise ApiError(404, "not_found", "Service not found.")
    return public_json(request, service_out(s, _sources(db, s.town_id)))


def _range(t: Town, name: str | None) -> tuple[dt.datetime | None, dt.datetime | None]:
    tz = ZoneInfo(t.timezone)
    w_start, w_end, today = demo_weekend(t)
    if name == "today":
        s = dt.datetime.combine(today, dt.time(0, 0), tz)
        return s.astimezone(dt.UTC), (s + dt.timedelta(days=1)).astimezone(dt.UTC)
    if name == "weekend":
        return w_start, w_end
    if name == "upcoming":
        return dt.datetime.combine(today, dt.time(0, 0), tz).astimezone(dt.UTC), None
    return None, None


def _parse_dt(v: str | None, field: str) -> dt.datetime | None:
    if not v:
        return None
    try:
        d = dt.datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ApiError(422, "bad_datetime", f"{field} must be ISO 8601.") from exc
    if d.tzinfo is None:
        raise ApiError(422, "bad_datetime", f"{field} must include a timezone offset.")
    return d


@router.get("/towns/{slug}/events")
def list_events(slug: str, request: Request, from_: str | None = Query(default=None, alias="from"),
                to: str | None = None, category: str | None = None, range: str | None = None,
                db: Session = Depends(get_db)):
    t = get_town(db, slug)
    srcs = _sources(db, t.id)
    start, end = _range(t, range)
    start = _parse_dt(from_, "from") or start
    end = _parse_dt(to, "to") or end
    stmt = select(Event).where(Event.town_id == t.id, Event.status == "published")
    if start:
        stmt = stmt.where(Event.start_at >= start)
    if end:
        stmt = stmt.where(Event.start_at <= end)
    if category:
        stmt = stmt.where(Event.category == category)
    rows = db.scalars(stmt.order_by(Event.start_at, Event.title)).all()
    places = {p.id: p for p in db.scalars(select(Place).where(Place.id.in_([e.venue_id for e in rows if e.venue_id])))}
    tz = ZoneInfo(t.timezone)
    return public_json(request, {"items": [event_out(e, srcs, places, tz) for e in rows], "next_cursor": None,
                                 "timezone": t.timezone})


@router.get("/events/{event_id}")
def get_event(event_id: str, request: Request, db: Session = Depends(get_db)):
    e = db.get(Event, event_id)
    if e is None or e.status != "published":
        raise ApiError(404, "not_found", "Event not found.")
    t = db.get(Town, e.town_id)
    places = {e.venue_id: db.get(Place, e.venue_id)} if e.venue_id else {}
    return public_json(request, event_out(e, _sources(db, t.id), places, ZoneInfo(t.timezone)))


def _ics_escape(s: str) -> str:
    return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


@router.get("/events/{event_id}/calendar.ics")
def event_ics(event_id: str, db: Session = Depends(get_db)):
    e = db.get(Event, event_id)
    if e is None or e.status != "published":
        raise ApiError(404, "not_found", "Event not found.")
    v = db.get(Place, e.venue_id) if e.venue_id else None
    fmt = "%Y%m%dT%H%M%SZ"
    title = ("[SAMPLE - fictional] " if e.kind == "sample" else "") + e.title
    if e.event_status == "cancelled":
        title = "CANCELLED: " + title
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CivicVerse demo//EN", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
             f"UID:{e.id}@civicverse.demo", f"DTSTAMP:{e.updated_at.astimezone(dt.UTC):{fmt}}",
             f"DTSTART:{e.start_at.astimezone(dt.UTC):{fmt}}"]
    if e.end_at:
        lines.append(f"DTEND:{e.end_at.astimezone(dt.UTC):{fmt}}")
    lines += [f"SUMMARY:{_ics_escape(title)}", f"DESCRIPTION:{_ics_escape(e.description)}",
              f"STATUS:{'CANCELLED' if e.event_status == 'cancelled' else 'CONFIRMED'}"]
    if v:
        lines.append(f"LOCATION:{_ics_escape(v.name + (', ' + v.address if v.address else ''))}")
    if e.registration_url:
        lines.append(f"URL:{e.registration_url}")
    lines += ["END:VEVENT", "END:VCALENDAR"]
    return Response("\r\n".join(lines) + "\r\n", media_type="text/calendar; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="event-{e.id[:8]}.ics"'})


@router.get("/towns/{slug}/businesses")
def list_businesses(slug: str, request: Request, category: str | None = None,
                    q: str | None = Query(default=None, max_length=120), db: Session = Depends(get_db)):
    t = get_town(db, slug)
    srcs = _sources(db, t.id)
    stmt = select(Business, Place).join(Place, Place.id == Business.place_id).where(
        Business.town_id == t.id, Business.status == "published", Place.status == "published")
    if category:
        stmt = stmt.where(Business.category == category)
    rows = db.execute(stmt.order_by(Place.name)).all()
    if q:
        hits = {h["record_id"] for h in search_svc.search(db, t.id, q, types=["business"], limit=50)}
        rows = [r for r in rows if r[0].id in hits]
    items = [dict(place_out(p, srcs), id=b.id, place_id=p.id, business_category=b.category) for b, p in rows]
    return public_json(request, {"items": items, "next_cursor": None,
                                 "ranking": "Alphabetical. No paid placement.",
                                 "note": "Community-mapped OpenStreetMap data; no ratings, bookings or payments."})


@router.get("/towns/{slug}/announcements")
def list_announcements(slug: str, request: Request, db: Session = Depends(get_db)):
    t = get_town(db, slug)
    srcs = _sources(db, t.id)
    rows = db.scalars(select(Announcement).where(Announcement.town_id == t.id, Announcement.status == "published")
                      .order_by(Announcement.severity.desc(), Announcement.title)).all()
    return public_json(request, {"items": [
        {"id": a.id, "title": a.title, "body": a.body, "severity": a.severity,
         "starts_at": a.starts_at.isoformat() if a.starts_at else None,
         "expires_at": a.expires_at.isoformat() if a.expires_at else None,
         "is_sample": (srcs.get(a.source_id).verification_status == "sample") if srcs.get(a.source_id) else False,
         "source": src_out(srcs.get(a.source_id)), "updated_at": a.updated_at.isoformat()} for a in rows],
        "next_cursor": None})


@router.get("/towns/{slug}/sources")
def list_sources(slug: str, request: Request, db: Session = Depends(get_db)):
    t = get_town(db, slug)
    return public_json(request, {"items": [src_out(s) | {"last_check_at": s.last_check_at.isoformat() if s.last_check_at else None,
                                                         "last_check_result": s.last_check_result}
                                           for s in db.scalars(select(Source).where(Source.town_id == t.id).order_by(Source.key))]})


@router.get("/towns/{slug}/issue-heatmap")
def public_heatmap(slug: str, request: Request, db: Session = Depends(get_db)):
    """Anonymous aggregate of OPEN issues on a ~220 m grid. Cells with fewer than 3 reports are hidden."""
    t = get_town(db, slug)
    cell = 0.002
    rows = db.execute(select(Issue.lat, Issue.lon).where(Issue.town_id == t.id, Issue.status.in_(OPEN_STATES))).all()
    grid: dict[tuple[int, int], int] = {}
    for lat, lon in rows:
        k = (int(lat // cell), int(lon // cell))
        grid[k] = grid.get(k, 0) + 1
    cells = [{"lat": (a + 0.5) * cell, "lon": (b + 0.5) * cell, "count": c} for (a, b), c in grid.items() if c >= 3]
    return public_json(request, {"cells": cells, "cell_deg": cell, "k_min": 3, "generated_at": utcnow().isoformat()},
                       max_age=30)


@router.get("/towns/{slug}/summary")
def town_summary(slug: str, request: Request, db: Session = Depends(get_db)):
    """Public home-screen figures. Ticket numbers are town-wide aggregates only: no locations, no text."""
    t = get_town(db, slug)
    n_open = db.scalar(select(func.count()).select_from(Issue).where(Issue.town_id == t.id,
                                                                    Issue.status.in_(OPEN_STATES))) or 0
    n_done = db.scalar(select(func.count()).select_from(Issue).where(Issue.town_id == t.id,
                                                                    Issue.status.in_(["resolved", "closed"]))) or 0

    def events(name: str) -> dict:
        start, end = _range(t, name)
        rows = db.execute(select(Event.kind, func.count()).where(Event.town_id == t.id, Event.status == "published",
                                                                 Event.start_at >= start, Event.start_at <= end)
                          .group_by(Event.kind)).all()
        d = dict(rows)
        return {"total": sum(d.values()), "official": d.get("listed_official", 0), "sample": d.get("sample", 0)}

    srcs = _sources(db, t.id)
    svc = db.scalars(select(Service).where(Service.town_id == t.id, Service.status == "published")).all()
    verified = sum(1 for x in svc if srcs.get(x.source_id) and srcs[x.source_id].verification_status == "verified")
    return public_json(request, {
        "reports": {"open": n_open, "resolved_or_closed": n_done,
                    "note": "Town-wide counts from the demo database, including seeded sample tickets."},
        "events_today": events("today"), "events_weekend": events("weekend"),
        "services": {"total": len(svc), "verified_source": verified},
        "demo_today": t.demo_calendar_date, "generated_at": utcnow().isoformat(),
    }, max_age=15)


@router.get("/towns/{slug}/weather")
def town_weather(slug: str, db: Session = Depends(get_db)):
    """Current conditions in the town right now (Open-Meteo, cached on the server)."""
    t = get_town(db, slug)
    lon, lat = t.center[0], t.center[1]
    data = weather_provider.current(lat, lon, t.timezone)
    return JSONResponse(data, headers={"Cache-Control": "public, max-age=60"})
