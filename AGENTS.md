# AGENTS.md — AI Coding Agent Guide for `opl-ops-portal`

## Architecture Invariants

- **Three-Axis Decoupling (Homologous with `opl-status`)**:
  - `config/portal.config.json` & `config/portal.example.json`: Declarative brand copy, upstream ports, banner rules, KPI PromQL cards, alert deduplication/known-issue annotations, and embedded/external service views.
  - `config/capabilities.config.json` & `config/capabilities.example.json`: Feature switches (`appSwitcher`, `nativeAlertDrawer`, `kpiSection`, `serviceMatrix`, `alertDeduplication`, `knownIssueAnnotations`, `offlineFrameGuard`, `snapshotCacheTtlSec`).
  - `opl_ops_portal/providers/*`: Zero-dependency Python 3.9+ standard-library providers (`tcp_probe`, `prometheus`, `alertmanager`) with bounded socket deadlines (`SE-R3`), persistent HTTP keep-alive connection pooling, and single-flight TTL snapshot caching (`SE-R4`/`SE-R5`).
  - `web/*`: Pure static OPL Workbench (`48px` `.opl-wb-topbar` + Porcelain/Obsidian + Sky-Cobalt `#0369a1`/`#38bdf8`) ES-module frontend with zero hardcoded cluster names, domains, or PromQL queries.
- **Explicit 5-State Portal State Machine (`SM-R1`)**:
  - `portal_state` transitions deterministically across `outage` -> `partial_tunnel` -> `critical` -> `degraded` -> `operational` without boolean flag soup.
- **Zero Private Disclosure**:
  - Run `npm run check:public` before committing. Never introduce real personal/lab domains, LAN/origin IPv4 addresses (`192.168.*`, `10.*`), cloud account/billing IDs, or credentials anywhere in `opl_ops_portal/`, `web/`, `config/`, `docs/`, or `tests/` (use `127.0.0.1`, RFC 2606 `*.example.com` / `*.example.test`, and RFC 5737 `192.0.2.x`, `198.51.100.x`, `203.0.113.x`).

## Local Verification Commands

```bash
npm run check:public
npm run check:web
npm test
```
