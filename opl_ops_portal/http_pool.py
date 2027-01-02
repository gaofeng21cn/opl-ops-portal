from __future__ import annotations

import http.client
import json
import queue
import threading
import urllib.parse
from typing import Any, Dict, Optional, Tuple


class BoundedHttpJsonPool:
    """Persistent keep-alive HTTP/1.1 connection pool with bounded capacity & deadlines (SE-R3)."""

    def __init__(
        self,
        max_conns_per_origin: int = 16,
        max_origins: int = 16,
        max_response_bytes: int = 4 * 1024 * 1024,
    ) -> None:
        self._max_conns = max(1, int(max_conns_per_origin))
        self._max_origins = max(2, int(max_origins))
        self._max_bytes = max(65536, int(max_response_bytes))
        self._lock = threading.Lock()
        self._pools: Dict[Tuple[str, str, int], queue.LifoQueue[http.client.HTTPConnection]] = {}

    @property
    def max_conns_per_origin(self) -> int:
        return self._max_conns

    def _get_pool(
        self, origin: Tuple[str, str, int]
    ) -> queue.LifoQueue[http.client.HTTPConnection]:
        with self._lock:
            pool = self._pools.get(origin)
            if pool is None:
                if len(self._pools) >= self._max_origins:
                    victim = next(iter(self._pools))
                    old_q = self._pools.pop(victim)
                    self._drain_queue(old_q)
                pool = queue.LifoQueue(maxsize=self._max_conns)
                self._pools[origin] = pool
            return pool

    @staticmethod
    def _drain_queue(q: queue.LifoQueue[http.client.HTTPConnection]) -> None:
        while True:
            try:
                conn = q.get_nowait()
                conn.close()
            except Exception:
                break

    def _checkout(
        self, scheme: str, host: str, port: int, timeout: float
    ) -> Tuple[http.client.HTTPConnection, bool]:
        pool = self._get_pool((scheme, host, port))
        try:
            conn = pool.get_nowait()
            if conn.sock is not None:
                conn.sock.settimeout(timeout)
            conn.timeout = timeout
            return conn, True
        except queue.Empty:
            pass

        if scheme == "https":
            return http.client.HTTPSConnection(host, port, timeout=timeout), False
        return http.client.HTTPConnection(host, port, timeout=timeout), False

    def _checkin(
        self, scheme: str, host: str, port: int, conn: http.client.HTTPConnection
    ) -> None:
        pool = self._get_pool((scheme, host, port))
        try:
            pool.put_nowait(conn)
        except queue.Full:
            conn.close()

    def close_all(self) -> None:
        with self._lock:
            pools = list(self._pools.values())
            self._pools.clear()
        for q in pools:
            self._drain_queue(q)

    def request_json(
        self,
        method: str,
        url: str,
        body: Optional[Any] = None,
        headers: Optional[Dict[str, str]] = None,
        timeout: float = 2.5,
        allow_error_json: bool = False,
    ) -> Any:
        verb = (method or "GET").upper()
        parsed = urllib.parse.urlsplit(url)
        scheme = (parsed.scheme or "http").lower()
        host = parsed.hostname or "localhost"
        port = parsed.port or (443 if scheme == "https" else 80)
        target = parsed.path or "/"
        if parsed.query:
            target = f"{target}?{parsed.query}"

        req_headers: Dict[str, str] = {
            "Accept": "application/json",
            "Connection": "keep-alive",
            "User-Agent": "opl-ops-portal/0.1",
        }
        if headers:
            req_headers.update(headers)

        payload_bytes: Optional[bytes] = None
        if body is not None:
            if isinstance(body, (bytes, bytearray)):
                payload_bytes = bytes(body)
            else:
                payload_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8")
                req_headers.setdefault("Content-Type", "application/json; charset=utf-8")
            req_headers["Content-Length"] = str(len(payload_bytes))

        deadline = max(0.2, float(timeout))
        max_attempts = 2 if verb == "GET" else 1
        last_err: Optional[BaseException] = None

        for attempt in range(max_attempts):
            conn, reused = self._checkout(scheme, host, port, deadline)
            try:
                conn.request(verb, target, body=payload_bytes, headers=req_headers)
                resp = conn.getresponse()
                raw = resp.read(self._max_bytes + 1)
                if len(raw) > self._max_bytes:
                    conn.close()
                    raise ValueError(f"Upstream payload exceeded {self._max_bytes} bytes")
                status = resp.status
                will_close = resp.will_close
                if not will_close:
                    self._checkin(scheme, host, port, conn)
                else:
                    conn.close()

                text = raw.decode("utf-8", errors="replace").strip() if raw else ""
                if status == 204 or not text:
                    parsed_body: Any = {}
                else:
                    try:
                        parsed_body = json.loads(text)
                    except json.JSONDecodeError:
                        parsed_body = text

                if 200 <= status < 300:
                    return (status, parsed_body) if allow_error_json else parsed_body

                if allow_error_json:
                    return status, parsed_body

                excerpt = text[:240].replace("\n", " ")
                raise RuntimeError(f"HTTP {status} from {host}:{port}: {excerpt}" if excerpt else f"HTTP {status} from {host}:{port}")
            except (
                http.client.RemoteDisconnected,
                BrokenPipeError,
                ConnectionResetError,
            ) as exc:
                conn.close()
                last_err = exc
                if verb != "GET" or not reused or attempt + 1 >= max_attempts:
                    raise
            except BaseException as exc:
                conn.close()
                last_err = exc
                raise

        if last_err is not None:
            raise last_err
        raise RuntimeError("Unexpected HTTP pool state")

    def get_json(self, url: str, timeout: float = 2.5) -> Any:
        return self.request_json("GET", url, timeout=timeout)
