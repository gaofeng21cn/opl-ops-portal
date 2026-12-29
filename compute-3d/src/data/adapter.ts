import { CAMPUS_FACTION_PALETTE } from '../scene/themePalette';
import type {
  AccelPlatform3D,
  CommonsSceneGraph,
  ComputeLiveEnvelope,
  ComputePortalCfg,
  CpuNode3D,
  CpuNodeUserSlice,
  GpuSlotState,
  LogisticsRoute3D,
  PodSlot3D,
  QuickLaunchResolvedLink,
  RawComputeNode,
  RawStorageVolume,
  RawUserResource,
  ResearcherAvatar3D,
  StorageUnit3D,
  TerritoryPatch3D,
  UserConstellationProfile,
} from '../types';

const GENERIC_SERVICE_OWNERS = new Set(['公共推理网关', '公共推理服务']);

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

function buildTerritoryPatches(nodeId: string, pods: PodSlot3D[]): TerritoryPatch3D[] {
  const byOwner = new Map<string, PodSlot3D[]>();
  for (const p of pods) {
    if (!p.ownerKey || (p.state !== 'active' && p.state !== 'hold')) continue;
    const list = byOwner.get(p.ownerKey);
    if (list) list.push(p);
    else byOwner.set(p.ownerKey, [p]);
  }

  const patches: TerritoryPatch3D[] = [];
  for (const [userKey, owned] of byOwner.entries()) {
    // Group pods into contiguous horizontal/vertical clusters so each cluster gets a clean seamless floor carpet
    const remaining = [...owned];
    let clusterIdx = 0;
    while (remaining.length > 0) {
      const seed = remaining.shift()!;
      const group: PodSlot3D[] = [seed];
      let expanded = true;
      while (expanded) {
        expanded = false;
        for (let i = remaining.length - 1; i >= 0; i -= 1) {
          const cand = remaining[i]!;
          const near = group.some(
            (g) =>
              Math.abs(g.localOffset[0] - cand.localOffset[0]) <= 0.85 &&
              Math.abs(g.localOffset[2] - cand.localOffset[2]) <= 1.05,
          );
          if (near) {
            group.push(cand);
            remaining.splice(i, 1);
            expanded = true;
          }
        }
      }

      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      let utilSum = 0;
      let holdCount = 0;
      for (const g of group) {
        minX = Math.min(minX, g.localOffset[0]);
        maxX = Math.max(maxX, g.localOffset[0]);
        minZ = Math.min(minZ, g.localOffset[2]);
        maxZ = Math.max(maxZ, g.localOffset[2]);
        utilSum += g.utilPct;
        if (g.state === 'hold') holdCount += 1;
      }
      const padX = 0.34;
      const padZ = 0.38;
      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const sizeX = maxX - minX + padX * 2;
      const sizeZ = maxZ - minZ + padZ * 2;
      const first = group[0]!;

      patches.push({
        id: `${nodeId}:terr:${userKey}:${clusterIdx}`,
        nodeId,
        userKey,
        displayName: first.ownerName || first.ownerId,
        colorHex: first.ownerColor,
        cardCount: group.length,
        holdCount,
        hasHold: holdCount > 0,
        avgUtilPct: group.length > 0 ? utilSum / group.length : 0,
        localCenter: [cx, cz],
        localSize: [sizeX, sizeZ],
        // Tuck miniature faction flag cleanly at the outer rear-left corner of the carpet
        flagLocalPos: [minX - 0.24, 0.145, minZ - 0.28],
      });
      clusterIdx += 1;
    }
  }
  return patches;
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

  // Assign deterministic non-colliding faction colors sorted by resource prominence
  const sortedUserIds = [...rawUsers]
    .sort((a, b) => {
      const scoreA = (Number(a.aiCardCount) || 0) * 20 + (Number(a.cpuCoresUsed) || 0);
      const scoreB = (Number(b.aiCardCount) || 0) * 20 + (Number(b.cpuCoresUsed) || 0);
      return scoreB - scoreA;
    })
    .map((u) => normalizeUserKey(u.userId || u.account || u.user))
    .filter(Boolean);

  const userColorMap = new Map<string, string>();
  const usedPaletteIdx = new Set<number>();
  sortedUserIds.forEach((uKey, idx) => {
    const slotIdx = idx < CAMPUS_FACTION_PALETTE.length ? idx : idx % CAMPUS_FACTION_PALETTE.length;
    userColorMap.set(uKey, CAMPUS_FACTION_PALETTE[slotIdx]!);
    usedPaletteIdx.add(slotIdx);
  });

  const getUserColor = (uKey: string): string => {
    if (!uKey) return '#64748b';
    const hit = userColorMap.get(uKey);
    if (hit) return hit;
    const fallback = hashUserColor(uKey);
    userColorMap.set(uKey, fallback);
    return fallback;
  };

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

  // Partition nodes into: Interactive Accel, Public LLM Service, BigMem CPU, Blade CPU
  const interactiveAccelHosts: RawComputeNode[] = [];
  const serviceAccelHosts: RawComputeNode[] = [];
  const bigmemCpuHosts: RawComputeNode[] = [];
  const bladeCpuHosts: RawComputeNode[] = [];

  for (const h of rawNodes) {
    const discrete = (h.gpus || []).filter((g) => g.vendor !== 'apple');
    if (discrete.length > 0) {
      const allService = discrete.every((g) => g.state === 'service');
      if (h.nodeMode === 'inference_service' || allService) serviceAccelHosts.push(h);
      else interactiveAccelHosts.push(h);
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
  let dispatchCardsTotal = 0;
  let serviceCardsTotal = 0;
  let utilSumAll = 0;
  let utilCountAll = 0;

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

    const cols = isInferenceService
      ? Math.max(1, discrete.length)
      : isWide
        ? 8
        : Math.min(4, Math.max(1, Math.ceil(discrete.length / 2)));
    const rows = isInferenceService ? 1 : Math.max(1, Math.ceil(discrete.length / cols));
    const stepX = 0.68;
    const stepZ = 0.88;
    const deckW = isInferenceService ? 2.9 : cols * stepX + 0.62;
    const deckD = isInferenceService ? 2.9 : rows * stepZ + 0.72;

    let freeCards = 0;
    let holdCards = 0;
    let activeCards = 0;
    let serviceCards = 0;
    let totalVramGib = 0;
    let freeVramGib = 0;
    let utilSum = 0;
    const liveServices = new Set<string>();

    const ownerAvatarAnchor = new Map<
      string,
      {
        userId: string;
        userKey: string;
        displayName: string;
        colorHex: string;
        hasHold: boolean;
        cardsCount: number;
        holdCount: number;
        minWorldX: number;
        maxWorldX: number;
        utilSum: number;
        pod: PodSlot3D;
        rowIdx: number;
      }
    >();

    const pods: PodSlot3D[] = discrete.map((g, idx) => {
      const colIdx = idx % cols;
      const rowIdx = Math.floor(idx / cols);
      const lx = (colIdx - (cols - 1) / 2) * stepX;
      const lz = (rowIdx - (rows - 1) / 2) * stepZ - 0.04;
      const worldPos: [number, number, number] = [centerPos[0] + lx, centerPos[1] + 0.14, centerPos[2] + lz];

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

      const pod: PodSlot3D = {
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
        localOffset: [lx, 0.14, lz],
        worldPos,
      };

      if (!isInferenceService && ownerKey && (state === 'active' || state === 'hold')) {
        const prev = ownerAvatarAnchor.get(ownerKey);
        if (!prev) {
          ownerAvatarAnchor.set(ownerKey, {
            userId: ownerId,
            userKey: ownerKey,
            displayName: ownerName || ownerId,
            colorHex: ownerColor,
            hasHold: state === 'hold',
            cardsCount: 1,
            holdCount: state === 'hold' ? 1 : 0,
            minWorldX: worldPos[0],
            maxWorldX: worldPos[0],
            utilSum: util,
            pod,
            rowIdx,
          });
        } else {
          prev.cardsCount += 1;
          prev.utilSum += util;
          prev.minWorldX = Math.min(prev.minWorldX, worldPos[0]);
          prev.maxWorldX = Math.max(prev.maxWorldX, worldPos[0]);
          if (state === 'hold') {
            prev.holdCount += 1;
            prev.hasHold = true;
          }
          if ((state === 'hold' && prev.pod.state !== 'hold') || rowIdx > prev.rowIdx) {
            prev.pod = pod;
            prev.rowIdx = rowIdx;
          }
        }
      }

      return pod;
    });

    if (ok) {
      if (isInferenceService) serviceCardsTotal += serviceCards;
      else {
        dispatchCardsTotal += discrete.length;
        dispatchCardsFree += freeCards;
        dispatchCardsHold += holdCards;
      }
    }

    const territories = isInferenceService ? [] : buildTerritoryPatches(nodeId, pods);

    // Spawn expressive patrolling researcher avatars along their territory corridor
    let avatarIdx = 0;
    for (const anchor of ownerAvatarAnchor.values()) {
      const isFrontRow = anchor.rowIdx >= rows - 1;
      const zOffset = isFrontRow ? 0.50 : -0.52;
      const rotY = isFrontRow ? Math.PI : 0;
      const span = anchor.maxWorldX - anchor.minWorldX;
      const stance = anchor.hasHold ? 'hold' : 'active';
      const avgUtil = anchor.utilSum / Math.max(1, anchor.cardsCount);
      const centerX = span > 0.4 ? (anchor.minWorldX + anchor.maxWorldX) * 0.5 : anchor.pod.worldPos[0];

      avatars.push({
        id: `avatar:${nodeId}:${anchor.userKey}`,
        userId: anchor.userId,
        userKey: anchor.userKey,
        displayName: anchor.displayName,
        colorHex: anchor.colorHex,
        stance,
        isViewer: Boolean(viewerKey && anchor.userKey === viewerKey),
        nodeId,
        slotId: anchor.pod.id,
        worldPos: [centerX, 0, anchor.pod.worldPos[2] + zOffset],
        // Active multi-card researchers walk back & forth inspecting their pods!
        patrolRangeX:
          stance === 'active' && span >= 0.55
            ? [anchor.minWorldX + 0.08, anchor.maxWorldX - 0.08]
            : undefined,
        patrolSpeed: 0.42 + (avgUtil / 100) * 0.35 + (avatarIdx % 3) * 0.05,
        rotationY: rotY,
        summaryTag:
          stance === 'hold'
            ? `${anchor.displayName} · 占卡打盹 (${anchor.holdCount}卡 ≤5%)`
            : `${anchor.displayName} · 算力运行 (${anchor.cardsCount}卡 · ${Math.round(avgUtil)}%)`,
      });
      avatarIdx += 1;
    }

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
      serviceSummary:
        isInferenceService && h.inferenceRuntime?.servingSummary
          ? String(h.inferenceRuntime.servingSummary)
          : liveServices.size > 0
            ? [...liveServices].join(' + ')
            : isInferenceService && serviceCards === 0
              ? '当前无常驻服务加载'
              : String(h.serviceSummary || '公共大模型推理网关'),
      position: centerPos,
      deckSize: [deckW, deckD],
      freeCards,
      holdCards,
      activeCards,
      serviceCards,
      totalCards: discrete.length,
      freeVramGib,
      totalVramGib,
      avgUtilPct: discrete.length > 0 ? Math.round(utilSum / discrete.length) : 0,
      cpuCores: hostCores,
      freeCores,
      memUsedGib: Math.max(0, memTotalGib - memAvailGib),
      memTotalGib,
      canLocateInfra: locatableNodeIds.has(nodeId),
      quickLaunches: resolveQuickLaunches(cfg, nodeId, partitionId, true, freeCards, ok, isInferenceService),
      pods,
      territories,
    };
  };

  // Compact campus footprint: 20.4 x 12.8 (dramatically boosts miniature scale & readability)
  wideHosts.forEach((h, idx) => {
    const x = 1.65 + (idx - (wideHosts.length - 1) / 2) * 6.4;
    accelPlatforms.push(placeAccelHost(h, [x, 0, -0.78], false));
  });

  stdHosts.forEach((h, idx) => {
    const zRow = wideHosts.length > 0 ? 2.95 : 1.05;
    const spacingX = 4.25;
    const baseCenter = 1.65;
    const x = baseCenter + (idx - (stdHosts.length - 1) / 2) * spacingX;
    accelPlatforms.push(placeAccelHost(h, [x, 0, zRow], false));
  });

  // Zone D: Far-Right Campus Observatory LLM Dome
  serviceAccelHosts.forEach((h, idx) => {
    const z = 0.85 + (idx - (serviceAccelHosts.length - 1) / 2) * 3.4;
    llmReactors.push(placeAccelHost(h, [7.25, 0, z], true));
  });

  // Zone B: Left Wing BigMem Glass Research Towers & Compact Blade Racks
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

    const matchedUsers: CpuNodeUserSlice[] = [];
    const hostKeys = new Set([nodeId, String(h.id || ''), String(h.hostName || '')].filter(Boolean));
    for (const u of rawUsers) {
      const uid = String(u.userId || u.account || u.user || '').trim();
      const uKey = normalizeUserKey(uid);
      if (!uKey) continue;
      const scoped = resolveScopedHostUsage(u, hostKeys);
      if (scoped.matched && (scoped.cpuCores >= 1 || scoped.memGib >= 8)) {
        const cores = scoped.cpuCores;
        const memGib = scoped.memGib;
        const shareRatio =
          totalCores > 0
            ? Math.max(0.05, Math.min(1, cores / totalCores))
            : memTotalGib > 0
              ? Math.max(0.05, Math.min(1, memGib / memTotalGib))
              : 0.15;
        matchedUsers.push({
          userId: uid,
          userKey: uKey,
          displayName: String(u.displayName || uid),
          cpuCores: cores,
          memGib,
          shareRatio,
          colorHex: getUserColor(uKey),
        });
      }
    }
    matchedUsers.sort((a, b) => b.cpuCores - a.cpuCores || b.memGib - a.memGib);

    if (archetype === 'bigmem' && matchedUsers.length > 0 && ok) {
      const lead = matchedUsers[0]!;
      avatars.push({
        id: `avatar:${nodeId}:${lead.userKey}`,
        userId: lead.userId,
        userKey: lead.userKey,
        displayName: lead.displayName,
        colorHex: lead.colorHex,
        stance: 'active',
        isViewer: Boolean(viewerKey && lead.userKey === viewerKey),
        nodeId,
        worldPos: [pos[0], 0, pos[2] + 0.72],
        rotationY: Math.PI,
        summaryTag: `${lead.displayName} · 大内存计算 (${Math.round(lead.cpuCores)}核 · ${Math.round(lead.memGib)}G)`,
      });
    }

    const schedState = String(h.scheduler?.state || '').toLowerCase();
    const isDrained = Boolean(h.scheduler?.isDrained) || schedState.includes('drain') || schedState.includes('down');

    utilSumAll += cpuUtilPct;
    utilCountAll += 1;

    return {
      nodeId,
      title: nodeId,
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
      canLocateInfra: locatableNodeIds.has(nodeId),
      quickLaunches: resolveQuickLaunches(cfg, nodeId, partitionId, false, 0, ok, false),
      topUsers: matchedUsers.slice(0, 4),
    };
  };

  bigmemCpuHosts.forEach((h, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    cpuNodes.push(buildCpuNode3D(h, 'bigmem', [-7.9 + col * 1.75, 0, -0.78 - row * 1.5]));
  });

  bladeCpuHosts.forEach((h, idx) => {
    const cols = 3;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    cpuNodes.push(buildCpuNode3D(h, 'blade', [-7.8 + col * 1.38, 0, 1.55 + row * 1.52]));
  });

  // Zone A (Rear Raised Data Harbor Deck, z = -4.55)
  const sortedVols = dedupeStorage(Array.isArray(snap.storageVolumes) ? snap.storageVolumes : []);
  const writableVols = sortedVols.filter((v) => !v.readOnly && v.poolRole !== 'cold_archive');
  const coldVols = sortedVols.filter((v) => Boolean(v.readOnly || v.poolRole === 'cold_archive'));

  let writableFreeGibSum = 0;
  const storageUnits: StorageUnit3D[] = [];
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

  writableVols.forEach((v, idx) => {
    const totalGib = Number(v.totalGib) || 0;
    const usedGib = Number(v.usedGib) || 0;
    const freeGib = Math.max(0, totalGib - usedGib);
    writableFreeGibSum += freeGib;
    const usedPct = typeof v.usedPct === 'number' ? v.usedPct : totalGib > 0 ? (usedGib / totalGib) * 100 : 0;
    const x = -6.0 + idx * 2.9;
    storageUnits.push({
      id: String(v.id || v.sharedKey || `silo-${idx}`),
      shortTitle: String(v.shortTitle || v.label || v.mount || '高速共享池'),
      mountPath: String(v.mount || ''),
      archetype: v.poolRole === 'ai_primary' ? 'silo_primary' : 'silo_active',
      readOnly: false,
      missionTag: String(v.missionTag || '').trim() || undefined,
      capacityState: resolveCapState(v, false, usedPct),
      guidance: String(v.guidance || '').trim() || undefined,
      position: [x, 0.24, -4.55],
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
    const x = 0.8 + idx * 2.45;
    storageUnits.push({
      id: String(v.id || v.sharedKey || `vault-${idx}`),
      shortTitle: String(v.shortTitle || v.label || v.mount || '冷归档库'),
      mountPath: String(v.mount || ''),
      archetype: 'cold_vault',
      readOnly: true,
      missionTag: String(v.missionTag || '').trim() || undefined,
      capacityState: 'readonly',
      guidance: String(v.guidance || '').trim() || undefined,
      position: [x, 0.24, -4.55],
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

  // Campus Slurm Shuttle Waiting Pavilion (front-left corner)
  const loungePos: [number, number, number] = [-5.85, 0, 4.95];
  const pendingJobs = Number(snap.scheduler?.summary?.pendingJobs) || 0;
  const runningJobs = Number(snap.scheduler?.summary?.runningJobs) || 0;
  const queuedParts = (Array.isArray(snap.scheduler?.partitions) ? snap.scheduler!.partitions! : [])
    .filter((p) => (Number(p.pendingJobs) || 0) > 0)
    .sort((a, b) => (Number(b.pendingJobs) || 0) - (Number(a.pendingJobs) || 0));
  const queueBreakdownText =
    queuedParts.length > 0
      ? queuedParts
          .slice(0, 3)
          .map((p) => `${p.id || p.label} 排队 ${p.pendingJobs}`)
          .join(' · ')
      : pendingJobs > 0
        ? `队列等待 ${pendingJobs} 项作业配额`
        : '全部队列畅通无排队';

  const queuedAvatarCount = Math.min(3, pendingJobs);
  for (let qi = 0; qi < queuedAvatarCount; qi += 1) {
    const partHint = queuedParts[qi % Math.max(1, queuedParts.length)];
    avatars.push({
      id: `avatar:queue:${qi}`,
      userId: `queue_${qi + 1}`,
      userKey: `queue_${qi + 1}`,
      displayName: partHint?.id ? `待调度作业 (${partHint.id})` : `排队作业 #${qi + 1}`,
      colorHex: '#64748b',
      stance: 'queued',
      isViewer: false,
      nodeId: 'slurm-queue',
      worldPos: [loungePos[0] - 0.52 + qi * 0.52, 0, loungePos[2] - 0.04],
      rotationY: 0.45,
      summaryTag: `${queueBreakdownText} · 等待对应分区释放资源`,
    });
  }

  // Build Semantic Storage <-> Active Compute I/O Routes:
  // 1) Public LLM Inference (DeepSeek/Helios) weights stay resident in VRAM and serve :8001 API -> ZERO storage shuttles!
  // 2) Dozing/Hold territories (<=5% util) or read-only Cold Archive vaults -> ZERO storage shuttles!
  // 3) Active AI GPU training routes bind to ICFS #1 AI pool; active BigMem/CPU compute routes bind to ICFS #2 Bio pool.
  const logisticsRoutes: LogisticsRoute3D[] = [];
  const writableSilos = storageUnits.filter((s) => !s.readOnly && s.archetype !== 'cold_vault');
  const primarySilo = writableSilos.find((s) => s.archetype === 'silo_primary') || writableSilos[0];
  const bioSilo = writableSilos.find((s) => s.archetype === 'silo_active') || primarySilo;
  const corridorZ = -2.42;

  if (primarySilo) {
    accelPlatforms.forEach((plat) => {
      if (!plat.ok) return;
      plat.territories.forEach((terr, ti) => {
        const activeCardsInTerr = Math.max(0, terr.cardCount - terr.holdCount);
        // Dozing/Hold territories have zero active dataset/checkpoint I/O!
        if (activeCardsInTerr <= 0 || terr.avgUtilPct < 8) return;

        const destX = plat.position[0] + terr.localCenter[0];
        const destZ = plat.position[2] + terr.localCenter[1] - terr.localSize[1] * 0.35;
        const src = primarySilo.position;
        const laneOff = (ti % 3 - 1) * 0.14;
        const zEntry = plat.isWideHost ? corridorZ : Math.min(destZ - 0.55, 0.92);
        const pts: Array<[number, number, number]> = [
          [src[0], 0.08, src[2] + 0.85],
          [src[0] * 0.72 + destX * 0.28, 0.08, corridorZ + laneOff],
          [destX, 0.08, corridorZ + laneOff],
          ...(plat.isWideHost ? [] : ([[destX, 0.08, zEntry]] as Array<[number, number, number]>)),
          [destX, 0.08, destZ],
        ];
        logisticsRoutes.push({
          id: `route:${plat.nodeId}:${terr.userKey}:${ti}`,
          userKey: terr.userKey,
          ownerLabel: terr.displayName,
          sourceSiloId: primarySilo.id,
          sourceTitle: primarySilo.shortTitle,
          targetNodeId: plat.nodeId,
          targetKind: 'gpu',
          colorHex: terr.colorHex,
          intensity: Math.max(0.24, Math.min(1, terr.avgUtilPct / 100)),
          points: pts,
          label: `${terr.displayName} · ${primarySilo.shortTitle} ⇄ ${plat.nodeId}`,
        });
      });
    });

    if (bioSilo) {
      cpuNodes
        .filter((c) => c.ok && !c.isDrained && c.topUsers.length > 0 && c.cpuUtilPct >= 10)
        .sort((a, b) => (a.archetype === 'bigmem' ? -1 : 1) - (b.archetype === 'bigmem' ? -1 : 1) || b.cpuUtilPct - a.cpuUtilPct)
        .slice(0, 4)
        .forEach((node, ci) => {
          const lead = node.topUsers[0]!;
          const laneOff = node.archetype === 'bigmem' ? 0.0 : (ci % 2 === 0 ? 0.12 : -0.12);
          logisticsRoutes.push({
            id: `route:${node.nodeId}:${lead.userKey}`,
            userKey: lead.userKey,
            ownerLabel: lead.displayName,
            sourceSiloId: bioSilo.id,
            sourceTitle: bioSilo.shortTitle,
            targetNodeId: node.nodeId,
            targetKind: node.archetype === 'bigmem' ? 'bigmem' : 'cpu',
            colorHex: lead.colorHex,
            intensity: Math.max(0.22, Math.min(1, node.cpuUtilPct / 100)),
            points: [
              [bioSilo.position[0], 0.08, bioSilo.position[2] + 0.85],
              [bioSilo.position[0] * 0.5 + node.position[0] * 0.5, 0.08, corridorZ + laneOff],
              [node.position[0], 0.08, corridorZ + laneOff],
              [node.position[0], 0.08, node.position[2] - 0.55],
            ],
            label: `${lead.displayName} · ${bioSilo.shortTitle} ⇄ ${node.nodeId}`,
          });
        });
    }
  }

  const activeIoSiloIds = Array.from(new Set(logisticsRoutes.map((r) => r.sourceSiloId)));

  // Build Cross-Node User Constellation Profiles
  const nodePosLookup = new Map<string, [number, number, number]>();
  for (const p of accelPlatforms) nodePosLookup.set(p.nodeId, [p.position[0], 0.9, p.position[2]]);
  for (const c of cpuNodes) nodePosLookup.set(c.nodeId, [c.position[0], 1.25, c.position[2]]);

  const constellationMap = new Map<string, UserConstellationProfile>();
  const ensureProfile = (userId: string, displayName?: string): UserConstellationProfile => {
    const uKey = normalizeUserKey(userId);
    const existing = constellationMap.get(uKey);
    if (existing) return existing;
    const meta = userMetaMap.get(uKey);
    const prof: UserConstellationProfile = {
      userId: meta?.userId || userId,
      userKey: uKey,
      displayName: displayName || meta?.displayName || userId,
      colorHex: getUserColor(uKey),
      isViewer: Boolean(viewerKey && uKey === viewerKey),
      activeCards: 0,
      holdCards: 0,
      totalVramGib: 0,
      cpuCores: Number(meta?.raw.cpuCoresUsed) || 0,
      memGib: Number(meta?.raw.memUsedGib) || 0,
      storageGib: Number(meta?.raw.storageUsedGib) || 0,
      anchorPos: [0, 0.9, 0],
      targets: [],
    };
    constellationMap.set(uKey, prof);
    return prof;
  };

  for (const p of accelPlatforms) {
    for (const pod of p.pods) {
      if (!pod.ownerId || (pod.state !== 'active' && pod.state !== 'hold')) continue;
      const prof = ensureProfile(pod.ownerId, pod.ownerName);
      if (pod.state === 'hold') prof.holdCards += 1;
      else prof.activeCards += 1;
      prof.totalVramGib += pod.vramUsedGib;
      prof.targets.push({
        kind: pod.state === 'hold' ? 'gpu_hold' : 'gpu_active',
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
      (Number(u.cpuCoresUsed) || 0) >= 1 ||
      constellationMap.has(uKey);
    if (!hasCompute) continue;
    const prof = ensureProfile(uid, u.displayName);

    const hostEntries = u.hostUsage ? Object.entries(u.hostUsage) : [];
    for (const [hId, usage] of hostEntries) {
      const isCpuHost = cpuNodes.some((cn) => cn.nodeId === hId);
      if (!isCpuHost) continue;
      const cores = Number(usage?.cpuCores) || 0;
      const mem = Number(usage?.memGib) || 0;
      if (cores < 0.5 && mem < 4) continue;
      const targetPos = nodePosLookup.get(hId);
      if (targetPos) {
        prof.targets.push({
          kind: 'cpu',
          label: `${hId} (${Math.round(cores)}核)`,
          nodeId: hId,
          pos: targetPos,
        });
      }
    }

    if ((Number(u.storageUsedGib) || 0) > 0 && primarySilo) {
      prof.targets.push({
        kind: 'storage',
        label: `${primarySilo.shortTitle} (${fmtStorageGib(Number(u.storageUsedGib))})`,
        nodeId: primarySilo.id,
        pos: [primarySilo.position[0], primarySilo.position[1] + 1.25, primarySilo.position[2]],
      });
    }
  }

  for (const prof of constellationMap.values()) {
    const av = avatars.find((a) => a.userKey === prof.userKey);
    if (av) prof.anchorPos = [av.worldPos[0], 0.85, av.worldPos[2]];
    else if (prof.targets.length > 0) prof.anchorPos = prof.targets[0]!.pos;
  }

  const users = [...constellationMap.values()]
    .filter((u) => u.targets.length > 0)
    .sort((a, b) => {
      if (a.isViewer !== b.isViewer) return a.isViewer ? -1 : 1;
      const cardsDiff = b.activeCards + b.holdCards - (a.activeCards + a.holdCards);
      if (cardsDiff !== 0) return cardsDiff;
      return b.cpuCores - a.cpuCores;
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
      dispatchCardsTotal,
      serviceCardsTotal,
      allCardsTotal: dispatchCardsTotal + serviceCardsTotal,
      slurmFreeCores,
      slurmTotalCores,
      runningJobs,
      pendingJobs,
      writableFreeText: writableVols.length > 0 ? fmtStorageGib(writableFreeGibSum) : '--',
      activeUsersCount: users.length,
      avgClusterUtilPct: utilCountAll > 0 ? Math.round(utilSumAll / utilCountAll) : 0,
    },
    accelPlatforms,
    llmReactors,
    cpuNodes,
    storageUnits,
    avatars,
    users,
    logisticsRoutes,
    activeIoSiloIds,
    queueBreakdownText,
    loungePos,
    freeDispatchTargets,
  };
}
