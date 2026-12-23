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

/**
 * Architectural terrazzo / micro-mineral stone surface maps for the reflective courtyard floor.
 * Polished mineral flecks create subtle broken reflections without noisy visual clutter.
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
        Math.sin((x / size) * Math.PI * 6) * Math.cos((y / size) * Math.PI * 6) * 0.04 +
        Math.sin(((x + y) / size) * Math.PI * 12) * 0.02;
      const grain = (rand() - 0.5) * 0.07;
      height[i] = 0.5 + wave + grain;
      rough[i] = Math.min(0.94, Math.max(0.46, 0.72 + wave * 0.5 + grain * 0.65));
    }
  }

  // Scatter subtle honed mineral aggregate flecks (toroidally wrapped for seamless tiling)
  for (let k = 0; k < 180; k += 1) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rx = 1.2 + rand() * 3.0;
    const ry = 1.0 + rand() * 2.4;
    const ang = rand() * Math.PI;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const polished = rand() > 0.36;
    const chipRough = polished ? 0.56 + rand() * 0.14 : 0.78 + rand() * 0.10;
    const chipHeight = polished ? 0.54 + rand() * 0.05 : 0.46 - rand() * 0.04;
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
          rough[idx] = THREE.MathUtils.lerp(rough[idx]!, chipRough, blend * 0.65);
          height[idx] = THREE.MathUtils.lerp(height[idx]!, chipHeight, blend * 0.55);
        }
      }
    }
  }

  cachedTerrazzo = {
    roughnessMap: buildRoughnessTex(rough, size, 14, 9),
    normalMap: buildNormalFromHeight(height, size, 0.52, 14, 9),
  };
  return cachedTerrazzo;
}

/**
 * Fine anisotropic brushed anodized-aluminum grain for the floating chassis, mullions, and trim.
 */
export function getBrushedMetalMicroMaps(): ProceduralMicroMapSet {
  if (cachedBrushedMetal) return cachedBrushedMetal;
  const size = 256;
  const rand = mulberry32(0x91827364);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const rowBias = new Float32Array(size);
  for (let y = 0; y < size; y += 1) {
    rowBias[y] = (rand() - 0.5) * 0.22;
  }

  for (let y = 0; y < size; y += 1) {
    const rb = rowBias[y]!;
    const rbPrev = rowBias[(y - 1 + size) % size]!;
    const streak = rb * 0.72 + rbPrev * 0.28;
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const micro = Math.sin((x / size) * Math.PI * 4 + y * 0.37) * 0.03 + (rand() - 0.5) * 0.04;
      height[i] = 0.5 + streak * 0.65 + micro;
      rough[i] = Math.min(0.92, Math.max(0.24, 0.54 + streak * 0.55 + micro * 0.4));
    }
  }

  cachedBrushedMetal = {
    roughnessMap: buildRoughnessTex(rough, size, 4, 4),
    normalMap: buildNormalFromHeight(height, size, 0.75, 4, 4),
  };
  return cachedBrushedMetal;
}

/**
 * Subtle matte architectural ceramic / satin vinyl micro-stipple eliminating flat untextured housings.
 */
export function getCeramicMicroMaps(): ProceduralMicroMapSet {
  if (cachedCeramic) return cachedCeramic;
  const size = 128;
  const rand = mulberry32(0x55aa33cc);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const n = (rand() - 0.5) * 0.14;
      const soft = Math.sin((x / size) * Math.PI * 8) * Math.cos((y / size) * Math.PI * 8) * 0.03;
      height[i] = 0.5 + n * 0.5 + soft;
      rough[i] = Math.min(0.96, Math.max(0.55, 0.78 + n * 0.55 + soft));
    }
  }

  cachedCeramic = {
    roughnessMap: buildRoughnessTex(rough, size, 3, 3),
    normalMap: buildNormalFromHeight(height, size, 0.42, 3, 3),
  };
  return cachedCeramic;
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

  ctx.fillStyle = isDark ? '#0b1526' : '#102033';
  ctx.fillRect(0, 0, 128, 64);

  // Subtle instrument bezel grid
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

  // Top status indicator pill
  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.arc(14, 13, 3.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(226, 232, 240, 0.75)';
  ctx.fillRect(23, 11, state === 'free' ? 26 : 42, 4);

  // Live telemetry bar spectrum / waveform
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

  // Crisp glowing top border hairline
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
