import type {
  CanonicalAccelNode,
  CanonicalComputeModel,
  CanonicalCpuNode,
  CanonicalSlot,
  CanonicalStorageUnit,
  CanonicalUserRosterEntry,
  CanonicalUserSlice,
  ComputeLiveEnvelope,
  ComputePortalCfg,
  GpuSlotState,
  QuickLaunchResolvedLink,
  RawComputeNode,
  RawStorageVolume,
  RawUserResource,
} from './types';

export const GENERIC_SERVICE_OWNERS = new Set(['公共推理网关', '公共推理服务']);

/**
 * 10-color fresh campus faction palette (high perceptual separation in both light and dark modes).
 * Strictly avoids Emerald (#10b981 = Free) and Amber (#f59e0b = Hold / Caution).
 */
export const CAMPUS_FACTION_PALETTE = [
  '#7c3aed', // Vivid Violet
  '#0284c7', // Sky Cobalt
  '#ec4899', // Coral Magenta
  '#06b6d4', // Electric Cyan
  '#f97316', // Tangerine Coral
  '#6366f1', // Royal Indigo
  '#14b8a6', // Precision Teal
  '#e11d48', // Crimson Rose
  '#2563eb', // Ultramarine Blue
  '#a855f7', // Orchid Purple
] as const;

export function normalizeUserKey(raw?: string | null): string {
  const s = String(raw || '').trim().toLowerCase();
  return s ? s.split('@')[0].trim() : '';
}

export function hashUserColor(userKey: string): string {
  let h = 2166136261;
  for (let i = 0; i < userKey.length; i += 1) {
    h ^= userKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return CAMPUS_FACTION_PALETTE[Math.abs(h) % CAMPUS_FACTION_PALETTE.length];
}

export function fmtStorageGib(gib: number): string {
  const val = Math.max(0, Number(gib) || 0);
  if (val >= 1024 * 1024) return `${(val / (1024 * 1024)).toFixed(2)} PiB`;
  if (val >= 1024) return `${(val / 1024).toFixed(1)} TiB`;
  return `${Math.round(val)} GiB`;
}

export function shortenAcceleratorModel(rawModel?: string): string {
  const s = String(rawModel || '').trim();
  if (!s) return '加速卡';
  return s
    .replace(/^NVIDIA\s+GeForce\s+/i, '')
    .replace(/^NVIDIA\s+/i, '')
    .replace(/^RTX\s+PRO\s+/i, 'PRO ')
    .replace(/\s+Blackwell(\s+Server\s+Edition)?/i, '')
    .replace(/-SXM4(-\d+GB)?/i, '')
    .replace(/\s+\d+\s*GB$/i, '')
    .trim();
}

export function resolveScopedHostUsage(
  u: RawUserResource,
  hostKeys: Set<string>,
): { cpuCores: number; memGib: number; matched: boolean } {
  if (u.hostUsage && typeof u.hostUsage === 'object') {
    let cpuCores = 0;
    let memGib = 0;
    let matched = false;
    const seen = new Set<string>();
    for (const k of hostKeys) {
      if (!k || seen.has(k)) continue;
      const entry = u.hostUsage[k];
      if (!entry) continue;
      seen.add(k);
      matched = true;
      cpuCores += Number(entry.cpuCores) || 0;
      memGib += Number(entry.memGib) || 0;
    }
    return { cpuCores, memGib, matched };
  }
  return { cpuCores: 0, memGib: 0, matched: false };
}

export function resolveQuickLaunches(
  cfg: ComputePortalCfg,
  nodeId: string,
  partitionId: string,
  isGpuNode: boolean,
  freeCards: number,
  ok: boolean,
  isInferenceService: boolean,
): QuickLaunchResolvedLink[] {
  const actions = Array.isArray(cfg?.quickLaunch?.actions) ? cfg.quickLaunch!.actions! : [];
  if (!actions.length || !ok || !partitionId || (isInferenceService && freeCards <= 0)) return [];
  const out: QuickLaunchResolvedLink[] = [];
  for (const act of actions) {
    const scope = String(act.scope || 'all').toLowerCase();
    if (scope === 'gpu' && !isGpuNode) continue;
    if (scope === 'cpu' && isGpuNode) continue;
    if (act.requireFreeGpu && isGpuNode && freeCards <= 0) continue;
    const tpl = String(act.urlTemplate || '').trim();
    if (!tpl) continue;
    const url = tpl
      .replaceAll('{partition}', encodeURIComponent(partitionId))
      .replaceAll('{node}', encodeURIComponent(nodeId));
    if (!(url.startsWith('/') && !url.startsWith('//')) && !url.startsWith('https://') && !url.startsWith('http://')) {
      continue;
    }
    out.push({
      label: String(act.label || '启动工作台')
        .replace(/^选此池启动\s*/, '')
        .replace(/^启动\s*/, '启动 '),
      url,
      external: url.startsWith('http://') || url.startsWith('https://'),
    });
  }
  return out;
}

export function resolveNodePartition(host: RawComputeNode, cfg: ComputePortalCfg): string {
  const nodeKey = host.nodeId || host.id || host.hostName || '';
  const cfgPart = cfg?.nodePartitions?.[nodeKey];
  if (cfgPart && cfgPart.trim()) return cfgPart.trim();
  const sched = host.scheduler;
  if (sched?.primaryPartition) return String(sched.primaryPartition);
  if (Array.isArray(sched?.partitions) && sched.partitions.length > 0) return String(sched.partitions[0]);
  return '';
}

export function dedupeStorageVolumes(vols: RawStorageVolume[]): RawStorageVolume[] {
  const map = new Map<string, RawStorageVolume>();
  vols.forEach((v, idx) => {
    if (!v || !(Number(v.totalGib) > 0)) return;
    const isTiered = Boolean(v.sharedKey) || Boolean(v.poolRole && v.poolRole !== 'local_scratch');
    if (!isTiered) return;
    const key = v.sharedKey ? `shared:${v.sharedKey}` : `vol:${v.id || idx}`;
    if (!map.has(key)) map.set(key, v);
  });
  const rank = (v: RawStorageVolume) => {
    if (v.poolRole === 'ai_primary') return 1;
    if (v.poolRole === 'bio_active') return 2;
    if (!v.readOnly && v.poolRole !== 'cold_archive') return 3;
    return 4;
  };
  return [...map.values()].sort((a, b) => rank(a) - rank(b) || (Number(b.totalGib) || 0) - (Number(a.totalGib) || 0));
}

export function buildUserColorAllocator(rawUsers: RawUserResource[]): (userKey: string) => string {
  const userColorMap = new Map<string, string>();
  const usedPaletteIdx = new Set<number>();
  const sortedKeys = rawUsers
    .map((u) => normalizeUserKey(u.userId || u.account || u.user || ''))
    .filter(Boolean)
    .sort();

  sortedKeys.forEach((k) => {
    if (userColorMap.has(k)) return;
    let h = 2166136261;
    for (let i = 0; i < k.length; i += 1) {
      h ^= k.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    let slotIdx = Math.abs(h) % CAMPUS_FACTION_PALETTE.length;
    let guard = 0;
    while (usedPaletteIdx.has(slotIdx) && guard < CAMPUS_FACTION_PALETTE.length) {
      slotIdx = (slotIdx + 1) % CAMPUS_FACTION_PALETTE.length;
      guard += 1;
    }
    userColorMap.set(k, CAMPUS_FACTION_PALETTE[slotIdx]);
    usedPaletteIdx.add(slotIdx);
  });

  return (uKey: string): string => {
    if (!uKey) return '#64748b';
    const hit = userColorMap.get(uKey);
    if (hit) return hit;
    const fallback = hashUserColor(uKey);
    userColorMap.set(uKey, fallback);
    return fallback;
  };
}

/**
 * Single view-agnostic canonical data model consumed by 2.5D Pixel, 3D Sandbox, and future plugins.
 */
export function buildCanonicalComputeModel(
  envelope: ComputeLiveEnvelope,
  cfg: ComputePortalCfg,
  viewerUsername: string,
  locatableIds: Set<string>,
  isDemo: boolean,
): CanonicalComputeModel {
  const snap = envelope?.snapshot || {};
  const rawNodes = Array.isArray(snap.nodes) ? snap.nodes : [];
  const rawUsers = Array.isArray(snap.userResources) ? snap.userResources : [];
  const rawVols = Array.isArray(snap.storageVolumes) ? snap.storageVolumes : [];
  const viewerKey = normalizeUserKey(viewerUsername);
  const getUserColor = buildUserColorAllocator(rawUsers);

  const userMetaMap = new Map<string, { userId: string; displayName: string; raw: RawUserResource }>();
  for (const u of rawUsers) {
    const uid = String(u.userId || u.account || u.user || '').trim();
    const key = normalizeUserKey(uid);
    if (!key) continue;
    userMetaMap.set(key, {
      userId: uid,
      displayName: String(u.displayName || uid).trim(),
      raw: u,
    });
  }

  let dispatchCardsFree = 0;
  let dispatchCardsHold = 0;
  let dispatchCardsTotal = 0;
  let serviceCardsTotal = 0;
  let utilSumAll = 0;
  let utilCountAll = 0;

  const accelNodes: CanonicalAccelNode[] = [];
  const llmNodes: CanonicalAccelNode[] = [];
  const cpuNodes: CanonicalCpuNode[] = [];

  const convertAccelNode = (h: RawComputeNode, isInferenceService: boolean): CanonicalAccelNode => {
    const nodeId = String(h.nodeId || h.id || h.hostName || 'node');
    const discrete = (h.gpus || []).filter((g) => g.vendor !== 'apple');
    const ok = h.ok !== false;
    const partitionId = resolveNodePartition(h, cfg);

    let freeCards = 0;
    let holdCards = 0;
    let activeCards = 0;
    let serviceCards = 0;
    let totalVramGib = 0;
    let freeVramGib = 0;
    let utilSum = 0;
    const liveServices = new Set<string>();

    const slots: CanonicalSlot[] = discrete.map((g) => {
      const vtMib = typeof g.memTotalMib === 'number' ? g.memTotalMib : Number(g.vramTotalMib) || 0;
      const vuMib = typeof g.memUsedMib === 'number' ? g.memUsedMib : Number(g.vramUsedMib) || 0;
      const vtGib = vtMib / 1024;
      const vuGib = vuMib / 1024;
      const util = Math.max(0, Math.min(100, Number(g.utilPct) || 0));

      totalVramGib += vtGib;
      freeVramGib += Math.max(0, vtGib - vuGib);
      utilSum += util;
      utilSumAll += util;
      utilCountAll += 1;

      let state: GpuSlotState = 'free';
      if (!ok) state = 'offline';
      else if (isInferenceService || g.state === 'service') state = 'service';
      else if (g.state === 'reserved') state = 'reserved';
      else if (g.state === 'hold') state = 'hold';
      else if (g.state === 'free') state = 'free';
      else state = 'active';

      if (state === 'free') freeCards += 1;
      else if (state === 'hold') holdCards += 1;
      else if (state === 'service') serviceCards += 1;
      else if (state === 'active') activeCards += 1;

      const firstOwner = (g.ownerDetails || [])[0];
      const ownerId = String(firstOwner?.userId || '').trim();
      const ownerKey = normalizeUserKey(ownerId);
      const meta = ownerKey ? userMetaMap.get(ownerKey) : undefined;
      const ownerName = String(firstOwner?.displayName || meta?.displayName || ownerId || '').trim();
      const ownerColor = ownerKey ? getUserColor(ownerKey) : '#10b981';
      const svcName = String(firstOwner?.serviceName || h.serviceSummary || '').trim();
      if (svcName && !GENERIC_SERVICE_OWNERS.has(svcName)) liveServices.add(svcName);

      const prefix =
        g.vendor === 'ppu' ? `PPU #${g.index}` : g.vendor === 'ascend' ? `NPU #${g.index}` : `GPU #${g.index}`;

      return {
        id: `${nodeId}:slot-${g.index}`,
        nodeId,
        index: g.index,
        prefixLabel: prefix,
        modelShort: shortenAcceleratorModel(g.name),
        state,
        utilPct: util,
        vramUsedGib: vuGib,
        vramTotalGib: vtGib,
        vramRatio: vtGib > 0 ? Math.max(0, Math.min(1, vuGib / vtGib)) : 0,
        tempC: typeof g.tempC === 'number' ? g.tempC : null,
        powerW: typeof g.powerW === 'number' ? g.powerW : null,
        ownerId,
        ownerKey,
        ownerName,
        ownerColor,
        serviceLabel: svcName,
      };
    });

    if (isInferenceService) {
      serviceCardsTotal += serviceCards;
    } else {
      dispatchCardsTotal += discrete.length;
      dispatchCardsFree += freeCards;
      dispatchCardsHold += holdCards;
    }

    const totalCores = Number(h.scheduler?.totalCores || h.cpuCoresTotal || h.cpuCores) || 0;
    const allocCores = Number(h.scheduler?.allocCores) || 0;
    const freeCores =
      typeof h.scheduler?.idleCores === 'number' ? h.scheduler.idleCores : Math.max(0, totalCores - allocCores);
    const memTotalGib = (Number(h.memTotalMib) || 0) / 1024;
    const memAvailGib = (Number(h.memAvailMib) || 0) / 1024;
    const memUsedGib = Math.max(0, memTotalGib - memAvailGib);

    const perCardGib = slots[0]?.vramTotalGib ? `${Math.round(slots[0].vramTotalGib)} GB` : '';
    const specSummary = slots[0] ? `${slots.length}× ${slots[0].modelShort}${perCardGib ? ` · ${perCardGib}` : ''}` : '';
    const rt = h.inferenceRuntime;
    const servingSummary = String(rt?.servingSummary || '').trim();
    const maintenanceSummary = String(rt?.maintenanceSummary || '').trim();
    const serviceSummary = isInferenceService
      ? String(
          h.serviceSummary ||
            servingSummary ||
            (liveServices.size > 0 ? [...liveServices].slice(0, 2).join(' + ') : '当前无常驻服务加载'),
        )
      : '';

    return {
      nodeId,
      title: String(h.label || nodeId),
      specSummary,
      partitionId,
      ok,
      isWideHost: discrete.length >= 12,
      isInferenceService,
      serviceSummary,
      servingSummary,
      maintenanceSummary,
      freeCards,
      holdCards,
      activeCards,
      serviceCards,
      totalCards: slots.length,
      freeVramGib,
      totalVramGib,
      avgUtilPct: slots.length > 0 ? Math.round(utilSum / slots.length) : 0,
      cpuCores: totalCores,
      freeCores,
      memUsedGib,
      memTotalGib,
      canLocateInfra: locatableIds.has(nodeId),
      quickLaunches: resolveQuickLaunches(cfg, nodeId, partitionId, true, freeCards, ok, isInferenceService),
      slots,
    };
  };

  for (const h of rawNodes) {
    const discrete = (h.gpus || []).filter((g) => g.vendor !== 'apple');
    if (discrete.length > 0) {
      const allService = discrete.every((g) => g.state === 'service');
      if (h.nodeMode === 'inference_service' || allService) llmNodes.push(convertAccelNode(h, true));
      else accelNodes.push(convertAccelNode(h, false));
      continue;
    }

    const nodeId = String(h.nodeId || h.id || h.hostName || 'cpu');
    const hostKeys = new Set([nodeId, h.id || '', h.hostName || '', h.collectorHost || ''].filter(Boolean));
    const totalMemGib = (Number(h.memTotalMib) || 0) / 1024;
    const availMemGib = (Number(h.memAvailMib) || 0) / 1024;
    const usedMemGib = Math.max(0, totalMemGib - availMemGib);
    const totalCores = Number(h.scheduler?.totalCores || h.cpuCoresTotal || h.cpuCores) || 0;
    const allocCores = Number(h.scheduler?.allocCores) || 0;
    const freeCores =
      typeof h.scheduler?.idleCores === 'number' ? h.scheduler.idleCores : Math.max(0, totalCores - allocCores);
    const isBigMem =
      totalMemGib >= 500 ||
      String(h.hardwareGroup || '').includes('bigmem') ||
      nodeId.includes('bigmem') ||
      nodeId.includes('epyc');
    const partitionId = resolveNodePartition(h, cfg);
    const cpuUtilPct = Math.max(0, Math.min(100, Number(h.cpuUtilPct1m ?? h.cpuPct) || 0));

    const sliceMap = new Map<string, CanonicalUserSlice>();
    for (const u of rawUsers) {
      const scoped = resolveScopedHostUsage(u, hostKeys);
      if (!scoped.matched || (scoped.cpuCores < 0.25 && scoped.memGib < 2)) continue;
      const uid = String(u.userId || u.account || u.user || '').trim();
      const uKey = normalizeUserKey(uid);
      if (!uKey) continue;
      sliceMap.set(uKey, {
        userId: uid,
        userKey: uKey,
        displayName: String(u.displayName || uid).trim(),
        cpuCores: scoped.cpuCores,
        memGib: scoped.memGib,
        shareRatio: totalCores > 0 ? Math.min(1, scoped.cpuCores / totalCores) : 0,
        colorHex: getUserColor(uKey),
      });
    }
    if (sliceMap.size === 0 && Array.isArray(h.topUsers)) {
      for (const tu of h.topUsers) {
        const uid = String(tu.account || tu.userKey || '').trim();
        const uKey = normalizeUserKey(uid);
        if (!uKey) continue;
        const c = Number(tu.cpuCores) || 0;
        const m = Number(tu.memGib) || 0;
        sliceMap.set(uKey, {
          userId: uid,
          userKey: uKey,
          displayName: String(tu.displayName || uid).trim(),
          cpuCores: c,
          memGib: m,
          shareRatio: totalCores > 0 ? Math.min(1, c / totalCores) : 0,
          colorHex: getUserColor(uKey),
        });
      }
    }

    const topUsers = [...sliceMap.values()]
      .sort((a, b) => b.cpuCores - a.cpuCores || b.memGib - a.memGib)
      .slice(0, 6);

    cpuNodes.push({
      nodeId,
      title: String(h.label || nodeId),
      archetype: isBigMem ? 'bigmem' : 'blade',
      partitionId,
      ok: h.ok !== false,
      isDrained: Boolean(h.scheduler?.isDrained),
      totalCores,
      allocCores,
      freeCores,
      cpuUtilPct,
      coreRatio: totalCores > 0 ? Math.max(0, Math.min(1, allocCores / totalCores)) : cpuUtilPct / 100,
      memUsedGib: usedMemGib,
      memTotalGib: totalMemGib,
      memRatio: totalMemGib > 0 ? Math.max(0, Math.min(1, usedMemGib / totalMemGib)) : 0,
      canLocateInfra: locatableIds.has(nodeId),
      quickLaunches: resolveQuickLaunches(cfg, nodeId, partitionId, false, 0, h.ok !== false, false),
      topUsers,
    });
  }

  accelNodes.sort((a, b) => b.totalCards - a.totalCards);
  cpuNodes.sort((a, b) => (a.archetype === b.archetype ? b.memTotalGib - a.memTotalGib : a.archetype === 'bigmem' ? -1 : 1));

  const dedupedVols = dedupeStorageVolumes(rawVols);
  const writableVols = dedupedVols.filter((v) => !v.readOnly && v.poolRole !== 'cold_archive');
  let writableFreeGibSum = 0;
  const resolveCapState = (v: RawStorageVolume, isCold: boolean, pct: number) => {
    if (isCold) return 'readonly' as const;
    const raw = String(v.capacityState || '').trim();
    if (raw === 'healthy' || raw === 'elevated' || raw === 'high_watermark' || raw === 'critical' || raw === 'readonly') {
      return raw;
    }
    const tagL = String(v.healthTag || '').toLowerCase();
    if (pct >= 92) return 'critical' as const;
    if (pct >= 85 || (Number(v.nearFullOsds) || 0) > 0 || tagL.includes('nearfull') || tagL.includes('near_full')) {
      return 'high_watermark' as const;
    }
    if (pct >= 75) return 'elevated' as const;
    return 'healthy' as const;
  };
  const storageUnits: CanonicalStorageUnit[] = dedupedVols.slice(0, 4).map((v, idx) => {
    const tot = Number(v.totalGib) || 0;
    const used = Number(v.usedGib) || 0;
    const free = Math.max(0, tot - used);
    const pct = typeof v.usedPct === 'number' ? v.usedPct : tot > 0 ? (used / tot) * 100 : 0;
    const isCold = Boolean(v.readOnly || v.poolRole === 'cold_archive');
    if (!isCold) writableFreeGibSum += free;
    return {
      id: String(v.id || v.sharedKey || `vol-${idx}`),
      shortTitle: String(v.shortTitle || v.label || v.mount || `Pool #${idx + 1}`),
      mountPath: String(v.mount || ''),
      archetype: isCold ? 'cold_vault' : v.poolRole === 'ai_primary' ? 'silo_primary' : 'silo_active',
      readOnly: isCold,
      missionTag: String(v.missionTag || '').trim() || undefined,
      capacityState: resolveCapState(v, isCold, pct),
      guidance: String(v.guidance || '').trim() || undefined,
      usedGib: used,
      totalGib: tot,
      freeGib: free,
      usedPct: Math.max(0, Math.min(100, Math.round(pct))),
      capacityText: fmtStorageGib(tot),
      freeText: fmtStorageGib(free),
      healthTag: String(v.healthTag || ''),
    };
  });

  // Aggregate canonical user roster across GPUs, CPUs & Storage
  const rosterMap = new Map<string, CanonicalUserRosterEntry>();
  const ensureUser = (uid: string, displayName?: string): CanonicalUserRosterEntry => {
    const uKey = normalizeUserKey(uid);
    const existing = rosterMap.get(uKey);
    if (existing) return existing;
    const meta = userMetaMap.get(uKey);
    const created: CanonicalUserRosterEntry = {
      userId: uid || meta?.userId || uKey,
      userKey: uKey,
      displayName: String(displayName || meta?.displayName || uid || uKey).trim(),
      colorHex: getUserColor(uKey),
      isViewer: Boolean(viewerKey && uKey === viewerKey),
      activeCards: 0,
      holdCards: 0,
      totalVramGib: Number(meta?.raw.aiVramUsedGib) || 0,
      cpuCores: Number(meta?.raw.cpuCoresUsed) || 0,
      memGib: Number(meta?.raw.memUsedGib) || 0,
      storageGib: Number(meta?.raw.storageUsedGib) || 0,
      stance: 'queued',
      nodeIds: [],
    };
    rosterMap.set(uKey, created);
    return created;
  };

  for (const an of accelNodes) {
    for (const s of an.slots) {
      if (!s.ownerKey || (s.state !== 'active' && s.state !== 'hold')) continue;
      const entry = ensureUser(s.ownerId, s.ownerName);
      if (s.state === 'hold') entry.holdCards += 1;
      else entry.activeCards += 1;
      if (!entry.nodeIds.includes(an.nodeId)) entry.nodeIds.push(an.nodeId);
    }
  }
  for (const cn of cpuNodes) {
    for (const u of cn.topUsers) {
      const entry = ensureUser(u.userId, u.displayName);
      if (!entry.nodeIds.includes(cn.nodeId)) entry.nodeIds.push(cn.nodeId);
    }
  }
  for (const u of rawUsers) {
    const uid = String(u.userId || u.account || u.user || '').trim();
    if (!uid) continue;
    const hasLoad = (Number(u.aiCardCount) || 0) > 0 || (Number(u.cpuCoresUsed) || 0) >= 1;
    if (hasLoad) ensureUser(uid, u.displayName);
  }

  for (const entry of rosterMap.values()) {
    entry.stance = entry.holdCards > 0 && entry.activeCards === 0 ? 'hold' : entry.activeCards > 0 ? 'active' : 'queued';
  }

  const users = [...rosterMap.values()].sort((a, b) => {
    if (a.isViewer !== b.isViewer) return a.isViewer ? -1 : 1;
    const cardDiff = b.activeCards + b.holdCards - (a.activeCards + a.holdCards);
    if (cardDiff !== 0) return cardDiff;
    return b.cpuCores - a.cpuCores;
  });

  const slurmTotalCores =
    Number(snap.scheduler?.summary?.totalCores) || cpuNodes.reduce((acc, n) => acc + n.totalCores, 0);
  const slurmFreeCores =
    typeof snap.scheduler?.summary?.idleCores === 'number'
      ? snap.scheduler.summary.idleCores
      : cpuNodes.reduce((acc, n) => acc + n.freeCores, 0);

  return {
    collectedAt: String(snap.collectedAt || envelope.collected_at || ''),
    isDemo,
    viewerKey,
    summary: {
      dispatchCardsFree,
      dispatchCardsHold,
      dispatchCardsTotal,
      serviceCardsTotal,
      allCardsTotal: dispatchCardsTotal + serviceCardsTotal,
      slurmFreeCores,
      slurmTotalCores,
      runningJobs: Number(snap.scheduler?.summary?.runningJobs) || 0,
      pendingJobs: Number(snap.scheduler?.summary?.pendingJobs) || 0,
      writableFreeText: writableVols.length > 0 ? fmtStorageGib(writableFreeGibSum) : '--',
      activeUsersCount: users.length,
      avgClusterUtilPct: utilCountAll > 0 ? Math.round(utilSumAll / utilCountAll) : 0,
    },
    accelNodes,
    llmNodes,
    cpuNodes,
    storageUnits,
    users,
  };
}
