import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, MapPin, Moon, Pause, Play, RotateCcw, Sun, X } from 'lucide-react';
import {
  postComputeHostAction,
  readInitialComputeBootState,
  subscribeComputeHostSync,
} from '@sdk/bridge';
import { DEMO_COMPUTE_ENVELOPE, DEMO_PORTAL_CFG } from '@sdk/demoSnapshot';
import { buildCanonicalComputeModel } from '@sdk/normalize';
import type { ComputeLiveEnvelope, ComputePortalCfg, FilterMode, ThemeMode } from '@sdk/types';
import { LivePixelCampusStage, type PixelEntityInfo } from './engine/LivePixelCampusStage';

export function App() {
  const initial = useMemo(
    () =>
      readInitialComputeBootState([
        'accel-ppu-01',
        'accel-a100-01',
        'accel-rtx-01',
        'accel-llm-01',
        'cpu-bigmem-01',
      ]),
    [],
  );

  const hostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<LivePixelCampusStage | null>(null);

  const [envelope, setEnvelope] = useState<ComputeLiveEnvelope>(initial.envelope || DEMO_COMPUTE_ENVELOPE);
  const [cfg, setCfg] = useState<ComputePortalCfg>(initial.cfg || DEMO_PORTAL_CFG);
  const [viewerUsername, setViewerUsername] = useState<string>(initial.viewerUsername);
  const [themeMode, setThemeMode] = useState<ThemeMode>(initial.theme);
  const [filterMode, setFilterMode] = useState<FilterMode>(initial.filterMode);
  const [visible, setVisible] = useState<boolean>(initial.visible);
  const [locatableIds, setLocatableIds] = useState<Set<string>>(initial.locatableIds);
  const [isDemo, setIsDemo] = useState<boolean>(initial.isDemo);

  const [focusedUserKey, setFocusedUserKey] = useState<string | null>(initial.initialFocusUser);
  const [hoveredUserKey, setHoveredUserKey] = useState<string | null>(null);
  const [selected, setSelected] = useState<PixelEntityInfo | null>(null);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);

  useEffect(() => {
    document.documentElement.dataset.theme = themeMode;
    document.documentElement.style.colorScheme = themeMode;
  }, [themeMode]);

  useEffect(() => {
    return subscribeComputeHostSync('pixel', (data) => {
      if (data.theme === 'light' || data.theme === 'dark') setThemeMode(data.theme);
      if (data.filterMode === 'all' || data.filterMode === 'free' || data.filterMode === 'hold') {
        setFilterMode(data.filterMode);
      }
      if (typeof data.visible === 'boolean') setVisible(data.visible);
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
    });
  }, []);

  const model = useMemo(
    () => buildCanonicalComputeModel(envelope, cfg, viewerUsername, locatableIds, isDemo),
    [envelope, cfg, viewerUsername, locatableIds, isDemo],
  );

  const effectiveFocusKey = hoveredUserKey || focusedUserKey;

  useEffect(() => {
    let mounted = true;
    const container = hostRef.current;
    if (!container) return undefined;
    LivePixelCampusStage.create(container, model, themeMode, (info) => setSelected(info)).then((st) => {
      if (!mounted) {
        st.destroy();
        return;
      }
      stageRef.current = st;
      st.setFilterMode(filterMode);
      st.setFocusKey(effectiveFocusKey);
      st.setPaused(paused);
      st.setVisible(visible);
      st.setSpeed(speed);
    });
    return () => {
      mounted = false;
      stageRef.current?.destroy();
      stageRef.current = null;
    };
    // Mount PixiJS once; live updates flow through dedicated setters below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    stageRef.current?.setModel(model);
  }, [model]);
  useEffect(() => {
    stageRef.current?.setTheme(themeMode);
  }, [themeMode]);
  useEffect(() => {
    stageRef.current?.setFilterMode(filterMode);
  }, [filterMode]);
  useEffect(() => {
    stageRef.current?.setFocusKey(effectiveFocusKey);
  }, [effectiveFocusKey]);
  useEffect(() => {
    stageRef.current?.setPaused(paused);
  }, [paused]);
  useEffect(() => {
    stageRef.current?.setVisible(visible);
  }, [visible]);
  useEffect(() => {
    stageRef.current?.setSpeed(speed);
  }, [speed]);

  const handleFilterChange = useCallback((next: FilterMode) => {
    setFilterMode(next);
    postComputeHostAction('pixel', { type: 'opl-set-filter', filterMode: next });
  }, []);

  const handleReset = useCallback(() => {
    setFocusedUserKey(null);
    setHoveredUserKey(null);
    setSelected(null);
    setFilterMode('all');
    stageRef.current?.resetView();
    postComputeHostAction('pixel', { type: 'opl-set-filter', filterMode: 'all' });
  }, []);

  const handleLocateInfra = useCallback((nodeId: string) => {
    postComputeHostAction('pixel', { type: 'opl-locate-infra', nodeId });
  }, []);

  const roster = model.users.slice(0, 8);

  return (
    <div className={`pxl-root theme-${themeMode}`}>
      <div className="pxl-canvas-host" ref={hostRef} />

      <div className="pxl-hud-tl">
        <div className="pxl-seg-group" role="tablist" aria-label="筛选节点状态">
          <button
            type="button"
            className={`pxl-seg-btn ${filterMode === 'all' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange('all')}
          >
            全部 ({model.summary.dispatchCardsTotal})
          </button>
          <button
            type="button"
            className={`pxl-seg-btn is-free ${filterMode === 'free' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange('free')}
          >
            <span className="pxl-dot is-free" />
            空闲 ({model.summary.dispatchCardsFree})
          </button>
          <button
            type="button"
            className={`pxl-seg-btn is-hold ${filterMode === 'hold' ? 'is-active' : ''}`}
            onClick={() => handleFilterChange('hold')}
          >
            <span className="pxl-dot is-hold" />
            低负载 ({model.summary.dispatchCardsHold})
          </button>
        </div>
        {isDemo && <span className="pxl-demo-pill">演示数据</span>}
      </div>

      <div className="pxl-hud-tr">
        <button
          type="button"
          className="pxl-icon-btn"
          title="切换动画倍速"
          onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
        >
          {speed}x
        </button>
        <button
          type="button"
          className={`pxl-icon-btn ${paused ? 'is-active' : ''}`}
          title={paused ? '继续动画' : '暂停动画'}
          onClick={() => setPaused((p) => !p)}
        >
          {paused ? <Play size={14} /> : <Pause size={14} />}
        </button>
        {isDemo && (
          <button
            type="button"
            className="pxl-icon-btn"
            title="切换日间/夜间"
            onClick={() => setThemeMode((t) => (t === 'dark' ? 'light' : 'dark'))}
          >
            {themeMode === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        )}
        <button type="button" className="pxl-icon-btn" title="重置视角与筛选" onClick={handleReset}>
          <RotateCcw size={14} />
        </button>
      </div>

      {selected && (
        <aside className="pxl-inspector" aria-label="选中实体详情">
          <div className="pxl-insp-head">
            <span className="pxl-swatch" style={{ background: selected.accent }} />
            <div className="pxl-insp-titles">
              <strong>{selected.title}</strong>
              <span>{selected.subtitle}</span>
            </div>
            <button type="button" className="pxl-close-btn" aria-label="关闭" onClick={() => setSelected(null)}>
              <X size={14} />
            </button>
          </div>
          <div className="pxl-insp-status">{selected.status}</div>
          <p className="pxl-insp-detail">{selected.detail}</p>
          {(selected.canLocateInfra || (selected.quickLaunches && selected.quickLaunches.length > 0)) && (
            <div className="pxl-insp-actions">
              {selected.quickLaunches?.map((lk) => (
                <a
                  key={lk.url}
                  className="pxl-action-btn is-primary"
                  href={lk.url}
                  target={lk.external ? '_blank' : '_top'}
                  rel={lk.external ? 'noopener noreferrer' : undefined}
                >
                  <ExternalLink size={12} />
                  {lk.label}
                </a>
              ))}
              {selected.canLocateInfra && selected.nodeId && (
                <button
                  type="button"
                  className="pxl-action-btn"
                  onClick={() => handleLocateInfra(selected.nodeId!)}
                >
                  <MapPin size={12} />
                  定位物理 U位
                </button>
              )}
            </div>
          )}
        </aside>
      )}

      {roster.length > 0 && (
        <div className="pxl-roster-bar" aria-label="活跃成员阵营过滤">
          {roster.map((u) => {
            const active = focusedUserKey === u.userKey;
            const meta =
              u.activeCards + u.holdCards > 0
                ? `${u.activeCards + u.holdCards}卡`
                : `${Math.round(u.cpuCores)}核`;
            return (
              <button
                key={u.userKey}
                type="button"
                className={`pxl-chip ${active ? 'is-active' : ''}`}
                style={{ '--chip-color': u.colorHex } as React.CSSProperties}
                onMouseEnter={() => setHoveredUserKey(u.userKey)}
                onMouseLeave={() => setHoveredUserKey(null)}
                onClick={() => setFocusedUserKey((prev) => (prev === u.userKey ? null : u.userKey))}
              >
                <span className="pxl-swatch" style={{ background: u.colorHex }} />
                <span>{u.displayName}</span>
                <span className="pxl-chip-meta">{meta}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
