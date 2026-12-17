from __future__ import annotations

import argparse
import copy
import json
import mimetypes
import sys
import threading
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional, Type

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
}


class ReusableHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 64


def make_handler_class(collector: PortalCollector, web_root: Path = WEB_ROOT) -> Type[BaseHTTPRequestHandler]:
    resolved_web_root = web_root.resolve()

    class PortalRequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_bytes(
            self,
            code: int,
            content_type: str,
            data: bytes,
            cache_control: str = "no-store",
            send_body: bool = True,
        ) -> None:
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", cache_control)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            if send_body:
                self.wfile.write(data)

        def _send_json(self, code: int, payload: Dict[str, Any], send_body: bool = True) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self._send_bytes(code, "application/json; charset=utf-8", body, send_body=send_body)

        def _resolve_viewer_and_config(self) -> tuple[Dict[str, Any], Dict[str, Any]]:
            raw_cfg = collector.portal_config
            admin_users = raw_cfg.get("adminUsers")
            raw_user = (
                self.headers.get("X-Forwarded-User")
                or self.headers.get("X-Remote-User")
                or ""
            ).strip()
            if isinstance(admin_users, list) and len(admin_users) > 0:
                allowed = {str(u).strip().lower() for u in admin_users if str(u).strip()}
                is_admin = bool(raw_user and raw_user.lower() in allowed)
            else:
                is_admin = True

            viewer = {"authenticated": bool(raw_user), "isAdmin": is_admin, "username": raw_user}
            client_cfg = copy.deepcopy(raw_cfg)
            client_cfg.pop("adminUsers", None)
            if isinstance(client_cfg.get("providers"), dict):
                cs_p = client_cfg["providers"].get("computeStatus")
                if isinstance(cs_p, dict):
                    cs_p.pop("filePath", None)
                    cs_p.pop("url", None)
            if not is_admin:
                if isinstance(client_cfg.get("views"), list):
                    client_cfg["views"] = [v for v in client_cfg["views"] if not v.get("adminOnly")]
                if isinstance(client_cfg.get("serviceSection"), dict) and isinstance(
                    client_cfg["serviceSection"].get("cards"), list
                ):
                    client_cfg["serviceSection"]["cards"] = [
                        c for c in client_cfg["serviceSection"]["cards"] if not c.get("adminOnly")
                    ]
                if isinstance(client_cfg.get("switcher"), dict) and isinstance(
                    client_cfg["switcher"].get("items"), list
                ):
                    client_cfg["switcher"]["items"] = [
                        it for it in client_cfg["switcher"]["items"] if not it.get("adminOnly")
                    ]
            return viewer, client_cfg

        def _build_viewer_compute_status(self) -> Dict[str, Any]:
            viewer, _ = self._resolve_viewer_and_config()
            base_payload = collector.get_compute_status()
            cs_ui = collector.portal_config.get("computeStatus") or {}
            hide_ip = bool(isinstance(cs_ui, dict) and cs_ui.get("hideIpForViewers", False))
            if not hide_ip or viewer.get("isAdmin", True) or not base_payload.get("snapshot"):
                return base_payload
            redacted = copy.deepcopy(base_payload)
            snap = redacted.get("snapshot") or {}
            for host in snap.get("pveHosts") or []:
                if isinstance(host, dict):
                    host["ip"] = "已隐藏"
                    host.pop("sshCommand", None)
            for svc in snap.get("foundationServices") or []:
                if isinstance(svc, dict):
                    svc["ip"] = "已隐藏"
            return redacted

        def _serve_static(self, rel_path: str) -> None:
            if "\x00" in rel_path:
                self._send_bytes(400, "text/plain; charset=utf-8", b"Bad Request\n")
                return
            candidate = (resolved_web_root / rel_path).resolve()
            try:
                candidate.relative_to(resolved_web_root)
            except ValueError:
                self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden\n")
                return
            if not candidate.is_file():
                self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                return
            ext = candidate.suffix.lower()
            ctype = MIME_OVERRIDES.get(ext) or mimetypes.guess_type(str(candidate))[0] or "application/octet-stream"
            self._send_bytes(200, ctype, candidate.read_bytes(), cache_control="no-cache")

        def _send_redirect(self, location: str, code: int = 301, send_body: bool = True) -> None:
            self.send_response(code)
            self.send_header("Location", location)
            self.send_header("Content-Length", "0")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if send_body:
                self.wfile.write(b"")

        def _serve_html_page(self, filename: str, page_title: Optional[str] = None, send_body: bool = True) -> None:
            html_file = (resolved_web_root / filename).resolve()
            try:
                html_file.relative_to(resolved_web_root)
            except ValueError:
                self._send_bytes(403, "text/plain; charset=utf-8", b"Forbidden\n", send_body=send_body)
                return
            if not html_file.is_file():
                self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=send_body)
                return
            html = html_file.read_text(encoding="utf-8")
            viewer, client_cfg = self._resolve_viewer_and_config()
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

            import html as html_mod

            for key, attrs in (
                ("faviconUrl", 'rel="icon" sizes="48x48"'),
                ("faviconSvgUrl", 'rel="icon" type="image/svg+xml"'),
                ("appleTouchIconUrl", 'rel="apple-touch-icon"'),
            ):
                safe_u = _safe_rel_url(brand_cfg.get(key))
                if safe_u:
                    icon_tags.append(f'<link {attrs} href="{html_mod.escape(safe_u, quote=True)}">')

            boot_obj = {
                "ok": True,
                "viewer": viewer,
                "config": client_cfg,
                "capabilities": collector.capabilities,
            }
            boot_json = json.dumps(boot_obj, ensure_ascii=False).replace("</", "<\\/")
            head_inject = "\n".join(icon_tags + [f"<script>window.__OPL_PORTAL_BOOT__={boot_json};</script>", "</head>"])
            if "</head>" in html:
                html = html.replace("</head>", head_inject, 1)
            resolved_title = str(page_title or brand_cfg.get("pageTitle") or "")
            if resolved_title:
                import re as re_mod

                safe_title = html_mod.escape(resolved_title)
                html = re_mod.sub(r"<title>[^<]*</title>", f"<title>{safe_title}</title>", html, count=1)
            self._send_bytes(200, "text/html; charset=utf-8", html.encode("utf-8"), cache_control="no-store", send_body=send_body)

        def _serve_index(self, send_body: bool = True) -> None:
            self._serve_html_page("index.html", send_body=send_body)

        def _serve_cost(self, send_body: bool = True) -> None:
            cost_cfg = collector.portal_config.get("costLedger") or {}
            title = cost_cfg.get("pageTitle") if isinstance(cost_cfg, dict) else None
            self._serve_html_page("cost.html", page_title=title, send_body=send_body)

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
                self._send_json(200, collector.get_public_overview(), send_body=False)
                return

            if raw_path == "/api/infra" or raw_path.endswith("/api/infra"):
                if not collector.infra_map_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                self._send_json(200, collector.get_infra_telemetry(), send_body=False)
                return

            if raw_path == "/api/compute-status" or raw_path.endswith("/api/compute-status"):
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n", send_body=False)
                    return
                self._send_json(200, self._build_viewer_compute_status(), send_body=False)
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
                self._send_json(200, collector.get_public_overview())
                return

            if raw_path == "/api/config" or raw_path.endswith("/api/config"):
                viewer, client_cfg = self._resolve_viewer_and_config()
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
                self._send_json(200, collector.get_summary())
                return

            if raw_path == "/api/alerts" or raw_path.endswith("/api/alerts"):
                self._send_json(200, collector.get_alerts())
                return

            if raw_path == "/api/infra" or raw_path.endswith("/api/infra"):
                if not collector.infra_map_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                self._send_json(200, collector.get_infra_telemetry())
                return

            if raw_path == "/api/compute-status" or raw_path.endswith("/api/compute-status"):
                if not collector.compute_status_enabled:
                    self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")
                    return
                self._send_json(200, self._build_viewer_compute_status())
                return

            idx_web = raw_path.find("/web/")
            if idx_web != -1:
                rel = raw_path[idx_web + len("/web/") :]
                self._serve_static(rel)
                return

            self._send_bytes(404, "text/plain; charset=utf-8", b"Not Found\n")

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

        with urllib.request.urlopen(f"{base}/web/styles/opl-brand-tokens.css", timeout=3) as r:
            assert r.status == 200
            css = r.read().decode("utf-8")
            assert "#0369a1" in css and "#38bdf8" in css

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
            with urllib.request.urlopen(f"{base}/cost/", timeout=5) as r:
                assert r.status == 200
                cost_html = r.read().decode("utf-8")
                assert "view-cost" in cost_html and "cost-app.js" in cost_html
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
