import { useEffect, useMemo } from 'react';
import { MeshReflectorMaterial, RoundedBox, useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { GLB_PATHS, cloneSceneWithShadows } from '../components/glbRegistry';
import { QuartzGlassPane } from './OpticalMaterials';
import {
  createCleanroomTileTexture,
  createDioramaNameplateTexture,
  createHerringboneOakTexture,
  createMuseumRotundaMedallionTexture,
  getBrushedMetalMicroMaps,
  getPlasterMicroMaps,
  getTerrazzoMicroMaps,
  getWoodGrainMicroMaps,
} from './ProceduralMicroMaps';
import { createZoneFloorTexture } from './signage';
import type { CampusThemePalette } from './themePalette';

const SHAFT_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SHAFT_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float sideFade = smoothstep(0.0, 0.24, vUv.x) * (1.0 - smoothstep(0.76, 1.0, vUv.x));
    float lenFade = pow(max(1.0 - vUv.y, 1e-4), 1.45) * smoothstep(0.0, 0.12, vUv.y);
    gl_FragColor = vec4(clamp(uColor, 0.0, 2.0), clamp(sideFade * lenFade * uOpacity, 0.0, 1.0));
  }
`;

export const CAMPUS_WIDTH = 20.4;
export const CAMPUS_DEPTH = 12.8;

function CampusTreeProp({ position, scale = 1 }: { position: [number, number, number]; scale?: number }) {
  const gltf = useGLTF(GLB_PATHS.campusTree);
  const obj = useMemo(() => cloneSceneWithShadows(gltf.scene), [gltf.scene]);
  return <primitive object={obj} position={position} scale={scale} />;
}

function CampusLoungePropsSet({
  position,
  rotation = [0, 0, 0],
}: {
  position: [number, number, number];
  rotation?: [number, number, number];
}) {
  const gltf = useGLTF(GLB_PATHS.campusLoungeProps);
  const obj = useMemo(() => cloneSceneWithShadows(gltf.scene), [gltf.scene]);
  return <primitive object={obj} position={position} rotation={rotation} scale={0.96} />;
}

function WallLabConsoleProp({
  position,
  rotation = [0, 0, 0],
}: {
  position: [number, number, number];
  rotation?: [number, number, number];
}) {
  const gltf = useGLTF(GLB_PATHS.wallLabConsole);
  const obj = useMemo(() => cloneSceneWithShadows(gltf.scene), [gltf.scene]);
  return <primitive object={obj} position={position} rotation={rotation} scale={0.96} />;
}

function MuseumWallSconce({
  position,
  rotation = [0, 0, 0],
  theme,
}: {
  position: [number, number, number];
  rotation?: [number, number, number];
  theme: CampusThemePalette;
}) {
  const isDark = theme.mode === 'dark';
  const bulbGlow = useMemo(
    () => new THREE.Color(theme.lampEmissive).multiplyScalar(isDark ? 1.9 : 1.25),
    [theme.lampEmissive, isDark],
  );
  return (
    <group position={position} rotation={rotation}>
      <mesh position={[0, 0, 0.03]}>
        <boxGeometry args={[0.24, 0.06, 0.06]} />
        <meshStandardMaterial color={theme.brassAccent} roughness={0.22} metalness={0.86} />
      </mesh>
      <mesh position={[0, -0.025, 0.045]}>
        <boxGeometry args={[0.20, 0.022, 0.04]} />
        <meshBasicMaterial color={bulbGlow} toneMapped={false} />
      </mesh>
      {isDark && (
        <pointLight
          position={[0, -0.08, 0.22]}
          color={theme.lampEmissive}
          intensity={theme.lampPointIntensity * 0.52}
          distance={4.4}
          decay={1.9}
        />
      )}
    </group>
  );
}

function CampusStreetLamp({
  position,
  theme,
}: {
  position: [number, number, number];
  theme: CampusThemePalette;
}) {
  const isDark = theme.mode === 'dark';
  const bulbGlow = useMemo(
    () => new THREE.Color(theme.lampEmissive).multiplyScalar(isDark ? 1.85 : 1.18),
    [theme.lampEmissive, isDark],
  );
  return (
    <group position={position}>
      <mesh position={[0, 0.03, 0]}>
        <cylinderGeometry args={[0.065, 0.075, 0.06, 14]} />
        <meshStandardMaterial color={theme.brassAccent} roughness={0.24} metalness={0.84} />
      </mesh>
      <mesh position={[0, 0.46, 0]} castShadow>
        <cylinderGeometry args={[0.022, 0.032, 0.84, 12]} />
        <meshStandardMaterial color={theme.windowFrame} roughness={0.32} metalness={0.62} />
      </mesh>
      <mesh position={[0, 0.90, 0]}>
        <sphereGeometry args={[0.056, 14, 12]} />
        <meshBasicMaterial color={bulbGlow} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.90, 0]} renderOrder={3}>
        <sphereGeometry args={[0.098, 16, 14]} />
        <meshPhysicalMaterial
          color="#fffaf0"
          transparent
          opacity={0.30}
          roughness={0.08}
          clearcoat={1}
          envMapIntensity={2.0}
          depthWrite={false}
        />
      </mesh>
      {isDark && (
        <pointLight
          position={[0, 0.86, 0]}
          color={theme.lampEmissive}
          intensity={theme.lampPointIntensity * 0.62}
          distance={5.2}
          decay={1.8}
        />
      )}
    </group>
  );
}

function WindowLightShafts({ theme }: { theme: CampusThemePalette }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(theme.shaftColor) },
          uOpacity: { value: theme.shaftOpacity },
        },
        vertexShader: SHAFT_VERT,
        fragmentShader: SHAFT_FRAG,
        transparent: true,
        depthWrite: false,
        blending: theme.mode === 'dark' ? THREE.AdditiveBlending : THREE.NormalBlending,
        side: THREE.DoubleSide,
      }),
    [theme.mode],
  );

  useEffect(() => {
    mat.uniforms.uColor!.value.set(theme.shaftColor);
    mat.uniforms.uOpacity!.value = theme.shaftOpacity;
  }, [mat, theme.shaftColor, theme.shaftOpacity]);

  useEffect(() => {
    return () => {
      mat.dispose();
    };
  }, [mat]);

  return (
    <group name="campus-sunbeams">
      {[-7.4, -3.55].map((wx) => (
        <mesh
          key={wx}
          position={[wx, 1.05, -CAMPUS_DEPTH / 2 + 1.95]}
          rotation={[-1.02, 0, 0]}
          material={mat}
          renderOrder={5}
        >
          <planeGeometry args={[2.55, 3.6]} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Sculpted Two Point Museum Boxwood Parterre Planter Bed (terracotta & honey-oak curb + soft topiary turf).
 */
function BoxwoodParterreBed({
  size,
  position,
  theme,
}: {
  size: [number, number];
  position: [number, number, number];
  theme: CampusThemePalette;
}) {
  const [w, d] = size;
  return (
    <group position={position}>
      <RoundedBox args={[w, 0.085, d]} radius={0.032} smoothness={3} position={[0, 0.042, 0]} receiveShadow castShadow>
        <meshStandardMaterial color={theme.ceramicTrim} roughness={0.62} />
      </RoundedBox>
      <RoundedBox args={[w + 0.04, 0.024, d + 0.04]} radius={0.012} smoothness={2} position={[0, 0.084, 0]}>
        <meshStandardMaterial color={theme.wallCap} roughness={0.54} />
      </RoundedBox>
      <RoundedBox args={[w - 0.16, 0.045, d - 0.16]} radius={0.02} smoothness={2} position={[0, 0.088, 0]} receiveShadow>
        <meshStandardMaterial color={theme.lawnTint} roughness={0.78} />
      </RoundedBox>
    </group>
  );
}

export function CampusBase({
  theme,
  onClearSelection,
}: {
  theme: CampusThemePalette;
  onClearSelection: () => void;
}) {
  const isDark = theme.mode === 'dark';

  const aiZoneTex = useMemo(() => createZoneFloorTexture('AI 加速工坊', '晶柱液位 = 显存 · 颜色 = 占用者', theme), [theme]);
  const cpuZoneTex = useMemo(() => createZoneFloorTexture('CPU 与大内存', '透光棱镜层 = 分人占比', theme), [theme]);
  const llmZoneTex = useMemo(() => createZoneFloorTexture('大模型推理穹顶', '权重常驻显存 · 内网 API 直连', theme), [theme]);

  const terrazzoMaps = useMemo(() => getTerrazzoMicroMaps(), []);
  const brushedMaps = useMemo(() => getBrushedMetalMicroMaps(), []);
  const woodMaps = useMemo(() => getWoodGrainMicroMaps(), []);
  const plasterMaps = useMemo(() => getPlasterMicroMaps(), []);

  const oakParquetTex = useMemo(() => createHerringboneOakTexture(isDark), [isDark]);
  const cleanroomTileTex = useMemo(() => createCleanroomTileTexture(isDark), [isDark]);
  const rotundaMedallionTex = useMemo(() => createMuseumRotundaMedallionTexture(isDark), [isDark]);
  const nameplateTex = useMemo(() => createDioramaNameplateTexture(isDark), [isDark]);

  const woodNormalScale = useMemo(() => new THREE.Vector2(0.18, 0.18), []);
  const plasterNormalScale = useMemo(() => new THREE.Vector2(0.14, 0.14), []);

  useEffect(() => {
    return () => {
      aiZoneTex.dispose();
      cpuZoneTex.dispose();
      llmZoneTex.dispose();
    };
  }, [aiZoneTex, cpuZoneTex, llmZoneTex]);

  useEffect(() => {
    return () => {
      oakParquetTex.dispose();
      cleanroomTileTex.dispose();
      rotundaMedallionTex.dispose();
      nameplateTex.dispose();
    };
  }, [oakParquetTex, cleanroomTileTex, rotundaMedallionTex, nameplateTex]);

  const hw = CAMPUS_WIDTH / 2;
  const hd = CAMPUS_DEPTH / 2;

  return (
    <group
      name="campus-diorama-base"
      onClick={(e) => {
        e.stopPropagation();
        onClearSelection();
      }}
    >
      {/* ===================================================================== */}
      {/* 1. HANDCRAFTED AMERICAN WALNUT & HONEY-OAK DISPLAY TABLE BASE         */}
      {/* ===================================================================== */}
      <RoundedBox
        args={[CAMPUS_WIDTH + 1.04, 0.30, CAMPUS_DEPTH + 1.04]}
        radius={0.08}
        smoothness={4}
        position={[0, -0.22, 0]}
        receiveShadow
        castShadow
      >
        <meshStandardMaterial
          color={theme.plinthChassis}
          roughness={0.48}
          metalness={0.06}
          roughnessMap={woodMaps.roughnessMap}
          normalMap={woodMaps.normalMap}
          normalScale={woodNormalScale}
        />
      </RoundedBox>

      {/* Recessed Satin-Brass Inlay Reveal Seam */}
      <mesh position={[0, -0.068, 0]}>
        <boxGeometry args={[CAMPUS_WIDTH + 0.80, 0.024, CAMPUS_DEPTH + 0.80]} />
        <meshStandardMaterial
          color={theme.brassAccent}
          roughness={0.22}
          metalness={0.88}
          roughnessMap={brushedMaps.roughnessMap}
        />
      </mesh>

      {/* Chamfered Natural Honey-Oak Upper Diorama Tray Frame */}
      <RoundedBox
        args={[CAMPUS_WIDTH + 0.68, 0.115, CAMPUS_DEPTH + 0.68]}
        radius={0.05}
        smoothness={4}
        position={[0, -0.045, 0]}
        receiveShadow
      >
        <meshStandardMaterial
          color={theme.oakRim}
          roughness={0.52}
          metalness={0.04}
          roughnessMap={woodMaps.roughnessMap}
          normalMap={woodMaps.normalMap}
          normalScale={woodNormalScale}
        />
      </RoundedBox>

      {/* Mitered Satin-Brass Museum Corner Caps */}
      {[
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].map(([sx, sz], i) => (
        <mesh key={i} position={[sx! * (hw + 0.22), 0.018, sz! * (hd + 0.22)]}>
          <cylinderGeometry args={[0.085, 0.095, 0.040, 18]} />
          <meshStandardMaterial color={theme.brassAccent} roughness={0.20} metalness={0.88} />
        </mesh>
      ))}

      {/* Engraved Satin-Brass Museum Fascia Nameplate on Front Walnut Skirt */}
      <group position={[0, -0.175, hd + 0.528]} rotation={[-0.14, 0, 0]}>
        <RoundedBox args={[3.56, 0.28, 0.032]} radius={0.012} smoothness={2}>
          <meshStandardMaterial color={theme.brassAccent} roughness={0.24} metalness={0.86} />
        </RoundedBox>
        <mesh position={[0, 0, 0.018]}>
          <planeGeometry args={[3.48, 0.24]} />
          <meshBasicMaterial map={nameplateTex} />
        </mesh>
      </group>

      {/* ===================================================================== */}
      {/* 2. FOUR DISTINCT TWO-POINT MUSEUM & CAMPUS ZONE FLOORS                */}
      {/* ===================================================================== */}
      {/* Base Honed Travertine-Ivory Gallery Courtyard Floor */}
      <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[CAMPUS_WIDTH, CAMPUS_DEPTH]} />
        <MeshReflectorMaterial
          resolution={512}
          blur={[320, 80]}
          mixBlur={1}
          mixStrength={theme.floorReflectStrength}
          mirror={0.18}
          roughness={0.68}
          metalness={0.03}
          roughnessMap={terrazzoMaps.roughnessMap}
          color={theme.terrazzoFloor}
          depthScale={0.2}
          minDepthThreshold={0.82}
          maxDepthThreshold={1.22}
        />
      </mesh>
      <mesh position={[0, -0.008, 0]}>
        <boxGeometry args={[CAMPUS_WIDTH, 0.02, CAMPUS_DEPTH]} />
        <meshStandardMaterial color={theme.terrazzoFloor} roughness={0.58} />
      </mesh>

      {/* Zone Floor B1: Left-Wing BigMem & CPU Lab Precision Anti-Static Raised-Floor Tiles */}
      <group position={[-6.78, 0.016, 0.85]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[5.88, 5.65]} />
          <meshStandardMaterial
            map={cleanroomTileTex}
            roughness={0.64}
            metalness={0.04}
          />
        </mesh>
        {/* Low Two-Point Room Threshold Molding separating CPU Lab from AI Foundry */}
        <mesh position={[2.95, 0.014, 0]}>
          <boxGeometry args={[0.055, 0.028, 5.68]} />
          <meshStandardMaterial color={theme.wallCap} roughness={0.52} />
        </mesh>
      </group>

      {/* Zone Floor B2: Front-Left Slurm Campus Lounge Warm Honey-Oak Herringbone Parquet */}
      <group position={[-6.78, 0.018, 4.92]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[5.88, 2.26]} />
          <meshStandardMaterial
            map={oakParquetTex}
            roughness={0.58}
            metalness={0.03}
            roughnessMap={woodMaps.roughnessMap}
          />
        </mesh>
        {/* Oak Threshold Trim around Campus Lounge */}
        <mesh position={[0, 0.014, -1.13]}>
          <boxGeometry args={[5.90, 0.028, 0.055]} />
          <meshStandardMaterial color={theme.wallCap} roughness={0.52} />
        </mesh>
        <mesh position={[2.95, 0.014, 0]}>
          <boxGeometry args={[0.055, 0.028, 2.28]} />
          <meshStandardMaterial color={theme.wallCap} roughness={0.52} />
        </mesh>
        {/* Cozy Woven Circular Sage-Mint Rug under Xunxun Rabbit */}
        <mesh position={[2.46, 0.005, 0.02]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <circleGeometry args={[0.56, 28]} />
          <meshStandardMaterial color={isDark ? '#27594b' : '#7eb89a'} roughness={0.88} />
        </mesh>
        <mesh position={[2.46, 0.006, 0.02]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.48, 0.54, 28]} />
          <meshStandardMaterial color={isDark ? '#d6c3a3' : '#f4ece0'} roughness={0.86} />
        </mesh>
      </group>

      {/* Zone Floor C: Center Cleanroom AI Foundry Brass Inlay Perimeter Frame */}
      <group position={[1.45, 0.016, 1.85]}>
        {[
          [0, 0, -3.72, 7.2, 0.008, 0.032],
          [0, 0, 4.10, 7.2, 0.008, 0.032],
          [-3.6, 0, 0.19, 0.032, 0.008, 7.85],
          [3.6, 0, 0.19, 0.032, 0.008, 7.85],
        ].map(([px, py, pz, bw, bh, bd], idx) => (
          <mesh key={idx} position={[px!, py!, pz!]}>
            <boxGeometry args={[bw!, bh!, bd!]} />
            <meshStandardMaterial color={theme.brassAccent} roughness={0.28} metalness={0.78} />
          </mesh>
        ))}
      </group>

      {/* Zone Floor D: Right-Wing Two Point Museum Grand Rotunda Inlaid Medallion Pedestal */}
      <group position={[7.25, 0.018, 0.85]}>
        <mesh position={[0, 0.012, 0]} receiveShadow>
          <cylinderGeometry args={[2.24, 2.30, 0.026, 48]} />
          <meshStandardMaterial color={theme.ceramicTrim} roughness={0.52} />
        </mesh>
        <mesh position={[0, 0.026, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <circleGeometry args={[2.20, 48]} />
          <meshStandardMaterial map={rotundaMedallionTex} roughness={0.48} metalness={0.08} transparent />
        </mesh>
      </group>

      {/* Sculpted Two-Point Boxwood Parterre Planter Beds */}
      <BoxwoodParterreBed size={[2.76, 1.24]} position={[7.86, 0.012, 5.26]} theme={theme} />
      <BoxwoodParterreBed size={[1.56, 2.42]} position={[9.12, 0.012, -2.28]} theme={theme} />

      {/* Ground-Silkscreened Zone Titles */}
      <mesh position={[1.65, 0.024, 5.45]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[4.8, 0.87]} />
        <meshBasicMaterial map={aiZoneTex} transparent depthWrite={false} />
      </mesh>
      <mesh position={[-6.45, 0.024, -2.02]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[4.0, 0.73]} />
        <meshBasicMaterial map={cpuZoneTex} transparent depthWrite={false} />
      </mesh>
      <mesh position={[7.25, 0.046, 3.30]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[3.4, 0.62]} />
        <meshBasicMaterial map={llmZoneTex} transparent depthWrite={false} />
      </mesh>

      {/* ===================================================================== */}
      {/* 3. DOLLHOUSE L-SHAPED CUTAWAY HALF-WALLS (NORTH + WEST BACKDROP)      */}
      {/* ===================================================================== */}
      {/* 3A. North-Left Clerestory Skylight Gallery Wall (behind ICFS #1 / #2, x = -10.12 .. -1.10) */}
      <group position={[0, 0, -hd + 0.22]}>
        {/* Lower solid plaster dado wall beneath clerestory windows */}
        <mesh position={[-5.61, 0.36, 0]} castShadow receiveShadow>
          <boxGeometry args={[9.02, 0.72, 0.28]} />
          <meshStandardMaterial
            color={theme.wallColor}
            roughness={0.72}
            roughnessMap={plasterMaps.roughnessMap}
            normalMap={plasterMaps.normalMap}
            normalScale={plasterNormalScale}
          />
        </mesh>
        {/* Solid piers flanking the two sunlit museum clerestory windows */}
        {[
          [-9.52, 1.20],
          [-5.48, 1.35],
          [-1.72, 1.24],
        ].map(([px, pw], idx) => (
          <mesh key={idx} position={[px!, 1.30, 0]} castShadow receiveShadow>
            <boxGeometry args={[pw!, 1.18, 0.28]} />
            <meshStandardMaterial
              color={theme.wallColor}
              roughness={0.72}
              roughnessMap={plasterMaps.roughnessMap}
              normalMap={plasterMaps.normalMap}
              normalScale={plasterNormalScale}
            />
          </mesh>
        ))}
        {/* Upper header lintel + Signature Two-Point Warm Honey-Oak Cutaway Top Cap */}
        <mesh position={[-5.61, 1.98, 0]} castShadow receiveShadow>
          <boxGeometry args={[9.02, 0.22, 0.28]} />
          <meshStandardMaterial
            color={theme.wallColor}
            roughness={0.72}
            roughnessMap={plasterMaps.roughnessMap}
            normalMap={plasterMaps.normalMap}
            normalScale={plasterNormalScale}
          />
        </mesh>
        <RoundedBox args={[9.08, 0.068, 0.35]} radius={0.024} smoothness={3} position={[-5.61, 2.11, 0]} castShadow>
          <meshStandardMaterial
            color={theme.wallCap}
            roughness={0.50}
            roughnessMap={woodMaps.roughnessMap}
            normalMap={woodMaps.normalMap}
            normalScale={woodNormalScale}
          />
        </RoundedBox>
        {/* Two Sunlit Museum Clerestory Windows */}
        {[-7.40, -3.55].map((wx) => (
          <group key={wx} position={[wx, 1.30, 0]}>
            <QuartzGlassPane width={2.56} height={1.12} position={[0, 0, 0]} theme={theme} />
            <mesh position={[0, -0.56, 0.02]}>
              <boxGeometry args={[2.68, 0.045, 0.32]} />
              <meshStandardMaterial color={theme.wallCap} roughness={0.52} />
            </mesh>
            {[-0.85, 0, 0.85].map((mx) => (
              <mesh key={mx} position={[mx, 0, 0]}>
                <boxGeometry args={[0.036, 1.12, 0.08]} />
                <meshStandardMaterial color={theme.windowFrame} roughness={0.34} metalness={0.55} />
              </mesh>
            ))}
          </group>
        ))}

        {/* 3B. North-Center Bank-Vault Recessed Alcove Wall (behind RAID6, ZFS #2, ZFS #1, x = -1.10 .. +7.05) */}
        {/* Deep back masonry wall */}
        <mesh position={[2.975, 1.04, -0.06]} castShadow receiveShadow>
          <boxGeometry args={[8.15, 2.08, 0.16]} />
          <meshStandardMaterial
            color={theme.alcoveBack}
            roughness={0.76}
            roughnessMap={plasterMaps.roughnessMap}
          />
        </mesh>
        {/* 4 Thick Pilaster Piers forming 3 Recessed Vault Alcoves centered at x = 0.80, 3.25, 5.70 */}
        {[
          [-0.64, 0.92],
          [2.025, 0.62],
          [4.475, 0.62],
          [6.74, 0.62],
        ].map(([px, pw], idx) => (
          <mesh key={idx} position={[px!, 1.04, 0.04]} castShadow receiveShadow>
            <boxGeometry args={[pw!, 2.08, 0.24]} />
            <meshStandardMaterial
              color={theme.wallColor}
              roughness={0.72}
              roughnessMap={plasterMaps.roughnessMap}
              normalMap={plasterMaps.normalMap}
              normalScale={plasterNormalScale}
            />
          </mesh>
        ))}
        {/* Upper Alcove Frieze Header + Cutaway Oak Top Cap */}
        <mesh position={[2.975, 1.94, 0.04]} castShadow receiveShadow>
          <boxGeometry args={[8.15, 0.28, 0.24]} />
          <meshStandardMaterial
            color={theme.wallColor}
            roughness={0.72}
            roughnessMap={plasterMaps.roughnessMap}
          />
        </mesh>
        <RoundedBox args={[8.20, 0.068, 0.35]} radius={0.024} smoothness={3} position={[2.975, 2.11, 0]} castShadow>
          <meshStandardMaterial
            color={theme.wallCap}
            roughness={0.50}
            roughnessMap={woodMaps.roughnessMap}
            normalMap={woodMaps.normalMap}
            normalScale={woodNormalScale}
          />
        </RoundedBox>
        {/* Brass Alcove Trim Frames & Museum Wall-Washer Sconces above the 3 Cold Archive Vaults */}
        {[0.80, 3.25, 5.70].map((vx) => (
          <group key={vx} position={[vx, 0, 0.14]}>
            <mesh position={[0, 1.79, 0]}>
              <boxGeometry args={[1.82, 0.036, 0.05]} />
              <meshStandardMaterial color={theme.brassAccent} roughness={0.24} metalness={0.86} />
            </mesh>
            <MuseumWallSconce position={[0, 1.74, 0.01]} theme={theme} />
          </group>
        ))}

        {/* 3C. North-Right Stepped Acoustic Wood-Slat Museum Backdrop (behind DeepSeek Rotunda, x = +7.05 .. +10.06) */}
        <mesh position={[8.55, 0.80, 0]} castShadow receiveShadow>
          <boxGeometry args={[3.02, 1.60, 0.26]} />
          <meshStandardMaterial
            color={theme.wallColor}
            roughness={0.72}
            roughnessMap={plasterMaps.roughnessMap}
          />
        </mesh>
        {/* Vertical Warm Walnut Museum Acoustic Slats */}
        {Array.from({ length: 12 }, (_, si) => {
          const sx = 7.28 + si * 0.22;
          return (
            <mesh key={si} position={[sx, 0.80, 0.138]} castShadow>
              <boxGeometry args={[0.085, 1.42, 0.032]} />
              <meshStandardMaterial
                color={theme.slatWood}
                roughness={0.50}
                roughnessMap={woodMaps.roughnessMap}
              />
            </mesh>
          );
        })}
        <RoundedBox args={[3.08, 0.065, 0.34]} radius={0.024} smoothness={3} position={[8.55, 1.63, 0]} castShadow>
          <meshStandardMaterial
            color={theme.wallCap}
            roughness={0.50}
            roughnessMap={woodMaps.roughnessMap}
          />
        </RoundedBox>
        <MuseumWallSconce position={[8.55, 1.48, 0.14]} theme={theme} />
        {/* Short North-East Corner Return Pilaster wrapping the right end of the cutaway wall */}
        <mesh position={[9.93, 0.80, 0.62]} castShadow receiveShadow>
          <boxGeometry args={[0.26, 1.60, 1.24]} />
          <meshStandardMaterial
            color={theme.wallColor}
            roughness={0.72}
            roughnessMap={plasterMaps.roughnessMap}
          />
        </mesh>
        <RoundedBox args={[0.34, 0.065, 1.30]} radius={0.024} smoothness={3} position={[9.93, 1.63, 0.62]} castShadow>
          <meshStandardMaterial
            color={theme.wallCap}
            roughness={0.50}
            roughnessMap={woodMaps.roughnessMap}
          />
        </RoundedBox>
      </group>

      {/* 3D. West Cutaway Lab & Campus Lounge Wall (x = -hw + 0.20, stepping down smoothly toward front!) */}
      <group position={[-hw + 0.20, 0, 0]}>
        {/* Rear-West Wall behind BigMem & CPU Computing Studio (z = -6.05 .. +3.80, h = 1.68m) */}
        <mesh position={[0, 0.84, -1.12]} castShadow receiveShadow>
          <boxGeometry args={[0.28, 1.68, 9.86]} />
          <meshStandardMaterial
            color={theme.wallColor}
            roughness={0.72}
            roughnessMap={plasterMaps.roughnessMap}
            normalMap={plasterMaps.normalMap}
            normalScale={plasterNormalScale}
          />
        </mesh>
        <RoundedBox args={[0.35, 0.065, 9.92]} radius={0.024} smoothness={3} position={[0, 1.71, -1.12]} castShadow>
          <meshStandardMaterial
            color={theme.wallCap}
            roughness={0.50}
            roughnessMap={woodMaps.roughnessMap}
            normalMap={woodMaps.normalMap}
            normalScale={woodNormalScale}
          />
        </RoundedBox>

        {/* Front-West Cutaway Wall beside Slurm Campus Lounge (z = +3.80 .. +6.02, h = 1.42m) */}
        <mesh position={[0, 0.71, 4.91]} castShadow receiveShadow>
          <boxGeometry args={[0.28, 1.42, 2.24]} />
          <meshStandardMaterial
            color={theme.wallColor}
            roughness={0.72}
            roughnessMap={plasterMaps.roughnessMap}
            normalMap={plasterMaps.normalMap}
            normalScale={plasterNormalScale}
          />
        </mesh>
        <RoundedBox args={[0.35, 0.065, 2.30]} radius={0.024} smoothness={3} position={[0, 1.45, 4.91]} castShadow>
          <meshStandardMaterial
            color={theme.wallCap}
            roughness={0.50}
            roughnessMap={woodMaps.roughnessMap}
            normalMap={woodMaps.normalMap}
            normalScale={woodNormalScale}
          />
        </RoundedBox>

        {/* Continuous Interior Honey-Oak Baseboard Skirting along West Cutaway Wall */}
        <mesh position={[0.148, 0.065, -0.02]}>
          <boxGeometry args={[0.028, 0.13, 12.06]} />
          <meshStandardMaterial color={theme.wallCap} roughness={0.52} />
        </mesh>

        {/* Warm Brass Sconces along West Lab & Lounge Wall */}
        <MuseumWallSconce position={[0.14, 1.50, -0.78]} rotation={[0, Math.PI / 2, 0]} theme={theme} />
        <MuseumWallSconce position={[0.14, 1.50, 1.85]} rotation={[0, Math.PI / 2, 0]} theme={theme} />
        <MuseumWallSconce position={[0.14, 1.28, 5.15]} rotation={[0, Math.PI / 2, 0]} theme={theme} />
      </group>

      {/* ===================================================================== */}
      {/* 4. TWO-POINT CAMPUS & LAB STORYTELLING WALL PROPS                     */}
      {/* ===================================================================== */}
      {/* West Wall Science Lab Diagnostic Consoles & Fiber Patch Panels */}
      <WallLabConsoleProp position={[-9.58, 0.02, -0.78]} rotation={[0, Math.PI / 2, 0]} />
      <WallLabConsoleProp position={[-9.58, 0.02, 1.85]} rotation={[0, Math.PI / 2, 0]} />

      {/* West Wall Slurm Lounge Espresso Vending Kiosk, Sticky-Note Kanban Whiteboard & Monstera */}
      <CampusLoungePropsSet position={[-9.62, 0.024, 4.92]} rotation={[0, Math.PI / 2, 0]} />

      {/* Diagonal Sunlit / Warm Evening Clerestory Beams */}
      {theme.shaftOpacity > 0.01 && <WindowLightShafts theme={theme} />}

      {/* Sculpted Terracotta-Planter Campus Trees centered cleanly inside Boxwood Parterre Beds */}
      <CampusTreeProp position={[8.62, 0.085, 5.26]} scale={1.06} />
      <CampusTreeProp position={[7.10, 0.085, 5.26]} scale={0.84} />
      <CampusTreeProp position={[9.12, 0.085, -2.28]} scale={0.94} />
      <CampusTreeProp position={[-9.15, 0.02, -2.95]} scale={0.86} />

      {/* Warm Brass & Frosted-Globe Courtyard Lamps */}
      <CampusStreetLamp position={[-3.45, 0.02, 5.25]} theme={theme} />
      <CampusStreetLamp position={[5.15, 0.02, 5.05]} theme={theme} />
      <CampusStreetLamp position={[-3.15, 0.02, -2.95]} theme={theme} />
      <CampusStreetLamp position={[5.25, 0.02, -2.95]} theme={theme} />
    </group>
  );
}
