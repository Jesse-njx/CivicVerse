"""Audit log writer. Records actor/action/resource/result only - never sensitive payloads."""
from __future__ import annotations

from contextvars import ContextVar

from sqlalchemy.orm import Session

from ..models import AuditLog

request_id_var: ContextVar[str | None] = ContextVar("request_id", default=None)


def audit(db: Session, *, town_id: str | None, actor_id: str | None, action: str, resource_type: str,
          resource_id: str | None, result: str = "ok", meta: dict | None = None) -> AuditLog:
    row = AuditLog(town_id=town_id, actor_id=actor_id, action=action, resource_type=resource_type,
                   resource_id=resource_id, result=result, request_id=request_id_var.get(), meta_json=meta)
    db.add(row)
    return row


def audit_denied(session_factory, **kw) -> None:
    """Write a denied-action audit row in its own transaction (the main one is rolled back)."""
    db = session_factory()
    try:
        audit(db, result="denied", **kw)
        db.commit()
    finally:
        db.close()
