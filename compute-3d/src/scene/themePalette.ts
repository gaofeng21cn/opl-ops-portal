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
  // Tactile Museum Diorama Table & Cutaway Architecture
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
  bg: '#ece5d8',
  skyZenith: '#e0d7c7',
  skyHorizon: '#fcf9f2',
  skyGround: '#ded4c3',
  fogColor: '#ece5d8',
  ambientColor: '#ffffff',
  ambientIntensity: 0.22,
  hemiSky: '#ffffff',
  hemiGround: '#dcd3c4',
  hemiIntensity: 0.34,
  keyColor: '#fffaf0',
  keyIntensity: 1.56,
  rimColor: '#c4e4ff',
  rimIntensity: 0.54,
  fillColor: '#faf2e4',
  fillIntensity: 0.22,
  envIntensity: 0.82,
  toneExposure: 0.98,
  shadowColor: '#4f3f30',
  shadowOpacity: 0.38,
  bloomThreshold: 1.54,
  bloomStrength: 0.065,
  bloomRadius: 0.34,
  // Warm Walnut & Honey-Oak Physical Display Table + Bright Alabaster Museum Gallery Floor
  plinthChassis: '#593d28',
  plinthSeamGlow: '#d9a45b',
  oakBase: '#8f6440',
  oakRim: '#c79a6b',
  ceramicTrim: '#efe8db',
  brassAccent: '#c99a45',
  terrazzoFloor: '#fbf8f2',
  floorReflectStrength: 0.07,
  lawnTint: '#5fa173',
  deckTop: '#ffffff',
  deckEdge: '#38bdf8',
  gridLine: '#dfd6c7',
  wallColor: '#f7f2e8',
  wallInner: '#f1eadc',
  wallCap: '#c48958',
  alcoveBack: '#e3dacb',
  slatWood: '#9e7149',
  windowFrame: '#6b5542',
  windowGlass: '#7dd3fc',
  windowGlow: '#fff9eb',
  shaftColor: '#ffe29a',
  shaftOpacity: 0.12,
  glassTint: '#38bdf8',
  glassRimColor: '#0284c7',
  domeAttenuation: '#bae6fd',
  trackBed: '#dfd6c7',
  trackChevron: '#0284c7',
  plaqueBg: 'rgba(253, 250, 244, 0.94)',
  plaqueBorder: 'rgba(138, 106, 68, 0.42)',
  plaqueText: '#1c1917',
  plaqueSub: '#44403c',
  freeColor: '#059669',
  freeGlow: '#10b981',
  holdColor: '#d97706',
  holdGlow: '#f59e0b',
  serviceColor: '#0284c7',
  serviceGlow: '#0ea5e9',
  lampEmissive: '#fbbf24',
  lampPointIntensity: 0.45,
  zoneInk: '#3d3024',
  zoneSubInk: '#705d4b',
};

export const STARRY_CAMPUS_THEME: CampusThemePalette = {
  mode: 'dark',
  bg: '#0d1018',
  skyZenith: '#06080d',
  skyHorizon: '#1a2030',
  skyGround: '#0a0d14',
  fogColor: '#0d1018',
  ambientColor: '#b8c4dc',
  ambientIntensity: 0.26,
  hemiSky: '#566d96',
  hemiGround: '#1b1815',
  hemiIntensity: 0.42,
  keyColor: '#eef2ff',
  keyIntensity: 1.46,
  rimColor: '#7dd3fc',
  rimIntensity: 0.88,
  fillColor: '#ffd28e',
  fillIntensity: 0.24,
  envIntensity: 1.04,
  toneExposure: 1.02,
  shadowColor: '#03050a',
  shadowOpacity: 0.58,
  bloomThreshold: 1.24,
  bloomStrength: 0.20,
  bloomRadius: 0.42,
  // Night at the Science Museum: Deep Walnut Table + Charcoal-Slate Walls + Warm Brass Sconces
  plinthChassis: '#2a1b12',
  plinthSeamGlow: '#dfb260',
  oakBase: '#3d291b',
  oakRim: '#5c402b',
  ceramicTrim: '#2a3244',
  brassAccent: '#dfb462',
  terrazzoFloor: '#141924',
  floorReflectStrength: 0.16,
  lawnTint: '#285c48',
  deckTop: '#1e2636',
  deckEdge: '#38bdf8',
  gridLine: '#252f42',
  wallColor: '#1d2434',
  wallInner: '#181e2c',
  wallCap: '#7d593a',
  alcoveBack: '#121722',
  slatWood: '#593e29',
  windowFrame: '#6e5b49',
  windowGlass: '#38bdf8',
  windowGlow: '#ffcf86',
  shaftColor: '#ffd28a',
  shaftOpacity: 0.08,
  glassTint: '#7dd3fc',
  glassRimColor: '#e0f2fe',
  domeAttenuation: '#7dd3fc',
  trackBed: '#192336',
  trackChevron: '#38bdf8',
  plaqueBg: 'rgba(18, 23, 36, 0.90)',
  plaqueBorder: 'rgba(223, 180, 98, 0.45)',
  plaqueText: '#f8fafc',
  plaqueSub: '#cbd5e1',
  freeColor: '#10b981',
  freeGlow: '#34d399',
  holdColor: '#f59e0b',
  holdGlow: '#fbbf24',
  serviceColor: '#38bdf8',
  serviceGlow: '#7dd3fc',
  lampEmissive: '#ffca7a',
  lampPointIntensity: 3.4,
  zoneInk: '#e2dcd2',
  zoneSubInk: '#9aa4b8',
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
