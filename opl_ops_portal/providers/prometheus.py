from __future__ import annotations

import concurrent.futures
import math
import urllib.parse
from typing import Any, Dict, Iterable, List, Optional

from ..http_pool import BoundedHttpJsonPool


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

    def query_many(
        self, base_url: str, expressions: Iterable[str], timeout: float = 4.0
    ) -> Dict[str, Optional[float]]:
        unique = [e for e in dict.fromkeys(expressions) if e]
        if not unique:
            return {}
        out: Dict[str, Optional[float]] = {}
        # Cap concurrency at 4 so multiplexed SSH -L tunnels stay well below OpenSSH MaxSessions=10
        workers = min(4, len(unique))
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
            futs = {
                executor.submit(self.query_scalar, base_url, expr, timeout): expr
                for expr in unique
            }
            for fut in concurrent.futures.as_completed(futs):
                expr = futs[fut]
                try:
                    out[expr] = fut.result()
                except Exception:
                    out[expr] = None
        return out

    def query_vectors_many(
        self, base_url: str, expressions: Iterable[str], timeout: float = 4.0
    ) -> Dict[str, Optional[List[Dict[str, Any]]]]:
        unique = [e for e in dict.fromkeys(expressions) if e]
        if not unique:
            return {}
        out: Dict[str, Optional[List[Dict[str, Any]]]] = {}
        workers = min(4, len(unique))
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
            futs = {
                executor.submit(self.query_vector, base_url, expr, timeout): expr
                for expr in unique
            }
            for fut in concurrent.futures.as_completed(futs):
                expr = futs[fut]
                try:
                    out[expr] = fut.result()
                except Exception:
                    out[expr] = None
        return out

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
