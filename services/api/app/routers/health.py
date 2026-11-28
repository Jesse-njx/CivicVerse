from __future__ import annotations

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db, is_sqlite
from ..models import Town
from ..providers.ai import get_provider, monitor_status

router = APIRouter(tags=["health"])


@router.get("/healthz")
def healthz():
    return {"status": "ok"}


@router.get("/readyz")
def readyz(db: Session = Depends(get_db)):
    checks = {}
    try:
        db.execute(text("SELECT 1"))
        checks["database"] = "ok"
        checks["seeded"] = "ok" if db.scalar(select(func.count()).select_from(Town)) else "missing"
    except Exception:  # noqa: BLE001
        checks["database"] = "error"
    ok = checks.get("database") == "ok" and checks.get("seeded") == "ok"
    return JSONResponse({"status": "ready" if ok else "not_ready", "checks": checks}, status_code=200 if ok else 503)


@router.get("/api/v1/capabilities")
def capabilities():
    s = get_settings()
    p = get_provider()
    return {
        # Reported from configuration only - no provider is probed on this request.
        "ai": {"mode": s.ai_mode, "available": p.available, "provider": p.name if p.available else None,
               "model": s.ai_model if p.available else None, "grounded_concierge": True,
               "interactive_timeout_seconds": s.ai_interactive_timeout_seconds,
               "fallback_provider": {"configured": p.available and (s.ai_fallback_configured or s.ai_backup_configured),
                                     "model": (" then ".join(
                                         m for m in (s.ai_fallback_model if s.ai_fallback_configured else None,
                                                     s.ai_backup_model if s.ai_backup_configured else None) if m)
                                         or None) if p.available else None},
               "backup_model": {"configured": p.available and s.ai_backup_configured,
                                "model": s.ai_backup_model if p.available and s.ai_backup_configured else None,
                                "uses_primary_credentials": True},
               "reasoning_effort": (s.ai_reasoning_effort or None) if p.available else None,
               "endpoint_probe": monitor_status(),
               "fallback": "rule-based answers with citations",
               "chain": "primary model -> fallback model(s), once each -> rule-based answer"},
        "vision": {"available": False, "reason": "The configured model is text-only; photos are not analysed. "
                                                 "Category suggestions come from the description (rules, optionally AI)."},
        "search": {"engine": "sqlite_fts5" if is_sqlite() else "token_match", "vector": False},
        "geo": {"engine": "haversine+bbox", "approximate": True, "postgis": False},
        "map": {"basemap": "OpenFreeMap vector tiles (online, keyless)", "offline_fallback": "bundled OSM GeoJSON",
                "token_required": False},
        "tts": {"provider": "browser speechSynthesis (client-side capability detection)"},
        "stt": {"provider": "browser SpeechRecognition (client-side, consent required)"},
        "ocr": {"available": False},
        "notifications": {"in_app": True, "sse": True, "polling_fallback": True, "email": False, "sms": False},
        "municipal_ticket_integration": {"enabled": False, "note": "Demo portal - not sent to municipal authorities."},
        "database": "sqlite" if is_sqlite() else "postgresql",
        "demo_mode": s.demo_mode,
    }
