export type ThemeMode = 'light' | 'dark';
export type FilterMode = 'all' | 'free' | 'hold';
export type ColorMode = 'owner' | 'load';
export type GpuSlotState = 'free' | 'active' | 'hold' | 'service' | 'reserved' | 'offline';
export type ResearcherStance = 'active' | 'hold' | 'queued';

export interface QuickLaunchActionCfg {
  id?: string;
  label: string;
  urlTemplate: string;
  scope?: 'all' | 'gpu' | 'cpu' | string;
  requireFreeGpu?: boolean;
}

export interface ComputePortalCfg {
  title?: string;
  subtitle?: string;
  workbenchUrl?: string;
  costLedgerUrl?: string;
  costLedgerLabel?: string;
  slurmDocUrl?: string;
  llmDocUrl?: string;
  storageDocUrl?: string;
  nodePartitions?: Record<string, string>;
  quickLaunch?: {
    actions?: QuickLaunchActionCfg[];
  };
}

export interface RawGpuOwnerDetail {
  userId?: string;
  displayName?: string;
  serviceName?: string;
  vramMib?: number;
}

export interface RawGpuSlot {
  index: number;
  name?: string;
  vendor?: string;
  state?: string;
  utilPct?: number;
  vramUsedMib?: number;
  vramTotalMib?: number;
  memUsedMib?: number;
  memTotalMib?: number;
  tempC?: number;
  powerW?: number;
  ownerDetails?: RawGpuOwnerDetail[];
}

export interface RawHostScheduler {
  managed?: boolean;
  partitions?: string[];
  primaryPartition?: string;
  allocCores?: number;
  idleCores?: number;
  totalCores?: number;
  state?: string;
  isDrained?: boolean;
}

export interface RawComputeNode {
  id?: string;
  nodeId?: string;
  hostName?: string;
  collectorHost?: string;
  label?: string;
  hardwareGroup?: string;
  nodeMode?: string;
  serviceSummary?: string;
  inferenceRuntime?: {
    servingSummary?: string;
    maintenanceSummary?: string;
    servingCards?: number;
    maintenanceCards?: number;
    ports?: string[];
  };
  ok?: boolean;
  cpuCores?: number;
  cpuCoresTotal?: number;
  cpuUtilPct1m?: number;
  cpuPct?: number;
  load1?: number;
  memTotalMib?: number;
  memAvailMib?: number;
  uptimeSec?: number;
  gpus?: RawGpuSlot[];
  scheduler?: RawHostScheduler;
  topUsers?: Array<{
    account?: string;
    userKey?: string;
    displayName?: string;
    cpuCores?: number;
    memGib?: number;
  }>;
}

export type StorageCapacityState = 'healthy' | 'elevated' | 'high_watermark' | 'critical' | 'readonly';

export interface RawStorageVolume {
  id?: string;
  sharedKey?: string;
  mount?: string;
  label?: string;
  shortTitle?: string;
  fullTitle?: string;
  capacityLabel?: string;
  poolRole?: 'ai_primary' | 'bio_active' | 'cold_archive' | 'local_scratch' | string;
  missionTag?: string;
  missionSummary?: string;
  capacityState?: StorageCapacityState | string;
  guidance?: string;
  nearFullOsds?: number;
  readOnly?: boolean;
  totalGib?: number;
  usedGib?: number;
  usedPct?: number;
  healthTag?: string;
  onlineNodes?: number;
  totalNodes?: number;
}

export interface RawUserResource {
  userId?: string;
  account?: string;
  user?: string;
  displayName?: string;
  aiCardCount?: number;
  aiVramUsedGib?: number;
  cpuCoresUsed?: number;
  memUsedGib?: number;
  storageUsedGib?: number;
  activeHosts?: string[];
  hostUsage?: Record<string, { cpuCores?: number; memGib?: number }>;
}

export interface RawComputeSnapshotV2 {
  schemaVersion?: number;
  collectedAt?: string;
  domains?: Record<string, { status?: string; collectedAt?: string; ageSec?: number }>;
  scheduler?: {
    ok?: boolean;
    state?: string;
    summary?: {
      idleCores?: number;
      totalCores?: number;
      runningJobs?: number;
      pendingJobs?: number;
    };
    partitions?: Array<{
      id?: string;
      label?: string;
      isSubsetOf?: string | null;
      runningJobs?: number;
      pendingJobs?: number;
    }>;
  };
  nodes?: RawComputeNode[];
  storageVolumes?: RawStorageVolume[];
  userResources?: RawUserResource[];
}

export interface ComputeLiveEnvelope {
  ok?: boolean;
  available?: boolean;
  collected_at?: string;
  is_stale?: boolean;
  age_sec?: number;
  error?: string;
  snapshot?: RawComputeSnapshotV2;
}

export interface QuickLaunchResolvedLink {
  label: string;
  url: string;
  external: boolean;
}

export interface PodSlot3D {
  id: string;
  nodeId: string;
  index: number;
  prefixLabel: string;
  modelShort: string;
  state: GpuSlotState;
  utilPct: number;
  vramUsedGib: number;
  vramTotalGib: number;
  vramRatio: number;
  tempC: number | null;
  powerW: number | null;
  ownerId: string;
  ownerKey: string;
  ownerName: string;
  ownerColor: string;
  serviceLabel: string;
  localOffset: [number, number, number];
  worldPos: [number, number, number];
}

export interface TerritoryPatch3D {
  id: string;
  nodeId: string;
  userKey: string;
  displayName: string;
  colorHex: string;
  cardCount: number;
  holdCount: number;
  hasHold: boolean;
  avgUtilPct: number;
  localCenter: [number, number];
  localSize: [number, number];
  flagLocalPos: [number, number, number];
}

export interface ResearcherAvatar3D {
  id: string;
  userId: string;
  userKey: string;
  displayName: string;
  colorHex: string;
  stance: ResearcherStance;
  isViewer: boolean;
  nodeId: string;
  slotId?: string;
  worldPos: [number, number, number];
  patrolRangeX?: [number, number];
  patrolSpeed?: number;
  rotationY: number;
  summaryTag: string;
}

export interface AccelPlatform3D {
  nodeId: string;
  title: string;
  specSummary: string;
  partitionId: string;
  ok: boolean;
  isWideHost: boolean;
  isInferenceService: boolean;
  serviceSummary: string;
  position: [number, number, number];
  deckSize: [number, number];
  freeCards: number;
  holdCards: number;
  activeCards: number;
  serviceCards: number;
  totalCards: number;
  freeVramGib: number;
  totalVramGib: number;
  avgUtilPct: number;
  cpuCores: number;
  freeCores: number;
  memUsedGib: number;
  memTotalGib: number;
  canLocateInfra: boolean;
  quickLaunches: QuickLaunchResolvedLink[];
  pods: PodSlot3D[];
  territories: TerritoryPatch3D[];
}

export interface CpuNodeUserSlice {
  userId: string;
  userKey: string;
  displayName: string;
  cpuCores: number;
  memGib: number;
  shareRatio: number;
  colorHex: string;
}

export interface CpuNode3D {
  nodeId: string;
  title: string;
  archetype: 'bigmem' | 'blade';
  partitionId: string;
  ok: boolean;
  isDrained: boolean;
  position: [number, number, number];
  totalCores: number;
  allocCores: number;
  freeCores: number;
  cpuUtilPct: number;
  coreRatio: number;
  memUsedGib: number;
  memTotalGib: number;
  memRatio: number;
  canLocateInfra: boolean;
  quickLaunches: QuickLaunchResolvedLink[];
  topUsers: CpuNodeUserSlice[];
}

export interface StorageUnit3D {
  id: string;
  shortTitle: string;
  mountPath: string;
  archetype: 'silo_primary' | 'silo_active' | 'cold_vault';
  readOnly: boolean;
  missionTag?: string;
  capacityState: StorageCapacityState;
  guidance?: string;
  position: [number, number, number];
  usedGib: number;
  totalGib: number;
  freeGib: number;
  usedPct: number;
  capacityText: string;
  freeText: string;
  healthTag: string;
  hasOwlPerch: boolean;
}

export interface LogisticsRoute3D {
  id: string;
  userKey: string;
  ownerLabel: string;
  sourceSiloId: string;
  sourceTitle: string;
  targetNodeId: string;
  targetKind: 'gpu' | 'bigmem' | 'cpu';
  colorHex: string;
  intensity: number; // 0..1 active compute load driving shuttle cadence & speed
  points: Array<[number, number, number]>;
  label: string;
}

export interface UserConstellationProfile {
  userId: string;
  userKey: string;
  displayName: string;
  colorHex: string;
  isViewer: boolean;
  activeCards: number;
  holdCards: number;
  totalVramGib: number;
  cpuCores: number;
  memGib: number;
  storageGib: number;
  anchorPos: [number, number, number];
  targets: Array<{
    kind: 'gpu_active' | 'gpu_hold' | 'cpu' | 'storage';
    label: string;
    nodeId: string;
    pos: [number, number, number];
  }>;
}

export type HoverBadgeInfo = {
  title: string;
  detail: string;
  accent?: string;
} | null;

export interface CommonsSceneGraph {
  collectedAt: string;
  isDemo: boolean;
  viewerKey: string;
  summary: {
    dispatchCardsFree: number;
    dispatchCardsHold: number;
    dispatchCardsTotal: number;
    serviceCardsTotal: number;
    allCardsTotal: number;
    slurmFreeCores: number;
    slurmTotalCores: number;
    runningJobs: number;
    pendingJobs: number;
    writableFreeText: string;
    activeUsersCount: number;
    avgClusterUtilPct: number;
  };
  accelPlatforms: AccelPlatform3D[];
  llmReactors: AccelPlatform3D[];
  cpuNodes: CpuNode3D[];
  storageUnits: StorageUnit3D[];
  avatars: ResearcherAvatar3D[];
  users: UserConstellationProfile[];
  logisticsRoutes: LogisticsRoute3D[];
  activeIoSiloIds: string[];
  queueBreakdownText: string;
  loungePos: [number, number, number];
  freeDispatchTargets: Array<{ label: string; pos: [number, number, number] }>;
}
