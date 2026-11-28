"""Request-scoped auth context and role checks. Every check is enforced here on the backend."""
from __future__ import annotations

from dataclasses import dataclass

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..errors import ApiError
from ..models import AuthSession, Town, TownMembership, User
from . import sessions

UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}
CSRF_COOKIE = sessions.CSRF_COOKIE_NAME
PANE_HEADER = "x-cv-pane"


@dataclass
class Ctx:
    user: User | None
    session: AuthSession | None
    memberships: dict[str, str]  # town_id -> role

    @property
    def authenticated(self) -> bool:
        return self.user is not None

    def role_in(self, town_id: str) -> str:
        return self.memberships.get(town_id, "visitor") if self.user else "visitor"


def check_origin(request: Request) -> None:
    """Reject cross-site unsafe requests. Browsers always send Origin on cross-origin POSTs."""
    if request.method not in UNSAFE:
        return
    origin = request.headers.get("origin")
    allowed = get_settings().allowed_origins
    if origin is not None:
        if origin.rstrip("/") not in allowed:
            raise ApiError(403, "bad_origin", "Cross-origin request rejected.")
        return
    site = request.headers.get("sec-fetch-site")
    if site and site not in ("same-origin", "none"):
        raise ApiError(403, "bad_origin", "Cross-site request rejected.")


def get_pane(request: Request) -> str | None:
    """Which demo pane this request belongs to, if any.

    Unsafe requests may name a pane only in the X-CV-Pane header (custom headers cannot be sent
    cross-site without CORS). Safe GET requests may also use ?pane=, because EventSource and <img>
    cannot set headers. An unknown pane name is rejected rather than silently ignored.
    """
    pane = request.headers.get(PANE_HEADER)
    if pane is None and request.method not in UNSAFE:
        pane = request.query_params.get("pane")
    if pane is None or pane == "":
        return None
    if pane not in sessions.PANES:
        raise ApiError(400, "bad_pane", "Unknown demo pane.")
    if not get_settings().demo_mode:
        raise ApiError(403, "demo_disabled", "Demo panes are disabled.")
    return pane


def get_ctx(request: Request, db: Session = Depends(get_db)) -> Ctx:
    pane = get_pane(request)
    cookie_name, csrf_cookie = sessions.cookie_names(pane)
    sess = sessions.lookup(db, request.cookies.get(cookie_name), scope=sessions.scope_for(pane))
    if sess is None:
        return Ctx(None, None, {})
    user = db.get(User, sess.user_id)
    if user is None or (pane and not user.is_demo):
        return Ctx(None, None, {})
    rows = db.execute(select(TownMembership.town_id, TownMembership.role).where(TownMembership.user_id == user.id)).all()
    ctx = Ctx(user, sess, {t: r for t, r in rows})
    db.commit()  # end the read transaction so long-lived requests (SSE) don't pin a connection
    if request.method in UNSAFE:
        header = request.headers.get("x-csrf-token")
        cookie = request.cookies.get(csrf_cookie)
        if not header or header != cookie or not sessions.check_csrf(sess, header):
            raise ApiError(403, "csrf_failed", "Missing or invalid CSRF token.")
    return ctx


def require_user(ctx: Ctx = Depends(get_ctx)) -> Ctx:
    if not ctx.authenticated:
        raise ApiError(401, "unauthenticated", "Sign in with a sample role to continue.")
    return ctx


def get_town(db: Session, slug_or_id: str) -> Town:
    town = db.scalar(select(Town).where((Town.slug == slug_or_id) | (Town.id == slug_or_id)))
    if town is None:
        raise ApiError(404, "town_not_found", "Town not found.")
    return town


def require_role(ctx: Ctx, town: Town, *roles: str) -> str:
    if not ctx.authenticated:
        raise ApiError(401, "unauthenticated", "Sign in with a sample role to continue.")
    role = ctx.role_in(town.id)
    if role not in roles:
        raise ApiError(403, "forbidden", "Your role does not allow this action in this town.")
    return role
