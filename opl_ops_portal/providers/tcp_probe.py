from __future__ import annotations

import concurrent.futures
import socket
from typing import Any, Dict


def probe_tcp_port(host: str, port: int, timeout: float = 0.4) -> bool:
    deadline = max(0.05, float(timeout))
    try:
        with socket.create_connection((host, int(port)), timeout=deadline):
            return True
    except OSError:
        return False


def probe_upstreams(upstreams_cfg: Dict[str, Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    if not upstreams_cfg:
        return {}

    results: Dict[str, Dict[str, Any]] = {}
    max_workers = min(12, max(1, len(upstreams_cfg)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
        futs = {
            pool.submit(
                probe_tcp_port,
                str(ucfg.get("host", "127.0.0.1")),
                int(ucfg["port"]),
                float(ucfg.get("timeoutSec", 0.4)),
            ): (name, ucfg)
            for name, ucfg in upstreams_cfg.items()
        }
        for fut in concurrent.futures.as_completed(futs):
            name, ucfg = futs[fut]
            try:
                up = bool(fut.result())
            except Exception:
                up = False
            results[name] = {
                "up": up,
                "host": str(ucfg.get("host", "127.0.0.1")),
                "port": int(ucfg["port"]),
                "label": str(ucfg.get("label", name)),
                "required": bool(ucfg.get("required", True)),
            }
    return results
