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
  bg: '#e8f1f8',
  fogColor: '#e8f1f8',
  ambientColor: '#fffdf9',
  ambientIntensity: 0.42,
  hemiSky: '#f0f7ff',
  hemiGround: '#bcd4c2',
  hemiIntensity: 0.54,
  keyColor: '#fff5e0',
  keyIntensity: 1.12,
  rimColor: '#9fd0ff',
  rimIntensity: 0.48,
  fillColor: '#dceeff',
  fillIntensity: 0.18,
  envIntensity: 0.38,
  toneExposure: 0.92,
  shadowOpacity: 0.28,
  oakBase: '#b08f69',
  oakRim: '#cfb28c',
  ceramicTrim: '#f1f5f9',
  brassAccent: '#c9a152',
  terrazzoFloor: '#eef3f7',
  lawnTint: '#8ad0a2',
  deckTop: '#f8fafc',
  deckEdge: '#cbd5e1',
  gridLine: '#d5e0eb',
  wallColor: '#f5f8fb',
  wallCap: '#bcd3ca',
  windowFrame: '#5e8f7d',
  windowGlass: '#9ed2f7',
  windowGlow: '#fff4d4',
  shaftColor: '#f6cb72',
  shaftOpacity: 0.11,
  trackBed: '#cfdde9',
  trackChevron: '#3b82b8',
  plaqueBg: '#ffffff',
  plaqueBorder: '#94a3b8',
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
  bg: '#0e1628',
  fogColor: '#0e1628',
  ambientColor: '#9fb6d8',
  ambientIntensity: 0.56,
  hemiSky: '#415c8a',
  hemiGround: '#24303e',
  hemiIntensity: 0.68,
  keyColor: '#dceaff',
  keyIntensity: 0.96,
  rimColor: '#ffcb8a',
  rimIntensity: 0.64,
  fillColor: '#6ea8fe',
  fillIntensity: 0.28,
  envIntensity: 0.42,
  toneExposure: 1.08,
  shadowOpacity: 0.46,
  oakBase: '#2d241e',
  oakRim: '#4a3b30',
  ceramicTrim: '#314056',
  brassAccent: '#d6ae60',
  terrazzoFloor: '#182236',
  lawnTint: '#255246',
  deckTop: '#1f2e47',
  deckEdge: '#32445e',
  gridLine: '#253652',
  wallColor: '#1b263b',
  wallCap: '#33465e',
  windowFrame: '#4f7c72',
  windowGlass: '#264268',
  windowGlow: '#4f86c6',
  shaftColor: '#7eb6ff',
  shaftOpacity: 0.14,
  trackBed: '#131b2b',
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
