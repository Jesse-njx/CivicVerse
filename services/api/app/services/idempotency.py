"""Idempotency-Key support: bound to user + route + request-body hash.

Same key + same body -> original response replayed. Same key + different body -> 409.
"""
from __future__ import annotations

import hashlib
import json

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..errors import ApiError
from ..models import IdempotencyRecord


def body_hash(payload: dict) -> str:
    return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()


def lookup(db: Session, user_id: str, route: str, key: str | None, payload: dict) -> IdempotencyRecord | None:
    if not key:
        return None
    if len(key) > 120:
        raise ApiError(400, "bad_idempotency_key", "Idempotency-Key too long.")
    rec = db.scalar(select(IdempotencyRecord).where(
        IdempotencyRecord.user_id == user_id, IdempotencyRecord.route == route, IdempotencyRecord.key == key))
    if rec and rec.body_hash != body_hash(payload):
        raise ApiError(409, "idempotency_conflict", "Idempotency-Key was reused with a different request body.")
    return rec


def store(db: Session, user_id: str, route: str, key: str | None, payload: dict, status: int, response: dict) -> None:
    if key:
        db.add(IdempotencyRecord(user_id=user_id, route=route, key=key, body_hash=body_hash(payload),
                                 status_code=status, response_json=response))
