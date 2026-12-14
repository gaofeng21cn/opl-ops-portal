from __future__ import annotations

import json
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List

from opl_ops_portal.cache import SnapshotCache
from opl_ops_portal.collector import PortalCollector
from opl_ops_portal.config import ConfigValidationError, validate_capabilities, validate_portal_config
from opl_ops_portal.providers.alertmanager import correlate_alerts
from opl_ops_portal.server import create_portal_server


class _MockMonitoringState:
    def __init__(self) -> None:
        self.query_calls = 0
        self.scalars: Dict[str, float] = {
            'count(up{job="node_exporter"} == 1)': 15.0,
            'count(up{job="node_exporter"})': 16.0,
            "avg(opl_zfs_pool_capacity_ratio)": 0.842,
            "sum(rate(node_disk_read_bytes_total[2m]))": 104857600.0,
            "sum(rate(node_disk_written_bytes_total[2m]))": 52428800.0,
        }
        self.prom_alerts: List[Dict[str, Any]] = []
        self.am_alerts: List[Dict[str, Any]] = []


def _start_mock_monitoring(state: _MockMonitoringState) -> tuple[ThreadingHTTPServer, int]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def do_GET(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            if parsed.path.endswith("/v1/query"):
                state.query_calls += 1
                qs = urllib.parse.parse_qs(parsed.query)
                expr = (qs.get("query") or [""])[0]
                if expr in state.scalars:
                    payload = {
                        "status": "success",
                        "data": {"resultType": "vector", "result": [{"metric": {}, "value": [1700000000, str(state.scalars[expr])]}]},
                    }
                else:
                    payload = {"status": "success", "data": {"resultType": "vector", "result": []}}
            elif parsed.path.endswith("/v1/alerts"):
                payload = {"status": "success", "data": {"alerts": state.prom_alerts}}
            elif parsed.path.endswith("/v2/alerts"):
                payload = state.am_alerts  # type: ignore[assignment]
            else:
                self.send_response(404)
                self.end_headers()
                return

            body = json.dumps(payload).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    srv.daemon_threads = True
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, srv.server_address[1]


class PortalEngineTests(unittest.TestCase):
    def test_schema_validation_rejects_invalid_port_and_duplicate_views(self) -> None:
        with self.assertRaises(ConfigValidationError):
            validate_portal_config({"upstreams": {"bad": {"port": 70000}}})
        with self.assertRaises(ConfigValidationError):
            validate_portal_config(
                {
                    "views": [
                        {"id": "overview", "navLabel": "A"},
                        {"id": "overview", "navLabel": "B"},
                    ]
                }
            )

    def test_single_flight_snapshot_cache_coalesces_concurrent_callers(self) -> None:
        cache = SnapshotCache(ttl_sec=5.0, max_entries=8)
        calls = 0
        calls_lock = threading.Lock()

        def slow_compute() -> Dict[str, int]:
            nonlocal calls
            with calls_lock:
                calls += 1
            time.sleep(0.08)
            return {"value": 42}

        results: List[Dict[str, int]] = []
        threads = [
            threading.Thread(target=lambda: results.append(cache.get_or_compute("snap", slow_compute)))
            for _ in range(10)
        ]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(calls, 1)
        self.assertEqual(len(results), 10)
        self.assertTrue(all(r["value"] == 42 for r in results))

    def test_alert_correlation_deduplicates_zfs_and_annotates_known_rma(self) -> None:
        prom_alerts = [
            {
                "state": "firing",
                "labels": {"alertname": "ZfsPoolCapacityHigh", "node": "gpu-01", "pool": "cache", "severity": "warning"},
                "annotations": {"summary": "ZFS pool cache >=85% on gpu-01", "description": "Capacity ratio is 91%."},
                "activeAt": "2026-12-13T01:00:00Z",
                "value": "0.91",
            },
            {
                "state": "firing",
                "labels": {"alertname": "DataFilesystemHigh", "node": "gpu-01", "device": "cache", "mountpoint": "/cache", "severity": "warning"},
                "annotations": {"summary": "Filesystem /cache >=88% on gpu-01", "description": "Usage is 94.8%."},
                "activeAt": "2026-12-13T01:00:00Z",
                "value": "0.948",
            },
            {
                "state": "firing",
                "labels": {"alertname": "SmartDiskUnhealthy", "node": "storage-01", "device": "sdbk", "severity": "critical"},
                "annotations": {"summary": "Disk sdbk unhealthy on storage-01"},
                "activeAt": "2026-12-13T02:00:00Z",
                "value": "0",
            },
            {
                "state": "firing",
                "labels": {"alertname": "Watchdog", "severity": "none"},
                "annotations": {"summary": "Deadman pipeline heartbeat"},
                "activeAt": "2026-12-13T00:00:00Z",
                "value": "1",
            },
        ]
        am_alerts = [
            {
                "labels": {"alertname": "ZfsPoolCapacityHigh", "node": "gpu-01", "pool": "cache", "severity": "warning"},
                "annotations": {"summary": "ZFS pool cache >=85% on gpu-01"},
                "status": {"state": "active", "silencedBy": [], "inhibitedBy": []},
            },
            {
                "labels": {"alertname": "DataFilesystemHigh", "node": "gpu-01", "device": "cache", "mountpoint": "/cache", "severity": "warning"},
                "annotations": {"summary": "Filesystem /cache >=88% on gpu-01"},
                "status": {"state": "active", "silencedBy": [], "inhibitedBy": []},
            },
            {
                "labels": {"alertname": "SmartDiskUnhealthy", "node": "storage-01", "device": "sdbk", "severity": "critical"},
                "annotations": {"summary": "Disk sdbk unhealthy on storage-01"},
                "status": {"state": "active", "silencedBy": [], "inhibitedBy": []},
            },
        ]
        alerts_cfg = {
            "dedupeRules": [
                {
                    "id": "zfs-mount-vs-pool",
                    "primaryAlert": "ZfsPoolCapacityHigh",
                    "duplicateAlert": "DataFilesystemHigh",
                    "matchLabels": ["node"],
                    "primaryKeyLabel": "pool",
                    "duplicateKeyLabel": "device",
                }
            ],
            "knownIssues": [
                {
                    "id": "rma-sdbk",
                    "match": {"alertname": "SmartDiskUnhealthy", "node": "storage-01"},
                    "category": "rma",
                    "badge": "RMA Pending",
                    "note": "Drive replacement scheduled",
                    "ack": True,
                }
            ],
        }
        caps = validate_capabilities({})
        res = correlate_alerts(prom_alerts, am_alerts, alerts_cfg, caps)

        self.assertEqual(res["counts"]["rawTotal"], 3)
        self.assertEqual(res["counts"]["deduped"], 1)
        self.assertEqual(res["counts"]["total"], 2)
        self.assertEqual(res["counts"]["actionable"], 1)
        self.assertEqual(res["counts"]["actionableCritical"], 0)
        self.assertEqual(res["counts"]["acknowledged"], 1)
        # Unacknowledged warning sorts before acknowledged critical RMA
        self.assertEqual(res["alerts"][0]["alertname"], "ZfsPoolCapacityHigh")
        self.assertEqual(len(res["alerts"][0]["mergedAlerts"]), 1)
        self.assertEqual(res["alerts"][1]["knownIssue"]["badge"], "RMA Pending")

    def test_state_machine_and_http_endpoints_end_to_end(self) -> None:
        mock_state = _MockMonitoringState()
        mock_state.prom_alerts = [
            {
                "state": "firing",
                "labels": {"alertname": "NodeDown", "node": "compute-04", "severity": "critical"},
                "annotations": {"summary": "Node compute-04 unreachable"},
                "activeAt": "2026-12-13T05:00:00Z",
                "value": "0",
            }
        ]
        mock_srv, mock_port = _start_mock_monitoring(mock_state)
        try:
            cfg = {
                "brand": {"parentName": "OPL", "productName": "Ops Console"},
                "providers": {
                    "prometheus": {"enabled": True, "baseUrl": f"http://127.0.0.1:{mock_port}"},
                    "alertmanager": {"enabled": True, "baseUrl": f"http://127.0.0.1:{mock_port}"},
                },
                "upstreams": {
                    "prometheus": {"label": "Prometheus", "host": "127.0.0.1", "port": mock_port, "required": True},
                    "alertmanager": {"label": "Alertmanager", "host": "127.0.0.1", "port": mock_port, "required": True},
                },
                "banner": {
                    "onlineNodesQuery": 'count(up{job="node_exporter"} == 1)',
                    "totalNodesQuery": 'count(up{job="node_exporter"})',
                },
                "kpiSection": {
                    "cards": [
                        {
                            "id": "pool-1",
                            "title": "Pool 1",
                            "headline": {"mode": "sum_rw", "unit": "bps"},
                            "capacity": {"query": "avg(opl_zfs_pool_capacity_ratio)"},
                            "rwSplit": {
                                "readQuery": "sum(rate(node_disk_read_bytes_total[2m]))",
                                "writeQuery": "sum(rate(node_disk_written_bytes_total[2m]))",
                            },
                        }
                    ]
                },
                "views": [{"id": "overview", "navLabel": "Overview", "kind": "native"}],
            }

            portal_srv, collector = create_portal_server(
                host="127.0.0.1",
                port=0,
                portal_config=cfg,
                capabilities={"snapshotCacheTtlSec": 3.0},
            )
            p_port = portal_srv.server_address[1]
            t = threading.Thread(target=portal_srv.serve_forever, daemon=True)
            t.start()
            base = f"http://127.0.0.1:{p_port}"
            try:
                with urllib.request.urlopen(f"{base}/api/summary", timeout=3) as r:
                    summary = json.loads(r.read().decode("utf-8"))
                self.assertEqual(summary["portal_state"], "critical")
                self.assertEqual(summary["nodes"], {"online": 15, "total": 16})
                self.assertAlmostEqual(summary["kpis"]["pool-1"]["headline"], 157286400.0)
                self.assertAlmostEqual(summary["kpis"]["pool-1"]["capacity"], 0.842)

                first_calls = mock_state.query_calls
                with urllib.request.urlopen(f"{base}/api/alerts", timeout=3) as r:
                    alerts = json.loads(r.read().decode("utf-8"))
                self.assertEqual(alerts["counts"]["actionableCritical"], 1)
                # Served from shared TTL snapshot cache without re-querying Prometheus
                self.assertEqual(mock_state.query_calls, first_calls)

                # Path traversal must be blocked
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(f"{base}/web/..%2Fpackage.json", timeout=3)
                self.assertEqual(ctx.exception.code, 403)
                ctx.exception.close()
            finally:
                portal_srv.shutdown()
                portal_srv.server_close()
                collector.close()
        finally:
            mock_srv.shutdown()
            mock_srv.server_close()

    def test_partial_tunnel_and_outage_states(self) -> None:
        # Allocate a closed ephemeral port
        import socket

        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            dead_port = s.getsockname()[1]

        mock_state = _MockMonitoringState()
        mock_srv, live_port = _start_mock_monitoring(mock_state)
        try:
            partial_cfg = validate_portal_config(
                {
                    "upstreams": {
                        "prometheus": {"label": "Prometheus", "port": live_port, "required": True},
                        "grafana": {"label": "Grafana", "port": dead_port, "required": True},
                    },
                    "views": [{"id": "overview", "navLabel": "Overview"}],
                }
            )
            c1 = PortalCollector(partial_cfg, validate_capabilities({"snapshotCacheTtlSec": 0}))
            try:
                s1 = c1.get_summary()
                self.assertEqual(s1["portal_state"], "partial_tunnel")
                self.assertIn("Grafana", s1["banner_title"])
            finally:
                c1.close()

            outage_cfg = validate_portal_config(
                {
                    "upstreams": {
                        "grafana": {"label": "Grafana", "port": dead_port, "required": True},
                    },
                    "views": [{"id": "overview", "navLabel": "Overview"}],
                }
            )
            c2 = PortalCollector(outage_cfg, validate_capabilities({"snapshotCacheTtlSec": 0}))
            try:
                s2 = c2.get_summary()
                self.assertEqual(s2["portal_state"], "outage")
                self.assertFalse(s2["tunnel_ok"])
            finally:
                c2.close()
        finally:
            mock_srv.shutdown()
            mock_srv.server_close()


if __name__ == "__main__":
    unittest.main()
