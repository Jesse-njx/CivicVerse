"""CivicVerse API (FastAPI)."""
from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request

from . import errors
from .config import get_settings
from .jobs import executor
from .routers import admin, assist, auth, demo, health, issues, public
from .services.audit import request_id_var
from .services.broker import broker


class JsonFormatter(logging.Formatter):
    SAFE = ("request_id", "path", "method", "status", "latency_ms", "provider", "usage", "job_id")

    def format(self, record: logging.LogRecord) -> str:
        d = {"ts": self.formatTime(record), "level": record.levelname, "logger": record.name, "msg": record.getMessage()}
        for k in self.SAFE:
            if hasattr(record, k):
                d[k] = getattr(record, k)
        if record.exc_info:
            d["exc"] = record.exc_info[0].__name__ if record.exc_info[0] else None
        return json.dumps(d, default=str)


def _setup_logging() -> None:
    h = logging.StreamHandler()
    h.setFormatter(JsonFormatter())
    root = logging.getLogger("civicverse")
    root.handlers = [h]
    root.setLevel(logging.INFO)
    root.propagate = False


PRIVATE_PREFIXES = ("/api/v1/me", "/api/v1/issues", "/api/v1/admin", "/api/v1/auth", "/api/v1/attachments",
                    "/api/v1/demo", "/api/v1/ai", "/api/v1/search")


@asynccontextmanager
async def lifespan(app: FastAPI):
    broker.bind_loop(asyncio.get_running_loop())
    try:
        executor.fail_orphans()
    except Exception:  # noqa: BLE001, S110 - db may not be migrated yet in some test setups
        pass
    from .providers.ai import start_monitor, stop_monitor

    start_monitor()
    yield
    stop_monitor()


def create_app() -> FastAPI:
    _setup_logging()
    s = get_settings()
    app = FastAPI(title="CivicVerse API", version="0.1.0", lifespan=lifespan,
                  docs_url="/api/docs" if s.env != "prod" else None, openapi_url="/api/openapi.json" if s.env != "prod" else None)
    errors.install(app)
    log = logging.getLogger("civicverse.http")

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        rid = request.headers.get("x-request-id")
        rid = rid if rid and len(rid) <= 64 and rid.replace("-", "").isalnum() else uuid.uuid4().hex
        request.state.request_id = rid
        token = request_id_var.set(rid)
        cl = request.headers.get("content-length")
        if cl and cl.isdigit() and int(cl) > s.max_upload_bytes + 1024 * 1024:
            from fastapi.responses import JSONResponse
            request_id_var.reset(token)
            return JSONResponse({"type": "https://civicverse.local/problems/payload_too_large", "title": "Payload Too Large",
                                 "status": 413, "detail": "Request body too large.", "instance": request.url.path,
                                 "code": "payload_too_large", "request_id": rid}, status_code=413,
                                media_type="application/problem+json")
        t0 = time.monotonic()
        try:
            response = await call_next(request)
        finally:
            request_id_var.reset(token)
        response.headers["X-Request-ID"] = rid
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("X-Frame-Options", "DENY")
        # The API serves data, not pages: lock it down. Swagger UI (/docs, /redoc) loads its own CDN assets.
        if not request.url.path.startswith(("/docs", "/redoc")):
            response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        response.headers.setdefault("Permissions-Policy", "camera=(), geolocation=(self), microphone=(self)")
        if request.url.path.startswith(PRIVATE_PREFIXES) and "no-store" not in response.headers.get("cache-control", ""):
            response.headers["Cache-Control"] = "no-store"
        if not request.url.path.endswith("/me/events"):
            log.info("request", extra={"request_id": rid, "method": request.method, "path": request.url.path,
                                       "status": response.status_code,
                                       "latency_ms": int((time.monotonic() - t0) * 1000)})
        return response

    for r in (health.router, auth.router, public.router, assist.router, issues.router, admin.router, demo.router):
        app.include_router(r)
    return app


app = create_app()
