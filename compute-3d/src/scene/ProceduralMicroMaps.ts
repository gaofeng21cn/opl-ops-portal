import * as THREE from 'three';

export interface ProceduralMicroMapSet {
  roughnessMap: THREE.DataTexture;
  normalMap: THREE.DataTexture;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function configureDataMap(
  tex: THREE.DataTexture,
  repeatX: number,
  repeatY: number,
  anisotropy = 8,
): THREE.DataTexture {
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function buildNormalFromHeight(
  height: Float32Array,
  size: number,
  strength: number,
  repeatX: number,
  repeatY: number,
): THREE.DataTexture {
  const rgba = new Uint8Array(size * size * 4);
  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx]!;
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
      const invLen = 1 / Math.hypot(dx, dy, 1);
      const nx = -dx * invLen;
      const ny = -dy * invLen;
      const nz = invLen;
      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      rgba[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      rgba[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      rgba[idx + 3] = 255;
    }
  }

  return configureDataMap(
    new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat, THREE.UnsignedByteType),
    repeatX,
    repeatY,
  );
}

function buildRoughnessTex(
  rough: Float32Array,
  size: number,
  repeatX: number,
  repeatY: number,
): THREE.DataTexture {
  const rgba = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i += 1) {
    const v = Math.max(0, Math.min(255, Math.round(rough[i]! * 255)));
    const idx = i * 4;
    rgba[idx] = v;
    rgba[idx + 1] = v;
    rgba[idx + 2] = v;
    rgba[idx + 3] = 255;
  }
  return configureDataMap(
    new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat, THREE.UnsignedByteType),
    repeatX,
    repeatY,
  );
}

let cachedTerrazzo: ProceduralMicroMapSet | null = null;
let cachedBrushedMetal: ProceduralMicroMapSet | null = null;
let cachedCeramic: ProceduralMicroMapSet | null = null;
let cachedWoodGrain: ProceduralMicroMapSet | null = null;
let cachedPlaster: ProceduralMicroMapSet | null = null;

/**
 * Architectural terrazzo / travertine stone surface maps for the museum courtyard floor.
 * Normalized near `0.90..1.00` so dark-mode floor reflections never scatter into gray haze.
 */
export function getTerrazzoMicroMaps(): ProceduralMicroMapSet {
  if (cachedTerrazzo) return cachedTerrazzo;
  const size = 256;
  const rand = mulberry32(0x20261223);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const wave =
        Math.sin((x / size) * Math.PI * 6) * Math.cos((y / size) * Math.PI * 6) * 0.014 +
        Math.sin(((x + y) / size) * Math.PI * 12) * 0.008;
      const grain = (rand() - 0.5) * 0.022;
      height[i] = 0.5 + wave + grain;
      rough[i] = Math.min(1.0, Math.max(0.93, 0.975 + wave + grain));
    }
  }

  for (let k = 0; k < 150; k += 1) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rx = 1.2 + rand() * 2.6;
    const ry = 1.0 + rand() * 2.1;
    const ang = rand() * Math.PI;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const polished = rand() > 0.36;
    const chipRough = polished ? 0.89 + rand() * 0.05 : 0.99 + rand() * 0.01;
    const chipHeight = polished ? 0.52 + rand() * 0.025 : 0.48 - rand() * 0.02;
    const pad = Math.ceil(Math.max(rx, ry)) + 1;

    for (let dy = -pad; dy <= pad; dy += 1) {
      for (let dx = -pad; dx <= pad; dx += 1) {
        const lx = dx * ca + dy * sa;
        const ly = -dx * sa + dy * ca;
        const d2 = (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry);
        if (d2 <= 1.0) {
          const blend = Math.max(0, 1 - d2 * d2);
          const wx = (((Math.floor(cx) + dx) % size) + size) % size;
          const wy = (((Math.floor(cy) + dy) % size) + size) % size;
          const idx = wy * size + wx;
          rough[idx] = THREE.MathUtils.lerp(rough[idx]!, chipRough, blend * 0.55);
          height[idx] = THREE.MathUtils.lerp(height[idx]!, chipHeight, blend * 0.45);
        }
      }
    }
  }

  cachedTerrazzo = {
    roughnessMap: buildRoughnessTex(rough, size, 14, 9),
    normalMap: buildNormalFromHeight(height, size, 0.30, 14, 9),
  };
  return cachedTerrazzo;
}

export function getBrushedMetalMicroMaps(): ProceduralMicroMapSet {
  if (cachedBrushedMetal) return cachedBrushedMetal;
  const size = 256;
  const rand = mulberry32(0x91827364);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const rowBias = new Float32Array(size);
  for (let y = 0; y < size; y += 1) {
    rowBias[y] = (rand() - 0.5) * 0.14;
  }

  for (let y = 0; y < size; y += 1) {
    const rb = rowBias[y]!;
    const rbPrev = rowBias[(y - 1 + size) % size]!;
    const streak = rb * 0.72 + rbPrev * 0.28;
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const micro = Math.sin((x / size) * Math.PI * 4 + y * 0.37) * 0.018 + (rand() - 0.5) * 0.022;
      height[i] = 0.5 + streak * 0.52 + micro;
      rough[i] = Math.min(1.0, Math.max(0.86, 0.945 + streak * 0.42 + micro * 0.25));
    }
  }

  cachedBrushedMetal = {
    roughnessMap: buildRoughnessTex(rough, size, 4, 4),
    normalMap: buildNormalFromHeight(height, size, 0.52, 4, 4),
  };
  return cachedBrushedMetal;
}

export function getCeramicMicroMaps(): ProceduralMicroMapSet {
  if (cachedCeramic) return cachedCeramic;
  const size = 128;
  const rand = mulberry32(0x55aa33cc);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const n = (rand() - 0.5) * 0.07;
      const soft = Math.sin((x / size) * Math.PI * 8) * Math.cos((y / size) * Math.PI * 8) * 0.018;
      height[i] = 0.5 + n * 0.38 + soft;
      rough[i] = Math.min(1.0, Math.max(0.91, 0.965 + n * 0.32 + soft));
    }
  }

  cachedCeramic = {
    roughnessMap: buildRoughnessTex(rough, size, 3, 3),
    normalMap: buildNormalFromHeight(height, size, 0.28, 3, 3),
  };
  return cachedCeramic;
}

/**
 * Natural fine-pored timber grain for Walnut / Honey-Oak display table frames & furniture trims.
 */
export function getWoodGrainMicroMaps(): ProceduralMicroMapSet {
  if (cachedWoodGrain) return cachedWoodGrain;
  const size = 256;
  const rand = mulberry32(0x4488aa22);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const fiberRow = new Float32Array(size);
  for (let y = 0; y < size; y += 1) {
    fiberRow[y] = (rand() - 0.5) * 0.10;
  }

  for (let y = 0; y < size; y += 1) {
    const f0 = fiberRow[y]!;
    const f1 = fiberRow[(y + 1) % size]!;
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const ring =
        Math.sin((y / size) * Math.PI * 14 + Math.sin((x / size) * Math.PI * 4) * 1.4) * 0.032;
      const pore = (f0 * 0.65 + f1 * 0.35) + (rand() - 0.5) * 0.018;
      height[i] = 0.5 + ring + pore * 0.45;
      rough[i] = Math.min(1.0, Math.max(0.89, 0.955 - ring * 0.45 + pore * 0.25));
    }
  }

  cachedWoodGrain = {
    roughnessMap: buildRoughnessTex(rough, size, 6, 3),
    normalMap: buildNormalFromHeight(height, size, 0.48, 6, 3),
  };
  return cachedWoodGrain;
}

/**
 * Soft Venetian clay-plaster micro-relief for Two Point Dollhouse Cutaway Architectural Walls.
 */
export function getPlasterMicroMaps(): ProceduralMicroMapSet {
  if (cachedPlaster) return cachedPlaster;
  const size = 256;
  const rand = mulberry32(0x77cc5511);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const trowel =
        Math.sin((x / size) * Math.PI * 6 + Math.cos((y / size) * Math.PI * 4) * 1.2) * 0.024 +
        Math.cos((y / size) * Math.PI * 10 - (x / size) * Math.PI * 4) * 0.016;
      const sand = (rand() - 0.5) * 0.042;
      height[i] = 0.5 + trowel + sand * 0.5;
      rough[i] = Math.min(1.0, Math.max(0.92, 0.97 + trowel * 0.3 + sand * 0.25));
    }
  }

  cachedPlaster = {
    roughnessMap: buildRoughnessTex(rough, size, 8, 2),
    normalMap: buildNormalFromHeight(height, size, 0.36, 8, 2),
  };
  return cachedPlaster;
}

/**
 * Two Point Campus Warm Honey-Oak Herringbone Parquet Wood Floor texture for the Slurm Lounge zone.
 */
export function createHerringboneOakTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(0x1234abcd);

  ctx.fillStyle = isDark ? '#35261a' : '#d5ad7e';
  ctx.fillRect(0, 0, 512, 512);

  const plankW = 64;
  const plankH = 22;
  const lightTones = ['#dec398', '#d4ab7a', '#cfa26e', '#e2c294', '#c99b68'];
  const darkTones = ['#423021', '#38271a', '#4a3524', '#312217', '#3d2b1d'];
  const palette = isDark ? darkTones : lightTones;

  for (let row = -2; row < 26; row += 1) {
    for (let col = -2; col < 12; col += 1) {
      const tone = palette[Math.floor(rand() * palette.length)]!;
      const x = col * plankW + (row % 2) * (plankW * 0.5);
      const y = row * plankH;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((row + col) % 2 === 0 ? 0.16 : -0.16);
      ctx.fillStyle = tone;
      ctx.fillRect(0, 0, plankW - 2, plankH - 2);

      // Subtle wood grain streak
      ctx.strokeStyle = isDark ? 'rgba(20, 12, 6, 0.30)' : 'rgba(130, 88, 46, 0.16)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(4, plankH * 0.45);
      ctx.lineTo(plankW - 6, plankH * 0.52);
      ctx.stroke();

      ctx.strokeStyle = isDark ? 'rgba(12, 8, 4, 0.55)' : 'rgba(122, 84, 46, 0.28)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(0, 0, plankW - 2, plankH - 2);
      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3.4, 1.4);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Two Point Science Lab Anti-Static Precision Raised-Floor Tiles for the Left-Wing BigMem & CPU Studio.
 */
export function createCleanroomTileTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isDark ? '#1a2232' : '#e7e0d3';
  ctx.fillRect(0, 0, 512, 512);

  const step = 128;
  for (let ty = 0; ty < 4; ty += 1) {
    for (let tx = 0; tx < 4; tx += 1) {
      const x = tx * step;
      const y = ty * step;
      const alt = (tx + ty) % 2 === 0;
      ctx.fillStyle = isDark
        ? alt
          ? '#1c2536'
          : '#182030'
        : alt
          ? '#ebe4d8'
          : '#e4dccd';
      ctx.fillRect(x + 2, y + 2, step - 4, step - 4);

      // Subtle inner cleanroom bevel & micro-perforation dots
      ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(120, 104, 84, 0.18)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 2, y + 2, step - 4, step - 4);

      // Tiny brass corner leveling pins
      ctx.fillStyle = isDark ? 'rgba(223, 180, 98, 0.42)' : 'rgba(180, 136, 62, 0.48)';
      for (const [ox, oy] of [
        [10, 10],
        [step - 10, 10],
        [10, step - 10],
        [step - 10, step - 10],
      ]) {
        ctx.beginPath();
        ctx.arc(x + ox!, y + oy!, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3.8, 3.8);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Two Point Museum Grand Rotunda Inlaid Travertine & Brass Astrolabe Medallion Texture
 * placed beneath the hero `DeepSeek-V4.1-Flash` Crystal Observatory Dome.
 */
export function createMuseumRotundaMedallionTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  const cx = 512;
  const cy = 512;

  ctx.clearRect(0, 0, 1024, 1024);

  // Outer stone disc
  const grad = ctx.createRadialGradient(cx, cy, 40, cx, cy, 500);
  if (isDark) {
    grad.addColorStop(0, '#242f45');
    grad.addColorStop(0.72, '#1b2436');
    grad.addColorStop(1, '#151c2b');
  } else {
    grad.addColorStop(0, '#fcf9f2');
    grad.addColorStop(0.72, '#f2eadc');
    grad.addColorStop(1, '#e4d9c6');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 496, 0, Math.PI * 2);
  ctx.fill();

  // Concentric inlaid satin-brass museum astrolabe rings
  const brassStroke = isDark ? 'rgba(223, 180, 98, 0.62)' : 'rgba(188, 140, 58, 0.68)';
  const softTileStroke = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(138, 118, 92, 0.22)';

  for (const [r, lw, col] of [
    [488, 10, brassStroke],
    [462, 3, softTileStroke],
    [392, 6, brassStroke],
    [310, 4, softTileStroke],
    [228, 5, brassStroke],
  ] as Array<[number, number, string]>) {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 12 radial museum compass rays
  for (let i = 0; i < 12; i += 1) {
    const ang = (i * Math.PI) / 6;
    ctx.strokeStyle = i % 3 === 0 ? brassStroke : softTileStroke;
    ctx.lineWidth = i % 3 === 0 ? 4.5 : 2.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * 228, cy + Math.sin(ang) * 228);
    ctx.lineTo(cx + Math.cos(ang) * 462, cy + Math.sin(ang) * 462);
    ctx.stroke();
  }

  // Subtle degree ticks along outer ring
  ctx.strokeStyle = brassStroke;
  ctx.lineWidth = 2;
  for (let i = 0; i < 72; i += 1) {
    const ang = (i * Math.PI) / 36;
    const r0 = i % 6 === 0 ? 464 : 474;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
    ctx.lineTo(cx + Math.cos(ang) * 484, cy + Math.sin(ang) * 484);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Engraved Satin-Brass Museum Scale-Model Nameplate mounted on the front Walnut Diorama Base.
 */
export function createDioramaNameplateTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 768, 96);
  if (isDark) {
    grad.addColorStop(0, '#a67c37');
    grad.addColorStop(0.5, '#dfb668');
    grad.addColorStop(1, '#9a712f');
  } else {
    grad.addColorStop(0, '#c39546');
    grad.addColorStop(0.5, '#ebd08e');
    grad.addColorStop(1, '#b8893c');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(4, 4, 760, 88, 14);
  ctx.fill();

  ctx.strokeStyle = '#3b2614';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(10, 10, 748, 76, 10);
  ctx.stroke();

  // Brass corner rivets
  ctx.fillStyle = '#4a3018';
  for (const [rx, ry] of [
    [26, 48],
    [742, 48],
  ]) {
    ctx.beginPath();
    ctx.arc(rx!, ry!, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#291a0c';
  ctx.font = '700 30px "PingFang SC", "Hiragino Sans GB", -apple-system, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FENG GAO LAB · 超算与存储微缩博物沙盘', 384, 50);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Crisp procedural miniature telemetry waveform CanvasTexture for GPU console desks & BigMem displays.
 */
export function createMiniTelemetryTexture(
  accentHex: string,
  utilPct: number,
  state: 'free' | 'active' | 'hold' | 'service' | 'offline',
  isDark: boolean,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isDark ? '#0b1526' : '#142232';
  ctx.fillRect(0, 0, 128, 64);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  for (let gx = 16; gx < 128; gx += 24) {
    ctx.beginPath();
    ctx.moveTo(gx, 8);
    ctx.lineTo(gx, 56);
    ctx.stroke();
  }
  for (let gy = 18; gy < 56; gy += 16) {
    ctx.beginPath();
    ctx.moveTo(8, gy);
    ctx.lineTo(120, gy);
    ctx.stroke();
  }

  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.arc(14, 13, 3.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(226, 232, 240, 0.75)';
  ctx.fillRect(23, 11, state === 'free' ? 26 : 42, 4);

  const bars = 12;
  const baseAmp = state === 'free' ? 0.14 : state === 'hold' ? 0.24 : Math.max(0.26, utilPct / 100);
  for (let bi = 0; bi < bars; bi += 1) {
    const wave = 0.55 + 0.45 * Math.sin(bi * 0.92 + utilPct * 0.08);
    const h = Math.max(4, Math.round(baseAmp * wave * 34));
    const bx = 10 + bi * 9.2;
    const by = 56 - h;
    ctx.fillStyle = bi >= bars - 2 && utilPct >= 80 ? '#f97316' : accentHex;
    ctx.globalAlpha = state === 'free' ? 0.45 : 0.88;
    ctx.fillRect(bx, by, 6, h);
  }
  ctx.globalAlpha = 1;

  ctx.strokeStyle = accentHex;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, 124, 60);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
