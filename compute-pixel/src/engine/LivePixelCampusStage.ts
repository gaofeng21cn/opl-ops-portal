import { Application, Container, Graphics, Sprite, Texture, TextureStyle } from 'pixi.js';
import type {
  CanonicalAccelNode,
  CanonicalComputeModel,
  CanonicalCpuNode,
  CanonicalSlot,
  CanonicalStorageUnit,
  FilterMode,
  QuickLaunchResolvedLink,
  ThemeMode,
} from '@sdk/types';
import { getPalette, type Palette, type PixelTheme } from '../pixel/palette';
import { HALF_H, HALF_W, isoToScreen } from '../pixel/pixelCanvas';
import {
  bakeCharacterFrame,
  bakeEmoteIcon,
  bakeOwlFrame,
  bakeRabbitFrame,
  type CharAction,
  type CharacterLook,
  type HairStyle,
} from '../pixel/sprites/characters';
import {
  bakeAgvCart,
  bakeBigMemTower,
  bakeCampusTree,
  bakeCoffeeCorner,
  bakeColdVault,
  bakeCpuRack,
  bakeGpuPod,
  bakeLlmDome,
  bakePixelPlaque,
  bakeStorageSilo,
} from '../pixel/sprites/hpcAssets';

export interface PixelEntityInfo {
  id: string;
  kind: 'pod' | 'node' | 'llm' | 'cpu' | 'storage' | 'user' | 'mascot';
  title: string;
  subtitle: string;
  status: string;
  accent: string;
  detail: string;
  nodeId?: string;
  canLocateInfra?: boolean;
  quickLaunches?: QuickLaunchResolvedLink[];
  userKey?: string;
}

interface Actor {
  id: string;
  userKey: string;
  sprite: Sprite;
  emote?: Sprite;
  frames: Texture[];
  flippedFrames: Texture[];
  gx: number;
  gy: number;
  path?: Array<[number, number]>;
  pathIdx: number;
  speed: number;
  action: CharAction;
  flip: boolean;
  baseDepthBias: number;
  info: PixelEntityInfo;
}

interface AnimatedProp {
  id: string;
  userKey?: string;
  slotState?: string;
  sprite: Sprite;
  frames: Texture[];
  fps: number;
  gx: number;
  gy: number;
  phase: number;
}

interface CartEntity {
  sprite: Sprite;
  route: Array<[number, number]>;
  progress: number;
  speed: number;
  userKey: string;
}

interface Particle {
  g: Graphics;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: number;
  size: number;
}

interface FilterableItem {
  obj: Sprite | Container;
  userKey?: string;
  slotState?: string;
}

const HAIR_STYLES: HairStyle[] = ['beret', 'spiky', 'ponytail', 'bob', 'headphones'];
const HAIR_COLORS = ['#3b2820', '#2c2235', '#4a3222', '#25352e', '#1e1b2e', '#523428'];
const SKIN_TONES = ['#fce0c8', '#fde6d2', '#fae0c8', '#fce2cd', '#f9ddc4'];

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function lookForUser(userKey: string, shirtHex: string): CharacterLook {
  const h = hashStr(userKey || 'anon');
  return {
    shirt: shirtHex,
    hair: HAIR_COLORS[h % HAIR_COLORS.length]!,
    skin: SKIN_TONES[(h >> 3) % SKIN_TONES.length]!,
    coat: (h & 7) !== 0,
    style: HAIR_STYLES[(h >> 5) % HAIR_STYLES.length]!,
    glasses: Boolean((h >> 9) & 1),
  };
}

function createTileTexture(color: string, seam: string, speck?: string, seed = 0): Texture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.beginPath();
  ctx.moveTo(32, 0);
  ctx.lineTo(64, 16);
  ctx.lineTo(32, 32);
  ctx.lineTo(0, 16);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = seam;
  ctx.lineWidth = 1;
  ctx.stroke();
  if (speck) {
    ctx.fillStyle = speck;
    for (let i = 0; i < 6; i += 1) {
      const h1 = ((i * 19 + seed * 7) % 19) - 9;
      const h2 = ((i * 11 + seed * 13) % 11) - 5;
      ctx.fillRect(Math.round(32 + h1 * 2), Math.round(16 + h2), 2, 1);
    }
  }
  const tex = Texture.from(c);
  tex.source.scaleMode = 'nearest';
  return tex;
}

function clampLabel(raw: string, maxLen = 10): string {
  const s = String(raw || '').trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

export class LivePixelCampusStage {
  private app: Application;
  private world = new Container();
  private floorLayer = new Container();
  private carpetLayer = new Container();
  private entityLayer = new Container();
  private fxLayer = new Container();
  private plaqueLayer = new Container();

  private model: CanonicalComputeModel | null = null;
  private theme: PixelTheme = 'day';
  private filterMode: FilterMode = 'all';
  private focusedUserKey: string | null = null;
  private paused = false;
  private visible = true;
  private speedMul = 1;

  private actors: Actor[] = [];
  private props: AnimatedProp[] = [];
  private carts: CartEntity[] = [];
  private particles: Particle[] = [];
  private filterables: FilterableItem[] = [];
  private texturesToDispose: Texture[] = [];
  private simTime = 0;
  private drag = { active: false, x: 0, y: 0, wx: 0, wy: 0 };
  private boundsW = 860;
  private boundsH = 540;
  private centerOffsetX = 0;
  private centerOffsetY = 0;
  private onSelectEntity?: (info: PixelEntityInfo | null) => void;
  private modelSig = '';
  private destroyed = false;
  private resizeObserver: ResizeObserver | null = null;

  private constructor(app: Application, onSelectEntity?: (info: PixelEntityInfo | null) => void) {
    this.app = app;
    this.onSelectEntity = onSelectEntity;
    this.entityLayer.sortableChildren = true;
    this.plaqueLayer.sortableChildren = true;
    this.world.addChild(this.floorLayer, this.carpetLayer, this.entityLayer, this.fxLayer, this.plaqueLayer);
    this.app.stage.addChild(this.world);
    this.bindInteraction();
  }

  static async create(
    container: HTMLElement,
    initialModel: CanonicalComputeModel,
    initialTheme: ThemeMode,
    onSelectEntity?: (info: PixelEntityInfo | null) => void,
  ): Promise<LivePixelCampusStage> {
    TextureStyle.defaultOptions.scaleMode = 'nearest';
    const app = new Application();
    const w = Math.max(container.clientWidth, 960);
    const h = Math.max(container.clientHeight, 560);
    await app.init({
      width: w,
      height: h,
      resizeTo: container,
      backgroundColor: initialTheme === 'dark' ? '#10182a' : '#dce9f2',
      antialias: false,
      roundPixels: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
    });
    // Ensure Retina DPR=2 canvas never overflows host CSS container
    app.canvas.style.display = 'block';
    app.canvas.style.width = '100%';
    app.canvas.style.height = '100%';
    app.canvas.style.imageRendering = 'pixelated';
    container.replaceChildren(app.canvas);

    const stage = new LivePixelCampusStage(app, onSelectEntity);
    stage.theme = initialTheme === 'dark' ? 'night' : 'day';
    stage.model = initialModel;
    stage.modelSig = stage.computeModelSig(initialModel);
    stage.rebuild();
    stage.resetView();

    if (typeof ResizeObserver === 'function') {
      stage.resizeObserver = new ResizeObserver(() => {
        if (!stage.destroyed) stage.resetView();
      });
      stage.resizeObserver.observe(container);
    }

    app.ticker.add((ticker) => {
      if (stage.destroyed || stage.paused || !stage.visible || document.hidden) return;
      const dt = Math.min(ticker.deltaMS / 1000, 0.05) * stage.speedMul;
      stage.tick(dt);
    });

    return stage;
  }

  private computeModelSig(m: CanonicalComputeModel): string {
    const accelSig = m.accelNodes
      .map((n) => `${n.nodeId}:${n.slots.map((s) => `${s.state[0]}${s.ownerKey}${Math.round(s.utilPct / 10)}`).join(',')}`)
      .join('|');
    const llmSig = m.llmNodes.map((n) => `${n.nodeId}:${n.servingSummary}:${n.maintenanceSummary}`).join('|');
    const storSig = m.storageUnits.map((s) => `${s.id}:${s.usedPct}`).join('|');
    const cpuSig = m.cpuNodes.map((c) => `${c.nodeId}:${Math.round(c.coreRatio * 20)}:${c.topUsers.length}`).join('|');
    return `${m.collectedAt}#${accelSig}#${llmSig}#${storSig}#${cpuSig}`;
  }

  private trackTex(tex: Texture): Texture {
    this.texturesToDispose.push(tex);
    return tex;
  }

  private bindInteraction(): void {
    const canvas = this.app.canvas;
    canvas.addEventListener('pointerdown', (e) => {
      this.drag.active = true;
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      this.drag.wx = this.world.x;
      this.drag.wy = this.world.y;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.drag.active || this.destroyed) return;
      this.world.x = this.drag.wx + (e.clientX - this.drag.x);
      this.world.y = this.drag.wy + (e.clientY - this.drag.y);
    });
    window.addEventListener('pointerup', () => {
      this.drag.active = false;
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        const nextScale = Math.max(0.65, Math.min(2.6, this.world.scale.x * factor));
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const wx = (mx - this.world.x) / this.world.scale.x;
        const wy = (my - this.world.y) / this.world.scale.y;
        this.world.scale.set(nextScale);
        this.world.x = mx - wx * nextScale;
        this.world.y = my - wy * nextScale;
      },
      { passive: false },
    );
  }

  public setModel(next: CanonicalComputeModel): void {
    const sig = this.computeModelSig(next);
    this.model = next;
    if (sig === this.modelSig) return;
    this.modelSig = sig;
    this.rebuild();
  }

  public setTheme(nextTheme: ThemeMode): void {
    const mapped: PixelTheme = nextTheme === 'dark' ? 'night' : 'day';
    if (this.theme === mapped) return;
    this.theme = mapped;
    this.app.renderer.background.color = mapped === 'night' ? '#10182a' : '#dce9f2';
    this.rebuild();
  }

  public setFilterMode(mode: FilterMode): void {
    this.filterMode = mode;
    this.applySpotlight();
  }

  public setFocusKey(key: string | null): void {
    this.focusedUserKey = key;
    this.applySpotlight();
  }

  public setPaused(p: boolean): void {
    this.paused = p;
  }

  public setVisible(v: boolean): void {
    this.visible = v;
  }

  public setSpeed(mul: number): void {
    this.speedMul = mul;
  }

  public resetView(): void {
    const sw = Math.max(this.app.screen.width, 320);
    const sh = Math.max(this.app.screen.height, 260);
    const padX = 0.94;
    const padY = 0.84;
    const fit = Math.min((sw * padX) / this.boundsW, (sh * padY) / this.boundsH);
    const scale = Math.max(0.7, Math.min(1.55, fit));
    this.world.scale.set(scale);
    this.world.x = Math.round(sw / 2 - this.centerOffsetX * scale);
    this.world.y = Math.round(sh / 2 - this.centerOffsetY * scale + 6);
  }

  private applySpotlight(): void {
    const fk = this.focusedUserKey;
    const fm = this.filterMode;
    for (const item of this.filterables) {
      let alpha = 1;
      if (fk) {
        if (item.userKey === fk) alpha = 1;
        else if (item.userKey === 'mascot') alpha = 0.65;
        else alpha = 0.2;
      } else if (fm === 'free') {
        if (item.slotState === 'free') alpha = 1;
        else if (item.slotState) alpha = 0.24;
        else alpha = 0.62;
      } else if (fm === 'hold') {
        if (item.slotState === 'hold') alpha = 1;
        else if (item.slotState) alpha = 0.22;
        else alpha = 0.62;
      }
      item.obj.alpha = alpha;
    }
  }

  private clearWorld(): void {
    this.floorLayer.removeChildren().forEach((c) => c.destroy());
    this.carpetLayer.removeChildren().forEach((c) => c.destroy());
    this.entityLayer.removeChildren().forEach((c) => c.destroy());
    this.fxLayer.removeChildren().forEach((c) => c.destroy());
    this.plaqueLayer.removeChildren().forEach((c) => c.destroy());
    this.texturesToDispose.forEach((t) => t.destroy(true));
    this.texturesToDispose = [];
    this.actors = [];
    this.props = [];
    this.carts = [];
    this.particles = [];
    this.filterables = [];
  }

  private makeInteractive(obj: Sprite, info?: PixelEntityInfo): void {
    if (!info) return;
    obj.eventMode = 'static';
    obj.cursor = 'pointer';
    obj.on('pointertap', (e) => {
      e.stopPropagation();
      this.onSelectEntity?.(info);
    });
  }

  private buildRoomBase(pal: Palette, cols: number, rows: number, tileFn: (gx: number, gy: number) => Texture): void {
    const skirt = new Graphics();
    const leftBot = isoToScreen(0, rows);
    const frontCorner = isoToScreen(cols, rows);
    const rightBot = isoToScreen(cols, 0);
    const h = 22;
    skirt.poly([
      leftBot.x - HALF_W, leftBot.y,
      frontCorner.x, frontCorner.y + HALF_H,
      frontCorner.x, frontCorner.y + HALF_H + h,
      leftBot.x - HALF_W, leftBot.y + h,
    ]);
    skirt.fill(pal.plinthSideA);
    skirt.stroke({ color: pal.outlineWarm, width: 1.5 });
    skirt.poly([
      frontCorner.x, frontCorner.y + HALF_H,
      rightBot.x + HALF_W, rightBot.y,
      rightBot.x + HALF_W, rightBot.y + h,
      frontCorner.x, frontCorner.y + HALF_H + h,
    ]);
    skirt.fill(pal.plinthSideB);
    skirt.stroke({ color: pal.outlineWarm, width: 1.5 });
    this.floorLayer.addChild(skirt);

    for (let gy = 0; gy < rows; gy += 1) {
      for (let gx = 0; gx < cols; gx += 1) {
        const sp = new Sprite(tileFn(gx, gy));
        sp.anchor.set(0.5, 0.5);
        const pos = isoToScreen(gx, gy);
        sp.x = pos.x;
        sp.y = pos.y;
        this.floorLayer.addChild(sp);
      }
    }

    const wallG = new Graphics();
    const wallH = 66;
    const pTop = isoToScreen(0, 0);
    const pRight = isoToScreen(cols - 1, 0);
    const pLeft = isoToScreen(0, rows - 1);

    wallG.poly([
      pTop.x, pTop.y - HALF_H,
      pRight.x + HALF_W, pRight.y,
      pRight.x + HALF_W, pRight.y - wallH,
      pTop.x, pTop.y - HALF_H - wallH,
    ]);
    wallG.fill(pal.wallRight);
    wallG.stroke({ color: pal.outline, width: 1.5 });

    wallG.poly([
      pTop.x, pTop.y - HALF_H,
      pLeft.x - HALF_W, pLeft.y,
      pLeft.x - HALF_W, pLeft.y - wallH,
      pTop.x, pTop.y - HALF_H - wallH,
    ]);
    wallG.fill(pal.wallLeft);
    wallG.stroke({ color: pal.outline, width: 1.5 });

    wallG.poly([
      pTop.x, pTop.y - HALF_H - wallH,
      pRight.x + HALF_W, pRight.y - wallH,
      pRight.x + HALF_W - 6, pRight.y - wallH - 3,
      pTop.x, pTop.y - HALF_H - wallH - 6,
      pLeft.x - HALF_W + 6, pLeft.y - wallH - 3,
      pLeft.x - HALF_W, pLeft.y - wallH,
    ]);
    wallG.fill(pal.wallTrim);
    wallG.stroke({ color: pal.outline, width: 1 });

    for (let i = 1; i < cols - 2; i += 3) {
      const a = isoToScreen(i, 0);
      const b = isoToScreen(i + 1.6, 0);
      wallG.poly([a.x, a.y - 24, b.x, b.y - 24, b.x, b.y - 54, a.x, a.y - 54]);
      wallG.fill(this.theme === 'night' ? '#244675' : pal.windowSkyTop);
      wallG.stroke({ color: pal.windowFrame, width: 3 });
      if (this.theme === 'night') {
        wallG.circle((a.x + b.x) / 2 - 4, (a.y + b.y) / 2 - 42, 1.5).fill('#fef08a');
        wallG.circle((a.x + b.x) / 2 + 8, (a.y + b.y) / 2 - 36, 1).fill('#ffffff');
      }
    }
    for (let j = 2; j < rows - 2; j += 3) {
      const a = isoToScreen(0, j);
      const b = isoToScreen(0, j + 1.5);
      wallG.poly([a.x - HALF_W + 10, a.y - 20, b.x - HALF_W + 10, b.y - 20, b.x - HALF_W + 10, b.y - 50, a.x - HALF_W + 10, a.y - 50]);
      wallG.fill(this.theme === 'night' ? '#203d69' : pal.windowSkyBot);
      wallG.stroke({ color: pal.windowFrame, width: 3 });
    }
    this.floorLayer.addChild(wallG);

    const minX = leftBot.x - HALF_W;
    const maxX = rightBot.x + HALF_W;
    const minY = pTop.y - HALF_H - wallH - 10;
    const maxY = frontCorner.y + HALF_H + h + 8;
    this.boundsW = maxX - minX;
    this.boundsH = maxY - minY;
    this.centerOffsetX = (minX + maxX) / 2;
    this.centerOffsetY = (minY + maxY) / 2;
  }

  private addCarpet(gx0: number, gy0: number, gx1: number, gy1: number, colorHex: string, userKey: string): void {
    const g = new Graphics();
    const pTop = isoToScreen(gx0 - 0.36, gy0 - 0.36);
    const pRight = isoToScreen(gx1 + 0.36, gy0 - 0.36);
    const pBot = isoToScreen(gx1 + 0.36, gy1 + 0.36);
    const pLeft = isoToScreen(gx0 - 0.36, gy1 + 0.36);
    g.poly([pTop.x, pTop.y, pRight.x, pRight.y, pBot.x, pBot.y, pLeft.x, pLeft.y]);
    g.fill({ color: colorHex, alpha: this.theme === 'night' ? 0.25 : 0.2 });
    g.stroke({ color: colorHex, width: 1.5, alpha: 0.7 });
    this.carpetLayer.addChild(g);
    this.filterables.push({ obj: g, userKey });
  }

  private addPlaque(text: string, accent: string, gx: number, gy: number, pal: Palette, w = 74): void {
    const sp = new Sprite(this.trackTex(bakePixelPlaque(text, accent, pal, w)));
    sp.anchor.set(0.5, 0.5);
    const pos = isoToScreen(gx, gy);
    sp.x = pos.x;
    sp.y = pos.y;
    sp.zIndex = Math.round((gx + gy) * 10);
    this.plaqueLayer.addChild(sp);
  }

  private addProp(
    id: string,
    frames: Texture[],
    gx: number,
    gy: number,
    fps: number,
    info?: PixelEntityInfo,
    opts?: { userKey?: string; slotState?: string; zBias?: number },
  ): void {
    const sp = new Sprite(frames[0]);
    sp.anchor.set(0.5, 0.9);
    const pos = isoToScreen(gx, gy);
    sp.x = pos.x;
    sp.y = pos.y;
    sp.zIndex = Math.round((gx + gy + (opts?.zBias ?? 0)) * 10);
    this.makeInteractive(sp, info);
    this.entityLayer.addChild(sp);
    this.props.push({ id, userKey: opts?.userKey, slotState: opts?.slotState, sprite: sp, frames, fps, gx, gy, phase: Math.random() * 6 });
    if (opts?.userKey || opts?.slotState) {
      this.filterables.push({ obj: sp, userKey: opts?.userKey, slotState: opts?.slotState });
    }
  }

  private addActor(
    id: string,
    userKey: string,
    look: CharacterLook,
    action: CharAction,
    gx: number,
    gy: number,
    info: PixelEntityInfo,
    opts?: { emote?: 'zzz' | 'bolt' | 'coffee' | 'fire' | 'star' | 'check'; path?: Array<[number, number]>; speed?: number; slotState?: string },
  ): void {
    const fCount = action === 'idle' || action === 'sleep' || action === 'coffee' ? 2 : 4;
    const frames = Array.from({ length: fCount }, (_, i) => this.trackTex(bakeCharacterFrame(look, action, i, false)));
    const flippedFrames = Array.from({ length: fCount }, (_, i) => this.trackTex(bakeCharacterFrame(look, action, i, true)));
    const sp = new Sprite(frames[0]);
    sp.anchor.set(0.5, 0.95);
    const pos = isoToScreen(gx, gy);
    sp.x = pos.x;
    sp.y = pos.y;
    sp.zIndex = Math.round((gx + gy + 0.55) * 10);
    this.makeInteractive(sp, info);
    this.entityLayer.addChild(sp);
    this.filterables.push({ obj: sp, userKey, slotState: opts?.slotState });

    let emoteSp: Sprite | undefined;
    if (opts?.emote) {
      emoteSp = new Sprite(this.trackTex(bakeEmoteIcon(opts.emote)));
      emoteSp.anchor.set(0.5, 1);
      emoteSp.x = sp.x;
      emoteSp.y = sp.y - 52;
      emoteSp.zIndex = sp.zIndex + 22;
      this.entityLayer.addChild(emoteSp);
      this.filterables.push({ obj: emoteSp, userKey, slotState: opts?.slotState });
    }

    this.actors.push({
      id,
      userKey,
      sprite: sp,
      emote: emoteSp,
      frames,
      flippedFrames,
      gx,
      gy,
      path: opts?.path,
      pathIdx: 0,
      speed: opts?.speed ?? 0.9,
      action,
      flip: false,
      baseDepthBias: 0.55,
      info,
    });
  }

  private rebuild(): void {
    this.clearWorld();
    if (!this.model) return;
    const m = this.model;
    const pal = getPalette(this.theme);

    const cols = 13;
    const rows = 11;
    const tTileA = this.trackTex(createTileTexture(pal.floorTileA, pal.floorTileSeam));
    const tTileB = this.trackTex(createTileTexture(pal.floorTileB, pal.floorTileSeam));
    const tWoodA = this.trackTex(createTileTexture(pal.floorWoodA, pal.floorWoodSeam));
    const tWoodB = this.trackTex(createTileTexture(pal.floorWoodB, pal.floorWoodSeam));
    const tLawnA = this.trackTex(createTileTexture(pal.lawnA, pal.lawnB, pal.lawnDot, 3));
    const tCorr = this.trackTex(createTileTexture(pal.corridorA, pal.corridorB));

    this.buildRoomBase(pal, cols, rows, (gx, gy) => {
      if (gy === 2 && gx >= 1 && gx <= cols - 2) return tCorr;
      if (gy >= 7 && gx <= 3) return (gx + gy) % 2 === 0 ? tWoodA : tWoodB;
      if ((gx === 0 && gy >= 7) || (gx >= cols - 2 && gy >= 7)) return tLawnA;
      return (gx + gy) % 2 === 0 ? tTileA : tTileB;
    });

    // 1. Rear Data Harbor: Dynamic storage water-towers & cold archive vaults
    this.buildStorageHarbor(m.storageUnits, pal);

    // 2. Left Wing: Dynamic BigMem tower + CPU blade racks
    this.buildCpuWing(m.cpuNodes, pal);

    // 3. Center Courtyard: Dynamic GPU / PPU accelerator pods with owner faction carpets & live avatars
    const activeCartRoutes = this.buildAcceleratorBay(m.accelNodes, pal);

    // 4. Right Wing: Dynamic public LLM observatory domes
    this.buildLlmWing(m.llmNodes, pal);

    // 5. Slurm Queue Coffee Lounge (scales queued avatars from real pendingJobs / queued users)
    this.buildLounge(m, pal);

    // 6. Corner campus trees framing the diorama
    const treeTex = [this.trackTex(bakeCampusTree(pal))];
    this.addProp('tree-fl', treeTex, 0.25, 9.6, 1);
    this.addProp('tree-fr', treeTex, 11.4, 9.1, 1);
    this.addProp('tree-br', treeTex, 11.4, 1.15, 1);

    // 7. Patrol Rabbit Mascot along central data corridor
    const rabR = [0, 1].map((f) => this.trackTex(bakeRabbitFrame(f, false)));
    const rabL = [0, 1].map((f) => this.trackTex(bakeRabbitFrame(f, true)));
    const rabSp = new Sprite(rabR[0]);
    rabSp.anchor.set(0.5, 0.9);
    this.entityLayer.addChild(rabSp);
    this.actors.push({
      id: 'courier-rabbit',
      userKey: 'mascot',
      sprite: rabSp,
      frames: rabR,
      flippedFrames: rabL,
      gx: 4,
      gy: 2.52,
      path: [
        [1.6, 2.52],
        [10.2, 2.52],
      ],
      pathIdx: 0,
      speed: 1.2 + Math.min(0.8, m.summary.avgClusterUtilPct / 120),
      action: 'walk',
      flip: false,
      baseDepthBias: 0.4,
      info: {
        id: 'courier-rabbit',
        kind: 'mascot',
        title: '巡检信使',
        subtitle: '园区实时吞吐指示',
        status: `全集群平均负载 ${m.summary.avgClusterUtilPct}%`,
        accent: pal.mint,
        detail: `当前运行 ${m.summary.runningJobs} 个作业 · 排队 ${m.summary.pendingJobs} 个；奔跑速度随实时负载动态变化。`,
      },
    });

    // 8. Faction-colored AGV data delivery carts rolling between Storage Harbor & Compute Bays
    const primarySiloGx = m.storageUnits.find((s) => !s.readOnly) ? 2.5 : 4.5;
    activeCartRoutes.slice(0, 6).forEach((cs, idx) => {
      const sp = new Sprite(this.trackTex(bakeAgvCart(pal, cs.color)));
      sp.anchor.set(0.5, 0.85);
      this.entityLayer.addChild(sp);
      this.carts.push({
        sprite: sp,
        route: [
          [primarySiloGx, 2.02],
          [cs.targetGx, 2.02],
          [cs.targetGx, cs.targetGy],
        ],
        progress: (idx * 0.19) % 1,
        speed: cs.speed,
        userKey: cs.userKey,
      });
      this.filterables.push({ obj: sp, userKey: cs.userKey });
    });

    this.applySpotlight();
  }

  private buildStorageHarbor(units: CanonicalStorageUnit[], pal: Palette): void {
    const slots = [2.4, 5.1, 7.8, 10.2];
    const shown = units.slice(0, 4);
    shown.forEach((u, idx) => {
      const gx = slots[idx] ?? 2.4 + idx * 2.6;
      const isAlert =
        !u.readOnly &&
        (u.capacityState === 'critical' || u.capacityState === 'high_watermark' || Boolean(u.healthTag));
      if (u.archetype === 'cold_vault') {
        const vaultTex = [this.trackTex(bakeColdVault(pal))];
        this.addProp(u.id, vaultTex, gx, 1.0, 1, {
          id: u.id,
          kind: 'storage',
          title: u.shortTitle,
          subtitle: u.mountPath || '只读冷归档仓',
          status: `已用 ${u.usedPct}% · ${u.healthTag || '正常'}`,
          accent: pal.sky,
          detail: `总容量 ${u.capacityText}，剩余 ${u.freeText}。账本猫头鹰全天守卫历史封存数据。`,
        });
        const owlFrames = [0, 1, 2, 3].map((f) => this.trackTex(bakeOwlFrame(f)));
        const owlSp = new Sprite(owlFrames[0]);
        owlSp.anchor.set(0.5, 1);
        const ovPos = isoToScreen(gx, 1.0);
        owlSp.x = ovPos.x;
        owlSp.y = ovPos.y - 44;
        owlSp.zIndex = 24;
        this.entityLayer.addChild(owlSp);
        this.props.push({ id: `${u.id}-owl`, sprite: owlSp, frames: owlFrames, fps: 3, gx, gy: 1.0, phase: idx });
        this.addPlaque(clampLabel(u.shortTitle, 8), pal.sky, gx, 1.38, pal, 68);
      } else {
        const siloFrames = [0, 1, 2, 3].map((f) => this.trackTex(bakeStorageSilo(pal, u.usedPct, isAlert, f)));
        const accent = isAlert ? pal.amber : u.capacityState === 'elevated' ? pal.amber : pal.mint;
        const statusTxt =
          u.capacityState === 'critical'
            ? `临界禁写 ${u.usedPct}%`
            : u.capacityState === 'high_watermark'
              ? `高水位限写 ${u.usedPct}%`
              : u.capacityState === 'elevated'
                ? `容量偏高 ${u.usedPct}%`
                : `正常可写 · ${u.usedPct}%`;
        this.addProp(u.id, siloFrames, gx, 1.0, 3, {
          id: u.id,
          kind: 'storage',
          title: u.shortTitle,
          subtitle: u.missionTag || u.mountPath || '共享工作存储池',
          status: statusTxt,
          accent,
          detail: `可用 ${u.freeText} / ${u.capacityText}${u.healthTag ? ` · ${u.healthTag}` : ''}${u.guidance ? `。${u.guidance}` : '。'}`,
        });
        this.addPlaque(clampLabel(u.shortTitle, 8), accent, gx, 1.38, pal, 68);
      }
    });
  }

  private buildCpuWing(cpuNodes: CanonicalCpuNode[], pal: Palette): void {
    const bigMem = cpuNodes.find((n) => n.archetype === 'bigmem');
    const blades = cpuNodes.filter((n) => n.archetype !== 'bigmem').slice(0, 2);

    if (bigMem) {
      const slices = bigMem.topUsers.slice(0, 3).map((u) => ({
        color: u.colorHex,
        ratio: Math.max(0.08, u.memGib / Math.max(1, bigMem.memTotalGib)),
      }));
      const bmFrames = [0, 1, 2, 3].map((f) => this.trackTex(bakeBigMemTower(pal, slices, f)));
      const topOwner = bigMem.topUsers[0];
      this.addProp(
        bigMem.nodeId,
        bmFrames,
        1.75,
        4.3,
        3,
        {
          id: bigMem.nodeId,
          kind: 'cpu',
          title: bigMem.nodeId,
          subtitle: `大内存科研楼 · ${Math.round(bigMem.memTotalGib)} GiB`,
          status: bigMem.ok ? `已分配 ${bigMem.allocCores}/${bigMem.totalCores} 核` : '离线',
          accent: topOwner?.colorHex || pal.sky,
          detail:
            bigMem.topUsers.length > 0
              ? `占用成员：${bigMem.topUsers.map((u) => `${u.displayName} ${Math.round(u.cpuCores)}核`).join(' / ')}`
              : `当前内存已用 ${Math.round(bigMem.memUsedGib)}/${Math.round(bigMem.memTotalGib)} GiB`,
          nodeId: bigMem.nodeId,
          canLocateInfra: bigMem.canLocateInfra,
          quickLaunches: bigMem.quickLaunches,
          userKey: topOwner?.userKey,
        },
        { userKey: topOwner?.userKey },
      );
      this.addPlaque(clampLabel(bigMem.nodeId, 10), topOwner?.colorHex || pal.sky, 1.75, 5.15, pal, 72);
    }

    blades.forEach((b, idx) => {
      const colors: string[] = [];
      b.topUsers.slice(0, 4).forEach((u) => colors.push(u.colorHex));
      while (colors.length < 6) {
        colors.push(colors.length < Math.round(b.coreRatio * 6) ? pal.sky : pal.mint);
      }
      const rackFrames = [0, 1].map((f) => this.trackTex(bakeCpuRack(pal, colors, f)));
      const topOwner = b.topUsers[0];
      const gy = 5.65 + idx * 1.15;
      this.addProp(
        b.nodeId,
        rackFrames,
        2.35,
        gy,
        2,
        {
          id: b.nodeId,
          kind: 'cpu',
          title: b.nodeId,
          subtitle: `Slurm CPU 分区 · ${b.partitionId || 'cpu'}`,
          status: b.isDrained ? '维护排水' : `空闲 ${b.freeCores}/${b.totalCores} 核`,
          accent: topOwner?.colorHex || pal.mint,
          detail:
            b.topUsers.length > 0
              ? `活跃用户：${b.topUsers.map((u) => `${u.displayName} (${Math.round(u.cpuCores)}核)`).join('、')}`
              : `物理 CPU 利用率 ${Math.round(b.cpuUtilPct)}%`,
          nodeId: b.nodeId,
          canLocateInfra: b.canLocateInfra,
          quickLaunches: b.quickLaunches,
          userKey: topOwner?.userKey,
        },
        { userKey: topOwner?.userKey },
      );
      if (idx === blades.length - 1) {
        this.addPlaque(blades.length > 1 ? `CPU ×${blades.length}` : clampLabel(b.nodeId, 10), pal.mint, 2.35, gy + 0.85, pal, 68);
      }
    });
  }

  private buildAcceleratorBay(
    accelNodes: CanonicalAccelNode[],
    pal: Palette,
  ): Array<{ userKey: string; color: string; targetGx: number; targetGy: number; speed: number }> {
    const cartRoutes: Array<{ userKey: string; color: string; targetGx: number; targetGy: number; speed: number }> = [];
    const seenRouteUsers = new Set<string>();
    const placedActors = new Set<string>();

    const podTexCache = new Map<string, Texture[]>();
    const getPodFrames = (colorHex: string, vramBucket: number, state: 'free' | 'active' | 'hold'): Texture[] => {
      const k = `${colorHex}|${vramBucket}|${state}`;
      const hit = podTexCache.get(k);
      if (hit) return hit;
      const fCnt = state === 'active' ? 4 : 2;
      const arr = Array.from({ length: fCnt }, (_, f) =>
        this.trackTex(bakeGpuPod(pal, colorHex, vramBucket / 10, state, f)),
      );
      podTexCache.set(k, arr);
      return arr;
    };

    // Place up to 1 wide node (2 rows) across top courtyard, and remaining std nodes in front courtyard row
    const wide = accelNodes.filter((n) => n.isWideHost);
    const std = accelNodes.filter((n) => !n.isWideHost);

    const placeNodeBlock = (node: CanonicalAccelNode, startGx: number, startGy: number, maxCols: number) => {
      const visibleSlots = node.slots.slice(0, 16);
      const cols = Math.min(maxCols, Math.max(1, visibleSlots.length));
      const stepX = cols >= 6 ? 0.78 : 0.92;
      const stepY = 0.98;
      const ownerGroups = new Map<string, { name: string; color: string; count: number; holdCount: number; gxSum: number; gySum: number; minGx: number; maxGx: number; maxGy: number; slots: CanonicalSlot[] }>();

      visibleSlots.forEach((slot, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const gx = startGx + col * stepX;
        const gy = startGy + row * stepY;

        const podState: 'free' | 'active' | 'hold' =
          slot.state === 'hold' ? 'hold' : slot.state === 'free' ? 'free' : 'active';
        const colorHex =
          podState === 'free' ? pal.mint : podState === 'hold' ? pal.amber : slot.ownerColor || pal.sky;
        const vramBucket = Math.max(1, Math.min(10, Math.round(slot.vramRatio * 10)));
        const frames = getPodFrames(colorHex, vramBucket, podState);

        this.addProp(
          slot.id,
          frames,
          gx,
          gy,
          podState === 'active' ? 4 + (slot.utilPct > 80 ? 2 : 0) : 1.5,
          {
            id: slot.id,
            kind: 'pod',
            title: `${node.nodeId} · ${slot.prefixLabel}`,
            subtitle: slot.modelShort,
            status:
              podState === 'free'
                ? '空闲可领'
                : podState === 'hold'
                  ? `低负载占显存 (${Math.round(slot.utilPct)}%)`
                  : `运行中 · ${Math.round(slot.utilPct)}%`,
            accent: colorHex,
            detail: `显存 ${slot.vramUsedGib.toFixed(1)}/${slot.vramTotalGib.toFixed(1)} GiB${slot.tempC != null ? ` · ${Math.round(slot.tempC)}°C` : ''}${slot.ownerName ? ` · 占用者: ${slot.ownerName}` : ''}`,
            nodeId: node.nodeId,
            canLocateInfra: node.canLocateInfra,
            quickLaunches: node.quickLaunches,
            userKey: slot.ownerKey || undefined,
          },
          { userKey: slot.ownerKey || undefined, slotState: slot.state },
        );

        if (slot.ownerKey && (podState === 'active' || podState === 'hold')) {
          const g = ownerGroups.get(slot.ownerKey) || {
            name: slot.ownerName || slot.ownerKey,
            color: slot.ownerColor || pal.sky,
            count: 0,
            holdCount: 0,
            gxSum: 0,
            gySum: 0,
            minGx: gx,
            maxGx: gx,
            maxGy: gy,
            slots: [],
          };
          g.count += 1;
          if (podState === 'hold') g.holdCount += 1;
          g.gxSum += gx;
          g.gySum += gy;
          g.minGx = Math.min(g.minGx, gx);
          g.maxGx = Math.max(g.maxGx, gx);
          g.maxGy = Math.max(g.maxGy, gy);
          g.slots.push(slot);
          ownerGroups.set(slot.ownerKey, g);
        }
      });

      // Draw faction territory carpets, ground plaques below shoes & live animated researcher avatars
      for (const [uKey, g] of ownerGroups.entries()) {
        const minRowGy = Math.min(...g.slots.map((_, i) => startGy + Math.floor(i / cols) * stepY));
        this.addCarpet(g.minGx - 0.1, minRowGy - 0.08, g.maxGx + 0.1, g.maxGy + 0.08, g.color, uKey);

        const avgGx = g.gxSum / g.count;
        const avgUtil = Math.round(g.slots.reduce((a, b) => a + b.utilPct, 0) / g.count);
        const isHoldOnly = g.holdCount === g.count;
        const actKey = `${node.nodeId}:${uKey}`;
        if (!placedActors.has(actKey)) {
          placedActors.add(actKey);
          const action: CharAction = isHoldOnly ? 'sleep' : avgUtil >= 80 ? 'fan' : avgUtil >= 55 ? 'type' : 'cheer';
          const emote = isHoldOnly ? 'zzz' : avgUtil >= 80 ? 'fire' : avgUtil >= 55 ? 'bolt' : 'star';
          this.addActor(
            `act-${actKey}`,
            uKey,
            lookForUser(uKey, g.color),
            action,
            avgGx,
            g.maxGy + 0.56,
            {
              id: `user-${uKey}`,
              kind: 'user',
              title: g.name,
              subtitle: `${node.nodeId} · ${g.count} 卡`,
              status: isHoldOnly ? '低负载占卡 zZ' : `平均算力 ${avgUtil}%`,
              accent: g.color,
              detail: isHoldOnly
                ? `占住 ${g.count} 张加速卡显存但算力极低，建议释放给排队任务。`
                : `当前持有 ${g.count} 张加速卡正在高效执行训练/推理任务。`,
              nodeId: node.nodeId,
              canLocateInfra: node.canLocateInfra,
              quickLaunches: node.quickLaunches,
              userKey: uKey,
            },
            { emote, slotState: isHoldOnly ? 'hold' : 'active' },
          );
          // Place crisp plaque cleanly BELOW the avatar's shoes (+0.62 tiles below avatar!) so bubbles never touch upper plaques
          this.addPlaque(
            `${clampLabel(g.name, 4)} ×${g.count}`,
            isHoldOnly ? pal.amber : g.color,
            avgGx,
            g.maxGy + 1.18,
            pal,
            68,
          );
        }

        if (!seenRouteUsers.has(uKey)) {
          seenRouteUsers.add(uKey);
          cartRoutes.push({
            userKey: uKey,
            color: g.color,
            targetGx: avgGx,
            targetGy: Math.max(2.6, startGy - 0.35),
            speed: isHoldOnly ? 0.14 : 0.28 + Math.min(0.24, avgUtil / 400),
          });
        }
      }
    };

    if (wide[0]) {
      placeNodeBlock(wide[0], 3.85, 3.85, 6);
    }
    if (std.length === 1) {
      placeNodeBlock(std[0]!, 4.2, wide[0] ? 7.35 : 4.6, 4);
    } else if (std.length >= 2) {
      placeNodeBlock(std[0]!, 3.85, wide[0] ? 7.35 : 4.5, 4);
      placeNodeBlock(std[1]!, 7.15, wide[0] ? 7.35 : 6.1, 4);
    }
    return cartRoutes;
  }

  private buildLlmWing(llmNodes: CanonicalAccelNode[], pal: Palette): void {
    llmNodes.slice(0, 2).forEach((node, idx) => {
      const gx = 10.6;
      const gy = 4.35 + idx * 2.25;
      const llmFrames = [0, 1, 2, 3].map((f) => this.trackTex(bakeLlmDome(pal, f)));
      const subBits = [node.servingSummary || node.serviceSummary];
      if (node.maintenanceSummary) subBits.push(`离线维护: ${node.maintenanceSummary}`);
      this.addProp(node.nodeId, llmFrames, gx, gy, 4, {
        id: node.nodeId,
        kind: 'llm',
        title: `${node.nodeId} · 大模型穹顶`,
        subtitle: node.specSummary || '公共推理网关',
        status: node.ok ? `${node.serviceCards} 卡在线 · ${node.avgUtilPct}%` : '异常',
        accent: pal.sky,
        detail: subBits.filter(Boolean).join(' | '),
        nodeId: node.nodeId,
        canLocateInfra: node.canLocateInfra,
        quickLaunches: node.quickLaunches,
      });
      this.addPlaque(clampLabel(node.title.includes('推理') ? 'LLM 穹顶' : node.nodeId, 9), pal.sky, gx, gy + 0.92, pal, 72);
    });
  }

  private buildLounge(m: CanonicalComputeModel, pal: Palette): void {
    const cafeFrames = [0, 1, 2, 3].map((f) => this.trackTex(bakeCoffeeCorner(pal, f)));
    this.addProp('slurm-cafe', cafeFrames, 1.4, 8.2, 3, {
      id: 'slurm-cafe',
      kind: 'node',
      title: 'Slurm 咖啡候车角',
      subtitle: '作业排队休息区',
      status: `${m.summary.pendingJobs} 个任务排队 · ${m.summary.runningJobs} 运行中`,
      accent: pal.amber,
      detail: `CPU 队列空闲 ${m.summary.slurmFreeCores}/${m.summary.slurmTotalCores} 核。`,
    });
    this.addPlaque('咖啡候车角', pal.amber, 1.4, 9.18, pal, 76);

    const queuedUsers = m.users.filter((u) => u.stance === 'queued').slice(0, 2);
    queuedUsers.forEach((u, idx) => {
      this.addActor(
        `queued-${u.userKey}`,
        u.userKey,
        lookForUser(u.userKey, u.colorHex),
        'coffee',
        2.35 + idx * 0.72,
        8.45,
        {
          id: `user-${u.userKey}`,
          kind: 'user',
          title: u.displayName,
          subtitle: 'CPU / 排队作业中',
          status: `${Math.round(u.cpuCores)} 核`,
          accent: u.colorHex,
          detail: `当前跨节点使用 CPU ${Math.round(u.cpuCores)} 核 · 内存 ${Math.round(u.memGib)} GiB。`,
          userKey: u.userKey,
        },
        { emote: 'coffee' },
      );
    });
  }

  private spawnParticle(x: number, y: number, color: number): void {
    if (this.particles.length > 48) return;
    const g = new Graphics();
    g.rect(0, 0, 3, 3).fill(color);
    g.x = x;
    g.y = y;
    this.fxLayer.addChild(g);
    this.particles.push({
      g,
      x,
      y,
      vx: (Math.random() - 0.5) * 10,
      vy: -14 - Math.random() * 14,
      life: 0,
      maxLife: 1.1 + Math.random() * 0.6,
      color,
      size: 3,
    });
  }

  private tick(dt: number): void {
    this.simTime += dt;

    for (const p of this.props) {
      if (p.frames.length > 1) {
        const idx = Math.floor((this.simTime + p.phase) * p.fps) % p.frames.length;
        if (p.sprite.texture !== p.frames[idx]) p.sprite.texture = p.frames[idx]!;
      }
      if (p.id.includes('llm') || (p.slotState === 'active' && Math.random() < dt * 0.35)) {
        if (Math.random() < dt * 0.9) {
          const pos = isoToScreen(p.gx, p.gy);
          this.spawnParticle(pos.x + (Math.random() - 0.5) * 18, pos.y - 34, this.theme === 'night' ? 0x7dd3fc : 0xfbbf24);
        }
      }
    }

    for (const a of this.actors) {
      if (a.path && a.path.length >= 2) {
        const target = a.path[a.pathIdx]!;
        const dx = target[0] - a.gx;
        const dy = target[1] - a.gy;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.06) {
          a.pathIdx = (a.pathIdx + 1) % a.path.length;
        } else {
          const step = Math.min(dist, a.speed * dt);
          a.gx += (dx / dist) * step;
          a.gy += (dy / dist) * step;
          a.flip = dx - dy < 0;
        }
      }
      const pos = isoToScreen(a.gx, a.gy);
      a.sprite.x = pos.x;
      a.sprite.y = pos.y;
      a.sprite.zIndex = Math.round((a.gx + a.gy + a.baseDepthBias) * 10);
      const bank = a.flip ? a.flippedFrames : a.frames;
      const fIdx = Math.floor(this.simTime * (a.action === 'sleep' ? 1.8 : 5.5)) % bank.length;
      if (a.sprite.texture !== bank[fIdx]) a.sprite.texture = bank[fIdx]!;
      if (a.emote) {
        a.emote.x = a.sprite.x;
        a.emote.y = a.sprite.y - 52 - Math.sin(this.simTime * 3.4) * 3;
        a.emote.zIndex = a.sprite.zIndex + 22;
      }
    }

    for (const c of this.carts) {
      c.progress = (c.progress + c.speed * dt) % 1;
      const totalSegs = Math.max(1, c.route.length - 1);
      const scaled = c.progress * totalSegs;
      const si = Math.min(totalSegs - 1, Math.floor(scaled));
      const t = scaled - si;
      const a = c.route[si]!;
      const b = c.route[si + 1]!;
      const gx = a[0] + (b[0] - a[0]) * t;
      const gy = a[1] + (b[1] - a[1]) * t;
      const pos = isoToScreen(gx, gy);
      c.sprite.x = pos.x;
      c.sprite.y = pos.y;
      c.sprite.zIndex = Math.round((gx + gy + 0.25) * 10);
    }

    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const pt = this.particles[i]!;
      pt.life += dt;
      if (pt.life >= pt.maxLife) {
        pt.g.destroy();
        this.particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.g.x = pt.x;
      pt.g.y = pt.y;
      pt.g.alpha = 1 - pt.life / pt.maxLife;
    }
  }

  public destroy(): void {
    this.destroyed = true;
    this.resizeObserver?.disconnect();
    this.clearWorld();
    this.app.destroy(true, { children: true });
  }
}
