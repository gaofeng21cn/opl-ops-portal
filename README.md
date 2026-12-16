<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/opl-ops-portal-logo-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="assets/branding/opl-ops-portal-logo.webp" />
    <img src="assets/branding/opl-ops-portal-logo.webp" alt="OPL Ops Portal logo" width="132" decoding="async" />
  </picture>
</p>

<p align="center"><strong>English</strong> | <a href="./README.zh-CN.md">简体中文</a></p>

<h1 align="center">OPL Ops Portal</h1>

<p align="center"><strong>Three-axis decoupled, zero-dependency local &amp; edge operations workbench engine for Prometheus, Alertmanager, Grafana, and internal portals.</strong></p>

**OPL Ops Portal** aggregates distributed operational surfaces (Grafana dashboards, Prometheus PromQL, Alertmanager, archive search, file browsers, and HPC web portals) behind a single **48px OPL Workbench** local or edge console—with **zero third-party runtime dependencies** (pure Python 3.9+ standard library + vanilla ES modules) and **100% configuration-from-engine decoupling** homologous with `opl-status`.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/opl-ops-portal-overview-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="assets/branding/opl-ops-portal-overview.webp" />
    <img src="assets/branding/opl-ops-portal-overview.webp" alt="OPL Ops Portal Three-Axis Decoupled Operations Workbench Overview" width="100%" decoding="async" loading="lazy" />
  </picture>
</p>

## Key Features

- **Configuration · Provider · Capability Three-Axis Decoupling**:
  - `config/portal.config.json`: Declarative brand lockup, 9-dot service switcher, upstream tunnel ports, PromQL KPI cards (throughput, capacity watermarks, R/W split, IOPS/latency pills), alert deduplication rules, known-issue/RMA annotations, and embedded/external views.
  - `config/capabilities.config.json`: Toggleable UI and runtime capabilities (`appSwitcher`, `nativeAlertDrawer`, `kpiSection`, `serviceMatrix`, `alertDeduplication`, `knownIssueAnnotations`, `offlineFrameGuard`, `snapshotCacheTtlSec`).
  - `opl_ops_portal/providers/*`: Bounded-deadline TCP prober, persistent HTTP/1.1 keep-alive Prometheus & Alertmanager providers, and single-flight TTL snapshot cache.
- **Native Alert Triage Drawer on `#overview`**: Correlates Prometheus `/api/v1/alerts` with Alertmanager `/api/v2/alerts`, deduplicates overlapping rules (e.g., ZFS dataset mountpoint vs. ZFS pool capacity), tags tracked RMA or planned maintenance items (`knownIssues`), and provides instant filtering (`All / Actionable / Critical / Warning / Known & Silenced`) right below the status banner.
- **Dual-Mode Datacenter Racks & Switch Wiring Native View (`kind: "infra-map"`)**: Declarative `infraMap` (or companion `infraMapPath` JSON) renders proportional 42U rack elevations (with twin-blade left/right slots, provisional U-tags, and isolated physical zones) alongside interactive switch front-panel port faceplates, layered architecture SVG topology, per-cable NIC-to-port ledger, and live Prometheus `/api/infra` per-interface throughput and bond health telemetry.
- **Native Compute Coordination & Per-Member Resource Ledger (`kind: "compute-status"`)**: Consumes control-plane compute & storage attribution snapshots (`providers.computeStatus` URL or local file with single-flight TTL cache and optional viewer IP masking) to render general accelerator pool availability, low-utilization VRAM hold coordination chips, migratable inference workload indicators, tiered storage write-policy guidance, per-member GPU/CPU/multi-volume storage ledgers, and per-slot GPU/PPU matrices with cross-tab 42U rack location linking.
- **5-State Explicit Portal State Machine (`SM-R1`)**: Deterministically distinguishes `operational`, `degraded`, `critical`, `partial_tunnel` (naming exact offline forwarded ports), and `outage`, paired with an offline iframe guard card so disconnected ports never render raw browser connection-refused pages.
- **Unified OPL Liquid Glass & Workbench Chrome**: Built on `opl-brand-tokens.css` (Porcelain `#ffffff`/`#fafafa` + Obsidian `#0c0d10`/`#161921` + Sky-Cobalt `#0369a1`/`#38bdf8`) and 48px `.opl-wb-topbar` frosted chrome, with synchronized light/dark theme propagation into Grafana URLs and `postMessage` child frames.

## 1-Minute Quickstart

```bash
# 1. Generate a customized declarative portal.config.json (or use an external overlay)
npm run init -- --parent "My Lab" --product "Ops Console" --status-url "https://status.example.test"

# 2. Launch locally with zero external Python packages
python3 -m opl_ops_portal --host 127.0.0.1 --port 8080
```

To deploy for a specific cluster or workstation repository without modifying engine source code, keep an overlay JSON inside your operations repository and point `--config` (or `OPL_PORTAL_CONFIG`) at it:

```bash
python3 -m opl_ops_portal \
  --config /path/to/ops-repo/configs/portal/portal.config.json \
  --capabilities /path/to/ops-repo/configs/portal/capabilities.config.json \
  --host 127.0.0.1 --port 8080
```

## Three-Axis Configuration Matrix

| File | Axis | Purpose |
| --- | --- | --- |
| `config/portal.config.json` | Instance Data & Brand | Brand copy, matrix switcher, upstream ports, PromQL KPI cards, alert dedupe/RMA rules, and navigation views. |
| `config/capabilities.config.json` | Feature Switches | Enable/disable App Switcher, Native Alert Drawer, KPI cards, Service Matrix, deduplication, offline iframe guard, and cache TTL. |
| `opl_ops_portal/providers/*` | Telemetry Contracts | Bounded keep-alive Prometheus scalar/alert queries, Alertmanager v2 correlation, and concurrent TCP port probing. |

## Sister Engine Architecture & Compute Snapshot Contract

**OPL Ops Portal** and [**OPL Status**](https://github.com/gaofeng21cn/opl-status) are homologous Apache-2.0 sister engines. They share the same **Configuration · Provider · Capability** three-axis decoupling, zero-disclosure release gate (`npm run check:public`), and 48px **OPL Workbench** visual tokens (`opl-brand-tokens.css`), while operating in intentionally isolated failure domains and runtimes:

| Dimension | `opl-ops-portal` (Inside-Out Datacenter Workbench) | `opl-status` (Outside-In Public Status & Deadman Sentinel) |
| --- | --- | --- |
| **Perspective & Failure Domain** | **Inside-Out**: Deployed on an on-prem cluster edge node or local workstation SSH tunnel | **Outside-In**: Deployed on independent public cloud / edge infrastructure (survives full datacenter power or WAN outages) |
| **Runtime Stack** | **Zero-dependency Python 3.9+ stdlib** + vanilla ES Modules (`0` external `pip` or runtime `npm` packages for restricted/air-gapped HPC hosts) | **TypeScript** on Cloudflare Workers + D1 (`single-runtime`) or GCP Cloud Run + Cloudflare Edge (`dual-cloud`) |
| **Core Responsibilities** | Private Prometheus & Alertmanager triage, proportional 42U rack & switch port wiring (`#infra`), Slurm / GPU / storage ledger (`#compute`), and internal portal aggregation | Public 90-day availability & DoH DNS drift probes, multi-cloud FinOps billing, multi-tenant `AES-256-GCM` vaults, and deadman email / Webhook / RFC 9180 HPKE push alerts |

### Shared `compute-status` JSON Interoperability Contract

Both engines natively consume the same compute, storage, and member attribution JSON snapshot schema, allowing infrastructure teams to switch or combine delivery topologies without rewriting collectors:

- **`collectorHost` & `collectedAt`**: Collector identifier and ISO-8601 UTC timestamp used for single-writer HA deduplication and staleness checks.
- **`localNodes[]`**: Gateway and cluster foundation service cards (`category: "gateway" | "service" | "pve" | "nas"`), driving the control-plane status strip (e.g., Slurm scheduler HA, identity directory, egress proxy, and internal LLM APIs).
- **`pveHosts[]`**: Per-node CPU, memory, load, and per-slot accelerator telemetry (`gpus[]` across NVIDIA CUDA, PPU, NPU, ROCm, or Apple Silicon). Supports `nodeMode: "interactive" | "inference_service"` so collectors can resolve migratable inference workloads dynamically without false idle-VRAM warnings and return hardware to general dispatch pools with zero config edits.
- **`storageVolumes[]`**: Shared distributed pools (deduplicated via `sharedKey`) and local scratch mounts annotated with `poolRole` (`ai_primary`, `bio_active`, `cold_archive`, `local_scratch`), `readOnly`, and write-admission `guidance`.
- **`userResources[]`**: Per-member 3D resource attribution combining live accelerator/CPU footprint (`aiCardCount`, `aiVramUsedGib`, `cpuCoresUsed`, `memUsedGib`, `activeHosts`, `topCommand`) with multi-volume storage breakdown (`storageUsedGib`, `storageBreakdown[]`).

**Choosing a delivery path:**

1. **Pure-LAN Pull into `opl-ops-portal` (`#compute`)** *(Recommended for dedicated HPC / GPU clusters)*: Point `providers.computeStatus.url` (an internal control-plane VIP endpoint serving `/compute-status.json`) or `filePath` at the snapshot. All cluster metrics stay strictly on the internal network and link directly to `#infra` 42U rack elevations.
2. **Encrypted WAN Push into `opl-status` (`/api/ingest/home-infra`)** *(Recommended for small workstation groups or homelabs without an internal portal)*: Push the exact same JSON payload with a scoped `Bearer opls_...` token into an `opl-status` Shared Space or encrypted Private Space. If a team later consolidates onto `opl-ops-portal`, `opl-status` supports declarative `retiredSharedSpaceSlugs` cleanup to retire the cloud space without stale deadman alerts.

## Verification & Zero-Disclosure Gate

```bash
npm run check:public   # Blocks private domains, LAN/origin IPs, cloud/billing IDs, and PEM keys
npm run check:web      # Verifies ES-module syntax and 48px OPL Workbench token parity
npm test               # Runs check:public + check:web + Python unit & adversarial test suite
```

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
