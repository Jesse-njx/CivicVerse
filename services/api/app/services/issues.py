"""Issue (ticket) domain service.

Every mutation writes the issue row, an issue_transitions row, the owner's notification and an
audit row in ONE transaction, guarded by an optimistic-lock `version`. SSE events are published
only after commit and carry IDs/status only.
"""
from __future__ import annotations

import secrets

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..db import utcnow
from ..errors import ApiError
from ..models import Issue, IssueAttachment, IssueTransition, Notification, Town, TownMembership, User
from . import state_machine as sm
from .audit import audit
from .broker import broker

CATEGORIES = ("roads", "lighting", "waste", "parks", "accessibility", "other")
PRIORITIES = ("low", "normal", "high")
REF_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def _new_ref(db: Session) -> str:
    for _ in range(10):
        ref = "SJ-" + "".join(secrets.choice(REF_ALPHABET) for _ in range(6))
        if not db.scalar(select(Issue.id).where(Issue.public_ref == ref)):
            return ref
    raise ApiError(503, "ref_exhausted", "Could not allocate a reference. Try again.")


def _next_seq(db: Session, issue_id: str) -> int:
    return (db.scalar(select(func.max(IssueTransition.seq)).where(IssueTransition.issue_id == issue_id)) or 0) + 1


def in_bounds(town: Town, lat: float, lon: float) -> bool:
    min_lon, min_lat, max_lon, max_lat = town.bounds
    return min_lat <= lat <= max_lat and min_lon <= lon <= max_lon


def create_issue(db: Session, *, town: Town, owner: User, description: str, category: str, lat: float, lon: float,
                 attachment_ids: list[str], suggestion: dict | None, location_source: str) -> tuple[Issue, list]:
    if category not in CATEGORIES:
        raise ApiError(422, "bad_category", "Unknown category.")
    if not in_bounds(town, lat, lon):
        raise ApiError(422, "out_of_bounds", f"The pinned location is outside the {town.name} demo area.")
    atts = []
    for aid in dict.fromkeys(attachment_ids):
        att = db.get(IssueAttachment, aid)
        # Attachments must belong to this user, this town, and not already be linked.
        if att is None or att.uploaded_by != owner.id or att.town_id != town.id or att.issue_id is not None:
            raise ApiError(422, "bad_attachment", "One of the attachments is not available.")
        atts.append(att)
    now = utcnow()
    sugg_cat = (suggestion or {}).get("suggested_category")
    sugg_pri = (suggestion or {}).get("suggested_priority")
    issue = Issue(
        town_id=town.id, owner_id=owner.id, public_ref=_new_ref(db), category=category,
        suggested_category=sugg_cat if sugg_cat in CATEGORIES else None,
        suggested_priority=sugg_pri if sugg_pri in PRIORITIES else None,
        suggestion_json=suggestion, description=description, lat=round(lat, 6), lon=round(lon, 6),
        location_source=location_source, status="submitted", version=1, created_at=now, updated_at=now,
    )
    db.add(issue)
    db.flush()
    for att in atts:
        att.issue_id = issue.id
    db.add(IssueTransition(issue_id=issue.id, kind="status", old_state=None, new_state="submitted",
                           actor_id=owner.id, reason="Submitted by resident", seq=1, ts=now))
    notif = Notification(user_id=owner.id, issue_id=issue.id, kind="issue_submitted",
                         payload_json={"public_ref": issue.public_ref, "status": "submitted", "version": 1}, created_at=now)
    db.add(notif)
    audit(db, town_id=town.id, actor_id=owner.id, action="issue.create", resource_type="issue", resource_id=issue.id,
          meta={"category": category, "attachments": len(atts)})
    events = [
        ("user", owner.id, _notif_event(notif, issue)),
        ("staff", town.id, _town_event("issue_created", issue)),
    ]
    return issue, events


def _notif_event(n: Notification, issue: Issue) -> dict:
    return {"type": "notification", "id": n.id, "kind": n.kind, "issue_id": issue.id,
            "public_ref": issue.public_ref, "status": issue.status, "version": issue.version,
            "created_at": n.created_at.isoformat()}


def _town_event(kind: str, issue: Issue) -> dict:
    return {"type": "town", "kind": kind, "issue_id": issue.id, "public_ref": issue.public_ref,
            "status": issue.status, "category": issue.category, "version": issue.version}


def publish(events: list) -> None:
    for scope, target, ev in events:
        if scope == "user":
            broker.publish_user(target, ev)
        else:
            broker.publish_staff(target, ev)


def _locked_update(db: Session, issue: Issue, expected_version: int, values: dict) -> None:
    res = db.execute(
        update(Issue).where(Issue.id == issue.id, Issue.version == expected_version)
        .values(version=expected_version + 1, updated_at=utcnow(), **values)
        .execution_options(synchronize_session=False)
    )
    if res.rowcount != 1:
        db.rollback()
        current = db.get(Issue, issue.id)
        raise ApiError(409, "version_conflict", "This issue was changed by someone else. Reload and try again.",
                       extra={"current_version": current.version if current else None,
                              "current_status": current.status if current else None})
    db.refresh(issue)


def transition(db: Session, *, issue: Issue, actor: User, to: str, reason: str | None, expected_version: int) -> list:
    old = issue.status
    if to == "assigned":
        raise ApiError(422, "use_assign", "Use the assign action to move an issue to 'assigned'.")
    err = sm.check(old, to, reason)
    if err:
        msg = {"illegal_transition": f"Cannot move an issue from '{old}' to '{to}'.",
               "reason_required": "A reason is required for this change.",
               "unknown_state": "Unknown state."}[err]
        raise ApiError(409 if err == "illegal_transition" else 422, err, msg,
                       extra={"allowed": sm.allowed_next(old), "current_status": old})
    if issue.version != expected_version:
        raise ApiError(409, "version_conflict", "This issue was changed by someone else. Reload and try again.",
                       extra={"current_version": issue.version, "current_status": issue.status})
    values = {"status": to}
    if to == "acknowledged" and old in ("resolved", "closed"):
        values["assigned_staff_id"] = None  # reopen clears assignment
    _locked_update(db, issue, expected_version, values)
    return _after_change(db, issue, actor, "status", old, to, reason, f"issue.transition.{to}")


def assign(db: Session, *, issue: Issue, actor: User, staff_id: str, expected_version: int) -> list:
    member = db.scalar(select(TownMembership).where(TownMembership.user_id == staff_id,
                                                    TownMembership.town_id == issue.town_id))
    if member is None or member.role not in ("staff", "admin"):
        raise ApiError(422, "bad_assignee", "Assignee must be staff of this town.")
    old = issue.status
    if old == "acknowledged":
        new = "assigned"
    elif old in ("assigned", "in_progress"):
        new = old  # reassignment, state unchanged
    else:
        raise ApiError(409, "illegal_transition", f"Cannot assign an issue in state '{old}'. Acknowledge it first.",
                       extra={"allowed": sm.allowed_next(old), "current_status": old})
    if issue.version != expected_version:
        raise ApiError(409, "version_conflict", "This issue was changed by someone else. Reload and try again.",
                       extra={"current_version": issue.version, "current_status": issue.status})
    staff = db.get(User, staff_id)
    _locked_update(db, issue, expected_version, {"status": new, "assigned_staff_id": staff_id})
    return _after_change(db, issue, actor, "assign", old, new, f"Assigned to {staff.display_name}", "issue.assign")


def set_priority(db: Session, *, issue: Issue, actor: User, priority: str, expected_version: int) -> list:
    if priority not in PRIORITIES:
        raise ApiError(422, "bad_priority", "Unknown priority.")
    if issue.version != expected_version:
        raise ApiError(409, "version_conflict", "This issue was changed by someone else. Reload and try again.",
                       extra={"current_version": issue.version, "current_status": issue.status})
    _locked_update(db, issue, expected_version, {"priority": priority})
    return _after_change(db, issue, actor, "note", issue.status, issue.status, f"Priority set to {priority}",
                         "issue.priority", notify=False)


def update_description(db: Session, *, issue: Issue, actor: User, addition: str, expected_version: int) -> list:
    if issue.status not in sm.OWNER_EDITABLE:
        raise ApiError(409, "not_editable", "Details can only be added before work is assigned.")
    if issue.version != expected_version:
        raise ApiError(409, "version_conflict", "This issue was changed. Reload and try again.",
                       extra={"current_version": issue.version, "current_status": issue.status})
    stamp = utcnow().strftime("%Y-%m-%d %H:%M UTC")
    new_desc = (issue.description + f"\n\n[Added by resident {stamp}] " + addition)[:4000]
    _locked_update(db, issue, expected_version, {"description": new_desc})
    return _after_change(db, issue, actor, "note", issue.status, issue.status, "Resident added details",
                         "issue.description_update", notify=False)


def _after_change(db: Session, issue: Issue, actor: User, kind: str, old: str, new: str, reason: str | None,
                  action: str, notify: bool = True) -> list:
    now = utcnow()
    db.add(IssueTransition(issue_id=issue.id, kind=kind, old_state=old, new_state=new, actor_id=actor.id,
                           reason=(reason or "")[:500] or None, seq=_next_seq(db, issue.id), ts=now))
    events = [("staff", issue.town_id, _town_event("issue_updated", issue))]
    if notify and actor.id != issue.owner_id:
        n = Notification(user_id=issue.owner_id, issue_id=issue.id, kind="status_changed" if kind != "assign" else "assigned",
                         payload_json={"public_ref": issue.public_ref, "status": issue.status, "version": issue.version,
                                       "from": old}, created_at=now)
        db.add(n)
        db.flush()
        events.append(("user", issue.owner_id, _notif_event(n, issue)))
    elif actor.id == issue.owner_id:
        events.append(("user", issue.owner_id, {"type": "issue_updated", "issue_id": issue.id,
                                                "status": issue.status, "version": issue.version}))
    audit(db, town_id=issue.town_id, actor_id=actor.id, action=action, resource_type="issue", resource_id=issue.id,
          meta={"from": old, "to": new, "version": issue.version})
    return events


def timeline(db: Session, issue: Issue) -> list[dict]:
    rows = db.execute(
        select(IssueTransition, User.display_name).join(User, User.id == IssueTransition.actor_id)
        .where(IssueTransition.issue_id == issue.id).order_by(IssueTransition.seq)
    ).all()
    out = []
    for t, actor_name in rows:
        out.append({"id": t.id, "kind": t.kind, "old_state": t.old_state, "new_state": t.new_state,
                    "reason": t.reason, "actor": actor_name if t.actor_id != issue.owner_id else "You (resident)",
                    "actor_role": "resident" if t.actor_id == issue.owner_id else "staff", "ts": t.ts.isoformat()})
    return out


def serialize(db: Session, issue: Issue, *, staff_view: bool) -> dict:
    atts = db.scalars(select(IssueAttachment).where(IssueAttachment.issue_id == issue.id)).all()
    assignee = db.get(User, issue.assigned_staff_id) if issue.assigned_staff_id else None
    data = {
        "id": issue.id, "public_ref": issue.public_ref, "town_id": issue.town_id, "category": issue.category,
        "suggested_category": issue.suggested_category, "suggested_priority": issue.suggested_priority,
        "suggestion": issue.suggestion_json, "priority": issue.priority, "description": issue.description,
        "location": {"lat": issue.lat, "lon": issue.lon, "source": issue.location_source},
        "status": issue.status, "status_label": sm.LABELS[issue.status], "version": issue.version,
        "allowed_next": sm.allowed_next(issue.status) if staff_view else [],
        "owner_can_edit": issue.status in sm.OWNER_EDITABLE,
        "assigned_staff": {"id": assignee.id, "display_name": assignee.display_name} if assignee else None,
        "attachments": [{"id": a.id, "mime": a.mime, "size": a.size, "width": a.width, "height": a.height,
                         "redaction_status": a.redaction_status,
                         "url": f"/api/v1/attachments/{a.id}/content"} for a in atts],
        "created_at": issue.created_at.isoformat(), "updated_at": issue.updated_at.isoformat(),
    }
    if staff_view:
        owner = db.get(User, issue.owner_id)
        data["reporter"] = {"display_name": owner.display_name if owner else "unknown"}
    return data
