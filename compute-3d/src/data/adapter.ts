import type {
  AccelPlatform3D,
  CommonsSceneGraph,
  ComputeLiveEnvelope,
  ComputePortalCfg,
  CpuBladeGroupSummary3D,
  CpuNode3D,
  GpuSlotState,
  PlatformOwnerShare,
  PodSlot3D,
  QuickLaunchResolvedLink,
  RawComputeNode,
  RawStorageVolume,
  RawUserResource,
  ResearcherAvatar3D,
  StorageUnit3D,
  UserConstellationProfile,
} from '../types';

// Strictly excludes Emerald (#10b981 = Free) and Amber (#f59e0b = Hold / Low-Util Warning)
// so owner identity colors never collide with availability or caution states.
const USER_COLOR_PALETTE = [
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
];

const GENERIC_SERVICE_OWNERS = new Set(['公共推理网关', '公共推理服务']);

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
  return USER_COLOR_PALETTE[Math.abs(h) % USER_COLOR_PALETTE.length];
}

function buildCollisionFreeUserColors(userKeys: Iterable<string>): Map<string, string> {
  const uniqueSorted = [...new Set([...userKeys].filter(Boolean))].sort();
  const assigned = new Map<string, string>();
  const usedSlots = new Set<number>();

  for (const key of uniqueSorted) {
    let h = 2166136261;
    for (let i = 0; i < key.length; i += 1) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    let slot = Math.abs(h) % USER_COLOR_PALETTE.length;
    if (usedSlots.size < USER_COLOR_PALETTE.length) {
      while (usedSlots.has(slot)) {
        slot = (slot + 1) % USER_COLOR_PALETTE.length;
      }
      usedSlots.add(slot);
    }
    assigned.set(key, USER_COLOR_PALETTE[slot]);
  }
  return assigned;
}

export function fmtStorageGib(gib: number): string {
  const val = Math.max(0, Number(gib) || 0);
  if (val >= 1024 * 1024) return `${(val / (1024 * 1024)).toFixed(2)} PiB`;
  if (val >= 1024) return `${(val / 1024).toFixed(1)} TiB`;
  return `${Math.round(val)} GiB`;
}

export function fmtCompactGib(gib: number): string {
  const val = Math.max(0, Number(gib) || 0);
  if (val >= 1024) return `${(val / 1024).toFixed(val >= 10240 ? 1 : 2)}T`;
  return `${Math.round(val)}G`;
}

function shortenAcceleratorModel(rawModel?: string): string {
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

function shortenCpuNodeId(nodeId: string): string {
  return nodeId.replace(/^cpu-/, '');
}

function resolveQuickLaunches(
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

function resolvePartition(host: RawComputeNode, cfg: ComputePortalCfg): string {
  const nodeKey = host.nodeId || host.id || host.hostName || '';
  const cfgPart = cfg?.nodePartitions?.[nodeKey];
  if (cfgPart && cfgPart.trim()) return cfgPart.trim();
  const sched = host.scheduler;
  if (sched?.primaryPartition) return String(sched.primaryPartition);
  if (Array.isArray(sched?.partitions) && sched.partitions.length > 0) return String(sched.partitions[0]);
  return '';
}

function dedupeStorage(vols: RawStorageVolume[]): RawStorageVolume[] {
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

function resolveScopedHostUsage(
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

export function buildCommonsSceneGraph(
  envelope: ComputeLiveEnvelope,
  cfg: ComputePortalCfg,
  viewerUsername = '',
  locatableNodeIds: Set<string> = new Set(),
  isDemo = false,
): CommonsSceneGraph {
  const snap = envelope.snapshot || {};
  const rawNodes = Array.isArray(snap.nodes) ? snap.nodes : [];
  const rawUsers = Array.isArray(snap.userResources) ? snap.userResources : [];
  const viewerKey = normalizeUserKey(viewerUsername);

  const userMetaMap = new Map<string, { userId: string; displayName: string; raw: RawUserResource }>();
  const allCandidateUserKeys = new Set<string>();

  for (const u of rawUsers) {
    const uid = String(u.userId || u.account || u.user || '').trim();
    const key = normalizeUserKey(uid);
    if (!key) continue;
    allCandidateUserKeys.add(key);
    userMetaMap.set(key, {
      userId: uid,
      displayName: String(u.displayName || uid).trim(),
      raw: u,
    });
  }

  for (const h of rawNodes) {
    for (const g of h.gpus || []) {
      for (const od of g.ownerDetails || []) {
        const uid = String(od.userId || '').trim();
        if (uid && uid !== 'service') {
          allCandidateUserKeys.add(normalizeUserKey(uid));
        }
      }
    }
    for (const tu of h.topUsers || []) {
      const uid = String(tu.account || tu.userKey || '').trim();
      if (uid) allCandidateUserKeys.add(normalizeUserKey(uid));
    }
  }

  const userColorMap = buildCollisionFreeUserColors(allCandidateUserKeys);
  const colorForUser = (uKey: string): string => userColorMap.get(uKey) || hashUserColor(uKey);

  const interactiveAccelHosts: RawComputeNode[] = [];
  const serviceAccelHosts: RawComputeNode[] = [];
  const bigmemCpuHosts: RawComputeNode[] = [];
  const bladeCpuHosts: RawComputeNode[] = [];

  for (const h of rawNodes) {
    const discrete = (h.gpus || []).filter((g) => g.vendor !== 'apple');
    if (discrete.length > 0) {
      const hasServiceCards = discrete.some((g) => g.state === 'service');
      const hasInteractiveCards = discrete.some((g) => g.state === 'active' || g.state === 'hold');
      const isInferenceHost =
        h.nodeMode === 'inference_service' || (hasServiceCards && !hasInteractiveCards);
      if (isInferenceHost) {
        serviceAccelHosts.push(h);
      } else {
        interactiveAccelHosts.push(h);
      }
    } else {
      const totalMemGib = (Number(h.memTotalMib) || 0) / 1024;
      const isBigMem =
        totalMemGib >= 500 ||
        String(h.hardwareGroup || '').includes('bigmem') ||
        String(h.nodeId || h.id || '').includes('bigmem') ||
        String(h.nodeId || h.id || '').includes('epyc');
      if (isBigMem) bigmemCpuHosts.push(h);
      else bladeCpuHosts.push(h);
    }
  }

  interactiveAccelHosts.sort((a, b) => (b.gpus?.length || 0) - (a.gpus?.length || 0));

  const avatars: ResearcherAvatar3D[] = [];
  const accelPlatforms: AccelPlatform3D[] = [];
  const llmReactors: AccelPlatform3D[] = [];

  let dispatchCardsFree = 0;
  let dispatchCardsHold = 0;
  let dispatchCardsLowUtil = 0;
  let dispatchCardsTotal = 0;
  let serviceCardsTotal = 0;

  const wideHosts = interactiveAccelHosts.filter((h) => (h.gpus?.length || 0) >= 12);
  const stdHosts = interactiveAccelHosts.filter((h) => (h.gpus?.length || 0) < 12);

  const placeAccelHost = (
    h: RawComputeNode,
    centerPos: [number, number, number],
    isInferenceService: boolean,
  ): AccelPlatform3D => {
    const nodeId = String(h.nodeId || h.id || h.hostName || 'node');
    const discrete = (h.gpus || []).filter((g) => g.vendor !== 'apple');
    const ok = h.ok !== false;
    const partitionId = resolvePartition(h, cfg);
    const isWide = discrete.length >= 12;
    const schedState = String(h.scheduler?.state || '').toLowerCase();
    const isDrained =
      Boolean(h.scheduler?.isDrained) || schedState.includes('drain') || schedState.includes('down');

    const cols = isInferenceService
      ? Math.max(1, discrete.length)
      : isWide
        ? 8
        : Math.min(4, Math.max(1, Math.ceil(discrete.length / 2)));
    const rows = isInferenceService ? 1 : Math.max(1, Math.ceil(discrete.length / cols));
    const stepX = 0.74;
    const stepZ = 0.98;
    const deckW = isInferenceService ? 3.15 : cols * stepX + 0.72;
    const deckD = isInferenceService ? 3.15 : rows * stepZ + 0.92;

    let freeCards = 0;
    let holdCards = 0;
    let lowUtilCards = 0;
    let activeCards = 0;
    let serviceCards = 0;
    let reservedCards = 0;
    let totalVramGib = 0;
    let usedVramGib = 0;
    let freeVramGib = 0;
    let utilSum = 0;
    const liveServiceOwners = new Set<string>();

    const ownerStats = new Map<
      string,
      {
        userId: string;
        userKey: string;
        displayName: string;
        colorHex: string;
        cards: number;
        holdCount: number;
        lowUtilCount: number;
        vramGib: number;
        utilSum: number;
        sumX: number;
        preferredPod: PodSlot3D;
        preferredRowIdx: number;
      }
    >();

    const pods: PodSlot3D[] = discrete.map((g, idx) => {
      const colIdx = idx % cols;
      const rowIdx = Math.floor(idx / cols);
      const lx = (colIdx - (cols - 1) / 2) * stepX;
      const lz = (rowIdx - (rows - 1) / 2) * stepZ - 0.06;
      const worldPos: [number, number, number] = [centerPos[0] + lx, centerPos[1] + 0.14, centerPos[2] + lz];

      const vtMib = typeof g.memTotalMib === 'number' ? g.memTotalMib : Number(g.vramTotalMib) || 0;
      const vuMib = typeof g.memUsedMib === 'number' ? g.memUsedMib : Number(g.vramUsedMib) || 0;
      const vtGib = vtMib / 1024;
      const vuGib = vuMib / 1024;
      const util = Math.max(0, Math.min(100, Number(g.utilPct) || 0));

      totalVramGib += vtGib;
      usedVramGib += vuGib;
      freeVramGib += Math.max(0, vtGib - vuGib);
      utilSum += util;

      const rawState = String(g.state || 'free');
      let state: GpuSlotState = 'free';
      if (!ok) {
        state = 'offline';
      } else if (isInferenceService || rawState === 'service') {
        if (rawState === 'service') {
          state = 'service';
          serviceCards += 1;
          for (const d of g.ownerDetails || []) {
            const cleanOw = String(d?.serviceName || d?.displayName || '').trim();
            if (cleanOw && !GENERIC_SERVICE_OWNERS.has(cleanOw)) {
              liveServiceOwners.add(cleanOw);
            }
          }
        } else if (rawState === 'reserved' || isDrained) {
          state = 'reserved';
          reservedCards += 1;
        } else {
          state = 'free';
          freeCards += 1;
        }
      } else if (rawState === 'reserved') {
        state = 'reserved';
        reservedCards += 1;
      } else if (rawState === 'hold') {
        state = 'hold';
        holdCards += 1;
      } else if (rawState === 'free') {
        state = 'free';
        freeCards += 1;
      } else {
        state = 'active';
        activeCards += 1;
      }

      const isLowUtil =
        state === 'hold' || (state === 'active' && util <= 5 && (vuGib >= 1.0 || Boolean(g.ownerDetails?.length)));
      if (!isInferenceService && isLowUtil) {
        lowUtilCards += 1;
      }

      const firstOwner = (g.ownerDetails || [])[0];
      const rawOwnerId = String(firstOwner?.userId || '').trim();
      const ownerId = rawOwnerId === 'service' ? '' : rawOwnerId;
      const ownerKey = ownerId ? normalizeUserKey(ownerId) : '';
      const meta = ownerKey ? userMetaMap.get(ownerKey) : undefined;
      const ownerName = ownerKey
        ? String(firstOwner?.displayName || meta?.displayName || ownerId).trim()
        : '';
      const ownerColorHex = ownerKey ? colorForUser(ownerKey) : '#38bdf8';
      const svcLabel = String(firstOwner?.serviceName || h.serviceSummary || '').trim();

      const prefix =
        g.vendor === 'ppu' ? `PPU #${g.index}` : g.vendor === 'ascend' ? `NPU #${g.index}` : `GPU #${g.index}`;

      const pod: PodSlot3D = {
        id: `${nodeId}:slot-${g.index}`,
        nodeId,
        index: g.index,
        prefixLabel: prefix,
        modelShort: shortenAcceleratorModel(g.name),
        state,
        isLowUtil,
        utilPct: util,
        vramUsedGib: vuGib,
        vramTotalGib: vtGib,
        vramRatio: vtGib > 0 ? Math.max(0, Math.min(1, vuGib / vtGib)) : 0,
        tempC: typeof g.tempC === 'number' ? g.tempC : null,
        powerW: typeof g.powerW === 'number' ? g.powerW : null,
        ownerId,
        ownerKey,
        ownerName,
        ownerColorHex,
        serviceLabel: svcLabel,
        localOffset: [lx, 0.14, lz],
        worldPos,
      };

      if (!isInferenceService && ownerKey && (state === 'active' || state === 'hold')) {
        const ownerCardVram =
          typeof firstOwner?.vramMib === 'number' && firstOwner.vramMib > 0
            ? firstOwner.vramMib / 1024
            : vuGib;
        const prev = ownerStats.get(ownerKey);
        if (!prev) {
          ownerStats.set(ownerKey, {
            userId: ownerId,
            userKey: ownerKey,
            displayName: ownerName || ownerId,
            colorHex: ownerColorHex,
            cards: 1,
            holdCount: state === 'hold' ? 1 : 0,
            lowUtilCount: isLowUtil ? 1 : 0,
            vramGib: ownerCardVram,
            utilSum: util,
            sumX: lx,
            preferredPod: pod,
            preferredRowIdx: rowIdx,
          });
        } else {
          prev.cards += 1;
          if (state === 'hold') prev.holdCount += 1;
          if (isLowUtil) prev.lowUtilCount += 1;
          prev.vramGib += ownerCardVram;
          prev.utilSum += util;
          prev.sumX += lx;
          if ((isLowUtil && !prev.preferredPod.isLowUtil) || rowIdx > prev.preferredRowIdx) {
            prev.preferredPod = pod;
            prev.preferredRowIdx = rowIdx;
          }
        }
      }

      return pod;
    });

    if (ok) {
      if (isInferenceService) {
        serviceCardsTotal += serviceCards;
        if (freeCards > 0) {
          dispatchCardsTotal += freeCards;
          dispatchCardsFree += freeCards;
        }
      } else {
        dispatchCardsTotal += discrete.length;
        dispatchCardsFree += freeCards;
        dispatchCardsHold += holdCards;
        dispatchCardsLowUtil += lowUtilCards;
      }
    }

    // Strict alignment with PR #36 (web/js/compute/state.js): live h.serviceSummary takes precedence over generic/card owner labels
    const trimmedSummary = typeof h.serviceSummary === 'string' ? h.serviceSummary.trim() : '';
    const hasRichSummary = Boolean(trimmedSummary && !GENERIC_SERVICE_OWNERS.has(trimmedSummary));
    const resolvedServiceSummary =
      serviceCards > 0
        ? hasRichSummary
          ? trimmedSummary
          : liveServiceOwners.size > 0
            ? [...liveServiceOwners].join(' + ')
            : '公共服务专用'
        : liveServiceOwners.size > 0
          ? [...liveServiceOwners].join(' + ')
          : '当前无常驻服务加载';

    const sortedOwners = [...ownerStats.values()].sort(
      (a, b) => b.cards - a.cards || b.vramGib - a.vramGib,
    );

    const ownerShares: PlatformOwnerShare[] = sortedOwners.map((o) => ({
      userId: o.userId,
      userKey: o.userKey,
      displayName: o.displayName,
      colorHex: o.colorHex,
      cards: o.cards,
      lowUtilCards: o.lowUtilCount,
      vramGib: o.vramGib,
      avgUtilPct: Math.round(o.utilSum / Math.max(1, o.cards)),
    }));

    // Keep all GPU researchers along the front corridor with wide X separation & deep 2-tier vertical stagger
    const ownerCount = sortedOwners.length;
    sortedOwners.forEach((o, idx) => {
      const avgUtil = Math.round(o.utilSum / Math.max(1, o.cards));
      const allLowUtil = o.lowUtilCount >= o.cards || o.holdCount > 0;
      const stance = allLowUtil ? 'hold' : 'active';

      let localX = o.sumX / Math.max(1, o.cards);
      if (ownerCount === 2) {
        const halfSpread = isWide ? 1.95 : Math.max(1.48, deckW * 0.39);
        localX = idx === 0 ? -halfSpread : halfSpread;
      } else if (ownerCount >= 3) {
        const span = isWide ? Math.min(4.8, deckW - 1.2) : Math.max(3.15, deckW - 0.32);
        localX = -span / 2 + (idx / Math.max(1, ownerCount - 1)) * span;
      }

      const worldZ = centerPos[2] + deckD / 2 - 0.05;
      const sideTilt = idx % 2 === 0 ? -0.32 : 0.32;
      const rotY = Math.PI + sideTilt;
      // Generous 0.54-unit vertical stagger (+0.08 extra when stance === 'hold' because ResearcherAvatar subtracts 0.08)
      const baseTierY = ownerCount >= 2 && idx % 2 === 1 ? 1.44 : 0.88;
      const badgeLiftY = stance === 'hold' ? baseTierY + 0.08 : baseTierY;

      const metricBadge = `${o.cards}卡·${fmtCompactGib(o.vramGib)}`;
      const lowUtilHint =
        o.lowUtilCount > 0
          ? o.lowUtilCount === o.cards
            ? `算力${avgUtil}%`
            : `${o.lowUtilCount}卡≤5%`
          : undefined;

      avatars.push({
        id: `avatar:${nodeId}:${o.userKey}`,
        userId: o.userId,
        userKey: o.userKey,
        displayName: o.displayName,
        colorHex: o.colorHex,
        stance,
        isViewer: Boolean(viewerKey && o.userKey === viewerKey),
        nodeId,
        slotId: o.preferredPod.id,
        worldPos: [centerPos[0] + localX, 0, worldZ],
        rotationY: rotY,
        badgeLiftY,
        metricBadge,
        lowUtilHint,
        summaryTag: `${o.displayName} · ${nodeId}: ${metricBadge} (算力${avgUtil}%)`,
      });
    });

    const firstCard = discrete[0];
    const perCardGib =
      firstCard && (firstCard.memTotalMib || firstCard.vramTotalMib)
        ? `${Math.round(((firstCard.memTotalMib ?? firstCard.vramTotalMib) || 0) / 1024)}GB`
        : '';
    const specSummary = firstCard
      ? `${discrete.length}× ${shortenAcceleratorModel(firstCard.name)}${perCardGib ? ` · ${perCardGib}` : ''}`
      : `${discrete.length} 卡`;

    const hostCores = Number(h.cpuCores || h.cpuCoresTotal) || 0;
    const cpuUtil = Number(h.cpuUtilPct1m ?? h.cpuPct) || 0;
    const freeCores =
      typeof h.scheduler?.idleCores === 'number'
        ? h.scheduler.idleCores
        : Math.max(0, Math.round(hostCores * (1 - cpuUtil / 100)));
    const memTotalGib = (Number(h.memTotalMib) || 0) / 1024;
    const memAvailGib = (Number(h.memAvailMib) || 0) / 1024;

    return {
      nodeId,
      title: nodeId,
      specSummary,
      partitionId,
      ok,
      isWideHost: isWide,
      isInferenceService,
      serviceSummary: resolvedServiceSummary,
      position: centerPos,
      deckSize: [deckW, deckD],
      freeCards,
      holdCards,
      lowUtilCards,
      activeCards,
      serviceCards,
      reservedCards,
      totalCards: discrete.length,
      usedVramGib,
      freeVramGib,
      totalVramGib,
      avgUtilPct: discrete.length > 0 ? Math.round(utilSum / discrete.length) : 0,
      cpuCores: hostCores,
      freeCores,
      memUsedGib: Math.max(0, memTotalGib - memAvailGib),
      memTotalGib,
      canLocateInfra: locatableNodeIds.has(nodeId),
      quickLaunches: resolveQuickLaunches(cfg, nodeId, partitionId, true, freeCards, ok, isInferenceService),
      ownerShares,
      pods,
    };
  };

  // Layout wide accelerator hosts at rear-center of Zone C (z = -0.85)
  wideHosts.forEach((h, idx) => {
    const x = 2.05 + (idx - (wideHosts.length - 1) / 2) * 7.1;
    accelPlatforms.push(placeAccelHost(h, [x, 0, -0.85], false));
  });

  // Layout standard 4-8 card accelerator hosts in front row of Zone C (z = +3.45)
  stdHosts.forEach((h, idx) => {
    const zRow = wideHosts.length > 0 ? 3.45 : 1.35;
    const spacingX = 5.85;
    const baseCenter = 2.15;
    const x = baseCenter + (idx - (stdHosts.length - 1) / 2) * spacingX;
    accelPlatforms.push(placeAccelHost(h, [x, 0, zRow], false));
  });

  // Layout Public LLM Inference Service Reactors on Far-Right Zone D (x = +9.15)
  serviceAccelHosts.forEach((h, idx) => {
    const z = 0.75 + (idx - (serviceAccelHosts.length - 1) / 2) * 3.85;
    llmReactors.push(placeAccelHost(h, [9.15, 0, z], true));
  });

  // Layout Zone B (Left Wing): BigMem Liquid-Cooled Towers & Parallel Slurm CPU Blade Racks
  const cpuNodes: CpuNode3D[] = [];
  const buildCpuNode3D = (
    h: RawComputeNode,
    archetype: 'bigmem' | 'blade',
    pos: [number, number, number],
  ): CpuNode3D => {
    const nodeId = String(h.nodeId || h.id || h.hostName || 'cpu-node');
    const ok = h.ok !== false;
    const partitionId = resolvePartition(h, cfg);
    const totalCores = Number(h.scheduler?.totalCores ?? h.cpuCores ?? h.cpuCoresTotal) || 0;
    const cpuUtilPct = Math.max(0, Math.min(100, Number(h.cpuUtilPct1m ?? h.cpuPct) || 0));
    const allocCores =
      typeof h.scheduler?.allocCores === 'number'
        ? h.scheduler.allocCores
        : Math.round((totalCores * cpuUtilPct) / 100);
    const freeCores =
      typeof h.scheduler?.idleCores === 'number'
        ? h.scheduler.idleCores
        : Math.max(0, totalCores - allocCores);
    const memTotalGib = (Number(h.memTotalMib) || 0) / 1024;
    const memAvailGib = (Number(h.memAvailMib) || 0) / 1024;
    const memUsedGib = Math.max(0, memTotalGib - memAvailGib);

    const hostKeys = new Set(
      [h.nodeId, h.id, h.hostName, h.collectorHost].filter((x): x is string => Boolean(x)),
    );

    const matchedUsersMap = new Map<
      string,
      { userId: string; userKey: string; displayName: string; cpuCores: number; memGib: number; colorHex: string }
    >();

    for (const u of rawUsers) {
      const uid = String(u.userId || u.account || u.user || '').trim();
      const uKey = normalizeUserKey(uid);
      if (!uKey) continue;
      const scoped = resolveScopedHostUsage(u, hostKeys);
      if (scoped.matched && (scoped.cpuCores >= 0.5 || scoped.memGib >= 4)) {
        matchedUsersMap.set(uKey, {
          userId: uid,
          userKey: uKey,
          displayName: String(u.displayName || uid),
          cpuCores: scoped.cpuCores,
          memGib: scoped.memGib,
          colorHex: colorForUser(uKey),
        });
      }
    }

    for (const tu of h.topUsers || []) {
      const uid = String(tu.account || tu.userKey || '').trim();
      const uKey = normalizeUserKey(uid);
      if (!uKey || matchedUsersMap.has(uKey)) continue;
      const cores = Number(tu.cpuCores) || 0;
      const mem = Number(tu.memGib) || 0;
      if (cores >= 0.5 || mem >= 4) {
        const meta = userMetaMap.get(uKey);
        matchedUsersMap.set(uKey, {
          userId: uid,
          userKey: uKey,
          displayName: String(tu.displayName || meta?.displayName || uid),
          cpuCores: cores,
          memGib: mem,
          colorHex: colorForUser(uKey),
        });
      }
    }

    const matchedUsers = [...matchedUsersMap.values()].sort(
      (a, b) => b.cpuCores - a.cpuCores || b.memGib - a.memGib,
    );

    const schedState = String(h.scheduler?.state || '').toLowerCase();
    const isDrained = Boolean(h.scheduler?.isDrained) || schedState.includes('drain') || schedState.includes('down');

    return {
      nodeId,
      title: nodeId,
      shortId: shortenCpuNodeId(nodeId),
      archetype,
      partitionId,
      ok,
      isDrained,
      position: pos,
      totalCores,
      allocCores,
      freeCores,
      cpuUtilPct,
      coreRatio: totalCores > 0 ? Math.max(0, Math.min(1, allocCores / totalCores)) : cpuUtilPct / 100,
      memUsedGib,
      memTotalGib,
      memRatio: memTotalGib > 0 ? Math.max(0, Math.min(1, memUsedGib / memTotalGib)) : 0,
      leadColorHex: matchedUsers[0]?.colorHex || null,
      canLocateInfra: locatableNodeIds.has(nodeId),
      quickLaunches: resolveQuickLaunches(cfg, nodeId, partitionId, false, 0, ok, false),
      topUsers: matchedUsers.slice(0, 4),
    };
  };

  // BigMem row at Left Wing rear (z = -1.05, wider stepX = 2.36 so staggered plaques never touch)
  const bigmemBuilt: CpuNode3D[] = [];
  bigmemCpuHosts.forEach((h, idx) => {
    const stepX = 2.36;
    const startX = -9.68;
    const built = buildCpuNode3D(h, 'bigmem', [startX + idx * stepX, 0, -1.05]);
    cpuNodes.push(built);
    bigmemBuilt.push(built);
  });

  // Blade CPU grid in Left Wing middle/front (rows of up to 4 racks at z = +1.85 and z = +3.85)
  const bladeBuilt: CpuNode3D[] = [];
  bladeCpuHosts.forEach((h, idx) => {
    const cols = 4;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = -9.75 + col * 1.56;
    const z = (bigmemCpuHosts.length > 0 ? 1.85 : -0.45) + row * 2.0;
    const built = buildCpuNode3D(h, 'blade', [x, 0, z]);
    cpuNodes.push(built);
    bladeBuilt.push(built);
  });

  // Spawn consolidated, collision-free CPU Wing Researcher Avatars (up to 2 on BigMem + up to 2 on Blade Wing)
  const spawnWingAvatars = (
    wingNodes: CpuNode3D[],
    wingId: 'bigmem' | 'blade',
    wingTitle: string,
    anchorZ: number,
    baseXs: number[],
  ) => {
    if (wingNodes.length === 0) return;
    const agg = new Map<
      string,
      {
        userId: string;
        userKey: string;
        displayName: string;
        colorHex: string;
        cores: number;
        memGib: number;
        nodesCount: number;
        bestNode: CpuNode3D;
      }
    >();
    for (const cn of wingNodes) {
      if (!cn.ok) continue;
      for (const tu of cn.topUsers) {
        const prev = agg.get(tu.userKey);
        if (!prev) {
          agg.set(tu.userKey, {
            userId: tu.userId,
            userKey: tu.userKey,
            displayName: tu.displayName,
            colorHex: tu.colorHex,
            cores: tu.cpuCores,
            memGib: tu.memGib,
            nodesCount: 1,
            bestNode: cn,
          });
        } else {
          prev.cores += tu.cpuCores;
          prev.memGib += tu.memGib;
          prev.nodesCount += 1;
          if (tu.memGib > (prev.bestNode.topUsers[0]?.memGib || 0)) {
            prev.bestNode = cn;
          }
        }
      }
    }
    const topWingUsers = [...agg.values()]
      .filter((u) => u.cores >= 2 || u.memGib >= 16)
      .sort((a, b) => b.cores - a.cores || b.memGib - a.memGib)
      .slice(0, 2);

    topWingUsers.forEach((u, idx) => {
      const xPos = baseXs[idx] ?? u.bestNode.position[0];
      const metricBadge = `${Math.round(u.cores)}核·${fmtCompactGib(u.memGib)}`;
      const tierY =
        wingId === 'blade'
          ? 0.84
          : idx % 2 === 1
            ? 1.36
            : 0.88;
      avatars.push({
        id: `avatar:cpu-${wingId}:${u.userKey}`,
        userId: u.userId,
        userKey: u.userKey,
        displayName: u.displayName,
        colorHex: u.colorHex,
        stance: 'active',
        isViewer: Boolean(viewerKey && u.userKey === viewerKey),
        nodeId: u.bestNode.nodeId,
        worldPos: [xPos, 0, anchorZ],
        rotationY: Math.PI + (idx % 2 === 0 ? -0.25 : 0.25),
        badgeLiftY: tierY,
        metricBadge,
        lowUtilHint: `${wingTitle}${u.nodesCount > 1 ? `×${u.nodesCount}` : ''}`,
        summaryTag: `${u.displayName} · ${wingTitle}: ${metricBadge} (${u.nodesCount}节点)`,
      });
    });
  };

  spawnWingAvatars(bigmemBuilt, 'bigmem', '大内存', -0.08, [-9.05, -5.35]);
  const bladeFrontZ =
    bladeBuilt.length > 0 ? Math.max(...bladeBuilt.map((b) => b.position[2])) + 1.05 : 4.85;
  spawnWingAvatars(bladeBuilt, 'blade', '刀片池', bladeFrontZ, [-9.05, -4.95]);

  // Build compact Blade Row Group Summaries elevated cleanly above each blade row
  const cpuBladeGroups: CpuBladeGroupSummary3D[] = [];
  if (bladeBuilt.length > 0) {
    const rowBuckets = new Map<number, CpuNode3D[]>();
    bladeBuilt.forEach((b, idx) => {
      const r = Math.floor(idx / 4);
      const list = rowBuckets.get(r) || [];
      list.push(b);
      rowBuckets.set(r, list);
    });
    for (const [rIdx, rNodes] of rowBuckets.entries()) {
      const rawAvgX = rNodes.reduce((s, n) => s + n.position[0], 0) / rNodes.length;
      const avgX = Math.max(-8.15, rawAvgX);
      const rowZ = rNodes[0].position[2];
      const allocCores = rNodes.reduce((s, n) => s + n.allocCores, 0);
      const totalCores = rNodes.reduce((s, n) => s + n.totalCores, 0);
      const freeCores = rNodes.reduce((s, n) => s + n.freeCores, 0);
      const usedMemGib = rNodes.reduce((s, n) => s + n.memUsedGib, 0);
      const totalMemGib = rNodes.reduce((s, n) => s + n.memTotalGib, 0);

      const ownerAgg = new Map<
        string,
        { userKey: string; displayName: string; colorHex: string; cores: number; memGib: number }
      >();
      for (const n of rNodes) {
        for (const tu of n.topUsers) {
          const cur = ownerAgg.get(tu.userKey) || {
            userKey: tu.userKey,
            displayName: tu.displayName,
            colorHex: tu.colorHex,
            cores: 0,
            memGib: 0,
          };
          cur.cores += tu.cpuCores;
          cur.memGib += tu.memGib;
          ownerAgg.set(tu.userKey, cur);
        }
      }
      const prefixSample = rNodes[0].shortId.split('-')[0] || 'cpu';
      cpuBladeGroups.push({
        id: `blade-row-${rIdx}`,
        label: `${prefixSample} ×${rNodes.length}`,
        position: [avgX, 1.50, rowZ + 0.05],
        nodeCount: rNodes.length,
        allocCores,
        totalCores,
        freeCores,
        usedMemGib,
        totalMemGib,
        topOwners: [...ownerAgg.values()]
          .sort((a, b) => b.cores - a.cores || b.memGib - a.memGib)
          .slice(0, 2),
      });
    }
  }

  // Zone A (Rear Gallery Deck z = -5.85): Shared Storage Silos & Cold Archive Vaults
  const sortedVols = dedupeStorage(Array.isArray(snap.storageVolumes) ? snap.storageVolumes : []);
  const writableVols = sortedVols.filter((v) => !v.readOnly && v.poolRole !== 'cold_archive');
  const coldVols = sortedVols.filter((v) => Boolean(v.readOnly || v.poolRole === 'cold_archive'));

  let writableFreeGibSum = 0;
  const storageUnits: StorageUnit3D[] = [];

  writableVols.forEach((v, idx) => {
    const totalGib = Number(v.totalGib) || 0;
    const usedGib = Number(v.usedGib) || 0;
    const freeGib = Math.max(0, totalGib - usedGib);
    writableFreeGibSum += freeGib;
    const usedPct = typeof v.usedPct === 'number' ? v.usedPct : totalGib > 0 ? (usedGib / totalGib) * 100 : 0;
    const x = -8.35 + idx * 4.15;
    storageUnits.push({
      id: String(v.id || v.sharedKey || `silo-${idx}`),
      shortTitle: String(v.shortTitle || v.label || v.mount || '共享高速池'),
      mountPath: String(v.mount || ''),
      archetype: v.poolRole === 'ai_primary' ? 'silo_primary' : 'silo_active',
      readOnly: false,
      position: [x, 0.22, -5.85],
      usedGib,
      totalGib,
      freeGib,
      usedPct: Math.max(0, Math.min(100, usedPct)),
      capacityText: String(v.capacityLabel || fmtStorageGib(totalGib)),
      freeText: fmtStorageGib(freeGib),
      healthTag: String(v.healthTag || ''),
      hasOwlPerch: false,
    });
  });

  coldVols.forEach((v, idx) => {
    const totalGib = Number(v.totalGib) || 0;
    const usedGib = Number(v.usedGib) || 0;
    const freeGib = Math.max(0, totalGib - usedGib);
    const usedPct = typeof v.usedPct === 'number' ? v.usedPct : totalGib > 0 ? (usedGib / totalGib) * 100 : 0;
    const x = 0.95 + idx * 3.55;
    storageUnits.push({
      id: String(v.id || v.sharedKey || `vault-${idx}`),
      shortTitle: String(v.shortTitle || v.label || v.mount || '冷归档池'),
      mountPath: String(v.mount || ''),
      archetype: 'cold_vault',
      readOnly: true,
      position: [x, 0.22, -5.85],
      usedGib,
      totalGib,
      freeGib,
      usedPct: Math.max(0, Math.min(100, usedPct)),
      capacityText: String(v.capacityLabel || fmtStorageGib(totalGib)),
      freeText: fmtStorageGib(freeGib),
      healthTag: String(v.healthTag || ''),
      hasOwlPerch: idx === 0,
    });
  });

  // Slurm Dispatch Waiting Lounge (front-left corner)
  const loungePos: [number, number, number] = [-7.35, 0, 6.45];
  const pendingJobs = Number(snap.scheduler?.summary?.pendingJobs) || 0;
  const runningJobs = Number(snap.scheduler?.summary?.runningJobs) || 0;
  const queuedAvatarCount = Math.min(3, pendingJobs);
  for (let qi = 0; qi < queuedAvatarCount; qi += 1) {
    avatars.push({
      id: `avatar:queue:${qi}`,
      userId: `queue_${qi + 1}`,
      userKey: `queue_${qi + 1}`,
      displayName: `排队作业 #${qi + 1}`,
      colorHex: '#64748b',
      stance: 'queued',
      isViewer: false,
      nodeId: 'slurm-queue',
      worldPos: [loungePos[0] - 0.55 + qi * 0.62, 0, loungePos[2] - 0.05],
      rotationY: 0.45,
      badgeLiftY: 0.94,
      metricBadge: '排队候补',
      summaryTag: '等待指定分区配额释放 · 其余空闲绿灯舱位可直连',
    });
  }

  // Build Cross-Node User Constellation Profiles & Quantitative Usage Leaderboard
  const nodePosLookup = new Map<string, [number, number, number]>();
  for (const p of accelPlatforms) nodePosLookup.set(p.nodeId, [p.position[0], 0.9, p.position[2]]);
  for (const c of cpuNodes) nodePosLookup.set(c.nodeId, [c.position[0], 1.25, c.position[2]]);

  const primarySilo = storageUnits.find((s) => !s.readOnly) || storageUnits[0];
  const constellationMap = new Map<string, UserConstellationProfile>();
  const userGpuNodeBreakdown = new Map<string, Map<string, number>>();
  const userDistinctHosts = new Map<string, Set<string>>();

  const ensureProfile = (userId: string, displayName?: string): UserConstellationProfile => {
    const uKey = normalizeUserKey(userId);
    const existing = constellationMap.get(uKey);
    if (existing) return existing;
    const meta = userMetaMap.get(uKey);
    const prof: UserConstellationProfile = {
      userId: meta?.userId || userId,
      userKey: uKey,
      displayName: displayName || meta?.displayName || userId,
      colorHex: colorForUser(uKey),
      isViewer: Boolean(viewerKey && uKey === viewerKey),
      activeCards: 0,
      holdCards: 0,
      lowUtilCards: 0,
      totalVramGib: 0,
      cpuCores: Number(meta?.raw.cpuCoresUsed) || 0,
      memGib: Number(meta?.raw.memUsedGib) || 0,
      storageGib: Number(meta?.raw.storageUsedGib) || 0,
      hostCount: 0,
      gpuNodesSummary: '',
      anchorPos: [0, 0.9, 0],
      targets: [],
    };
    constellationMap.set(uKey, prof);
    return prof;
  };

  for (const p of accelPlatforms) {
    for (const pod of p.pods) {
      if (!pod.ownerKey || (pod.state !== 'active' && pod.state !== 'hold')) continue;
      const prof = ensureProfile(pod.ownerId, pod.ownerName);
      if (pod.state === 'hold') prof.holdCards += 1;
      else prof.activeCards += 1;
      if (pod.isLowUtil) prof.lowUtilCards += 1;
      prof.totalVramGib += pod.vramUsedGib;

      const nodeMap = userGpuNodeBreakdown.get(prof.userKey) || new Map<string, number>();
      nodeMap.set(p.nodeId, (nodeMap.get(p.nodeId) || 0) + 1);
      userGpuNodeBreakdown.set(prof.userKey, nodeMap);

      const hSet = userDistinctHosts.get(prof.userKey) || new Set<string>();
      hSet.add(p.nodeId);
      userDistinctHosts.set(prof.userKey, hSet);

      prof.targets.push({
        kind: pod.isLowUtil ? 'gpu_hold' : 'gpu_active',
        label: `${p.nodeId} ${pod.prefixLabel}`,
        nodeId: p.nodeId,
        pos: [pod.worldPos[0], pod.worldPos[1] + 0.58, pod.worldPos[2]],
      });
    }
  }

  for (const u of rawUsers) {
    const uid = String(u.userId || u.account || u.user || '').trim();
    const uKey = normalizeUserKey(uid);
    if (!uKey) continue;
    const hasCompute =
      (Number(u.aiCardCount) || 0) > 0 ||
      (Number(u.cpuCoresUsed) || 0) >= 0.5 ||
      (Number(u.memUsedGib) || 0) >= 8 ||
      constellationMap.has(uKey);
    if (!hasCompute) continue;
    const prof = ensureProfile(uid, u.displayName);

    const hSet = userDistinctHosts.get(uKey) || new Set<string>();
    for (const ah of u.activeHosts || []) {
      if (ah) hSet.add(ah);
    }

    const hostEntries = u.hostUsage ? Object.entries(u.hostUsage) : [];
    for (const [hId, usage] of hostEntries) {
      const cores = Number(usage?.cpuCores) || 0;
      const mem = Number(usage?.memGib) || 0;
      if (cores >= 0.5 || mem >= 4) hSet.add(hId);
      const isCpuHost = cpuNodes.some((cn) => cn.nodeId === hId);
      if (!isCpuHost || (cores < 0.5 && mem < 4)) continue;
      const targetPos = nodePosLookup.get(hId);
      if (targetPos) {
        prof.targets.push({
          kind: 'cpu',
          label: `${hId} (${Math.round(cores)}核 · ${Math.round(mem)}G)`,
          nodeId: hId,
          pos: targetPos,
        });
      }
    }
    userDistinctHosts.set(uKey, hSet);

    if ((Number(u.storageUsedGib) || 0) > 0 && primarySilo) {
      prof.targets.push({
        kind: 'storage',
        label: `${primarySilo.shortTitle} (${fmtStorageGib(Number(u.storageUsedGib))})`,
        nodeId: primarySilo.id,
        pos: [primarySilo.position[0], primarySilo.position[1] + 1.15, primarySilo.position[2]],
      });
    }
  }

  for (const prof of constellationMap.values()) {
    prof.hostCount = userDistinctHosts.get(prof.userKey)?.size || 0;
    const nodeMap = userGpuNodeBreakdown.get(prof.userKey);
    if (nodeMap && nodeMap.size > 0) {
      prof.gpuNodesSummary = [...nodeMap.entries()]
        .map(([nId, cnt]) => `${nId.replace(/^ai-/, '')}×${cnt}`)
        .join(' + ');
    }
    const av = avatars.find((a) => a.userKey === prof.userKey);
    if (av) {
      prof.anchorPos = [av.worldPos[0], 0.82, av.worldPos[2]];
    } else if (prof.targets.length > 0) {
      prof.anchorPos = prof.targets[0].pos;
    }
  }

  const users = [...constellationMap.values()]
    .filter((u) => u.targets.length > 0 || u.activeCards + u.holdCards > 0 || u.cpuCores >= 1)
    .sort((a, b) => {
      if (a.isViewer !== b.isViewer) return a.isViewer ? -1 : 1;
      const cardsDiff = b.activeCards + b.holdCards - (a.activeCards + a.holdCards);
      if (cardsDiff !== 0) return cardsDiff;
      return b.cpuCores - a.cpuCores || b.memGib - a.memGib;
    });

  const freeDispatchTargets: CommonsSceneGraph['freeDispatchTargets'] = [];
  for (const p of accelPlatforms) {
    if (p.freeCards > 0) {
      freeDispatchTargets.push({
        label: `${p.nodeId} 空闲 ${p.freeCards} 卡`,
        pos: [p.position[0], 0.12, p.position[2]],
      });
    }
  }
  for (const c of cpuNodes) {
    if (c.freeCores >= 64 && freeDispatchTargets.length < 3) {
      freeDispatchTargets.push({
        label: `${c.nodeId} 空闲 ${c.freeCores} 核`,
        pos: [c.position[0], 0.12, c.position[2]],
      });
    }
  }

  const slurmTotalCores =
    Number(snap.scheduler?.summary?.totalCores) ||
    cpuNodes.reduce((acc, n) => acc + n.totalCores, 0);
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
      dispatchCardsLowUtil,
      dispatchCardsTotal,
      serviceCardsTotal,
      allCardsTotal: dispatchCardsTotal + serviceCardsTotal,
      slurmFreeCores,
      slurmTotalCores,
      runningJobs,
      pendingJobs,
      writableFreeText: writableVols.length > 0 ? fmtStorageGib(writableFreeGibSum) : '--',
      activeUsersCount: users.length,
    },
    accelPlatforms,
    llmReactors,
    cpuNodes,
    cpuBladeGroups,
    storageUnits,
    avatars,
    users,
    loungePos,
    freeDispatchTargets,
  };
}
