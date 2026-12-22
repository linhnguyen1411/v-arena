"""In-process pub/sub hub for live scoring SSE streams.

Single-process design: each subscriber holds a bounded asyncio.Queue; sync
endpoints publish from worker threads via loop.call_soon_threadsafe. Slow
consumers drop their oldest queued events instead of blocking publishers.
"""

from __future__ import annotations

import asyncio
import threading
from dataclasses import dataclass, field
from typing import Any

MAX_QUEUE_SIZE = 200


@dataclass
class Subscription:
    topics: set[str]
    loop: asyncio.AbstractEventLoop
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=MAX_QUEUE_SIZE))
    closed: bool = False


_LOCK = threading.Lock()
_SUBSCRIPTIONS: dict[int, Subscription] = {}
_NEXT_ID = 0


def subscribe(topics: list[str] | set[str], loop: asyncio.AbstractEventLoop | None = None) -> Subscription:
    global _NEXT_ID
    target_loop = loop or asyncio.get_running_loop()
    sub = Subscription(topics=set(topics), loop=target_loop)
    with _LOCK:
        _NEXT_ID += 1
        _SUBSCRIPTIONS[_NEXT_ID] = sub
    return sub


def unsubscribe(sub: Subscription) -> None:
    with _LOCK:
        sub.closed = True
        for key, value in list(_SUBSCRIPTIONS.items()):
            if value is sub:
                _SUBSCRIPTIONS.pop(key, None)
                break


def _deliver(queue: asyncio.Queue, payload: dict[str, Any]) -> None:
    while True:
        try:
            queue.put_nowait(payload)
            return
        except asyncio.QueueFull:
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                return


def publish(topics: list[str] | set[str], payload: dict[str, Any]) -> int:
    """Publish payload to every subscriber listening on any of the topics."""
    if not topics:
        return 0
    topic_set = set(topics)
    with _LOCK:
        targets = [
            sub
            for sub in _SUBSCRIPTIONS.values()
            if not sub.closed and (sub.topics & topic_set)
        ]
    delivered = 0
    for sub in targets:
        try:
            sub.loop.call_soon_threadsafe(_deliver, sub.queue, payload)
            delivered += 1
        except RuntimeError:
            # Subscriber loop is already closed.
            continue
    return delivered


def subscriber_count() -> int:
    with _LOCK:
        return len(_SUBSCRIPTIONS)
