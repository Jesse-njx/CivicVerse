"""Staff/admin API. Every route re-checks role AND town membership on the backend."""
from __future__ import annotations

import datetime as dt
from typing import Literal

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db, session_factory, utcnow
from ..errors import ApiError
from ..jobs import executor
from ..models import (
    Announcement,
    AuditLog,
    Event,
    ImportRun,
    Issue,
    IssueTransition,
    Job,
    JobEvent,
    Service,
    Source,
    Town,
    TownMembership,
    User,
)
from ..providers.ai import get_provider
from ..providers.data import MunicipalOpenDataProvider
from ..security.deps import Ctx, check_origin, get_town, require_role, require_user
from ..services import idempotency, insights
from ..services import issues as svc
from ..services import search as search_svc
from ..services import state_machine as sm
from ..services.audit import audit, audit_denied
from ..services.broker import broker
from ..services.text import clean
from .common import parse_bbox

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


def _staff(ctx: Ctx, db: Session, town_id: str) -> Town:
    town = get_town(db, town_id)
    require_role(ctx, town, "staff", "admin")
    return town


def _issue_for_staff(db: Session, ctx: Ctx, issue_id: str) -> Issue:
    issue = db.get(Issue, issue_id)
    if issue is None:
        raise ApiError(404, "not_found", "Issue not found.")
    if ctx.role_in(issue.town_id) not in ("staff", "admin"):
        # Cross-town staff and residents get 404/403 without details; denial is audited.
        audit_denied(session_factory(), town_id=issue.town_id, actor_id=ctx.user.id, action="issue.staff_access",
                     resource_type="issue", resource_id=issue.id)
        raise ApiError(403, "forbidden", "Not authorised for this town's issues.")
    return issue


@router.get("/issues")
def list_issues(town_id: str = "st-jacobs", status: str | None = None, bbox: str | None = None,
                category: str | None = None, limit: int = Query(default=100, ge=1, le=100),
                ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    town = _staff(ctx, db, town_id)
    stmt = select(Issue).where(Issue.town_id == town.id)
    if status:
        sts = [s for s in status.split(",") if s in sm.STATES]
        stmt = stmt.where(Issue.status.in_(sts))
    if category:
        stmt = stmt.where(Issue.category == category)
    if bbox:
        b = parse_bbox(bbox)
        if b is None:
            raise ApiError(422, "bad_bbox", "bbox must be 'west,south,east,north'.")
        stmt = stmt.where(Issue.lon >= b[0], Issue.lat >= b[1], Issue.lon <= b[2], Issue.lat <= b[3])
    rows = db.scalars(stmt.order_by(Issue.created_at.desc()).limit(limit)).all()
    return {"items": [svc.serialize(db, i, staff_view=True) for i in rows], "next_cursor": None}


@router.get("/staff")
def list_staff(town_id: str = "st-jacobs", ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    town = _staff(ctx, db, town_id)
    rows = db.execute(select(User, TownMembership.role).join(TownMembership, TownMembership.user_id == User.id)
                      .where(TownMembership.town_id == town.id, TownMembership.role.in_(["staff", "admin"]))
                      .order_by(User.display_name)).all()
    return {"items": [{"id": u.id, "display_name": u.display_name, "role": r} for u, r in rows]}


class TransitionIn(BaseModel):
    to: Literal["submitted", "acknowledged", "assigned", "in_progress", "resolved", "closed"]
    reason: str | None = Field(default=None, max_length=500)
    expected_version: int = Field(ge=1)


@router.post("/issues/{issue_id}/transition")
def transition(issue_id: str, body: TransitionIn, request: Request, idempotency_key: str | None = Header(default=None),
               ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    check_origin(request)
    issue = _issue_for_staff(db, ctx, issue_id)
    route = f"POST /admin/issues/{issue_id}/transition"
    payload = body.model_dump()
    prior = idempotency.lookup(db, ctx.user.id, route, idempotency_key, payload)
    if prior:
        return JSONResponse(prior.response_json, status_code=prior.status_code)
    try:
        events = svc.transition(db, issue=issue, actor=ctx.user, to=body.to,
                                reason=clean(body.reason, 500) if body.reason else None,
                                expected_version=body.expected_version)
    except ApiError as e:
        if e.status in (409, 422):
            audit_denied(session_factory(), town_id=issue.town_id, actor_id=ctx.user.id, action=f"issue.transition.{body.to}",
                         resource_type="issue", resource_id=issue.id, meta={"code": e.code})
        raise
    resp = svc.serialize(db, issue, staff_view=True)
    idempotency.store(db, ctx.user.id, route, idempotency_key, payload, 200, resp)
    db.commit()
    svc.publish(events)
    return resp


class AssignIn(BaseModel):
    staff_id: str = Field(max_length=64)
    expected_version: int = Field(ge=1)


@router.post("/issues/{issue_id}/assign")
def assign(issue_id: str, body: AssignIn, request: Request, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    check_origin(request)
    issue = _issue_for_staff(db, ctx, issue_id)
    events = svc.assign(db, issue=issue, actor=ctx.user, staff_id=body.staff_id, expected_version=body.expected_version)
    db.commit()
    svc.publish(events)
    return svc.serialize(db, issue, staff_view=True)


class PriorityIn(BaseModel):
    priority: Literal["low", "normal", "high"]
    expected_version: int = Field(ge=1)


@router.post("/issues/{issue_id}/priority")
def set_priority(issue_id: str, body: PriorityIn, request: Request, ctx: Ctx = Depends(require_user),
                 db: Session = Depends(get_db)):
    check_origin(request)
    issue = _issue_for_staff(db, ctx, issue_id)
    events = svc.set_priority(db, issue=issue, actor=ctx.user, priority=body.priority, expected_version=body.expected_version)
    db.commit()
    svc.publish(events)
    return svc.serialize(db, issue, staff_view=True)


@router.get("/issues/{issue_id}/audit")
def issue_audit(issue_id: str, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    issue = _issue_for_staff(db, ctx, issue_id)
    rows = db.execute(select(AuditLog, User.display_name).outerjoin(User, User.id == AuditLog.actor_id)
                      .where(AuditLog.resource_id == issue.id).order_by(AuditLog.ts)).all()
    trans = db.scalars(select(IssueTransition).where(IssueTransition.issue_id == issue.id).order_by(IssueTransition.seq)).all()
    return {"issue": {"id": issue.id, "public_ref": issue.public_ref, "status": issue.status, "version": issue.version},
            "audit": [{"id": a.id, "ts": a.ts.isoformat(), "actor": n, "action": a.action, "result": a.result,
                       "request_id": a.request_id, "meta": a.meta_json} for a, n in rows],
            "transitions": [{"seq": t.seq, "kind": t.kind, "old_state": t.old_state, "new_state": t.new_state,
                             "reason": t.reason, "ts": t.ts.isoformat()} for t in trans]}


@router.get("/audit")
def town_audit(town_id: str = "st-jacobs", limit: int = Query(default=50, ge=1, le=100),
               ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    town = _staff(ctx, db, town_id)
    rows = db.execute(select(AuditLog, User.display_name).outerjoin(User, User.id == AuditLog.actor_id)
                      .where(AuditLog.town_id == town.id).order_by(AuditLog.ts.desc()).limit(limit)).all()
    return {"items": [{"id": a.id, "ts": a.ts.isoformat(), "actor": n, "action": a.action, "resource_type": a.resource_type,
                       "resource_id": a.resource_id, "result": a.result, "request_id": a.request_id}
                      for a, n in rows]}


@router.get("/metrics")
def metrics(town_id: str = "st-jacobs", ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    town = _staff(ctx, db, town_id)
    c = insights.counts(db, town.id)
    workload = db.execute(select(User.display_name, func.count()).join(Issue, Issue.assigned_staff_id == User.id)
                          .where(Issue.town_id == town.id, Issue.status.in_(["assigned", "in_progress"]))
                          .group_by(User.display_name)).all()
    # Durations: computed from real transition rows; medians only when at least MIN_SAMPLE tickets got there.
    d = insights.durations(db, town.id)
    p = get_provider()
    ai_usage = None
    if getattr(p, "usage", None):
        ai_usage = {"requests": p.usage.requests, "failures": p.usage.failures,
                    "prompt_tokens": p.usage.prompt_tokens, "completion_tokens": p.usage.completion_tokens}
    return {"status_counts": c["status_counts"],
            "open_by_category": {k: v["open"] for k, v in c["by_category"].items() if v["open"]},
            "by_category": c["by_category"],
            "workload": [{"staff": n, "open_assigned": n_} for n, n_ in workload],
            "durations": d,
            "median_hours_to_acknowledge": d["acknowledge"]["median_hours"],
            "acknowledged_sample_size": d["acknowledge"]["sample_size"],
            "live_streams": broker.count(), "ai_usage": ai_usage,
            "note": "Computed from the demo database (includes seeded sample tickets)."}


@router.get("/attention")
def needs_attention(town_id: str = "st-jacobs", ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    """Open tickets that match a fixed rule (see `rules`). Code decides; nothing here is a model output."""
    town = _staff(ctx, db, town_id)
    return {"items": insights.attention(db, town.id), "rules": insights.RULES}


@router.get("/report")
def council_report(town_id: str = "st-jacobs", days: int = Query(default=7, ge=1, le=31),
                   ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    """Weekly summary for council / management, computed from the database at request time."""
    town = _staff(ctx, db, town_id)
    audit(db, town_id=town.id, actor_id=ctx.user.id, action="report.weekly", resource_type="report", resource_id=None,
          meta={"days": days})
    db.commit()
    return insights.weekly_report(db, town, days=days)


@router.get("/heatmap")
def heatmap(town_id: str = "st-jacobs", zoom: int = Query(default=15, ge=10, le=20), bbox: str | None = None,
            ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    town = _staff(ctx, db, town_id)
    cell = 0.004 if zoom < 14 else (0.002 if zoom < 16 else 0.001)
    stmt = select(Issue.lat, Issue.lon, Issue.status).where(Issue.town_id == town.id)
    b = parse_bbox(bbox) if bbox else None
    if b:
        stmt = stmt.where(Issue.lon >= b[0], Issue.lat >= b[1], Issue.lon <= b[2], Issue.lat <= b[3])
    grid: dict[tuple[int, int], dict] = {}
    for lat, lon, st in db.execute(stmt).all():
        k = (int(lat // cell), int(lon // cell))
        c = grid.setdefault(k, {"count": 0, "open": 0})
        c["count"] += 1
        c["open"] += st in sm.OPEN_STATES
    return {"cell_deg": cell, "cells": [{"lat": (a + 0.5) * cell, "lon": (o + 0.5) * cell, **v} for (a, o), v in grid.items()]}


# ---------------------------------------------------------------- content management (admin only)

ContentKind = Literal["services", "events", "announcements"]
MODELS = {"services": Service, "events": Event, "announcements": Announcement}


class ContentIn(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    body: str = Field(min_length=3, max_length=4000)
    category: str | None = Field(default=None, max_length=32)
    severity: Literal["info", "advisory"] = "info"
    start_at: dt.datetime | None = None
    end_at: dt.datetime | None = None
    official_url: str | None = Field(default=None, max_length=500)


def _admin(ctx: Ctx, db: Session, town_id: str) -> Town:
    town = get_town(db, town_id)
    try:
        require_role(ctx, town, "admin")
    except ApiError:
        if ctx.user:
            audit_denied(session_factory(), town_id=town.id, actor_id=ctx.user.id, action="content.admin_access",
                         resource_type="content", resource_id=None)
        raise
    return town


def _content_out(kind: str, o) -> dict:
    d = {"id": o.id, "kind": kind, "title": o.title, "status": o.status, "version": o.version,
         "updated_at": o.updated_at.isoformat()}
    if kind == "services":
        d.update(body=o.summary, category=o.category, official_url=o.official_url)
    elif kind == "events":
        d.update(body=o.description, category=o.category, start_at=o.start_at.isoformat(),
                 end_at=o.end_at.isoformat() if o.end_at else None, event_kind=o.kind)
    else:
        d.update(body=o.body, severity=o.severity)
    return d


@router.get("/content/{kind}")
def list_content(kind: ContentKind, town_id: str = "st-jacobs", ctx: Ctx = Depends(require_user),
                 db: Session = Depends(get_db)):
    town = _staff(ctx, db, town_id)  # staff may preview; only admins may change
    m = MODELS[kind]
    rows = db.scalars(select(m).where(m.town_id == town.id).order_by(m.status, m.title)).all()
    return {"items": [_content_out(kind, o) for o in rows], "can_edit": ctx.role_in(town.id) == "admin"}


@router.post("/content/{kind}", status_code=201)
def create_content(kind: ContentKind, body: ContentIn, request: Request, town_id: str = "st-jacobs",
                   ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    check_origin(request)
    town = _admin(ctx, db, town_id)
    src = db.scalar(select(Source).where(Source.town_id == town.id, Source.key == "sample"))
    title, text_ = clean(body.title, 200), clean(body.body, 4000)
    ext = f"admin-{int(utcnow().timestamp() * 1000)}"
    if kind == "services":
        o = Service(town_id=town.id, category=body.category or "town_contacts", title=title, summary=text_,
                    body_json={"steps": [], "contacts": [], "fees": None, "applies_to": None, "related_sources": []},
                    official_url=body.official_url, source_id=src.id, external_id=ext, status="draft")
    elif kind == "events":
        if not body.start_at or body.start_at.tzinfo is None:
            raise ApiError(422, "start_required", "Events need a start time with timezone.")
        o = Event(town_id=town.id, title=title, description=text_, kind="sample", category=body.category or "community",
                  start_at=body.start_at, end_at=body.end_at, source_id=src.id, external_id=ext, status="draft")
    else:
        o = Announcement(town_id=town.id, title=title, body=text_, severity=body.severity, source_id=src.id,
                         external_id=ext, status="draft", starts_at=body.start_at, expires_at=body.end_at)
    db.add(o)
    db.flush()
    audit(db, town_id=town.id, actor_id=ctx.user.id, action=f"{kind}.create_draft", resource_type=kind, resource_id=o.id)
    db.commit()
    return _content_out(kind, o)


class PublishIn(BaseModel):
    action: Literal["publish", "archive", "unpublish"]
    expected_version: int = Field(ge=1)
    confirm: bool = False


@router.post("/content/{kind}/{item_id}/publish")
def publish(kind: ContentKind, item_id: str, body: PublishIn, request: Request, ctx: Ctx = Depends(require_user),
            db: Session = Depends(get_db)):
    check_origin(request)
    m = MODELS[kind]
    o = db.get(m, item_id)
    if o is None:
        raise ApiError(404, "not_found", "Item not found.")
    town = _admin(ctx, db, o.town_id)
    if not body.confirm:
        raise ApiError(422, "confirmation_required", "Preview the item and confirm before changing its publication state.")
    if o.version != body.expected_version:
        raise ApiError(409, "version_conflict", "This item changed. Reload and try again.", extra={"current_version": o.version})
    o.status = {"publish": "published", "archive": "archived", "unpublish": "draft"}[body.action]
    o.version += 1
    if kind == "announcements" and body.action == "publish":
        o.published_at = utcnow()
    db.flush()
    search_svc.reindex(db, town.id)
    audit(db, town_id=town.id, actor_id=ctx.user.id, action=f"{kind}.{body.action}", resource_type=kind, resource_id=o.id,
          meta={"version": o.version})
    db.commit()
    return _content_out(kind, o)


# ---------------------------------------------------------------- imports (allowlisted source checks)

class ImportIn(BaseModel):
    source_key: Literal["official-pages"]


@router.post("/imports", status_code=202)
def start_import(body: ImportIn, request: Request, town_id: str = "st-jacobs",
                 idempotency_key: str | None = Header(default=None),
                 ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    check_origin(request)
    town = _admin(ctx, db, town_id)
    payload = body.model_dump() | {"town": town.id}
    route = "POST /admin/imports"
    prior = idempotency.lookup(db, ctx.user.id, route, idempotency_key, payload)
    if prior:
        return JSONResponse(prior.response_json, status_code=202)
    running = db.scalar(select(Job).where(Job.town_id == town.id, Job.kind == "source_check",
                                          Job.status.in_(["queued", "running"])))
    if running:
        resp = {"job_id": running.id, "status": running.status, "events_url": f"/api/v1/admin/jobs/{running.id}/events"}
        return JSONResponse(resp, status_code=202)
    job = Job(town_id=town.id, kind="source_check", params_json=payload, created_by=ctx.user.id)
    db.add(job)
    db.flush()
    run = ImportRun(town_id=town.id, source_key=body.source_key, job_id=job.id, status="queued")
    db.add(run)
    audit(db, town_id=town.id, actor_id=ctx.user.id, action="import.start", resource_type="job", resource_id=job.id)
    resp = {"job_id": job.id, "status": "queued", "events_url": f"/api/v1/admin/jobs/{job.id}/events"}
    idempotency.store(db, ctx.user.id, route, idempotency_key, payload, 202, resp)
    db.commit()
    job_id, run_id, tid = job.id, run.id, town.id

    def work(jc: executor.JobCtx):
        prov = MunicipalOpenDataProvider()
        s = session_factory()()
        try:
            srcs = s.scalars(select(Source).where(Source.town_id == tid, Source.verification_status == "verified")
                             .order_by(Source.key)).all()
            stats = {"unchanged": 0, "changed": 0, "error": 0, "rejected": 0}
            for i, src in enumerate(srcs):
                jc.check_cancel()
                r = prov.check(src.url) if src.url else {"result": "rejected"}
                if r["result"] == "ok":
                    res = "unchanged" if src.checksum and r["checksum"] == src.checksum else "changed (needs admin review)"
                    stats["unchanged" if res == "unchanged" else "changed"] += 1
                else:
                    res = f"{r['result']}: {r.get('detail', '')}"
                    stats["error" if r["result"] != "rejected" else "rejected"] += 1
                src.last_check_at = utcnow()
                src.last_check_result = res[:200]
                s.commit()
                jc.event("check", "running", 5 + int(90 * (i + 1) / max(1, len(srcs))), f"{src.key}: {res}")
            run = s.get(ImportRun, run_id)
            run.status, run.stats_json, run.finished_at = "succeeded", stats, utcnow()
            s.commit()
            return stats
        finally:
            s.close()

    executor.submit(job_id, work)
    return JSONResponse(resp, status_code=202)


@router.get("/jobs/{job_id}")
def get_job(job_id: str, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    job = db.get(Job, job_id)
    if job is None:
        raise ApiError(404, "not_found", "Job not found.")
    _admin(ctx, db, job.town_id)
    return {"id": job.id, "kind": job.kind, "status": job.status, "progress": job.progress, "result": job.result_json,
            "error": job.error, "created_at": job.created_at.isoformat()}


@router.get("/jobs/{job_id}/events")
def job_events(job_id: str, after: int = 0, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    job = db.get(Job, job_id)
    if job is None:
        raise ApiError(404, "not_found", "Job not found.")
    _admin(ctx, db, job.town_id)
    rows = db.scalars(select(JobEvent).where(JobEvent.job_id == job_id, JobEvent.seq > after).order_by(JobEvent.seq)).all()
    return {"items": [{"id": e.id, "job_id": e.job_id, "seq": e.seq, "stage": e.stage, "status": e.status,
                       "progress": e.progress, "message": e.message, "ts": e.ts.isoformat()} for e in rows],
            "status": job.status}


@router.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: str, request: Request, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    check_origin(request)
    job = db.get(Job, job_id)
    if job is None:
        raise ApiError(404, "not_found", "Job not found.")
    _admin(ctx, db, job.town_id)
    if job.status in executor.TERMINAL:
        return {"id": job.id, "status": job.status}
    job.cancel_requested = True
    audit(db, town_id=job.town_id, actor_id=ctx.user.id, action="job.cancel", resource_type="job", resource_id=job.id)
    db.commit()
    return {"id": job.id, "status": job.status, "cancel_requested": True}


@router.get("/members")
def members(town_id: str = "st-jacobs", ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    town = _admin(ctx, db, town_id)
    rows = db.execute(select(User, TownMembership.role).join(TownMembership, TownMembership.user_id == User.id)
                      .where(TownMembership.town_id == town.id).order_by(User.display_name)).all()
    return {"items": [{"id": u.id, "display_name": u.display_name, "role": r, "is_demo": u.is_demo} for u, r in rows],
            "note": "Role changes are not exposed in this demo; sample roles are fixed."}
