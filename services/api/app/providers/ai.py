"""AI provider interface + OpenAI-compatible adapter.

AI_MODE=live     -> OpenAICompatibleProvider (backend-only key)
AI_MODE=disabled -> DisabledProvider (callers fall back to rules)
AI_MODE=demo     -> DisabledProvider as well; we never fake a live LLM answer.

Interactive calls go through ChainProvider: primary (short timeout, no retries) -> fallback once -> caller
uses rules. Governance: timeout, max 2 retries with exponential backoff + jitter on 429/5xx (Retry-After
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


TIMEOUT_COOLDOWN_S = 45.0


class AIUnavailable(Exception):
    def __init__(self, reason: str, attempts: list[dict] | None = None):
        super().__init__(reason)
        self.reason = reason
        self.attempts = attempts or []


@dataclass
class AIResult:
    content: str | None
    tool_calls: list[dict]
    usage: dict | None
    latency_ms: int
    model: str | None = None  # the model id the provider REPORTS in its response (not the one requested)
    role: str = "primary"  # primary | fallback
    attempts: list[dict] = field(default_factory=list)  # earlier failed attempts in the chain


# Failures after which the chain tries the fallback provider.
FALLBACK_REASONS = {"timeout", "network", "upstream_error", "rate_limited", "payment_required", "circuit_open", "busy",
                    "bad_response", "http_404"}
REASON_TEXT = {
    "timeout": "timed out", "network": "could not be reached", "upstream_error": "returned a server error",
    "rate_limited": "was rate-limited", "payment_required": "has no credit (HTTP 402)",
    "circuit_open": "is paused after repeated failures", "busy": "was busy", "bad_response": "sent an unreadable reply",
    "session_quota_exceeded": "quota for this session is used up", "not_configured": "is not configured",
    "skipped_same_endpoint": "was skipped (same endpoint as the model that timed out)",
    "http_404": "is not known to the provider (HTTP 404)",
}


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
                 max_concurrent: int, max_per_session: int, transport: httpx.BaseTransport | None = None,
                 reasoning_effort: str = ""):
        self.reasoning_effort = reasoning_effort or ""
        self._payment_block_until = 0.0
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
        if time.monotonic() < self._payment_block_until:
            # A 402 means "no credit": do not hammer the endpoint; fail fast for 10 minutes.
            raise AIUnavailable("payment_required")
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
        if self.reasoning_effort:
            body["reasoning_effort"] = self.reasoning_effort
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
                    if isinstance(exc, httpx.TimeoutException):
                        # a stalled endpoint stays stalled for a while: use the next tier at once instead of making
                        # every request wait out the full timeout
                        with self._lock:
                            self._open_until = time.monotonic() + TIMEOUT_COOLDOWN_S
                    raise AIUnavailable("timeout" if isinstance(exc, httpx.TimeoutException) else "network") from exc
                if r.status_code == 429 or r.status_code >= 500:
                    if attempt <= retries:
                        ra = r.headers.get("retry-after")
                        delay = float(ra) if ra and ra.replace(".", "", 1).isdigit() else 0.5 * 2 ** attempt
                        time.sleep(min(delay, 8.0) + random.random() * 0.3)
                        continue
                    self._fail()
                    raise AIUnavailable("rate_limited" if r.status_code == 429 else "upstream_error")
                if r.status_code == 402:
                    with self._lock:
                        self._payment_block_until = time.monotonic() + 600
                        self.usage.failures += 1
                    raise AIUnavailable("payment_required")
                if r.status_code in (400, 422) and "reasoning_effort" in body:
                    # this provider does not accept the parameter: drop it for good and retry at once
                    body.pop("reasoning_effort")
                    self.reasoning_effort = ""
                    attempt -= 1
                    continue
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
        reported = data.get("model") if isinstance(data.get("model"), str) else None
        return AIResult(content=msg.get("content"), tool_calls=calls, usage=usage, latency_ms=latency,
                        model=reported)

    def _fail(self) -> None:
        with self._lock:
            self.usage.failures += 1
            self._consecutive_failures += 1
            if self._consecutive_failures >= 3:
                self._open_until = time.monotonic() + 60

    def _ok(self) -> None:
        with self._lock:
            self._consecutive_failures = 0


class ChainProvider(AIProvider):
    """Primary provider, then each fallback once, in order (the separate fallback provider, then the backup model on
    the primary key), on timeout / 5xx / 429 / 402 / connection errors. Callers fall back to deterministic rules
    when this raises. Interactive calls get a short timeout, no retries."""

    name = "openai_compatible"
    available = True

    def __init__(self, primary: OpenAICompatibleProvider, fallback: OpenAICompatibleProvider | None,
                 interactive_timeout: float, backup: OpenAICompatibleProvider | None = None):
        self.primary = primary
        self.fallback = fallback
        self.backup = backup
        self.fallbacks = [p for p in (fallback, backup) if p is not None]
        self.interactive_timeout = interactive_timeout
        self.usage = primary.usage  # metrics endpoint reads this

    @property
    def model(self) -> str:
        return self.primary.model

    def _pause_endpoint(self, stalled_provider) -> None:
        """Pause every model behind the endpoint and key that just timed out, not only the one that was called."""
        ep = (stalled_provider.base_url, stalled_provider._key)
        for q in [self.primary, *self.fallbacks]:
            if (q.base_url, q._key) == ep:
                q._open_until = max(q._open_until, time.monotonic() + TIMEOUT_COOLDOWN_S)

    def generate(self, messages, *, tools=None, tool_choice=None, session_key=None, max_tokens=None, retries=0,
                 timeout=None) -> AIResult:
        t = min(timeout or self.interactive_timeout, self.interactive_timeout)
        attempts: list[dict] = []
        try:
            res = self.primary.generate(messages, tools=tools, tool_choice=tool_choice, session_key=session_key,
                                        max_tokens=max_tokens, retries=0, timeout=t)
            res.role = "primary"
            return res
        except AIUnavailable as exc:
            attempts.append({"role": "primary", "requested_model": self.primary.model, "error": exc.reason})
            if not self.fallbacks or exc.reason not in FALLBACK_REASONS:
                raise AIUnavailable(exc.reason, attempts) from exc
        last = attempts[-1]["error"]
        stalled = {(self.primary.base_url, self.primary._key)} if last == "timeout" else set()
        if last == "timeout":
            self._pause_endpoint(self.primary)
        for fb in self.fallbacks:
            if (fb.base_url, fb._key) in stalled:
                # same endpoint and key as a provider that just timed out: it stalls with it, so do not wait again
                attempts.append({"role": "fallback", "requested_model": fb.model, "error": "skipped_same_endpoint"})
                continue
            try:
                res = fb.generate(messages, tools=tools, tool_choice=tool_choice, session_key=session_key,
                                  max_tokens=max_tokens, retries=0, timeout=t)
            except AIUnavailable as exc:
                attempts.append({"role": "fallback", "requested_model": fb.model, "error": exc.reason})
                last = exc.reason
                if exc.reason == "timeout":
                    stalled.add((fb.base_url, fb._key))
                    self._pause_endpoint(fb)
                continue
            res.role = "fallback"
            res.attempts = attempts
            return res
        raise AIUnavailable(last, attempts)


class EndpointMonitor(threading.Thread):
    """Background health probe for the primary endpoint.

    The upstream sometimes stalls for a minute or two for every model behind one key. Without this, the first user
    request during a stall waits out the whole timeout before the rule fallback answers. The probe sends a tiny request
    every `interval` seconds; if it does not answer within `probe_timeout`, every provider on that endpoint is paused,
    so user requests are answered by the next tier at once. A probe that answers lifts the pause."""

    def __init__(self, providers: list[OpenAICompatibleProvider], interval: float, probe_timeout: float = 5.0):
        super().__init__(daemon=True, name="ai-endpoint-monitor")
        self.target = providers[0]
        self.group = [q for q in providers if (q.base_url, q._key) == (self.target.base_url, self.target._key)]
        self.interval, self.probe_timeout = interval, probe_timeout
        self.stop_event = threading.Event()
        self.paused_by_probe = False
        self.last: dict = {"ok": None, "latency_ms": None, "checked_at": None}

    def probe_once(self) -> bool:
        p = self.target
        body = {"model": p.model, "messages": [{"role": "user", "content": "ok"}], "max_tokens": 1, "temperature": 0}
        if p.reasoning_effort:
            body["reasoning_effort"] = p.reasoning_effort
        t0 = time.monotonic()
        try:
            with httpx.Client(timeout=self.probe_timeout, transport=p._transport) as client:
                r = client.post(f"{p.base_url}/chat/completions", json=body,
                                headers={"Authorization": f"Bearer {p._key}"})
            ok = r.status_code < 500 and r.status_code != 429
        except httpx.HTTPError:
            ok = False
        with p._lock:
            if ok and self.paused_by_probe:
                for q in self.group:
                    q._open_until = 0.0
                    q._consecutive_failures = 0
            elif not ok:
                until = time.monotonic() + self.interval + self.probe_timeout + 5
                for q in self.group:
                    q._open_until = max(q._open_until, until)
            self.paused_by_probe = not ok
        self.last = {"ok": ok, "latency_ms": int((time.monotonic() - t0) * 1000), "checked_at": time.time()}
        if not ok:
            log.info("ai endpoint probe failed; endpoint paused until the next good probe")
        return ok

    def run(self) -> None:
        while not self.stop_event.is_set():
            try:
                self.probe_once()
            except Exception:  # noqa: BLE001 - the monitor must never take the app down
                log.exception("ai endpoint probe crashed")
            self.stop_event.wait(self.interval)


_monitor: EndpointMonitor | None = None


def start_monitor() -> EndpointMonitor | None:
    """Start the probe if a live primary provider is configured. Safe to call more than once."""
    global _monitor
    s = get_settings()
    p = get_provider()
    if _monitor is None and s.ai_health_probe_seconds > 0 and isinstance(p, ChainProvider):
        _monitor = EndpointMonitor([p.primary, *p.fallbacks], s.ai_health_probe_seconds)
        _monitor.start()
    return _monitor


def stop_monitor() -> None:
    global _monitor
    if _monitor is not None:
        _monitor.stop_event.set()
        _monitor = None


def monitor_status() -> dict | None:
    return dict(_monitor.last) if _monitor is not None else None


def describe_attempts(attempts: list[dict]) -> str:
    parts = [f"{'Primary' if a['role'] == 'primary' else 'Fallback'} model ({a['requested_model']}) "
             f"{REASON_TEXT.get(a['error'], a['error'])}" for a in attempts]
    return "; ".join(parts)


_provider: AIProvider | None = None


def get_provider() -> AIProvider:
    global _provider
    if _provider is None:
        s = get_settings()
        if s.ai_configured:
            common = dict(timeout=s.ai_timeout_seconds, max_tokens=s.ai_max_tokens,
                          max_concurrent=s.ai_max_concurrent, max_per_session=s.ai_max_requests_per_session)
            primary = OpenAICompatibleProvider(s.ai_base_url, s.ai_api_key, s.ai_model, **common,
                                               reasoning_effort=s.ai_reasoning_effort)
            fallback = (OpenAICompatibleProvider(s.ai_fallback_base_url, s.ai_fallback_api_key, s.ai_fallback_model,
                                                 **common, reasoning_effort=s.ai_fallback_reasoning_effort)
                        if s.ai_fallback_configured else None)
            backup = (OpenAICompatibleProvider(s.ai_base_url, s.ai_api_key, s.ai_backup_model, **common,
                                               reasoning_effort=s.ai_reasoning_effort)
                      if s.ai_backup_configured else None)
            _provider = ChainProvider(primary, fallback, s.ai_interactive_timeout_seconds, backup=backup)
        else:
            _provider = DisabledProvider()
    return _provider


def set_provider(p: AIProvider | None) -> None:
    global _provider
    _provider = p
