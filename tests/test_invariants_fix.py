from __future__ import annotations

import datetime
import gc
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from opl_ops_portal.cache import SnapshotCache
from opl_ops_portal.collector import PortalCollector
from opl_ops_portal.compute_projection import normalize_compute_snapshot_v2
from opl_ops_portal.config import ConfigValidationError, validate_portal_config
from opl_ops_portal.server import make_handler_class


def _minimal_portal_config(**extra: object) -> dict:
    cfg = {
        "site": {"title": "Test Portal"},
        "server": {"host": "127.0.0.1", "port": 18080},
        "views": [{"id": "overview", "type": "overview", "title": "Overview"}],
    }
    cfg.update(extra)
    return validate_portal_config(cfg)


class PortalInvariantRegressionTests(unittest.TestCase):
    def test_snapshot_cache_refcount_prevents_prune_race(self) -> None:
        """INV-S04-05: pruning during pre-acquire window must preserve single-flight mutex."""
        cache = SnapshotCache(ttl_sec=60.0, max_entries=4)
        for i in range(8):
            cache.get_or_compute(f"fill-{i}", lambda i=i: {"i": i})

        active = 0
        max_active = 0
        lock = threading.Lock()
        entered_first = threading.Event()
        release_first = threading.Event()

        orig_prune = cache._prune_locked

        def _force_prune(now: float) -> None:
            orig_prune(now)

        cache._prune_locked = _force_prune  # type: ignore[method-assign]

        def worker(delay: float) -> int:
            nonlocal active, max_active
            if delay > 0:
                entered_first.wait(timeout=2.0)
                time.sleep(delay)

            def compute() -> dict:
                nonlocal active, max_active
                with lock:
                    active += 1
                    max_active = max(max_active, active)
                entered_first.set()
                release_first.wait(timeout=1.0)
                with lock:
                    active -= 1
                return {"ok": True}

            gen, _ = cache.get_or_compute_with_gen("hot-key", compute)
            return gen

        t1 = threading.Thread(target=worker, args=(0.0,))
        t2 = threading.Thread(target=worker, args=(0.02,))
        t1.start()
        t2.start()
        entered_first.wait(timeout=2.0)
        # Prune while hot-key is actively computing and not yet in _entries.
        with cache._guard:
            cache._prune_locked(time.monotonic() + 120.0)
        self.assertIn("hot-key", cache._key_locks)
        self.assertGreaterEqual(cache._key_lock_refs.get("hot-key", 0), 1)
        release_first.set()
        t1.join(timeout=2.0)
        t2.join(timeout=2.0)
        self.assertEqual(max_active, 1)
        self.assertNotIn("hot-key", cache._key_lock_refs)

    def test_bundle_cache_uses_monotonic_generation_not_object_id(self) -> None:
        """INV-S04-06: projected/redacted bundles must refresh even if dict id() is reused."""
        cfg = _minimal_portal_config()
        collector = PortalCollector(cfg, {})
        collector._compute_cache = SnapshotCache(ttl_sec=0.01, max_entries=8)
        calls = {"n": 0}

        def fake_collect() -> dict:
            calls["n"] += 1
            return {
                "ok": True,
                "schemaVersion": 2,
                "available": True,
                "source": "mock",
                "updated_at": "2027-01-01T00:00:00+00:00",
                "collected_at": "2027-01-01T00:00:00+00:00",
                "collector_host": "host-a",
                "age_sec": 0.0,
                "stale_threshold_sec": 600.0,
                "is_stale": False,
                "error": "",
                "snapshot": {
                    "schemaVersion": 2,
                    "collectedAt": "2027-01-01T00:00:00+00:00",
                    "clusterName": f"cluster-{calls['n']}",
                    "nodes": [],
                    "userResources": [],
                },
            }

        collector._collect_compute_status = fake_collect  # type: ignore[method-assign]
        b1 = collector.get_compute_live_bundle(is_admin=True)
        self.assertEqual(b1["payload"]["snapshot"]["clusterName"], "cluster-1")
        # Force cache expiry and reuse identical timestamp/available/is_stale fields.
        collector._compute_cache.clear()
        gc.collect()
        b2 = collector.get_compute_live_bundle(is_admin=True)
        self.assertEqual(b2["payload"]["snapshot"]["clusterName"], "cluster-2")
        self.assertNotEqual(b1["etag"], b2["etag"])

    def test_admin_users_empty_or_omitted_fails_closed(self) -> None:
        """INV-S04-07: missing or empty adminUsers defaults to isAdmin=False unless opted in."""
        for extra in ({}, {"adminUsers": []}):
            cfg = _minimal_portal_config(**extra)
            collector = PortalCollector(cfg, {})
            handler_cls = make_handler_class(collector)
            dummy = object.__new__(handler_cls)
            dummy.headers = {}
            viewer = dummy._resolve_viewer()
            self.assertFalse(viewer["isAdmin"])
            dummy.headers = {"X-Forwarded-User": "anyone"}
            self.assertFalse(dummy._resolve_viewer()["isAdmin"])

        opt_in_cfg = _minimal_portal_config(allowAnonymousAdmin=True)
        collector = PortalCollector(opt_in_cfg, {})
        handler_cls = make_handler_class(collector)
        dummy = object.__new__(handler_cls)
        dummy.headers = {}
        self.assertTrue(dummy._resolve_viewer()["isAdmin"])

        with self.assertRaises(ConfigValidationError):
            _minimal_portal_config(allowAnonymousAdmin="yes")

    def test_compute_snapshot_future_clock_skew_and_orthogonal_domain_health(self) -> None:
        """INV-S10-14: future clock skew > 300s flagged stale; stale never masks degraded/unavailable."""
        now_utc = datetime.datetime(2027, 1, 1, 12, 0, 0, tzinfo=datetime.timezone.utc)
        future_payload = {"collectedAt": "2027-01-01T13:00:00Z"}  # +3600s in future
        age_sec, signed_age, skew_sec, skew_alert, is_stale = (
            PortalCollector._compute_snapshot_clock_fields(future_payload, now_utc, 600.0)
        )
        self.assertEqual(age_sec, 0.0)
        self.assertEqual(signed_age, -3600.0)
        self.assertEqual(skew_sec, 3600.0)
        self.assertTrue(skew_alert)
        self.assertTrue(is_stale)

        norm = normalize_compute_snapshot_v2(
            {
                "collectedAt": "2027-01-01T13:00:00Z",
                "domains": {
                    "compute": {"status": "degraded", "error": "node down"},
                    "scheduler": {"status": "ok"},
                    "storage": {"status": "unavailable", "error": "pool offline"},
                },
            },
            age_sec=age_sec,
            is_stale=is_stale,
            signed_age_sec=signed_age,
            clock_skew_sec=skew_sec,
            clock_skew_alert=skew_alert,
        )
        self.assertEqual(norm["signedAgeSec"], -3600.0)
        self.assertEqual(norm["clockSkewSec"], 3600.0)
        self.assertTrue(norm["clockSkewAlert"])
        self.assertEqual(norm["domains"]["compute"]["status"], "degraded")
        self.assertEqual(norm["domains"]["compute"]["healthSeverity"], "degraded")
        self.assertEqual(norm["domains"]["compute"]["freshness"], "clock_skew")
        self.assertEqual(norm["domains"]["scheduler"]["status"], "stale")
        self.assertEqual(norm["domains"]["scheduler"]["healthSeverity"], "ok")
        self.assertEqual(norm["domains"]["scheduler"]["freshness"], "clock_skew")
        self.assertEqual(norm["domains"]["storage"]["status"], "unavailable")
        self.assertEqual(norm["domains"]["storage"]["healthSeverity"], "unavailable")

    def test_prometheus_batch_fast_fail_and_upstream_isolation(self) -> None:
        """Stalled Prometheus aborts queued batch queries in one wave while Alertmanager stays healthy."""
        import json
        import urllib.parse
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:
                return

            def do_GET(self) -> None:
                parsed = urllib.parse.urlsplit(self.path)
                if parsed.path.endswith("/v1/query") or parsed.path.endswith("/v1/alerts"):
                    time.sleep(0.6)
                    body = b'{"status":"success","data":{"result":[]}}'
                elif parsed.path.endswith("/v2/alerts"):
                    body = json.dumps(
                        [
                            {
                                "labels": {"alertname": "AmStillHealthy", "severity": "warning"},
                                "annotations": {"summary": "AM reachable"},
                                "status": {"state": "active", "silencedBy": [], "inhibitedBy": []},
                            }
                        ]
                    ).encode("utf-8")
                else:
                    self.send_response(404)
                    self.end_headers()
                    return
                try:
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                except OSError:
                    return

        srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        srv.daemon_threads = True
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        port = srv.server_address[1]
        try:
            cfg = _minimal_portal_config(
                providers={
                    "prometheus": {"enabled": True, "baseUrl": f"http://127.0.0.1:{port}", "timeoutSec": 0.25},
                    "alertmanager": {"enabled": True, "baseUrl": f"http://127.0.0.1:{port}", "timeoutSec": 0.5},
                },
                upstreams={
                    "prometheus": {"label": "Prometheus", "port": port, "required": True},
                    "alertmanager": {"label": "Alertmanager", "port": port, "required": True},
                },
                publicOverview={
                    "cluster": {
                        "nodesOnlineQuery": "q0",
                        "nodesTotalQuery": "q1",
                        "cpuCoresTotalQuery": "q2",
                        "cpuUtilPctQuery": "q3",
                        "memTotalBytesQuery": "q4",
                        "memAvailBytesQuery": "q5",
                        "jobsRunningQuery": "q6",
                        "jobsPendingQuery": "q7",
                    },
                    "gpus": [
                        {"id": "g1", "label": "G1", "totalQuery": "q8", "freeQuery": "q9", "utilPctQuery": "q10", "vramUsedPctQuery": "q11"},
                        {"id": "g2", "label": "G2", "totalQuery": "q12", "freeQuery": "q13", "utilPctQuery": "q14", "vramUsedPctQuery": "q15"},
                        {"id": "g3", "label": "G3", "totalQuery": "q16", "freeQuery": "q17", "utilPctQuery": "q18"},
                    ],
                },
                kpiSection={
                    "cards": [
                        {
                            "id": f"c{i}",
                            "title": f"C{i}",
                            "headline": {"query": f"k{i}_h"},
                            "capacity": {"query": f"k{i}_c"},
                            "rwSplit": {"readQuery": f"k{i}_r", "writeQuery": f"k{i}_w"},
                        }
                        for i in range(4)
                    ]
                },
            )
            collector = PortalCollector(cfg, {"snapshotCacheTtlSec": 0, "publicOverview": True, "publicOverviewCacheTtlSec": 0})
            try:
                t0 = time.monotonic()
                pub = collector.get_public_overview()
                pub_elapsed = time.monotonic() - t0
                self.assertEqual(pub["status"], "unavailable")
                # 19 queries with timeout=0.25s must finish in ~1 wave (not 5 sequential waves).
                self.assertLess(pub_elapsed, 0.75)

                t1 = time.monotonic()
                alerts = collector.get_alerts()
                snap_elapsed = time.monotonic() - t1
                self.assertLess(snap_elapsed, 0.75)
                self.assertEqual(alerts["counts"]["total"], 1)
                self.assertEqual(alerts["alerts"][0]["alertname"], "AmStillHealthy")
            finally:
                collector.close()
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
