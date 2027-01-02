from __future__ import annotations

import json
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List

from opl_ops_portal.cache import SnapshotCache
from opl_ops_portal.collector import PortalCollector
from opl_ops_portal.config import (
    PACKAGE_ROOT,
    ConfigValidationError,
    validate_capabilities,
    validate_portal_config,
)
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
        self.vectors: Dict[str, List[Dict[str, Any]]] = {}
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
                if expr in state.vectors:
                    payload = {
                        "status": "success",
                        "data": {"resultType": "vector", "result": state.vectors[expr]},
                    }
                elif expr in state.scalars:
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

    class MockHTTPServer(ThreadingHTTPServer):
        request_queue_size = 64
        daemon_threads = True

    srv = MockHTTPServer(("127.0.0.1", 0), Handler)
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

    def test_public_overview_redaction_cache_and_bounds(self) -> None:
        mock_state = _MockMonitoringState()
        mock_state.scalars.update(
            {
                "count(up{job=\"cluster_nodes\"} == 1)": 31.0,
                "count(up{job=\"cluster_nodes\"})": 31.0,
                "count(node_cpu_seconds_total{job=\"cluster_nodes\",mode=\"idle\"})": 1824.0,
                "100 * (1 - avg(rate(node_cpu_seconds_total{job=\"cluster_nodes\",mode=\"idle\"}[2m])))": 12.345,
                "sum(node_memory_MemTotal_bytes{job=\"cluster_nodes\"})": 5.0 * (1024 ** 4),
                "sum(node_memory_MemAvailable_bytes{job=\"cluster_nodes\"})": 4.25 * (1024 ** 4),
                "sum(slurm_jobs_running)": 7.0,
                "sum(slurm_jobs_pending)": 2.0,
                "sum(gpu_total_a)": 8.0,
                "count(gpu_free_a)": 6.0,
                "100 * avg(gpu_util_a)": 24.6,
                "100 * sum(gpu_vram_used_a)": 18.2,
                "sum(gpu_total_inf)": 24.0,
                "100 * avg(gpu_util_inf)": 31.4,
                "100 * sum(gpu_vram_used_inf)": 91.2,
                "avg(pool_ratio)": 0.8027,
                "sum(pool_avail)": 432.2 * (1024 ** 4),
                "sum(pool_total)": 700.0 * (1024 ** 4),
                "min(svc_portal_up)": 1.0,
            }
        )
        mock_state.prom_alerts = [
            {
                "state": "firing",
                "labels": {"alertname": "SensitiveHostAlert", "node": "secret-compute-node-09", "severity": "critical"},
                "annotations": {"summary": "Secret internal message at 198.51.100.77"},
                "activeAt": "2026-12-15T01:00:00Z",
                "value": "1",
            }
        ]
        mock_srv, mock_port = _start_mock_monitoring(mock_state)
        try:
            cfg = {
                "brand": {"parentName": "OPL", "productName": "Ops Console"},
                "providers": {
                    "prometheus": {"enabled": True, "baseUrl": f"http://127.0.0.1:{mock_port}"},
                    "alertmanager": {"enabled": False},
                },
                "upstreams": {
                    "prometheus": {"label": "Prometheus", "host": "127.0.0.1", "port": mock_port, "required": True},
                    "helper": {"label": "Helper", "host": "127.0.0.1", "port": mock_port, "required": False},
                },
                "banner": {
                    "onlineNodesQuery": "count(up{job=\"node_exporter\"} == 1)",
                    "totalNodesQuery": "count(up{job=\"node_exporter\"})",
                },
                "publicOverview": {
                    "statusLabels": {
                        "operational": "Cluster operational",
                        "degraded": "Partial degradation",
                        "unavailable": "Telemetry unavailable",
                    },
                    "cluster": {
                        "nodesOnlineQuery": "count(up{job=\"cluster_nodes\"} == 1)",
                        "nodesTotalQuery": "count(up{job=\"cluster_nodes\"})",
                        "fallbackNodesTotal": 31,
                        "cpuCoresTotalQuery": "count(node_cpu_seconds_total{job=\"cluster_nodes\",mode=\"idle\"})",
                        "cpuUtilPctQuery": "100 * (1 - avg(rate(node_cpu_seconds_total{job=\"cluster_nodes\",mode=\"idle\"}[2m])))",
                        "memTotalBytesQuery": "sum(node_memory_MemTotal_bytes{job=\"cluster_nodes\"})",
                        "memAvailBytesQuery": "sum(node_memory_MemAvailable_bytes{job=\"cluster_nodes\"})",
                        "jobsRunningQuery": "sum(slurm_jobs_running)",
                        "jobsPendingQuery": "sum(slurm_jobs_pending)",
                    },
                    "gpus": [
                        {
                            "id": "pool-a",
                            "label": "Accelerator A",
                            "partition": "gpu-a",
                            "mode": "slurm",
                            "totalQuery": "sum(gpu_total_a)",
                            "freeQuery": "count(gpu_free_a)",
                            "utilPctQuery": "100 * avg(gpu_util_a)",
                            "vramUsedPctQuery": "100 * sum(gpu_vram_used_a)",
                        },
                        {
                            "id": "inf-b",
                            "label": "Inference B",
                            "partition": "reserved",
                            "mode": "inference",
                            "totalQuery": "sum(gpu_total_inf)",
                            "utilPctQuery": "100 * avg(gpu_util_inf)",
                            "vramUsedPctQuery": "100 * sum(gpu_vram_used_inf)",
                        },
                    ],
                    "storage": [
                        {
                            "id": "fast",
                            "label": "Fast Pool",
                            "pathHint": "/pool/fast",
                            "ratioQuery": "avg(pool_ratio)",
                            "availBytesQuery": "sum(pool_avail)",
                            "totalBytesQuery": "sum(pool_total)",
                            "warnPct": 80,
                            "dangerPct": 90,
                        }
                    ],
                    "services": [
                        {"id": "portal", "label": "Portal", "query": "min(svc_portal_up)", "required": True},
                        {"id": "helper", "label": "Helper", "upstream": "helper", "required": False},
                    ],
                },
                "views": [{"id": "overview", "navLabel": "Overview", "kind": "native"}],
            }

            portal_srv, collector = create_portal_server(
                host="127.0.0.1",
                port=0,
                portal_config=cfg,
                capabilities={
                    "snapshotCacheTtlSec": 30.0,
                    "publicOverview": True,
                    "publicOverviewCacheTtlSec": 30.0,
                },
            )
            p_port = portal_srv.server_address[1]
            t = threading.Thread(target=portal_srv.serve_forever, daemon=True)
            t.start()
            base = f"http://127.0.0.1:{p_port}"
            try:
                # Populate /api/summary cache first to ensure /api/public-overview uses an independent cache key
                with urllib.request.urlopen(f"{base}/api/summary", timeout=3) as r:
                    self.assertEqual(r.status, 200)
                calls_after_summary = mock_state.query_calls

                # 1. GET & concurrent single-flight verification
                results: List[Dict[str, Any]] = []

                def fetch_public() -> None:
                    with urllib.request.urlopen(f"{base}/api/public-overview", timeout=3) as r:
                        self.assertEqual(r.status, 200)
                        results.append(json.loads(r.read().decode("utf-8")))

                workers = [threading.Thread(target=fetch_public) for _ in range(10)]
                for w in workers:
                    w.start()
                for w in workers:
                    w.join()

                self.assertEqual(len(results), 10)
                calls_after_public = mock_state.query_calls
                self.assertEqual(calls_after_public - calls_after_summary, 19)

                payload = results[0]
                serialized = json.dumps(payload, ensure_ascii=False)
                self.assertEqual(payload["status"], "operational")
                self.assertEqual(payload["cache_ttl_sec"], 30)
                self.assertEqual(payload["cluster"]["nodes_online"], 31)
                self.assertEqual(payload["cluster"]["cpu_cores_total"], 1824)
                self.assertAlmostEqual(payload["cluster"]["cpu_util_pct"], 12.3)
                self.assertAlmostEqual(payload["cluster"]["mem_avail_tib"], 4.25)
                self.assertEqual(payload["cluster"]["jobs_running"], 7)
                self.assertEqual(payload["gpus"][0]["free"], 6)
                self.assertEqual(payload["gpus"][0]["busy"], 2)
                self.assertIsNone(payload["gpus"][1]["free"])
                self.assertEqual(payload["storage"][0]["level"], "warn")
                self.assertEqual([s["status"] for s in payload["services"]], ["up", "up"])
                # Redaction checks: zero alert details or hostnames/IPs leaked
                self.assertNotIn("SensitiveHostAlert", serialized)
                self.assertNotIn("secret-compute-node-09", serialized)
                self.assertNotIn("198.51.100.77", serialized)
                self.assertNotIn("127.0.0.1", serialized)

                # Subsequent hit served from 30s public cache without extra Prometheus queries
                with urllib.request.urlopen(f"{base}/api/public-overview", timeout=3) as r:
                    self.assertEqual(r.status, 200)
                self.assertEqual(mock_state.query_calls, calls_after_public)

                # Pre-gzipped ETag + conditional 304 Not Modified on /api/public-overview
                import gzip
                import http.client

                pub_conn = http.client.HTTPConnection("127.0.0.1", p_port, timeout=3)
                try:
                    pub_conn.request("GET", "/api/public-overview", headers={"Accept-Encoding": "gzip"})
                    r_gz = pub_conn.getresponse()
                    gz_body = r_gz.read()
                    self.assertEqual(r_gz.status, 200)
                    self.assertEqual(r_gz.getheader("Content-Encoding"), "gzip")
                    pub_etag = r_gz.getheader("ETag")
                    self.assertTrue(pub_etag and pub_etag.startswith('"'))
                    self.assertEqual(json.loads(gzip.decompress(gz_body).decode("utf-8"))["status"], "operational")

                    pub_conn.request("GET", "/api/public-overview", headers={"If-None-Match": pub_etag})
                    r_304 = pub_conn.getresponse()
                    self.assertEqual(r_304.read(), b"")
                    self.assertEqual(r_304.status, 304)
                finally:
                    pub_conn.close()

                # HEAD method supported
                head_req = urllib.request.Request(f"{base}/api/public-overview", method="HEAD")
                with urllib.request.urlopen(head_req, timeout=3) as r:
                    self.assertEqual(r.status, 200)
                    self.assertEqual(r.read(), b"")

                # Strict path match (nested path -> 404)
                with self.assertRaises(urllib.error.HTTPError) as nested_ctx:
                    urllib.request.urlopen(f"{base}/ops-portal/api/public-overview", timeout=3)
                self.assertEqual(nested_ctx.exception.code, 404)
                nested_ctx.exception.close()
            finally:
                portal_srv.shutdown()
                portal_srv.server_close()
                collector.close()
        finally:
            mock_srv.shutdown()
            mock_srv.server_close()

        # 2. Offline Prometheus degrades gracefully without 500, and disabled capability returns 404
        import socket

        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            dead_port = s.getsockname()[1]

        offline_cfg = validate_portal_config(
            {
                "providers": {"prometheus": {"enabled": True, "baseUrl": f"http://127.0.0.1:{dead_port}"}},
                "upstreams": {"prometheus": {"label": "Prometheus", "port": dead_port, "required": True}},
                "publicOverview": {
                    "cluster": {"fallbackNodesTotal": 31},
                    "services": [{"id": "portal", "label": "Portal", "query": "min(svc_portal_up)", "required": True}],
                },
                "views": [{"id": "overview", "navLabel": "Overview"}],
            }
        )
        srv_off, col_off = create_portal_server(
            host="127.0.0.1",
            port=0,
            portal_config=offline_cfg,
            capabilities={"publicOverview": True, "publicOverviewCacheTtlSec": 30.0},
        )
        t_off = threading.Thread(target=srv_off.serve_forever, daemon=True)
        t_off.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{srv_off.server_address[1]}/api/public-overview", timeout=3) as r:
                self.assertEqual(r.status, 200)
                off_payload = json.loads(r.read().decode("utf-8"))
            self.assertEqual(off_payload["status"], "unavailable")
            self.assertEqual(off_payload["cluster"]["nodes_total"], 31)
            self.assertIsNone(off_payload["cluster"]["nodes_online"])
            self.assertEqual(off_payload["services"][0]["status"], "unknown")
        finally:
            srv_off.shutdown()
            srv_off.server_close()
            col_off.close()

        srv_dis, col_dis = create_portal_server(
            host="127.0.0.1",
            port=0,
            portal_config=offline_cfg,
            capabilities={"publicOverview": False},
        )
        t_dis = threading.Thread(target=srv_dis.serve_forever, daemon=True)
        t_dis.start()
        try:
            with self.assertRaises(urllib.error.HTTPError) as dis_ctx:
                urllib.request.urlopen(f"http://127.0.0.1:{srv_dis.server_address[1]}/api/public-overview", timeout=3)
            self.assertEqual(dis_ctx.exception.code, 404)
            dis_ctx.exception.close()
        finally:
            srv_dis.shutdown()
            srv_dis.server_close()
            col_dis.close()

    def test_public_overview_auto_mode_and_service_summary_redaction(self) -> None:
        mock_state = _MockMonitoringState()
        mock_state.scalars.update(
            {
                "count(up{job=\"cluster_nodes\"} == 1)": 4.0,
                "count(up{job=\"cluster_nodes\"})": 4.0,
                "sum(gpu_total_auto)": 8.0,
                "count(gpu_free_auto)": 6.0,
                "100 * avg(gpu_util_auto)": 75.0,
                "100 * sum(gpu_vram_auto)": 90.0,
                "max(infer_active_auto)": 1.0,
            }
        )
        mock_srv, mock_port = _start_mock_monitoring(mock_state)
        try:
            import tempfile
            from pathlib import Path
            with tempfile.TemporaryDirectory() as td:
                cs_file = Path(td) / "compute-status.json"
                cs_file.write_text(
                    json.dumps(
                        {
                            "schemaVersion": 2,
                            "collectedAt": "2026-12-23T00:00:00Z",
                            "collectorHost": "mgt-ha",
                            "derivedState": "operational",
                            "domains": {
                                "compute": {"status": "ok", "collectedAt": "2026-12-23T00:00:00Z", "staleAfterSec": 180, "error": ""},
                                "scheduler": {"status": "ok", "collectedAt": "2026-12-23T00:00:00Z", "staleAfterSec": 180, "error": ""},
                                "storage": {"status": "ok", "collectedAt": "2026-12-23T00:00:00Z", "staleAfterSec": 1200, "error": ""},
                            },
                            "scheduler": {
                                "kind": "slurm",
                                "ok": True,
                                "state": "operational",
                                "summary": {
                                    "totalNodes": 1,
                                    "onlineNodes": 1,
                                    "allocCores": 0,
                                    "idleCores": 64,
                                    "totalCores": 64,
                                    "runningJobs": 0,
                                    "pendingJobs": 0,
                                    "preemptibleJobs": 0,
                                    "userThrottledJobs": 0,
                                },
                                "partitions": [],
                                "nodes": {},
                            },
                            "hardwareGroups": [],
                            "nodes": [
                                {
                                    "nodeId": "accel-01",
                                    "hostName": "accel-01",
                                    "displayName": "accel-01",
                                    "hardwareGroup": "hw-accel",
                                    "roleLabel": "8×96GB",
                                    "nodeMode": "inference_service",
                                    "serviceSummary": "DemoLLM-Flash · 2×TP4 EngineX (198.51.100.12:8001)",
                                    "ok": True,
                                    "state": "operational",
                                    "cpuUtilPct1m": 12.0,
                                    "cpuCores": 64,
                                    "memoryUsedGib": 120.0,
                                    "memoryTotalGib": 512.0,
                                    "memoryPct": 23.4,
                                    "scheduler": {},
                                    "gpus": [],
                                }
                            ],
                            "storageVolumes": [],
                            "userResources": [],
                        }
                    ),
                    encoding="utf-8",
                )
                cfg = validate_portal_config(
                    {
                        "providers": {
                            "prometheus": {"enabled": True, "baseUrl": f"http://127.0.0.1:{mock_port}"},
                            "computeStatus": {"enabled": True, "filePath": str(cs_file)},
                        },
                        "upstreams": {
                            "prometheus": {"label": "Prometheus", "port": mock_port, "required": True},
                        },
                        "publicOverview": {
                            "cluster": {
                                "nodesOnlineQuery": "count(up{job=\"cluster_nodes\"} == 1)",
                                "nodesTotalQuery": "count(up{job=\"cluster_nodes\"})",
                            },
                            "gpus": [
                                {
                                    "id": "accel-auto",
                                    "label": "Accel Auto",
                                    "nodeId": "accel-01",
                                    "partition": "gpu-auto",
                                    "mode": "auto",
                                    "inferenceActiveQuery": "max(infer_active_auto)",
                                    "totalQuery": "sum(gpu_total_auto)",
                                    "freeQuery": "count(gpu_free_auto)",
                                    "utilPctQuery": "100 * avg(gpu_util_auto)",
                                    "vramUsedPctQuery": "100 * sum(gpu_vram_auto)",
                                }
                            ],
                        },
                        "views": [{"id": "overview", "navLabel": "Overview"}],
                    }
                )
                srv_a, col_a = create_portal_server(
                    host="127.0.0.1",
                    port=0,
                    portal_config=cfg,
                    capabilities={
                        "publicOverview": True,
                        "publicOverviewCacheTtlSec": 0.0,
                        "computeStatus": True,
                        "computeStatusCacheTtlSec": 0.0,
                    },
                )
                t_a = threading.Thread(target=srv_a.serve_forever, daemon=True)
                t_a.start()
                base = f"http://127.0.0.1:{srv_a.server_address[1]}"
                try:
                    with urllib.request.urlopen(f"{base}/api/public-overview", timeout=3) as r:
                        p_inf = json.loads(r.read().decode("utf-8"))
                    g_inf = p_inf["gpus"][0]
                    self.assertEqual(g_inf["mode"], "inference")
                    self.assertIsNone(g_inf["free"])
                    self.assertIsNone(g_inf["busy"])
                    self.assertEqual(g_inf["service_summary"], "DemoLLM-Flash · 2×TP4 EngineX")
                    self.assertNotIn("198.51.100.12", json.dumps(p_inf, ensure_ascii=False))

                    # Flip inferenceActiveQuery -> 0.0: pool auto-transitions back to Slurm mode
                    mock_state.scalars["max(infer_active_auto)"] = 0.0
                    with urllib.request.urlopen(f"{base}/api/public-overview", timeout=3) as r:
                        p_slurm = json.loads(r.read().decode("utf-8"))
                    g_slurm = p_slurm["gpus"][0]
                    self.assertEqual(g_slurm["mode"], "slurm")
                    self.assertEqual(g_slurm["free"], 6)
                    self.assertEqual(g_slurm["busy"], 2)
                    self.assertIsNone(g_slurm["service_summary"])
                finally:
                    srv_a.shutdown()
                    srv_a.server_close()
                    col_a.close()
        finally:
            mock_srv.shutdown()
            mock_srv.server_close()

    def test_infra_map_companion_file_and_live_vector_telemetry(self) -> None:
        import tempfile
        from pathlib import Path
        from opl_ops_portal.config import load_runtime_configs

        mock_state = _MockMonitoringState()
        mock_state.vectors = {
            "up{job=\"cluster_nodes\"}": [
                {"metric": {"node": "compute-01"}, "value": [1700000000, "1"]},
                {"metric": {"node": "storage-01"}, "value": [1700000000, "1"]},
            ],
            "rate(node_network_receive_bytes_total[2m])": [
                {"metric": {"node": "compute-01", "device": "bond0"}, "value": [1700000000, "125000000"]},
                {"metric": {"node": "storage-01", "device": "bond0"}, "value": [1700000000, "250000000"]},
            ],
            "rate(node_network_transmit_bytes_total[2m])": [
                {"metric": {"node": "compute-01", "device": "bond0"}, "value": [1700000000, "64000000"]},
            ],
            "opl_bond_active_slaves": [
                {"metric": {"node": "compute-01", "bond": "bond0"}, "value": [1700000000, "2"]},
                {"metric": {"node": "storage-01", "bond": "bond0"}, "value": [1700000000, "1"]},
            ],
            "opl_bond_slave_count": [
                {"metric": {"node": "compute-01", "bond": "bond0"}, "value": [1700000000, "2"]},
                {"metric": {"node": "storage-01", "bond": "bond0"}, "value": [1700000000, "2"]},
            ],
            "opl_bmc_reachable": [
                {"metric": {"node": "compute-01"}, "value": [1700000000, "1"]},
                {"metric": {"node": "storage-01"}, "value": [1700000000, "1"]},
            ],
            "opl_bmc_health_status": [
                {"metric": {"node": "compute-01"}, "value": [1700000000, "0"]},
                {"metric": {"node": "storage-01"}, "value": [1700000000, "2"]},
            ],
        }
        mock_srv, mock_port = _start_mock_monitoring(mock_state)
        try:
            import tempfile
            from pathlib import Path
            with tempfile.TemporaryDirectory() as td:
                tdir = Path(td)
                companion = {
                    "racks": [{"id": "R-01", "name": "R-01", "totalU": 42}],
                    "switches": [{"id": "sw-core-01", "name": "sw-core-01", "rackId": "R-01", "uStart": 40, "uEnd": 40}],
                    "nodes": [
                        {
                            "id": "compute-01",
                            "name": "compute-01",
                            "rackId": "R-01",
                            "uStart": 10,
                            "uEnd": 11,
                            "ip": "192.0.2.11",
                            "oobIp": "198.51.100.11",
                            "links": [{"ifName": "bond0", "bandwidthGbps": 50, "plane": "biz207"}],
                        },
                        {
                            "id": "storage-01",
                            "name": "storage-01",
                            "rackId": "R-01",
                            "uStart": 2,
                            "uEnd": 5,
                            "ip": "192.0.2.21",
                            "oobIp": "198.51.100.21",
                            "links": [{"ifName": "bond0", "bandwidthGbps": 50, "plane": "biz207"}],
                        },
                    ],
                    "telemetry": {
                        "nodeLabel": "node",
                        "deviceLabel": "device",
                        "bondLabel": "bond",
                        "nodeUpQuery": "up{job=\"cluster_nodes\"}",
                        "linkRxBpsQuery": "rate(node_network_receive_bytes_total[2m])",
                        "linkTxBpsQuery": "rate(node_network_transmit_bytes_total[2m])",
                        "bondActiveQuery": "opl_bond_active_slaves",
                        "bondTotalQuery": "opl_bond_slave_count",
                        "bmcReachableQuery": "opl_bmc_reachable",
                        "bmcHealthQuery": "opl_bmc_health_status",
                    },
                }
                (tdir / "infra-map.json").write_text(json.dumps(companion), encoding="utf-8")
                cfg_path = tdir / "portal.config.json"
                cfg_path.write_text(
                    json.dumps(
                        {
                            "providers": {"prometheus": {"enabled": True, "baseUrl": f"http://127.0.0.1:{mock_port}"}},
                            "upstreams": {"prometheus": {"label": "Prometheus", "port": mock_port, "required": True}},
                            "infraMapPath": "infra-map.json",
                            "views": [
                                {"id": "overview", "navLabel": "Overview", "kind": "native"},
                                {"id": "infra", "navLabel": "Infra & Topology", "kind": "infra-map"},
                            ],
                        }
                    ),
                    encoding="utf-8",
                )
                cap_path = tdir / "capabilities.json"
                cap_path.write_text(json.dumps({"infraMap": True, "snapshotCacheTtlSec": 10.0}), encoding="utf-8")

                # Verify path-traversal guard on infraMapPath
                bad_cfg_path = tdir / "bad.portal.json"
                bad_cfg_path.write_text(json.dumps({"infraMapPath": "../escape.json"}), encoding="utf-8")
                with self.assertRaises(ConfigValidationError):
                    load_runtime_configs(str(bad_cfg_path), str(cap_path))

                srv, col = create_portal_server(
                    host="127.0.0.1",
                    port=0,
                    config_path=str(cfg_path),
                    capabilities_path=str(cap_path),
                )
                t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
                t_srv.start()
                base = f"http://127.0.0.1:{srv.server_address[1]}"
                try:
                    results: List[Dict[str, Any]] = []

                    def fetch_infra() -> None:
                        with urllib.request.urlopen(f"{base}/ops-portal/api/infra", timeout=3) as r:
                            self.assertEqual(r.status, 200)
                            results.append(json.loads(r.read().decode("utf-8")))

                    workers = [threading.Thread(target=fetch_infra) for _ in range(8)]
                    for w in workers:
                        w.start()
                    for w in workers:
                        w.join()

                    self.assertEqual(len(results), 8)
                    self.assertEqual(mock_state.query_calls, 7)
                    infra = results[0]
                    self.assertTrue(infra["ok"])
                    self.assertTrue(infra["telemetry_ok"])
                    self.assertEqual(infra["totals"]["nodes_online"], 2)
                    self.assertEqual(infra["totals"]["bonds_degraded"], 1)
                    self.assertAlmostEqual(infra["totals"]["rx_bps"], 375000000.0)
                    self.assertAlmostEqual(infra["totals"]["tx_bps"], 64000000.0)
                    self.assertTrue(infra["nodes"]["storage-01"]["interfaces"]["bond0"]["degraded"])
                    self.assertEqual(infra["nodes"]["storage-01"]["bmc_health"], 2)

                    head_req = urllib.request.Request(f"{base}/api/infra", method="HEAD")
                    with urllib.request.urlopen(head_req, timeout=3) as r:
                        self.assertEqual(r.status, 200)
                finally:
                    srv.shutdown()
                    srv.server_close()
                    col.close()

                # Disabled capability returns 404
                srv_off, col_off = create_portal_server(
                    host="127.0.0.1",
                    port=0,
                    portal_config=col.portal_config,
                    capabilities={"infraMap": False},
                )
                t_off = threading.Thread(target=srv_off.serve_forever, daemon=True)
                t_off.start()
                try:
                    with self.assertRaises(urllib.error.HTTPError) as ctx404:
                        urllib.request.urlopen(f"http://127.0.0.1:{srv_off.server_address[1]}/api/infra", timeout=3)
                    self.assertEqual(ctx404.exception.code, 404)
                    ctx404.exception.close()
                finally:
                    srv_off.shutdown()
                    srv_off.server_close()
                    col_off.close()
        finally:
            mock_srv.shutdown()
            mock_srv.server_close()

    def test_optional_brand_favicons_injection_and_sanitization(self) -> None:
        portal_cfg = validate_portal_config(
            {
                "brand": {
                    "parentName": "Lab",
                    "productName": "Ops",
                    "pageTitle": "Lab Ops",
                    "faviconUrl": "/favicon.ico",
                    "faviconSvgUrl": "/public/lab-logo.svg",
                    "appleTouchIconUrl": "https://evil.example/icon.png",
                },
                "providers": {
                    "prometheus": {"enabled": False},
                    "alertmanager": {"enabled": False},
                },
                "upstreams": {},
            }
        )
        srv, col = create_portal_server(host="127.0.0.1", port=0, portal_config=portal_cfg, capabilities={})
        t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
        t_srv.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{srv.server_address[1]}/", timeout=3) as r:
                body = r.read().decode("utf-8")
            self.assertIn('<link rel="icon" sizes="48x48" href="/favicon.ico">', body)
            self.assertIn('<link rel="icon" type="image/svg+xml" href="/public/lab-logo.svg">', body)
            self.assertNotIn('<link rel="apple-touch-icon"', body)
            head_links = [ln for ln in body.splitlines() if "<link " in ln]
            self.assertFalse(any("evil.example" in ln for ln in head_links))
        finally:
            srv.shutdown()
            srv.server_close()
            col.close()

    def test_admin_users_filtering_and_redaction(self) -> None:
        portal_cfg = validate_portal_config(
            {
                "adminUsers": ["alice-admin", "ops@example.org"],
                "views": [
                    {"id": "overview", "navLabel": "Overview", "kind": "native"},
                    {"id": "prometheus", "navLabel": "Prometheus", "kind": "iframe", "urlTemplate": "/prom/", "adminOnly": True},
                    {"id": "alerts", "navLabel": "Alerts", "kind": "iframe", "urlTemplate": "/am/", "adminOnly": True},
                ],
                "serviceSection": {
                    "cards": [
                        {"id": "c-pub", "title": "Public Card"},
                        {"id": "c-adm", "title": "Admin Card", "adminOnly": True},
                    ]
                },
                "switcher": {
                    "items": [
                        {"id": "s-pub", "name": "Public", "jumpView": "overview"},
                        {"id": "s-adm", "name": "Admin", "jumpView": "alerts", "adminOnly": True},
                    ]
                },
                "providers": {"prometheus": {"enabled": False}, "alertmanager": {"enabled": False}},
                "upstreams": {},
            }
        )
        srv, col = create_portal_server(host="127.0.0.1", port=0, portal_config=portal_cfg, capabilities={})
        t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
        t_srv.start()
        base = f"http://127.0.0.1:{srv.server_address[1]}"
        try:
            req_member = urllib.request.Request(f"{base}/api/config", headers={"X-Forwarded-User": "bob-student"})
            with urllib.request.urlopen(req_member, timeout=3) as r:
                member_payload = json.loads(r.read().decode("utf-8"))
            self.assertFalse(member_payload["viewer"]["isAdmin"])
            self.assertNotIn("adminUsers", member_payload["config"])
            self.assertEqual([v["id"] for v in member_payload["config"]["views"]], ["overview"])
            self.assertEqual([c["id"] for c in member_payload["config"]["serviceSection"]["cards"]], ["c-pub"])
            self.assertEqual([i["id"] for i in member_payload["config"]["switcher"]["items"]], ["s-pub"])

            req_admin = urllib.request.Request(f"{base}/api/config", headers={"X-Forwarded-User": "OPS@example.org"})
            with urllib.request.urlopen(req_admin, timeout=3) as r:
                admin_payload = json.loads(r.read().decode("utf-8"))
            self.assertTrue(admin_payload["viewer"]["isAdmin"])
            self.assertNotIn("adminUsers", admin_payload["config"])
            self.assertEqual([v["id"] for v in admin_payload["config"]["views"]], ["overview", "prometheus", "alerts"])
            self.assertEqual([c["id"] for c in admin_payload["config"]["serviceSection"]["cards"]], ["c-pub", "c-adm"])
        finally:
            srv.shutdown()
            srv.server_close()
            col.close()

    def test_compute_status_url_fallback_file_cache_and_viewer_ip_redaction(self) -> None:
        import datetime
        import tempfile
        from pathlib import Path

        now_iso = (
            datetime.datetime.now(datetime.timezone.utc)
            .replace(microsecond=0)
            .isoformat()
            .replace("+00:00", "Z")
        )
        sample_snapshot = {
            "collectorHost": "ctrl-mgt-01",
            "collectedAt": now_iso,
            "localNodes": [
                {
                    "id": "svc-slurm-ha",
                    "name": "Slurm Scheduler HA",
                    "category": "service",
                    "ip": "198.51.100.86",
                    "ok": True,
                    "state": "operational",
                    "summary": "Idle 1280/1824 cores",
                    "metrics": {"角色": "统一作业调度"},
                },
                {
                    "id": "gpu-node-01",
                    "name": "Accelerator Node 01",
                    "category": "pve",
                    "ip": "198.51.100.9",
                    "ok": True,
                    "state": "operational",
                    "summary": "8x A100",
                    "metrics": {"Slurm 调度": "gpu-a100 · 已分配 32/256 核"},
                },
            ],
            "pveHosts": [
                {
                    "id": "gpu-node-01",
                    "nodeId": "gpu-node-01",
                    "hostName": "gpu-node-01",
                    "displayName": "Accelerator Node 01",
                    "roleLabel": "通用大显存 GPU",
                    "nodeMode": "interactive",
                    "sshCommand": "ssh 198.51.100.9",
                    "ip": "198.51.100.9",
                    "ok": True,
                    "state": "operational",
                    "cpuCoresTotal": 256,
                    "cpuPct": 12.5,
                    "load1": 32.0,
                    "load5": 28.0,
                    "load15": 24.0,
                    "memAvailMib": 655360,
                    "memTotalMib": 1048576,
                    "diskUsedPct": 42.0,
                    "gpus": [
                        {
                            "index": 0,
                            "name": "A100-40GB",
                            "vendor": "nvidia",
                            "utilPct": 1.0,
                            "vramUsedMib": 24576,
                            "vramTotalMib": 40960,
                            "owners": ["alice (24.0G)"],
                        }
                    ],
                },
                {
                    "id": "gpu-node-02",
                    "nodeId": "gpu-node-02",
                    "hostName": "gpu-node-02",
                    "displayName": "Accelerator Node 02",
                    "roleLabel": "通用大显存 GPU",
                    "nodeMode": "inference_service",
                    "serviceSummary": "LLM API (:8001 / :8010)",
                    "sshCommand": "ssh 198.51.100.102",
                    "ip": "198.51.100.102",
                    "ok": True,
                    "state": "operational",
                    "cpuCoresTotal": 128,
                    "cpuPct": 8.0,
                    "load1": 8.0,
                    "load5": 7.0,
                    "load15": 6.0,
                    "memAvailMib": 800000,
                    "memTotalMib": 1048576,
                    "diskUsedPct": 20.0,
                },
            ],
            "storageVolumes": [
                {
                    "id": "vol-fast",
                    "mount": "/pool/fast",
                    "label": "Fast AI Pool",
                    "usedGib": 240000.0,
                    "totalGib": 700000.0,
                    "usedPct": 34.3,
                    "sharedKey": "fast-pool",
                    "poolRole": "ai_primary",
                }
            ],
            "userResources": [
                {
                    "user": "爱丽丝",
                    "userId": "alice",
                    "displayName": "爱丽丝",
                    "cpuCoresUsed": 16.0,
                    "memUsedGib": 64.0,
                    "aiCardCount": 1,
                    "aiVramUsedGib": 24.0,
                    "storageUsedGib": 512.0,
                    "procCount": 2,
                    "activeHosts": ["gpu-node-01"],
                    "storageBreakdown": [{"label": "Fast AI Pool", "usedGib": 512.0}],
                    "billing": {
                        "7d": {
                            "totalYuan": 552.5,
                            "cpuYuan": 32.0,
                            "gpuYuan": 400.0,
                            "storageYuan": 48.5,
                            "tokenYuan": 72.0,
                            "tokenUsd": 10.0,
                            "tokenRequests": 42,
                            "tokenTotalTokens": 1250000,
                            "tokenLinked": True,
                            "gpuHoursTotal": 16.0,
                            "cpuCoreHours": 128.0,
                            "storageMonthlyYuan": 179.2,
                            "idleGpuWasteYuan": 25.0,
                            "idleGpuHours": 1.0,
                            "jobsCount": 3,
                        }
                    },
                }
            ],
            "cloudCost": {
                "currency": "CNY",
                "currencySymbol": "¥",
                "defaultWindow": "7d",
                "meteringStartedAt": "2026-12-16T08:00:00+08:00",
                "windows": {
                    "7d": {
                        "label": "近 7 天",
                        "summary": {
                            "personalTotalYuan": 552.5,
                            "cpuYuan": 32.0,
                            "gpuYuan": 400.0,
                            "storageYuan": 48.5,
                            "tokenYuan": 72.0,
                            "tokenUsd": 10.0,
                            "tokenRequests": 42,
                            "tokenTotalTokens": 1250000,
                            "tokenBilledUsers": 1,
                            "gpuHoursTotal": 16.0,
                            "cpuCoreHours": 128.0,
                            "idleGpuWasteYuan": 25.0,
                            "idleGpuHours": 1.0,
                            "storageMonthlyYuan": 179.2,
                            "activeBilledUsers": 1,
                            "totalBilledUsers": 1,
                        },
                        "byUser": {
                            "alice": {
                                "totalYuan": 552.5,
                                "cpuYuan": 32.0,
                                "gpuYuan": 400.0,
                                "storageYuan": 48.5,
                                "tokenYuan": 72.0,
                                "tokenUsd": 10.0,
                                "tokenRequests": 42,
                                "tokenTotalTokens": 1250000,
                                "tokenLinked": True,
                                "gpuHoursTotal": 16.0,
                                "cpuCoreHours": 128.0,
                                "storageMonthlyYuan": 179.2,
                                "idleGpuWasteYuan": 25.0,
                                "idleGpuHours": 1.0,
                                "jobsCount": 3,
                            }
                        },
                    }
                },
                "publicPools": {
                    "totalMonthlyYuan": 1200.0,
                    "sharedPublicGib": 2000.0,
                    "sharedPublicMonthlyYuan": 700.0,
                    "coldArchiveGib": 0.0,
                    "coldArchiveMonthlyYuan": 0.0,
                    "publicLlmCards": 0,
                    "publicLlmMonthlyYuan": 0.0,
                    "items": [],
                },
            },
        }

        with tempfile.TemporaryDirectory() as td:
            snap_file = Path(td) / "compute-status.json"
            snap_file.write_text(json.dumps(sample_snapshot), encoding="utf-8")

            import socket

            with socket.socket() as s:
                s.bind(("127.0.0.1", 0))
                dead_port = s.getsockname()[1]

            portal_cfg = validate_portal_config(
                {
                    "adminUsers": ["pi-admin"],
                    "providers": {
                        "prometheus": {"enabled": False},
                        "alertmanager": {"enabled": False},
                        "computeStatus": {
                            "enabled": True,
                            "url": f"http://127.0.0.1:{dead_port}/compute-status.json",
                            "filePath": str(snap_file),
                            "timeoutSec": 0.4,
                            "staleThresholdSec": 600,
                        },
                    },
                    "computeStatus": {
                        "title": "Cluster Compute & Storage Ledger",
                        "hideIpForViewers": True,
                    },
                    "views": [
                        {"id": "overview", "navLabel": "Overview", "kind": "native"},
                        {"id": "compute", "navLabel": "Compute & Ledger", "kind": "compute-status"},
                    ],
                }
            )
            srv, col = create_portal_server(
                host="127.0.0.1",
                port=0,
                portal_config=portal_cfg,
                capabilities={"computeStatus": True, "computeStatusCacheTtlSec": 15.0},
            )
            t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
            t_srv.start()
            base = f"http://127.0.0.1:{srv.server_address[1]}"
            try:
                # Config endpoint must never leak internal filePath or upstream URL
                req_cfg = urllib.request.Request(f"{base}/api/config", headers={"X-Forwarded-User": "student-a"})
                with urllib.request.urlopen(req_cfg, timeout=3) as r:
                    cfg_json = json.loads(r.read().decode("utf-8"))
                self.assertNotIn("filePath", cfg_json["config"]["providers"]["computeStatus"])
                self.assertNotIn("url", cfg_json["config"]["providers"]["computeStatus"])

                # Non-admin viewer receives masked IPs when hideIpForViewers=True, falling back cleanly to filePath
                req_viewer = urllib.request.Request(
                    f"{base}/ops-portal/api/compute-status",
                    headers={"X-Forwarded-User": "student-a"},
                )
                with urllib.request.urlopen(req_viewer, timeout=3) as r:
                    viewer_cs = json.loads(r.read().decode("utf-8"))

                req_viewer_cfg = urllib.request.Request(
                    f"{base}/cost/api/config",
                    headers={"X-Remote-User": "student-a"},
                )
                with urllib.request.urlopen(req_viewer_cfg, timeout=3) as r:
                    viewer_cfg_res = json.loads(r.read().decode("utf-8"))
                self.assertEqual(viewer_cfg_res["viewer"]["username"], "student-a")
                self.assertTrue(viewer_cfg_res["viewer"]["authenticated"])

                with urllib.request.urlopen(f"{base}/cost/api/config", timeout=3) as r:
                    anon_cfg_res = json.loads(r.read().decode("utf-8"))
                self.assertEqual(anon_cfg_res["viewer"]["username"], "")
                self.assertFalse(anon_cfg_res["viewer"]["authenticated"])
                self.assertTrue(viewer_cs["ok"])
                self.assertTrue(viewer_cs["available"])
                self.assertEqual(viewer_cs["source"], "file")
                self.assertFalse(viewer_cs["is_stale"])
                self.assertEqual(viewer_cs["snapshot"]["pveHosts"][0]["ip"], "已隐藏")
                self.assertNotIn("sshCommand", viewer_cs["snapshot"]["pveHosts"][0])
                self.assertEqual(
                    viewer_cs["snapshot"]["nodeSlurm"]["gpu-node-01"],
                    "gpu-a100 · 已分配 32/256 核",
                )
                self.assertEqual(viewer_cs["snapshot"]["cloudCost"]["defaultWindow"], "7d")
                self.assertEqual(
                    viewer_cs["snapshot"]["cloudCost"]["windows"]["7d"]["summary"]["personalTotalYuan"],
                    552.5,
                )
                self.assertEqual(
                    viewer_cs["snapshot"]["cloudCost"]["windows"]["7d"]["summary"]["tokenYuan"],
                    72.0,
                )
                self.assertEqual(
                    viewer_cs["snapshot"]["userResources"][0]["billing"]["7d"]["tokenRequests"],
                    42,
                )
                self.assertEqual(
                    viewer_cs["snapshot"]["userResources"][0]["billing"]["7d"]["tokenTotalTokens"],
                    1250000,
                )
                self.assertEqual(
                    viewer_cs["snapshot"]["cloudCost"]["windows"]["7d"]["summary"]["gpuHoursTotal"],
                    16.0,
                )
                self.assertTrue(
                    viewer_cs["snapshot"]["userResources"][0]["billing"]["7d"]["tokenLinked"]
                )
                self.assertEqual(viewer_cs["snapshot"]["userResources"][0]["displayName"], "爱丽丝")

                # Admin receives unmasked IPs
                req_admin = urllib.request.Request(
                    f"{base}/api/compute-status",
                    headers={"X-Forwarded-User": "pi-admin"},
                )
                with urllib.request.urlopen(req_admin, timeout=3) as r:
                    admin_cs = json.loads(r.read().decode("utf-8"))
                self.assertEqual(admin_cs["snapshot"]["pveHosts"][0]["ip"], "198.51.100.9")
                self.assertEqual(admin_cs["snapshot"]["foundationServices"][0]["ip"], "198.51.100.86")
                self.assertEqual(admin_cs["snapshot"]["cloudCost"]["currencySymbol"], "¥")

                # Standalone /cost/ page & routes
                import http.client

                conn = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=3)
                try:
                    conn.request("GET", "/cost")
                    resp_redir = conn.getresponse()
                    resp_redir.read()
                    self.assertEqual(resp_redir.status, 301)
                    self.assertEqual(resp_redir.getheader("Location"), "/cost/")
                finally:
                    conn.close()

                with urllib.request.urlopen(f"{base}/cost/", timeout=3) as r:
                    self.assertEqual(r.status, 200)
                    cost_html = r.read().decode("utf-8")
                self.assertIn("window.__OPL_PORTAL_BOOT__", cost_html)
                self.assertIn("cost-app.js", cost_html)
                self.assertIn("view-cost", cost_html)

                head_cost_req = urllib.request.Request(f"{base}/cost/", method="HEAD")
                with urllib.request.urlopen(head_cost_req, timeout=3) as r:
                    self.assertEqual(r.status, 200)

                with urllib.request.urlopen(f"{base}/cost/api/compute-status", timeout=3) as r:
                    self.assertEqual(r.status, 200)
                    cost_cs = json.loads(r.read().decode("utf-8"))
                self.assertTrue(cost_cs["available"])

                with urllib.request.urlopen(f"{base}/cost/web/js/cost-app.js", timeout=3) as r:
                    self.assertEqual(r.status, 200)
                    cost_js_src = r.read().decode("utf-8")
                    self.assertIn("createCostLedgerRenderer", cost_js_src)
                    self.assertNotIn('fm.textContent = "/cost/"', cost_js_src)
                    self.assertIn("footLink.newTab !== false", cost_js_src)

                # HEAD supported
                head_req = urllib.request.Request(f"{base}/api/compute-status", method="HEAD")
                with urllib.request.urlopen(head_req, timeout=3) as r:
                    self.assertEqual(r.status, 200)
            finally:
                srv.shutdown()
                srv.server_close()
                col.close()

            # When computeStatus is disabled, /cost and /cost/ must return 404
            srv_dis, col_dis = create_portal_server(
                host="127.0.0.1",
                port=0,
                portal_config=portal_cfg,
                capabilities={"computeStatus": False},
            )
            t_dis = threading.Thread(target=srv_dis.serve_forever, daemon=True)
            t_dis.start()
            try:
                for pth in ("/cost", "/cost/", "/cost/index.html"):
                    with self.assertRaises(urllib.error.HTTPError) as ctx404:
                        urllib.request.urlopen(f"http://127.0.0.1:{srv_dis.server_address[1]}{pth}", timeout=3)
                    self.assertEqual(ctx404.exception.code, 404)
                    ctx404.exception.close()
            finally:
                srv_dis.shutdown()
                srv_dis.server_close()
                col_dis.close()

    def test_viewer_calm_alert_config_validation(self) -> None:
        cfg = validate_portal_config(
            {
                "banner": {
                    "viewerAlertTitle": "计算与存储正常 · 后台含 {total} 项硬件维保巡检",
                },
                "alerts": {
                    "collapseForViewers": True,
                    "viewerSubtitle": "日常算力与双池读写不受影响（点击可展开维保明细）",
                    "serviceImpactAlerts": ["SlurmctldPrimaryDown", " CoreServiceProbeDown "],
                },
                "views": [{"id": "overview", "navLabel": "Overview", "kind": "native"}],
            }
        )
        self.assertTrue(cfg["alerts"]["collapseForViewers"])
        self.assertEqual(
            cfg["alerts"]["serviceImpactAlerts"],
            ["SlurmctldPrimaryDown", "CoreServiceProbeDown"],
        )
        self.assertIn("{total}", cfg["banner"]["viewerAlertTitle"])

        with self.assertRaises(ConfigValidationError):
            validate_portal_config({"alerts": {"serviceImpactAlerts": [""]}})
        with self.assertRaises(ConfigValidationError):
            validate_portal_config({"banner": {"viewerAlertTitle": 123}})

    def test_compute_quick_launch_config_validation(self) -> None:
        cfg = validate_portal_config(
            {
                "computeStatus": {
                    "nodePartitions": {"gpu-01": " gpu-pool-a ", "cpu-01": "cpu"},
                    "quickLaunch": {
                        "actions": [
                            {
                                "id": "nb",
                                "label": "Launch Notebook →",
                                "urlTemplate": "/workbench/launch/notebook?partition={partition}",
                                "scope": "gpu",
                                "requireFreeGpu": True,
                            },
                            {
                                "id": "ide",
                                "label": "Launch Studio →",
                                "urlTemplate": "/workbench/launch/studio?partition={partition}",
                                "scope": "cpu",
                            },
                        ]
                    },
                },
                "views": [{"id": "overview", "navLabel": "Overview", "kind": "native"}],
            }
        )
        self.assertEqual(cfg["computeStatus"]["nodePartitions"]["gpu-01"], "gpu-pool-a")
        self.assertEqual(len(cfg["computeStatus"]["quickLaunch"]["actions"]), 2)
        self.assertTrue(cfg["computeStatus"]["quickLaunch"]["actions"][0]["requireFreeGpu"])

        with self.assertRaises(ConfigValidationError):
            validate_portal_config(
                {
                    "computeStatus": {
                        "quickLaunch": {
                            "actions": [{"label": "Bad", "urlTemplate": "javascript:alert(1)"}]
                        }
                    }
                }
            )
        with self.assertRaises(ConfigValidationError):
            validate_portal_config(
                {
                    "computeStatus": {
                        "quickLaunch": {
                            "actions": [{"label": "BadScope", "urlTemplate": "/ok", "scope": "invalid"}]
                        }
                    }
                }
            )


    def test_view_redirects_config_validation(self) -> None:
        cfg = validate_portal_config(
            {
                "viewRedirects": {
                    " archive-search ": " /archive-search/ ",
                    "archive-files": "/pun/sys/dashboard/files/fs/pool/archive",
                },
                "views": [{"id": "compute", "navLabel": "实时算力", "kind": "compute-status"}],
            }
        )
        self.assertEqual(
            cfg["viewRedirects"],
            {
                "archive-search": "/archive-search/",
                "archive-files": "/pun/sys/dashboard/files/fs/pool/archive",
            },
        )
        with self.assertRaises(ConfigValidationError):
            validate_portal_config({"viewRedirects": {"bad": "javascript:alert(1)"}})
        with self.assertRaises(ConfigValidationError):
            validate_portal_config({"viewRedirects": {"bad": "//evil.example/path"}})

    def test_cost_ledger_slim_endpoint_etag_gzip_and_ssr_injection(self) -> None:
        import datetime
        import gzip
        import http.client
        import tempfile
        from pathlib import Path

        now_iso = (
            datetime.datetime.now(datetime.timezone.utc)
            .replace(microsecond=0)
            .isoformat()
            .replace("+00:00", "Z")
        )
        sample_snapshot = {
            "collectorHost": "ctrl-mgt-01",
            "collectedAt": now_iso,
            "pveHosts": [
                {
                    "id": "gpu-node-01",
                    "nodeId": "gpu-node-01",
                    "hostName": "gpu-node-01",
                    "nodeMode": "interactive",
                    "ip": "198.51.100.9",
                    "ok": True,
                    "state": "operational",
                    "gpus": [
                        {
                            "index": 0,
                            "name": "A100-40GB",
                            "vendor": "nvidia",
                            "utilPct": 1.5,
                            "vramUsedMib": 24576,
                            "vramTotalMib": 40960,
                            "owners": ["爱丽丝·alice (24.0G)"],
                        },
                        {
                            "index": 1,
                            "name": "A100-40GB",
                            "vendor": "nvidia",
                            "utilPct": 0.0,
                            "vramUsedMib": 128,
                            "vramTotalMib": 40960,
                            "owners": [],
                        },
                    ],
                }
            ],
            "storageVolumes": [
                {"id": "vol-fast", "mount": "/pool/fast", "label": "Fast Pool", "usedGib": 2048.0, "totalGib": 8192.0}
            ],
            "userResources": [
                {
                    "user": "爱丽丝",
                    "userId": "alice",
                    "displayName": "爱丽丝",
                    "aiCardCount": 1,
                    "aiVramUsedGib": 24.0,
                    "storageUsedGib": 2048.0,
                    "activeHosts": ["gpu-node-01"],
                    "storageBreakdown": [{"label": "Fast Pool", "usedGib": 2048.0}],
                    "billing": {
                        "7d": {
                            "totalYuan": 612.0,
                            "dailyAvgYuan": 87.43,
                            "vs30dPct": -18.5,
                            "cpuYuan": 12.0,
                            "gpuYuan": 500.0,
                            "storageYuan": 64.0,
                            "tokenYuan": 36.0,
                        }
                    },
                }
            ],
            "cloudCost": {
                "currency": "CNY",
                "currencySymbol": "¥",
                "defaultWindow": "7d",
                "dailyTrend": [
                    {"day": "2026-12-19", "totalYuan": 310.0, "computeYuan": 250.0, "storageYuan": 32.0, "tokenYuan": 28.0},
                    {"day": "2026-12-20", "totalYuan": 302.0, "computeYuan": 262.0, "storageYuan": 32.0, "tokenYuan": 8.0, "isPartial": True},
                ],
                "windows": {
                    "7d": {
                        "label": "近 7 天",
                        "effectiveDays": 7.0,
                        "activeSpanDays": 7.0,
                        "storageTrackedDays": 7.0,
                        "summary": {"personalTotalYuan": 612.0, "dailyAvgYuan": 87.43, "vs30dPct": -18.5},
                        "byUser": {
                            "alice": {"totalYuan": 612.0},
                            "orphan-token-user": {"totalYuan": 18.0},
                        },
                    }
                },
            },
        }

        with tempfile.TemporaryDirectory() as td:
            snap_file = Path(td) / "compute-status.json"
            snap_file.write_text(json.dumps(sample_snapshot), encoding="utf-8")

            portal_cfg = validate_portal_config(
                {
                    "brand": {"parentName": "OPL", "productName": "Ops Console"},
                    "providers": {
                        "prometheus": {"enabled": False},
                        "alertmanager": {"enabled": False},
                        "computeStatus": {"enabled": True, "filePath": str(snap_file)},
                    },
                    "infraMap": {
                        "racks": [{"id": "R-01", "name": "R-01", "totalU": 42}],
                        "nodes": [
                            {"id": "n-01", "name": "n-01", "rackId": "R-01", "uStart": 1, "uEnd": 2}
                        ],
                    },
                    "serviceSection": {"cards": [{"id": "c-1", "title": "Heavy Card"}]},
                    "views": [
                        {"id": "overview", "navLabel": "Overview", "kind": "native"},
                        {"id": "infra", "navLabel": "Infra", "kind": "infra-map"},
                        {"id": "compute", "navLabel": "Compute", "kind": "compute-status"},
                    ],
                }
            )
            srv, col = create_portal_server(
                host="127.0.0.1",
                port=0,
                portal_config=portal_cfg,
                capabilities={"computeStatus": True, "infraMap": True},
            )
            t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
            t_srv.start()
            port = srv.server_address[1]
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                try:
                    # 1. Slim /cost/ SSR HTML with gzip + slim boot config + initial ledger injection
                    conn.request(
                        "GET",
                        "/cost/",
                        headers={"Accept-Encoding": "gzip, deflate", "X-Forwarded-User": "alice"},
                    )
                    r_html = conn.getresponse()
                    raw_html_body = r_html.read()
                    self.assertEqual(r_html.status, 200)
                    self.assertEqual(r_html.getheader("Content-Encoding"), "gzip")
                    cost_html = gzip.decompress(raw_html_body).decode("utf-8")
                    self.assertIn("window.__OPL_COST_INITIAL__=", cost_html)
                    self.assertIn("window.__OPL_COST_ETAG__=", cost_html)
                    self.assertNotIn('"racks"', cost_html)
                    self.assertNotIn('"serviceSection"', cost_html)
                    self.assertNotIn('"Heavy Card"', cost_html)

                    # Full /api/config still retains infraMap & serviceSection
                    conn.request("GET", "/api/config")
                    r_full_cfg = conn.getresponse()
                    full_cfg = json.loads(r_full_cfg.read().decode("utf-8"))
                    self.assertIn("infraMap", full_cfg["config"])
                    self.assertIn("serviceSection", full_cfg["config"])

                    # Slim /cost/api/config strips infraMap & serviceSection
                    conn.request("GET", "/cost/api/config")
                    r_slim_cfg = conn.getresponse()
                    slim_cfg = json.loads(r_slim_cfg.read().decode("utf-8"))
                    self.assertNotIn("infraMap", slim_cfg["config"])
                    self.assertNotIn("serviceSection", slim_cfg["config"])

                    # 2. /cost/api/cost-ledger returns gzipped slim snapshot + ETag
                    conn.request(
                        "GET",
                        "/cost/api/cost-ledger",
                        headers={"Accept-Encoding": "gzip"},
                    )
                    r_cl = conn.getresponse()
                    cl_gz = r_cl.read()
                    self.assertEqual(r_cl.status, 200)
                    self.assertEqual(r_cl.getheader("Content-Encoding"), "gzip")
                    etag = r_cl.getheader("ETag")
                    self.assertTrue(etag and etag.startswith('"'))
                    cl_payload = json.loads(gzip.decompress(cl_gz).decode("utf-8"))
                    snap = cl_payload["snapshot"]
                    self.assertNotIn("pveHosts", snap)
                    self.assertNotIn("storageVolumes", snap)
                    self.assertEqual(snap["clusterSummary"]["freeTrainingGpus"], 1)
                    self.assertEqual(snap["clusterSummary"]["totalTrainingGpus"], 2)
                    self.assertEqual(snap["clusterSummary"]["liveHoldGpus"], 1)
                    u_alice = snap["userResources"][0]
                    self.assertEqual(u_alice["liveHoldCards"], 1)
                    self.assertTrue(u_alice["liveGpuSlots"][0]["isHold"])
                    # Duplicate alice entry removed from windows.7d.byUser, orphan preserved
                    self.assertNotIn("alice", snap["cloudCost"]["windows"]["7d"]["byUser"])
                    self.assertIn("orphan-token-user", snap["cloudCost"]["windows"]["7d"]["byUser"])

                    # 3. Conditional If-None-Match (exact and weak W/) returns 304 Not Modified with 0-byte body
                    conn.request("GET", "/cost/api/cost-ledger", headers={"If-None-Match": etag})
                    r_304 = conn.getresponse()
                    body_304 = r_304.read()
                    self.assertEqual(r_304.status, 304)
                    self.assertEqual(body_304, b"")

                    conn.request("GET", "/cost/api/cost-ledger", headers={"If-None-Match": f"W/{etag}"})
                    r_304_w = conn.getresponse()
                    r_304_w.read()
                    self.assertEqual(r_304_w.status, 304)

                    # 4. Static asset ETag + gzip + 304
                    conn.request(
                        "GET",
                        "/cost/web/js/cost-ledger.js?v=20261220v2",
                        headers={"Accept-Encoding": "gzip"},
                    )
                    r_js = conn.getresponse()
                    js_gz = r_js.read()
                    self.assertEqual(r_js.status, 200)
                    self.assertEqual(r_js.getheader("Content-Encoding"), "gzip")
                    js_etag = r_js.getheader("ETag")
                    self.assertTrue(js_etag)
                    self.assertIn("createCostLedgerRenderer", gzip.decompress(js_gz).decode("utf-8"))

                    conn.request(
                        "GET",
                        "/cost/web/js/cost-ledger.js?v=20261220v2",
                        headers={"If-None-Match": js_etag},
                    )
                    r_js_304 = conn.getresponse()
                    self.assertEqual(r_js_304.read(), b"")
                    self.assertEqual(r_js_304.status, 304)
                finally:
                    conn.close()
            finally:
                srv.shutdown()
                srv.server_close()
                col.close()

    def test_index_ssr_compute_slim_infra_map_and_conditional_etags(self) -> None:
        import datetime
        import gzip
        import http.client
        import tempfile
        from pathlib import Path

        now_iso = (
            datetime.datetime.now(datetime.timezone.utc)
            .replace(microsecond=0)
            .isoformat()
            .replace("+00:00", "Z")
        )
        sample_snapshot = {
            "collectorHost": "ctrl-mgt-01",
            "collectedAt": now_iso,
            "localNodes": [
                {
                    "id": "svc-slurm-ha",
                    "name": "Slurm Scheduler HA",
                    "category": "service",
                    "ip": "198.51.100.86",
                    "ok": True,
                    "state": "operational",
                    "summary": "Idle 1280/1824 cores",
                    "metrics": {"角色": "统一作业调度"},
                }
            ],
            "pveHosts": [
                {
                    "id": "gpu-node-01",
                    "nodeId": "gpu-node-01",
                    "hostName": "gpu-node-01",
                    "nodeMode": "interactive",
                    "sshCommand": "ssh 198.51.100.9",
                    "ip": "198.51.100.9",
                    "ok": True,
                    "state": "operational",
                    "cpuCoresTotal": 128,
                    "cpuPct": 15.0,
                    "memAvailMib": 524288,
                    "memTotalMib": 1048576,
                    "gpus": [
                        {
                            "index": 0,
                            "name": "A100-40GB",
                            "vendor": "nvidia",
                            "utilPct": 82.0,
                            "vramUsedMib": 32768,
                            "vramTotalMib": 40960,
                            "owners": ["爱丽丝·alice (32.0G)"],
                        }
                    ],
                }
            ],
            "storageVolumes": [
                {
                    "id": "vol-pool-primary",
                    "mount": "/mnt/pool-primary",
                    "label": "Primary Work Pool (698.5 TiB)",
                    "usedGib": 172000.0,
                    "totalGib": 715291.3,
                    "usedPct": 24.0,
                    "sharedKey": "shared:primary",
                    "poolRole": "ai_primary",
                }
            ],
            "userResources": [
                {
                    "user": "爱丽丝",
                    "userId": "alice",
                    "displayName": "爱丽丝",
                    "cpuCoresUsed": 16.0,
                    "memUsedGib": 64.0,
                    "aiCardCount": 1,
                    "aiVramUsedGib": 32.0,
                    "storageUsedGib": 2048.0,
                    "procCount": 2,
                    "activeHosts": ["gpu-node-01"],
                    "hostUsage": {"gpu-node-01": {"cpuCores": 12.0, "memGib": 24.0}},
                    "topCommand": "python3",
                    "storageQuota": {"quotaGib": 5120.0, "usedGib": 2048.0, "usedPct": 40.0},
                    "storageBreakdown": [{"label": "Primary Work Pool (698.5 TiB)", "usedGib": 2048.0}],
                    "billing": {"7d": {"totalYuan": 612.0}},
                }
            ],
            "cloudCost": {
                "currency": "CNY",
                "currencySymbol": "¥",
                "defaultWindow": "7d",
                "windows": {"7d": {"summary": {"personalTotalYuan": 612.0}}},
            },
        }

        with tempfile.TemporaryDirectory() as td:
            snap_file = Path(td) / "compute-status.json"
            snap_file.write_text(json.dumps(sample_snapshot), encoding="utf-8")

            portal_cfg = validate_portal_config(
                {
                    "adminUsers": ["pi-admin"],
                    "brand": {"parentName": "OPL", "productName": "Ops Console", "homeView": "compute"},
                    "providers": {
                        "prometheus": {"enabled": False},
                        "alertmanager": {"enabled": False},
                        "computeStatus": {"enabled": True, "filePath": str(snap_file)},
                    },
                    "computeStatus": {"hideIpForViewers": True},
                    "infraMap": {
                        "racks": [{"id": "R-01", "name": "HeavyRackDefinition", "totalU": 42}],
                        "switches": [{"id": "sw-01", "name": "sw-01", "rackId": "R-01", "uStart": 42, "uEnd": 42}],
                        "nodes": [
                            {"id": "gpu-node-01", "name": "gpu-node-01", "rackId": "R-01", "uStart": 1, "uEnd": 4}
                        ],
                    },
                    "views": [
                        {"id": "compute", "navLabel": "Compute", "kind": "compute-status"},
                        {"id": "overview", "navLabel": "Overview", "kind": "native"},
                        {"id": "infra", "navLabel": "Infra", "kind": "infra-map", "adminOnly": True},
                    ],
                }
            )
            srv, col = create_portal_server(
                host="127.0.0.1",
                port=0,
                portal_config=portal_cfg,
                capabilities={"computeStatus": True, "infraMap": True, "snapshotCacheTtlSec": 10.0},
            )
            t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
            t_srv.start()
            port = srv.server_address[1]
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                try:
                    # 1. Admin GET / embeds __OPL_COMPUTE_INITIAL__ + infraMapMeta (without full infraMap racks)
                    conn.request(
                        "GET",
                        "/",
                        headers={"Accept-Encoding": "gzip", "X-Forwarded-User": "pi-admin"},
                    )
                    r_idx = conn.getresponse()
                    idx_gz = r_idx.read()
                    self.assertEqual(r_idx.status, 200)
                    self.assertEqual(r_idx.getheader("Content-Encoding"), "gzip")
                    idx_html = gzip.decompress(idx_gz).decode("utf-8")
                    self.assertIn("window.__OPL_COMPUTE_INITIAL__=", idx_html)
                    self.assertIn("window.__OPL_COMPUTE_ETAG__=", idx_html)
                    self.assertIn('"infraMapMeta"', idx_html)
                    self.assertIn('"gpu-node-01"', idx_html)
                    self.assertNotIn("HeavyRackDefinition", idx_html)
                    self.assertNotIn('"cloudCost"', idx_html)

                    # 2. Non-admin viewer GET / redacts IPs inside __OPL_COMPUTE_INITIAL__ and omits infraMapMeta
                    conn.request(
                        "GET",
                        "/",
                        headers={"Accept-Encoding": "gzip", "X-Forwarded-User": "student-a"},
                    )
                    r_v_idx = conn.getresponse()
                    v_html = gzip.decompress(r_v_idx.read()).decode("utf-8")
                    self.assertNotIn("198.51.100.9", v_html)
                    self.assertNotIn("198.51.100.86", v_html)
                    self.assertNotIn('"infraMapMeta"', v_html)

                    # 3. /api/infra-map enforces RBAC for adminOnly infra view and supports ETag/304
                    conn.request("GET", "/api/infra-map", headers={"X-Forwarded-User": "student-a"})
                    r_im_403 = conn.getresponse()
                    r_im_403.read()
                    self.assertEqual(r_im_403.status, 403)

                    conn.request(
                        "GET",
                        "/api/infra-map",
                        headers={"Accept-Encoding": "gzip", "X-Forwarded-User": "pi-admin"},
                    )
                    r_im = conn.getresponse()
                    im_gz = r_im.read()
                    self.assertEqual(r_im.status, 200)
                    im_etag = r_im.getheader("ETag")
                    self.assertTrue(im_etag)
                    im_payload = json.loads(gzip.decompress(im_gz).decode("utf-8"))
                    self.assertEqual(im_payload["infraMap"]["racks"][0]["name"], "HeavyRackDefinition")

                    conn.request(
                        "GET",
                        "/api/infra-map",
                        headers={"If-None-Match": im_etag, "X-Forwarded-User": "pi-admin"},
                    )
                    r_im_304 = conn.getresponse()
                    self.assertEqual(r_im_304.read(), b"")
                    self.assertEqual(r_im_304.status, 304)

                    # 4. /api/compute-status?slim=1 strips cloudCost & billing and supports ETag/304
                    conn.request(
                        "GET",
                        "/ops-portal/api/compute-status?slim=1",
                        headers={"Accept-Encoding": "gzip", "X-Forwarded-User": "student-a"},
                    )
                    r_cs = conn.getresponse()
                    cs_gz = r_cs.read()
                    self.assertEqual(r_cs.status, 200)
                    self.assertEqual(r_cs.getheader("Content-Encoding"), "gzip")
                    cs_etag = r_cs.getheader("ETag")
                    self.assertTrue(cs_etag)
                    cs_payload = json.loads(gzip.decompress(cs_gz).decode("utf-8"))
                    self.assertNotIn("cloudCost", cs_payload["snapshot"])
                    u0 = cs_payload["snapshot"]["userResources"][0]
                    self.assertNotIn("billing", u0)
                    self.assertNotIn("storageBreakdown", u0)
                    self.assertNotIn("storageQuota", u0)
                    self.assertEqual(u0["storageUsedGib"], 2048.0)
                    self.assertEqual(u0["hostUsage"]["gpu-node-01"]["cpuCores"], 12.0)
                    self.assertEqual(u0["hostUsage"]["gpu-node-01"]["memGib"], 24.0)
                    self.assertEqual(u0["hostUsage"]["gpu-node-01"]["gpuCards"], 1)
                    self.assertEqual(cs_payload["snapshot"]["nodes"][0]["ip"], "已隐藏")
                    self.assertNotIn("pveHosts", cs_payload["snapshot"])

                    conn.request(
                        "GET",
                        "/ops-portal/api/compute-status?slim=1",
                        headers={"If-None-Match": cs_etag, "X-Forwarded-User": "student-a"},
                    )
                    r_cs_304 = conn.getresponse()
                    self.assertEqual(r_cs_304.read(), b"")
                    self.assertEqual(r_cs_304.status, 304)

                    # Unparameterized /api/compute-status stays backward-compatible with cloudCost intact
                    conn.request("GET", "/api/compute-status", headers={"X-Forwarded-User": "pi-admin"})
                    r_cs_full = conn.getresponse()
                    cs_full = json.loads(r_cs_full.read().decode("utf-8"))
                    self.assertIn("cloudCost", cs_full["snapshot"])

                    # 5. /api/summary, /api/alerts, and /api/infra support ETag + 304 Not Modified
                    for ep in ("/api/summary", "/api/alerts", "/api/infra"):
                        conn.request("GET", ep, headers={"Accept-Encoding": "gzip"})
                        r_ep = conn.getresponse()
                        ep_body = r_ep.read()
                        self.assertEqual(r_ep.status, 200)
                        ep_etag = r_ep.getheader("ETag")
                        self.assertTrue(ep_etag, f"Missing ETag on {ep}")
                        self.assertTrue(len(ep_body) > 0)

                        conn.request("GET", ep, headers={"If-None-Match": ep_etag})
                        r_ep_304 = conn.getresponse()
                        self.assertEqual(r_ep_304.read(), b"")
                        self.assertEqual(r_ep_304.status, 304)
                finally:
                    conn.close()
            finally:
                srv.shutdown()
                srv.server_close()
                col.close()


    def test_immutable_static_cache_ssr_summary_and_brand_lockup(self) -> None:
        import gzip
        import http.client

        portal_cfg = validate_portal_config(
            {
                "brand": {
                    "parentName": "Acme Lab",
                    "productName": "Compute Console",
                    "logoUrl": "/public/acme-logo.svg",
                },
                "costLedger": {
                    "productName": "Resource Ledger",
                    "pageTitle": "Acme Lab · Resource Ledger",
                },
                "providers": {
                    "prometheus": {"enabled": False},
                    "alertmanager": {"enabled": False},
                },
                "upstreams": {},
                "views": [
                    {"id": "overview", "navLabel": "Overview", "kind": "native"},
                    {"id": "compute", "navLabel": "Compute", "kind": "compute-status"},
                ],
            }
        )
        srv, col = create_portal_server(
            host="127.0.0.1",
            port=0,
            portal_config=portal_cfg,
            capabilities={"computeStatus": True},
        )
        t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
        t_srv.start()
        port = srv.server_address[1]
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
            try:
                # 1. Versioned static assets return immutable 1-year Cache-Control; unversioned stay no-cache
                conn.request("GET", "/web/styles/portal.css?v=20261221v5", headers={"Accept-Encoding": "gzip"})
                r_ver = conn.getresponse()
                r_ver.read()
                self.assertEqual(r_ver.status, 200)
                self.assertEqual(r_ver.getheader("Cache-Control"), "public, max-age=31536000, immutable")

                conn.request("GET", "/web/styles/portal.css")
                r_raw = conn.getresponse()
                r_raw.read()
                self.assertEqual(r_raw.status, 200)
                self.assertEqual(r_raw.getheader("Cache-Control"), "no-cache")

                # 2. Index HTML SSR injects 0-RTT __OPL_SUMMARY_INITIAL__ + brand lockup & logo without flash
                conn.request("GET", "/", headers={"Accept-Encoding": "gzip"})
                r_idx = conn.getresponse()
                idx_html = gzip.decompress(r_idx.read()).decode("utf-8")
                self.assertEqual(r_idx.status, 200)
                self.assertEqual(r_idx.getheader("Cache-Control"), "no-store")
                self.assertIn("window.__OPL_SUMMARY_INITIAL__=", idx_html)
                self.assertIn("window.__OPL_SUMMARY_ETAG__=", idx_html)
                self.assertIn('<span id="brand-parent" class="opl-wb-parent">Acme Lab</span>', idx_html)
                self.assertIn('<span id="brand-product" class="opl-wb-product">Compute Console</span>', idx_html)
                self.assertIn('<img src="/public/acme-logo.svg" width="20" height="20"', idx_html)

                # 3. Cost HTML SSR injects costLedger.productName + brand parent & logo, and links cost.css only
                conn.request("GET", "/cost/", headers={"Accept-Encoding": "gzip"})
                r_cost = conn.getresponse()
                cost_html = gzip.decompress(r_cost.read()).decode("utf-8")
                self.assertEqual(r_cost.status, 200)
                self.assertIn('<span id="brand-parent" class="opl-wb-parent">Acme Lab</span>', cost_html)
                self.assertIn('<span id="brand-product" class="opl-wb-product">Resource Ledger</span>', cost_html)
                self.assertIn('<img src="/public/acme-logo.svg" width="20" height="20"', cost_html)
                self.assertIn("web/styles/cost.css", cost_html)
                self.assertNotIn("web/styles/infra.css", cost_html)
                self.assertNotIn("web/styles/compute.css", cost_html)
            finally:
                conn.close()
        finally:
            srv.shutdown()
            srv.server_close()
            col.close()



    def test_contract_v2_decoupled_compute_live_and_cost_ledger_isolation(self) -> None:
        from datetime import datetime, timezone
        import gzip
        import http.client
        from pathlib import Path
        import tempfile

        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        fixtures_dir = Path(__file__).resolve().parent / "fixtures"
        compute_v2 = json.loads((fixtures_dir / "compute-snapshot.v2.json").read_text(encoding="utf-8"))
        compute_v2["collectedAt"] = now_iso
        for dom in compute_v2.get("domains", {}).values():
            if isinstance(dom, dict):
                dom["collectedAt"] = now_iso
        ledger_v2 = json.loads((fixtures_dir / "cost-ledger.v2.json").read_text(encoding="utf-8"))
        ledger_v2["collectedAt"] = now_iso
        for dom in ledger_v2.get("domains", {}).values():
            if isinstance(dom, dict):
                dom["collectedAt"] = now_iso

        with tempfile.TemporaryDirectory() as td:
            comp_file = Path(td) / "compute-status.json"
            cost_file = Path(td) / "cost-ledger.json"
            comp_file.write_text(json.dumps(compute_v2), encoding="utf-8")
            cost_file.write_text(json.dumps(ledger_v2), encoding="utf-8")

            portal_cfg = validate_portal_config(
                {
                    "adminUsers": ["pi-admin"],
                    "providers": {
                        "prometheus": {"enabled": False},
                        "alertmanager": {"enabled": False},
                        "computeStatus": {"enabled": True, "filePath": str(comp_file)},
                        "costLedger": {"enabled": True, "filePath": str(cost_file)},
                    },
                    "computeStatus": {"hideIpForViewers": True},
                    "views": [{"id": "compute", "navLabel": "Compute", "kind": "compute-status"}],
                }
            )
            # Client config must strip private URL/filePath for both computeStatus and costLedger
            srv, col = create_portal_server(
                host="127.0.0.1",
                port=0,
                portal_config=portal_cfg,
                capabilities={"computeStatus": True, "computeStatusCacheTtlSec": 0.0, "costLedgerCacheTtlSec": 0.0},
            )
            client_provs = col.get_client_config(is_admin=True)["providers"]
            self.assertNotIn("filePath", client_provs["costLedger"])
            self.assertNotIn("url", client_provs["costLedger"])

            t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
            t_srv.start()
            port = srv.server_address[1]
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                try:
                    # 1. /ops-portal/api/compute-live returns schemaVersion 2, pre-aggregated topUsers (CPU+GPU), redacted viewer IPs, and zero cloudCost
                    conn.request(
                        "GET",
                        "/ops-portal/api/compute-live",
                        headers={"Accept-Encoding": "gzip", "X-Forwarded-User": "viewer-1"},
                    )
                    r_live = conn.getresponse()
                    live_body = json.loads(gzip.decompress(r_live.read()).decode("utf-8"))
                    self.assertEqual(r_live.status, 200)
                    self.assertEqual(live_body["schemaVersion"], 2)
                    snap = live_body["snapshot"]
                    self.assertEqual(snap["schemaVersion"], 2)
                    self.assertNotIn("cloudCost", snap)
                    self.assertNotIn("pveHosts", snap)
                    self.assertNotIn("nodeSlurm", snap)
                    self.assertNotIn("slurm", snap)
                    self.assertEqual(snap["domains"]["compute"]["status"], "ok")
                    self.assertEqual(snap["scheduler"]["summary"]["totalCores"], 352)
                    gpu_node = snap["nodes"][0]
                    self.assertEqual(gpu_node["ip"], "已隐藏")
                    self.assertNotIn("sshCommand", gpu_node)
                    self.assertTrue(all("owners" not in g for g in gpu_node["gpus"]))
                    # Verify GPU+CPU co-display in pre-aggregated topUsers on gpu-node-01
                    alice_top = next(u for u in gpu_node["topUsers"] if u["account"] == "alice")
                    self.assertEqual(alice_top["gpuCards"], 1)
                    self.assertEqual(alice_top["cpuCores"], 20.0)
                    self.assertEqual(alice_top["memGib"], 80.0)

                    # 2. /ops-portal/api/cost-ledger reads independent providers.costLedger and merges live hold/slot hints
                    conn.request("GET", "/ops-portal/api/cost-ledger", headers={"X-Forwarded-User": "viewer-1"})
                    r_cost = conn.getresponse()
                    cost_body = json.loads(r_cost.read().decode("utf-8"))
                    self.assertEqual(r_cost.status, 200)
                    self.assertEqual(cost_body["schemaVersion"], 2)
                    self.assertEqual(cost_body["snapshot"]["clusterSummary"]["liveHoldGpus"], 1)
                    bob_ledger = next(u for u in cost_body["snapshot"]["userResources"] if u["account"] == "bob")
                    self.assertEqual(bob_ledger["liveHoldCards"], 1)

                    # 3. Fault isolation: removing cost-ledger.json never degrades /ops-portal/api/compute-live
                    cost_file.unlink()
                    conn.request("GET", "/ops-portal/api/cost-ledger", headers={"X-Forwarded-User": "viewer-1"})
                    r_cost_down = conn.getresponse()
                    cost_down = json.loads(r_cost_down.read().decode("utf-8"))
                    self.assertFalse(cost_down["available"])

                    conn.request("GET", "/ops-portal/api/compute-live", headers={"X-Forwarded-User": "viewer-1"})
                    r_live_ok = conn.getresponse()
                    live_ok = json.loads(r_live_ok.read().decode("utf-8"))
                    self.assertTrue(live_ok["available"])
                    self.assertEqual(live_ok["snapshot"]["domains"]["compute"]["status"], "ok")
                finally:
                    conn.close()
            finally:
                srv.shutdown()
                srv.server_close()
                col.close()

    def test_disk_fleet_endpoint_normalization_etag_and_rbac(self) -> None:
        from datetime import datetime, timezone
        import gzip
        import http.client
        from pathlib import Path
        import tempfile

        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        raw_disk_fleet = {
            "schemaVersion": 1,
            "collectedAt": now_iso,
            "collectorHost": "198.51.100.86",
            "cadence": {"interval": "weekly", "scheduleLabel": "每周一 08:30 自动巡检"},
            "nodes": [
                {
                    "id": "node-storage-01",
                    "rackId": "R-01",
                    "uLabel": "23-24U",
                    "role": "归档存储节点",
                    "serverModel": "2U 24-Bay Storage",
                    "controllerSummary": "SAS3108 RAID6 (BMC 198.51.100.21)",
                    "scanOk": True,
                    "hotsparesReady": 0,
                    "drives": [
                        {
                            "id": "node-storage-01:Slot 1",
                            "slot": "Slot 1",
                            "device": "megaraid,1",
                            "protocol": "ATA",
                            "media": "HDD",
                            "model": "MG07ACA12TEY",
                            "serial": "X940A0D5F9SG",
                            "capacityBytes": 12000138625024,
                            "role": "RAID6 VD0",
                            "smartPassed": True,
                            "tempC": 37,
                            "powerOnHours": 38420,
                            "reallocated": 232,
                            "pendingUncorrectable": 28,
                            "mediaUnc": 1902,
                            "recentUnc7d": True,
                            "verdict": "replace_now",
                            "verdictLabel": "立即更换",
                            "acknowledged": True,
                            "rmaBadge": "RMA 已报修",
                            "partNumber": "0753F0",
                            "reasons": ["驻留不可纠正扇区 28 > 0", "累计介质 UNC 1902 (24h 内新增)"],
                            "sop": "请先在空槽 Slot 23 插入新盘设为热备，通过 BMC 198.51.100.21 发起在线 Copyback。",
                        },
                        {
                            "id": "node-storage-01:Slot 23",
                            "slot": "Slot 23",
                            "media": "BAY",
                            "model": "Empty Hot-Spare Bay",
                            "role": "RAID6 Global Hot Spare",
                            "verdict": "replace_preventive",
                            "verdictLabel": "待补热备盘",
                            "reasons": ["23 盘 RAID6 缺失全局热备盘"],
                        },
                        {
                            "id": "node-storage-01:Slot 2",
                            "slot": "Slot 2",
                            "device": "megaraid,2",
                            "media": "HDD",
                            "model": "MG07ACA12TEY",
                            "serial": "X940A0E1F9SG",
                            "capacityBytes": 12000138625024,
                            "smartPassed": True,
                            "tempC": 36,
                            "verdict": "healthy",
                        },
                    ],
                },
                {
                    "id": "node-gpu-01",
                    "rackId": "R-02",
                    "uLabel": "5-8U",
                    "role": "AI 计算节点",
                    "scanOk": True,
                    "drives": [
                        {
                            "id": "node-gpu-01:NVMe 0",
                            "slot": "NVMe 0",
                            "device": "/dev/nvme0n1",
                            "media": "nvme",
                            "model": "ENTERPRISE NVME 3.84TB",
                            "serial": "S64FNE0R901234",
                            "capacityLabel": "3.84 TB",
                            "smartPassed": True,
                            "wearPct": 4,
                            "availSparePct": 100,
                            "verdict": "healthy",
                        }
                    ],
                },
            ],
        }

        with tempfile.TemporaryDirectory() as td:
            df_file = Path(td) / "disk-fleet.json"
            df_file.write_text(json.dumps(raw_disk_fleet), encoding="utf-8")

            # 1. AdminOnly infra view blocks non-admin on /api/disk-fleet (403) and strips url/filePath from /api/config
            admin_only_cfg = validate_portal_config(
                {
                    "adminUsers": ["ops-admin"],
                    "providers": {
                        "prometheus": {"enabled": False},
                        "alertmanager": {"enabled": False},
                        "diskFleet": {"enabled": True, "filePath": str(df_file)},
                    },
                    "infraMap": {
                        "racks": [{"id": "R-01", "name": "R-01", "totalU": 42}],
                        "nodes": [{"id": "node-storage-01", "name": "node-storage-01", "rackId": "R-01", "uStart": 23, "uEnd": 24}],
                    },
                    "views": [
                        {"id": "overview", "navLabel": "Overview", "kind": "native"},
                        {"id": "infra", "navLabel": "Infra", "kind": "infra-map", "adminOnly": True},
                    ],
                }
            )
            srv, col = create_portal_server(
                host="127.0.0.1",
                port=0,
                portal_config=admin_only_cfg,
                capabilities={"infraMap": True, "diskFleet": True, "diskFleetCacheTtlSec": 30.0},
            )
            client_df_prov = col.get_client_config(is_admin=True)["providers"]["diskFleet"]
            self.assertNotIn("filePath", client_df_prov)
            self.assertNotIn("url", client_df_prov)
            self.assertTrue(client_df_prov["enabled"])

            t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
            t_srv.start()
            port = srv.server_address[1]
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                try:
                    conn.request("GET", "/ops-portal/api/disk-fleet", headers={"X-Forwarded-User": "regular-user"})
                    r_403 = conn.getresponse()
                    r_403.read()
                    self.assertEqual(r_403.status, 403)

                    conn.request(
                        "GET",
                        "/ops-portal/api/disk-fleet",
                        headers={"Accept-Encoding": "gzip", "X-Forwarded-User": "ops-admin"},
                    )
                    r_adm = conn.getresponse()
                    adm_gz = r_adm.read()
                    self.assertEqual(r_adm.status, 200)
                    self.assertEqual(r_adm.getheader("Content-Encoding"), "gzip")
                    df_etag = r_adm.getheader("ETag")
                    self.assertTrue(df_etag and df_etag.startswith('"'))

                    adm_body = json.loads(gzip.decompress(adm_gz).decode("utf-8"))
                    self.assertTrue(adm_body["available"])
                    snap = adm_body["snapshot"]
                    self.assertEqual(snap["summary"]["nodesTotal"], 2)
                    self.assertEqual(snap["summary"]["drivesTotal"], 3)
                    self.assertEqual(snap["summary"]["missingHotspareBays"], 1)
                    self.assertEqual(snap["summary"]["replaceNowCount"], 1)
                    self.assertEqual(snap["summary"]["replacePreventiveCount"], 1)
                    self.assertEqual(snap["summary"]["healthyCount"], 2)
                    self.assertEqual(snap["summary"]["byMedia"], {"hdd": 2, "ssd": 0, "nvme": 1})
                    self.assertEqual(len(snap["actionQueue"]), 2)
                    self.assertEqual(snap["actionQueue"][0]["verdict"], "replace_now")
                    self.assertEqual(snap["actionQueue"][0]["serial"], "X940A0D5F9SG")

                    # Conditional ETag -> 304 Not Modified
                    conn.request(
                        "GET",
                        "/ops-portal/api/disk-fleet",
                        headers={"If-None-Match": df_etag, "X-Forwarded-User": "ops-admin"},
                    )
                    r_304 = conn.getresponse()
                    self.assertEqual(r_304.read(), b"")
                    self.assertEqual(r_304.status, 304)

                    # HEAD supported
                    conn.request("HEAD", "/api/disk-fleet", headers={"X-Forwarded-User": "ops-admin"})
                    r_head = conn.getresponse()
                    self.assertEqual(r_head.read(), b"")
                    self.assertEqual(r_head.status, 200)
                finally:
                    conn.close()
            finally:
                srv.shutdown()
                srv.server_close()
                col.close()

            # 2. Public infra view masks serial numbers and internal IPv4s for non-admin viewers
            public_infra_cfg = copy_cfg = dict(admin_only_cfg)
            copy_cfg["views"] = [
                {"id": "overview", "navLabel": "Overview", "kind": "native"},
                {"id": "infra", "navLabel": "Infra", "kind": "infra-map", "adminOnly": False},
            ]
            srv_pub, col_pub = create_portal_server(
                host="127.0.0.1",
                port=0,
                portal_config=public_infra_cfg,
                capabilities={"infraMap": True, "diskFleet": True},
            )
            t_pub = threading.Thread(target=srv_pub.serve_forever, daemon=True)
            t_pub.start()
            try:
                conn2 = http.client.HTTPConnection("127.0.0.1", srv_pub.server_address[1], timeout=3)
                try:
                    conn2.request("GET", "/api/disk-fleet", headers={"X-Forwarded-User": "regular-user"})
                    r_v = conn2.getresponse()
                    v_body = json.loads(r_v.read().decode("utf-8"))
                    self.assertEqual(r_v.status, 200)
                    v_raw_str = json.dumps(v_body, ensure_ascii=False)
                    self.assertNotIn("198.51.100.21", v_raw_str)
                    self.assertNotIn("198.51.100.86", v_raw_str)
                    self.assertNotIn("X940A0D5F9SG", v_raw_str)
                    self.assertEqual(v_body["snapshot"]["actionQueue"][0]["serial"], "X94****9SG")
                finally:
                    conn2.close()
            finally:
                srv_pub.shutdown()
                srv_pub.server_close()
                col_pub.close()

    def test_optical_fleet_endpoint_normalization_etag_and_rbac(self) -> None:
        from datetime import datetime, timezone
        import gzip
        import http.client
        from pathlib import Path
        import tempfile

        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        raw_optical_fleet = {
            "schemaVersion": 1,
            "collectedAt": now_iso,
            "collectorHost": "198.51.100.86",
            "cadence": {"interval": "weekly", "scheduleLabel": "每周一 08:35 自动巡检"},
            "switches": [
                {
                    "id": "sw-core-main",
                    "name": "sw-core-main",
                    "rackId": "R-01",
                    "uLabel": "41U",
                    "coverageMode": "direct",
                    "coverageLabel": "交换机直采 DOM (198.51.100.254)",
                    "scanOk": True,
                    "ports": [
                        {
                            "port": "eth-0-55",
                            "operState": "up",
                            "mediaKind": "AOC",
                            "transceiverType": "100G_AOC",
                            "vendor": "VENDOR-AOC",
                            "model": "AOC-100G-10M",
                            "serial": "S51B4ZA00G3",
                            "speedGbps": 100,
                            "peerId": "sw-stack-01",
                            "peerLabel": "sw-stack-01 (198.51.100.251)",
                            "rxDbm": -0.47,
                            "txDbm": None,
                            "rawTxDbm": -40.0,
                            "txExemption": "aoc_no_tx_mpd",
                            "biasMa": 5.84,
                            "crcErrors": 0,
                            "verdict": "healthy",
                        },
                        {
                            "port": "eth-0-37",
                            "operState": "down",
                            "isSpare": True,
                            "mediaKind": "OPTICAL",
                            "vendor": "OEM",
                            "model": "SFP-25G-SR",
                            "serial": "SPARE25G001",
                            "speedGbps": 25,
                            "verdict": "healthy",
                        },
                    ],
                },
                {
                    "id": "sw-stack-02",
                    "name": "sw-stack-02",
                    "rackId": "R-02",
                    "uLabel": "40U",
                    "coverageMode": "peer_mirror",
                    "coverageLabel": "对端主机网卡 DOM 镜像核准",
                    "scanOk": True,
                    "ports": [
                        {
                            "port": "2/0/18",
                            "operState": "up",
                            "mediaKind": "OPTICAL",
                            "speedGbps": 10,
                            "peerId": "gpu-node-01",
                            "peerIf": "ens2f1",
                            "peerRxDbm": -11.09,
                            "legSkewDb": 8.79,
                            "verdict": "action_now",
                            "verdictLabel": "立即处置",
                            "acknowledged": True,
                            "badge": "待机房清洁跳线",
                        }
                    ],
                },
            ],
            "links": [
                {
                    "id": "gpu-node-01:ens2f1",
                    "nodeId": "gpu-node-01",
                    "rackId": "R-02",
                    "uLabel": "5-8U",
                    "bondIf": "bond0",
                    "nic": "ens2f1",
                    "switchId": "sw-stack-02",
                    "switchPort": "Ten-GE 2/0/18",
                    "speedGbps": 10,
                    "operState": "up",
                    "mediaKind": "OPTICAL",
                    "coverageMode": "peer_mirror",
                    "vendor": "OPTIC-CO",
                    "model": "SFP-10G-SR",
                    "serial": "OPT99887766",
                    "hostRxDbm": -11.09,
                    "hostTxDbm": -2.41,
                    "legSkewDb": 8.79,
                    "verdict": "action_now",
                    "verdictLabel": "立即处置",
                    "acknowledged": True,
                    "badge": "待机房清洁跳线",
                    "reasons": ["收光 -11.09 dBm 逼近告警下限，同组双腿偏斜 8.79 dB"],
                    "sop": "登录 198.51.100.9 核对链路后清洁 LC 光纤端面。",
                },
                {
                    "id": "cpu-node-02:eno1",
                    "nodeId": "cpu-node-02",
                    "nic": "eno1",
                    "switchId": "sw-stack-01",
                    "switchPort": "Ten-GE 1/0/5",
                    "speedGbps": 10,
                    "operState": "up",
                    "mediaKind": "DAC",
                    "coverageMode": "peer_mirror",
                    "hostErrsTotal": 0,
                    "verdict": "healthy",
                },
                {
                    "id": "sw-core-main:eth-0-55",
                    "kind": "inter_switch",
                    "nodeId": "sw-core-main",
                    "nic": "eth-0-55",
                    "switchId": "sw-stack-01",
                    "switchPort": "HundredGigE1/0/49",
                    "speedGbps": 100,
                    "operState": "up",
                    "mediaKind": "AOC",
                    "coverageMode": "direct",
                    "serial": "S51B4ZA00G3",
                    "switchRxDbm": -0.47,
                    "switchBiasMa": 5.84,
                    "txExemption": "aoc_no_tx_mpd",
                    "verdict": "healthy",
                },
            ],
        }

        with tempfile.TemporaryDirectory() as td:
            of_file = Path(td) / "optical-fleet.json"
            of_file.write_text(json.dumps(raw_optical_fleet), encoding="utf-8")

            admin_only_cfg = validate_portal_config(
                {
                    "adminUsers": ["ops-admin"],
                    "providers": {
                        "prometheus": {"enabled": False},
                        "alertmanager": {"enabled": False},
                        "opticalFleet": {"enabled": True, "filePath": str(of_file)},
                    },
                    "infraMap": {
                        "racks": [{"id": "R-01", "name": "R-01", "totalU": 42}],
                        "switches": [{"id": "sw-core-main", "name": "sw-core-main", "rackId": "R-01", "uStart": 41, "uEnd": 41}],
                    },
                    "views": [
                        {"id": "overview", "navLabel": "Overview", "kind": "native"},
                        {"id": "infra", "navLabel": "Infra", "kind": "infra-map", "adminOnly": True},
                    ],
                }
            )
            srv, col = create_portal_server(
                host="127.0.0.1",
                port=0,
                portal_config=admin_only_cfg,
                capabilities={"infraMap": True, "opticalFleet": True, "opticalFleetCacheTtlSec": 30.0},
            )
            client_of_prov = col.get_client_config(is_admin=True)["providers"]["opticalFleet"]
            self.assertNotIn("filePath", client_of_prov)
            self.assertNotIn("url", client_of_prov)
            self.assertTrue(client_of_prov["enabled"])

            t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
            t_srv.start()
            port = srv.server_address[1]
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                try:
                    conn.request("GET", "/ops-portal/api/optical-fleet", headers={"X-Forwarded-User": "regular-user"})
                    r_403 = conn.getresponse()
                    r_403.read()
                    self.assertEqual(r_403.status, 403)

                    conn.request(
                        "GET",
                        "/ops-portal/api/optical-fleet",
                        headers={"Accept-Encoding": "gzip", "X-Forwarded-User": "ops-admin"},
                    )
                    r_adm = conn.getresponse()
                    adm_gz = r_adm.read()
                    self.assertEqual(r_adm.status, 200)
                    self.assertEqual(r_adm.getheader("Content-Encoding"), "gzip")
                    of_etag = r_adm.getheader("ETag")
                    self.assertTrue(of_etag and of_etag.startswith('"'))

                    adm_body = json.loads(gzip.decompress(adm_gz).decode("utf-8"))
                    self.assertTrue(adm_body["available"])
                    snap = adm_body["snapshot"]
                    self.assertEqual(snap["summary"]["switchesTotal"], 2)
                    self.assertEqual(snap["summary"]["switchesDirectCount"], 1)
                    self.assertEqual(snap["summary"]["switchesPeerMirrorCount"], 1)
                    self.assertEqual(snap["summary"]["linksTotal"], 3)
                    self.assertEqual(snap["summary"]["actionNowCount"], 1)
                    self.assertEqual(snap["summary"]["healthyCount"], 2)
                    self.assertEqual(snap["summary"]["aocExemptCount"], 1)
                    self.assertEqual(snap["summary"]["unacknowledgedActionCount"], 0)
                    self.assertEqual(snap["summary"]["byMedia"], {"optical": 1, "aoc": 1, "dac": 1, "pending": 0})
                    self.assertEqual(snap["switches"][0]["counts"]["spareModules"], 1)
                    self.assertEqual(snap["links"][0]["canonicalSwitchPort"], "2/0/18")
                    self.assertEqual(snap["links"][2]["canonicalSwitchPort"], "1/0/49")
                    self.assertEqual(snap["actionQueue"][0]["serial"], "OPT99887766")

                    conn.request(
                        "GET",
                        "/ops-portal/api/optical-fleet",
                        headers={"If-None-Match": of_etag, "X-Forwarded-User": "ops-admin"},
                    )
                    r_304 = conn.getresponse()
                    self.assertEqual(r_304.read(), b"")
                    self.assertEqual(r_304.status, 304)

                    conn.request("HEAD", "/api/optical-fleet", headers={"X-Forwarded-User": "ops-admin"})
                    r_head = conn.getresponse()
                    self.assertEqual(r_head.read(), b"")
                    self.assertEqual(r_head.status, 200)
                finally:
                    conn.close()
            finally:
                srv.shutdown()
                srv.server_close()
                col.close()

            public_infra_cfg = dict(admin_only_cfg)
            public_infra_cfg["views"] = [
                {"id": "overview", "navLabel": "Overview", "kind": "native"},
                {"id": "infra", "navLabel": "Infra", "kind": "infra-map", "adminOnly": False},
            ]
            srv_pub, col_pub = create_portal_server(
                host="127.0.0.1",
                port=0,
                portal_config=public_infra_cfg,
                capabilities={"infraMap": True, "opticalFleet": True},
            )
            t_pub = threading.Thread(target=srv_pub.serve_forever, daemon=True)
            t_pub.start()
            try:
                conn2 = http.client.HTTPConnection("127.0.0.1", srv_pub.server_address[1], timeout=3)
                try:
                    conn2.request("GET", "/api/optical-fleet", headers={"X-Forwarded-User": "regular-user"})
                    r_v = conn2.getresponse()
                    v_body = json.loads(r_v.read().decode("utf-8"))
                    self.assertEqual(r_v.status, 200)
                    v_raw_str = json.dumps(v_body, ensure_ascii=False)
                    self.assertNotIn("198.51.100.86", v_raw_str)
                    self.assertNotIn("198.51.100.254", v_raw_str)
                    self.assertNotIn("198.51.100.251", v_raw_str)
                    self.assertNotIn("198.51.100.9", v_raw_str)
                    self.assertNotIn("OPT99887766", v_raw_str)
                    self.assertNotIn("S51B4ZA00G3", v_raw_str)
                    self.assertEqual(v_body["snapshot"]["actionQueue"][0]["serial"], "OPT****766")
                finally:
                    conn2.close()
            finally:
                srv_pub.shutdown()
                srv_pub.server_close()
                col_pub.close()


    def test_compute_3d_static_bundle_and_glb_mime_serving(self) -> None:
        import http.client

        portal_cfg = validate_portal_config(
            {
                "providers": {"prometheus": {"enabled": False}, "alertmanager": {"enabled": False}},
                "views": [{"id": "compute", "navLabel": "Compute", "kind": "compute-status"}],
            }
        )
        srv, col = create_portal_server(
            host="127.0.0.1",
            port=0,
            portal_config=portal_cfg,
            capabilities={"computeStatus": True},
        )
        t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
        t_srv.start()
        try:
            conn = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=3)
            try:
                conn.request("GET", "/ops-portal/web/compute-3d/index.html?v=20261222v8")
                r_html = conn.getresponse()
                html_body = r_html.read().decode("utf-8")
                self.assertEqual(r_html.status, 200)
                self.assertIn("text/html", r_html.getheader("Content-Type") or "")
                self.assertIn("./assets/", html_body)

                for glb_name in (
                    "researcher.glb",
                    "accel_pod_base.glb",
                    "llm_reactor_dome.glb",
                    "bigmem_tower.glb",
                    "cpu_blade_rack.glb",
                    "storage_silo.glb",
                    "cold_vault.glb",
                    "ledger_owl.glb",
                    "xunxun_rabbit.glb",
                    "campus_tree.glb",
                    "campus_lounge_props.glb",
                    "museum_stanchion_ring.glb",
                    "wall_lab_console.glb",
                    "lounge_sofa.glb",
                    "courtyard_lamp.glb",
                    "data_shuttle.glb",
                ):
                    conn.request("GET", f"/ops-portal/web/compute-3d/models/{glb_name}?v=20261223v6")
                    r_glb = conn.getresponse()
                    glb_bytes = r_glb.read()
                    self.assertEqual(r_glb.status, 200, glb_name)
                    self.assertEqual(r_glb.getheader("Content-Type"), "model/gltf-binary")
                    self.assertIn("immutable", r_glb.getheader("Cache-Control") or "")
                    self.assertEqual(glb_bytes[:4], b"glTF")
                    etag = r_glb.getheader("ETag")
                    self.assertTrue(etag)

                conn.request(
                    "GET",
                    "/ops-portal/web/compute-3d/models/data_shuttle.glb?v=20261223v6",
                    headers={"If-None-Match": etag},
                )
                r_304 = conn.getresponse()
                self.assertEqual(r_304.read(), b"")
                self.assertEqual(r_304.status, 304)

                # Verify campus diorama contract & dynamic serviceSummary alignment (zero hardcoded :8001)
                import re

                m_entry = re.search(r'\./assets/(index-[A-Za-z0-9_-]+\.js)', html_body)
                self.assertIsNotNone(m_entry)
                conn.request("GET", f"/ops-portal/web/compute-3d/assets/{m_entry.group(1)}")
                r_bundle = conn.getresponse()
                bundle_js = r_bundle.read().decode("utf-8")
                self.assertEqual(r_bundle.status, 200)
                self.assertNotIn(":8001", bundle_js)
                self.assertIn("阵营领地", bundle_js)
                self.assertIn("负载热力", bundle_js)
                self.assertIn("当前无常驻服务加载", bundle_js)
            finally:
                conn.close()
        finally:
            srv.shutdown()
            srv.server_close()
            col.close()

    def test_native_observability_views_metrics_silences_and_promql(self) -> None:
        import http.client
        from opl_ops_portal.metrics_dashboard import parse_dashboard_definition

        state: Dict[str, Any] = {
            "silences": [
                {
                    "id": "sil-existing-01",
                    "status": {"state": "active"},
                    "matchers": [{"name": "alertname", "value": "DiskTempHigh", "isRegex": False, "isEqual": True}],
                    "startsAt": "2026-12-23T00:00:00Z",
                    "endsAt": "2026-12-24T00:00:00Z",
                    "createdBy": "alice",
                    "comment": "Scheduled thermal check",
                }
            ],
            "deleted": [],
            "created": [],
        }

        class MockObsHandler(BaseHTTPRequestHandler):
            def log_message(self, fmt: str, *args: Any) -> None:
                return

            def _reply(self, code: int, body: Any) -> None:
                raw = json.dumps(body).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self) -> None:
                parsed = urllib.parse.urlsplit(self.path)
                qs = urllib.parse.parse_qs(parsed.query)
                if parsed.path == "/api/v1/query":
                    expr = (qs.get("query") or [""])[0]
                    if "bad_syntax(" in expr:
                        self._reply(400, {"status": "error", "errorType": "bad_data", "error": "parse error"})
                        return
                    self._reply(
                        200,
                        {
                            "status": "success",
                            "data": {
                                "resultType": "vector",
                                "result": [
                                    {"metric": {"node": "node-a"}, "value": [1700000000, "42.5"]},
                                    {"metric": {"node": "node-b"}, "value": [1700000000, "88.2"]},
                                ],
                            },
                        },
                    )
                    return
                if parsed.path == "/api/v1/query_range":
                    self._reply(
                        200,
                        {
                            "status": "success",
                            "data": {
                                "resultType": "matrix",
                                "result": [
                                    {
                                        "metric": {"node": "node-a"},
                                        "values": [[1700000000, "10.0"], [1700000030, "20.0"], [1700000060, "NaN"]],
                                    },
                                    {
                                        "metric": {"node": "node-b"},
                                        "values": [[1700000000, "5.0"], [1700000030, "15.0"]],
                                    },
                                ],
                            },
                        },
                    )
                    return
                if parsed.path == "/api/v1/label/__name__/values":
                    self._reply(200, {"status": "success", "data": ["node_cpu_seconds_total", "up"]})
                    return
                if parsed.path == "/api/v1/alerts":
                    self._reply(200, {"status": "success", "data": {"alerts": []}})
                    return
                if parsed.path == "/api/v2/alerts":
                    self._reply(200, [])
                    return
                if parsed.path == "/api/v2/silences":
                    self._reply(200, state["silences"])
                    return
                self._reply(404, {"error": "not found"})

            def do_POST(self) -> None:
                if self.path == "/api/v2/silences":
                    length = int(self.headers.get("Content-Length") or "0")
                    payload = json.loads(self.rfile.read(length).decode("utf-8"))
                    state["created"].append(payload)
                    self._reply(200, {"silenceID": "sil-new-999"})
                    return
                self._reply(404, {})

            def do_DELETE(self) -> None:
                if self.path.startswith("/api/v2/silence/"):
                    sid = self.path.split("/")[-1]
                    state["deleted"].append(sid)
                    self._reply(200, {})
                    return
                self._reply(404, {})

        mock_srv = ThreadingHTTPServer(("127.0.0.1", 0), MockObsHandler)
        mock_port = mock_srv.server_address[1]
        t_mock = threading.Thread(target=mock_srv.serve_forever, daemon=True)
        t_mock.start()

        sample_grafana = {
            "title": "Sample Storage Dashboard",
            "refresh": "15s",
            "time": {"from": "now-1h", "to": "now"},
            "panels": [
                {"type": "row", "title": "Overview"},
                {
                    "id": 1,
                    "type": "stat",
                    "title": "Pool Usage",
                    "gridPos": {"w": 6},
                    "fieldConfig": {"defaults": {"unit": "percent"}},
                    "targets": [{"expr": "pool_usage", "legendFormat": "{{node}}"}],
                },
                {
                    "id": 2,
                    "type": "bargauge",
                    "title": "Node Temp",
                    "gridPos": {"w": 12},
                    "fieldConfig": {"defaults": {"unit": "celsius"}},
                    "targets": [{"expr": "node_temp", "legendFormat": "{{node}}"}],
                },
                {
                    "id": 3,
                    "type": "timeseries",
                    "title": "Throughput",
                    "gridPos": {"w": 24},
                    "fieldConfig": {"defaults": {"unit": "Bps"}},
                    "targets": [{"expr": "io_bps", "legendFormat": "{{node}} IO"}],
                },
            ],
        }
        parsed_def = parse_dashboard_definition(sample_grafana)
        self.assertEqual(parsed_def["defaultRange"], "1h")
        self.assertEqual(parsed_def["refreshSec"], 15)
        self.assertEqual(len(parsed_def["sections"]), 1)
        self.assertEqual(len(parsed_def["sections"][0]["panels"]), 3)

        portal_cfg = validate_portal_config(
            {
                "adminUsers": ["alice"],
                "providers": {
                    "prometheus": {"enabled": True, "baseUrl": f"http://127.0.0.1:{mock_port}", "timeoutSec": 3},
                    "alertmanager": {"enabled": True, "baseUrl": f"http://127.0.0.1:{mock_port}", "timeoutSec": 3},
                },
                "upstreams": {
                    "prometheus": {"label": "Prom", "port": mock_port, "required": True},
                    "alertmanager": {"label": "AM", "port": mock_port, "required": True},
                },
                "views": [
                    {"id": "overview", "navLabel": "Overview", "kind": "native"},
                    {
                        "id": "storage",
                        "navLabel": "Storage",
                        "kind": "metrics-dashboard",
                        "dashboard": sample_grafana,
                        "externalUrlTemplate": "/ext/storage?theme={theme}",
                    },
                    {"id": "alerts", "navLabel": "Alerts", "kind": "alerts-console", "adminOnly": True},
                    {
                        "id": "prometheus",
                        "navLabel": "PromQL",
                        "kind": "promql-console",
                        "adminOnly": True,
                        "presets": [{"category": "Core", "label": "Up", "expr": "up", "mode": "instant"}],
                    },
                ],
            }
        )
        srv, col = create_portal_server(host="127.0.0.1", port=0, portal_config=portal_cfg)
        t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
        t_srv.start()
        try:
            conn = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=4)
            try:
                # 1. metrics-dashboard evaluates Grafana JSON cleanly & strips internal payload from client config
                conn.request("GET", "/api/metrics-dashboard?id=storage&range=3h", headers={"X-Forwarded-User": "bob"})
                r = conn.getresponse()
                md = json.loads(r.read().decode("utf-8"))
                self.assertEqual(r.status, 200)
                self.assertEqual(md["range"], "3h")
                self.assertEqual(md["panelCount"], 3)
                ts_panel = md["sections"][0]["panels"][2]
                self.assertEqual(ts_panel["series"][0]["label"], "node-a IO")
                self.assertIsNone(ts_panel["series"][0]["values"][2][1])  # NaN -> None
                bar_panel = md["sections"][0]["panels"][1]
                self.assertGreater(bar_panel["items"][0]["value"], bar_panel["items"][1]["value"])  # sorted desc

                # 2. Viewer RBAC enforcement on admin-only APIs
                for ep in ("/api/silences", "/api/promql/metrics", "/api/promql/query?expr=up", "/api/promql/query_range?expr=up&range=1h"):
                    conn.request("GET", ep, headers={"X-Forwarded-User": "bob"})
                    rr = conn.getresponse()
                    rr.read()
                    self.assertEqual(rr.status, 403, ep)

                # 3. CSRF header enforced on POST/DELETE
                body_bytes = json.dumps(
                    {
                        "matchers": [{"name": "alertname", "value": "TestAlert", "isRegex": False, "isEqual": True}],
                        "durationSec": 3600,
                        "comment": "test silence",
                    }
                ).encode("utf-8")
                conn.request(
                    "POST",
                    "/api/silences",
                    body=body_bytes,
                    headers={"X-Forwarded-User": "alice", "Content-Type": "application/json"},
                )
                r_csrf = conn.getresponse()
                r_csrf.read()
                self.assertEqual(r_csrf.status, 403)

                # 4. Admin GET / POST / DELETE silences
                conn.request("GET", "/api/silences", headers={"X-Forwarded-User": "alice"})
                r_list = conn.getresponse()
                sil_data = json.loads(r_list.read().decode("utf-8"))
                self.assertEqual(r_list.status, 200)
                self.assertEqual(len(sil_data["silences"]), 1)

                conn.request(
                    "POST",
                    "/api/silences",
                    body=body_bytes,
                    headers={
                        "X-Forwarded-User": "alice",
                        "Content-Type": "application/json",
                        "X-OPL-Action": "1",
                    },
                )
                r_create = conn.getresponse()
                create_data = json.loads(r_create.read().decode("utf-8"))
                self.assertEqual(r_create.status, 200)
                self.assertEqual(create_data["silenceID"], "sil-new-999")
                self.assertEqual(state["created"][0]["createdBy"], "alice")

                conn.request(
                    "DELETE",
                    "/api/silences/sil-new-999",
                    headers={"X-Forwarded-User": "alice", "X-OPL-Action": "1"},
                )
                r_del = conn.getresponse()
                r_del.read()
                self.assertEqual(r_del.status, 200)
                self.assertEqual(state["deleted"], ["sil-new-999"])

                # 5. Admin PromQL error pass-through & metric list
                conn.request("GET", "/api/promql/metrics", headers={"X-Forwarded-User": "alice"})
                r_m = conn.getresponse()
                self.assertEqual(json.loads(r_m.read().decode("utf-8"))["metrics"], ["node_cpu_seconds_total", "up"])

                conn.request("GET", "/api/promql/query?expr=bad_syntax(", headers={"X-Forwarded-User": "alice"})
                r_err = conn.getresponse()
                err_data = json.loads(r_err.read().decode("utf-8"))
                self.assertEqual(r_err.status, 200)
                self.assertFalse(err_data["ok"])
                self.assertEqual(err_data["errorType"], "bad_data")

                conn.request("GET", "/api/promql/query_range?expr=up&range=15m", headers={"X-Forwarded-User": "alice"})
                r_rng = conn.getresponse()
                rng_data = json.loads(r_rng.read().decode("utf-8"))
                self.assertEqual(r_rng.status, 200)
                self.assertTrue(rng_data["ok"])
                self.assertEqual(rng_data["range"], "15m")

                # 6. Client config excludes raw dashboard JSON
                conn.request("GET", "/api/config", headers={"X-Forwarded-User": "alice"})
                r_cfg = conn.getresponse()
                cfg_data = json.loads(r_cfg.read().decode("utf-8"))
                self.assertNotIn("_metricsDashboards", cfg_data["config"])
                st_view = [v for v in cfg_data["config"]["views"] if v["id"] == "storage"][0]
                self.assertNotIn("dashboard", st_view)
                self.assertNotIn("dashboardPath", st_view)
            finally:
                conn.close()
        finally:
            srv.shutdown()
            srv.server_close()
            col.close()
            mock_srv.shutdown()
            mock_srv.server_close()

    def test_compute_view_plugins_config_validation_and_pixel_bundle(self):
        base_cfg = {
            "brand": {"name": "Test Lab"},
            "views": [{"id": "compute", "navLabel": "算力", "kind": "compute-status"}],
            "computeStatus": {
                "defaultView": "pixel",
                "viewPlugins": [
                    {
                        "id": "heatmap",
                        "label": "热力",
                        "kind": "iframe",
                        "entry": "web/plugins/heatmap/index.html",
                        "aliases": ["heat"],
                        "order": 40,
                        "enabled": True,
                    }
                ],
            },
        }
        validated = validate_portal_config(base_cfg)
        self.assertEqual(validated["computeStatus"]["defaultView"], "pixel")
        self.assertEqual(validated["computeStatus"]["viewPlugins"][0]["id"], "heatmap")

        # Reject javascript: URI
        bad_url = json.loads(json.dumps(base_cfg))
        bad_url["computeStatus"]["viewPlugins"][0]["entry"] = "javascript:alert(1)"
        with self.assertRaises(ConfigValidationError):
            validate_portal_config(bad_url)

        # Reject duplicate IDs
        dup_id = json.loads(json.dumps(base_cfg))
        dup_id["computeStatus"]["viewPlugins"].append(
            {"id": "heatmap", "label": "重复", "kind": "iframe", "entry": "/dup.html"}
        )
        with self.assertRaises(ConfigValidationError):
            validate_portal_config(dup_id)

        # Verify built compute-pixel bundle exists and is self-contained
        import pathlib
        px_index = pathlib.Path(__file__).resolve().parent.parent / "web" / "compute-pixel" / "index.html"
        self.assertTrue(px_index.is_file(), f"Missing built bundle: {px_index}")
        self.assertIn("2.5D 像素", px_index.read_text(encoding="utf-8"))

    def test_responsive_subgrid_and_narrow_viewport_css_invariants(self) -> None:
        import pathlib
        import re

        repo_root = pathlib.Path(__file__).resolve().parent.parent
        portal_css = (repo_root / "web" / "styles" / "portal.css").read_text(encoding="utf-8")
        compute_css = (repo_root / "web" / "styles" / "compute.css").read_text(encoding="utf-8")
        infra_css = (repo_root / "web" / "styles" / "infra.css").read_text(encoding="utf-8")
        cost_css = (repo_root / "web" / "styles" / "cost.css").read_text(encoding="utf-8")

        # 1. Subgrid cards must never carry inline-size containment on article.kpi-card / article.card
        kpi_block = re.search(r"article\.kpi-card,\s*article\.card\s*\{([^}]*)\}", portal_css)
        self.assertIsNotNone(kpi_block)
        self.assertNotIn("container-type", kpi_block.group(1))

        # 2. Every grid-template-rows: subgrid declaration must pair explicit single-track column sizing
        for css_name, css_body in (
            ("portal.css", portal_css),
            ("compute.css", compute_css),
            ("infra.css", infra_css),
            ("cost.css", cost_css),
        ):
            blocks = [b for b in css_body.split("}") if "grid-template-rows: subgrid" in b]
            self.assertGreater(len(blocks), 0, f"Expected subgrid blocks in {css_name}")
            for blk in blocks:
                self.assertIn(
                    "grid-template-columns: minmax(0, 1fr)",
                    blk,
                    f"Missing explicit column sizing on subgrid block in {css_name}: {blk[-120:]}",
                )

        # 3. Cost ledger wide 8-column table keeps horizontal scroll active below 1360px
        self.assertIn("@media (min-width: 1360px)", cost_css)
        self.assertNotIn("@media (min-width: 1024px)", cost_css)

        # 4. Built 3D & Pixel stage bundles link existing hashed CSS assets with narrow-viewport guards
        for slug, marker in (
            ("compute-3d", "calc(100% - 52px)"),
            ("compute-pixel", "calc(100% - 118px)"),
        ):
            idx_html = (repo_root / "web" / slug / "index.html").read_text(encoding="utf-8")
            m_css = re.search(r"\./assets/(index-[A-Za-z0-9_-]+\.css)", idx_html)
            self.assertIsNotNone(m_css, f"Missing hashed stylesheet in web/{slug}/index.html")
            css_file = repo_root / "web" / slug / "assets" / m_css.group(1)
            self.assertTrue(css_file.is_file(), f"Missing stylesheet asset: {css_file}")
            self.assertIn(marker, css_file.read_text(encoding="utf-8"))


    def test_public_agent_status_zero_pii_recommendations_and_etag(self) -> None:
        import datetime
        import gzip
        import http.client
        import tempfile
        from pathlib import Path

        mock_state = _MockMonitoringState()
        mock_state.scalars.update(
            {
                'count(up{job="cluster_nodes"} == 1)': 14.0,
                'count(up{job="cluster_nodes"})': 14.0,
                'count(node_cpu_seconds_total{job="cluster_nodes",mode="idle"})': 1824.0,
                '100 * (1 - avg(rate(node_cpu_seconds_total{job="cluster_nodes",mode="idle"}[2m])))': 15.2,
                "sum(gpu_total_fast)": 8.0,
                "count(gpu_free_fast)": 5.0,
                "sum(gpu_total_big)": 8.0,
                "count(gpu_free_big)": 2.0,
                "sum(gpu_total_spec)": 16.0,
                "count(gpu_free_spec)": 14.0,
                "avg(pool_ratio)": 0.84,
                "sum(pool_avail)": 120.0 * (1024 ** 4),
                "sum(pool_total)": 700.0 * (1024 ** 4),
                "min(svc_portal_up)": 1.0,
            }
        )
        mock_srv, mock_port = _start_mock_monitoring(mock_state)
        try:
            now_iso = (
                datetime.datetime.now(datetime.timezone.utc)
                .replace(microsecond=0)
                .isoformat()
                .replace("+00:00", "Z")
            )
            with tempfile.TemporaryDirectory() as td:
                snap_file = Path(td) / "compute-status.json"
                snap_file.write_text(
                    json.dumps(
                        {
                            "schemaVersion": 2,
                            "collectorHost": "secret-collector-host-01",
                            "collectedAt": now_iso,
                            "scheduler": {
                                "kind": "slurm",
                                "ok": True,
                                "state": "operational",
                                "summary": {
                                    "totalNodes": 14,
                                    "onlineNodes": 14,
                                    "allocCores": 320,
                                    "idleCores": 1504,
                                    "totalCores": 1824,
                                    "runningJobs": 6,
                                    "pendingJobs": 1,
                                },
                                "partitions": [
                                    {
                                        "id": "cpu",
                                        "label": "cpu",
                                        "isDefault": True,
                                        "isSubsetOf": None,
                                        "nodeIds": ["secret-node-cpu-01"],
                                        "totalNodes": 10,
                                        "onlineNodes": 10,
                                        "allocCores": 200,
                                        "idleCores": 1624,
                                        "totalCores": 1824,
                                        "allocGpus": 0,
                                        "idleGpus": 0,
                                        "totalGpus": 0,
                                        "runningJobs": 4,
                                        "pendingJobs": 0,
                                    },
                                    {
                                        "id": "gpu-fast",
                                        "label": "gpu-fast",
                                        "isDefault": False,
                                        "isSubsetOf": "gpu",
                                        "nodeIds": ["secret-node-gpu-01"],
                                        "totalNodes": 1,
                                        "onlineNodes": 1,
                                        "allocCores": 32,
                                        "idleCores": 96,
                                        "totalCores": 128,
                                        "allocGpus": 0,
                                        "idleGpus": 0,
                                        "totalGpus": 0,
                                        "runningJobs": 2,
                                        "pendingJobs": 0,
                                    },
                                ],
                                "nodes": {},
                            },
                            "nodes": [
                                {
                                    "nodeId": "secret-node-gpu-01",
                                    "hostName": "secret-node-gpu-01",
                                    "ip": "198.51.100.44",
                                    "ok": True,
                                    "cpuCores": 128,
                                    "memoryTotalGib": 512.0,
                                    "gpus": [
                                        {
                                            "index": 0,
                                            "name": "Accel-24G",
                                            "vendor": "nvidia",
                                            "utilPct": 88.0,
                                            "vramUsedMib": 20480,
                                            "vramTotalMib": 24576,
                                            "owners": ["secret-user-alice (20.0G)"],
                                        }
                                    ],
                                }
                            ],
                            "userResources": [
                                {
                                    "account": "secret-user-alice",
                                    "displayName": "Alice Secret",
                                    "cpuCoresUsed": 32.0,
                                    "memUsedGib": 128.0,
                                }
                            ],
                        }
                    ),
                    encoding="utf-8",
                )
                cfg = validate_portal_config(
                    {
                        "providers": {
                            "prometheus": {"enabled": True, "baseUrl": f"http://127.0.0.1:{mock_port}"},
                            "computeStatus": {"enabled": True, "filePath": str(snap_file)},
                        },
                        "upstreams": {
                            "prometheus": {"label": "Prometheus", "port": mock_port, "required": True},
                        },
                        "publicOverview": {
                            "cluster": {
                                "nodesOnlineQuery": 'count(up{job="cluster_nodes"} == 1)',
                                "nodesTotalQuery": 'count(up{job="cluster_nodes"})',
                                "cpuCoresTotalQuery": 'count(node_cpu_seconds_total{job="cluster_nodes",mode="idle"})',
                                "cpuUtilPctQuery": '100 * (1 - avg(rate(node_cpu_seconds_total{job="cluster_nodes",mode="idle"}[2m])))',
                            },
                            "gpus": [
                                {
                                    "id": "pool-fast",
                                    "label": "Fast GPU",
                                    "partition": "gpu-fast",
                                    "mode": "slurm",
                                    "totalQuery": "sum(gpu_total_fast)",
                                    "freeQuery": "count(gpu_free_fast)",
                                },
                                {
                                    "id": "pool-big",
                                    "label": "Big VRAM GPU",
                                    "partition": "gpu-big",
                                    "mode": "slurm",
                                    "totalQuery": "sum(gpu_total_big)",
                                    "freeQuery": "count(gpu_free_big)",
                                },
                                {
                                    "id": "pool-spec",
                                    "label": "Specialized Accel",
                                    "partition": "gpu-spec",
                                    "mode": "slurm",
                                    "totalQuery": "sum(gpu_total_spec)",
                                    "freeQuery": "count(gpu_free_spec)",
                                },
                            ],
                            "storage": [
                                {
                                    "id": "work",
                                    "label": "Work Pool",
                                    "pathHint": "~/work",
                                    "ratioQuery": "avg(pool_ratio)",
                                    "availBytesQuery": "sum(pool_avail)",
                                    "totalBytesQuery": "sum(pool_total)",
                                    "warnPct": 80,
                                    "dangerPct": 90,
                                }
                            ],
                            "services": [
                                {"id": "portal", "label": "Portal", "query": "min(svc_portal_up)", "required": True}
                            ],
                        },
                        "agentStatus": {
                            "portalUrl": "https://portal.example.org",
                            "defaultCpuPartition": "cpu",
                            "bigmemCpuPartition": "cpu-bigmem",
                            "defaultGpuPartition": "gpu",
                            "primaryGpuPartitions": ["gpu-fast", "gpu-big"],
                            "specializedGpuPartitions": ["gpu-spec"],
                            "discovery": {
                                "llmsTxt": "/llms.txt",
                                "skillMd": "/skill.md",
                                "wellKnownSkills": "/.well-known/agent-skills/index.json",
                            },
                        },
                        "views": [{"id": "overview", "navLabel": "Overview"}],
                    }
                )
                srv, col = create_portal_server(
                    host="127.0.0.1",
                    port=0,
                    portal_config=cfg,
                    capabilities={"publicOverview": True, "agentStatus": True, "computeStatus": True},
                )
                # Browser /api/config must strip agentStatus so SSR HTML stays lean
                self.assertNotIn("agentStatus", col.get_client_config(is_admin=True))
                t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
                t_srv.start()
                port = srv.server_address[1]
                try:
                    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                    try:
                        conn.request("GET", "/api/public-agent-status", headers={"Accept-Encoding": "gzip"})
                        resp = conn.getresponse()
                        raw_gz = resp.read()
                        self.assertEqual(resp.status, 200)
                        self.assertEqual(resp.getheader("Content-Encoding"), "gzip")
                        etag = resp.getheader("ETag")
                        self.assertTrue(etag and etag.startswith('"'))
                        body = json.loads(gzip.decompress(raw_gz).decode("utf-8"))

                        self.assertEqual(body["schema_version"], "opl-agent-status.v1")
                        self.assertEqual(body["status"], "operational")
                        self.assertEqual(body["recommendations"]["cpu_partition"], "cpu")
                        self.assertEqual(body["recommendations"]["bigmem_cpu_partition"], "cpu-bigmem")
                        self.assertEqual(body["recommendations"]["gpu_partition"], "gpu")
                        self.assertEqual(body["recommendations"]["best_specific_gpu_partition"], "gpu-fast")
                        self.assertEqual(body["recommendations"]["default_gpus_per_job"], 1)
                        self.assertIn("minimum necessary", body["recommendations"]["scale_out_policy"])
                        self.assertEqual(len(body["recommendations"]["storage_warnings"]), 1)
                        self.assertEqual(body["contract"]["discovery"]["skillMd"], "/skill.md")

                        # Partition GPU counts cross-filled from publicOverview GPU pool without leaking nodeIds/topUsers
                        p_gpu = next(p for p in body["partitions"] if p["id"] == "gpu-fast")
                        self.assertEqual(p_gpu["gpus_idle"], 5)
                        self.assertEqual(p_gpu["gpus_total"], 8)
                        self.assertNotIn("nodeIds", p_gpu)
                        self.assertNotIn("topUsers", p_gpu)

                        serialized = json.dumps(body, ensure_ascii=False)
                        self.assertNotIn("secret-user-alice", serialized)
                        self.assertNotIn("Alice Secret", serialized)
                        self.assertNotIn("secret-node-gpu-01", serialized)
                        self.assertNotIn("secret-node-cpu-01", serialized)
                        self.assertNotIn("secret-collector-host-01", serialized)
                        self.assertNotIn("198.51.100.44", serialized)

                        # Conditional ETag -> 304 Not Modified + alias /api/agent-status + HEAD
                        conn.request("GET", "/api/agent-status", headers={"If-None-Match": etag})
                        r_304 = conn.getresponse()
                        self.assertEqual(r_304.read(), b"")
                        self.assertEqual(r_304.status, 304)

                        conn.request("HEAD", "/api/public-agent-status")
                        r_head = conn.getresponse()
                        self.assertEqual(r_head.read(), b"")
                        self.assertEqual(r_head.status, 200)
                    finally:
                        conn.close()
                finally:
                    srv.shutdown()
                    srv.server_close()
                    col.close()

                # Disabled capability returns 404
                srv_off, col_off = create_portal_server(
                    host="127.0.0.1",
                    port=0,
                    portal_config=cfg,
                    capabilities={"agentStatus": False},
                )
                t_off = threading.Thread(target=srv_off.serve_forever, daemon=True)
                t_off.start()
                try:
                    with self.assertRaises(urllib.error.HTTPError) as ctx404:
                        urllib.request.urlopen(
                            f"http://127.0.0.1:{srv_off.server_address[1]}/api/public-agent-status",
                            timeout=3,
                        )
                    self.assertEqual(ctx404.exception.code, 404)
                    ctx404.exception.close()
                finally:
                    srv_off.shutdown()
                    srv_off.server_close()
                    col_off.close()
        finally:
            mock_srv.shutdown()
            mock_srv.server_close()

    def test_low_vram_owned_gpu_and_reserved_slot_copy(self) -> None:
        from pathlib import Path
        from opl_ops_portal.compute_projection import classify_gpu_slot_state, normalize_compute_snapshot_v2

        # Active user PID with <15% VRAM (2062 / 24576 MiB = 8.4%) during an I/O dip (0% util, 10m avg 80%)
        # must stay 'active', never regressing to 'free'.
        self.assertEqual(
            classify_gpu_slot_state(
                node_ok=True,
                is_inference_host=False,
                util_pct=0.0,
                mem_used_mib=2062.0,
                mem_total_mib=24576.0,
                util_10m_avg_pct=80.0,
                has_owner=True,
                is_drained=False,
            ),
            "active",
        )
        # Same low VRAM with 10m avg <=5% and >=2048 MiB classifies as 'hold'.
        self.assertEqual(
            classify_gpu_slot_state(
                node_ok=True,
                is_inference_host=False,
                util_pct=0.0,
                mem_used_mib=2062.0,
                mem_total_mib=24576.0,
                util_10m_avg_pct=1.0,
                has_owner=True,
                is_drained=False,
            ),
            "hold",
        )
        # Truly unowned card (<15% VRAM, <15% util, no owner) remains 'free'.
        self.assertEqual(
            classify_gpu_slot_state(
                node_ok=True,
                is_inference_host=False,
                util_pct=0.0,
                mem_used_mib=1.0,
                mem_total_mib=24576.0,
                util_10m_avg_pct=0.0,
                has_owner=False,
                is_drained=False,
            ),
            "free",
        )

        # Reserved Slurm slot carrying job owner attribution is aggregated into node topUsers.
        norm = normalize_compute_snapshot_v2(
            {
                "schemaVersion": 2,
                "collectedAt": "2026-12-29T00:00:00Z",
                "collectorHost": "ctrl-01",
                "nodes": [
                    {
                        "nodeId": "gpu-worker-01",
                        "nodeMode": "interactive",
                        "ok": True,
                        "cpuCores": 64,
                        "cpuUtilPct1m": 12.0,
                        "memTotalMib": 262144.0,
                        "memAvailMib": 196608.0,
                        "gpus": [
                            {
                                "index": 0,
                                "name": "RTX 3090",
                                "state": "reserved",
                                "utilPct": 0.0,
                                "memUsedMib": 1.0,
                                "memTotalMib": 24576.0,
                                "ownerDetails": [
                                    {
                                        "userId": "alice",
                                        "displayName": "Alice Example",
                                        "vramMib": 1.0,
                                        "source": "slurm",
                                        "jobId": "9101",
                                    }
                                ],
                            },
                            {
                                "index": 1,
                                "name": "RTX 3090",
                                "state": "free",
                                "utilPct": 0.0,
                                "memUsedMib": 1.0,
                                "memTotalMib": 24576.0,
                                "ownerDetails": [],
                            },
                        ],
                    }
                ],
                "userResources": [],
            }
        )
        top_users = norm["nodes"][0]["topUsers"]
        self.assertEqual(len(top_users), 1)
        self.assertEqual(top_users[0]["account"], "alice")
        self.assertEqual(top_users[0]["gpuCards"], 1)

        # Verify self-contradictory copy "预留空闲" is completely absent from web/ sources.
        repo_root = Path(__file__).resolve().parent.parent
        for web_file in (repo_root / "web").rglob("*.js"):
            self.assertNotIn("预留空闲", web_file.read_text(encoding="utf-8"), f"Found ambiguous copy in {web_file}")


    def test_dcim_v2_enclosures_u_collision_and_power_thermal_telemetry(self) -> None:
        # 1. Valid 14U 3-enclosure node + left/right half-width blades coexisting in the same U range
        valid_cfg = validate_portal_config(
            {
                "infraMap": {
                    "racks": [{"id": "R-01", "name": "R-01", "totalU": 42}],
                    "nodes": [
                        {
                            "id": "blade-l",
                            "rackId": "R-01",
                            "uStart": 2,
                            "uEnd": 3,
                            "slotSide": "left",
                        },
                        {
                            "id": "blade-r",
                            "rackId": "R-01",
                            "uStart": 2,
                            "uEnd": 3,
                            "slotSide": "right",
                        },
                        {
                            "id": "accel-14u",
                            "rackId": "R-01",
                            "uStart": 17,
                            "uEnd": 30,
                            "enclosures": [
                                {
                                    "id": "accel-14u-head",
                                    "role": "head",
                                    "uStart": 29,
                                    "uEnd": 30,
                                    "oobIp": "198.51.100.31",
                                },
                                {
                                    "id": "accel-14u-exp1",
                                    "role": "expansion",
                                    "uStart": 23,
                                    "uEnd": 28,
                                    "oobIp": "198.51.100.32",
                                    "gpuRange": [0, 7],
                                },
                                {
                                    "id": "accel-14u-exp2",
                                    "role": "expansion",
                                    "uStart": 17,
                                    "uEnd": 22,
                                    "oobIp": "198.51.100.33",
                                    "gpuRange": [8, 15],
                                },
                            ],
                        },
                    ],
                },
                "views": [{"id": "overview", "navLabel": "Overview"}],
            }
        )
        self.assertEqual(len(valid_cfg["infraMap"]["nodes"][2]["enclosures"]), 3)

        # 2. Reject U collision between two non-provisional full-width nodes in the same rack
        with self.assertRaises(ConfigValidationError):
            validate_portal_config(
                {
                    "infraMap": {
                        "racks": [{"id": "R-01", "totalU": 42}],
                        "nodes": [
                            {"id": "n1", "rackId": "R-01", "uStart": 5, "uEnd": 8},
                            {"id": "n2", "rackId": "R-01", "uStart": 8, "uEnd": 11},
                        ],
                    }
                }
            )

        # 3. Reject sub-enclosure outside parent node U range or overlapping another sub-enclosure
        with self.assertRaises(ConfigValidationError):
            validate_portal_config(
                {
                    "infraMap": {
                        "racks": [{"id": "R-01", "totalU": 42}],
                        "nodes": [
                            {
                                "id": "n-comp",
                                "rackId": "R-01",
                                "uStart": 17,
                                "uEnd": 30,
                                "enclosures": [
                                    {"id": "e1", "uStart": 17, "uEnd": 24},
                                    {"id": "e2", "uStart": 24, "uEnd": 30},
                                ],
                            }
                        ],
                    }
                }
            )

        # 4. Verify live power, inlet/exhaust thermal, PSU redundancy, and per-enclosure telemetry aggregation
        mock_state = _MockMonitoringState()
        mock_state.vectors = {
            "up_q": [
                {"metric": {"node": "accel-14u"}, "value": [1700000000, "1"]},
                {"metric": {"node": "gpu-4u"}, "value": [1700000000, "1"]},
            ],
            "pwr_q": [
                {"metric": {"node": "accel-14u"}, "value": [1700000000, "4850"]},
                {"metric": {"node": "gpu-4u"}, "value": [1700000000, "3577"]},
            ],
            "in_q": [
                {"metric": {"node": "accel-14u"}, "value": [1700000000, "26.0"]},
                {"metric": {"node": "gpu-4u"}, "value": [1700000000, "23.0"]},
            ],
            "ex_q": [
                {"metric": {"node": "accel-14u"}, "value": [1700000000, "41.0"]},
            ],
            "psu_pres_q": [
                {"metric": {"node": "gpu-4u"}, "value": [1700000000, "4"]},
            ],
            "psu_ok_q": [
                {"metric": {"node": "gpu-4u"}, "value": [1700000000, "3"]},
            ],
            "enc_up_q": [
                {"metric": {"node": "accel-14u", "oob_ip": "198.51.100.32", "oob_role": "expansion"}, "value": [1700000000, "1"]},
                {"metric": {"node": "accel-14u", "oob_ip": "198.51.100.33", "oob_role": "expansion"}, "value": [1700000000, "1"]},
            ],
            "enc_in_q": [
                {"metric": {"node": "accel-14u", "oob_ip": "198.51.100.32"}, "value": [1700000000, "30.0"]},
                {"metric": {"node": "accel-14u", "oob_ip": "198.51.100.33"}, "value": [1700000000, "24.0"]},
            ],
        }
        mock_srv, mock_port = _start_mock_monitoring(mock_state)
        try:
            telem_portal_cfg = validate_portal_config(
                {
                    "providers": {"prometheus": {"enabled": True, "baseUrl": f"http://127.0.0.1:{mock_port}"}},
                    "upstreams": {"prometheus": {"label": "Prometheus", "port": mock_port, "required": True}},
                    "infraMap": {
                        "racks": [{"id": "R-01", "totalU": 42}],
                        "nodes": [
                            {"id": "accel-14u", "rackId": "R-01", "uStart": 17, "uEnd": 30},
                            {"id": "gpu-4u", "rackId": "R-01", "uStart": 2, "uEnd": 5},
                        ],
                        "telemetry": {
                            "nodeUpQuery": "up_q",
                            "nodePowerWattsQuery": "pwr_q",
                            "nodeInletTempQuery": "in_q",
                            "nodeExhaustTempQuery": "ex_q",
                            "bmcPsuPresentQuery": "psu_pres_q",
                            "bmcPsuHealthyQuery": "psu_ok_q",
                            "bmcEnclosureReachableQuery": "enc_up_q",
                            "bmcEnclosureInletTempQuery": "enc_in_q",
                        },
                    },
                    "views": [{"id": "infra", "navLabel": "Infra", "kind": "infra-map"}],
                }
            )
            col = PortalCollector(telem_portal_cfg, validate_capabilities({"snapshotCacheTtlSec": 0}))
            try:
                res = col.get_infra_telemetry()
                self.assertEqual(res["totals"]["power_watts"], 8427.0)
                self.assertEqual(res["totals"]["avg_inlet_temp_c"], 24.5)
                self.assertEqual(res["totals"]["max_inlet_temp_c"], 26.0)
                self.assertEqual(res["totals"]["psu_fault_nodes"], 1)
                acc = res["nodes"]["accel-14u"]
                self.assertEqual(acc["power_watts"], 4850.0)
                self.assertEqual(acc["inlet_temp_c"], 26.0)
                self.assertEqual(acc["exhaust_temp_c"], 41.0)
                self.assertTrue(acc["enclosures"]["198.51.100.32"]["reachable"])
                self.assertEqual(acc["enclosures"]["198.51.100.32"]["inlet_temp_c"], 30.0)
                self.assertEqual(acc["enclosures"]["198.51.100.33"]["inlet_temp_c"], 24.0)
            finally:
                col.close()
        finally:
            mock_srv.shutdown()
            mock_srv.server_close()

    def test_llm_status_admin_vs_viewer_redaction_and_dashboard_projection(self) -> None:
        import tempfile

        scheme = "http"
        mock_state = _MockMonitoringState()
        mock_state.vectors = {
            "pub_tok_q": [{"metric": {}, "value": [1700000000, "245.6"]}],
            "adm_gw_q": [{"metric": {}, "value": [1700000000, "1"]}],
        }
        mock_srv, mock_port = _start_mock_monitoring(mock_state)
        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                snap_path = Path(tmpdir) / "llm-status.json"
                ep_val = f"{scheme}://198.51.100.42:8000/v1"
                snap_path.write_text(
                    json.dumps(
                        {
                            "contract": "llm-status.v1",
                            "collectedAt": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                            "collectorHost": "ops-ctrl-01",
                            "derivedState": "operational",
                            "service": {
                                "nodeId": "gpu-infer-01",
                                "rackLabel": "Z3/S15",
                                "modelName": "DeepSeek-V4.1-Flash",
                                "modelId": "deepseek-v4.1",
                                "engineName": "2xTP4 Helios",
                                "topologyLabel": "198.51.100.42:8000 · Dual NUMA",
                                "internalEndpoint": ep_val,
                                "docUrl": "/docs/llm-api.html",
                            },
                            "throughput": {
                                "decodeTokPerSec": 182.4,
                                "prefillTokPerSec": 640.0,
                                "perStreamDecodeTokPerSec": 94.8,
                                "tpotAvgMs": 10.5,
                                "perStreamSource": "tpot_5m",
                                "runningRequests": 6,
                                "waitingRequests": 0,
                                "goodputPct5m": 99.5,
                            },
                            "replicas": [
                                {
                                    "id": "dsv41-n0",
                                    "label": "NUMA 0",
                                    "up": True,
                                    "decodeTokPerSec": 91.2,
                                    "prefillTokPerSec": 320.0,
                                    "perStreamDecodeTokPerSec": 95.1,
                                    "tpotAvgMs": 10.5,
                                }
                            ],
                            "latency": {
                                "streamingTtftP50Ms": 156.2,
                                "streamingTtftP95Ms": 284.5,
                                "streamingSampleCount5m": 42,
                                "e2eP50Sec": 3.4,
                                "e2eP95Sec": 9.8,
                                "e2eSampleCount5m": 12,
                            },
                            "cacheAndMemory": {
                                "kvUsageAvgPct": 12.4,
                                "prefixHitPct": 24.5,
                                "prefixRequestHitPct": 99.2,
                                "routerCacheHitPct": 88.4,
                            },
                            "qos": {
                                "routerUp": True,
                                "activeTier": "normal",
                                "activeTierLabel": "工作日常规档 · 8卡就绪 (n0=0 / n1=64)",
                                "asymmetricMode": True,
                                "borrowState": "active",
                                "n0BatchCap": 0,
                                "n0BatchInflight": 0,
                                "n1BatchCap": 64,
                                "n1BatchInflight": 12,
                                "priorityInflight": 1,
                                "batchInflight": 12,
                                "batchEffectiveCap": 64,
                                "batchBaseCap": 64,
                                "batchPerIpCap": 80,
                                "priorityBorrowN1Ready": True,
                                "n1PriorityInflight": 2,
                                "priorityBorrowN1Reqs1h": 19,
                            },
                            "diagnostics": {
                                "items": [
                                    {
                                        "id": "rule-batch-headroom",
                                        "severity": "opportunity",
                                        "category": "并发余量",
                                        "title": "显存与算力存在上调空间",
                                        "evidence": "KV 占用 < 45% 且零抢占",
                                        "action": "可将 `batch_cap` 上调 25%",
                                        "benefit": "提升夜间批处理吞吐",
                                        "metricPills": ["KV 12.4%", "Preempt 0"],
                                    }
                                ]
                            },
                            "sources": [
                                {
                                    "sourceId": "cpu-node-01",
                                    "displayName": "cpu-node-01",
                                    "ip": "198.51.100.11",
                                    "lane": "batch",
                                    "liveInflight": 4,
                                    "reqs1h": 128,
                                    "status2xx1h": 127,
                                    "status499_1h": 1,
                                    "activeUsers": [
                                        {"userId": "bob", "displayName": "Bob", "connections": 4, "jobs": ["eval-batch"]}
                                    ],
                                }
                            ],
                            "users": [
                                {
                                    "userId": "bob",
                                    "displayName": "Bob",
                                    "account": "bob",
                                    "roleTag": "Member",
                                    "isExternal": False,
                                    "channel": "internal",
                                    "isLive": True,
                                    "liveConnections": 4,
                                    "internalNodes": ["cpu-node-01"],
                                    "internalJobs": ["eval-batch"],
                                    "internalReqs1hEst": 128,
                                    "internalActiveMins1h": 45,
                                    "internalActiveMins24h": 180,
                                    "attributionMode": "socket_live",
                                },
                                {
                                    "userId": "alice",
                                    "displayName": "Alice",
                                    "account": "alice",
                                    "roleTag": "Admin",
                                    "isExternal": False,
                                    "channel": "both",
                                    "isLive": True,
                                    "liveConnections": 1,
                                    "gatewayReqs5m": 5,
                                    "gatewayReqs1h": 18,
                                    "gatewayReqs24h": 60,
                                    "gatewayLocalReqs1h": 15,
                                    "gatewayLocalReqs24h": 50,
                                    "gatewayTokens1h": 24000,
                                    "gatewayTokens24h": 95000,
                                    "gatewayCostUsd24h": 1.25,
                                    "streamSpeedWindow": "1h",
                                    "streamSamples": 12,
                                    "effectiveTpsP50": 65.4,
                                    "effectiveTpsP10": 42.1,
                                    "localDecodeTpsP50": 89.8,
                                    "ttftP50Ms": 950,
                                    "models": ["deepseek-v4.1"],
                                    "attributionMode": "hybrid",
                                },
                                {
                                    "userId": "ext-guest",
                                    "displayName": "guest",
                                    "account": "guest",
                                    "roleTag": "External",
                                    "isExternal": True,
                                    "channel": "gateway",
                                    "isLive": False,
                                    "gatewayReqs1h": 2,
                                    "gatewayReqs24h": 10,
                                    "gatewayTokens24h": 12000,
                                    "gatewayCostUsd24h": 9.5,
                                    "models": ["gpt-5"],
                                    "attributionMode": "exact",
                                },
                            ],
                            "gateway": {
                                "up": True,
                                "wstunnelUp": True,
                                "deepseekLocalHitPct1h": 99.2,
                                "openaiProActive": 2,
                                "errorAccounts": 0,
                                "streamSpeed": {
                                    "localDeepseek": {
                                        "window": "24h",
                                        "samples": 900,
                                        "decodeTpsP50": 89.8,
                                        "decodeTpsP10": 43.1,
                                        "effectiveTpsP50": 63.1,
                                        "ttftP50Ms": 1041,
                                    },
                                    "cloudModels": {
                                        "window": "1h",
                                        "samples": 120,
                                        "effectiveTpsP50": 26.1,
                                        "effectiveTpsP10": 14.3,
                                        "ttftP50Ms": 4282,
                                    },
                                },
                            },
                        }
                    ),
                    encoding="utf-8",
                )

                prom_base = f"{scheme}://127.0.0.1:{mock_port}"
                srv, collector = create_portal_server(
                    host="127.0.0.1",
                    port=0,
                    portal_config={
                        "adminUsers": ["alice"],
                        "providers": {
                            "prometheus": {"enabled": True, "baseUrl": prom_base},
                            "llmStatus": {"enabled": True, "filePath": str(snap_path), "staleThresholdSec": 600},
                        },
                        "upstreams": {"prometheus": {"label": "Prometheus", "port": mock_port, "required": True}},
                        "llmStatus": {"title": "LLM Service", "modelId": "deepseek-v4.1"},
                        "views": [
                            {"id": "overview", "navLabel": "Overview", "kind": "native"},
                            {
                                "id": "llm",
                                "navLabel": "推理服务",
                                "kind": "llm-status",
                                "defaultRange": "1h",
                                "dashboard": {
                                    "title": "LLM Metrics",
                                    "panels": [
                                        {"id": 1, "type": "row", "title": "核心吞吐", "gridPos": {"x": 0, "y": 0, "w": 24, "h": 1}},
                                        {
                                            "id": 2,
                                            "type": "stat",
                                            "title": "实时吞吐",
                                            "gridPos": {"x": 0, "y": 1, "w": 12, "h": 4},
                                            "fieldConfig": {"defaults": {"unit": "tokps"}},
                                            "targets": [{"expr": "pub_tok_q"}],
                                        },
                                        {
                                            "id": 3,
                                            "type": "stat",
                                            "title": "内部节点明细",
                                            "adminOnly": True,
                                            "gridPos": {"x": 12, "y": 1, "w": 12, "h": 4},
                                            "targets": [{"expr": "adm_gw_q"}],
                                        },
                                        {
                                            "id": 4,
                                            "type": "row",
                                            "title": "跨洋网关健康",
                                            "adminOnly": True,
                                            "gridPos": {"x": 0, "y": 5, "w": 24, "h": 1},
                                        },
                                        {
                                            "id": 5,
                                            "type": "stat",
                                            "title": "网关在线",
                                            "gridPos": {"x": 0, "y": 6, "w": 12, "h": 4},
                                            "targets": [{"expr": "adm_gw_q"}],
                                        },
                                    ],
                                },
                            },
                        ],
                    },
                    capabilities={"llmStatusCacheTtlSec": 0, "metricsDashboardCacheTtlSec": 0},
                )
                port = srv.server_address[1]
                t = threading.Thread(target=srv.serve_forever, daemon=True)
                t.start()
                base = f"{scheme}://127.0.0.1:{port}"
                try:
                    req_adm = urllib.request.Request(f"{base}/api/llm-status", headers={"X-Forwarded-User": "alice"})
                    with urllib.request.urlopen(req_adm, timeout=3) as r:
                        self.assertEqual(r.status, 200)
                        adm_etag = r.headers.get("ETag") or ""
                        adm_body = json.loads(r.read().decode("utf-8"))
                    self.assertTrue(adm_body["available"])
                    self.assertFalse(adm_body["snapshot"]["adminRedacted"])
                    self.assertEqual(adm_body["collector_host"], "ops-ctrl-01")
                    self.assertEqual(adm_body["snapshot"]["service"]["internalEndpoint"], ep_val)
                    self.assertEqual(adm_body["snapshot"]["latency"]["streamingTtftTailRatio"], 1.82)
                    self.assertEqual(adm_body["snapshot"]["cacheAndMemory"]["prefixRequestHitPct"], 99.2)
                    self.assertEqual(adm_body["snapshot"]["throughput"]["perStreamDecodeTokPerSec"], 94.8)
                    self.assertEqual(adm_body["snapshot"]["throughput"]["tpotAvgMs"], 10.5)
                    self.assertEqual(adm_body["snapshot"]["replicas"][0]["perStreamDecodeTokPerSec"], 95.1)
                    self.assertEqual(adm_body["snapshot"]["gateway"]["streamSpeed"]["localDeepseek"]["decodeTpsP50"], 89.8)
                    self.assertEqual(adm_body["snapshot"]["gateway"]["streamSpeed"]["cloudModels"]["effectiveTpsP50"], 26.1)
                    self.assertEqual(adm_body["snapshot"]["users"][1]["effectiveTpsP50"], 65.4)
                    self.assertEqual(adm_body["snapshot"]["users"][1]["localDecodeTpsP50"], 89.8)
                    self.assertEqual(len(adm_body["snapshot"]["sources"]), 1)
                    self.assertEqual(adm_body["snapshot"]["sources"][0]["activeUsers"][0]["userId"], "bob")
                    self.assertEqual(len(adm_body["snapshot"]["users"]), 3)
                    self.assertEqual(
                        [u["userId"] for u in adm_body["snapshot"]["users"]],
                        ["bob", "alice", "ext-guest"],
                    )
                    self.assertEqual(adm_body["snapshot"]["users"][1]["gatewayCostUsd24h"], 1.25)
                    self.assertTrue(adm_body["snapshot"]["qos"]["asymmetricMode"])
                    self.assertEqual(adm_body["snapshot"]["qos"]["borrowState"], "active")
                    self.assertEqual(adm_body["snapshot"]["qos"]["n0BatchCap"], 0)
                    self.assertEqual(adm_body["snapshot"]["qos"]["n1BatchCap"], 64)
                    self.assertEqual(adm_body["snapshot"]["qos"]["n1BatchInflight"], 12)
                    self.assertTrue(adm_body["snapshot"]["qos"]["priorityBorrowN1Ready"])
                    self.assertEqual(adm_body["snapshot"]["qos"]["n1PriorityInflight"], 2)
                    self.assertEqual(adm_body["snapshot"]["qos"]["priorityBorrowN1Reqs1h"], 19)
                    self.assertTrue(adm_body["snapshot"]["users"][2]["isExternal"])
                    self.assertIsNotNone(adm_body["snapshot"]["diagnostics"])
                    self.assertIsNotNone(adm_body["snapshot"]["gateway"])

                    req_adm_304 = urllib.request.Request(
                        f"{base}/api/llm-status",
                        headers={"X-Forwarded-User": "alice", "If-None-Match": adm_etag},
                    )
                    try:
                        urllib.request.urlopen(req_adm_304, timeout=3)
                        self.fail("Expected 304 Not Modified for admin")
                    except urllib.error.HTTPError as err:
                        self.assertEqual(err.code, 304)

                    req_mem = urllib.request.Request(
                        f"{base}/api/llm-status",
                        headers={"X-Forwarded-User": "bob", "If-None-Match": adm_etag},
                    )
                    with urllib.request.urlopen(req_mem, timeout=3) as r:
                        self.assertEqual(r.status, 200)
                        mem_etag = r.headers.get("ETag") or ""
                        mem_body = json.loads(r.read().decode("utf-8"))
                    self.assertNotEqual(adm_etag, mem_etag)
                    self.assertTrue(mem_body["snapshot"]["adminRedacted"])
                    self.assertEqual(mem_body["collector_host"], "")
                    self.assertIsNone(mem_body["snapshot"]["diagnostics"])
                    self.assertEqual(mem_body["snapshot"]["sources"], [])
                    self.assertEqual(mem_body["snapshot"]["gateway"], None)
                    self.assertEqual(mem_body["snapshot"]["cacheAndMemory"]["prefixRequestHitPct"], 99.2)
                    self.assertEqual(len(mem_body["snapshot"]["users"]), 2)
                    self.assertTrue(all(not u["isExternal"] for u in mem_body["snapshot"]["users"]))
                    self.assertTrue(all(u["gatewayCostUsd24h"] is None for u in mem_body["snapshot"]["users"]))
                    self.assertNotIn("198.51.100.42", json.dumps(mem_body))
                    self.assertNotIn("198.51.100.11", json.dumps(mem_body))

                    req_idx = urllib.request.Request(f"{base}/", headers={"X-Forwarded-User": "bob"})
                    with urllib.request.urlopen(req_idx, timeout=3) as r:
                        idx_html = r.read().decode("utf-8")
                    self.assertIn('id="view-llm"', idx_html)
                    self.assertIn("__OPL_LLM_INITIAL__", idx_html)
                    self.assertNotIn("198.51.100.11", idx_html)

                    req_md_adm = urllib.request.Request(
                        f"{base}/api/metrics-dashboard?id=llm&range=1h",
                        headers={"X-Forwarded-User": "alice"},
                    )
                    with urllib.request.urlopen(req_md_adm, timeout=3) as r:
                        md_adm = json.loads(r.read().decode("utf-8"))
                        md_adm_etag = r.headers.get("ETag") or ""
                    self.assertEqual(md_adm["panelCount"], 3)
                    self.assertEqual(len(md_adm["sections"]), 2)

                    req_md_mem = urllib.request.Request(
                        f"{base}/api/metrics-dashboard?id=llm&range=1h",
                        headers={"X-Forwarded-User": "bob", "If-None-Match": md_adm_etag},
                    )
                    with urllib.request.urlopen(req_md_mem, timeout=3) as r:
                        md_mem = json.loads(r.read().decode("utf-8"))
                        md_mem_etag = r.headers.get("ETag") or ""
                    self.assertNotEqual(md_adm_etag, md_mem_etag)
                    self.assertEqual(md_mem["panelCount"], 1)
                    self.assertEqual(len(md_mem["sections"]), 1)
                    self.assertEqual(md_mem["sections"][0]["panels"][0]["title"], "实时吞吐")
                finally:
                    srv.shutdown()
                    srv.server_close()
                    collector.close()
        finally:
            mock_srv.shutdown()
            mock_srv.server_close()

    def test_observability_css_subgrid_always_declares_minmax_column(self) -> None:
        import re

        css_path = PACKAGE_ROOT / "web" / "styles" / "observability.css"
        css_text = re.sub(r"/\*[\s\S]*?\*/", "", css_path.read_text(encoding="utf-8"))
        for match in re.finditer(r"([^{}]+)\{([^{}]*)\}", css_text):
            selector = match.group(1).strip()
            body = match.group(2)
            if "subgrid" in body:
                self.assertIn(
                    "grid-template-columns: minmax(0, 1fr)",
                    body,
                    f"CSS subgrid block '{selector}' must pair with grid-template-columns: minmax(0, 1fr)",
                )


if __name__ == "__main__":
    unittest.main()
