# Security Policy

## Scope & Safety Boundaries

`opl-ops-portal` is a zero-dependency local and edge operations workbench engine that aggregates Prometheus metrics, Alertmanager triage, and internal operational web portals behind a single declarative configuration overlay.

1. **Zero Credential Persistence in Git**: Configuration files under `config/` (and downstream instance overlays) store only declarative service descriptors, PromQL expressions, port mappings, and non-secret runbook links. Never store passwords, bearer tokens, SSH keys, or webhook URLs inside portal JSON configurations.
2. **Loopback Binding by Default**: The HTTP server binds strictly to `127.0.0.1:8080` unless explicitly overridden via `--host` behind an authenticated reverse proxy or VPN boundary.
3. **Read-Only Telemetry & Path Traversal Guard**: All upstream Prometheus and Alertmanager queries are read-only `GET` requests with explicit connect and read deadlines. Static asset serving enforces canonical path resolution inside `web/` and sets `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
4. **Automated Zero-Disclosure Gate**: Run `npm run check:public` before committing; CI enforces zero private domains, LAN/origin IPv4 addresses, cloud account IDs, or private key material anywhere in the engine repository.

## Reporting a Vulnerability

Please report security issues privately via GitHub Security Advisories on `gaofeng21cn/opl-ops-portal` rather than opening public issues containing exploit details or live infrastructure endpoints.
