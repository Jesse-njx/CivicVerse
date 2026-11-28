"""AI provider interface + OpenAI-compatible adapter.

AI_MODE=live     -> OpenAICompatibleProvider (backend-only key)
AI_MODE=disabled -> DisabledProvider (callers fall back to rules)
AI_MODE=demo     -> DisabledProvider as well; we never fake a live LLM answer.

Governance: timeout, max 2 retries with exponential backoff + jitter on 429/5xx (Retry-After
respected), a concurrency semaphore, a per-session request quota and a simple circuit breaker.
Usage numbers are recorded only when the provider returns them.
"""
from __future__ import annotations

import json
import logging
import random
import threading
import time
from dataclasses import dataclass, field

import httpx

from ..config import get_settings

log = logging.getLogger("civicverse.ai")


class AIUnavailable(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


@dataclass
class AIResult:
    content: str | None
    tool_calls: list[dict]
    usage: dict | None
    latency_ms: int


@dataclass
class Usage:
    requests: int = 0
    failures: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    per_session: dict[str, int] = field(default_factory=dict)


class AIProvider:
    name = "base"
    available = False

    def generate(self, messages: list[dict], *, tools: list[dict] | None = None, tool_choice=None,
                 session_key: str | None = None, max_tokens: int | None = None, retries: int = 2,
                 timeout: float | None = None) -> AIResult:  # pragma: no cover
        raise AIUnavailable("not_configured")


class DisabledProvider(AIProvider):
    name = "disabled"
    available = False


class OpenAICompatibleProvider(AIProvider):
    name = "openai_compatible"
    available = True

    def __init__(self, base_url: str, api_key: str, model: str, *, timeout: float, max_tokens: int,
                 max_concurrent: int, max_per_session: int, transport: httpx.BaseTransport | None = None):
        self.base_url = base_url.rstrip("/")
        self._key = api_key
        self.model = model
        self.timeout = timeout
        self.max_tokens = max_tokens
        self.max_per_session = max_per_session
        self._sem = threading.BoundedSemaphore(max_concurrent)
        self._transport = transport
        self._lock = threading.Lock()
        self._consecutive_failures = 0
        self._open_until = 0.0
        self.usage = Usage()

    def _quota(self, session_key: str | None) -> None:
        if not session_key:
            return
        with self._lock:
            n = self.usage.per_session.get(session_key, 0)
            if n >= self.max_per_session:
                raise AIUnavailable("session_quota_exceeded")
            self.usage.per_session[session_key] = n + 1

    def generate(self, messages, *, tools=None, tool_choice=None, session_key=None, max_tokens=None, retries=2,
                 timeout=None) -> AIResult:
        if time.monotonic() < self._open_until:
            raise AIUnavailable("circuit_open")
        self._quota(session_key)
        if not self._sem.acquire(timeout=5):
            raise AIUnavailable("busy")
        try:
            return self._call(messages, tools, tool_choice, max_tokens or self.max_tokens, retries,
                              timeout or self.timeout)
        finally:
            self._sem.release()

    def _call(self, messages, tools, tool_choice, max_tokens, retries, timeout) -> AIResult:
        body: dict = {"model": self.model, "messages": messages, "temperature": 0.1, "max_tokens": max_tokens}
        if tools:
            body["tools"] = tools
            if tool_choice:
                body["tool_choice"] = tool_choice
        headers = {"Authorization": f"Bearer {self._key}", "Content-Type": "application/json"}
        attempt = 0
        t0 = time.monotonic()
        with httpx.Client(timeout=timeout, transport=self._transport) as client:
            while True:
                attempt += 1
                try:
                    r = client.post(f"{self.base_url}/chat/completions", headers=headers, json=body)
                except (httpx.TimeoutException, httpx.TransportError) as exc:
                    if attempt <= retries:
                        time.sleep(min(4.0, 0.5 * 2 ** attempt) + random.random() * 0.3)
                        continue
                    self._fail()
                    raise AIUnavailable("timeout" if isinstance(exc, httpx.TimeoutException) else "network") from exc
                if r.status_code == 429 or r.status_code >= 500:
                    if attempt <= retries:
                        ra = r.headers.get("retry-after")
                        delay = float(ra) if ra and ra.replace(".", "", 1).isdigit() else 0.5 * 2 ** attempt
                        time.sleep(min(delay, 8.0) + random.random() * 0.3)
                        continue
                    self._fail()
                    raise AIUnavailable("rate_limited" if r.status_code == 429 else "upstream_error")
                if r.status_code >= 400:
                    self._fail()
                    raise AIUnavailable(f"http_{r.status_code}")
                break
        try:
            data = r.json()
            msg = data["choices"][0]["message"]
        except (ValueError, KeyError, IndexError) as exc:
            self._fail()
            raise AIUnavailable("bad_response") from exc
        self._ok()
        usage = data.get("usage")
        with self._lock:
            self.usage.requests += 1
            if isinstance(usage, dict):
                self.usage.prompt_tokens += int(usage.get("prompt_tokens") or 0)
                self.usage.completion_tokens += int(usage.get("completion_tokens") or 0)
        calls = []
        for tc in msg.get("tool_calls") or []:
            fn = tc.get("function") or {}
            try:
                args = json.loads(fn.get("arguments") or "{}")
            except ValueError:
                args = None
            calls.append({"name": fn.get("name"), "arguments": args})
        latency = int((time.monotonic() - t0) * 1000)
        log.info("ai_call", extra={"provider": self.name, "latency_ms": latency, "status": r.status_code,
                                   "usage": usage if isinstance(usage, dict) else None})
        return AIResult(content=msg.get("content"), tool_calls=calls, usage=usage, latency_ms=latency)

    def _fail(self) -> None:
        with self._lock:
            self.usage.failures += 1
            self._consecutive_failures += 1
            if self._consecutive_failures >= 3:
                self._open_until = time.monotonic() + 60

    def _ok(self) -> None:
        with self._lock:
            self._consecutive_failures = 0


_provider: AIProvider | None = None


def get_provider() -> AIProvider:
    global _provider
    if _provider is None:
        s = get_settings()
        if s.ai_configured:
            _provider = OpenAICompatibleProvider(
                s.ai_base_url, s.ai_api_key, s.ai_model, timeout=s.ai_timeout_seconds, max_tokens=s.ai_max_tokens,
                max_concurrent=s.ai_max_concurrent, max_per_session=s.ai_max_requests_per_session)
        else:
            _provider = DisabledProvider()
    return _provider


def set_provider(p: AIProvider | None) -> None:
    global _provider
    _provider = p
