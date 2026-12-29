# Compute Snapshot Contract v2 & Decoupling Blueprint

> **Status**: Active Specification (Sister Engine Standard) · **Date**: 2026-12-22
> **Scope**: `opl-ops-portal` (inside-out workbench) — homologous with `opl-status/docs/compute-snapshot-contract-v2.md`
> **Privacy Rule**: This open-source repository MUST stay 100% free of private domains, LAN IPs, lab/organization names, private mount names, or personal identifiers (verified via `npm run check:public`). All examples use RFC 2606 (`*.example.test`) and RFC 5737 (`192.0.2.x`).

---

## 1. Why v2 Replaces the Legacy v1 Snapshot

In v1, producers embedded localized display strings inside free-form `metrics` maps and flattened per-node usage into cluster-wide totals. Downstream layers then parsed strings back into numbers via regex, duplicated GPU idle/hold thresholds in multiple files, and coupled slow billing/storage work into the real-time compute poll.

**Contract v2** enforces five invariants across both sister engines:

1. **Zero Regex Parsing**: Scheduler partitions, node states, GPU slot states, structured owner attribution, and storage volume display metadata are strongly typed fields.
2. **Single Source of Truth for Rules**: Slot state classification (`free | active | hold | service | reserved | offline`) and service-load detection are computed once in the canonical domain layer (or normalized once in `opl_ops_portal/compute_projection.py` when ingesting legacy v1 snapshots).
3. **2D Atomic Usage Preserved**: `userResources[].hostUsage[nodeId]` carries per-node CPU, memory, and GPU usage with no truncation cap, enabling exact slices for both physical hardware groups and overlapping scheduler partitions.
4. **Physical Groups vs. Overlapping Scheduler Partitions**: `hardwareGroups[]` defines mutually exclusive hardware buckets (zero double counting), while `scheduler.partitions[]` models the true N:M scheduler topology (`isSubsetOf`, `nodeIds[]`).
5. **Per-Domain Freshness & Cost Isolation**: `domains.{compute,scheduler,storage}` report independent timestamps and statuses (`ok | degraded | stale | unavailable`). Billing moves to an independent `cost-ledger.v2.json` endpoint (`providers.costLedger`) so slow accounting or external token sync never blocks live compute views.

---

## 2. Canonical JSON Schema (`schemaVersion: 2`)

```json
{
  "schemaVersion": 2,
  "collectorHost": "mgt-ha.example.test",
  "collectedAt": "2026-12-22T05:00:00Z",
  "domains": {
    "compute": { "collectedAt": "2026-12-22T05:00:00Z", "status": "ok", "staleAfterSec": 180, "error": "" },
    "scheduler": { "collectedAt": "2026-12-22T05:00:00Z", "status": "ok", "staleAfterSec": 180, "error": "" },
    "storage": { "collectedAt": "2026-12-22T04:55:00Z", "status": "ok", "staleAfterSec": 1200, "error": "" }
  },
  "scheduler": {
    "kind": "slurm",
    "ok": true,
    "state": "operational",
    "summary": {
      "totalNodes": 12,
      "onlineNodes": 12,
      "allocCores": 320,
      "idleCores": 1216,
      "totalCores": 1536,
      "runningJobs": 42,
      "pendingJobs": 1,
      "preemptibleJobs": 20,
      "userThrottledJobs": 1
    },
    "partitions": [
      {
        "id": "cpu",
        "displayName": "Standard Compute Partition",
        "isDefault": true,
        "isSubsetOf": null,
        "kind": "cpu",
        "nodeIds": ["cpu-bigmem-01", "cpu-bigmem-02", "cpu-std-01", "cpu-std-02"],
        "onlineNodes": 4,
        "totalNodes": 4,
        "allocCores": 128,
        "idleCores": 640,
        "totalCores": 768,
        "runningJobs": 18,
        "pendingJobs": 0,
        "preemptibleJobs": 10
      },
      {
        "id": "cpu-bigmem",
        "displayName": "High-Memory Partition",
        "isDefault": false,
        "isSubsetOf": "cpu",
        "kind": "cpu",
        "nodeIds": ["cpu-bigmem-01", "cpu-bigmem-02"],
        "onlineNodes": 2,
        "totalNodes": 2,
        "allocCores": 64,
        "idleCores": 448,
        "totalCores": 512,
        "runningJobs": 8,
        "pendingJobs": 0,
        "preemptibleJobs": 4
      }
    ],
    "nodes": {
      "cpu-bigmem-01": {
        "partitions": ["cpu", "cpu-bigmem"],
        "state": "mixed",
        "isDrained": false,
        "allocCores": 32,
        "idleCores": 224,
        "totalCores": 256
      }
    }
  },
  "hardwareGroups": [
    {
      "id": "hw-accel",
      "displayName": "Accelerator Pool",
      "kind": "accelerator",
      "nodeIds": ["gpu-node-01", "gpu-node-02"],
      "specSummary": "2 nodes · 16 cards"
    },
    {
      "id": "hw-cpu-bigmem",
      "displayName": "High-Memory CPU Group",
      "kind": "cpu",
      "nodeIds": ["cpu-bigmem-01", "cpu-bigmem-02"],
      "specSummary": "2x 256c / 1 TiB"
    }
  ],
  "nodes": [
    {
      "id": "gpu-node-01",
      "nodeId": "gpu-node-01",
      "hostName": "gpu-node-01",
      "displayName": "gpu-node-01 · 8x GPU (40 GB)",
      "roleLabel": "8x40GB GPU Node",
      "nodeMode": "interactive",
      "ip": "192.0.2.11",
      "ok": true,
      "state": "operational",
      "cpuCoresTotal": 128,
      "cpuUtilPct1m": 28.4,
      "cpuPct": 28.4,
      "load1": 31.2,
      "load5": 29.0,
      "load15": 24.5,
      "memAvailMib": 400000.0,
      "memTotalMib": 512000.0,
      "diskUsedPct": 35.0,
      "uptimeSec": 864000,
      "scheduler": {
        "partitions": ["gpu-standard"],
        "state": "mixed",
        "isDrained": false,
        "allocCores": 16,
        "idleCores": 112,
        "totalCores": 128
      },
      "gpus": [
        {
          "index": 0,
          "name": "Example-GPU-40GB",
          "vendor": "nvidia",
          "state": "hold",
          "utilPct": 1.0,
          "utilPct10mAvg": 1.5,
          "vramUsedMib": 20480.0,
          "vramTotalMib": 40960.0,
          "tempC": 40.0,
          "powerW": 75.0,
          "activeProcs": 1,
          "ownerDetails": [
            {
              "userId": "alice",
              "displayName": "Alice",
              "vramMib": 20480.0,
              "source": "slurm",
              "jobId": "10421"
            }
          ],
          "owners": ["Alice · alice (20.0G)"]
        }
      ],
      "storageVolumes": []
    }
  ],
  "storageVolumes": [
    {
      "id": "vol-pool-primary",
      "mount": "/mnt/pool-primary",
      "sharedKey": "shared:pool-primary",
      "poolRole": "ai_primary",
      "missionTag": "AI & Multimodal Primary Pool",
      "missionSummary": "Dedicated to imaging, multimodal datasets, model weights, and checkpoints. Do not spill unrelated sequencing raw data here.",
      "capacityState": "healthy",
      "readOnly": false,
      "usedGib": 120000.0,
      "totalGib": 500000.0,
      "usedPct": 24.0,
      "shortTitle": "Pool Primary",
      "fullTitle": "Pool Primary (488.3 TiB)",
      "capacityLabel": "488.3 TiB",
      "healthTag": "",
      "onlineNodes": null,
      "totalNodes": null,
      "guidance": "Dedicated to imaging, multimodal datasets, model weights, and checkpoints. Do not spill unrelated sequencing raw data here."
    }
  ],
  "userResources": [
    {
      "userId": "alice",
      "user": "Alice · alice",
      "displayName": "Alice",
      "tier": "internal",
      "isDormant": false,
      "roleTag": "Researcher",
      "cpuCoresUsed": 96.4,
      "memUsedGib": 48.2,
      "aiCardCount": 1,
      "aiVramUsedGib": 20.0,
      "procCount": 32,
      "activeHosts": ["gpu-node-01", "cpu-bigmem-01"],
      "hostUsage": {
        "gpu-node-01": {
          "cpuCores": 16.0,
          "memGib": 12.0,
          "gpuCards": 1,
          "gpuVramMib": 20480.0,
          "procCount": 4,
          "topCommand": "python3",
          "source": "cgroup_v2"
        },
        "cpu-bigmem-01": {
          "cpuCores": 80.4,
          "memGib": 36.2,
          "gpuCards": 0,
          "gpuVramMib": 0.0,
          "procCount": 28,
          "topCommand": "worker",
          "source": "cgroup_v2"
        }
      },
      "storageUsedGib": 4096.0,
      "storageBreakdown": []
    }
  ],
  "foundationServices": []
}
```

### Independent Cost Ledger Contract (`cost-ledger.v2.json`)

Served independently via `providers.costLedger`:

- `schemaVersion`: `2`
- `collectedAt`: ISO-8601 UTC timestamp
- `status`: `"ok" | "degraded" | "stale" | "unavailable"`
- `staleAfterSec`: freshness budget in seconds (recommended `1800`)
- `error`: optional diagnostic message
- `windows`: keyed billing aggregates (`7d`, `month`, `30d`, `all`)
- `users[]`: per-user quota, storage breakdown, and windowed billing totals
- `publicPools[]`: shared public directory & archive pool summaries

### Transition Compatibility Rules

- Producers may continue emitting legacy aliases (`pveHosts` mirroring `nodes`, `gpus[].owners[]`, `localNodes`, `nodeSlurm`) during the migration window.
- Consumers accept unknown fields (open forward compatibility) and fall back cleanly from v2 fields to v1 aliases when talking to older producers.

---

## 3. `opl-ops-portal` Refactoring Blueprint

### What Stays Untouched
- `#overview` KPI cards, `#alerts` Alertmanager deduplication & correlation, `SM-R1` 5-state portal state machine.
- `#infra` 42U rack elevations, switch port wiring, and `/api/public-overview`.
- `SnapshotCache` single-flight TTL, ETag / `304`, gzip, and 0-RTT SSR hydration.

### Planned Changes by Phase

#### Phase 1: Decoupled Providers, Projection Layer & Zero Regex
1. **`opl_ops_portal/config.py` & `opl_ops_portal/collector.py`**:
   - Add optional `providers.costLedger` (`url` / `filePath` / `timeoutSec` / `staleThresholdSec`); fall back seamlessly to embedded `computeStatus.snapshot.cloudCost` if unset.
   - Replace brittle `_LIVE_COMPUTE_USER_KEYS` allowlist filtering with explicit exclusion of heavy non-live fields (`billing`, `storageBreakdown`) so newly added structured fields are never silently dropped.
   - Stop recomputing GPU free/hold rules or parsing owner tokens with regex inside `collector.py`.
2. **New `opl_ops_portal/compute_projection.py`**:
   - Single normalization boundary: upgrades legacy v1 payloads into the canonical v2 internal representation, preserves v2 payloads verbatim, evaluates per-domain staleness (`domains.{compute,scheduler,storage}`), and pre-aggregates `topUsers[]` per node, `hardwareGroup`, and `scheduler.partition` strictly from `hostUsage[nodeId]`.
   - Applies viewer IP masking consistently across both `nodes[]` and legacy `pveHosts[]`.
3. **`web/js/compute-status.js`**:
   - Render directly from `domains`, `scheduler.partitions[]`, `hardwareGroups[]`, `gpus[].state`, `gpus[].ownerDetails[]`, structured `storageVolumes[]` titles, and pre-aggregated `topUsers[]`.
   - Remove `parseNodeSlurmInfo`, `parseSlurmQueueOverview`, client-side GPU hold/idle threshold logic, discipline-word regex rewrites, and hiding CPU usage for users who also hold GPUs on the same node.
   - Render partial-domain staleness badges independently (e.g., stale storage never hides live GPU cards).
4. **`web/js/cost-ledger.js`**:
   - Prefer structured volume labels (`shortTitle`, `fullTitle`, `capacityLabel`, `healthTag`, `onlineNodes`, `totalNodes`) from the payload.
   - Remove any cluster-specific storage mount or hardware regexes so the open-source engine remains 100% deployment-agnostic.

#### Phase 3: Modular View Split
- Split `web/js/compute-status.js` into focused ES modules under `web/js/compute/` (`state.js`, `accel-stage.js`, `cpu-partitions.js`, `storage-panel.js`, `services-strip.js`).
- Split `web/js/cost-ledger.js` into focused ES modules under `web/js/cost/` (`format.js`, `summary-cards.js`, `ledger-table.js`, `export-csv.js`).
- Retire v1 alias fallbacks once all upstream producers emit `schemaVersion: 2`.

---

## 4. Contract Tests & Verification Gates

Add sanitized v2 contract fixtures under `tests/fixtures/` covering:
1. Overlapping scheduler partitions (`cpu` containing `cpu-bigmem`) with exact `hostUsage` slicing.
2. Mixed GPU states (`free`, `active`, `hold`, `service`, `reserved`, `offline`) with `ownerDetails[]`.
3. A user holding both a GPU and CPU workload on the same node (both remain visible).
4. Independent domain degradation (`storage.status = "stale"` while `compute` and `scheduler` stay `"ok"`).
5. Standalone `cost-ledger.v2.json` alongside legacy embedded `cloudCost` fallback.
6. Zero cluster-specific mount/hardware strings in `web/js/`.

Mandatory verification commands:

```bash
npm run check:public   # Zero private domains, LAN IPs, or credentials
npm run check:web      # ES-module syntax & OPL Workbench token parity
npm test               # Full unit & contract test suite
```
