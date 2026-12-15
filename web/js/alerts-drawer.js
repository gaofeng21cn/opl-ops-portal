import { formatDurationSince } from "./format.js";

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
  let labels = {
    collapse: "收起",
    expand: "展开",
    empty: "当前无活跃告警",
    all: "全部",
    actionable: "待处置",
    critical: "Critical",
    warning: "Warning",
    known: "已知维保/静默",
    silenced: "已静默",
    deduped: "合并重复信号",
    jumpAlerts: "告警中心",
  };

  function configure(alertsCfg = {}, capabilities = {}, options = {}) {
    if (!capabilities.nativeAlertDrawer) {
      root.hidden = true;
      return;
    }
    if (alertsCfg.drawerTitle) titleEl.textContent = alertsCfg.drawerTitle;
    if (alertsCfg.drawerSubtitle) subEl.textContent = alertsCfg.drawerSubtitle;
    if (alertsCfg.labels) {
      labels = { ...labels, ...alertsCfg.labels };
    }
    if (alertsCfg.emptyText) {
      labels.empty = alertsCfg.emptyText;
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
    if (!userToggled) {
      collapsed = false;
      syncCollapseUi();
    }

    const subtitleParts = [];
    if (counts.deduped > 0) {
      subtitleParts.push(`${labels.deduped} -${counts.deduped}（原始 ${counts.rawTotal} 条）`);
    }
    if (alertsPayload.source) {
      subtitleParts.push(alertsPayload.source);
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
      sevBadge.textContent = (item.severity || "info").toUpperCase();
      row.appendChild(sevBadge);

      const main = document.createElement("div");
      main.className = "alert-row__main";

      const top = document.createElement("div");
      top.className = "alert-row__top";

      const nameEl = document.createElement("span");
      nameEl.className = "alert-row__name";
      nameEl.textContent = item.alertname || "Alert";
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
        targetEl.textContent = item.target;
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
      sumEl.textContent = item.description
        ? `${item.summary || ""} — ${item.description}`
        : item.summary || "";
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
