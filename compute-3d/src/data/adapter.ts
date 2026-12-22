import type {
  AccelPlatform3D,
  CommonsSceneGraph,
  ComputeLiveEnvelope,
  ComputePortalCfg,
  CpuNode3D,
  GpuSlotState,
  PodSlot3D,
  QuickLaunchResolvedLink,
  RawComputeNode,
  RawStorageVolume,
  RawUserResource,
  ResearcherAvatar3D,
  StorageUnit3D,
  UserConstellationProfile,
} from '../types';

const USER_COLOR_PALETTE = [
  '#0284c7', // Sky Cobalt
  '#0d9488', // Precision Teal
  '#6366f1', // Indigo
  '#d97706', // Warm Brass
  '#ec4899', // Coral Rose
  '#7c3aed', // Violet
  '#059669', // Emerald
  '#2563eb', // Royal Blue
];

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

  // Lookup map for user display names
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
      if (h.nodeMode === 'inference_service' || allService) {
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

  // Sort interactive GPU hosts: wide (>=12 cards) first as back-center hero, then 8-card hosts in front
  interactiveAccelHosts.sort((a, b) => (b.gpus?.length || 0) - (a.gpus?.length || 0));

  const avatars: ResearcherAvatar3D[] = [];
  const accelPlatforms: AccelPlatform3D[] = [];
  const llmReactors: AccelPlatform3D[] = [];

  let dispatchCardsFree = 0;
  let dispatchCardsHold = 0;
  let dispatchCardsTotal = 0;
  let serviceCardsTotal = 0;

  // Spatial placement for Interactive Accelerator Bays (Zone C: Center-Right Stage)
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

    const cols = isInferenceService ? Math.max(1, discrete.length) : isWide ? 8 : Math.min(4, Math.max(1, Math.ceil(discrete.length / 2)));
    const rows = isInferenceService ? 1 : Math.max(1, Math.ceil(discrete.length / cols));
    const stepX = 0.72;
    const stepZ = 0.96;
    const deckW = isInferenceService ? 3.1 : cols * stepX + 0.68;
    const deckD = isInferenceService ? 3.1 : rows * stepZ + 0.86;

    let freeCards = 0;
    let holdCards = 0;
    let activeCards = 0;
    let serviceCards = 0;
    let totalVramGib = 0;
    let freeVramGib = 0;
    let utilSum = 0;
    const liveServices = new Set<string>();

    // Track primary pod per researcher on this platform so we spawn 1 expressive researcher avatar per owner on this bay
    const ownerAvatarAnchor = new Map<
      string,
      {
        userId: string;
        userKey: string;
        displayName: string;
        hasHold: boolean;
        cardsCount: number;
        holdCount: number;
        pod: PodSlot3D;
        rowIdx: number;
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
      freeVramGib += Math.max(0, vtGib - vuGib);
      utilSum += util;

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
      const svcName = String(firstOwner?.serviceName || h.serviceSummary || '').trim();
      if (svcName) liveServices.add(svcName);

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
        ownerName,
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
            hasHold: state === 'hold',
            cardsCount: 1,
            holdCount: state === 'hold' ? 1 : 0,
            pod,
            rowIdx,
          });
        } else {
          prev.cardsCount += 1;
          if (state === 'hold') {
            prev.holdCount += 1;
            prev.hasHold = true;
          }
          // Prefer front-row pod (larger rowIdx) or hold pod so sleeping researcher is maximally visible!
          if ((state === 'hold' && prev.pod.state !== 'hold') || rowIdx > prev.rowIdx) {
            prev.pod = pod;
            prev.rowIdx = rowIdx;
          }
        }
      }

      return pod;
    });

    if (ok) {
      if (isInferenceService) {
        serviceCardsTotal += serviceCards;
      } else {
        dispatchCardsTotal += discrete.length;
        dispatchCardsFree += freeCards;
        dispatchCardsHold += holdCards;
      }
    }

    // Spawn articulated researcher avatars at their anchored pods (3/4 angle so face & console posture both read clearly)
    let avatarIdx = 0;
    for (const anchor of ownerAvatarAnchor.values()) {
      const isFrontRow = anchor.rowIdx >= rows - 1;
      const zOffset = isFrontRow ? 0.54 : -0.54;
      const sideTilt = avatarIdx % 2 === 0 ? -0.52 : 0.52;
      const rotY = isFrontRow ? Math.PI + sideTilt : sideTilt;
      avatarIdx += 1;
      const stance = anchor.hasHold ? 'hold' : 'active';
      avatars.push({
        id: `avatar:${nodeId}:${anchor.userKey}`,
        userId: anchor.userId,
        userKey: anchor.userKey,
        displayName: anchor.displayName,
        colorHex: hashUserColor(anchor.userKey),
        stance,
        isViewer: Boolean(viewerKey && anchor.userKey === viewerKey),
        nodeId,
        slotId: anchor.pod.id,
        worldPos: [anchor.pod.worldPos[0], 0, anchor.pod.worldPos[2] + zOffset],
        rotationY: rotY,
        summaryTag:
          stance === 'hold'
            ? `${anchor.displayName} · 占卡打盹 (${anchor.holdCount}卡 ≤5%)`
            : `${anchor.displayName} · 算力运行 (${anchor.cardsCount}卡)`,
      });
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
        liveServices.size > 0
          ? [...liveServices].join(' + ')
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
    };
  };

  // Layout wide accelerator hosts at rear-center of Zone C (z = -0.85)
  wideHosts.forEach((h, idx) => {
    const x = 2.05 + (idx - (wideHosts.length - 1) / 2) * 7.0;
    accelPlatforms.push(placeAccelHost(h, [x, 0, -0.85], false));
  });

  // Layout standard 4-8 card accelerator hosts in front row of Zone C (z = +3.45) with generous plaque clearance
  stdHosts.forEach((h, idx) => {
    const zRow = wideHosts.length > 0 ? 3.45 : 1.35;
    const spacingX = 5.55;
    const baseCenter = 2.05;
    const x = baseCenter + (idx - (stdHosts.length - 1) / 2) * spacingX;
    accelPlatforms.push(placeAccelHost(h, [x, 0, zRow], false));
  });

  // Layout Public LLM Inference Service Reactors on Far-Right Zone D (x = +8.95, cleanly inside frame)
  serviceAccelHosts.forEach((h, idx) => {
    const z = 0.75 + (idx - (serviceAccelHosts.length - 1) / 2) * 3.8;
    llmReactors.push(placeAccelHost(h, [8.95, 0, z], true));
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

    // Match top CPU users on this host
    const matchedUsers: CpuNode3D['topUsers'] = [];
    for (const u of rawUsers) {
      const uid = String(u.userId || u.account || u.user || '').trim();
      const uKey = normalizeUserKey(uid);
      if (!uKey) continue;
      const scoped = u.hostUsage?.[nodeId];
      if (scoped && ((Number(scoped.cpuCores) || 0) >= 1 || (Number(scoped.memGib) || 0) >= 8)) {
        matchedUsers.push({
          userId: uid,
          userKey: uKey,
          displayName: String(u.displayName || uid),
          cpuCores: Number(scoped.cpuCores) || 0,
          memGib: Number(scoped.memGib) || 0,
          colorHex: hashUserColor(uKey),
        });
      }
    }
    matchedUsers.sort((a, b) => b.cpuCores - a.cpuCores || b.memGib - a.memGib);

    // Spawn 1 active CPU researcher avatar in front of busy BigMem towers
    if (archetype === 'bigmem' && matchedUsers.length > 0 && ok) {
      const lead = matchedUsers[0];
      avatars.push({
        id: `avatar:${nodeId}:${lead.userKey}`,
        userId: lead.userId,
        userKey: lead.userKey,
        displayName: lead.displayName,
        colorHex: lead.colorHex,
        stance: 'active',
        isViewer: Boolean(viewerKey && lead.userKey === viewerKey),
        nodeId,
        worldPos: [pos[0], 0, pos[2] + 0.78],
        rotationY: Math.PI,
        summaryTag: `${lead.displayName} · 大内存计算 (${Math.round(lead.cpuCores)}核 · ${Math.round(lead.memGib)}G)`,
      });
    }

    const schedState = String(h.scheduler?.state || '').toLowerCase();
    const isDrained = Boolean(h.scheduler?.isDrained) || schedState.includes('drain') || schedState.includes('down');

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
      topUsers: matchedUsers.slice(0, 3),
    };
  };

  // BigMem row at Left Wing rear (z = -0.85, x from -9.5 to -5.1)
  bigmemCpuHosts.forEach((h, idx) => {
    const stepX = 2.15;
    const startX = -9.5;
    cpuNodes.push(buildCpuNode3D(h, 'bigmem', [startX + idx * stepX, 0, -0.85]));
  });

  // Blade CPU grid in Left Wing middle/front (rows of up to 4 racks at z = +1.95 and z = +4.05)
  bladeCpuHosts.forEach((h, idx) => {
    const cols = 4;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = -9.7 + col * 1.56;
    const z = (bigmemCpuHosts.length > 0 ? 1.95 : -0.45) + row * 2.05;
    cpuNodes.push(buildCpuNode3D(h, 'blade', [x, 0, z]));
  });

  // Zone A (Rear Gallery Deck z = -5.45): Shared Storage Silos & Cold Archive Vaults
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
    const x = -7.6 + idx * 3.45;
    storageUnits.push({
      id: String(v.id || v.sharedKey || `silo-${idx}`),
      shortTitle: String(v.shortTitle || v.label || v.mount || '共享高速池'),
      mountPath: String(v.mount || ''),
      archetype: v.poolRole === 'ai_primary' ? 'silo_primary' : 'silo_active',
      readOnly: false,
      position: [x, 0.22, -5.45],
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
    const x = 1.2 + idx * 3.05;
    storageUnits.push({
      id: String(v.id || v.sharedKey || `vault-${idx}`),
      shortTitle: String(v.shortTitle || v.label || v.mount || '冷归档池'),
      mountPath: String(v.mount || ''),
      archetype: 'cold_vault',
      readOnly: true,
      position: [x, 0.22, -5.45],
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
  const loungePos: [number, number, number] = [-6.65, 0, 5.55];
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
      summaryTag: '等待指定分区配额释放 · 其余空闲绿灯舱位可直连',
    });
  }

  // Build Cross-Node User Constellation Profiles
  const nodePosLookup = new Map<string, [number, number, number]>();
  for (const p of accelPlatforms) nodePosLookup.set(p.nodeId, [p.position[0], 0.9, p.position[2]]);
  for (const c of cpuNodes) nodePosLookup.set(c.nodeId, [c.position[0], 1.25, c.position[2]]);

  const primarySilo = storageUnits.find((s) => !s.readOnly) || storageUnits[0];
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
      colorHex: hashUserColor(uKey),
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
        pos: [primarySilo.position[0], primarySilo.position[1] + 1.15, primarySilo.position[2]],
      });
    }
  }

  // Anchor each user's constellation origin at their primary 3D avatar (or first target)
  for (const prof of constellationMap.values()) {
    const av = avatars.find((a) => a.userKey === prof.userKey);
    if (av) {
      prof.anchorPos = [av.worldPos[0], 0.78, av.worldPos[2]];
    } else if (prof.targets.length > 0) {
      prof.anchorPos = prof.targets[0].pos;
    }
  }

  const users = [...constellationMap.values()]
    .filter((u) => u.targets.length > 0)
    .sort((a, b) => {
      if (a.isViewer !== b.isViewer) return a.isViewer ? -1 : 1;
      const cardsDiff = b.activeCards + b.holdCards - (a.activeCards + a.holdCards);
      if (cardsDiff !== 0) return cardsDiff;
      return b.cpuCores - a.cpuCores;
    });

  // Free dispatch targets for green lounge guide arrows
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
    },
    accelPlatforms,
    llmReactors,
    cpuNodes,
    storageUnits,
    avatars,
    users,
    loungePos,
    freeDispatchTargets,
  };
}
