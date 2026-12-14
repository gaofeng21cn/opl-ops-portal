#!/usr/bin/env node
/**
 * Turnkey initializer for OPL Ops Portal (`npm run init -- --parent "My Lab" --product "Ops"`).
 * Generates `config/portal.config.json` from `config/portal.example.json` (or seeds defaults via `--seed`).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const examplePath = path.join(rootDir, "config", "portal.example.json");
const defaultOutPath = path.join(rootDir, "config", "portal.config.json");
const loopback = "127.0.0.1";

const DEFAULT_TEMPLATE = {
  brand: {
    parentName: "OPL",
    productName: "Ops Console",
    pageTitle: "OPL · Ops Console",
    homeView: "overview",
    externalAction: {
      label: "Status Page",
      url: "https://status.example.test",
      title: "Open external status dashboard",
    },
    footerNote:
      "Local tunnel and portal hub managed via background daemon; embedded dashboards support read-only viewer mode.",
    footerLink: {
      label: "Open Compute Status Overview",
      url: "https://status.example.test",
    },
  },
  switcher: {
    caption: "OPL · Operations Matrix",
    footerLink: {
      label: "Status · status.example.test",
      url: "https://status.example.test",
    },
    footerMeta: `Local ${loopback}:8080`,
    items: [
      { id: "sw-overview", name: "Ops Console", desc: "Unified storage & alerts", icon: "grid", jumpView: "overview" },
      { id: "sw-status", name: "Service Status", desc: "Compute & GPU board", icon: "activity", url: "https://status.example.test" },
      { id: "sw-metrics", name: "Storage Metrics", desc: "Pool throughput & IOPS", icon: "database", jumpView: "storage" },
      { id: "sw-alerts", name: "Alert Center", desc: "Active rules & silences", icon: "bell", jumpView: "alerts" },
    ],
  },
  providers: {
    prometheus: { enabled: true, baseUrl: `http://${loopback}:9090`, timeoutSec: 2.5 },
    alertmanager: { enabled: true, baseUrl: `http://${loopback}:9093`, timeoutSec: 2.5 },
  },
  upstreams: {
    grafana: { label: "Grafana", host: loopback, port: 3000, timeoutSec: 0.4, required: true },
    prometheus: { label: "Prometheus", host: loopback, port: 9090, timeoutSec: 0.4, required: true },
    alertmanager: { label: "Alertmanager", host: loopback, port: 9093, timeoutSec: 0.4, required: true },
  },
  banner: {
    pollIntervalMs: 15000,
    onlineNodesQuery: 'count(up{job="node_exporter"} == 1)',
    totalNodesQuery: 'count(up{job="node_exporter"})',
    fallbackTotalNodes: null,
    operationalTitle: "All cluster channels and telemetry healthy",
    subtitle: "Real-time storage throughput, hardware telemetry, and active alert triage via local tunnel",
    outageTitle: "Upstream tunnel reconnecting",
    partialTunnelTitle: "Partial tunnel degradation ({downList})",
    disconnectTitle: "Local portal hub connection lost",
    labels: {
      tunnel: "Tunnel",
      tunnelUp: "Connected",
      tunnelPartial: "Partial",
      tunnelDown: "Reconnecting",
      tunnelLost: "Disconnected",
      nodes: "Online Nodes",
      alerts: "Active Alerts",
      updated: "Updated",
    },
  },
  alerts: {
    drawerTitle: "Active Cluster Alerts",
    drawerSubtitle: "Live correlation across Prometheus & Alertmanager",
    emptyText: "No active cluster alerts firing.",
    dedupeRules: [
      {
        id: "zfs-mount-vs-pool",
        primaryAlert: "ZfsPoolCapacityHigh",
        duplicateAlert: "DataFilesystemHigh",
        matchLabels: ["node"],
        primaryKeyLabel: "pool",
        duplicateKeyLabel: "device",
        note: "Collapsed duplicate filesystem mountpoint alert for the same ZFS pool",
      },
    ],
    knownIssues: [
      {
        id: "example-disk-rma",
        match: { alertname: "SmartDiskUnhealthy", node: "storage-01" },
        category: "rma",
        badge: "RMA Scheduled",
        note: "Replacement drive scheduled under hardware warranty ticket.",
        ack: true,
      },
    ],
  },
  kpiSection: {
    title: "Real-Time Storage & Network Throughput",
    meta: "15s auto-refresh · Prometheus 2m rate aggregation",
    cards: [
      {
        id: "pool-primary",
        title: "Primary Storage Pool",
        badge: "bond0 aggregate",
        headline: { mode: "sum_rw", unit: "bps" },
        capacity: {
          label: "Capacity",
          query: "avg(opl_zfs_pool_capacity_ratio)",
          unit: "ratio_percent",
          warnPct: 80,
          dangerPct: 90,
        },
        rwSplit: {
          readLabel: "Read",
          readQuery: "sum(rate(node_disk_read_bytes_total[2m]))",
          writeLabel: "Write",
          writeQuery: "sum(rate(node_disk_written_bytes_total[2m]))",
          unit: "bps",
        },
        pills: [
          {
            id: "iops",
            label: "IOPS",
            dot: "net",
            query: "sum(rate(node_disk_reads_completed_total[2m]) + rate(node_disk_writes_completed_total[2m]))",
            unit: "iops",
          },
        ],
        primaryAction: { label: "Open Metrics", jumpView: "storage" },
        secondaryAction: { label: "Grafana", url: `http://${loopback}:3000` },
      },
    ],
  },
  views: [
    { id: "overview", navLabel: "Overview", kind: "native" },
    {
      id: "storage",
      navLabel: "Storage",
      kind: "iframe",
      title: "Storage Throughput Dashboard",
      upstream: "grafana",
      urlTemplate: `http://${loopback}:3000/?orgId=1&theme={theme}`,
      externalUrlTemplate: `http://${loopback}:3000/?orgId=1&theme={theme}`,
      themeSync: "url",
    },
    {
      id: "prometheus",
      navLabel: "Prometheus",
      kind: "iframe",
      title: "Prometheus Query Console",
      upstream: "prometheus",
      urlTemplate: `http://${loopback}:9090/graph`,
      externalUrlTemplate: `http://${loopback}:9090/graph`,
      themeSync: "none",
    },
    {
      id: "alerts",
      navLabel: "Alerts",
      kind: "iframe",
      title: "Alertmanager",
      upstream: "alertmanager",
      urlTemplate: `http://${loopback}:9093`,
      externalUrlTemplate: `http://${loopback}:9093`,
      themeSync: "none",
      showAlertBadge: true,
    },
  ],
  serviceSection: {
    title: "Operations & Observability Services",
    meta: "Single-entry workspace · embedded or standalone window",
    cards: [
      {
        id: "svc-grafana",
        title: "Grafana Dashboards",
        icon: "database",
        upstream: "grafana",
        description: "Real-time storage throughput, IOPS, latency, and node health dashboards.",
        primaryAction: { label: "Open Inline", jumpView: "storage" },
        secondaryAction: { label: ":3000", url: `http://${loopback}:3000` },
      },
      {
        id: "svc-prometheus",
        title: "Prometheus PromQL Console",
        icon: "terminal",
        upstream: "prometheus",
        description: "Ad-hoc PromQL queries across network, disk, filesystem, and hardware collectors.",
        primaryAction: { label: "Open Inline", jumpView: "prometheus" },
        secondaryAction: { label: ":9090", url: `http://${loopback}:9090/graph` },
      },
      {
        id: "svc-alertmanager",
        title: "Alertmanager Center",
        icon: "bell",
        upstream: "alertmanager",
        description: "Inspect grouped firing alerts, inhibition trees, and maintenance silences.",
        primaryAction: { label: "Open Inline", jumpView: "alerts" },
        secondaryAction: { label: ":9093", url: `http://${loopback}:9093` },
      },
    ],
  },
};

function parseArgs(argv) {
  const opts = {
    seed: false,
    parent: null,
    product: null,
    prom: null,
    alertmanager: null,
    grafanaPort: null,
    statusUrl: null,
    out: defaultOutPath,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === "--seed") {
      opts.seed = true;
    } else if (a === "--parent" && next) {
      opts.parent = next;
      i += 1;
    } else if (a === "--product" && next) {
      opts.product = next;
      i += 1;
    } else if (a === "--prom" && next) {
      opts.prom = next;
      i += 1;
    } else if (a === "--alertmanager" && next) {
      opts.alertmanager = next;
      i += 1;
    } else if (a === "--grafana-port" && next) {
      opts.grafanaPort = Number.parseInt(next, 10);
      i += 1;
    } else if (a === "--status-url" && next) {
      opts.statusUrl = next;
      i += 1;
    } else if (a === "--out" && next) {
      opts.out = path.resolve(process.cwd(), next);
      i += 1;
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
fs.mkdirSync(path.dirname(examplePath), { recursive: true });

if (opts.seed || !fs.existsSync(examplePath)) {
  fs.writeFileSync(examplePath, `${JSON.stringify(DEFAULT_TEMPLATE, null, 2)}\n`, "utf8");
}

const tpl = JSON.parse(fs.readFileSync(examplePath, "utf8"));

if (opts.parent) tpl.brand.parentName = opts.parent;
if (opts.product) tpl.brand.productName = opts.product;
tpl.brand.pageTitle = `${tpl.brand.parentName} · ${tpl.brand.productName}`;

if (opts.statusUrl) {
  if (tpl.brand.externalAction) tpl.brand.externalAction.url = opts.statusUrl;
  if (tpl.brand.footerLink) tpl.brand.footerLink.url = opts.statusUrl;
  if (tpl.switcher?.footerLink) tpl.switcher.footerLink.url = opts.statusUrl;
}
if (opts.prom) tpl.providers.prometheus.baseUrl = opts.prom;
if (opts.alertmanager) tpl.providers.alertmanager.baseUrl = opts.alertmanager;
if (Number.isInteger(opts.grafanaPort) && opts.grafanaPort > 0 && tpl.upstreams?.grafana) {
  tpl.upstreams.grafana.port = opts.grafanaPort;
}

fs.mkdirSync(path.dirname(opts.out), { recursive: true });
fs.writeFileSync(opts.out, `${JSON.stringify(tpl, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ ok: true, written: opts.out, example: examplePath, brand: tpl.brand }));
