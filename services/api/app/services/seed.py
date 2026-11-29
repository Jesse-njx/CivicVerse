"""Idempotent, deterministic seed for the St. Jacobs demo workspace.

* All IDs are uuid5-derived from stable keys, so every fresh start and every Reset Demo yields
  identical records (no dependence on insertion order or wall-clock time).
* Re-running upserts fixture content and never drops schema.
* reset_demo() only touches the town flagged is_demo_workspace.
"""
from __future__ import annotations

import datetime as dt
import json
import uuid
from pathlib import Path
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import (
    Announcement,
    AuditLog,
    Business,
    Event,
    IdempotencyRecord,
    ImportRun,
    Issue,
    IssueAttachment,
    IssueTransition,
    Job,
    JobEvent,
    Notification,
    Place,
    Service,
    Source,
    Town,
    TownMembership,
    User,
)
from . import search as search_svc
from . import uploads

NS = uuid.UUID("6f1c2d1e-8a8b-4c39-9a51-0c1a2b3c4d5e")
TOWN_SLUG = "st-jacobs"
TZ = ZoneInfo("America/Toronto")


def sid(kind: str, key: str) -> str:
    return str(uuid.uuid5(NS, f"{kind}:{key}"))


PERSONAS = [
    ("resident_a", "Alex (sample resident A)", "resident"),
    ("resident_b", "Blair (sample resident B)", "resident"),
    ("staff", "Sam (sample staff - Operations)", "staff"),
    ("staff_parks", "Pat (sample staff - Parks)", "staff"),
    ("admin", "Avery (sample admin)", "admin"),
]

BUSINESS_FOOD = {"restaurant", "cafe", "ice_cream", "bakery", "butcher", "confectionery"}
BUSINESS_SKIP_AMENITY = {"library", "theatre", "place_of_worship", "school", "fire_station", "post_office",
                         "public_building", "social_facility", "public_bookcase", "bench"}


def _fixtures() -> Path:
    return Path(get_settings().fixtures_dir)


def _load(name: str):
    return json.loads((_fixtures() / "st-jacobs" / name).read_text())


def _local(s: str | None) -> dt.datetime | None:
    if not s:
        return None
    return dt.datetime.fromisoformat(s).replace(tzinfo=TZ).astimezone(dt.UTC)


def _upsert(db: Session, model, id_: str, **fields):
    obj = db.get(model, id_)
    if obj is None:
        obj = model(id=id_, **fields)
        db.add(obj)
    else:
        for k, v in fields.items():
            setattr(obj, k, v)
    return obj


SEED_TIME = dt.datetime(2026, 11, 28, 6, 30, tzinfo=dt.UTC)


def seed(db: Session) -> dict:
    town_id = sid("town", TOWN_SLUG)
    town = _upsert(db, Town, town_id, slug=TOWN_SLUG, name="St. Jacobs",
                   parent_municipality="Township of Woolwich, Region of Waterloo, Ontario",
                   timezone="America/Toronto", bounds=[-80.575, 43.505, -80.535, 43.556], center=[-80.5536, 43.5395],
                   branding_json={"palette": {"cream": "#F7F6F0", "forest": "#164E45", "lake": "#2189B0",
                                              "slate": "#172B36", "gold": "#F2B36B"}},
                   is_demo_workspace=True, demo_calendar_date="2026-11-27")
    db.flush()
    for persona, name, role in PERSONAS:
        uid = sid("user", persona)
        _upsert(db, User, uid, display_name=name, persona=persona, is_demo=True, created_at=SEED_TIME)
        db.flush()
        _upsert(db, TownMembership, sid("member", f"{persona}:{TOWN_SLUG}"), user_id=uid, town_id=town_id, role=role)

    src_ids = {}
    for s in _load("sources.json"):
        src_ids[s["key"]] = _upsert(
            db, Source, sid("source", s["key"]), town_id=town_id, key=s["key"], url=s["url"], title=s["title"],
            publisher=s["publisher"], license=s["license"], retrieved_at=dt.datetime.fromisoformat(s["retrieved_at"]),
            checksum=s["checksum"], verification_status=s["verification_status"]).id
    db.flush()
    photos = _load("photos.json")

    place_ids = {}
    for p in _load("places.json")["items"]:
        pid = sid("place", p["external_id"])
        place_ids[p["external_id"]] = pid
        photo = photos.get(p.get("photo")) if p.get("photo") else None
        _upsert(db, Place, pid, town_id=town_id, category=p["category"], name=p["name"], description=p["description"],
                lat=p["lat"], lon=p["lon"], address=p["address"], phone=p["phone"], website=p["website"],
                accessibility_json=p.get("accessibility"), hours_json=None, photo_json=photo,
                landmark=bool(p.get("landmark")), osm_id=p["osm_id"], source_id=src_ids[p["source"]],
                external_id=p["external_id"], status="published", version=1, created_at=SEED_TIME, updated_at=SEED_TIME)

    # Businesses: named OSM shops/food POIs (community-mapped; hours shown only with OSM attribution).
    osm = json.loads((_fixtures() / "geo" / "osm-pois.json").read_text())
    curated_osm = {p["osm_id"] for p in _load("places.json")["items"] if p["osm_id"]}
    for poi in osm["pois"]:
        t = poi["tags"]
        if poi["osm_id"] in curated_osm or t.get("amenity") in BUSINESS_SKIP_AMENITY or t.get("tourism") \
                or t.get("leisure") == "pitch" or t.get("leisure") == "park" or t.get("historic"):
            continue
        kind = t.get("shop") or t.get("amenity") or t.get("leisure")
        if not kind:
            continue
        bcat = "food" if kind in BUSINESS_FOOD else ("services" if kind in {"bank", "fuel", "tyres", "hardware",
               "doityourself", "fitness_centre", "events_venue", "convenience"} else "shopping")
        ext = poi["osm_id"]
        addr = " ".join(x for x in (t.get("addr:housenumber"), t.get("addr:street")) if x) or None
        photo = None
        if "Stone Crock" in t["name"] or t["name"] == "Jacob's Grill":
            photo = photos.get("st-jacobs-grill-stone-crock-restaurant")
        elif t["name"] in ("Home Hardware",) and kind == "hardware":
            photo = photos.get("home-hardware-building-st-jacobs-ontario")
        pid = sid("place", "osm:" + ext)
        _upsert(db, Place, pid, town_id=town_id, category="food_shops", name=t["name"],
                description=f"{kind.replace('_', ' ').capitalize()} mapped by OpenStreetMap contributors.",
                lat=poi["lat"], lon=poi["lon"], address=addr, phone=None, website=t.get("website"),
                accessibility_json={"wheelchair": t["wheelchair"], "source": "OpenStreetMap"} if t.get("wheelchair") else None,
                hours_json={"osm_opening_hours": t["opening_hours"], "source": "OpenStreetMap (community-mapped, may be out of date)"}
                if t.get("opening_hours") else None,
                photo_json=photo, landmark=False, osm_id=ext, source_id=src_ids["osm"], external_id="osm:" + ext,
                status="published", version=1, created_at=SEED_TIME, updated_at=SEED_TIME)
        db.flush()
        _upsert(db, Business, sid("business", ext), town_id=town_id, place_id=pid, category=bcat,
                website=t.get("website"), source_id=src_ids["osm"], external_id=ext, status="published", version=1,
                created_at=SEED_TIME, updated_at=SEED_TIME)

    for s in _load("services.json")["items"]:
        body = {k: s.get(k) for k in ("steps", "contacts", "fees", "applies_to")}
        body["related_sources"] = s.get("related_sources", [])
        _upsert(db, Service, sid("service", s["external_id"]), town_id=town_id, category=s["category"], title=s["title"],
                summary=s["summary"], body_json=body, keywords=s.get("keywords", ""), official_url=s["official_url"],
                place_id=place_ids.get(s.get("place")) if s.get("place") else None, locale="en",
                source_id=src_ids[s["source"]], external_id=s["external_id"], status="published", version=1,
                created_at=SEED_TIME, updated_at=SEED_TIME)

    for e in _load("events.json")["items"]:
        _upsert(db, Event, sid("event", e["external_id"]), town_id=town_id, title=e["title"], description=e["description"],
                kind=e["kind"], category=e["category"], venue_id=place_ids.get(e["venue"]) if e["venue"] else None,
                start_at=_local(e["start_local"]), end_at=_local(e["end_local"]), timezone="America/Toronto",
                organizer=e.get("organizer"), registration_url=e.get("registration_url"),
                event_status=e["status"], accessibility_note=e.get("accessibility_note"),
                source_id=src_ids[e["source"]], external_id=e["external_id"], status="published", version=1,
                created_at=SEED_TIME, updated_at=SEED_TIME)

    for a in _load("announcements.json")["items"]:
        _upsert(db, Announcement, sid("announcement", a["external_id"]), town_id=town_id, title=a["title"], body=a["body"],
                severity=a["severity"], starts_at=_local(a["starts_at"]), expires_at=_local(a["expires_at"]),
                published_at=SEED_TIME if a["status"] == "published" else None, status=a["status"],
                source_id=src_ids[a["source"]], external_id=a["external_id"], version=1,
                created_at=SEED_TIME, updated_at=SEED_TIME)
    db.flush()
    _seed_sample_issues(db, town)
    n = search_svc.reindex(db, town_id)
    db.commit()
    return {"town_id": town_id, "indexed": n}


# Seeded sample tickets give the staff console realistic history. They are labelled as seeded
# samples in their description and use fixed timestamps.
SAMPLE_ISSUES = [
    ("s1", "resident_b", "roads", "Pothole near the curb on King Street North, about a hand-span deep.", 43.53975, -80.55318, "in_progress", "2026-11-20T14:05"),
    ("s2", "resident_b", "lighting", "Street light flickering on Queensway Drive near the school.", 43.53735, -80.55540, "resolved", "2026-11-18T19:40"),
    ("s3", "resident_b", "waste", "Overflowing litter bin at the park entrance.", 43.54220, -80.55330, "acknowledged", "2026-11-25T10:15"),
    ("s4", "resident_b", "parks", "Broken swing seat at the playground beside the tennis court.", 43.54272, -80.55189, "submitted", "2026-11-26T16:20"),
    ("s5", "resident_b", "accessibility", "Sandwich board blocking the sidewalk on King Street North; wheelchair users must step into the road.", 43.53940, -80.55330, "assigned", "2026-11-24T11:00"),
    ("s6", "resident_b", "roads", "Cracked sidewalk slab creating a trip hazard on Front Street.", 43.53900, -80.55360, "closed", "2026-11-10T09:30"),
    ("s7", "resident_b", "roads", "Faded stop sign at Water Street.", 43.53880, -80.55120, "submitted", "2026-11-27T08:45"),
    # Resident A's own history, so their Home and My requests are not empty, and a third resolved ticket so the
    # median time to resolve (shown from 3 tickets) and "resolved this period" have data.
    ("s8", "resident_a", "lighting", "Street light out on Parkside Drive by the community centre.", 43.54090, -80.55450, "resolved", "2026-11-23T09:10"),
    ("s9", "resident_a", "waste", "Recycling bins left on the boulevard after pickup on Spring Street.", 43.53810, -80.55250, "acknowledged", "2026-11-27T13:30"),
]
PATHS = {
    "submitted": [], "acknowledged": ["acknowledged"], "assigned": ["acknowledged", "assigned"],
    "in_progress": ["acknowledged", "assigned", "in_progress"],
    "resolved": ["acknowledged", "assigned", "in_progress", "resolved"],
    "closed": ["acknowledged", "assigned", "in_progress", "resolved", "closed"],
}


def _seed_sample_issues(db: Session, town: Town) -> None:
    staff_id = sid("user", "staff")
    for key, persona, cat, desc, lat, lon, status, created in SAMPLE_ISSUES:
        iid = sid("issue", key)
        if db.get(Issue, iid):
            continue
        t0 = _local(created)
        path = PATHS[status]
        issue = Issue(id=iid, town_id=town.id, owner_id=sid("user", persona), public_ref="SJ-SAMP0" + key[-1],
                      category=cat, suggested_category=cat, suggestion_json={"source": "rules", "seeded": True},
                      description="[Seeded sample] " + desc, lat=lat, lon=lon, location_source="pin", status=status,
                      priority="normal" if path else None, suggested_priority="normal",
                      assigned_staff_id=staff_id if "assigned" in path else None, version=1 + len(path),
                      created_at=t0, updated_at=t0 + dt.timedelta(hours=3 * len(path)))
        db.add(issue)
        db.flush()
        db.add(IssueTransition(id=sid("tr", f"{key}:0"), issue_id=iid, kind="status", old_state=None,
                               new_state="submitted", actor_id=issue.owner_id, reason="Submitted by resident", seq=1, ts=t0))
        # The same history in the audit log, as the live endpoints would have written it, so the staff
        # Audit log tab and the live activity feed are not empty.
        db.add(AuditLog(id=sid("audit", f"{key}:0"), town_id=town.id, actor_id=issue.owner_id, action="issue.create",
                        resource_type="issue", resource_id=iid, meta_json={"seeded": True}, ts=t0))
        prev = "submitted"
        for i, st in enumerate(path, start=1):
            ts = t0 + dt.timedelta(hours=3 * i)
            db.add(IssueTransition(id=sid("tr", f"{key}:{i}"), issue_id=iid, kind="assign" if st == "assigned" else "status",
                                   old_state=prev, new_state=st, actor_id=staff_id,
                                   reason="Assigned to Sam (sample staff - Operations)" if st == "assigned" else None,
                                   seq=i + 1, ts=ts))
            db.add(AuditLog(id=sid("audit", f"{key}:{i}"), town_id=town.id, actor_id=staff_id,
                            action=f"issue.transition.{st}", resource_type="issue", resource_id=iid,
                            meta_json={"seeded": True, "from": prev}, ts=ts))
            prev = st


def reset_demo(db: Session) -> dict:
    town = db.scalar(select(Town).where(Town.slug == TOWN_SLUG, Town.is_demo_workspace.is_(True)))
    if town is None:
        return seed(db)
    tid = town.id
    issue_ids = select(Issue.id).where(Issue.town_id == tid)
    for att in db.scalars(select(IssueAttachment).where(IssueAttachment.town_id == tid)):
        try:
            uploads.path_for(att.object_key).unlink(missing_ok=True)
        except Exception:  # noqa: BLE001, S110 - best-effort file cleanup
            pass
    db.execute(delete(Notification).where(Notification.issue_id.in_(issue_ids)))
    db.execute(delete(IssueTransition).where(IssueTransition.issue_id.in_(issue_ids)))
    db.execute(delete(IssueAttachment).where(IssueAttachment.town_id == tid))
    db.execute(delete(Issue).where(Issue.town_id == tid))
    job_ids = select(Job.id).where(Job.town_id == tid)
    db.execute(delete(ImportRun).where(ImportRun.town_id == tid))
    db.execute(delete(JobEvent).where(JobEvent.job_id.in_(job_ids)))
    db.execute(delete(Job).where(Job.town_id == tid))
    db.execute(delete(AuditLog).where(AuditLog.town_id == tid))
    demo_users = select(User.id).where(User.is_demo.is_(True))
    db.execute(delete(IdempotencyRecord).where(IdempotencyRecord.user_id.in_(demo_users)))
    # Remove admin-created content (non-fixture IDs) and restore fixture records.
    fixture_ids = {sid("service", s["external_id"]) for s in _load("services.json")["items"]}
    db.execute(delete(Service).where(Service.town_id == tid, Service.id.not_in(fixture_ids)))
    fixture_ev = {sid("event", e["external_id"]) for e in _load("events.json")["items"]}
    db.execute(delete(Event).where(Event.town_id == tid, Event.id.not_in(fixture_ev)))
    fixture_an = {sid("announcement", a["external_id"]) for a in _load("announcements.json")["items"]}
    db.execute(delete(Announcement).where(Announcement.town_id == tid, Announcement.id.not_in(fixture_an)))
    db.flush()
    return seed(db)
