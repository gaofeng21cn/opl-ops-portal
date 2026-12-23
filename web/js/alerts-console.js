import { resolveAlertDisplayName } from "./alerts-drawer.js?v=20261224v14";
import { formatDurationSince } from "./format.js?v=20261224v14";
import { formatRelativeRemaining } from "./metrics/formatters.js?v=20261224v14";

const DURATION_PRESETS = [
  { label: "2 小时", sec: 7200 },
  { label: "12 小时", sec: 43200 },
  { label: "24 小时", sec: 86400 },
  { label: "3 天", sec: 3 * 86400 },
  { label: "7 天", sec: 7 * 86400 },
  { label: "30 天", sec: 30 * 86400 },
];

const PREFERRED_SILENCE_LABELS = ["alertname", "node", "pool", "device", "mountpoint", "iface", "service"];

function toLocalDatetimeInput(ms) {
  const dt = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export function createAlertsConsoleView({ onSilencesChanged }) {
  const root = document.getElementById("view-alerts");
  let alertNames = {};
  let currentUser = "admin";
  let alertsPayload = null;
  let silencesList = [];
  let activeTab = "alerts";
  let activeFilter = "all";
  let silenceStateFilter = "active";
  let searchQuery = "";
  let toastTimer = null;

  let matchersBox = null;
  let endsAtInput = null;
  let createdByInput = null;
  let commentInput = null;
  let dialogError = null;
  let submitBtn = null;

  const dialog = document.createElement("dialog");
  dialog.className = "obs-dialog";
  dialog.setAttribute("closedby", "any");
  dialog.setAttribute("aria-labelledby", "obs-silence-dialog-title");
  buildSilenceDialog();

  // Safari fallback for closedby="any" light dismiss (Modern Web Guidance)
  if (typeof HTMLDialogElement !== "undefined" && !("closedBy" in HTMLDialogElement.prototype)) {
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutside(e);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    });
  }

  function showToast(msg, kind = "ok") {
    const existing = root.querySelector(".obs-toast");
    if (existing) existing.remove();
    if (toastTimer) clearTimeout(toastTimer);
    const el = document.createElement("div");
    el.className = `obs-toast is-${kind}`;
    el.setAttribute("role", "status");
    el.textContent = msg;
    root.appendChild(el);
    toastTimer = setTimeout(() => el.remove(), 3400);
  }

  function addMatcherRow(initial = {}) {
    const row = document.createElement("div");
    row.className = "obs-matcher-row";

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "obs-input";
    nameInput.placeholder = "标签名 (如 node)";
    nameInput.value = initial.name || "";
    nameInput.required = true;

    const opSelect = document.createElement("select");
    opSelect.className = "obs-select";
    for (const [val, text] of [
      ["eq", "="],
      ["neq", "!="],
      ["re", "=~"],
      ["nre", "!~"],
    ]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = text;
      opSelect.appendChild(opt);
    }
    if (initial.isRegex && !initial.isEqual) opSelect.value = "nre";
    else if (initial.isRegex) opSelect.value = "re";
    else if (initial.isEqual === false) opSelect.value = "neq";
    else opSelect.value = "eq";

    const valInput = document.createElement("input");
    valInput.type = "text";
    valInput.className = "obs-input";
    valInput.placeholder = "匹配值";
    valInput.value = initial.value || "";

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-ghost btn-sm";
    delBtn.textContent = "移除";
    delBtn.addEventListener("click", () => {
      if (matchersBox.children.length > 1) row.remove();
    });

    row.append(nameInput, opSelect, valInput, delBtn);
    matchersBox.appendChild(row);
  }

  function buildSilenceDialog() {
    dialog.textContent = "";
    const form = document.createElement("form");
    form.addEventListener("submit", handleCreateSilence);

    const head = document.createElement("div");
    head.className = "obs-dialog__head";
    const title = document.createElement("h1");
    title.id = "obs-silence-dialog-title";
    title.className = "obs-dialog__title";
    title.textContent = "创建告警静默规则";
    const closeX = document.createElement("button");
    closeX.type = "button";
    closeX.className = "btn btn-ghost btn-sm";
    closeX.textContent = "关闭";
    closeX.addEventListener("click", () => dialog.close());
    head.append(title, closeX);

    const body = document.createElement("div");
    body.className = "obs-dialog__body";

    dialogError = document.createElement("div");
    dialogError.className = "obs-error";
    dialogError.hidden = true;
    body.appendChild(dialogError);

    // Matchers section
    const mField = document.createElement("div");
    mField.className = "obs-field";
    const mHead = document.createElement("div");
    mHead.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;";
    const mLbl = document.createElement("span");
    mLbl.className = "obs-field__label";
    mLbl.textContent = "标签匹配条件 (全部满足时静默)";
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "btn btn-sm";
    addBtn.textContent = "+ 添加条件";
    addBtn.addEventListener("click", () => addMatcherRow());
    mHead.append(mLbl, addBtn);
    matchersBox = document.createElement("div");
    matchersBox.className = "obs-matcher-list";
    mField.append(mHead, matchersBox);
    body.appendChild(mField);

    // Duration presets
    const dField = document.createElement("div");
    dField.className = "obs-field";
    const dLbl = document.createElement("span");
    dLbl.className = "obs-field__label";
    dLbl.textContent = "静默时长与到期时间";
    const pills = document.createElement("div");
    pills.className = "obs-duration-pills";
    for (const p of DURATION_PRESETS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "obs-jump-pill";
      btn.textContent = p.label;
      btn.addEventListener("click", () => {
        endsAtInput.value = toLocalDatetimeInput(Date.now() + p.sec * 1000);
      });
      pills.appendChild(btn);
    }
    endsAtInput = document.createElement("input");
    endsAtInput.type = "datetime-local";
    endsAtInput.className = "obs-input";
    endsAtInput.required = true;
    dField.append(dLbl, pills, endsAtInput);
    body.appendChild(dField);

    // Creator
    const cField = document.createElement("div");
    cField.className = "obs-field";
    const cLbl = document.createElement("span");
    cLbl.className = "obs-field__label";
    cLbl.textContent = "操作人";
    createdByInput = document.createElement("input");
    createdByInput.type = "text";
    createdByInput.className = "obs-input";
    createdByInput.required = true;
    cField.append(cLbl, createdByInput);
    body.appendChild(cField);

    // Comment
    const cmField = document.createElement("div");
    cmField.className = "obs-field";
    const cmLbl = document.createElement("span");
    cmLbl.className = "obs-field__label";
    cmLbl.textContent = "静默原因 / 维保单号";
    commentInput = document.createElement("textarea");
    commentInput.className = "obs-textarea";
    commentInput.rows = 2;
    commentInput.placeholder = "例如：已登记 RMA 换盘，等待供应商上门维护";
    commentInput.required = true;
    cmField.append(cmLbl, commentInput);
    body.appendChild(cmField);

    const foot = document.createElement("div");
    foot.className = "obs-dialog__foot";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn";
    cancelBtn.textContent = "取消";
    cancelBtn.addEventListener("click", () => dialog.close());
    submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.className = "btn btn-primary";
    submitBtn.textContent = "确认创建静默";
    foot.append(cancelBtn, submitBtn);

    form.append(head, body, foot);
    dialog.appendChild(form);
    dialog.addEventListener("close", () => {
      dialog.returnValue = "";
    });
  }

  function openSilenceDialog(prefillMatchers = [], defaultComment = "") {
    dialogError.hidden = true;
    dialogError.textContent = "";
    matchersBox.textContent = "";
    const seed = prefillMatchers.length > 0 ? prefillMatchers : [{ name: "alertname", value: "", isEqual: true, isRegex: false }];
    for (const m of seed) addMatcherRow(m);
    endsAtInput.value = toLocalDatetimeInput(Date.now() + 24 * 3600 * 1000);
    createdByInput.value = currentUser || "admin";
    commentInput.value = defaultComment || "";
    if (!dialog.isConnected) root.appendChild(dialog);
    dialog.showModal();
    commentInput.focus();
  }

  async function handleCreateSilence(e) {
    e.preventDefault();
    dialogError.hidden = true;
    const matchers = [];
    for (const row of matchersBox.querySelectorAll(".obs-matcher-row")) {
      const name = row.querySelector('input[type="text"]')?.value?.trim() || "";
      const op = row.querySelector("select")?.value || "eq";
      const val = row.querySelectorAll('input[type="text"]')[1]?.value || "";
      if (!name) continue;
      matchers.push({
        name,
        value: val,
        isRegex: op === "re" || op === "nre",
        isEqual: op === "eq" || op === "re",
      });
    }
    if (matchers.length === 0) {
      dialogError.textContent = "请至少填写一条有效匹配条件。";
      dialogError.hidden = false;
      return;
    }
    const endMs = Date.parse(endsAtInput.value);
    if (!Number.isFinite(endMs) || endMs <= Date.now() + 30000) {
      dialogError.textContent = "请选择晚于当前时间的静默到期时间。";
      dialogError.hidden = false;
      return;
    }
    const comment = commentInput.value.trim();
    if (!comment) {
      dialogError.textContent = "请填写静默原因或维保说明。";
      dialogError.hidden = false;
      return;
    }

    submitBtn.disabled = true;
    try {
      const res = await fetch("api/silences", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OPL-Action": "1",
        },
        body: JSON.stringify({
          matchers,
          startsAt: new Date().toISOString(),
          endsAt: new Date(endMs).toISOString(),
          createdBy: createdByInput.value.trim() || currentUser || "admin",
          comment,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      dialog.close("created");
      showToast("已创建静默规则", "ok");
      if (onSilencesChanged) await onSilencesChanged();
    } catch (err) {
      dialogError.textContent = `创建失败：${err.message || err}`;
      dialogError.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  }

  async function expireSilence(silenceId, btn) {
    if (!silenceId) return;
    if (btn.dataset.confirm !== "1") {
      btn.dataset.confirm = "1";
      btn.textContent = "再次点击确认解除";
      btn.classList.add("btn-primary");
      setTimeout(() => {
        if (btn.isConnected && btn.dataset.confirm === "1") {
          btn.dataset.confirm = "";
          btn.textContent = "提前解除";
          btn.classList.remove("btn-primary");
        }
      }, 4000);
      return;
    }
    btn.disabled = true;
    try {
      const res = await fetch(`api/silences/${encodeURIComponent(silenceId)}`, {
        method: "DELETE",
        headers: { "X-OPL-Action": "1" },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      showToast("已解除该静默规则", "ok");
      if (onSilencesChanged) await onSilencesChanged();
    } catch (err) {
      showToast(`解除失败：${err.message || err}`, "error");
      btn.disabled = false;
    }
  }

  function filterAlerts(items) {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const isAcked = Boolean(item.acknowledged || item.silenced || item.inhibited);
      if (activeFilter === "actionable" && isAcked) return false;
      if (activeFilter === "critical" && item.severity !== "critical") return false;
      if (activeFilter === "warning" && item.severity !== "warning") return false;
      if (activeFilter === "known" && !item.knownIssue) return false;
      if (activeFilter === "silenced" && !item.silenced) return false;
      if (!q) return true;
      const hay = [
        item.alertname,
        resolveAlertDisplayName(item.alertname, alertNames),
        item.node,
        item.target,
        item.summary,
        item.description,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  function renderAlertsList(container, items) {
    const filtered = filterAlerts(items);
    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "obs-empty";
      empty.textContent = "当前筛选条件下没有匹配的活跃告警。";
      container.appendChild(empty);
      return;
    }

    const list = document.createElement("div");
    list.className = "obs-item-list";

    for (const item of filtered) {
      const sev = String(item.severity || "info").toLowerCase();
      const isAcked = Boolean(item.acknowledged || item.silenced || item.inhibited);
      const card = document.createElement("article");
      card.className = `obs-alert-card is-${sev}${isAcked ? " is-acked" : ""}`;

      const top = document.createElement("div");
      top.className = "obs-alert-card__top";

      const titleLine = document.createElement("div");
      titleLine.className = "obs-alert-card__title-line";
      const sevBadge = document.createElement("span");
      sevBadge.className = `obs-badge ${sev === "critical" ? "obs-badge--danger" : sev === "warning" ? "obs-badge--warn" : "obs-badge--accent"}`;
      sevBadge.textContent = sev === "critical" ? "严重" : sev === "warning" ? "警告" : "提示";
      const h = document.createElement("h3");
      h.className = "obs-alert-card__title";
      h.textContent = `${resolveAlertDisplayName(item.alertname, alertNames)}${item.node ? ` · ${item.node}` : ""}`;
      titleLine.append(sevBadge, h);

      if (item.silenced) {
        const sb = document.createElement("span");
        sb.className = "obs-badge obs-badge--accent";
        sb.textContent = "已静默";
        titleLine.appendChild(sb);
      }
      if (item.knownIssue?.badge) {
        const kb = document.createElement("span");
        kb.className = "obs-badge";
        kb.textContent = item.knownIssue.badge;
        titleLine.appendChild(kb);
      }
      if (item.activeAt) {
        const dur = document.createElement("span");
        dur.className = "obs-stat__sub";
        dur.textContent = `持续 ${formatDurationSince(item.activeAt)}`;
        titleLine.appendChild(dur);
      }

      const actions = document.createElement("div");
      actions.className = "obs-alert-card__actions";
      const silenceBtn = document.createElement("button");
      silenceBtn.type = "button";
      silenceBtn.className = "btn btn-sm";
      silenceBtn.textContent = "一键静默";
      silenceBtn.addEventListener("click", () => {
        const labels = item.labels || {};
        const matchers = [];
        for (const k of PREFERRED_SILENCE_LABELS) {
          if (labels[k]) {
            matchers.push({ name: k, value: String(labels[k]), isEqual: true, isRegex: false });
          }
        }
        if (matchers.length === 0 && item.alertname) {
          matchers.push({ name: "alertname", value: item.alertname, isEqual: true, isRegex: false });
        }
        openSilenceDialog(matchers, item.knownIssue?.note || "");
      });
      actions.appendChild(silenceBtn);
      top.append(titleLine, actions);
      card.appendChild(top);

      if (item.summary || item.description) {
        const desc = document.createElement("p");
        desc.className = "obs-alert-card__desc";
        desc.textContent = item.summary || item.description;
        card.appendChild(desc);
      }
      if (item.knownIssue?.note) {
        const kn = document.createElement("p");
        kn.className = "obs-stat__sub";
        kn.textContent = `维保备注：${item.knownIssue.note}`;
        card.appendChild(kn);
      }

      const labelsWrap = document.createElement("div");
      labelsWrap.className = "obs-alert-card__labels";
      for (const [k, v] of Object.entries(item.labels || {})) {
        const chip = document.createElement("span");
        chip.className = "obs-matcher-chip";
        chip.textContent = `${k}=${v}`;
        labelsWrap.appendChild(chip);
      }
      card.appendChild(labelsWrap);
      list.appendChild(card);
    }

    container.appendChild(list);
  }

  function renderSilencesList(container) {
    const q = searchQuery.trim().toLowerCase();
    const filtered = silencesList.filter((s) => {
      const st = String(s.status?.state || "expired");
      if (silenceStateFilter !== "all" && st !== silenceStateFilter) return false;
      if (!q) return true;
      const hay = [
        s.comment,
        s.createdBy,
        ...(s.matchers || []).map((m) => `${m.name}${m.value}`),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "obs-empty";
      empty.textContent = "当前状态下暂无静默规则。";
      container.appendChild(empty);
      return;
    }

    const list = document.createElement("div");
    list.className = "obs-item-list";

    for (const s of filtered) {
      const state = String(s.status?.state || "expired");
      const card = document.createElement("article");
      card.className = `obs-alert-card is-${state === "active" ? "info" : "warning"}${state === "expired" ? " is-acked" : ""}`;

      const top = document.createElement("div");
      top.className = "obs-alert-card__top";
      const tl = document.createElement("div");
      tl.className = "obs-alert-card__title-line";
      const stBadge = document.createElement("span");
      stBadge.className = `obs-badge ${state === "active" ? "obs-badge--accent" : state === "pending" ? "obs-badge--warn" : ""}`;
      stBadge.textContent = state === "active" ? "生效中" : state === "pending" ? "待生效" : "已过期";
      const title = document.createElement("h3");
      title.className = "obs-alert-card__title";
      title.textContent = s.comment || "未填写备注";
      const meta = document.createElement("span");
      meta.className = "obs-stat__sub";
      meta.textContent = `${s.createdBy || "--"} · ${formatRelativeRemaining(s.endsAt)}`;
      tl.append(stBadge, title, meta);

      const actions = document.createElement("div");
      actions.className = "obs-alert-card__actions";
      if (state === "active" || state === "pending") {
        const expBtn = document.createElement("button");
        expBtn.type = "button";
        expBtn.className = "btn btn-sm";
        expBtn.textContent = "提前解除";
        expBtn.addEventListener("click", () => expireSilence(s.id, expBtn));
        actions.appendChild(expBtn);
      }
      top.append(tl, actions);
      card.appendChild(top);

      const mWrap = document.createElement("div");
      mWrap.className = "obs-alert-card__labels";
      for (const m of s.matchers || []) {
        const op = m.isRegex ? (m.isEqual ? "=~" : "!~") : m.isEqual === false ? "!=" : "=";
        const chip = document.createElement("span");
        chip.className = "obs-matcher-chip";
        chip.textContent = `${m.name}${op}"${m.value}"`;
        mWrap.appendChild(chip);
      }
      card.appendChild(mWrap);

      const endLine = document.createElement("div");
      endLine.className = "obs-stat__sub";
      const sTxt = (s.startsAt || "").replace("T", " ").slice(0, 19);
      const eTxt = (s.endsAt || "").replace("T", " ").slice(0, 19);
      endLine.textContent = `有效期：${sTxt} ~ ${eTxt} UTC`;
      card.appendChild(endLine);

      list.appendChild(card);
    }
    container.appendChild(list);
  }

  function render() {
    const wasOpen = dialog.open;
    root.textContent = "";
    const shell = document.createElement("div");
    shell.className = "obs-shell";

    const items = alertsPayload?.alerts || [];
    const counts = alertsPayload?.counts || {
      total: items.length,
      actionable: 0,
      critical: 0,
      warning: 0,
      acknowledged: 0,
      silenced: 0,
    };
    const activeSilencesCount = silencesList.filter((s) => s.status?.state === "active").length;

    const toolbar = document.createElement("div");
    toolbar.className = "obs-toolbar";
    const tg = document.createElement("div");
    tg.className = "obs-toolbar__title-group";
    const h = document.createElement("h1");
    h.className = "obs-toolbar__title";
    h.textContent = "告警分组与静默管理";
    const sub = document.createElement("p");
    sub.className = "obs-toolbar__sub";
    sub.textContent = `双源实时关联（${alertsPayload?.source || "Prometheus + Alertmanager"}）· 管理员静默操作即时同步全站`;
    tg.append(h, sub);

    const ctrls = document.createElement("div");
    ctrls.className = "obs-toolbar__controls";
    const tabSeg = document.createElement("div");
    tabSeg.className = "obs-seg";
    for (const [id, lbl] of [
      ["alerts", `活跃告警 (${items.length})`],
      ["silences", `静默规则 (${activeSilencesCount})`],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `obs-seg__btn${activeTab === id ? " is-active" : ""}`;
      b.textContent = lbl;
      b.addEventListener("click", () => {
        activeTab = id;
        render();
      });
      tabSeg.appendChild(b);
    }
    const newBtn = document.createElement("button");
    newBtn.type = "button";
    newBtn.className = "btn btn-primary btn-sm";
    newBtn.textContent = "+ 新建静默";
    newBtn.addEventListener("click", () => openSilenceDialog());
    ctrls.append(tabSeg, newBtn);
    toolbar.append(tg, ctrls);
    shell.appendChild(toolbar);

    // KPI strip
    const kpi = document.createElement("div");
    kpi.className = "obs-kpi-strip";
    for (const [lbl, val, cls] of [
      ["待处置告警", counts.actionable || 0, counts.actionable > 0 ? "is-danger" : "is-ok"],
      ["严重告警", counts.critical || 0, counts.critical > 0 ? "is-danger" : ""],
      ["警告告警", counts.warning || 0, counts.warning > 0 ? "is-warn" : ""],
      ["已静默告警", counts.silenced || 0, "is-accent"],
      ["生效中静默规则", activeSilencesCount, "is-accent"],
    ]) {
      const card = document.createElement("div");
      card.className = "obs-kpi-mini";
      const l = document.createElement("span");
      l.className = "obs-kpi-mini__label";
      l.textContent = lbl;
      const v = document.createElement("strong");
      v.className = `obs-kpi-mini__val ${cls}`;
      v.textContent = String(val);
      card.append(l, v);
      kpi.appendChild(card);
    }
    shell.appendChild(kpi);

    // Filter row
    const fRow = document.createElement("div");
    fRow.className = "obs-filter-row";
    const pills = document.createElement("div");
    pills.className = "obs-filter-pills";
    const defs = activeTab === "alerts"
      ? [
          ["all", `全部 (${items.length})`],
          ["actionable", `待处置 (${counts.actionable || 0})`],
          ["critical", `严重 (${counts.critical || 0})`],
          ["warning", `警告 (${counts.warning || 0})`],
          ["known", "已知维保"],
          ["silenced", `已静默 (${counts.silenced || 0})`],
        ]
      : [
          ["active", "生效中"],
          ["pending", "待生效"],
          ["expired", "已过期"],
          ["all", "全部"],
        ];
    for (const [id, lbl] of defs) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isCur = activeTab === "alerts" ? activeFilter === id : silenceStateFilter === id;
      btn.className = `obs-seg__btn${isCur ? " is-active" : ""}`;
      btn.style.border = "1px solid var(--opl-border)";
      btn.textContent = lbl;
      btn.addEventListener("click", () => {
        if (activeTab === "alerts") activeFilter = id;
        else silenceStateFilter = id;
        render();
      });
      pills.appendChild(btn);
    }
    const search = document.createElement("input");
    search.type = "search";
    search.className = "obs-input";
    search.placeholder = activeTab === "alerts" ? "筛选节点、告警名或摘要…" : "筛选标签或静默备注…";
    search.value = searchQuery;
    search.addEventListener("input", () => {
      searchQuery = search.value;
      const bodyZone = shell.querySelector("[data-obs-alerts-zone]");
      if (bodyZone) {
        bodyZone.textContent = "";
        if (activeTab === "alerts") renderAlertsList(bodyZone, items);
        else renderSilencesList(bodyZone);
      }
    });
    fRow.append(pills, search);
    shell.appendChild(fRow);

    const bodyZone = document.createElement("div");
    bodyZone.dataset.obsAlertsZone = "1";
    if (activeTab === "alerts") renderAlertsList(bodyZone, items);
    else renderSilencesList(bodyZone);
    shell.appendChild(bodyZone);

    root.appendChild(shell);
    if (wasOpen) {
      root.appendChild(dialog);
      if (!dialog.open) dialog.showModal();
    }
  }

  return {
    configure({ alertNames: customNames = {}, username = "admin" } = {}) {
      alertNames = customNames || {};
      currentUser = username || "admin";
    },
    updateAlerts(payload) {
      alertsPayload = payload || null;
      if (!root.hidden) render();
    },
    updateSilences(list) {
      silencesList = Array.isArray(list) ? list : [];
      if (!root.hidden) render();
    },
    renderNow() {
      render();
    },
  };
}
