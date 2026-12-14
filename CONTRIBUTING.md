# Contributing to OPL Ops Portal

Thank you for contributing to **OPL Ops Portal**! To keep the engine turnkey and reusable across research clusters, homelabs, edge gateways, and SSH-tunnelled workstations, please follow these engineering conventions:

## Three-Axis Decoupling Boundary

1. **Configuration (`config/portal.config.json`)**: Brand copy, service switcher items, upstream tunnel ports, KPI PromQL cards, alert deduplication rules, known-issue/RMA annotations, and embedded views belong strictly in declarative JSON config overlays. Never hardcode organization names, private domains, LAN IPs, or cluster-specific PromQL inside `opl_ops_portal/` or `web/`.
2. **Providers (`opl_ops_portal/providers/`)**: Telemetry and health collectors (`tcp_probe`, `prometheus`, `alertmanager`) must use bounded deadlines, connection pooling, and clean fallback payloads when optional upstreams are offline or disabled.
3. **Capabilities (`config/capabilities.config.json`)**: Optional UI and runtime capabilities (`appSwitcher`, `nativeAlertDrawer`, `kpiSection`, `serviceMatrix`, `alertDeduplication`, `knownIssueAnnotations`, `offlineFrameGuard`) must degrade gracefully when toggled off.

## Verification Checklist Before Opening a PR

```bash
npm run check:public
npm run check:web
npm test
```

All PRs must pass `scripts/public-release-check.mjs` with `0` violations, frontend syntax & OPL Workbench parity checks (`scripts/check-web-syntax.mjs`), and the Python standard-library unit test suite (`tests/`).
