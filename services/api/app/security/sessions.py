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
CSRF_COOKIE_NAME = "cv_csrf"

# Live demo view: each pane (iframe) of the split screen gets its own session in its own pair of cookies,
# so a resident and a staff member can be signed in side by side in one browser profile. The pane name only
# selects which cookie pair is read; the session itself is validated exactly like a main session, plus:
# the stored scope must match the pane, the user must be a demo persona, and DEMO_MODE must be on.
PANES = ("left", "right")


def scope_for(pane: str | None) -> str:
    return f"pane:{pane}" if pane else "main"


def cookie_names(pane: str | None) -> tuple[str, str]:
    """(session cookie, CSRF cookie) for the main session or a demo pane."""
    if not pane:
        return COOKIE_NAME, CSRF_COOKIE_NAME
    return f"{COOKIE_NAME}__{pane}", f"{CSRF_COOKIE_NAME}__{pane}"


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(db: Session, user_id: str, scope: str = "main") -> tuple[str, str, AuthSession]:
    token = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(24)
    s = AuthSession(
        token_hash=_hash(token),
        csrf_hash=_hash(csrf),
        user_id=user_id,
        scope=scope,
        expires_at=utcnow() + dt.timedelta(hours=get_settings().session_ttl_hours),
    )
    db.add(s)
    return token, csrf, s


def lookup(db: Session, token: str | None, scope: str = "main") -> AuthSession | None:
    if not token or len(token) > 200:
        return None
    s = db.scalar(select(AuthSession).where(AuthSession.token_hash == _hash(token)))
    if s is None or s.revoked_at is not None or s.expires_at <= utcnow():
        return None
    # A pane token presented in the main cookie (or another pane's cookie) is not valid, and vice versa.
    if (s.scope or "main") != scope:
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
