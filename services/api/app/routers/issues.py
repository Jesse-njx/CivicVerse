"""Resident issue flow: private uploads, triage suggestion, create, own list/detail/timeline,
supplementary details, notifications and the per-user SSE stream."""
from __future__ import annotations

import asyncio
import json
from typing import Literal

from fastapi import APIRouter, Depends, File, Header, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db, session_factory, utcnow
from ..errors import ApiError
from ..models import Issue, IssueAttachment, Notification, Town
from ..security import ratelimit
from ..security.deps import Ctx, check_origin, get_town, require_user
from ..services import classify as classify_svc
from ..services import idempotency, uploads
from ..services import issues as svc
from ..services.audit import audit
from ..services.broker import broker
from ..services.text import clean

router = APIRouter(prefix="/api/v1", tags=["issues"])


def load_issue_for(db: Session, ctx: Ctx, issue_id: str) -> tuple[Issue, bool]:
    """Owner or staff/admin of the issue's town. Everyone else gets 404 (no existence leak)."""
    issue = db.get(Issue, issue_id)
    if issue is None:
        raise ApiError(404, "not_found", "Issue not found.")
    if issue.owner_id == ctx.user.id:
        return issue, ctx.role_in(issue.town_id) in ("staff", "admin")
    if ctx.role_in(issue.town_id) in ("staff", "admin"):
        return issue, True
    raise ApiError(404, "not_found", "Issue not found.")


@router.post("/issues/attachments", status_code=201)
async def upload_attachment(request: Request, file: UploadFile = File(...), town_id: str = "st-jacobs",
                            ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    check_origin(request)
    town = get_town(db, town_id)
    if ctx.role_in(town.id) == "visitor":
        raise ApiError(403, "forbidden", "Only members of this town can upload.")
    ratelimit.hit(f"upload:{ctx.user.id}", get_settings().uploads_per_hour, 3600)
    limit = get_settings().max_upload_bytes
    data = bytearray()
    while chunk := await file.read(256 * 1024):
        data.extend(chunk)
        if len(data) > limit:
            raise ApiError(413, "file_too_large", f"Images must be at most {limit // (1024 * 1024)} MB.")
    clean_bytes, mime, w, h = await asyncio.to_thread(uploads.process, bytes(data))
    key, sha = uploads.store(clean_bytes)
    att = IssueAttachment(issue_id=None, uploaded_by=ctx.user.id, town_id=town.id, object_key=key, sha256=sha,
                          mime=mime, size=len(clean_bytes), width=w, height=h, redaction_status="exif_stripped")
    db.add(att)
    db.flush()
    audit(db, town_id=town.id, actor_id=ctx.user.id, action="attachment.upload", resource_type="attachment",
          resource_id=att.id, meta={"mime": mime, "size": len(clean_bytes)})
    db.commit()
    return {"id": att.id, "mime": mime, "size": len(clean_bytes), "width": w, "height": h, "sha256": sha,
            "redaction_status": "exif_stripped", "url": f"/api/v1/attachments/{att.id}/content",
            "note": "Metadata (EXIF/GPS) removed by re-encoding. Visible only to you and authorised staff."}


@router.get("/attachments/{att_id}/content")
def attachment_content(att_id: str, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    att = db.get(IssueAttachment, att_id)
    ok = False
    if att is not None:
        if att.uploaded_by == ctx.user.id:
            ok = True
        elif att.issue_id and ctx.role_in(att.town_id) in ("staff", "admin"):
            ok = True
    if not ok:
        raise ApiError(404, "not_found", "Attachment not found.")
    path = uploads.path_for(att.object_key)
    if not path.exists():
        raise ApiError(404, "not_found", "Attachment not found.")
    return FileResponse(path, media_type=att.mime, headers={
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox", "Content-Disposition": "inline"})


class ClassifyIn(BaseModel):
    description: str = Field(min_length=3, max_length=2000)
    attachment_id: str | None = None
    use_ai: bool = False


@router.post("/issues/drafts/classify")
def classify_draft(body: ClassifyIn, request: Request, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    check_origin(request)
    ratelimit.hit(f"classify:{ctx.user.id}", 30, 600)
    desc = clean(body.description, 2000)
    res = classify_svc.classify(desc, use_ai=body.use_ai, session_key=ctx.session.id)
    res["photo_analysis"] = "unavailable (text-only model)"
    return res


class Location(BaseModel):
    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lon: float = Field(ge=-180, le=180, allow_inf_nan=False)
    source: Literal["pin", "gps"] = "pin"


class IssueIn(BaseModel):
    town_id: str = Field(max_length=64)
    description: str = Field(min_length=10, max_length=2000)
    category: Literal["roads", "lighting", "waste", "parks", "accessibility", "other"]
    location: Location
    attachment_ids: list[str] = Field(default_factory=list, max_length=3)
    consent_ack: bool
    suggestion: dict | None = None


@router.post("/issues", status_code=201)
def create_issue(body: IssueIn, request: Request, idempotency_key: str | None = Header(default=None),
                 ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    check_origin(request)
    town = get_town(db, body.town_id)
    if ctx.role_in(town.id) == "visitor":
        raise ApiError(403, "forbidden", "Sign in as a resident of this town to report an issue.")
    if not body.consent_ack:
        raise ApiError(422, "consent_required", "Please confirm the privacy and demo notice before submitting.")
    payload = body.model_dump()
    route = "POST /issues"
    prior = idempotency.lookup(db, ctx.user.id, route, idempotency_key, payload)
    if prior:
        return prior.response_json
    ratelimit.hit(f"issue:{ctx.user.id}", get_settings().issues_per_hour, 3600)
    desc = clean(body.description, 2000)
    if len(desc) < 10:
        raise ApiError(422, "description_too_short", "Please describe the problem in at least 10 characters.")
    sugg = None
    if isinstance(body.suggestion, dict):
        sugg = {k: str(v)[:240] for k, v in body.suggestion.items()
                if k in ("suggested_category", "short_summary", "suggested_priority", "rationale", "source")}
    issue, events = svc.create_issue(db, town=town, owner=ctx.user, description=desc, category=body.category,
                                     lat=body.location.lat, lon=body.location.lon, attachment_ids=body.attachment_ids,
                                     suggestion=sugg, location_source=body.location.source)
    resp = {"id": issue.id, "public_ref": issue.public_ref, "status": issue.status, "version": issue.version,
            "created_at": issue.created_at.isoformat()}
    idempotency.store(db, ctx.user.id, route, idempotency_key, payload, 201, resp)
    db.commit()
    svc.publish(events)
    return resp


@router.get("/me/issues")
def my_issues(ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Issue).where(Issue.owner_id == ctx.user.id).order_by(Issue.created_at.desc()).limit(100)).all()
    return {"items": [svc.serialize(db, i, staff_view=False) for i in rows], "next_cursor": None}


@router.get("/issues/{issue_id}")
def get_issue(issue_id: str, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    issue, staff = load_issue_for(db, ctx, issue_id)
    return svc.serialize(db, issue, staff_view=staff)


@router.get("/issues/{issue_id}/timeline")
def get_timeline(issue_id: str, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    issue, _ = load_issue_for(db, ctx, issue_id)
    return {"items": svc.timeline(db, issue), "status": issue.status, "version": issue.version}


class DescriptionIn(BaseModel):
    addition: str = Field(min_length=3, max_length=1000)
    expected_version: int = Field(ge=1)


@router.patch("/issues/{issue_id}/description")
def add_details(issue_id: str, body: DescriptionIn, request: Request, ctx: Ctx = Depends(require_user),
                db: Session = Depends(get_db)):
    check_origin(request)
    issue = db.get(Issue, issue_id)
    if issue is None or issue.owner_id != ctx.user.id:
        raise ApiError(404, "not_found", "Issue not found.")
    events = svc.update_description(db, issue=issue, actor=ctx.user, addition=clean(body.addition, 1000),
                                    expected_version=body.expected_version)
    db.commit()
    svc.publish(events)
    return svc.serialize(db, issue, staff_view=False)


@router.get("/me/notifications")
def my_notifications(since: str | None = None, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    stmt = select(Notification).where(Notification.user_id == ctx.user.id)
    if since:
        ref = db.get(Notification, since)
        if ref and ref.user_id == ctx.user.id:
            stmt = stmt.where(Notification.created_at > ref.created_at)
    rows = db.scalars(stmt.order_by(Notification.created_at.desc()).limit(50)).all()
    return {"items": [{"id": n.id, "issue_id": n.issue_id, "kind": n.kind, "payload": n.payload_json,
                       "read_at": n.read_at.isoformat() if n.read_at else None, "created_at": n.created_at.isoformat()}
                      for n in rows],
            "unread": sum(1 for n in rows if n.read_at is None)}


@router.post("/me/notifications/{notif_id}/read")
def mark_read(notif_id: str, request: Request, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    check_origin(request)
    n = db.get(Notification, notif_id)
    if n is None or n.user_id != ctx.user.id:
        raise ApiError(404, "not_found", "Notification not found.")
    if n.read_at is None:
        n.read_at = utcnow()
        db.commit()
    return {"id": n.id, "read_at": n.read_at.isoformat()}


def _sse(event: dict, event_id: str | None = None) -> str:
    head = f"id: {event_id}\n" if event_id else ""
    return head + f"event: {event.get('type', 'message')}\ndata: {json.dumps(event, separators=(',', ':'))}\n\n"


@router.get("/me/events")
async def my_events(request: Request, ctx: Ctx = Depends(require_user)):
    """Per-user SSE stream. Only the signed-in user's notifications (+ town feed for that town's staff)."""
    s = get_settings()
    if broker.count(ctx.user.id) >= s.sse_max_per_user or broker.count() >= s.sse_max_total:
        raise ApiError(429, "too_many_streams", "Too many open live-update connections.", headers={"Retry-After": "5"})
    staff_towns = {t for t, r in ctx.memberships.items() if r in ("staff", "admin")}
    user_id = ctx.user.id
    last_id = request.headers.get("last-event-id")
    sub = broker.subscribe(user_id, staff_towns)

    replay: list[dict] = []
    if last_id:
        db = session_factory()()
        try:
            ref = db.get(Notification, last_id)
            if ref and ref.user_id == user_id:
                rows = db.scalars(select(Notification).where(Notification.user_id == user_id,
                                                             Notification.created_at > ref.created_at)
                                  .order_by(Notification.created_at)).all()
                for n in rows:
                    replay.append({"type": "notification", "id": n.id, "kind": n.kind, "issue_id": n.issue_id,
                                   **{k: n.payload_json.get(k) for k in ("public_ref", "status", "version")},
                                   "created_at": n.created_at.isoformat(), "replayed": True})
        finally:
            db.close()

    async def gen():
        try:
            yield "retry: 3000\n\n"
            yield _sse({"type": "hello", "user_id": user_id, "staff_towns": sorted(staff_towns)})
            for ev in replay:
                yield _sse(ev, ev["id"])
            while True:
                if await request.is_disconnected():
                    break
                try:
                    ev = await asyncio.wait_for(sub.queue.get(), timeout=s.sse_heartbeat_seconds)
                    yield _sse(ev, ev.get("id") if ev.get("type") == "notification" else None)
                except TimeoutError:
                    yield ": heartbeat\n\n"
        finally:
            broker.unsubscribe(sub)

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no", "Connection": "keep-alive"})


def town_for(db: Session, town_id: str) -> Town:
    return get_town(db, town_id)
