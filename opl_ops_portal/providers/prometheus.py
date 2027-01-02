from __future__ import annotations

import concurrent.futures
import math
import socket
import threading
import time
import urllib.parse
from typing import Any, Callable, Dict, Iterable, List, Optional, TypeVar

from ..http_pool import BoundedHttpJsonPool

_T = TypeVar("_T")


class PrometheusProvider:
    """Read-only Prometheus HTTP query & alert provider using bounded keep-alive pooling."""

    def __init__(self, pool: BoundedHttpJsonPool) -> None:
        self._pool = pool

    def query_scalar(
        self, base_url: str, expr: str, timeout: float = 2.5
    ) -> Optional[float]:
        root = base_url.rstrip("/")
        endpoint = "/".join([root, "api", "v1", "query"])
        url = f"{endpoint}?query={urllib.parse.quote(expr)}"
        data = self._pool.get_json(url, timeout=timeout)
        if not isinstance(data, dict) or data.get("status") != "success":
            return None
        results = data.get("data", {}).get("result", [])
        if not results:
            return 0.0
        try:
            val = float(results[0]["value"][1])
            return val if math.isfinite(val) else None
        except (KeyError, IndexError, TypeError, ValueError):
            return None

    def query_vector(
        self, base_url: str, expr: str, timeout: float = 2.5
    ) -> Optional[List[Dict[str, Any]]]:
        root = base_url.rstrip("/")
        endpoint = "/".join([root, "api", "v1", "query"])
        url = f"{endpoint}?query={urllib.parse.quote(expr)}"
        data = self._pool.get_json(url, timeout=timeout)
        if not isinstance(data, dict) or data.get("status") != "success":
            return None
        results = data.get("data", {}).get("result", [])
        if not isinstance(results, list):
            return None
        samples: List[Dict[str, Any]] = []
        for item in results:
            if not isinstance(item, dict):
                continue
            metric = item.get("metric")
            raw_val = item.get("value")
            if not isinstance(metric, dict) or not isinstance(raw_val, list) or len(raw_val) < 2:
                continue
            try:
                fval = float(raw_val[1])
            except (TypeError, ValueError):
                continue
            if not math.isfinite(fval):
                continue
            samples.append(
                {
                    "metric": {str(k): str(v) for k, v in metric.items()},
                    "value": fval,
                }
            )
        return samples

    def _run_batch(
        self,
        expressions: Iterable[str],
        worker_fn: Callable[[str], _T],
        abort_event: Optional[threading.Event] = None,
    ) -> Dict[str, Optional[_T]]:
        unique = [e for e in dict.fromkeys(expressions) if e]
        if not unique:
            return {}
        out: Dict[str, Optional[_T]] = {}
        shared_abort = abort_event if abort_event is not None else threading.Event()
        pool_cap = min(16, max(1, self._pool.max_conns_per_origin))
        workers = min(pool_cap, len(unique))

        def _exec(expr: str) -> Optional[_T]:
            if shared_abort.is_set():
                return None
            try:
                return worker_fn(expr)
            except (socket.timeout, TimeoutError, ConnectionRefusedError):
                # Isolate stalled/unreachable upstreams so queued queries fail fast in one timeout wave.
                shared_abort.set()
                return None
            except Exception:
                return None

        if workers <= 1:
            for expr in unique:
                out[expr] = _exec(expr)
            return out

        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
            futs = {executor.submit(_exec, expr): expr for expr in unique}
            for fut in concurrent.futures.as_completed(futs):
                out[futs[fut]] = fut.result()
        return out

    def query_many(
        self,
        base_url: str,
        expressions: Iterable[str],
        timeout: float = 4.0,
        abort_event: Optional[threading.Event] = None,
    ) -> Dict[str, Optional[float]]:
        return self._run_batch(
            expressions,
            lambda expr: self.query_scalar(base_url, expr, timeout),
            abort_event=abort_event,
        )

    def query_vectors_many(
        self,
        base_url: str,
        expressions: Iterable[str],
        timeout: float = 4.0,
        abort_event: Optional[threading.Event] = None,
    ) -> Dict[str, Optional[List[Dict[str, Any]]]]:
        return self._run_batch(
            expressions,
            lambda expr: self.query_vector(base_url, expr, timeout),
            abort_event=abort_event,
        )

    def fetch_firing_alerts(
        self, base_url: str, timeout: float = 2.5
    ) -> List[Dict[str, Any]]:
        root = base_url.rstrip("/")
        url = "/".join([root, "api", "v1", "alerts"])
        data = self._pool.get_json(url, timeout=timeout)
        if not isinstance(data, dict) or data.get("status") != "success":
            return []
        raw_alerts = data.get("data", {}).get("alerts", [])
        if not isinstance(raw_alerts, list):
            return []
        return [
            a
            for a in raw_alerts
            if isinstance(a, dict) and a.get("state") == "firing"
        ]

    @staticmethod
    def _normalize_matrix_series(raw_results: Any) -> List[Dict[str, Any]]:
        if not isinstance(raw_results, list):
            return []
        series: List[Dict[str, Any]] = []
        for item in raw_results:
            if not isinstance(item, dict):
                continue
            metric = item.get("metric")
            raw_vals = item.get("values")
            if not isinstance(metric, dict) or not isinstance(raw_vals, list):
                continue
            points: List[List[Optional[float]]] = []
            for pair in raw_vals:
                if not isinstance(pair, list) or len(pair) < 2:
                    continue
                try:
                    ts_val = float(pair[0])
                except (TypeError, ValueError):
                    continue
                if not math.isfinite(ts_val):
                    continue
                try:
                    fv = float(pair[1])
                    norm_v: Optional[float] = fv if math.isfinite(fv) else None
                except (TypeError, ValueError):
                    norm_v = None
                points.append([ts_val, norm_v])
            if points:
                series.append(
                    {
                        "metric": {str(k): str(v) for k, v in metric.items()},
                        "values": points,
                    }
                )
        return series

    def query_range(
        self,
        base_url: str,
        expr: str,
        start: float,
        end: float,
        step: int,
        timeout: float = 5.0,
    ) -> Optional[List[Dict[str, Any]]]:
        root = base_url.rstrip("/")
        endpoint = "/".join([root, "api", "v1", "query_range"])
        qs = urllib.parse.urlencode(
            {
                "query": expr,
                "start": f"{float(start):.3f}",
                "end": f"{float(end):.3f}",
                "step": str(max(1, int(step))),
            }
        )
        data = self._pool.get_json(f"{endpoint}?{qs}", timeout=timeout)
        if not isinstance(data, dict) or data.get("status") != "success":
            return None
        return self._normalize_matrix_series(data.get("data", {}).get("result", []))

    def query_ranges_many(
        self,
        base_url: str,
        expressions: Iterable[str],
        start: float,
        end: float,
        step: int,
        timeout: float = 5.0,
        abort_event: Optional[threading.Event] = None,
    ) -> Dict[str, Optional[List[Dict[str, Any]]]]:
        return self._run_batch(
            expressions,
            lambda expr: self.query_range(base_url, expr, start, end, step, timeout),
            abort_event=abort_event,
        )

    def query_instant_raw(
        self, base_url: str, expr: str, timeout: float = 5.0
    ) -> Dict[str, Any]:
        root = base_url.rstrip("/")
        endpoint = "/".join([root, "api", "v1", "query"])
        qs = urllib.parse.urlencode({"query": expr})
        t0 = time.monotonic()
        status_code, body = self._pool.request_json(
            "GET", f"{endpoint}?{qs}", timeout=timeout, allow_error_json=True
        )
        duration_ms = round((time.monotonic() - t0) * 1000.0, 1)
        if isinstance(body, dict):
            return {
                "httpStatus": status_code,
                "status": body.get("status") or ("success" if 200 <= status_code < 300 else "error"),
                "data": body.get("data"),
                "errorType": body.get("errorType"),
                "error": body.get("error"),
                "durationMs": duration_ms,
            }
        return {
            "httpStatus": status_code,
            "status": "error",
            "data": None,
            "errorType": "upstream_error",
            "error": str(body)[:240],
            "durationMs": duration_ms,
        }

    def query_range_raw(
        self,
        base_url: str,
        expr: str,
        start: float,
        end: float,
        step: int,
        timeout: float = 5.0,
    ) -> Dict[str, Any]:
        root = base_url.rstrip("/")
        endpoint = "/".join([root, "api", "v1", "query_range"])
        qs = urllib.parse.urlencode(
            {
                "query": expr,
                "start": f"{float(start):.3f}",
                "end": f"{float(end):.3f}",
                "step": str(max(1, int(step))),
            }
        )
        t0 = time.monotonic()
        status_code, body = self._pool.request_json(
            "GET", f"{endpoint}?{qs}", timeout=timeout, allow_error_json=True
        )
        duration_ms = round((time.monotonic() - t0) * 1000.0, 1)
        if isinstance(body, dict):
            data = body.get("data")
            if body.get("status") == "success" and isinstance(data, dict):
                data = {
                    "resultType": data.get("resultType", "matrix"),
                    "result": self._normalize_matrix_series(data.get("result", [])),
                }
            return {
                "httpStatus": status_code,
                "status": body.get("status") or ("success" if 200 <= status_code < 300 else "error"),
                "data": data,
                "errorType": body.get("errorType"),
                "error": body.get("error"),
                "durationMs": duration_ms,
            }
        return {
            "httpStatus": status_code,
            "status": "error",
            "data": None,
            "errorType": "upstream_error",
            "error": str(body)[:240],
            "durationMs": duration_ms,
        }

    def list_metric_names(self, base_url: str, timeout: float = 3.0) -> List[str]:
        root = base_url.rstrip("/")
        url = "/".join([root, "api", "v1", "label", "__name__", "values"])
        data = self._pool.get_json(url, timeout=timeout)
        if not isinstance(data, dict) or data.get("status") != "success":
            return []
        vals = data.get("data")
        if not isinstance(vals, list):
            return []
        names = sorted({str(v) for v in vals if isinstance(v, str) and v})
        return names[:4000]
