import { DEMO_COMPUTE_ENVELOPE, DEMO_PORTAL_CFG } from './demoSnapshot';
import { normalizeUserKey } from './normalize';
import {
  COMPUTE_VIEW_PROTOCOL,
  type ComputeLiveEnvelope,
  type ComputePortalCfg,
  type FilterMode,
  type OplComputePluginAction,
  type OplComputePluginSyncMessage,
  type ThemeMode,
} from './types';

declare global {
  interface Window {
    __OPL_COMPUTE_VIEW_BOOT__?: OplComputePluginSyncMessage;
    __OPL_COMPUTE_3D_BOOT__?: OplComputePluginSyncMessage;
  }
}

export interface InitialComputeBootState {
  envelope: ComputeLiveEnvelope;
  cfg: ComputePortalCfg;
  viewerUsername: string;
  theme: ThemeMode;
  filterMode: FilterMode;
  visible: boolean;
  locatableIds: Set<string>;
  isDemo: boolean;
  initialFocusUser: string | null;
}

export function readInitialComputeBootState(defaultLocatableIds: string[] = []): InitialComputeBootState {
  const qs = new URLSearchParams(window.location.search);
  const qsTheme = qs.get('theme');
  const qsFilter = qs.get('filter');
  const qsMe = qs.get('me') || '';
  const qsFocus = qs.get('focusUser');
  const forceDemo = qs.get('demo') === '1';

  let parentBoot: OplComputePluginSyncMessage | undefined;
  if (!forceDemo) {
    try {
      if (window.parent && window.parent !== window) {
        parentBoot = window.parent.__OPL_COMPUTE_VIEW_BOOT__ || window.parent.__OPL_COMPUTE_3D_BOOT__;
      }
    } catch {
      // Cross-origin fallback relies on postMessage sync
    }
  }

  const prefersDark =
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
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
      : parentBoot?.filterMode === 'free' || parentBoot?.filterMode === 'hold' || parentBoot?.filterMode === 'all'
        ? parentBoot.filterMode
        : 'all';

  if (parentBoot?.payload?.available && parentBoot.payload.snapshot) {
    return {
      envelope: parentBoot.payload,
      cfg: parentBoot.cfg || {},
      viewerUsername: qsMe || parentBoot.viewer?.username || '',
      theme: resolvedTheme,
      filterMode: resolvedFilter,
      visible: typeof parentBoot.visible === 'boolean' ? parentBoot.visible : true,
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
    visible: true,
    locatableIds: new Set(defaultLocatableIds),
    isDemo: true,
    initialFocusUser: qsFocus ? normalizeUserKey(qsFocus) : null,
  };
}

export function postComputeHostAction(pluginId: string, action: OplComputePluginAction): void {
  if (!window.parent || window.parent === window) return;
  try {
    window.parent.postMessage(
      {
        protocol: COMPUTE_VIEW_PROTOCOL,
        source: pluginId === '3d' ? 'opl-compute-3d' : 'opl-compute-view',
        ...action,
        viewId: action.viewId || pluginId,
      },
      window.location.origin,
    );
  } catch {
    // ignore cross-frame teardown edges
  }
}

export function subscribeComputeHostSync(
  pluginId: string,
  onSync: (msg: OplComputePluginSyncMessage) => void,
): () => void {
  const onMessage = (ev: MessageEvent) => {
    if (ev.origin !== window.location.origin) return;
    const data = ev.data as OplComputePluginSyncMessage | undefined;
    if (!data || data.source !== 'opl-compute-portal' || data.type !== 'opl-compute-sync') return;
    onSync(data);
  };
  window.addEventListener('message', onMessage);
  postComputeHostAction(pluginId, { type: 'opl-compute-ready', viewId: pluginId });
  return () => window.removeEventListener('message', onMessage);
}
