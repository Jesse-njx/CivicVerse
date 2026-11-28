"""Staff dashboard figures, the needs-attention rules and the weekly council report.

Everything here is computed from the database at request time. Durations come from the ticket transition
log (one row per status change, with its timestamp). A median is only reported when at least MIN_SAMPLE
tickets reached that step, otherwise the value is None and the caller says "not enough data".
"""
from __future__ import annotations

import datetime as dt
import statistics

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import utcnow
from ..models import Issue, IssueTransition, Town, User
from . import state_machine as sm

MIN_SAMPLE = 3
STALE_HOURS = 72
LONG_WAIT_HOURS = 24


def _first_ts(db: Session, town_id: str, state: str) -> dict[str, dt.datetime]:
    return dict(db.execute(select(IssueTransition.issue_id, func.min(IssueTransition.ts))
                           .join(Issue, Issue.id == IssueTransition.issue_id)
                           .where(Issue.town_id == town_id, IssueTransition.new_state == state)
                           .group_by(IssueTransition.issue_id)).all())


def durations(db: Session, town_id: str) -> dict:
    """Hours from 'submitted' to the first 'acknowledged' and to the first 'resolved', per ticket."""
    submitted = dict(db.execute(select(IssueTransition.issue_id, IssueTransition.ts)
                                .join(Issue, Issue.id == IssueTransition.issue_id)
                                .where(Issue.town_id == town_id, IssueTransition.new_state == "submitted",
                                       IssueTransition.old_state.is_(None))).all())
    out = {}
    for key, state in (("acknowledge", "acknowledged"), ("resolve", "resolved")):
        hours = [(ts - submitted[i]).total_seconds() / 3600 for i, ts in _first_ts(db, town_id, state).items()
                 if i in submitted]
        enough = len(hours) >= MIN_SAMPLE
        out[key] = {"median_hours": round(statistics.median(hours), 1) if enough else None,
                    "sample_size": len(hours), "min_sample": MIN_SAMPLE}
    return out


def counts(db: Session, town_id: str) -> dict:
    by_status = dict(db.execute(select(Issue.status, func.count()).where(Issue.town_id == town_id)
                                .group_by(Issue.status)).all())
    cats = db.execute(select(Issue.category, Issue.status, func.count()).where(Issue.town_id == town_id)
                      .group_by(Issue.category, Issue.status)).all()
    by_cat: dict[str, dict[str, int]] = {}
    for c, s, n in cats:
        d = by_cat.setdefault(c, {"total": 0, "open": 0})
        d["total"] += n
        if s in sm.OPEN_STATES:
            d["open"] += n
    return {"status_counts": {s: by_status.get(s, 0) for s in sm.STATES}, "by_category": by_cat}


def _age_h(ts: dt.datetime, now: dt.datetime) -> float:
    return max(0.0, (now - ts).total_seconds() / 3600)


def attention(db: Session, town_id: str, now: dt.datetime | None = None, limit: int = 8) -> list[dict]:
    """Rule-based needs-attention list. The rules are fixed code, listed in RULES; no model is involved."""
    now = now or utcnow()
    rows = db.scalars(select(Issue).where(Issue.town_id == town_id, Issue.status.in_(sm.OPEN_STATES))).all()
    last_change = dict(db.execute(select(IssueTransition.issue_id, func.max(IssueTransition.ts))
                                  .where(IssueTransition.issue_id.in_([i.id for i in rows]))
                                  .group_by(IssueTransition.issue_id)).all()) if rows else {}
    items = []
    for i in rows:
        reasons: list[dict] = []
        age = _age_h(i.created_at, now)
        if i.status == "submitted":
            sev = 3 if age >= LONG_WAIT_HOURS else 2
            reasons.append({"rule": "unacknowledged", "label": f"Not acknowledged yet ({_fmt_h(age)} waiting)", "severity": sev})
        if i.priority == "high":
            reasons.append({"rule": "high_priority", "label": "High priority and still open", "severity": 3})
        if i.category == "accessibility":
            reasons.append({"rule": "accessibility", "label": "Accessibility barrier still open", "severity": 2})
        idle = _age_h(last_change.get(i.id, i.updated_at), now)
        if i.status != "submitted" and idle >= STALE_HOURS:
            reasons.append({"rule": "stale", "label": f"No status change for {_fmt_h(idle)}", "severity": 1})
        if reasons:
            items.append({"id": i.id, "public_ref": i.public_ref, "category": i.category, "status": i.status,
                          "status_label": sm.LABELS[i.status], "priority": i.priority,
                          "created_at": i.created_at.isoformat(), "age_hours": round(age, 1),
                          "severity": max(r["severity"] for r in reasons), "reasons": reasons})
    items.sort(key=lambda x: (-x["severity"], -x["age_hours"]))
    return items[:limit]


RULES = [
    {"rule": "unacknowledged", "text": "Status is Submitted (severity rises after 24 h waiting)"},
    {"rule": "high_priority", "text": "Priority set to High and the ticket is open"},
    {"rule": "accessibility", "text": "Accessibility category and the ticket is open"},
    {"rule": "stale", "text": f"Open, acknowledged, and no status change for {STALE_HOURS} h"},
]


def _fmt_h(h: float) -> str:
    if h < 1:
        return f"{max(1, round(h * 60))} min"
    if h < 48:
        return f"{round(h)} h"
    return f"{round(h / 24)} days"


def weekly_report(db: Session, town: Town, now: dt.datetime | None = None, days: int = 7) -> dict:
    now = now or utcnow()
    start = now - dt.timedelta(days=days)
    c = counts(db, town.id)
    new_in_period = db.scalar(select(func.count()).select_from(Issue)
                              .where(Issue.town_id == town.id, Issue.created_at >= start)) or 0
    resolved_in_period = db.scalar(select(func.count(func.distinct(IssueTransition.issue_id)))
                                   .join(Issue, Issue.id == IssueTransition.issue_id)
                                   .where(Issue.town_id == town.id, IssueTransition.new_state == "resolved",
                                          IssueTransition.ts >= start)) or 0
    open_rows = db.execute(select(Issue, User.display_name).outerjoin(User, User.id == Issue.assigned_staff_id)
                           .where(Issue.town_id == town.id, Issue.status.in_(sm.OPEN_STATES))
                           .order_by(Issue.created_at)).all()
    return {
        "town": {"name": town.name, "slug": town.slug},
        "generated_at": now.isoformat(),
        "period": {"start": start.isoformat(), "end": now.isoformat(), "days": days},
        "status_counts": c["status_counts"],
        "by_category": c["by_category"],
        "in_period": {"new_reports": new_in_period, "resolved": resolved_in_period},
        "durations": durations(db, town.id),
        "open_items": [{"id": i.id, "public_ref": i.public_ref, "category": i.category, "status": i.status,
                        "status_label": sm.LABELS[i.status], "priority": i.priority, "assignee": name,
                        "created_at": i.created_at.isoformat(), "age_days": round(_age_h(i.created_at, now) / 24, 1)}
                       for i, name in open_rows],
        "notice": "Demo portal - not sent to municipal authorities. Figures come from the CivicVerse demo database, "
                  "which includes seven seeded sample tickets (SJ-SAMP01 to SJ-SAMP07) with fixed timestamps.",
    }
