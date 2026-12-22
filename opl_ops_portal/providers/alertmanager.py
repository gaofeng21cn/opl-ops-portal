from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

from ..http_pool import BoundedHttpJsonPool

SEV_RANK = {"critical": 0, "warning": 1, "info": 2}


class AlertmanagerProvider:
    """Read/manage Alertmanager v2 alerts and silences."""

    _SILENCE_ID_RE = re.compile(r"^[A-Za-z0-9._-]{4,128}$")

    def __init__(self, pool: BoundedHttpJsonPool) -> None:
        self._pool = pool

    def fetch_alerts(
        self, base_url: str, timeout: float = 2.5
    ) -> List[Dict[str, Any]]:
        root = base_url.rstrip("/")
        url = "/".join([root, "api", "v2", "alerts"])
        data = self._pool.get_json(url, timeout=timeout)
        if not isinstance(data, list):
            return []
        return [a for a in data if isinstance(a, dict)]

    def fetch_silences(
        self, base_url: str, timeout: float = 3.0
    ) -> List[Dict[str, Any]]:
        root = base_url.rstrip("/")
        url = "/".join([root, "api", "v2", "silences"])
        data = self._pool.get_json(url, timeout=timeout)
        if not isinstance(data, list):
            return []
        return [s for s in data if isinstance(s, dict)]

    def create_silence(
        self, base_url: str, payload: Dict[str, Any], timeout: float = 4.0
    ) -> Dict[str, Any]:
        root = base_url.rstrip("/")
        url = "/".join([root, "api", "v2", "silences"])
        resp = self._pool.request_json("POST", url, body=payload, timeout=timeout)
        if isinstance(resp, dict):
            return resp
        return {"silenceID": ""}

    def delete_silence(
        self, base_url: str, silence_id: str, timeout: float = 4.0
    ) -> Dict[str, Any]:
        sid = str(silence_id or "").strip()
        if not self._SILENCE_ID_RE.fullmatch(sid):
            raise ValueError("Invalid silence ID format")
        root = base_url.rstrip("/")
        url = "/".join([root, "api", "v2", "silence", sid])
        resp = self._pool.request_json("DELETE", url, timeout=timeout)
        return resp if isinstance(resp, dict) else {"ok": True}


def _label_fingerprint(labels: Dict[str, Any]) -> Tuple[Tuple[str, str], ...]:
    return tuple(sorted((str(k), str(v)) for k, v in labels.items()))


def _extract_target(labels: Dict[str, Any]) -> str:
    if labels.get("pool"):
        return f"pool:{labels['pool']}"
    if labels.get("mountpoint"):
        return str(labels["mountpoint"])
    if labels.get("device"):
        return str(labels["device"])
    if labels.get("oob_ip"):
        return str(labels["oob_ip"])
    if labels.get("gpu") is not None:
        return f"gpu:{labels['gpu']}"
    return str(labels.get("instance", ""))


def _norm_key_val(val: Any) -> str:
    return str(val or "").strip().lstrip("/")


def _matches_known_issue(labels: Dict[str, Any], match_spec: Dict[str, Any]) -> bool:
    if not match_spec:
        return False
    for k, expected in match_spec.items():
        actual = str(labels.get(k, ""))
        exp_str = str(expected)
        if exp_str.startswith("re:"):
            if not re.search(exp_str[3:], actual):
                return False
        elif actual != exp_str:
            return False
    return True


def correlate_alerts(
    prom_alerts: Optional[List[Dict[str, Any]]],
    am_alerts: Optional[List[Dict[str, Any]]],
    alerts_cfg: Dict[str, Any],
    capabilities: Dict[str, Any],
) -> Dict[str, Any]:
    prom_list = prom_alerts or []
    am_list = am_alerts or []

    prom_by_fp: Dict[Tuple[Tuple[str, str], ...], Dict[str, Any]] = {}
    for pa in prom_list:
        labels = pa.get("labels") if isinstance(pa.get("labels"), dict) else {}
        prom_by_fp[_label_fingerprint(labels)] = pa

    unified: List[Dict[str, Any]] = []
    seen_fps = set()

    for aa in am_list:
        labels = aa.get("labels") if isinstance(aa.get("labels"), dict) else {}
        fp = _label_fingerprint(labels)
        seen_fps.add(fp)
        pa = prom_by_fp.get(fp, {})
        ann = {}
        if isinstance(pa.get("annotations"), dict):
            ann.update(pa["annotations"])
        if isinstance(aa.get("annotations"), dict):
            ann.update(aa["annotations"])

        status = aa.get("status") if isinstance(aa.get("status"), dict) else {}
        silenced_by = status.get("silencedBy") or []
        inhibited_by = status.get("inhibitedBy") or []
        state = str(status.get("state") or "active")

        unified.append(
            {
                "alertname": str(labels.get("alertname", "Alert")),
                "severity": str(labels.get("severity", "warning")).lower(),
                "node": str(labels.get("node", "")),
                "target": _extract_target(labels),
                "labels": {str(k): str(v) for k, v in labels.items()},
                "summary": str(ann.get("summary", "")),
                "description": str(ann.get("description", "")),
                "activeAt": str(pa.get("activeAt") or aa.get("startsAt") or ""),
                "value": str(pa.get("value", "")),
                "silenced": bool(silenced_by) or state == "suppressed" and bool(silenced_by),
                "inhibited": bool(inhibited_by),
                "silencedBy": [str(x) for x in silenced_by],
                "inhibitedBy": [str(x) for x in inhibited_by],
                "mergedAlerts": [],
                "knownIssue": None,
                "acknowledged": False,
            }
        )

    for fp, pa in prom_by_fp.items():
        if fp in seen_fps:
            continue
        labels = pa.get("labels") if isinstance(pa.get("labels"), dict) else {}
        ann = pa.get("annotations") if isinstance(pa.get("annotations"), dict) else {}
        unified.append(
            {
                "alertname": str(labels.get("alertname", "Alert")),
                "severity": str(labels.get("severity", "warning")).lower(),
                "node": str(labels.get("node", "")),
                "target": _extract_target(labels),
                "labels": {str(k): str(v) for k, v in labels.items()},
                "summary": str(ann.get("summary", "")),
                "description": str(ann.get("description", "")),
                "activeAt": str(pa.get("activeAt") or ""),
                "value": str(pa.get("value", "")),
                "silenced": False,
                "inhibited": False,
                "silencedBy": [],
                "inhibitedBy": [],
                "mergedAlerts": [],
                "knownIssue": None,
                "acknowledged": False,
            }
        )

    ignore_sevs_raw = (
        alerts_cfg.get("ignoreSeverities", ["none"])
        if isinstance(alerts_cfg, dict)
        else ["none"]
    )
    ignore_sevs = {str(s).strip().lower() for s in (ignore_sevs_raw or [])}
    ignore_names_raw = (
        alerts_cfg.get("ignoreAlerts", []) if isinstance(alerts_cfg, dict) else []
    )
    ignore_names = {str(n).strip() for n in (ignore_names_raw or [])}
    if ignore_sevs or ignore_names:
        unified = [
            item
            for item in unified
            if item["severity"] not in ignore_sevs
            and item["alertname"] not in ignore_names
        ]

    raw_total = len(unified)
    deduped_count = 0

    if capabilities.get("alertDeduplication", True):
        rules = alerts_cfg.get("dedupeRules") if isinstance(alerts_cfg, dict) else []
        if isinstance(rules, list) and rules:
            dropped_indices = set()
            for rule in rules:
                if not isinstance(rule, dict):
                    continue
                p_name = rule.get("primaryAlert")
                d_name = rule.get("duplicateAlert")
                match_labels = rule.get("matchLabels") or ["node"]
                p_key = rule.get("primaryKeyLabel")
                d_key = rule.get("duplicateKeyLabel")
                if not p_name or not d_name:
                    continue

                primaries = [
                    (idx, item)
                    for idx, item in enumerate(unified)
                    if idx not in dropped_indices and item["alertname"] == p_name
                ]
                for idx, item in enumerate(unified):
                    if idx in dropped_indices or item["alertname"] != d_name:
                        continue
                    for p_idx, p_item in primaries:
                        if p_idx == idx:
                            continue
                        if not all(
                            p_item["labels"].get(lbl) == item["labels"].get(lbl)
                            for lbl in match_labels
                        ):
                            continue
                        if p_key and d_key:
                            pv = _norm_key_val(p_item["labels"].get(p_key))
                            dv = _norm_key_val(item["labels"].get(d_key))
                            dm = _norm_key_val(item["labels"].get("mountpoint"))
                            if not pv or (pv != dv and pv != dm):
                                continue
                        p_item["mergedAlerts"].append(
                            f"{item['alertname']}: {item['summary'] or item['target']}"
                        )
                        dropped_indices.add(idx)
                        deduped_count += 1
                        break

            if dropped_indices:
                unified = [
                    item for idx, item in enumerate(unified) if idx not in dropped_indices
                ]

    known_issues = (
        alerts_cfg.get("knownIssues")
        if capabilities.get("knownIssueAnnotations", True) and isinstance(alerts_cfg, dict)
        else []
    )
    if not isinstance(known_issues, list):
        known_issues = []

    for item in unified:
        for ki in known_issues:
            if not isinstance(ki, dict):
                continue
            match_spec = ki.get("match")
            if isinstance(match_spec, dict) and _matches_known_issue(item["labels"], match_spec):
                item["knownIssue"] = {
                    "id": str(ki.get("id", "")),
                    "category": str(ki.get("category", "known")),
                    "badge": str(ki.get("badge", "Known")),
                    "note": str(ki.get("note", "")),
                    "docPath": str(ki.get("docPath", "")),
                    "ack": bool(ki.get("ack", False)),
                }
                break
        item["acknowledged"] = bool(
            item["silenced"]
            or item["inhibited"]
            or (item["knownIssue"] and item["knownIssue"].get("ack"))
        )

    unified.sort(
        key=lambda x: (
            1 if x["acknowledged"] else 0,
            SEV_RANK.get(x["severity"], 2),
            x["node"],
            x["alertname"],
        )
    )

    critical_total = sum(1 for x in unified if x["severity"] == "critical")
    warning_total = sum(1 for x in unified if x["severity"] == "warning")
    acked_total = sum(1 for x in unified if x["acknowledged"])
    silenced_total = sum(1 for x in unified if x["silenced"])
    actionable = [x for x in unified if not x["acknowledged"]]
    actionable_crit = sum(1 for x in actionable if x["severity"] == "critical")
    actionable_warn = sum(1 for x in actionable if x["severity"] == "warning")

    sources = []
    if am_alerts is not None:
        sources.append("Alertmanager")
    if prom_alerts is not None:
        sources.append("Prometheus")

    return {
        "ok": True,
        "source": " + ".join(sources) if sources else "offline",
        "counts": {
            "total": len(unified),
            "rawTotal": raw_total,
            "deduped": deduped_count,
            "actionable": len(actionable),
            "actionableCritical": actionable_crit,
            "actionableWarning": actionable_warn,
            "critical": critical_total,
            "warning": warning_total,
            "acknowledged": acked_total,
            "silenced": silenced_total,
        },
        "alerts": unified,
    }
