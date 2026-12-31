import {
  compactVolumeLabel,
  el,
  fmtCompactCount,
  fmtHours,
  fmtStorageGib,
  fmtTokenCount,
  fmtUsd,
  fmtWindowLabel,
  fmtYuan,
  getUserDisplayParts,
  parseStorageVolumeDisplay,
  VALID_FILTERS,
  VALID_SORTS,
  VALID_WINDOWS,
} from "./cost/format.js?v=20261231v30";
import { appendLedgerGovernanceAndTable } from "./cost/ledger-table.js?v=20261231v30";
import {
  appendCostOverviewBlocks,
  renderPersonalCostSpotlight,
  renderRateDrawer,
} from "./cost/summary-cards.js?v=20261231v30";

export {
  compactVolumeLabel,
  el,
  fmtCompactCount,
  fmtHours,
  fmtStorageGib,
  fmtTokenCount,
  fmtUsd,
  fmtWindowLabel,
  fmtYuan,
  getUserDisplayParts,
  parseStorageVolumeDisplay,
};

function readInitialUrlState() {
  const defaults = {
    win: "7d",
    filter: "all",
    sort: "cost",
    dir: "desc",
    q: "",
    rates: false,
    expand: [],
  };
  if (typeof window === "undefined" || !window.location) return defaults;
  try {
    const sp = new URLSearchParams(window.location.search);
    const w = sp.get("win");
    const f = sp.get("filter");
    const s = sp.get("sort");
    const d = sp.get("dir");
    const q = sp.get("q");
    const r = sp.get("rates");
    const ex = sp.get("expand");
    if (w && VALID_WINDOWS.has(w)) defaults.win = w;
    if (f && VALID_FILTERS.has(f)) defaults.filter = f;
    if (s && VALID_SORTS.has(s)) defaults.sort = s;
    if (d === "asc" || d === "desc") defaults.dir = d;
    if (typeof q === "string" && q.trim()) defaults.q = q.slice(0, 80);
    if (r === "1" || r === "true") defaults.rates = true;
    if (typeof ex === "string" && ex.trim()) {
      defaults.expand = ex
        .split(",")
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 10);
    }
  } catch (_e) {}
  return defaults;
}

export function createCostLedgerRenderer() {
  const initUrl = readInitialUrlState();
  let costWindow = initUrl.win;
  let userSortBy = initUrl.sort;
  let userSortDir = initUrl.dir;
  let userFilter = initUrl.filter;
  let userSearch = initUrl.q;
  let showAllUsers = false;
  let rateDrawerOpen = Boolean(initUrl.rates);
  let publicPoolsOpen = false;
  const expandedUsers = new Set(initUrl.expand);

  let sortAnnouncement = "";
  let pendingSortFocusCol = "";
  let pendingSearchCaret = null;
  let pendingScrollToUser = "";
  let imeComposing = false;

  function syncUrlState() {
    if (typeof window === "undefined" || !window.history?.replaceState) return;
    try {
      const sp = new URLSearchParams(window.location.search);
      const setOrDel = (key, val, defVal) => {
        if (val && val !== defVal) sp.set(key, val);
        else sp.delete(key);
      };
      setOrDel("win", costWindow, "7d");
      setOrDel("filter", userFilter, "all");
      setOrDel("sort", userSortBy, "cost");
      const defDir = userSortBy === "user" ? "asc" : "desc";
      setOrDel("dir", userSortDir, defDir);
      setOrDel("q", userSearch.trim(), "");
      const qs = sp.toString();
      const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash || ""}`;
      window.history.replaceState(null, "", nextUrl);
    } catch (_e) {}
  }

  function renderSection({ users, cloudCost, onRerender, showHeading = true, viewerUsername = "" }) {
    const wrapper = el("div", "cost-sections-stack");
    const sym = cloudCost?.currencySymbol || "¥";

    const rateDrawerEl = renderRateDrawer({
      rateDrawerOpen,
      cloudCost,
      sym,
      onClose: () => {
        rateDrawerOpen = false;
        if (onRerender) onRerender();
      },
    });
    if (rateDrawerEl) wrapper.appendChild(rateDrawerEl);

    const sec = el("section", "compute-card cost-main-card");
    if (showHeading) {
      const head = el("div", "compute-sec-head");
      const titleWrap = el("div", "");
      const titleEl = el("h3", "section-title", "全员资源占用与云计算成本台账");
      titleEl.id = "compute-ledger-heading";
      titleWrap.appendChild(titleEl);
      titleWrap.appendChild(
        el(
          "p",
          "compute-sec-sub",
          "面向全员公开透明：先看总账（钱），再按「算力 → 存储 → Token」顺次查看真实用量，点击任意成员行可展开分项明细。",
        ),
      );
      head.appendChild(titleWrap);
      sec.appendChild(head);
    } else {
      const srTitle = el("h2", "compute-sr-only", "全员资源占用与云计算成本台账");
      srTitle.id = "compute-ledger-heading";
      sec.appendChild(srTitle);
    }

    if (!Array.isArray(users) || users.length === 0) {
      sec.appendChild(el("div", "alert-empty", "当前快照暂无成员级算力与存储归因明细"));
      wrapper.appendChild(sec);
      return wrapper;
    }

    const windowsObj = cloudCost?.windows || null;
    const hasCost = Boolean(windowsObj && (windowsObj[costWindow] || windowsObj[cloudCost?.defaultWindow || "7d"]));
    const activeWinKey = hasCost ? (windowsObj[costWindow] ? costWindow : cloudCost?.defaultWindow || "7d") : "7d";
    const activeWin = hasCost ? windowsObj[activeWinKey] : null;

    const getBilling = (u) => {
      if (!hasCost) return null;
      const fromEntry = u?.billing?.[activeWinKey];
      if (fromEntry && typeof fromEntry === "object") return fromEntry;
      const uid = u?.userId || u?.account || u?.user;
      return activeWin?.byUser?.[uid] || null;
    };

    const hasTokenCost = Boolean(
      hasCost &&
        ((Number(activeWin?.summary?.tokenYuan) || 0) > 0 ||
          (Number(activeWin?.summary?.tokenRequests) || 0) > 0 ||
          (Number(activeWin?.summary?.tokenTotalTokens) || 0) > 0 ||
          users.some((u) => {
            const b = getBilling(u);
            return (
              (Number(b?.tokenYuan) || 0) > 0 ||
              (Number(b?.tokenRequests) || 0) > 0 ||
              (Number(b?.tokenTotalTokens) || 0) > 0 ||
              b?.tokenLinked === true
            );
          })),
    );
    const hasAnyTokenVolume = Boolean(
      hasTokenCost &&
        ((Number(activeWin?.summary?.tokenTotalTokens) || 0) > 0 ||
          users.some((u) => (Number(getBilling(u)?.tokenTotalTokens) || 0) > 0)),
    );

    const effectiveSortBy = !hasCost && userSortBy === "cost"
      ? "compute"
      : !hasTokenCost && userSortBy === "token"
        ? hasCost
          ? "cost"
          : "compute"
        : userSortBy;

    const classifyTierBucket = (u) => {
      const p = getUserDisplayParts(u);
      if (p.tier === "collab_trusted" || p.roleTag === "联合课题") return "collab_trusted";
      if (p.tier === "collab_ext" || p.roleTag === "非本组课题") return "collab_ext";
      return "internal";
    };
    const isUserIdleHold = (u) =>
      (Number(getBilling(u)?.idleGpuWasteYuan) || 0) >= 50 || (Number(u?.liveHoldCards) || 0) > 0;
    const isUserQuotaWarn = (u) => {
      if ((Number(u?.storageQuota?.usedPct) || 0) >= 80) return true;
      const g = u?.governance && typeof u.governance === "object" ? u.governance : null;
      const b = (g?.budget && typeof g.budget === "object" ? g.budget : null) || (u?.budget && typeof u.budget === "object" ? u.budget : null);
      if (b && (b.blocked === true || ["warn", "exceeded", "expired"].includes(String(b.state || "")))) return true;
      if (g && typeof g.daysLeft === "number" && Number.isFinite(g.daysLeft) && g.daysLeft <= 30) return true;
      return false;
    };

    const activeCount = users.filter(
      (u) => (u.aiCardCount || 0) > 0 || (u.aiVramUsedGib || 0) > 0 || (u.cpuCoresUsed || 0) >= 0.05,
    ).length;
    const idleWasteCount = users.filter(isUserIdleHold).length;
    const quotaWarnCount = users.filter(isUserQuotaWarn).length;
    const dormantCount = users.filter((u) => getUserDisplayParts(u).isDormant).length;

    const viewerKey = String(viewerUsername || "").trim().toLowerCase();
    if (hasCost && viewerKey) {
      const myCard = renderPersonalCostSpotlight({
        users,
        viewerKey,
        activeWinKey,
        sym,
        hasTokenCost,
        getBilling,
        onLocateSelf: (myRowKey) => {
          userFilter = "all";
          userSearch = "";
          showAllUsers = true;
          expandedUsers.add(myRowKey);
          pendingScrollToUser = myRowKey;
          syncUrlState();
          if (onRerender) onRerender();
        },
      });
      if (myCard) sec.appendChild(myCard);
    }

    if (hasCost && activeWin?.summary) {
      appendCostOverviewBlocks(sec, {
        users,
        activeWin,
        activeWinKey,
        cloudCost,
        sym,
        hasTokenCost,
        activeCount,
        idleWasteCount,
        userFilter,
        publicPoolsOpen,
        getBilling,
        classifyTierBucket,
        onSetFilter: (nextFilter) => {
          userFilter = nextFilter;
          syncUrlState();
          if (onRerender) onRerender();
        },
        onTogglePublicPools: (isOpen) => {
          publicPoolsOpen = isOpen;
        },
      });
    }

    appendLedgerGovernanceAndTable(sec, {
      users,
      windowsObj,
      hasCost,
      activeWinKey,
      sym,
      cloudCost,
      hasTokenCost,
      hasAnyTokenVolume,
      effectiveSortBy,
      viewerKey,
      activeCount,
      idleWasteCount,
      quotaWarnCount,
      dormantCount,
      getBilling,
      classifyTierBucket,
      isUserIdleHold,
      isUserQuotaWarn,
      state: {
        userFilter,
        userSearch,
        userSortDir,
        showAllUsers,
        expandedUsers,
        sortAnnouncement,
        imeComposing,
      },
      actions: {
        setWindow: (wk) => {
          costWindow = wk;
          syncUrlState();
          if (onRerender) onRerender();
        },
        setFilter: (fid) => {
          userFilter = fid;
          syncUrlState();
          if (onRerender) onRerender();
        },
        normalizeFilter: (fid) => {
          userFilter = fid;
        },
        setImeComposing: (flag) => {
          imeComposing = flag;
        },
        commitSearch: (val, caretPos) => {
          userSearch = val;
          pendingSearchCaret = caretPos;
          syncUrlState();
          if (onRerender) onRerender();
        },
        setAnnouncement: (msg) => {
          sortAnnouncement = msg;
        },
        toggleSort: (colId, curSort, labelTxt) => {
          if (curSort === colId) {
            userSortDir = userSortDir === "desc" ? "asc" : "desc";
          } else {
            userSortBy = colId;
            userSortDir = colId === "user" ? "asc" : "desc";
          }
          sortAnnouncement = `已按${labelTxt}${userSortDir === "desc" ? "降序" : "升序"}排列`;
          pendingSortFocusCol = colId;
          syncUrlState();
          if (onRerender) onRerender();
        },
        toggleExpandRow: (rowKey) => {
          if (expandedUsers.has(rowKey)) expandedUsers.delete(rowKey);
          else expandedUsers.add(rowKey);
          if (onRerender) onRerender();
        },
        toggleShowAllUsers: () => {
          showAllUsers = !showAllUsers;
          if (onRerender) onRerender();
        },
      },
    });

    wrapper.appendChild(sec);
    return wrapper;
  }

  function restoreFocus(rootEl) {
    if (!rootEl) return;
    if (pendingSearchCaret !== null) {
      const caret = pendingSearchCaret;
      pendingSearchCaret = null;
      const input = rootEl.querySelector(".compute-user-search");
      if (input) {
        input.focus();
        try {
          if (typeof caret === "number") input.setSelectionRange(caret, caret);
        } catch (_e) {}
      }
      return;
    }
    if (pendingSortFocusCol) {
      const targetCol = pendingSortFocusCol;
      pendingSortFocusCol = "";
      const focusBtn = rootEl.querySelector(`button[data-sort-col="${targetCol}"]`);
      if (focusBtn) focusBtn.focus();
      return;
    }
    if (pendingScrollToUser) {
      const targetUser = pendingScrollToUser;
      pendingScrollToUser = "";
      const rows = rootEl.querySelectorAll("tr[data-user-row]");
      for (const r of rows) {
        if (r.dataset.userRow === targetUser) {
          r.scrollIntoView({ behavior: "smooth", block: "center" });
          r.classList.add("is-pulse-highlight");
          setTimeout(() => r.classList.remove("is-pulse-highlight"), 1600);
          break;
        }
      }
    }
  }

  return {
    renderSection,
    restoreFocus,
    isRateDrawerOpen: () => rateDrawerOpen,
    toggleRateDrawer: () => {
      rateDrawerOpen = !rateDrawerOpen;
      return rateDrawerOpen;
    },
  };
}
