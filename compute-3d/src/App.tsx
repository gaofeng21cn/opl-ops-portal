import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Pause, Play, RotateCcw, Sparkles, Video, Volume2, VolumeX } from 'lucide-react';
import * as THREE from 'three';
import { soundFx } from './audio/soundFx';
import {
  CommonsScene,
  DEFAULT_CAMPUS_CAM_POS,
  DEFAULT_CAMPUS_CAM_TARGET,
  DEFAULT_CAMPUS_CAM_ZOOM,
  type CameraPresetTarget,
} from './components/CommonsScene';
import { InspectorDrawer, type InspectorSelection } from './components/InspectorDrawer';
import { buildCommonsSceneGraph, fmtStorageGib, normalizeUserKey } from './data/adapter';
import { DEMO_COMPUTE_ENVELOPE, DEMO_PORTAL_CFG } from './data/demoSnapshot';
import { getCampusTheme } from './scene/themePalette';
import type {
  AccelPlatform3D,
  ColorMode,
  ComputeLiveEnvelope,
  ComputePortalCfg,
  CpuNode3D,
  FilterMode,
  HoverBadgeInfo,
  PodSlot3D,
  StorageUnit3D,
  ThemeMode,
} from './types';

interface ParentSyncPayload {
  source?: string;
  type?: string;
  payload?: ComputeLiveEnvelope | null;
  cfg?: ComputePortalCfg;
  viewer?: { username?: string; isAdmin?: boolean } | null;
  theme?: ThemeMode;
  filterMode?: FilterMode;
  locatableNodeIds?: string[];
}

declare global {
  interface Window {
    __OPL_COMPUTE_3D_BOOT__?: ParentSyncPayload;
  }
}

function readInitialBootState(): {
  envelope: ComputeLiveEnvelope;
  cfg: ComputePortalCfg;
  viewerUsername: string;
  theme: ThemeMode;
  filterMode: FilterMode;
  locatableIds: Set<string>;
  isDemo: boolean;
  initialFocusUser: string | null;
} {
  const qs = new URLSearchParams(window.location.search);
  const qsTheme = qs.get('theme');
  const qsFilter = qs.get('filter');
  const qsMe = qs.get('me') || '';
  const qsFocus = qs.get('focusUser');
  const forceDemo = qs.get('demo') === '1';

  let parentBoot: ParentSyncPayload | undefined;
  if (!forceDemo) {
    try {
      if (window.parent && window.parent !== window && window.parent.__OPL_COMPUTE_3D_BOOT__) {
        parentBoot = window.parent.__OPL_COMPUTE_3D_BOOT__;
      }
    } catch {
      // Cross-origin fallback falls back to postMessage
    }
  }

  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolvedTheme: ThemeMode =
    qsTheme === 'dark' || qsTheme === 'light'
      ? qsTheme
      : parentBoot?.theme === 'dark' || parentBoot?.theme === 'light'
        ? parentBoot.theme
        : prefersDark
          ? 'dark'
          : 'light';

  const resolvedFilter: FilterMode =
    qsFilter === 'free' || qsFilter === 'hold' || qsFilter === 'all'
      ? qsFilter
      : parentBoot?.filterMode || 'all';

  if (parentBoot?.payload?.available && parentBoot.payload.snapshot) {
    return {
      envelope: parentBoot.payload,
      cfg: parentBoot.cfg || {},
      viewerUsername: qsMe || parentBoot.viewer?.username || '',
      theme: resolvedTheme,
      filterMode: resolvedFilter,
      locatableIds: new Set(parentBoot.locatableNodeIds || []),
      isDemo: false,
      initialFocusUser: qsFocus ? normalizeUserKey(qsFocus) : null,
    };
  }

  return {
    envelope: DEMO_COMPUTE_ENVELOPE,
    cfg: DEMO_PORTAL_CFG,
    viewerUsername: qsMe,
    theme: resolvedTheme,
    filterMode: resolvedFilter,
    locatableIds: new Set(['accel-ppu-01', 'accel-a100-01', 'accel-rtx-01', 'accel-llm-01', 'cpu-bigmem-01']),
    isDemo: true,
    initialFocusUser: qsFocus ? normalizeUserKey(qsFocus) : null,
  };
}

export function App() {
  const initial = useMemo(() => readInitialBootState(), []);
  const [envelope, setEnvelope] = useState<ComputeLiveEnvelope>(initial.envelope);
  const [cfg, setCfg] = useState<ComputePortalCfg>(initial.cfg);
  const [viewerUsername, setViewerUsername] = useState<string>(initial.viewerUsername);
  const [themeMode, setThemeMode] = useState<ThemeMode>(initial.theme);
  const [colorMode, setColorMode] = useState<ColorMode>('owner');
  const [filterMode, setFilterMode] = useState<FilterMode>(initial.filterMode);
  const [locatableIds, setLocatableIds] = useState<Set<string>>(initial.locatableIds);
  const [isDemo, setIsDemo] = useState<boolean>(initial.isDemo);

  const [focusedUserKey, setFocusedUserKey] = useState<string | null>(initial.initialFocusUser);
  const [hoveredUserKey, setHoveredUserKey] = useState<string | null>(null);
  const [selection, setSelection] = useState<InspectorSelection>(null);
  const [cameraTarget, setCameraTarget] = useState<CameraPresetTarget | null>(null);
  const [followedShuttleId, setFollowedShuttleId] = useState<string | null>(null);
  const [hoverBadge, setHoverBadge] = useState<HoverBadgeInfo>(null);
  const [paused, setPaused] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  const theme = useMemo(() => getCampusTheme(themeMode), [themeMode]);

  useEffect(() => {
    document.documentElement.dataset.theme = themeMode;
    document.documentElement.style.colorScheme = themeMode;
  }, [themeMode]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const data = ev.data as ParentSyncPayload | undefined;
      if (!data || data.source !== 'opl-compute-portal' || data.type !== 'opl-compute-sync') return;
      if (data.theme === 'light' || data.theme === 'dark') setThemeMode(data.theme);
      if (data.filterMode === 'all' || data.filterMode === 'free' || data.filterMode === 'hold') {
        setFilterMode(data.filterMode);
      }
      if (data.cfg) setCfg(data.cfg);
      if (data.viewer && typeof data.viewer.username === 'string') {
        setViewerUsername(data.viewer.username);
      }
      if (Array.isArray(data.locatableNodeIds)) {
        setLocatableIds(new Set(data.locatableNodeIds));
      }
      if (data.payload?.available && data.payload.snapshot) {
        setEnvelope(data.payload);
        setIsDemo(false);
      }
    };
    window.addEventListener('message', onMessage);
    if (window.parent && window.parent !== window) {
      try {
        window.parent.postMessage({ source: 'opl-compute-3d', type: 'opl-compute-ready' }, window.location.origin);
      } catch {
        // ignore cross-frame boot edge cases
      }
    }
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const graph = useMemo(
    () => buildCommonsSceneGraph(envelope, cfg, viewerUsername, locatableIds, isDemo),
    [envelope, cfg, viewerUsername, locatableIds, isDemo],
  );

  // Hovering a user chip previews their full cross-node spotlight instantly!
  const effectiveUserKey = focusedUserKey || hoveredUserKey;
  const focusedUser = useMemo(
    () => (effectiveUserKey ? graph.users.find((u) => u.userKey === effectiveUserKey) || null : null),
    [graph.users, effectiveUserKey],
  );

  const flyTo = useCallback((pos: [number, number, number], lookAt: [number, number, number], zoomMul = 1) => {
    setFollowedShuttleId(null);
    setCameraTarget((prev) => ({ pos, lookAt, zoomMul, nonce: (prev?.nonce || 0) + 1 }));
  }, []);

  const handleResetView = useCallback(() => {
    setFocusedUserKey(null);
    setHoveredUserKey(null);
    setSelection(null);
    setFollowedShuttleId(null);
    setFilterMode('all');
    flyTo(DEFAULT_CAMPUS_CAM_POS, DEFAULT_CAMPUS_CAM_TARGET, 1);
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        { source: 'opl-compute-3d', type: 'opl-set-filter', filterMode: 'all' },
        window.location.origin,
      );
    }
  }, [flyTo]);

  useEffect(() => {
    if (filterMode === 'hold') {
      flyTo([12.2, 11.2, 14.5], [1.4, 0.55, 1.3], 1.45);
    } else if (filterMode === 'free') {
      flyTo([13.2, 12.8, 15.2], [1.65, 0.55, 0.8], 1.32);
    }
  }, [filterMode, flyTo]);

  const handleFilterChange = useCallback((nextMode: FilterMode) => {
    setFilterMode(nextMode);
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        { source: 'opl-compute-3d', type: 'opl-set-filter', filterMode: nextMode },
        window.location.origin,
      );
    }
  }, []);

  const handleToggleUser = useCallback((userKey: string) => {
    setFocusedUserKey((prev) => {
      const next = prev === userKey ? null : userKey;
      if (next) soundFx.playSelect('constellation');
      return next;
    });
  }, []);

  const handleSelectPlatform = useCallback(
    (platform: AccelPlatform3D) => {
      soundFx.playSelect(platform.freeCards > 0 ? 'free' : 'active');
      setSelection({ kind: 'platform', platform });
      flyTo([platform.position[0] + 10, 11.5, platform.position[2] + 11], [platform.position[0], 0.5, platform.position[2]], 1.55);
    },
    [flyTo],
  );

  const handleSelectPod = useCallback(
    (platform: AccelPlatform3D, pod: PodSlot3D) => {
      soundFx.playSelect(pod.state === 'free' ? 'free' : pod.state === 'hold' ? 'hold' : 'active');
      setSelection({ kind: 'pod', platform, pod });
      flyTo([pod.worldPos[0] + 8.5, 9.8, pod.worldPos[2] + 9.5], [pod.worldPos[0], 0.5, pod.worldPos[2]], 1.85);
    },
    [flyTo],
  );

  const handleSelectCpuNode = useCallback(
    (node: CpuNode3D) => {
      soundFx.playSelect('active');
      setSelection({ kind: 'cpu', node });
      flyTo([node.position[0] + 9.5, 11.2, node.position[2] + 10.5], [node.position[0], 0.7, node.position[2]], 1.65);
    },
    [flyTo],
  );

  const handleSelectStorage = useCallback(
    (unit: StorageUnit3D) => {
      soundFx.playSelect('active');
      setSelection({ kind: 'storage', unit });
      flyTo([unit.position[0] + 9.5, 11.2, unit.position[2] + 10.5], [unit.position[0], 0.85, unit.position[2]], 1.6);
    },
    [flyTo],
  );

  const handleToggleTour = useCallback(() => {
    setSelection(null);
    setFollowedShuttleId((prev) => {
      if (prev) {
        flyTo(DEFAULT_CAMPUS_CAM_POS, DEFAULT_CAMPUS_CAM_TARGET, 1);
        return null;
      }
      const firstRoute = graph.logisticsRoutes.find((r) => !r.isHold) || graph.logisticsRoutes[0];
      if (!firstRoute) return null;
      setPaused(false);
      soundFx.playSelect('constellation');
      return `${firstRoute.id}#0`;
    });
  }, [graph.logisticsRoutes, flyTo]);

  const handleLocateInfra = useCallback((nodeId: string) => {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        { source: 'opl-compute-3d', type: 'opl-locate-infra', nodeId },
        window.location.origin,
      );
    }
  }, []);

  const selectedNodeId =
    selection?.kind === 'platform' || selection?.kind === 'pod'
      ? selection.platform.nodeId
      : selection?.kind === 'cpu'
        ? selection.node.nodeId
        : null;
  const selectedPodId = selection?.kind === 'pod' ? selection.pod.id : null;
  const selectedStorageId = selection?.kind === 'storage' ? selection.unit.id : null;

  return (
    <div className={`c3d-root theme-${themeMode}`}>
      <Canvas
        orthographic
        shadows="percentage"
        dpr={[1, 2]}
        style={{ touchAction: 'none' }}
        gl={{
          antialias: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: theme.toneExposure,
        }}
        camera={{
          position: DEFAULT_CAMPUS_CAM_POS,
          zoom: DEFAULT_CAMPUS_CAM_ZOOM,
          near: -60,
          far: 120,
        }}
        onPointerMissed={() => {
          setSelection(null);
          setFocusedUserKey(null);
          setFollowedShuttleId(null);
        }}
      >
        <Suspense fallback={null}>
          <CommonsScene
            graph={graph}
            theme={theme}
            colorMode={colorMode}
            filterMode={filterMode}
            selectedNodeId={selectedNodeId}
            selectedPodId={selectedPodId}
            selectedStorageId={selectedStorageId}
            focusedUser={focusedUser}
            cameraTarget={cameraTarget}
            followedShuttleId={followedShuttleId}
            paused={paused}
            reducedMotion={reducedMotion}
            onSelectPlatform={handleSelectPlatform}
            onSelectPod={handleSelectPod}
            onSelectCpuNode={handleSelectCpuNode}
            onSelectStorage={handleSelectStorage}
            onSelectUser={handleToggleUser}
            onToggleFollowShuttle={setFollowedShuttleId}
            onHover={setHoverBadge}
            onClearSelection={() => {
              setSelection(null);
              setFocusedUserKey(null);
              setFollowedShuttleId(null);
            }}
          />
        </Suspense>
      </Canvas>

      {/* Top-Left Compact Segmented Controls (>=86% canvas left completely open) */}
      <div className="c3d-hud-topleft">
        <div className="c3d-seg-group" role="tablist" aria-label="着色视角">
          <button
            type="button"
            role="tab"
            aria-selected={colorMode === 'owner'}
            className={`c3d-seg-btn ${colorMode === 'owner' ? 'is-active' : ''}`}
            onClick={() => setColorMode('owner')}
          >
            阵营领地
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={colorMode === 'load'}
            className={`c3d-seg-btn ${colorMode === 'load' ? 'is-active' : ''}`}
            onClick={() => setColorMode('load')}
          >
            负载热力
          </button>
        </div>

        <div className="c3d-seg-group" role="tablist" aria-label="状态筛选">
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === 'all'}
            className={`c3d-seg-btn ${filterMode === 'all' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange('all')}
          >
            全部
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === 'free'}
            className={`c3d-seg-btn is-free ${filterMode === 'free' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange(filterMode === 'free' ? 'all' : 'free')}
          >
            <span className="c3d-dot is-free" />
            空闲 {graph.summary.dispatchCardsFree}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === 'hold'}
            className={`c3d-seg-btn is-hold ${filterMode === 'hold' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange(filterMode === 'hold' ? 'all' : 'hold')}
          >
            <span className="c3d-dot is-hold" />
            打盹 {graph.summary.dispatchCardsHold}
          </button>
        </div>
      </div>

      {/* Top-Right Compact Utility Buttons */}
      <div className="c3d-hud-topright">
        <button
          type="button"
          className={`c3d-icon-btn ${followedShuttleId ? 'is-active' : ''}`}
          title="跟拍数据运载小车巡游"
          onClick={handleToggleTour}
        >
          <Video size={14} />
          <span>{followedShuttleId ? '结束跟拍' : '跟拍巡游'}</span>
        </button>

        <button
          type="button"
          className="c3d-icon-btn"
          aria-label={paused ? '继续动画' : '暂停动画'}
          title={paused ? '继续动画' : '暂停动画'}
          onClick={() => setPaused((p) => !p)}
        >
          {paused ? <Play size={14} /> : <Pause size={14} />}
        </button>

        {(focusedUserKey || selection || filterMode !== 'all' || followedShuttleId) && (
          <button
            type="button"
            className="c3d-icon-btn"
            aria-label="重置视图"
            title="重置全景视图"
            onClick={handleResetView}
          >
            <RotateCcw size={14} />
          </button>
        )}

        <button
          type="button"
          className={`c3d-icon-btn ${soundOn ? 'is-active' : ''}`}
          aria-label={soundOn ? '静音' : '开启音效'}
          title={soundOn ? '关闭交互音效' : '开启交互音效'}
          onClick={() => setSoundOn(soundFx.toggle())}
        >
          {soundOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
        </button>
      </div>

      {/* Single Transient Top-Center Hover / Focus Pill (Zero permanent 3D text clutter!) */}
      {(hoverBadge || focusedUserKey) && (
        <div className="c3d-top-pill" role="status">
          {hoverBadge ? (
            <>
              <span className="c3d-dot" style={{ background: hoverBadge.accent || theme.serviceColor }} />
              <strong>{hoverBadge.title}</strong>
              <span className="c3d-top-pill-sub">{hoverBadge.detail}</span>
            </>
          ) : focusedUser ? (
            <>
              <Sparkles size={13} style={{ color: focusedUser.colorHex }} />
              <strong>{focusedUser.isViewer ? `★ 我 · ${focusedUser.displayName}` : focusedUser.displayName}</strong>
              <span className="c3d-top-pill-sub">
                {focusedUser.activeCards > 0 ? `运行 ${focusedUser.activeCards} 卡 · ` : ''}
                {focusedUser.holdCards > 0 ? `打盹 ${focusedUser.holdCards} 卡 · ` : ''}
                {focusedUser.cpuCores > 0 ? `CPU ${Math.round(focusedUser.cpuCores)} 核 · ` : ''}
                {focusedUser.storageGib > 0 ? `${fmtStorageGib(focusedUser.storageGib)}` : ''}
              </span>
              <button type="button" className="c3d-top-pill-clear" onClick={() => setFocusedUserKey(null)}>
                清除
              </button>
            </>
          ) : null}
        </div>
      )}

      {/* Bottom Compact Researcher Faction Swatch Bar */}
      {graph.users.length > 0 && (
        <div className="c3d-user-dock" role="region" aria-label="研究员阵营色谱">
          <div className="c3d-dock-scroll">
            {graph.users.slice(0, 8).map((u) => {
              const active = focusedUserKey === u.userKey;
              const weight = Math.min(100, Math.max(12, (u.activeCards + u.holdCards) * 10 + u.cpuCores / 10));
              return (
                <button
                  key={u.userKey}
                  type="button"
                  className={`c3d-user-pill ${active ? 'is-active' : ''}`}
                  onMouseEnter={() => setHoveredUserKey(u.userKey)}
                  onMouseLeave={() => setHoveredUserKey(null)}
                  onClick={() => handleToggleUser(u.userKey)}
                >
                  <span className="c3d-user-dot" style={{ background: u.colorHex }} />
                  <span className="c3d-user-name">{u.isViewer ? `★ ${u.displayName}` : u.displayName}</span>
                  <span className="c3d-user-bar">
                    <span style={{ width: `${weight}%`, background: u.colorHex }} />
                  </span>
                  <span className="c3d-user-meta">
                    {u.activeCards + u.holdCards > 0
                      ? `${u.activeCards + u.holdCards}卡${u.holdCards > 0 ? '·zZ' : ''}`
                      : `${Math.round(u.cpuCores)}核`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <InspectorDrawer
        selection={selection}
        onClose={() => setSelection(null)}
        onLocateInfra={handleLocateInfra}
        onFocusUser={handleToggleUser}
        onSelectPodInPlatform={handleSelectPod}
      />
    </div>
  );
}
