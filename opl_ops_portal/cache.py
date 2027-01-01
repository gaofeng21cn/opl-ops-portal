from __future__ import annotations

import threading
import time
from typing import Any, Callable, Dict, Tuple


class SnapshotCache:
    """Thread-safe bounded TTL cache with per-key single-flight coalescing (SE-R4 / SE-R5)."""

    def __init__(self, ttl_sec: float = 2.5, max_entries: int = 16) -> None:
        self._ttl_sec = max(0.0, float(ttl_sec))
        self._max_entries = max(4, int(max_entries))
        self._guard = threading.Lock()
        self._gen = 0
        self._entries: Dict[str, Tuple[float, int, Any]] = {}
        self._key_locks: Dict[str, threading.Lock] = {}
        self._key_lock_refs: Dict[str, int] = {}

    @property
    def ttl_sec(self) -> float:
        return self._ttl_sec

    def clear(self) -> None:
        with self._guard:
            self._entries.clear()

    def invalidate(self, key: str) -> None:
        with self._guard:
            self._entries.pop(key, None)

    def get_or_compute(self, key: str, compute_fn: Callable[[], Any]) -> Any:
        _, val = self.get_or_compute_with_gen(key, compute_fn)
        return val

    def get_or_compute_with_gen(self, key: str, compute_fn: Callable[[], Any]) -> Tuple[int, Any]:
        if self._ttl_sec <= 0.0:
            val = compute_fn()
            with self._guard:
                self._gen += 1
                return self._gen, val

        now = time.monotonic()
        with self._guard:
            hit = self._entries.get(key)
            if hit is not None and hit[0] > now:
                return hit[1], hit[2]
            key_lock = self._key_locks.get(key)
            if key_lock is None:
                if len(self._key_locks) >= self._max_entries * 2:
                    self._prune_locked(now)
                key_lock = threading.Lock()
                self._key_locks[key] = key_lock
            self._key_lock_refs[key] = self._key_lock_refs.get(key, 0) + 1

        try:
            with key_lock:
                now2 = time.monotonic()
                with self._guard:
                    hit2 = self._entries.get(key)
                    if hit2 is not None and hit2[0] > now2:
                        return hit2[1], hit2[2]

                val = compute_fn()
                exp = time.monotonic() + self._ttl_sec
                with self._guard:
                    self._gen += 1
                    gen = self._gen
                    if len(self._entries) >= self._max_entries:
                        self._prune_locked(time.monotonic())
                    self._entries[key] = (exp, gen, val)
                    return gen, val
        finally:
            with self._guard:
                refs = self._key_lock_refs.get(key, 0) - 1
                if refs <= 0:
                    self._key_lock_refs.pop(key, None)
                    if key not in self._entries and self._key_locks.get(key) is key_lock:
                        self._key_locks.pop(key, None)
                else:
                    self._key_lock_refs[key] = refs

    def _prune_locked(self, now: float) -> None:
        expired = [k for k, (exp, _, _) in self._entries.items() if exp <= now]
        for k in expired:
            self._entries.pop(k, None)
        while len(self._entries) >= self._max_entries:
            oldest_key = min(self._entries, key=lambda k: self._entries[k][0])
            self._entries.pop(oldest_key, None)
        active_keys = set(self._entries.keys())
        stale_locks = [
            k
            for k in list(self._key_locks.keys())
            if k not in active_keys and self._key_lock_refs.get(k, 0) == 0
        ]
        for k in stale_locks:
            self._key_locks.pop(k, None)
