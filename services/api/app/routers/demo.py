from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..errors import ApiError
from ..security.deps import Ctx, check_origin, get_town, require_role, require_user
from ..services import seed as seed_svc
from ..services.audit import audit

router = APIRouter(prefix="/api/v1/demo", tags=["demo"])


@router.post("/reset")
def reset(request: Request, ctx: Ctx = Depends(require_user), db: Session = Depends(get_db)):
    """Reset ONLY the isolated demo workspace (St. Jacobs demo). Admin or staff of that workspace."""
    check_origin(request)
    if not get_settings().demo_mode:
        raise ApiError(403, "demo_disabled", "Demo reset is disabled.")
    town = get_town(db, seed_svc.TOWN_SLUG)
    if not town.is_demo_workspace:
        raise ApiError(403, "not_demo_workspace", "Only the demo workspace can be reset.")
    require_role(ctx, town, "admin", "staff")
    result = seed_svc.reset_demo(db)
    audit(db, town_id=town.id, actor_id=ctx.user.id, action="demo.reset", resource_type="town", resource_id=town.id)
    db.commit()
    return {"status": "reset", **result}
