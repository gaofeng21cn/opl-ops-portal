import { formatDurationSince } from "./format.js?v=20261221v5";

const DEFAULT_ALERT_NAMES = {
  NodeDown: "节点离线失联",
  RootFilesystemHigh: "系统根分区空间高水位",
  RootFilesystemCritical: "系统根分区空间严重告警",
  DataFilesystemHigh: "数据分区空间高水位",
  ClockDriftHigh: "节点时钟偏移过大",
  ZfsPoolDegraded: "ZFS 存储池降级",
  ZfsPoolCapacityHigh: "ZFS 存储池容量高水位",
  ZfsPoolErrorsIncreasing: "ZFS 存储池读写校验错误",
  ZfsScrubOverdue: "ZFS 存储池巡检超期",
  IcfsNearFullOsds: "ICFS 存在高水位 OSD",
  IcfsOsdDown: "ICFS 存储 OSD 离线",
  IcfsHealthError: "ICFS 存储集群健康异常",
  IcfsPoolCapacityHigh: "ICFS 存储池容量高水位",
  Icfs1pMountStale: "ICFS #1 共享存储挂载超时",
  Icfs2pMountStale: "ICFS #2 共享存储挂载超时",
  BmcHardwareCritical: "BMC 带外硬件严重告警",
  BmcUnreachable: "BMC 带外管理口不可达",
  SmartDiskUnhealthy: "磁盘健康检查异常",
  DiskTempHigh: "磁盘温度偏高",
  DiskWillFillIn72Hours: "磁盘预计 72 小时内写满",
  GpuOverTemperature: "加速卡温度过高",
  GpuEccUncorrected: "加速卡未纠正 ECC 错误",
  GpuCardCountDrop: "节点加速卡掉卡",
  GpuXidCritical: "GPU 硬件 Xid 严重错误",
  GpuZombieVramAllocation: "加速卡长时间占显存低负载",
  OplArchiveUnitFailed: "冷归档后台服务异常",
  BondLinkDegraded: "网卡聚合链路降级",
  BondLacpChurned: "LACP 链路聚合协商异常",
  CollectorStale: "指标采集器刷新停滞",
  VllmEngineDown: "大模型推理引擎离线",
  VllmQueueBacklog: "大模型推理请求排队积压",
  VllmKvCacheHigh: "大模型推理显存缓存高水位",
  NetworkRxDropSpike: "网卡持续收包丢包",
  NetworkInterfaceErrors: "网卡物理收发错包",
  HostOomKill: "节点触发 OOM 内存强杀",
  HighBlockedProcesses: "节点不可中断阻塞进程过多",
  NfsClientRpcLatencyHigh: "客户端存储 RPC 延迟偏高",
  NfsClientRpcRetransOrTimeout: "客户端存储 RPC 超时重传",
  SlurmctldPrimaryDown: "Slurm 主调度控制器离线",
  SlurmctldBackupDown: "Slurm 备调度控制器离线",
  SlurmdbdDown: "Slurm 记账服务不可用",
  SlurmNodeDownOrDrained: "Slurm 计算节点离线或隔离",
  SlurmJobPendingLong: "Slurm 作业长时间排队",
  CoreServiceProbeDown: "核心基础设施服务探活失败",
  KeepalivedVipChanged: "控制面高可用虚拟 IP 发生切换",
  OpticalRxPowerLow: "光模块接收光功率偏弱",
  OpticalRxPowerCritical: "光模块接收光功率严重劣化",
  IcfsRfilesCollectorStale: "文件数采集器刷新停滞",
  IcfsSmallFileSpikeWarning: "目录小文件暴涨预警",
  IcfsSmallFileSpikeCritical: "目录小文件激增严重告警",
  IcfsMemberFilesRedZone: "目录小文件数量超限红区",
  IcfsPoolProjectsFilesHigh: "存储池项目区文件总数偏高",
  OplNetHubEgressDegraded: "出网主干退化至备用通道",
  OplNetHubSyncStale: "出网路由缓存刷新超期",
};

function normalizeTargetLabel(rawTarget, customTargets = null) {
  if (!rawTarget) return "";
  const str = String(rawTarget);
  if (customTargets && typeof customTargets === "object" && customTargets[str]) {
    return String(customTargets[str]);
  }
  if (str.startsWith("pool:")) {
    const poolKey = str.slice(5);
    if (customTargets && typeof customTargets === "object" && customTargets[poolKey]) {
      return String(customTargets[poolKey]);
    }
    return `存储池 ${poolKey}`;
  }
  if (str.startsWith("gpu:")) return `GPU ${str.slice(4)}`;
  return str;
}

function normalizeAlertText(text) {
  if (!text) return "";
  return String(text)
    .replace(/上报\s+Critical/g, "上报严重故障")
    .replace(/状态=DEGRADED\s*\(health=1\)/g, "处于降级状态")
    .replace(/处于\s+failed\s+状态的/g, "失败状态的")
    .replace(/处于\s+down\s+状态/g, "离线状态");
}

export function resolveAlertDisplayName(alertname, customMap = null) {
  const key = String(alertname || "").trim();
  if (!key) return "集群告警";
  if (customMap && typeof customMap === "object" && customMap[key]) {
    return String(customMap[key]);
  }
  return DEFAULT_ALERT_NAMES[key] || key;
}

export function createAlertsDrawer({ onJumpView }) {
  const root = document.getElementById("alerts-drawer");
  const titleEl = document.getElementById("alerts-drawer-title");
  const subEl = document.getElementById("alerts-drawer-sub");
  const filterBar = document.getElementById("alert-filter-bar");
  const bodyEl = document.getElementById("alerts-drawer-body");
  const toggleBtn = document.getElementById("btn-toggle-drawer");
  const jumpAmBtn = document.getElementById("btn-jump-alertmanager");

  let activeFilter = "all";
  let collapsed = false;
  let userToggled = false;
  let lastPayload = null;
  let configuredSubtitle = "";
  let viewerSubtitle = "";
  let isViewer = false;
  let collapseForViewers = false;
  let serviceImpactSet = new Set();
  let alertNames = {};
  let targetLabels = {};
  let labels = {
    collapse: "收起面板",
    expand: "展开详情",
    empty: "当前筛选条件下无活跃告警",
    all: "全部",
    actionable: "待处置",
    critical: "严重",
    warning: "警告",
    info: "提示",
    known: "已知维保",
    silenced: "已静默",
    deduped: "已合并同源重复",
    jumpAlerts: "告警静默后台",
    sourceDual: "告警与指标双源实时关联",
    sourceAlertmanager: "告警中心实时关联",
    sourcePrometheus: "指标引擎实时关联",
    sourceOffline: "告警源暂未连接",
  };

  function formatSourceText(rawSource) {
    if (!rawSource) return "";
    const s = String(rawSource).trim();
    if (s === "Alertmanager + Prometheus") return labels.sourceDual;
    if (s === "Alertmanager") return labels.sourceAlertmanager;
    if (s === "Prometheus") return labels.sourcePrometheus;
    if (s === "offline") return labels.sourceOffline;
    return s;
  }

  function formatSeverityLabel(sev) {
    const norm = String(sev || "info").toLowerCase();
    if (norm === "critical") return labels.severityCritical || labels.critical || "严重";
    if (norm === "warning") return labels.severityWarning || labels.warning || "警告";
    return labels.severityInfo || labels.info || "提示";
  }

  function hasServiceImpact(items) {
    if (!Array.isArray(items) || serviceImpactSet.size === 0) return false;
    return items.some(
      (it) => it && !it.acknowledged && !it.silenced && !it.inhibited && serviceImpactSet.has(String(it.alertname || "")),
    );
  }

  function configure(alertsCfg = {}, capabilities = {}, options = {}) {
    if (capabilities.nativeAlertDrawer === false) {
      root.hidden = true;
      return;
    }
    isViewer = options.isAdmin === false;
    collapseForViewers = Boolean(alertsCfg.collapseForViewers);
    viewerSubtitle = typeof alertsCfg.viewerSubtitle === "string" ? alertsCfg.viewerSubtitle.trim() : "";
    serviceImpactSet = new Set(
      Array.isArray(alertsCfg.serviceImpactAlerts)
        ? alertsCfg.serviceImpactAlerts.map((a) => String(a || "").trim()).filter(Boolean)
        : [],
    );
    if (alertsCfg.drawerTitle) titleEl.textContent = alertsCfg.drawerTitle;
    configuredSubtitle = alertsCfg.drawerSubtitle || "";
    const initialSub = isViewer && viewerSubtitle ? viewerSubtitle : configuredSubtitle;
    if (initialSub) subEl.textContent = initialSub;
    if (alertsCfg.labels) {
      labels = { ...labels, ...alertsCfg.labels };
    }
    if (alertsCfg.alertNames && typeof alertsCfg.alertNames === "object") {
      alertNames = { ...alertsCfg.alertNames };
    } else {
      alertNames = {};
    }
    if (alertsCfg.targetLabels && typeof alertsCfg.targetLabels === "object") {
      targetLabels = { ...alertsCfg.targetLabels };
    } else {
      targetLabels = {};
    }
    if (alertsCfg.emptyText) {
      labels.empty = alertsCfg.emptyText;
    }
    if (!userToggled) {
      collapsed = Boolean(isViewer && collapseForViewers);
    }
    jumpAmBtn.textContent = labels.jumpAlerts;
    jumpAmBtn.hidden = options.canJumpAlertmanager === false;
    syncCollapseUi();
  }

  function syncCollapseUi() {
    root.classList.toggle("is-collapsed", collapsed);
    toggleBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    toggleBtn.textContent = collapsed ? labels.expand : labels.collapse;
  }

  toggleBtn.addEventListener("click", () => {
    collapsed = !collapsed;
    userToggled = true;
    syncCollapseUi();
  });

  jumpAmBtn.addEventListener("click", () => {
    if (onJumpView) onJumpView("alerts");
  });

  function expandAndFocus(filter = null) {
    if (root.hidden) {
      if (onJumpView) onJumpView("alerts");
      return;
    }
    if (filter) activeFilter = filter;
    collapsed = false;
    userToggled = true;
    syncCollapseUi();
    if (lastPayload) render(lastPayload, true);
    root.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function matchesFilter(item) {
    const isKnownOrSilenced = Boolean(item.acknowledged || item.silenced || item.inhibited);
    if (activeFilter === "actionable") return !isKnownOrSilenced;
    if (activeFilter === "critical") return item.severity === "critical";
    if (activeFilter === "warning") return item.severity === "warning";
    if (activeFilter === "known") return isKnownOrSilenced;
    return true;
  }

  function renderFilterButtons(items, counts) {
    const defs = [
      { id: "all", text: `${labels.all} (${items.length})` },
      { id: "actionable", text: `${labels.actionable} (${counts.actionable})` },
      { id: "critical", text: `${labels.critical} (${counts.critical})` },
      { id: "warning", text: `${labels.warning} (${counts.warning})` },
      { id: "known", text: `${labels.known} (${counts.acknowledged})` },
    ];
    filterBar.textContent = "";
    for (const d of defs) {
      if (d.id !== "all" && d.text.endsWith("(0)") && activeFilter !== d.id) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `alert-filter-btn${activeFilter === d.id ? " is-active" : ""}`;
      btn.textContent = d.text;
      btn.addEventListener("click", () => {
        activeFilter = d.id;
        collapsed = false;
        syncCollapseUi();
        if (lastPayload) render(lastPayload, true);
      });
      filterBar.appendChild(btn);
    }
  }

  function render(alertsPayload, enabled = true) {
    lastPayload = alertsPayload;
    if (!enabled || !alertsPayload) {
      root.hidden = true;
      return;
    }
    const items = Array.isArray(alertsPayload.alerts) ? alertsPayload.alerts : [];
    const counts = alertsPayload.counts || {
      total: items.length,
      rawTotal: items.length,
      actionable: items.length,
      critical: 0,
      warning: 0,
      acknowledged: 0,
      deduped: 0,
    };

    if (items.length === 0) {
      root.hidden = true;
      return;
    }

    root.hidden = false;
    const serviceImpact = hasServiceImpact(items);
    if (!userToggled) {
      collapsed = Boolean(isViewer && collapseForViewers && !serviceImpact);
      syncCollapseUi();
    }

    const subtitleParts = [];
    if (isViewer && viewerSubtitle && !serviceImpact) {
      subtitleParts.push(viewerSubtitle);
    } else {
      if (counts.deduped > 0) {
        subtitleParts.push(`${labels.deduped} ${counts.deduped} 条（原始 ${counts.rawTotal} 条）`);
      }
      if (configuredSubtitle) {
        subtitleParts.push(configuredSubtitle);
      } else if (alertsPayload.source) {
        subtitleParts.push(formatSourceText(alertsPayload.source));
      }
    }
    if (subtitleParts.length > 0) {
      subEl.textContent = subtitleParts.join(" · ");
    }

    renderFilterButtons(items, counts);

    const filtered = items.filter(matchesFilter);
    bodyEl.textContent = "";

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "alert-empty";
      empty.textContent = labels.empty;
      bodyEl.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const isAcked = Boolean(item.acknowledged || item.silenced || item.inhibited);
      const row = document.createElement("div");
      row.className = `alert-row is-${item.severity || "warning"}${isAcked ? " is-acked" : ""}`;

      const sevBadge = document.createElement("span");
      const sevClass = item.severity === "critical" ? "badge-bad" : item.severity === "warning" ? "badge-warn" : "badge-neutral";
      sevBadge.className = `badge ${sevClass}`;
      sevBadge.textContent = formatSeverityLabel(item.severity);
      row.appendChild(sevBadge);

      const main = document.createElement("div");
      main.className = "alert-row__main";

      const top = document.createElement("div");
      top.className = "alert-row__top";

      const nameEl = document.createElement("span");
      nameEl.className = "alert-row__name";
      const displayName = resolveAlertDisplayName(item.alertname, alertNames);
      nameEl.textContent = displayName;
      if (item.alertname && displayName !== item.alertname) {
        nameEl.title = item.alertname;
      }
      top.appendChild(nameEl);

      if (item.node) {
        const nodeEl = document.createElement("code");
        nodeEl.className = "alert-row__node";
        nodeEl.textContent = item.node;
        top.appendChild(nodeEl);
      }

      if (item.target) {
        const targetEl = document.createElement("code");
        targetEl.className = "alert-row__node";
        targetEl.textContent = normalizeTargetLabel(item.target, targetLabels);
        top.appendChild(targetEl);
      }

      if (item.silenced) {
        const sBadge = document.createElement("span");
        sBadge.className = "badge badge-neutral";
        sBadge.textContent = labels.silenced;
        top.appendChild(sBadge);
      }

      if (item.knownIssue?.badge) {
        const kBadge = document.createElement("span");
        kBadge.className = "badge badge-accent";
        kBadge.textContent = item.knownIssue.badge;
        top.appendChild(kBadge);
      }

      if (Array.isArray(item.mergedAlerts) && item.mergedAlerts.length > 0) {
        const dBadge = document.createElement("span");
        dBadge.className = "badge badge-neutral";
        dBadge.textContent = `+${item.mergedAlerts.length} 关联同源`;
        dBadge.title = item.mergedAlerts.join(", ");
        top.appendChild(dBadge);
      }

      main.appendChild(top);

      const sumEl = document.createElement("div");
      sumEl.className = "alert-row__summary";
      const cleanSummary = normalizeAlertText(item.summary || "");
      const cleanDesc = normalizeAlertText(item.description || "");
      sumEl.textContent = cleanDesc
        ? `${cleanSummary} — ${cleanDesc}`
        : cleanSummary;
      main.appendChild(sumEl);

      if (item.knownIssue?.note) {
        const knownLine = document.createElement("div");
        knownLine.className = "alert-row__known";
        knownLine.textContent = item.knownIssue.docPath
          ? `${item.knownIssue.note}（台账：${item.knownIssue.docPath}）`
          : item.knownIssue.note;
        main.appendChild(knownLine);
      }

      row.appendChild(main);

      const meta = document.createElement("div");
      meta.className = "alert-row__meta";
      const dur = formatDurationSince(item.activeAt);
      if (dur) {
        const durEl = document.createElement("span");
        durEl.textContent = dur;
        meta.appendChild(durEl);
      }
      row.appendChild(meta);
      bodyEl.appendChild(row);
    }
  }

  return {
    configure,
    render,
    expandAndFocus,
  };
}
