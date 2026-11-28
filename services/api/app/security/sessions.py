"""Server-side sessions: high-entropy token in an HttpOnly cookie, only its SHA-256 hash is stored.

A separate CSRF token (also hashed at rest) must accompany every unsafe request in the
X-CSRF-Token header, in addition to an Origin allowlist check.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import secrets

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import utcnow
from ..models import AuthSession

COOKIE_NAME = "cv_session"


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(db: Session, user_id: str) -> tuple[str, str, AuthSession]:
    token = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(24)
    s = AuthSession(
        token_hash=_hash(token),
        csrf_hash=_hash(csrf),
        user_id=user_id,
        expires_at=utcnow() + dt.timedelta(hours=get_settings().session_ttl_hours),
    )
    db.add(s)
    return token, csrf, s


def lookup(db: Session, token: str | None) -> AuthSession | None:
    if not token or len(token) > 200:
        return None
    s = db.scalar(select(AuthSession).where(AuthSession.token_hash == _hash(token)))
    if s is None or s.revoked_at is not None or s.expires_at <= utcnow():
        return None
    return s


def check_csrf(sess: AuthSession, provided: str | None) -> bool:
    if not provided:
        return False
    return hmac.compare_digest(sess.csrf_hash, _hash(provided))


def rotate_csrf(sess: AuthSession) -> str:
    csrf = secrets.token_urlsafe(24)
    sess.csrf_hash = _hash(csrf)
    return csrf


def revoke(db: Session, sess: AuthSession) -> None:
    sess.revoked_at = utcnow()
