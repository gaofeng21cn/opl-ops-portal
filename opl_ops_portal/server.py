from __future__ import annotations

import argparse
import concurrent.futures
import gzip
import hashlib
import html as html_mod
import json
import mimetypes
import re as re_mod
import sys
import threading
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional, Tuple, Type

from .collector import PortalCollector
from .config import PACKAGE_ROOT, load_runtime_configs, validate_capabilities, validate_portal_config

WEB_ROOT = (PACKAGE_ROOT / "web").resolve()

MIME_OVERRIDES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".glb": "model/gltf-binary",
}

_COMPRESSIBLE_STATIC_EXTS = {".html", ".css", ".js", ".mjs", ".json", ".svg"}
_IMMUTABLE_STATIC_CACHE_CONTROL = "public, max-age=31536000, immutable"


def _has_version_fingerprint(query_str: str) -> bool:
    if not query_str:
        return False
    qs = urllib.parse.parse_qs(query_str)
    vals = qs.get("v")
    return bool(vals and any(str(v).strip() for v in vals))


def _accepts_gzip(raw_header: Optional[str]) -> bool:
    if not raw_header:
        return False
    for part in raw_header.split(","):
        tokens = [t.strip() for t in part.split(";") if t.strip()]
        if not tokens:
            continue
        enc = tokens[0].lower()
        if enc not in ("gzip", "x-gzip"):
            continue
        for param in tokens[1:]:
            if param.lower().startswith("q="):
                try:
                    if float(param[2:].strip()) <= 0.0:
                        return False
                except ValueError:
                    pass
        return True
    return False


def _etag_matches(if_none_match: Optional[str], etag: str) -> bool:
    if not if_none_match or not etag:
        return False
    raw = if_none_match.strip()
    if raw == "*":
        return True
    target = etag[2:].strip() if etag.startswith("W/") else etag.strip()
    for item in raw.split(","):
        cand = item.strip()
        if cand.startswith("W/"):
            cand = cand[2:].strip()
        if cand == target:
            return True
    return False


class ReusableHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 64


def make_handler_class(collector: PortalCollector, web_root: Path = WEB_ROOT) -> Type[BaseHTTPRequestHandler]:
    resolved_web_root = web_root.resolve()
    static_cache_lock = threading.Lock()
    static_cache: Dict[str, Tuple[int, int, str, bytes, Optional[bytes]]] = {}
    html_template_cache: Dict[str, Tuple[int, int, str]] = {}

    raw_admin_users = collector.portal_config.get("adminUsers")
    if isinstance(raw_admin_users, list) and len(raw_admin_users) > 0:
        allowed_admins: Optional[set[str]] = {
            str(u).strip().lower() for u in raw_admin_users if str(u).strip()
        }
    else:
        allowed_admins = None
    allow_anonymous_admin = bool(collector.portal_config.get("allowAnonymousAdmin", False))

    class PortalRequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_not_modified(self, etag: str, cache_control: str, vary_gzip: bool) -> None:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_control)
            if vary_gzip:
                self.send_header("Vary", "Accept-Encoding")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()

        def _send_bytes(
            self,
            code: int,
            content_type: str,
            data: bytes,
            cache_control: str = "no-store",
            send_body: bool = True,
            etag: Optional[str] = None,
            pre_gzipped: Optional[bytes] = None,
            allow_gzip: bool = False,
            close_conn: bool = False,
        ) -> None:
            vary_gzip = bool(pre_gzipped is not None or allow_gzip)
            if code == 200 and etag and _etag_matches(self.headers.get("If-None-Match"), etag):
                self._send_not_modified(etag, cache_control, vary_gzip)
                return

            out_bytes = data
            use_gzip = False
            if vary_gzip and _accepts_gzip(self.headers.get("Accept-Encoding")):
                if pre_gzipped is not None:
                    out_bytes = pre_gzipped
                    use_gzip = True
                elif allow_gzip and len(data) >= 512:
                    out_bytes = gzip.compress(data, compresslevel=6)
                    use_gzip = True

            self.send_response(code)
            self.send_header("Content-Type", content_type)
            if use_gzip:
                self.send_header("Content-Encoding", "gzip")
            if vary_gzip:
                self.send_header("Vary", "Accept-Encoding")
            if etag:
                self.send_header("ETag", etag)
            self.send_header("Content-Length", str(len(out_bytes)))
            self.send_header("Cache-Control", cache_control)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            if close_conn:
                self.send_header("Connection", "close")
                self.close_connection = True
            self.end_headers()
            if send_body:
                self.wfile.write(out_bytes)

        def _send_json(
            self,
            code: int,
            payload: Dict[str, Any],
            send_body: bool = True,
            allow_gzip: bool = True,
            close_conn: bool = False,
        ) -> None:
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            self._send_bytes(
                code,
                "application/json; charset=utf-8",
                body,
                send_body=send_body,
                allow_gzip=allow_gzip,
                close_conn=close_conn,
            )

        def _send_bundle(self, bundle: Dict[str, Any], send_body: bool = True) -> None:
            self._send_bytes(
                200,
                "application/json; charset=utf-8",
                bundle["raw_bytes"],
                cache_control="no-cache",
                send_body=send_body,
                etag=bundle["etag"],
                pre_gzipped=bundle["gzip_bytes"],
            )

        def _resolve_viewer(self) -> Dict[str, Any]:
            raw_user = (
                self.headers.get("X-Forwarded-User")
                or self.headers.get("X-Remote-User")
                or ""
            ).strip()
            if allowed_admins is not None:
                is_admin = bool(raw_user and raw_user.lower() in allowed_admins)
            else:
                is_admin = allow_anonymous_admin
            return {"authenticated": bool(raw_user), "isAdmin": is_admin, "username": raw_user}

        def _resolve_viewer_and_config(
            self,
            slim_cost: bool = False,
            slim_index: bool = False,
        ) -> tuple[Dict[str, Any], Dict[str, Any]]:
            viewer = self._resolve_viewer()
            client_cfg = collector.get_client_config(
                is_admin=viewer["isAdmin"],
                slim_cost=slim_cost,
                slim_index=slim_index,
            )
            return viewer, client_cfg

        def _serve_static(self, rel_path: str, query_str: str = "", send_body: bool = True) -> None:
            if "\x00" in rel_path:
                self._send_bytes(400, "text/plain; charset=utf-8", b"Bad Request\n", send_body=send_body)
                return
            candidate = (resolved_web_root / rel_path).resolve()
            try:
                candidate.relative_to(resolved_web_root)
            except ValueError:
                self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden\n", send_body=send_body)
                return
            if not candidate.is_file():
                self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=send_body)
                return

            ext = candidate.suffix.lower()
            ctype = MIME_OVERRIDES.get(ext) or mimetypes.guess_type(str(candidate))[0] or "application/octet-stream"
            st = candidate.stat()
            cache_key = str(candidate)
            cache_control = (
                _IMMUTABLE_STATIC_CACHE_CONTROL
                if (ext != ".html" and _has_version_fingerprint(query_str))
                else "no-cache"
            )

            if st.st_size <= 2 * 1024 * 1024:
                with static_cache_lock:
                    cached = static_cache.get(cache_key)
                if cached is not None and cached[0] == st.st_mtime_ns and cached[1] == st.st_size:
                    etag, raw_bytes, gz_bytes = cached[2], cached[3], cached[4]
                else:
                    raw_bytes = candidate.read_bytes()
                    digest = hashlib.sha256(raw_bytes).hexdigest()[:20]
                    etag = f'"{digest}"'
                    gz_bytes = (
                        gzip.compress(raw_bytes, compresslevel=6)
                        if (ext in _COMPRESSIBLE_STATIC_EXTS and len(raw_bytes) >= 384)
                        else None
                    )
                    with static_cache_lock:
                        if len(static_cache) >= 64:
                            static_cache.clear()
                        static_cache[cache_key] = (st.st_mtime_ns, st.st_size, etag, raw_bytes, gz_bytes)
                self._send_bytes(
                    200,
                    ctype,
                    raw_bytes,
                    cache_control=cache_control,
                    send_body=send_body,
                    etag=etag,
                    pre_gzipped=gz_bytes,
                )
                return

            self._send_bytes(200, ctype, candidate.read_bytes(), cache_control=cache_control, send_body=send_body)

        def _send_redirect(self, location: str, code: int = 301, send_body: bool = True) -> None:
            self.send_response(code)
            self.send_header("Location", location)
            self.send_header("Content-Length", "0")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if send_body:
                self.wfile.write(b"")

        def _read_html_template(self, html_file: Path) -> str:
            st = html_file.stat()
            key = str(html_file)
            with static_cache_lock:
                cached = html_template_cache.get(key)
            if cached is not None and cached[0] == st.st_mtime_ns and cached[1] == st.st_size:
                return cached[2]
            text = html_file.read_text(encoding="utf-8")
            with static_cache_lock:
                if len(html_template_cache) >= 8:
                    html_template_cache.clear()
                html_template_cache[key] = (st.st_mtime_ns, st.st_size, text)
            return text

        def _serve_html_page(
            self,
            filename: str,
            page_title: Optional[str] = None,
            product_name_override: Optional[str] = None,
            send_body: bool = True,
            slim_cost: bool = False,
            slim_index: bool = False,
            extra_boot_js: str = "",
            viewer_override: Optional[Dict[str, Any]] = None,
        ) -> None:
            html_file = (resolved_web_root / filename).resolve()
            try:
                html_file.relative_to(resolved_web_root)
            except ValueError:
                self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden\n", send_body=send_body)
                return
            if not html_file.is_file():
                self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=send_body)
                return
            html = self._read_html_template(html_file)
            if viewer_override is not None:
                viewer = viewer_override
                client_cfg = collector.get_client_config(
                    is_admin=viewer["isAdmin"],
                    slim_cost=slim_cost,
                    slim_index=slim_index,
                )
            else:
                viewer, client_cfg = self._resolve_viewer_and_config(
                    slim_cost=slim_cost,
                    slim_index=slim_index,
                )
            brand_cfg = client_cfg.get("brand") or {}
            icon_tags = []

            def _safe_rel_url(raw: Any) -> Optional[str]:
                if not isinstance(raw, str):
                    return None
                val = raw.strip()
                if not val or not val.startswith("/") or val.startswith("//"):
                    return None
                if any(ch in val for ch in ('"', "'", "<", ">", "\r", "\n", "\x00")):
                    return None
                return val

            for key, attrs in (
                ("faviconUrl", 'rel="icon" sizes="48x48"'),
                ("faviconSvgUrl", 'rel="icon" type="image/svg+xml"'),
                ("appleTouchIconUrl", 'rel="apple-touch-icon"'),
            ):
                safe_u = _safe_rel_url(brand_cfg.get(key))
                if safe_u:
                    icon_tags.append(f'<link {attrs} href="{html_mod.escape(safe_u, quote=True)}">')

            # SSR brand wordmark & logo lockup so first paint matches runtime brand with zero flash
            parent_name = str(brand_cfg.get("parentName") or "").strip()
            if parent_name:
                safe_parent = html_mod.escape(parent_name)
                html = re_mod.sub(
                    r'(<span id="brand-parent" class="opl-wb-parent">)[^<]*(</span>)',
                    lambda m: f"{m.group(1)}{safe_parent}{m.group(2)}",
                    html,
                    count=1,
                )
            prod_name = str(product_name_override or brand_cfg.get("productName") or "").strip()
            if prod_name:
                safe_prod = html_mod.escape(prod_name)
                html = re_mod.sub(
                    r'(<span id="brand-product" class="opl-wb-product">)[^<]*(</span>)',
                    lambda m: f"{m.group(1)}{safe_prod}{m.group(2)}",
                    html,
                    count=1,
                )
            safe_logo = _safe_rel_url(brand_cfg.get("logoUrl"))
            if safe_logo:
                escaped_logo = html_mod.escape(safe_logo, quote=True)
                html = re_mod.sub(
                    r'<span class="opl-wb-mark" aria-hidden="true">\s*<svg[\s\S]*?</svg>\s*</span>',
                    (
                        '<span class="opl-wb-mark opl-wb-mark--img" aria-hidden="true">'
                        f'<img src="{escaped_logo}" width="20" height="20" alt="" aria-hidden="true">'
                        "</span>"
                    ),
                    html,
                    count=1,
                )

            boot_obj = {
                "ok": True,
                "viewer": viewer,
                "config": client_cfg,
                "capabilities": collector.capabilities,
            }
            boot_json = json.dumps(boot_obj, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
            inline_script = f"<script>window.__OPL_PORTAL_BOOT__={boot_json};{extra_boot_js}</script>"
            head_inject = "\n".join(icon_tags + [inline_script, "</head>"])
            if "</head>" in html:
                html = html.replace("</head>", head_inject, 1)
            resolved_title = str(page_title or brand_cfg.get("pageTitle") or "")
            if resolved_title:
                safe_title = html_mod.escape(resolved_title)
                html = re_mod.sub(r"<title>[^<]*</title>", f"<title>{safe_title}</title>", html, count=1)
            self._send_bytes(
                200,
                "text/html; charset=utf-8",
                html.encode("utf-8"),
                cache_control="no-store",
                send_body=send_body,
                allow_gzip=True,
            )

        def _serve_index(self, send_body: bool = True) -> None:
            viewer = self._resolve_viewer()
            is_admin = viewer["isAdmin"]
            tasks: list[tuple[str, Any]] = [("summary", collector.get_summary_bundle)]
            if collector.compute_status_enabled:
                tasks.append(("compute", lambda: collector.get_compute_live_bundle(is_admin=is_admin)))
            if collector.llm_status_provider_configured:
                tasks.append(("llm", lambda: collector.get_llm_status_bundle(is_admin=is_admin)))

            bundles: Dict[str, Any] = {}
            if len(tasks) == 1:
                try:
                    bundles["summary"] = tasks[0][1]()
                except Exception:
                    pass
            else:
                with concurrent.futures.ThreadPoolExecutor(max_workers=len(tasks)) as pool:
                    futs = {pool.submit(fn): key for key, fn in tasks}
                    for fut in concurrent.futures.as_completed(futs):
                        key = futs[fut]
                        try:
                            bundles[key] = fut.result()
                        except Exception:
                            if key != "summary":
                                raise

            extra_parts = []
            sum_bundle = bundles.get("summary")
            if sum_bundle is not None:
                safe_sum = sum_bundle["json_str"].replace("</", "<\\/")
                safe_sum_etag = json.dumps(sum_bundle["etag"])
                extra_parts.append(
                    f"window.__OPL_SUMMARY_INITIAL__={safe_sum};window.__OPL_SUMMARY_ETAG__={safe_sum_etag};"
                )
            comp_bundle = bundles.get("compute")
            if comp_bundle is not None:
                safe_initial = comp_bundle["json_str"].replace("</", "<\\/")
                safe_etag = json.dumps(comp_bundle["etag"])
                extra_parts.append(
                    f"window.__OPL_COMPUTE_INITIAL__={safe_initial};window.__OPL_COMPUTE_ETAG__={safe_etag};"
                )
            llm_bundle = bundles.get("llm")
            if llm_bundle is not None:
                safe_llm = llm_bundle["json_str"].replace("</", "<\\/")
                safe_llm_etag = json.dumps(llm_bundle["etag"])
                extra_parts.append(
                    f"window.__OPL_LLM_INITIAL__={safe_llm};window.__OPL_LLM_ETAG__={safe_llm_etag};"
                )
            self._serve_html_page(
                "index.html",
                send_body=send_body,
                slim_index=True,
                extra_boot_js="".join(extra_parts),
                viewer_override=viewer,
            )

        def _serve_cost(self, send_body: bool = True) -> None:
            cost_cfg = collector.portal_config.get("costLedger") or {}
            title = cost_cfg.get("pageTitle") if isinstance(cost_cfg, dict) else None
            prod_name = cost_cfg.get("productName") if isinstance(cost_cfg, dict) else None
            viewer = self._resolve_viewer()
            cost_bundle = collector.get_cost_ledger_bundle(is_admin=viewer["isAdmin"])
            safe_initial = cost_bundle["json_str"].replace("</", "<\\/")
            safe_etag = json.dumps(cost_bundle["etag"])
            extra_js = f"window.__OPL_COST_INITIAL__={safe_initial};window.__OPL_COST_ETAG__={safe_etag};"
            self._serve_html_page(
                "cost.html",
                page_title=title,
                product_name_override=prod_name,
                send_body=send_body,
                slim_cost=True,
                extra_boot_js=extra_js,
                viewer_override=viewer,
            )

        def _has_action_csrf_header(self) -> bool:
            return str(self.headers.get("X-OPL-Action") or "").strip() == "1"

        def _read_json_body(self, max_bytes: int = 65536) -> Tuple[bool, Any, str]:
            raw_len = (self.headers.get("Content-Length") or "").strip()
            if not raw_len:
                return False, None, "missing Content-Length"
            try:
                length = int(raw_len)
            except ValueError:
                return False, None, "invalid Content-Length"
            if length <= 0 or length > max_bytes:
                return False, None, f"payload size must be between 1 and {max_bytes} bytes"
            raw = self.rfile.read(length)
            try:
                return True, json.loads(raw.decode("utf-8")), ""
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                return False, None, f"invalid JSON body: {exc}"

        def _handle_metrics_dashboard(self, query_str: str, send_body: bool = True) -> None:
            qs = urllib.parse.parse_qs(query_str)
            view_id = (qs.get("id") or [""])[0].strip()
            range_key = (qs.get("range") or [""])[0].strip() or None
            if not view_id:
                self._send_json(400, {"ok": False, "error": "id is required"}, send_body=send_body)
                return
            viewer = self._resolve_viewer()
            code, bundle, err = collector.get_metrics_dashboard_bundle(
                view_id=view_id,
                range_key=range_key,
                is_admin=viewer["isAdmin"],
            )
            if code != 200 or bundle is None:
                self._send_json(code, {"ok": False, "error": err or "unavailable"}, send_body=send_body)
                return
            self._send_bundle(bundle, send_body=send_body)

        @staticmethod
        def _is_slim_query(query_str: str) -> bool:
            if not query_str:
                return False
            qs = urllib.parse.parse_qs(query_str)
            val = (qs.get("slim") or [""])[0].strip().lower()
            return val in ("1", "true", "yes")

        def do_HEAD(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            raw_path = urllib.parse.unquote(parsed.path or "/")

            if raw_path in ("/", "/index.html"):
                self._serve_index(send_body=False)
                return

            if raw_path == "/cost":
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                self._send_redirect("/cost/", send_body=False)
                return

            if raw_path in ("/cost/", "/cost/index.html"):
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                self._serve_cost(send_body=False)
                return

            if raw_path == "/healthz" or raw_path.endswith("/healthz"):
                self._send_bytes(200, "text/plain; charset=utf-8", b"ok\n", send_body=False)
                return

            if raw_path == "/api/public-overview":
                if not collector.public_overview_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                self._send_bundle(collector.get_public_overview_bundle(), send_body=False)
                return

            if raw_path in ("/api/public-agent-status", "/api/agent-status"):
                if not collector.agent_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                self._send_bundle(collector.get_agent_status_bundle(), send_body=False)
                return

            if raw_path == "/api/summary" or raw_path.endswith("/api/summary"):
                self._send_bundle(collector.get_summary_bundle(), send_body=False)
                return

            if raw_path == "/api/alerts" or raw_path.endswith("/api/alerts"):
                self._send_bundle(collector.get_alerts_bundle(), send_body=False)
                return

            if raw_path == "/api/infra-map" or raw_path.endswith("/api/infra-map"):
                if not collector.infra_map_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                viewer = self._resolve_viewer()
                if not collector.can_access_infra_map(is_admin=viewer["isAdmin"]):
                    self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden\n", send_body=False)
                    return
                self._send_bundle(collector.get_infra_map_bundle(), send_body=False)
                return

            if raw_path == "/api/infra" or raw_path.endswith("/api/infra"):
                if not collector.infra_map_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                self._send_bundle(collector.get_infra_telemetry_bundle(), send_body=False)
                return

            if raw_path == "/api/disk-fleet" or raw_path.endswith("/api/disk-fleet"):
                if not collector.capabilities.get("diskFleet", True):
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                viewer = self._resolve_viewer()
                if collector.infra_map_enabled and not collector.can_access_infra_map(is_admin=viewer["isAdmin"]):
                    self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden\n", send_body=False)
                    return
                self._send_bundle(collector.get_disk_fleet_bundle(is_admin=viewer["isAdmin"]), send_body=False)
                return

            if raw_path == "/api/optical-fleet" or raw_path.endswith("/api/optical-fleet"):
                if not collector.capabilities.get("opticalFleet", True):
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                viewer = self._resolve_viewer()
                if collector.infra_map_enabled and not collector.can_access_infra_map(is_admin=viewer["isAdmin"]):
                    self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden\n", send_body=False)
                    return
                self._send_bundle(collector.get_optical_fleet_bundle(is_admin=viewer["isAdmin"]), send_body=False)
                return

            if raw_path == "/api/cost-ledger" or raw_path.endswith("/api/cost-ledger"):
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                viewer = self._resolve_viewer()
                self._send_bundle(collector.get_cost_ledger_bundle(is_admin=viewer["isAdmin"]), send_body=False)
                return

            if raw_path == "/api/compute-live" or raw_path.endswith("/api/compute-live"):
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                viewer = self._resolve_viewer()
                self._send_bundle(collector.get_compute_live_bundle(is_admin=viewer["isAdmin"]), send_body=False)
                return

            if raw_path == "/api/compute-status" or raw_path.endswith("/api/compute-status"):
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                viewer = self._resolve_viewer()
                bundle = (
                    collector.get_compute_live_bundle(is_admin=viewer["isAdmin"])
                    if self._is_slim_query(parsed.query)
                    else collector.get_compute_status_bundle(is_admin=viewer["isAdmin"])
                )
                self._send_bundle(bundle, send_body=False)
                return

            if raw_path == "/api/llm-status" or raw_path.endswith("/api/llm-status"):
                if not collector.llm_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                viewer = self._resolve_viewer()
                self._send_bundle(collector.get_llm_status_bundle(is_admin=viewer["isAdmin"]), send_body=False)
                return

            if raw_path == "/api/metrics-dashboard" or raw_path.endswith("/api/metrics-dashboard"):
                self._handle_metrics_dashboard(parsed.query, send_body=False)
                return

            if raw_path == "/api/silences" or raw_path.endswith("/api/silences"):
                viewer = self._resolve_viewer()
                if not viewer["isAdmin"]:
                    self._send_json(403, {"ok": False, "error": "admin required"}, send_body=False)
                    return
                self._send_bytes(200, "application/json; charset=utf-8", b"{}", send_body=False)
                return

            if (
                raw_path in ("/api/promql/query", "/api/promql/query_range", "/api/promql/metrics")
                or raw_path.endswith(("/api/promql/query", "/api/promql/query_range", "/api/promql/metrics"))
            ):
                viewer = self._resolve_viewer()
                if not viewer["isAdmin"]:
                    self._send_json(403, {"ok": False, "error": "admin required"}, send_body=False)
                    return
                self._send_bytes(200, "application/json; charset=utf-8", b"{}", send_body=False)
                return

            idx_web = raw_path.find("/web/")
            if idx_web != -1:
                rel = raw_path[idx_web + len("/web/") :]
                self._serve_static(rel, query_str=parsed.query, send_body=False)
                return

            self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)

        def do_GET(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            raw_path = urllib.parse.unquote(parsed.path or "/")

            if raw_path in ("/", "/index.html"):
                self._serve_index()
                return

            if raw_path == "/cost":
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                self._send_redirect("/cost/")
                return

            if raw_path in ("/cost/", "/cost/index.html"):
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                self._serve_cost()
                return

            if raw_path == "/healthz" or raw_path.endswith("/healthz"):
                self._send_bytes(200, "text/plain; charset=utf-8", b"ok\n")
                return

            if raw_path == "/api/public-overview":
                if not collector.public_overview_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                self._send_bundle(collector.get_public_overview_bundle())
                return

            if raw_path in ("/api/public-agent-status", "/api/agent-status"):
                if not collector.agent_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                self._send_bundle(collector.get_agent_status_bundle())
                return

            if raw_path == "/api/config" or raw_path.endswith("/api/config"):
                is_cost_cfg = raw_path.startswith("/cost/")
                viewer, client_cfg = self._resolve_viewer_and_config(slim_cost=is_cost_cfg)
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "viewer": viewer,
                        "config": client_cfg,
                        "capabilities": collector.capabilities,
                    },
                )
                return

            if raw_path == "/api/summary" or raw_path.endswith("/api/summary"):
                self._send_bundle(collector.get_summary_bundle())
                return

            if raw_path == "/api/alerts" or raw_path.endswith("/api/alerts"):
                self._send_bundle(collector.get_alerts_bundle())
                return

            if raw_path == "/api/infra-map" or raw_path.endswith("/api/infra-map"):
                if not collector.infra_map_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                viewer = self._resolve_viewer()
                if not collector.can_access_infra_map(is_admin=viewer["isAdmin"]):
                    self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden\n")
                    return
                self._send_bundle(collector.get_infra_map_bundle())
                return

            if raw_path == "/api/infra" or raw_path.endswith("/api/infra"):
                if not collector.infra_map_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                self._send_bundle(collector.get_infra_telemetry_bundle())
                return

            if raw_path == "/api/disk-fleet" or raw_path.endswith("/api/disk-fleet"):
                if not collector.capabilities.get("diskFleet", True):
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                viewer = self._resolve_viewer()
                if collector.infra_map_enabled and not collector.can_access_infra_map(is_admin=viewer["isAdmin"]):
                    self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden\n")
                    return
                self._send_bundle(collector.get_disk_fleet_bundle(is_admin=viewer["isAdmin"]))
                return

            if raw_path == "/api/optical-fleet" or raw_path.endswith("/api/optical-fleet"):
                if not collector.capabilities.get("opticalFleet", True):
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                viewer = self._resolve_viewer()
                if collector.infra_map_enabled and not collector.can_access_infra_map(is_admin=viewer["isAdmin"]):
                    self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden\n")
                    return
                self._send_bundle(collector.get_optical_fleet_bundle(is_admin=viewer["isAdmin"]))
                return

            if raw_path == "/api/cost-ledger" or raw_path.endswith("/api/cost-ledger"):
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                viewer = self._resolve_viewer()
                self._send_bundle(collector.get_cost_ledger_bundle(is_admin=viewer["isAdmin"]))
                return

            if raw_path == "/api/compute-live" or raw_path.endswith("/api/compute-live"):
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                viewer = self._resolve_viewer()
                self._send_bundle(collector.get_compute_live_bundle(is_admin=viewer["isAdmin"]))
                return

            if raw_path == "/api/compute-status" or raw_path.endswith("/api/compute-status"):
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                viewer = self._resolve_viewer()
                bundle = (
                    collector.get_compute_live_bundle(is_admin=viewer["isAdmin"])
                    if self._is_slim_query(parsed.query)
                    else collector.get_compute_status_bundle(is_admin=viewer["isAdmin"])
                )
                self._send_bundle(bundle)
                return

            if raw_path == "/api/llm-status" or raw_path.endswith("/api/llm-status"):
                if not collector.llm_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                viewer = self._resolve_viewer()
                self._send_bundle(collector.get_llm_status_bundle(is_admin=viewer["isAdmin"]))
                return

            if raw_path == "/api/metrics-dashboard" or raw_path.endswith("/api/metrics-dashboard"):
                self._handle_metrics_dashboard(parsed.query, send_body=True)
                return

            if raw_path == "/api/silences" or raw_path.endswith("/api/silences"):
                viewer = self._resolve_viewer()
                if not viewer["isAdmin"]:
                    self._send_json(403, {"ok": False, "error": "admin required"})
                    return
                code, payload = collector.get_silences_payload()
                self._send_json(code, payload)
                return

            if raw_path == "/api/promql/metrics" or raw_path.endswith("/api/promql/metrics"):
                viewer = self._resolve_viewer()
                if not viewer["isAdmin"]:
                    self._send_json(403, {"ok": False, "error": "admin required"})
                    return
                code, payload = collector.get_metric_names()
                self._send_json(code, payload)
                return

            if raw_path == "/api/promql/query" or raw_path.endswith("/api/promql/query"):
                viewer = self._resolve_viewer()
                if not viewer["isAdmin"]:
                    self._send_json(403, {"ok": False, "error": "admin required"})
                    return
                qs = urllib.parse.parse_qs(parsed.query)
                expr = (qs.get("expr") or qs.get("query") or [""])[0]
                code, payload = collector.run_promql_query(expr)
                self._send_json(code, payload)
                return

            if raw_path == "/api/promql/query_range" or raw_path.endswith("/api/promql/query_range"):
                viewer = self._resolve_viewer()
                if not viewer["isAdmin"]:
                    self._send_json(403, {"ok": False, "error": "admin required"})
                    return
                qs = urllib.parse.parse_qs(parsed.query)
                expr = (qs.get("expr") or qs.get("query") or [""])[0]
                range_key = (qs.get("range") or [""])[0] or None
                code, payload = collector.run_promql_range(expr, range_key=range_key)
                self._send_json(code, payload)
                return

            idx_web = raw_path.find("/web/")
            if idx_web != -1:
                rel = raw_path[idx_web + len("/web/") :]
                self._serve_static(rel, query_str=parsed.query)
                return

            self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")

        def do_POST(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            raw_path = urllib.parse.unquote(parsed.path or "/")
            if not (raw_path == "/api/silences" or raw_path.endswith("/api/silences")):
                self._send_json(404, {"ok": False, "error": "not found"}, close_conn=True)
                return
            viewer = self._resolve_viewer()
            if not viewer["isAdmin"]:
                self._send_json(403, {"ok": False, "error": "admin required"}, close_conn=True)
                return
            if not self._has_action_csrf_header():
                self._send_json(403, {"ok": False, "error": "missing X-OPL-Action header"}, close_conn=True)
                return
            ok, body, err = self._read_json_body(max_bytes=65536)
            if not ok:
                self._send_json(400, {"ok": False, "error": err}, close_conn=True)
                return
            actor = viewer["username"] or "admin"
            code, payload = collector.create_silence(body, actor=actor)
            self._send_json(code, payload)

        def do_DELETE(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            raw_path = urllib.parse.unquote(parsed.path or "/")
            marker = "/api/silences/"
            idx = raw_path.find(marker)
            if idx == -1:
                self._send_json(404, {"ok": False, "error": "not found"})
                return
            silence_id = raw_path[idx + len(marker) :].strip("/")
            viewer = self._resolve_viewer()
            if not viewer["isAdmin"]:
                self._send_json(403, {"ok": False, "error": "admin required"})
                return
            if not self._has_action_csrf_header():
                self._send_json(403, {"ok": False, "error": "missing X-OPL-Action header"})
                return
            code, payload = collector.delete_silence(silence_id)
            self._send_json(code, payload)

    return PortalRequestHandler


def create_portal_server(
    host: str = "127.0.0.1",
    port: int = 8080,
    config_path: Optional[str] = None,
    capabilities_path: Optional[str] = None,
    portal_config: Optional[Dict[str, Any]] = None,
    capabilities: Optional[Dict[str, Any]] = None,
) -> tuple[ReusableHTTPServer, PortalCollector]:
    if portal_config is not None:
        p_cfg = validate_portal_config(portal_config)
        caps = validate_capabilities(capabilities)
    else:
        p_cfg, caps = load_runtime_configs(config_path, capabilities_path)
    collector = PortalCollector(p_cfg, caps)
    handler_cls = make_handler_class(collector)
    srv = ReusableHTTPServer((host, int(port)), handler_cls)
    return srv, collector


def run_self_test(
    config_path: Optional[str] = None,
    capabilities_path: Optional[str] = None,
) -> int:
    srv, collector = create_portal_server(
        host="127.0.0.1",
        port=0,
        config_path=config_path,
        capabilities_path=capabilities_path,
    )
    port = srv.server_address[1]
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{port}"
    try:
        with urllib.request.urlopen(f"{base}/", timeout=3) as r:
            assert r.status == 200
            html = r.read().decode("utf-8")
            assert "opl-wb-topbar" in html
            assert "alerts-drawer" in html
            assert "view-infra" in html
            assert "__OPL_SUMMARY_INITIAL__" in html

        with urllib.request.urlopen(f"{base}/web/styles/opl-brand-tokens.css?v=selftest", timeout=3) as r:
            assert r.status == 200
            assert "immutable" in (r.headers.get("Cache-Control") or "")
            css = r.read().decode("utf-8")
            assert "#0369a1" in css and "#38bdf8" in css

        with urllib.request.urlopen(f"{base}/web/compute-3d/index.html", timeout=3) as r:
            assert r.status == 200
            c3d_html = r.read().decode("utf-8")
            assert "3D 算力沙盘" in c3d_html

        with urllib.request.urlopen(f"{base}/web/compute-pixel/index.html", timeout=3) as r:
            assert r.status == 200
            cpx_html = r.read().decode("utf-8")
            assert "2.5D 像素" in cpx_html

        with urllib.request.urlopen(f"{base}/web/compute-3d/models/researcher.glb?v=selftest", timeout=3) as r:
            assert r.status == 200
            assert r.headers.get("Content-Type") == "model/gltf-binary"
            assert "immutable" in (r.headers.get("Cache-Control") or "")
            assert r.read(4) == b"glTF"

        for sheet in ("portal.css", "compute.css", "infra.css", "cost.css", "observability.css"):
            with urllib.request.urlopen(f"{base}/web/styles/{sheet}?v=selftest", timeout=3) as r:
                assert r.status == 200
                assert "immutable" in (r.headers.get("Cache-Control") or "")

        with urllib.request.urlopen(f"{base}/api/config", timeout=3) as r:
            assert r.status == 200
            cfg_payload = json.loads(r.read().decode("utf-8"))
            assert cfg_payload["ok"] is True
            assert "brand" in cfg_payload["config"]

        with urllib.request.urlopen(f"{base}/api/summary", timeout=5) as r:
            assert r.status == 200
            summary = json.loads(r.read().decode("utf-8"))
            assert summary["ok"] is True
            assert summary["portal_state"] in (
                "operational",
                "degraded",
                "critical",
                "partial_tunnel",
                "outage",
            )

        with urllib.request.urlopen(f"{base}/api/alerts", timeout=5) as r:
            assert r.status == 200
            alerts = json.loads(r.read().decode("utf-8"))
            assert alerts["ok"] is True
            assert "counts" in alerts and "alerts" in alerts

        if collector.public_overview_enabled:
            with urllib.request.urlopen(f"{base}/api/public-overview", timeout=5) as r:
                assert r.status == 200
                pub_ov = json.loads(r.read().decode("utf-8"))
                assert pub_ov["ok"] is True

        if collector.agent_status_enabled:
            with urllib.request.urlopen(f"{base}/api/public-agent-status", timeout=5) as r:
                assert r.status == 200
                ag_st = json.loads(r.read().decode("utf-8"))
                assert ag_st["ok"] is True
                assert ag_st["schema_version"] == "opl-agent-status.v1"

        if collector.infra_map_enabled:
            with urllib.request.urlopen(f"{base}/api/infra", timeout=5) as r:
                assert r.status == 200
                infra = json.loads(r.read().decode("utf-8"))
                assert infra["ok"] is True
                assert "nodes" in infra and "totals" in infra

        if collector.compute_status_enabled:
            with urllib.request.urlopen(f"{base}/api/compute-status", timeout=5) as r:
                assert r.status == 200
                cs = json.loads(r.read().decode("utf-8"))
                assert cs["ok"] is True
            with urllib.request.urlopen(f"{base}/api/cost-ledger", timeout=5) as r:
                assert r.status == 200
                cl = json.loads(r.read().decode("utf-8"))
                assert cl["ok"] is True
            with urllib.request.urlopen(f"{base}/cost/", timeout=5) as r:
                assert r.status == 200
                cost_html = r.read().decode("utf-8")
                assert "view-cost" in cost_html and "cost-app.js" in cost_html
                assert "cost.css" in cost_html and "__OPL_COST_INITIAL__" in cost_html

        if collector.llm_status_enabled:
            with urllib.request.urlopen(f"{base}/api/llm-status", timeout=5) as r:
                assert r.status == 200
                llm_st = json.loads(r.read().decode("utf-8"))
                assert llm_st["ok"] is True
    finally:
        srv.shutdown()
        srv.server_close()
        collector.close()

    print("PASS opl-ops-portal --self-test")
    return 0


def run_cli(
    argv: Optional[list[str]] = None,
    default_config: Optional[str] = None,
    default_capabilities: Optional[str] = None,
) -> int:
    parser = argparse.ArgumentParser(
        description="OPL Ops Portal — Three-axis decoupled local & edge operations workbench"
    )
    parser.add_argument("--host", default="127.0.0.1", help="Bind address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8080, help="Bind TCP port (default: 8080)")
    parser.add_argument("--config", default=default_config, help="Path to portal.config.json overlay")
    parser.add_argument(
        "--capabilities",
        default=default_capabilities,
        help="Path to capabilities.config.json overlay",
    )
    parser.add_argument("--self-test", action="store_true", help="Run smoke verification and exit")
    args = parser.parse_args(argv)

    if args.self_test:
        return run_self_test(config_path=args.config, capabilities_path=args.capabilities)

    srv, collector = create_portal_server(
        host=args.host,
        port=args.port,
        config_path=args.config,
        capabilities_path=args.capabilities,
    )
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
        collector.close()
    return 0


if __name__ == "__main__":
    sys.exit(run_cli())
