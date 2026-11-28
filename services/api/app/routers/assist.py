"""Search and concierge endpoints (public data only; owner-scoped lookups need a session)."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..security import ratelimit
from ..security.deps import Ctx, check_origin, get_ctx, get_town
from ..services import concierge
from ..services import search as search_svc
from ..services.audit import audit
from ..services.text import clean

router = APIRouter(prefix="/api/v1", tags=["search", "ai"])

RecordType = Literal["place", "service", "event", "business", "announcement"]


class SearchFilters(BaseModel):
    types: list[RecordType] | None = None


class SearchIn(BaseModel):
    town_id: str = Field(max_length=64)
    query: str = Field(min_length=1, max_length=200)
    locale: Literal["en", "fr"] = "en"
    filters: SearchFilters | None = None
    limit: int = Field(default=12, ge=1, le=50)


@router.post("/search")
def do_search(body: SearchIn, request: Request, ctx: Ctx = Depends(get_ctx), db: Session = Depends(get_db)):
    check_origin(request)
    t = get_town(db, body.town_id)
    ratelimit.hit(f"search:{request.client.host if request.client else 'x'}", 120, 60)
    results = search_svc.search(db, t.id, body.query, types=body.filters.types if body.filters else None, limit=body.limit)
    return {"query": body.query, "results": results, "cards": results[:6], "engine": "lexical (SQLite FTS5 bm25)",
            "scope": "published public records only"}


class ConciergeIn(BaseModel):
    town_id: str = Field(max_length=64)
    message: str = Field(min_length=1, max_length=600)
    locale: Literal["en", "fr"] = "en"
    context: dict | None = None
    use_ai: bool = False


@router.post("/ai/concierge")
def ask(body: ConciergeIn, request: Request, ctx: Ctx = Depends(get_ctx), db: Session = Depends(get_db)):
    check_origin(request)
    t = get_town(db, body.town_id)
    key = ctx.session.id if ctx.session else f"ip:{request.client.host if request.client else 'x'}"
    ratelimit.hit(f"concierge:{key}", 20, 60)
    msg = clean(body.message, 600)
    res = concierge.answer(db, t, msg, locale=body.locale, user=ctx.user, session_key=key,
                             use_ai=body.use_ai)
    audit(db, town_id=t.id, actor_id=ctx.user.id if ctx.user else None, action="concierge.ask",
          resource_type="concierge", resource_id=None,
          meta={"mode": res["mode"], "emergency": res["emergency"], "citations": len(res["citations"]),
                "action": (res.get("action") or {}).get("tool")})
    db.commit()
    return res
