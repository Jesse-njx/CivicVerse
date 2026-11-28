"""RFC 9457 Problem Details errors. Never leaks stack traces, paths, keys or prompts."""
from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger("civicverse")

TITLES = {
    400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 409: "Conflict",
    413: "Payload Too Large", 415: "Unsupported Media Type", 422: "Unprocessable Content",
    429: "Too Many Requests", 500: "Internal Server Error", 503: "Service Unavailable",
}


class ApiError(Exception):
    def __init__(self, status: int, code: str, detail: str, *, extra: dict | None = None, headers: dict | None = None):
        self.status, self.code, self.detail, self.extra, self.headers = status, code, detail, extra or {}, headers or {}


def problem(request: Request, status: int, code: str, detail: str, extra: dict | None = None, headers: dict | None = None):
    body = {
        "type": f"https://civicverse.local/problems/{code}",
        "title": TITLES.get(status, "Error"),
        "status": status,
        "detail": detail,
        "instance": request.url.path,
        "code": code,
        "request_id": getattr(request.state, "request_id", None),
    }
    if extra:
        body.update(extra)
    return JSONResponse(body, status_code=status, media_type="application/problem+json", headers=headers)


def install(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api(request: Request, exc: ApiError):
        return problem(request, exc.status, exc.code, exc.detail, exc.extra, exc.headers)

    @app.exception_handler(RequestValidationError)
    async def _val(request: Request, exc: RequestValidationError):
        errs = [
            {"loc": [str(p) for p in e.get("loc", [])], "msg": e.get("msg", "invalid")}
            for e in exc.errors()[:20]
        ]
        return problem(request, 422, "validation_error", "Request validation failed.", {"errors": errs})

    @app.exception_handler(StarletteHTTPException)
    async def _http(request: Request, exc: StarletteHTTPException):
        code = {404: "not_found", 405: "method_not_allowed"}.get(exc.status_code, "http_error")
        detail = exc.detail if isinstance(exc.detail, str) else "Request failed."
        return problem(request, exc.status_code, code, detail)

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception):
        log.exception("unhandled_error", extra={"request_id": getattr(request.state, "request_id", None)})
        return problem(request, 500, "internal_error", "An unexpected error occurred.")
