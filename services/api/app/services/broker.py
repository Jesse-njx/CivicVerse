"""In-process SSE broker. Routes events only to the owning user, or to staff of the same town.

Events carry IDs and status only - never descriptions, photos or personal data.
Single-instance demo limitation: with several API processes you would need Redis pub/sub.
"""
from __future__ import annotations

import asyncio
import threading
from dataclasses import dataclass, field


@dataclass(eq=False)
class Subscriber:
    user_id: str
    staff_towns: set[str]
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=200))


class Broker:
    def __init__(self) -> None:
        self.loop: asyncio.AbstractEventLoop | None = None
        self._subs: set[Subscriber] = set()
        self._lock = threading.Lock()

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop

    def count(self, user_id: str | None = None) -> int:
        with self._lock:
            return sum(1 for s in self._subs if user_id is None or s.user_id == user_id)

    def subscribe(self, user_id: str, staff_towns: set[str]) -> Subscriber:
        sub = Subscriber(user_id, staff_towns)
        with self._lock:
            self._subs.add(sub)
        return sub

    def unsubscribe(self, sub: Subscriber) -> None:
        with self._lock:
            self._subs.discard(sub)

    def _deliver(self, targets: list[Subscriber], event: dict) -> None:
        loop = self.loop
        if loop is None or loop.is_closed():
            return

        def put():
            for s in targets:
                try:
                    s.queue.put_nowait(event)
                except asyncio.QueueFull:
                    pass

        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        if running is loop:
            put()
        else:
            loop.call_soon_threadsafe(put)

    def publish_user(self, user_id: str, event: dict) -> None:
        with self._lock:
            targets = [s for s in self._subs if s.user_id == user_id]
        self._deliver(targets, event)

    def publish_staff(self, town_id: str, event: dict) -> None:
        with self._lock:
            targets = [s for s in self._subs if town_id in s.staff_towns]
        self._deliver(targets, event)


broker = Broker()
