"""Small in-process sliding-window rate limiter (single-instance demo; documented limitation)."""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from ..errors import ApiError

_lock = threading.Lock()
_hits: dict[str, deque[float]] = defaultdict(deque)


def hit(key: str, limit: int, window_s: float) -> None:
    now = time.monotonic()
    with _lock:
        q = _hits[key]
        while q and q[0] <= now - window_s:
            q.popleft()
        if len(q) >= limit:
            retry = max(1, int(q[0] + window_s - now))
            raise ApiError(429, "rate_limited", "Too many requests. Please wait and try again.",
                           headers={"Retry-After": str(retry)})
        q.append(now)


def reset() -> None:
    with _lock:
        _hits.clear()
