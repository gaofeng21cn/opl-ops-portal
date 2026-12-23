import type { ThemeMode } from '../types';

export interface CampusThemePalette {
  mode: ThemeMode;
  bg: string;
  skyZenith: string;
  skyHorizon: string;
  skyGround: string;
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
  shadowColor: string;
  shadowOpacity: number;
  // Selective linear HDR bloom
  bloomThreshold: number;
  bloomStrength: number;
  bloomRadius: number;
  // Floating optical pavilion & courtyard architecture
  plinthChassis: string;
  plinthSeamGlow: string;
  oakBase: string;
  oakRim: string;
  ceramicTrim: string;
  brassAccent: string;
  terrazzoFloor: string;
  floorReflectStrength: number;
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
  // Optical glass & track
  glassTint: string;
  glassRimColor: string;
  domeAttenuation: string;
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
  bg: '#dce8f6',
  skyZenith: '#c9ddf3',
  skyHorizon: '#eef5fc',
  skyGround: '#cbdff2',
  fogColor: '#dce8f6',
  ambientColor: '#ffffff',
  ambientIntensity: 0.17,
  hemiSky: '#f8fbff',
  hemiGround: '#8fa9c7',
  hemiIntensity: 0.28,
  keyColor: '#fffaf0',
  keyIntensity: 1.48,
  rimColor: '#93c5fd',
  rimIntensity: 0.58,
  fillColor: '#dbeafe',
  fillIntensity: 0.18,
  envIntensity: 0.82,
  toneExposure: 0.94,
  shadowColor: '#334e78',
  shadowOpacity: 0.38,
  bloomThreshold: 1.56,
  bloomStrength: 0.06,
  bloomRadius: 0.34,
  plinthChassis: '#8fa3bc',
  plinthSeamGlow: '#0284c7',
  oakBase: '#8fa3bc',
  oakRim: '#c6d8ec',
  ceramicTrim: '#e2ecf6',
  brassAccent: '#c79e4f',
  terrazzoFloor: '#e5eef8',
  floorReflectStrength: 0.10,
  lawnTint: '#5ec492',
  deckTop: '#f8fbff',
  deckEdge: '#7dd3fc',
  gridLine: '#b5cae0',
  wallColor: '#d4e2f1',
  wallCap: '#64748b',
  windowFrame: '#4e6785',
  windowGlass: '#7dd3fc',
  windowGlow: '#ffffff',
  shaftColor: '#fde68a',
  shaftOpacity: 0.11,
  glassTint: '#38bdf8',
  glassRimColor: '#0284c7',
  domeAttenuation: '#bae6fd',
  trackBed: '#b9d5f2',
  trackChevron: '#0284c7',
  plaqueBg: 'rgba(255, 255, 255, 0.92)',
  plaqueBorder: 'rgba(71, 101, 138, 0.48)',
  plaqueText: '#0f172a',
  plaqueSub: '#334155',
  freeColor: '#059669',
  freeGlow: '#10b981',
  holdColor: '#d97706',
  holdGlow: '#f59e0b',
  serviceColor: '#0284c7',
  serviceGlow: '#0ea5e9',
  lampEmissive: '#fbbf24',
  lampPointIntensity: 0.0,
  zoneInk: '#1e3a5f',
  zoneSubInk: '#476282',
};

export const STARRY_CAMPUS_THEME: CampusThemePalette = {
  mode: 'dark',
  bg: '#08101f',
  skyZenith: '#040812',
  skyHorizon: '#122444',
  skyGround: '#070d1a',
  fogColor: '#08101f',
  ambientColor: '#9fb8dc',
  ambientIntensity: 0.25,
  hemiSky: '#4a6fa5',
  hemiGround: '#131d2e',
  hemiIntensity: 0.42,
  keyColor: '#e2eeff',
  keyIntensity: 1.48,
  rimColor: '#7dd3fc',
  rimIntensity: 0.96,
  fillColor: '#60a5fa',
  fillIntensity: 0.22,
  envIntensity: 1.06,
  toneExposure: 1.02,
  shadowColor: '#020617',
  shadowOpacity: 0.56,
  bloomThreshold: 1.24,
  bloomStrength: 0.20,
  bloomRadius: 0.42,
  plinthChassis: '#172338',
  plinthSeamGlow: '#38bdf8',
  oakBase: '#172338',
  oakRim: '#233552',
  ceramicTrim: '#2c3e5a',
  brassAccent: '#dfb868',
  terrazzoFloor: '#101a2c',
  floorReflectStrength: 0.20,
  lawnTint: '#1f5449',
  deckTop: '#1a2942',
  deckEdge: '#38bdf8',
  gridLine: '#233757',
  wallColor: '#1a2840',
  wallCap: '#475e80',
  windowFrame: '#547096',
  windowGlass: '#38bdf8',
  windowGlow: '#7dd3fc',
  shaftColor: '#7dd3fc',
  shaftOpacity: 0.075,
  glassTint: '#7dd3fc',
  glassRimColor: '#e0f2fe',
  domeAttenuation: '#7dd3fc',
  trackBed: '#132644',
  trackChevron: '#38bdf8',
  plaqueBg: 'rgba(13, 23, 42, 0.88)',
  plaqueBorder: 'rgba(125, 211, 252, 0.48)',
  plaqueText: '#f8fafc',
  plaqueSub: '#bae6fd',
  freeColor: '#10b981',
  freeGlow: '#34d399',
  holdColor: '#f59e0b',
  holdGlow: '#fbbf24',
  serviceColor: '#38bdf8',
  serviceGlow: '#7dd3fc',
  lampEmissive: '#ffc978',
  lampPointIntensity: 3.2,
  zoneInk: '#cbd5e1',
  zoneSubInk: '#7ea0c7',
};

export function getCampusTheme(mode: ThemeMode): CampusThemePalette {
  return mode === 'dark' ? STARRY_CAMPUS_THEME : SUNLIT_CAMPUS_THEME;
}

export const CAMPUS_FACTION_PALETTE = [
  '#7c3aed', // Crystal Violet
  '#0284c7', // Sky Cobalt
  '#ec4899', // Rose Quartz
  '#06b6d4', // Aqua Cyan
  '#f97316', // Coral Sun
  '#6366f1', // Indigo Sapphire
  '#14b8a6', // Mint Tourmaline
  '#e11d48', // Ruby Crimson
  '#2563eb', // Royal Cobalt
  '#a855f7', // Amethyst
] as const;

export function getLoadHeatColor(utilPct: number, tempC?: number | null): string {
  const heatScore = Math.max(
    Math.min(100, Math.max(0, utilPct)),
    tempC != null ? Math.min(100, Math.max(0, ((tempC - 32) / 48) * 100)) : 0,
  );
  if (heatScore < 12) return '#10b981';
  if (heatScore < 42) return '#38bdf8';
  if (heatScore < 68) return '#f59e0b';
  if (heatScore < 85) return '#f97316';
  return '#ef4444';
}
