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
  // Architectural Scale-Model Plinth & Cutaway Structure (Unified Neutral Cool-Slate Family)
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
  wallInner: string;
  wallCap: string;
  alcoveBack: string;
  slatWood: string;
  windowFrame: string;
  windowGlass: string;
  windowGlow: string;
  shaftColor: string;
  shaftOpacity: number;
  // Achromatic Optical Quartz Glass & Track
  glassTint: string;
  glassRimColor: string;
  domeAttenuation: string;
  trackBed: string;
  trackChevron: string;
  plaqueBg: string;
  plaqueBorder: string;
  plaqueText: string;
  plaqueSub: string;
  // Semantic live-telemetry hardware colors (sole high-chroma accents in scene)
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
  bg: '#eaeef4',
  skyZenith: '#dce3ed',
  skyHorizon: '#f7f9fc',
  skyGround: '#d4dce7',
  fogColor: '#eaeef4',
  ambientColor: '#ffffff',
  ambientIntensity: 0.24,
  hemiSky: '#ffffff',
  hemiGround: '#cfd7e3',
  hemiIntensity: 0.34,
  keyColor: '#ffffff',
  keyIntensity: 1.54,
  rimColor: '#dbeafe',
  rimIntensity: 0.50,
  fillColor: '#f1f5f9',
  fillIntensity: 0.24,
  envIntensity: 0.80,
  toneExposure: 0.98,
  shadowColor: '#253041',
  shadowOpacity: 0.34,
  bloomThreshold: 1.54,
  bloomStrength: 0.06,
  bloomRadius: 0.34,
  // Unified 5600K Nordic Architectural Cleanroom Scale-Model Plinth & Dove-Slate Cutaway Walls
  plinthChassis: '#2d3440',
  plinthSeamGlow: '#cbd5e1',
  oakBase: '#475569',
  oakRim: '#cfd6e0',
  ceramicTrim: '#e6ebf2',
  brassAccent: '#cbd5e1',
  terrazzoFloor: '#f1f4f8',
  floorReflectStrength: 0.06,
  lawnTint: '#4b7f69',
  deckTop: '#f6f8fb',
  deckEdge: '#94a3b8',
  gridLine: '#d5dde7',
  wallColor: '#f7f9fc',
  wallInner: '#edf1f7',
  wallCap: '#8a95a5',
  alcoveBack: '#dfe5ee',
  slatWood: '#c3ccd8',
  windowFrame: '#475569',
  windowGlass: '#dbeafe',
  windowGlow: '#ffffff',
  shaftColor: '#ffffff',
  shaftOpacity: 0.08,
  glassTint: '#e6edf5',
  glassRimColor: '#8b9bb0',
  domeAttenuation: '#dce6f2',
  trackBed: '#d5dde8',
  trackChevron: '#0284c7',
  plaqueBg: 'rgba(248, 250, 253, 0.94)',
  plaqueBorder: 'rgba(100, 116, 139, 0.34)',
  plaqueText: '#0f172a',
  plaqueSub: '#475569',
  freeColor: '#059669',
  freeGlow: '#10b981',
  holdColor: '#d97706',
  holdGlow: '#f59e0b',
  serviceColor: '#0284c7',
  serviceGlow: '#0ea5e9',
  lampEmissive: '#f1f5f9',
  lampPointIntensity: 0.35,
  zoneInk: '#1e293b',
  zoneSubInk: '#64748b',
};

export const STARRY_CAMPUS_THEME: CampusThemePalette = {
  mode: 'dark',
  bg: '#0b0e14',
  skyZenith: '#06080d',
  skyHorizon: '#161d2a',
  skyGround: '#080b10',
  fogColor: '#0b0e14',
  ambientColor: '#b8c4dc',
  ambientIntensity: 0.26,
  hemiSky: '#566d96',
  hemiGround: '#121620',
  hemiIntensity: 0.42,
  keyColor: '#f1f5f9',
  keyIntensity: 1.46,
  rimColor: '#93c5fd',
  rimIntensity: 0.82,
  fillColor: '#cbd5e1',
  fillIntensity: 0.22,
  envIntensity: 1.02,
  toneExposure: 1.02,
  shadowColor: '#03050a',
  shadowOpacity: 0.58,
  bloomThreshold: 1.24,
  bloomStrength: 0.19,
  bloomRadius: 0.42,
  // Midnight Architectural Command Diorama: Anodized Obsidian Plinth + Charcoal-Slate Walls + Titanium Trims
  plinthChassis: '#131720',
  plinthSeamGlow: '#94a3b8',
  oakBase: '#1e2533',
  oakRim: '#242c3c',
  ceramicTrim: '#232b3b',
  brassAccent: '#94a3b8',
  terrazzoFloor: '#131822',
  floorReflectStrength: 0.15,
  lawnTint: '#285848',
  deckTop: '#1c2331',
  deckEdge: '#94a3b8',
  gridLine: '#252f42',
  wallColor: '#1b2230',
  wallInner: '#161c28',
  wallCap: '#384357',
  alcoveBack: '#111620',
  slatWood: '#2c3547',
  windowFrame: '#64748b',
  windowGlass: '#cbd5e1',
  windowGlow: '#e2e8f0',
  shaftColor: '#cbd5e1',
  shaftOpacity: 0.06,
  glassTint: '#cbd5e1',
  glassRimColor: '#e2e8f0',
  domeAttenuation: '#94a3b8',
  trackBed: '#192336',
  trackChevron: '#38bdf8',
  plaqueBg: 'rgba(17, 22, 33, 0.90)',
  plaqueBorder: 'rgba(148, 163, 184, 0.36)',
  plaqueText: '#f8fafc',
  plaqueSub: '#cbd5e1',
  freeColor: '#10b981',
  freeGlow: '#34d399',
  holdColor: '#f59e0b',
  holdGlow: '#fbbf24',
  serviceColor: '#38bdf8',
  serviceGlow: '#7dd3fc',
  lampEmissive: '#e2e8f0',
  lampPointIntensity: 2.5,
  zoneInk: '#e2e8f0',
  zoneSubInk: '#94a3b8',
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
