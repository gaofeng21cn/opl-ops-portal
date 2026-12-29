export type ThemeMode = 'light' | 'dark';
export type FilterMode = 'all' | 'free' | 'hold';
export type ColorMode = 'owner' | 'load';
export type GpuSlotState = 'free' | 'active' | 'hold' | 'service' | 'reserved' | 'offline';
export type ResearcherStance = 'active' | 'hold' | 'queued';

export const COMPUTE_VIEW_PROTOCOL = 'opl-compute-view/v1' as const;

export interface QuickLaunchActionCfg {
  id?: string;
  label: string;
  urlTemplate: string;
  scope?: 'all' | 'gpu' | 'cpu' | string;
  requireFreeGpu?: boolean;
}

export interface ComputeViewPluginDescriptor {
  id: string;
  label: string;
  fullTitle?: string;
  description?: string;
  kind: 'native' | 'iframe' | 'module';
  entry?: string;
  aliases?: string[];
  order?: number;
  enabled?: boolean;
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
  defaultView?: string;
  viewPlugins?: ComputeViewPluginDescriptor[];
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
  engine?: string;
  model?: string;
  instance?: string;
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

export interface RawInferenceRuntime {
  servingSummary?: string;
  maintenanceSummary?: string;
  servingCards?: number;
  maintenanceCards?: number;
  ports?: string[];
  probesUp?: number;
  probesTotal?: number;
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
  inferenceRuntime?: RawInferenceRuntime;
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
  foundationServices?: Array<{
    id?: string;
    name?: string;
    ok?: boolean;
    state?: string;
    summary?: string;
    metrics?: Record<string, string>;
  }>;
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

export interface OplComputePluginSyncMessage {
  protocol?: string;
  source?: string;
  type?: string;
  viewId?: string;
  visible?: boolean;
  payload?: ComputeLiveEnvelope | null;
  cfg?: ComputePortalCfg;
  viewer?: { username?: string; isAdmin?: boolean } | null;
  theme?: ThemeMode;
  filterMode?: FilterMode;
  locatableNodeIds?: string[];
}

export type OplComputePluginAction =
  | { type: 'opl-compute-ready'; viewId?: string }
  | { type: 'opl-locate-infra'; viewId?: string; nodeId: string }
  | { type: 'opl-set-filter'; viewId?: string; filterMode: FilterMode }
  | { type: 'opl-switch-view'; viewId?: string; targetView: string };

export interface CanonicalSlot {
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
}

export interface CanonicalAccelNode {
  nodeId: string;
  title: string;
  specSummary: string;
  partitionId: string;
  ok: boolean;
  isWideHost: boolean;
  isInferenceService: boolean;
  serviceSummary: string;
  servingSummary: string;
  maintenanceSummary: string;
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
  slots: CanonicalSlot[];
}

export interface CanonicalUserSlice {
  userId: string;
  userKey: string;
  displayName: string;
  cpuCores: number;
  memGib: number;
  shareRatio: number;
  colorHex: string;
}

export interface CanonicalCpuNode {
  nodeId: string;
  title: string;
  archetype: 'bigmem' | 'blade';
  partitionId: string;
  ok: boolean;
  isDrained: boolean;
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
  topUsers: CanonicalUserSlice[];
}

export interface CanonicalStorageUnit {
  id: string;
  shortTitle: string;
  mountPath: string;
  archetype: 'silo_primary' | 'silo_active' | 'cold_vault';
  readOnly: boolean;
  missionTag?: string;
  capacityState: StorageCapacityState;
  guidance?: string;
  usedGib: number;
  totalGib: number;
  freeGib: number;
  usedPct: number;
  capacityText: string;
  freeText: string;
  healthTag: string;
}

export interface CanonicalUserRosterEntry {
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
  stance: ResearcherStance;
  nodeIds: string[];
}

export interface CanonicalComputeModel {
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
  accelNodes: CanonicalAccelNode[];
  llmNodes: CanonicalAccelNode[];
  cpuNodes: CanonicalCpuNode[];
  storageUnits: CanonicalStorageUnit[];
  users: CanonicalUserRosterEntry[];
}
