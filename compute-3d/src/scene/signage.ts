import * as THREE from 'three';
import type { CampusThemePalette } from './themePalette';

function setupTex(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Physical museum/campus tilted node plaque texture (replaces DOM <Html> completely).
 */
export function createNodePlaqueTexture(
  title: string,
  dotColor: string,
  theme: CampusThemePalette,
  tag?: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 420;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = theme.plaqueBg;
    ctx.strokeStyle = theme.plaqueBorder;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(4, 4, 412, 88, 18);
    ctx.fill();
    ctx.stroke();

    // Accent dot
    ctx.fillStyle = dotColor;
    ctx.beginPath();
    ctx.arc(36, 48, 13, 0, Math.PI * 2);
    ctx.fill();

    // Crisp node ID (wider canvas avoids awkward truncation of DeepSeek/storage titles)
    ctx.fillStyle = theme.plaqueText;
    ctx.font = '700 30px "PingFang SC", "Hiragino Sans GB", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const clipped = title.length > 18 ? `${title.slice(0, 17)}…` : title;
    ctx.fillText(clipped, 62, tag ? 34 : 49);

    if (tag) {
      const subColor =
        theme.mode === 'light' && dotColor === '#f59e0b'
          ? '#b45309'
          : theme.mode === 'light' && dotColor === '#10b981'
            ? '#047857'
            : theme.mode === 'light' && dotColor === '#0ea5e9'
              ? '#0369a1'
              : dotColor;
      ctx.fillStyle = subColor;
      ctx.font = '700 22px "PingFang SC", "Hiragino Sans GB", system-ui, sans-serif';
      ctx.fillText(tag, 62, 66);
    }
  }
  return setupTex(canvas);
}

/**
 * Minimalist territory flag texture anchored at the corner of a researcher's contiguous GPU patch.
 */
export function createTerritoryFlagTexture(
  name: string,
  count: number,
  colorHex: string,
  hasHold: boolean,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 80;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 240, 80);
    ctx.fillStyle = colorHex;
    ctx.beginPath();
    ctx.roundRect(6, 8, 228, 64, 18);
    ctx.fill();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 28px "PingFang SC", "Hiragino Sans GB", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const shortName = name.length > 5 ? `${name.slice(0, 5)}` : name;
    const text = hasHold ? `${shortName} ×${count} zZ` : `${shortName} ×${count}`;
    ctx.fillText(text, 120, 41);
  }
  return setupTex(canvas);
}

/**
 * Pure symbolic speech bubble emote (zero verbose text) for characters & mascots.
 */
export function createEmoteBubbleTexture(
  kind: 'zzz' | 'star' | 'queue' | 'spark',
  accentColor: string,
  isDark: boolean,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 112;
  canvas.height = 112;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 112, 112);
    const bg =
      kind === 'zzz'
        ? '#fff7dc'
        : kind === 'star'
          ? '#fff3c4'
          : isDark
            ? 'rgba(22, 32, 52, 0.94)'
            : 'rgba(255, 255, 255, 0.96)';
    ctx.fillStyle = bg;
    ctx.strokeStyle = kind === 'zzz' ? '#f59e0b' : accentColor;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(56, 48, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(46, 78);
    ctx.lineTo(56, 94);
    ctx.lineTo(66, 78);
    ctx.closePath();
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (kind === 'zzz') {
      ctx.fillStyle = '#b45309';
      ctx.font = '800 28px system-ui, sans-serif';
      ctx.fillText('zZ', 56, 49);
    } else if (kind === 'star') {
      ctx.fillStyle = '#d97706';
      ctx.font = '800 40px system-ui, sans-serif';
      ctx.fillText('★', 56, 50);
    } else if (kind === 'queue') {
      ctx.fillStyle = '#475569';
      ctx.font = '700 34px system-ui, sans-serif';
      ctx.fillText('…', 56, 45);
    } else {
      ctx.fillStyle = accentColor;
      ctx.font = '800 38px system-ui, sans-serif';
      ctx.fillText('✦', 56, 49);
    }
  }
  return setupTex(canvas);
}

/**
 * Ground-etched campus zone silkscreen label texture (zero occlusion).
 */
export function createZoneFloorTexture(
  title: string,
  sub: string,
  theme: CampusThemePalette,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 512, 96);
    ctx.fillStyle = theme.zoneInk;
    ctx.font = '700 32px "PingFang SC", "Hiragino Sans GB", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, 256, 36);

    ctx.fillStyle = theme.zoneSubInk;
    ctx.font = '500 20px "PingFang SC", "Hiragino Sans GB", system-ui, sans-serif';
    ctx.fillText(sub, 256, 70);
  }
  return setupTex(canvas);
}

/**
 * Compact billboard tag shown only while camera is actively following a moving data shuttle.
 */
export function createShuttleTagTexture(
  label: string,
  colorHex: string,
  isDark: boolean,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 360;
  canvas.height = 76;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 360, 76);
    ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.94)' : 'rgba(255, 255, 255, 0.96)';
    ctx.strokeStyle = colorHex;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(6, 6, 348, 64, 18);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = colorHex;
    ctx.beginPath();
    ctx.arc(32, 38, 10, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = isDark ? '#f1f5f9' : '#1e293b';
    ctx.font = '600 24px "PingFang SC", "Hiragino Sans GB", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const clipped = label.length > 15 ? `${label.slice(0, 15)}…` : label;
    ctx.fillText(clipped, 54, 39);
  }
  return setupTex(canvas);
}
