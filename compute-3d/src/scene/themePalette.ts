import type { ThemeMode } from '../types';

export interface CampusThemePalette {
  mode: ThemeMode;
  bg: string;
  fogColor: string;
  // Lighting rig
  ambientColor: string;
  ambientIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  keyColor: string;
  keyIntensity: number;
  rimColor: string;
  rimIntensity: number;
  fillColor: string;
  fillIntensity: number;
  envIntensity: number;
  toneExposure: number;
  shadowOpacity: number;
  // Diorama plinth & courtyard architecture
  oakBase: string;
  oakRim: string;
  ceramicTrim: string;
  brassAccent: string;
  terrazzoFloor: string;
  lawnTint: string;
  deckTop: string;
  deckEdge: string;
  gridLine: string;
  wallColor: string;
  wallCap: string;
  windowFrame: string;
  windowGlass: string;
  windowGlow: string;
  shaftColor: string;
  shaftOpacity: number;
  // Track & signage
  trackBed: string;
  trackChevron: string;
  plaqueBg: string;
  plaqueBorder: string;
  plaqueText: string;
  plaqueSub: string;
  // Semantic hardware colors
  freeColor: string;
  freeGlow: string;
  holdColor: string;
  holdGlow: string;
  serviceColor: string;
  serviceGlow: string;
  lampEmissive: string;
  lampPointIntensity: number;
  // Ground silkscreen ink
  zoneInk: string;
  zoneSubInk: string;
}

export const SUNLIT_CAMPUS_THEME: CampusThemePalette = {
  mode: 'light',
  bg: '#d4dfec',
  fogColor: '#d4dfec',
  ambientColor: '#ffffff',
  ambientIntensity: 0.18,
  hemiSky: '#f5f9ff',
  hemiGround: '#8fa3b8',
  hemiIntensity: 0.34,
  keyColor: '#fff9ef',
  keyIntensity: 2.05,
  rimColor: '#b8dcff',
  rimIntensity: 0.55,
  fillColor: '#e2f0ff',
  fillIntensity: 0.10,
  envIntensity: 0.28,
  toneExposure: 1.0,
  shadowOpacity: 0.42,
  oakBase: '#7c5332',
  oakRim: '#a37146',
  ceramicTrim: '#e2e8f0',
  brassAccent: '#c9a152',
  terrazzoFloor: '#eef2f7',
  lawnTint: '#6cc48c',
  deckTop: '#f8fafc',
  deckEdge: '#94a3b8',
  gridLine: '#c4d2e0',
  wallColor: '#dde5ef',
  wallCap: '#88b2a0',
  windowFrame: '#4d7c6b',
  windowGlass: '#8cc9f5',
  windowGlow: '#fff4d4',
  shaftColor: '#f6cb72',
  shaftOpacity: 0.0,
  trackBed: '#334155',
  trackChevron: '#7dd3fc',
  plaqueBg: '#ffffff',
  plaqueBorder: '#64748b',
  plaqueText: '#0f172a',
  plaqueSub: '#334155',
  freeColor: '#10b981',
  freeGlow: '#34d399',
  holdColor: '#f59e0b',
  holdGlow: '#fbbf24',
  serviceColor: '#0ea5e9',
  serviceGlow: '#38bdf8',
  lampEmissive: '#ffd58a',
  lampPointIntensity: 0.0,
  zoneInk: '#3b5563',
  zoneSubInk: '#64748b',
};

export const STARRY_CAMPUS_THEME: CampusThemePalette = {
  mode: 'dark',
  bg: '#090f1d',
  fogColor: '#090f1d',
  ambientColor: '#9fb6d8',
  ambientIntensity: 0.24,
  hemiSky: '#3b5786',
  hemiGround: '#1a2433',
  hemiIntensity: 0.38,
  keyColor: '#dceaff',
  keyIntensity: 1.42,
  rimColor: '#ffcb8a',
  rimIntensity: 0.74,
  fillColor: '#6ea8fe',
  fillIntensity: 0.14,
  envIntensity: 0.34,
  toneExposure: 1.06,
  shadowOpacity: 0.56,
  oakBase: '#3a291f',
  oakRim: '#5c4333',
  ceramicTrim: '#314056',
  brassAccent: '#d6ae60',
  terrazzoFloor: '#141e30',
  lawnTint: '#255246',
  deckTop: '#1f2e47',
  deckEdge: '#32445e',
  gridLine: '#253652',
  wallColor: '#19263c',
  wallCap: '#33465e',
  windowFrame: '#4f7c72',
  windowGlass: '#264268',
  windowGlow: '#4f86c6',
  shaftColor: '#7eb6ff',
  shaftOpacity: 0.04,
  trackBed: '#0c1322',
  trackChevron: '#4fa8db',
  plaqueBg: '#1b2538',
  plaqueBorder: '#475975',
  plaqueText: '#f1f5f9',
  plaqueSub: '#9db0c9',
  freeColor: '#10b981',
  freeGlow: '#34d399',
  holdColor: '#f59e0b',
  holdGlow: '#fbbf24',
  serviceColor: '#38bdf8',
  serviceGlow: '#7dd3fc',
  lampEmissive: '#ffc46b',
  lampPointIntensity: 3.6,
  zoneInk: '#b7c9e2',
  zoneSubInk: '#7c93b2',
};

export function getCampusTheme(mode: ThemeMode): CampusThemePalette {
  return mode === 'dark' ? STARRY_CAMPUS_THEME : SUNLIT_CAMPUS_THEME;
}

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

/**
 * Maps GPU/CPU utilization percentage & optional temperature into a crisp load heatmap color.
 */
export function getLoadHeatColor(utilPct: number, tempC?: number | null): string {
  const heatScore = Math.max(
    Math.min(100, Math.max(0, utilPct)),
    tempC != null ? Math.min(100, Math.max(0, ((tempC - 32) / 48) * 100)) : 0,
  );
  if (heatScore < 12) return '#10b981'; // Cool idle mint
  if (heatScore < 42) return '#38bdf8'; // Calm sky
  if (heatScore < 68) return '#f59e0b'; // Warm amber
  if (heatScore < 85) return '#f97316'; // Hot tangerine
  return '#ef4444'; // Peak coral red
}
