"""Issue workflow state machine. The only source of truth for which transitions are legal.

submitted -> acknowledged -> assigned -> in_progress -> resolved -> closed
Extra rules:
  * submitted|acknowledged -> closed   only with a reason (duplicate / not actionable)
  * resolved|closed -> acknowledged    "reopen", reason required
  * -> assigned                        only through the assign endpoint (needs a staff member)
"""
from __future__ import annotations

STATES = ("submitted", "acknowledged", "assigned", "in_progress", "resolved", "closed")
OPEN_STATES = ("submitted", "acknowledged", "assigned", "in_progress")

TRANSITIONS: dict[str, set[str]] = {
    "submitted": {"acknowledged", "closed"},
    "acknowledged": {"assigned", "closed"},
    "assigned": {"in_progress"},
    "in_progress": {"resolved"},
    "resolved": {"closed", "acknowledged"},
    "closed": {"acknowledged"},
}

REASON_REQUIRED = {("submitted", "closed"), ("acknowledged", "closed"), ("resolved", "acknowledged"),
                   ("closed", "acknowledged")}

# States in which the resident may still edit/supplement their description.
OWNER_EDITABLE = {"submitted", "acknowledged"}

LABELS = {
    "submitted": "Submitted", "acknowledged": "Acknowledged", "assigned": "Assigned",
    "in_progress": "In progress", "resolved": "Resolved", "closed": "Closed",
}


def allowed_next(state: str) -> list[str]:
    return sorted(TRANSITIONS.get(state, set()), key=STATES.index)


def check(old: str, new: str, reason: str | None) -> str | None:
    """Return an error code if the transition is illegal, else None."""
    if new not in STATES:
        return "unknown_state"
    if new not in TRANSITIONS.get(old, set()):
        return "illegal_transition"
    if (old, new) in REASON_REQUIRED and not (reason and reason.strip()):
        return "reason_required"
    return None
