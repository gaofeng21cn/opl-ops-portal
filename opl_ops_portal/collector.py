from __future__ import annotations

import concurrent.futures
import datetime
from typing import Any, Dict, List, Optional

from .cache import SnapshotCache
from .http_pool import BoundedHttpJsonPool
from .providers.alertmanager import AlertmanagerProvider, correlate_alerts
from .providers.prometheus import PrometheusProvider
from .providers.tcp_probe import probe_upstreams


class PortalCollector:
    """Three-axis decoupled telemetry & alert state-machine aggregator (SM-R1)."""

    def __init__(
        self,
        portal_config: Dict[str, Any],
        capabilities: Dict[str, Any],
        http_pool: Optional[BoundedHttpJsonPool] = None,
    ) -> None:
        self._config = portal_config
        self._capabilities = capabilities
        self._http_pool = http_pool or BoundedHttpJsonPool()
        self._prom = PrometheusProvider(self._http_pool)
        self._am = AlertmanagerProvider(self._http_pool)
        self._cache = SnapshotCache(
            ttl_sec=float(capabilities.get("snapshotCacheTtlSec", 2.5)),
            max_entries=16,
        )

    @property
    def portal_config(self) -> Dict[str, Any]:
        return self._config

    @property
    def capabilities(self) -> Dict[str, Any]:
        return self._capabilities

    def close(self) -> None:
        self._http_pool.close_all()

    def get_summary(self) -> Dict[str, Any]:
        snap = self._cache.get_or_compute("snapshot", self._collect_snapshot)
        return snap["summary"]

    def get_alerts(self) -> Dict[str, Any]:
        snap = self._cache.get_or_compute("snapshot", self._collect_snapshot)
        return snap["alerts"]

    def _gather_promql_expressions(self) -> List[str]:
        exprs: List[str] = []
        banner = self._config.get("banner") or {}
        if banner.get("onlineNodesQuery"):
            exprs.append(str(banner["onlineNodesQuery"]))
        if banner.get("totalNodesQuery"):
            exprs.append(str(banner["totalNodesQuery"]))

        if self._capabilities.get("kpiSection", True):
            kpi_sec = self._config.get("kpiSection") or {}
            for card in kpi_sec.get("cards") or []:
                if not isinstance(card, dict):
                    continue
                hl = card.get("headline") or {}
                if hl.get("query"):
                    exprs.append(str(hl["query"]))
                cap = card.get("capacity") or {}
                if cap.get("query"):
                    exprs.append(str(cap["query"]))
                rw = card.get("rwSplit") or {}
                if rw.get("readQuery"):
                    exprs.append(str(rw["readQuery"]))
                if rw.get("writeQuery"):
                    exprs.append(str(rw["writeQuery"]))
                for pill in card.get("pills") or []:
                    if isinstance(pill, dict) and pill.get("query"):
                        exprs.append(str(pill["query"]))
        return exprs

    def _collect_snapshot(self) -> Dict[str, Any]:
        upstreams_cfg = self._config.get("upstreams") or {}
        services = probe_upstreams(upstreams_cfg)

        providers_cfg = self._config.get("providers") or {}
        prom_cfg = providers_cfg.get("prometheus") or {}
        am_cfg = providers_cfg.get("alertmanager") or {}

        prom_enabled = bool(prom_cfg.get("enabled") and prom_cfg.get("baseUrl"))
        am_enabled = bool(am_cfg.get("enabled") and am_cfg.get("baseUrl"))

        if "prometheus" in services and not services["prometheus"]["up"]:
            prom_reachable = False
        else:
            prom_reachable = prom_enabled

        if "alertmanager" in services and not services["alertmanager"]["up"]:
            am_reachable = False
        else:
            am_reachable = am_enabled

        exprs = self._gather_promql_expressions() if prom_reachable else []
        prom_values: Dict[str, Optional[float]] = {}
        prom_alerts: Optional[List[Dict[str, Any]]] = None
        am_alerts: Optional[List[Dict[str, Any]]] = None

        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            fut_metrics = (
                pool.submit(
                    self._prom.query_many,
                    str(prom_cfg["baseUrl"]),
                    exprs,
                    float(prom_cfg.get("timeoutSec", 2.5)),
                )
                if prom_reachable and exprs
                else None
            )
            fut_prom_alerts = (
                pool.submit(
                    self._prom.fetch_firing_alerts,
                    str(prom_cfg["baseUrl"]),
                    float(prom_cfg.get("timeoutSec", 2.5)),
                )
                if prom_reachable
                else None
            )
            fut_am_alerts = (
                pool.submit(
                    self._am.fetch_alerts,
                    str(am_cfg["baseUrl"]),
                    float(am_cfg.get("timeoutSec", 2.5)),
                )
                if am_reachable
                else None
            )

            if fut_metrics is not None:
                try:
                    prom_values = fut_metrics.result()
                except Exception:
                    prom_values = {}
            if fut_prom_alerts is not None:
                try:
                    prom_alerts = fut_prom_alerts.result()
                except Exception:
                    prom_alerts = None
            if fut_am_alerts is not None:
                try:
                    am_alerts = fut_am_alerts.result()
                except Exception:
                    am_alerts = None

        alerts_payload = correlate_alerts(
            prom_alerts=prom_alerts,
            am_alerts=am_alerts,
            alerts_cfg=self._config.get("alerts") or {},
            capabilities=self._capabilities,
        )
        updated_at = (
            datetime.datetime.now(datetime.timezone.utc)
            .astimezone()
            .isoformat(timespec="seconds")
        )
        alerts_payload["updated_at"] = updated_at

        kpis = self._evaluate_kpis(prom_values)
        nodes = self._evaluate_nodes(prom_values)
        portal_state, tunnel_ok, banner_title = self._evaluate_state_machine(
            services, alerts_payload["counts"], prom_alerts is not None or am_alerts is not None
        )

        counts = alerts_payload["counts"]
        firing_count = counts["total"] if (prom_alerts is not None or am_alerts is not None) else None

        summary = {
            "ok": True,
            "portal_state": portal_state,
            "tunnel_ok": tunnel_ok,
            "banner_title": banner_title,
            "services": services,
            "nodes": nodes,
            "alert_counts": counts,
            "kpis": kpis,
            "metrics": {
                "online_nodes": nodes["online"],
                "total_nodes": nodes["total"],
                "firing_alerts": firing_count,
            },
            "updated_at": updated_at,
        }
        return {"summary": summary, "alerts": alerts_payload}

    def _evaluate_nodes(
        self, prom_values: Dict[str, Optional[float]]
    ) -> Dict[str, Optional[int]]:
        banner = self._config.get("banner") or {}
        online_q = banner.get("onlineNodesQuery")
        total_q = banner.get("totalNodesQuery")
        fallback_tot = banner.get("fallbackTotalNodes")

        online_raw = prom_values.get(str(online_q)) if online_q else None
        total_raw = prom_values.get(str(total_q)) if total_q else None

        online = round(online_raw) if online_raw is not None else None
        if total_raw is not None and total_raw > 0:
            total: Optional[int] = round(total_raw)
        elif isinstance(fallback_tot, int):
            total = fallback_tot
        else:
            total = None
        return {"online": online, "total": total}

    def _evaluate_kpis(
        self, prom_values: Dict[str, Optional[float]]
    ) -> Dict[str, Dict[str, Any]]:
        out: Dict[str, Dict[str, Any]] = {}
        if not self._capabilities.get("kpiSection", True):
            return out
        kpi_sec = self._config.get("kpiSection") or {}
        for card in kpi_sec.get("cards") or []:
            if not isinstance(card, dict) or not card.get("id"):
                continue
            cid = str(card["id"])
            rw = card.get("rwSplit") or {}
            r_val = prom_values.get(str(rw["readQuery"])) if rw.get("readQuery") else None
            w_val = prom_values.get(str(rw["writeQuery"])) if rw.get("writeQuery") else None

            hl = card.get("headline") or {}
            if hl.get("query"):
                headline_val = prom_values.get(str(hl["query"]))
            elif hl.get("mode") == "sum_rw":
                if r_val is None and w_val is None:
                    headline_val = None
                else:
                    headline_val = (r_val or 0.0) + (w_val or 0.0)
            else:
                headline_val = None

            cap = card.get("capacity") or {}
            cap_val = prom_values.get(str(cap["query"])) if cap.get("query") else None

            pills_out: Dict[str, Optional[float]] = {}
            for pill in card.get("pills") or []:
                if isinstance(pill, dict) and pill.get("id") and pill.get("query"):
                    pills_out[str(pill["id"])] = prom_values.get(str(pill["query"]))

            out[cid] = {
                "headline": headline_val,
                "capacity": cap_val,
                "read": r_val,
                "write": w_val,
                "pills": pills_out,
            }
        return out

    def _evaluate_state_machine(
        self,
        services: Dict[str, Dict[str, Any]],
        counts: Dict[str, int],
        has_alert_source: bool,
    ) -> tuple[str, bool, str]:
        banner = self._config.get("banner") or {}
        all_svcs = list(services.values())
        any_up = any(s.get("up") for s in all_svcs) if all_svcs else True
        req_down = [s for s in all_svcs if s.get("required", True) and not s.get("up")]

        if all_svcs and not any_up:
            title = str(
                banner.get("outageTitle") or "上游隧道重连中（请检查 VPN 或 SSH 转发）"
            )
            return "outage", False, title

        if req_down:
            down_names = ", ".join(f"{s['label']}(:{s['port']})" for s in req_down)
            tpl = str(
                banner.get("partialTunnelTitle")
                or "部分上游转发端口未连通：{downList}"
            )
            title = tpl.replace("{downCount}", str(len(req_down))).replace(
                "{downList}", down_names
            )
            return "partial_tunnel", True, title

        if has_alert_source and counts["total"] > 0:
            total = counts["total"]
            act = counts["actionable"]
            act_crit = counts["actionableCritical"]
            acked = counts["acknowledged"]

            if act_crit > 0:
                tpl = str(
                    banner.get("criticalAlertTitle")
                    or "检测到 {total} 项活跃告警（含 {actionableCritical} 项待处置严重故障）"
                )
                return "critical", True, self._fmt_alert_title(tpl, counts)

            if act > 0 and acked > 0:
                tpl = str(
                    banner.get("mixedAlertTitle")
                    or "检测到 {total} 项活跃告警（{actionable} 项待处置 · {acknowledged} 项已知维保/维护）"
                )
            elif act == 0:
                tpl = str(
                    banner.get("allAckedAlertTitle")
                    or "当前 {total} 项活跃告警均已纳入已知维保/维护跟踪"
                )
            else:
                tpl = str(
                    banner.get("warningAlertTitle")
                    or "检测到 {total} 项活跃集群告警"
                )
            return "degraded", True, self._fmt_alert_title(tpl, counts)

        ok_title = str(banner.get("operationalTitle") or "集群与存储通道运行正常")
        return "operational", True, ok_title

    @staticmethod
    def _fmt_alert_title(tpl: str, counts: Dict[str, int]) -> str:
        out = tpl
        for k, v in counts.items():
            out = out.replace("{" + k + "}", str(v))
        return out
