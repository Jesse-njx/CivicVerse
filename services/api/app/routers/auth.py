"""Sample-role sign-in. Clearly labelled demo identities; no passwords, no fake OAuth.

The persona list is fixed server-side; a client cannot invent a role or escalate.
"""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..errors import ApiError
from ..models import Town, TownMembership, User
from ..security import ratelimit, sessions
from ..security.deps import Ctx, check_origin, get_ctx, get_pane
from ..services.audit import audit

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


class DemoLogin(BaseModel):
    persona: Literal["resident_a", "resident_b", "staff", "staff_parks", "admin"]


def _me(db: Session, user: User | None) -> dict:
    if user is None:
        return {"authenticated": False, "user": None, "memberships": []}
    rows = db.execute(select(TownMembership, Town).join(Town, Town.id == TownMembership.town_id)
                      .where(TownMembership.user_id == user.id)).all()
    return {"authenticated": True,
            "user": {"id": user.id, "display_name": user.display_name, "persona": user.persona, "is_demo": user.is_demo},
            "memberships": [{"town_id": t.id, "town_slug": t.slug, "role": m.role} for m, t in rows]}


@router.get("/session")
def get_session(response: Response, ctx: Ctx = Depends(get_ctx), db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return _me(db, ctx.user)


@router.post("/demo-login")
def demo_login(body: DemoLogin, request: Request, response: Response, db: Session = Depends(get_db)):
    check_origin(request)
    if not get_settings().demo_mode:
        raise ApiError(403, "demo_disabled", "Sample-role sign-in is disabled.")
    ratelimit.hit(f"login:{request.client.host if request.client else 'x'}", 30, 60)
    user = db.scalar(select(User).where(User.persona == body.persona, User.is_demo.is_(True)))
    if user is None:
        raise ApiError(503, "not_seeded", "Demo data is not seeded yet.")
    pane = get_pane(request)  # None = the normal session; "left"/"right" = a Live demo pane
    cookie_name, csrf_cookie = sessions.cookie_names(pane)
    scope = sessions.scope_for(pane)
    old = sessions.lookup(db, request.cookies.get(cookie_name), scope=scope)
    if old:
        sessions.revoke(db, old)
    token, csrf, _ = sessions.create_session(db, user.id, scope=scope)
    audit(db, town_id=None, actor_id=user.id, action="auth.demo_login", resource_type="session", resource_id=None,
          meta={"persona": body.persona, **({"pane": pane} if pane else {})})
    db.commit()
    s = get_settings()
    max_age = s.session_ttl_hours * 3600
    response.set_cookie(cookie_name, token, max_age=max_age, httponly=True, samesite="lax",
                        secure=s.cookie_secure, path="/")
    response.set_cookie(csrf_cookie, csrf, max_age=max_age, httponly=False, samesite="strict",
                        secure=s.cookie_secure, path="/")
    response.headers["Cache-Control"] = "no-store"
    return _me(db, user)


@router.post("/logout")
def logout(request: Request, response: Response, ctx: Ctx = Depends(get_ctx), db: Session = Depends(get_db)):
    check_origin(request)
    if ctx.session:
        sessions.revoke(db, ctx.session)
        audit(db, town_id=None, actor_id=ctx.user.id, action="auth.logout", resource_type="session", resource_id=None)
        db.commit()
    cookie_name, csrf_cookie = sessions.cookie_names(get_pane(request))
    response.delete_cookie(cookie_name, path="/")
    response.delete_cookie(csrf_cookie, path="/")
    return {"authenticated": False}
