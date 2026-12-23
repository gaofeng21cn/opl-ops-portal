import * as THREE from 'three';
import type { CampusThemePalette } from './themePalette';

function setupTex(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Slim translucent frosted-glass micro-plaque texture (2x Retina, zero heavy opaque box border).
 */
export function createNodePlaqueTexture(
  title: string,
  dotColor: string,
  theme: CampusThemePalette,
  tag?: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 124;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Translucent warm museum ivory / obsidian frosted acrylic pill
    const grad = ctx.createLinearGradient(0, 6, 0, 118);
    if (theme.mode === 'dark') {
      grad.addColorStop(0, 'rgba(24, 30, 46, 0.88)');
      grad.addColorStop(1, 'rgba(15, 20, 32, 0.80)');
    } else {
      grad.addColorStop(0, 'rgba(255, 253, 248, 0.93)');
      grad.addColorStop(1, 'rgba(246, 240, 230, 0.86)');
    }
    ctx.fillStyle = grad;
    ctx.strokeStyle = theme.plaqueBorder;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(6, 6, 628, 112, 28);
    ctx.fill();
    ctx.stroke();

    // Top specular glass catchline
    ctx.strokeStyle = theme.mode === 'dark' ? 'rgba(186, 230, 253, 0.28)' : 'rgba(255, 255, 255, 0.95)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(34, 9);
    ctx.lineTo(606, 9);
    ctx.stroke();

    // Luminous status dot + soft halo
    ctx.save();
    ctx.shadowColor = dotColor;
    ctx.shadowBlur = 14;
    ctx.fillStyle = dotColor;
    ctx.beginPath();
    ctx.arc(46, 62, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Crisp node title
    ctx.fillStyle = theme.plaqueText;
    ctx.font = '700 38px "PingFang SC", "Hiragino Sans GB", -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const clipped = title.length > 19 ? `${title.slice(0, 18)}…` : title;
    ctx.fillText(clipped, 78, tag ? 43 : 62);

    if (tag) {
      const subColor =
        theme.mode === 'light' && dotColor === '#f59e0b'
          ? '#b45309'
          : theme.mode === 'light' && dotColor === '#10b981'
            ? '#047857'
            : theme.mode === 'light' && (dotColor === '#0ea5e9' || dotColor === '#0284c7')
              ? '#0369a1'
              : dotColor;
      ctx.fillStyle = subColor;
      ctx.font = '600 27px "PingFang SC", "Hiragino Sans GB", -apple-system, system-ui, sans-serif';
      ctx.fillText(tag, 78, 86);
    }
  }
  return setupTex(canvas);
}

/**
 * Low-profile translucent glass territory badge (replaces opaque flagpole banners completely).
 */
export function createTerritoryFlagTexture(
  name: string,
  count: number,
  colorHex: string,
  hasHold: boolean,
  isDark = false,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 360;
  canvas.height = 88;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 360, 88);
    ctx.fillStyle = isDark ? 'rgba(13, 23, 42, 0.82)' : 'rgba(255, 255, 255, 0.88)';
    ctx.strokeStyle = colorHex;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(6, 6, 348, 76, 38);
    ctx.fill();
    ctx.stroke();

    // Faction jewel dot
    ctx.save();
    ctx.shadowColor = colorHex;
    ctx.shadowBlur = 10;
    ctx.fillStyle = colorHex;
    ctx.beginPath();
    ctx.arc(38, 44, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
    ctx.font = '700 32px "PingFang SC", "Hiragino Sans GB", -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const shortName = name.length > 5 ? `${name.slice(0, 5)}` : name;
    const text = hasHold ? `${shortName} · ${count}卡 zZ` : `${shortName} · ${count}卡`;
    ctx.fillText(text, 62, 45);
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
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);
    const bg =
      kind === 'zzz'
        ? 'rgba(255, 248, 220, 0.92)'
        : kind === 'star'
          ? 'rgba(255, 244, 198, 0.92)'
          : isDark
            ? 'rgba(18, 30, 52, 0.88)'
            : 'rgba(255, 255, 255, 0.92)';
    ctx.fillStyle = bg;
    ctx.strokeStyle = kind === 'zzz' ? '#f59e0b' : accentColor;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(64, 54, 38, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(53, 88);
    ctx.lineTo(64, 106);
    ctx.lineTo(75, 88);
    ctx.closePath();
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (kind === 'zzz') {
      ctx.fillStyle = '#b45309';
      ctx.font = '800 32px system-ui, sans-serif';
      ctx.fillText('zZ', 64, 55);
    } else if (kind === 'star') {
      ctx.fillStyle = '#d97706';
      ctx.font = '800 44px system-ui, sans-serif';
      ctx.fillText('★', 64, 56);
    } else if (kind === 'queue') {
      ctx.fillStyle = '#475569';
      ctx.font = '700 38px system-ui, sans-serif';
      ctx.fillText('…', 64, 51);
    } else {
      ctx.fillStyle = accentColor;
      ctx.font = '800 42px system-ui, sans-serif';
      ctx.fillText('✦', 64, 55);
    }
  }
  return setupTex(canvas);
}

/**
 * Ground-etched campus zone silkscreen label texture (2x crispness, zero occlusion).
 */
export function createZoneFloorTexture(
  title: string,
  sub: string,
  theme: CampusThemePalette,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 116;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 640, 116);
    ctx.fillStyle = theme.zoneInk;
    ctx.font = '700 38px "PingFang SC", "Hiragino Sans GB", -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, 320, 42);

    ctx.fillStyle = theme.zoneSubInk;
    ctx.font = '500 24px "PingFang SC", "Hiragino Sans GB", -apple-system, system-ui, sans-serif';
    ctx.fillText(sub, 320, 84);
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
  canvas.width = 650;
  canvas.height = 88;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 650, 88);
    ctx.fillStyle = isDark ? 'rgba(15, 25, 44, 0.88)' : 'rgba(255, 255, 255, 0.92)';
    ctx.strokeStyle = colorHex;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.roundRect(6, 6, 638, 76, 24);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = colorHex;
    ctx.beginPath();
    ctx.arc(36, 44, 11, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
    ctx.font = '600 26px "PingFang SC", "Hiragino Sans GB", -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const clipped = label.length > 36 ? `${label.slice(0, 35)}…` : label;
    ctx.fillText(clipped, 60, 45, 566);
  }
  return setupTex(canvas);
}
