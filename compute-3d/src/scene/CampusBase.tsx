import { useEffect, useMemo, useRef } from 'react';
import { MeshReflectorMaterial, RoundedBox, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GLB_PATHS, cloneSceneWithShadows } from '../components/glbRegistry';
import { QuartzGlassPane } from './OpticalMaterials';
import { getBrushedMetalMicroMaps, getTerrazzoMicroMaps } from './ProceduralMicroMaps';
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

function CampusTreeProp({
  position,
  scale = 1,
  phase = 0,
  paused = false,
  reducedMotion = false,
}: {
  position: [number, number, number];
  scale?: number;
  phase?: number;
  paused?: boolean;
  reducedMotion?: boolean;
}) {
  const gltf = useGLTF(GLB_PATHS.campusTree);
  const { obj, canopy } = useMemo(() => {
    const cloned = cloneSceneWithShadows(gltf.scene);
    return {
      obj: cloned,
      canopy: cloned.getObjectByName('TreeCanopy') || null,
    };
  }, [gltf.scene]);

  useFrame(({ clock }) => {
    if (!canopy || paused || reducedMotion) return;
    const t = clock.getElapsedTime() + phase;
    canopy.rotation.z = Math.sin(t * 1.15) * 0.028;
    canopy.rotation.x = Math.cos(t * 0.85) * 0.02;
  });

  return <primitive object={obj} position={position} scale={scale} />;
}

/**
 * 36 GPU-instanced ambient drifting light motes in starry night mode, adding depth without label clutter.
 */
function AmbientNightMotes({
  visible,
  paused,
  reducedMotion,
}: {
  visible: boolean;
  paused: boolean;
  reducedMotion: boolean;
}) {
  const count = 36;
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const seeds = useMemo(() => {
    const arr: Array<{ x: number; z: number; baseY: number; speed: number; phase: number; size: number }> = [];
    for (let i = 0; i < count; i += 1) {
      const a = (i * 2.39996) % (Math.PI * 2);
      const r = 1.8 + ((i * 7) % 10) * 0.82;
      arr.push({
        x: Math.cos(a) * r * 1.15,
        z: Math.sin(a) * r * 0.64,
        baseY: 0.9 + (i % 6) * 0.36,
        speed: 0.16 + (i % 5) * 0.045,
        phase: i * 1.37,
        size: 0.022 + (i % 3) * 0.009,
      });
    }
    return arr;
  }, []);

  useFrame(({ clock }) => {
    const inst = meshRef.current;
    if (!inst || !visible) return;
    const t = paused || reducedMotion ? 0 : clock.getElapsedTime();
    for (let i = 0; i < count; i += 1) {
      const s = seeds[i]!;
      const cycle = (t * s.speed + s.phase) % 1;
      const y = s.baseY + cycle * 1.85;
      const fade = Math.sin(cycle * Math.PI);
      dummy.position.set(
        s.x + Math.sin(t * 0.55 + s.phase) * 0.24,
        y,
        s.z + Math.cos(t * 0.48 + s.phase) * 0.22,
      );
      dummy.scale.setScalar(s.size * (0.45 + fade * 0.75));
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  });

  if (!visible) return null;

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]} renderOrder={5}>
      <octahedronGeometry args={[1, 0]} />
      <meshBasicMaterial color="#7dd3fc" toneMapped={false} transparent opacity={0.62} depthWrite={false} />
    </instancedMesh>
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
    () => new THREE.Color(theme.lampEmissive).multiplyScalar(isDark ? 1.85 : 1.15),
    [theme.lampEmissive, isDark],
  );
  return (
    <group position={position}>
      <mesh position={[0, 0.44, 0]} castShadow>
        <cylinderGeometry args={[0.022, 0.032, 0.88, 12]} />
        <meshStandardMaterial color={theme.windowFrame} roughness={0.28} metalness={0.68} />
      </mesh>
      <mesh position={[0, 0.89, 0]}>
        <sphereGeometry args={[0.056, 14, 12]} />
        <meshBasicMaterial color={bulbGlow} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.89, 0]} renderOrder={3}>
        <sphereGeometry args={[0.094, 16, 14]} />
        <meshPhysicalMaterial
          color="#ffffff"
          transparent
          opacity={0.28}
          roughness={0.075}
          clearcoat={1}
          envMapIntensity={2.2}
          depthWrite={false}
        />
      </mesh>
      {isDark && (
        <pointLight
          position={[0, 0.86, 0]}
          color={theme.lampEmissive}
          intensity={theme.lampPointIntensity * 0.65}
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
      {[-5.6, 0, 5.6].map((wx) => (
        <mesh
          key={wx}
          position={[wx, 1.02, -CAMPUS_DEPTH / 2 + 1.85]}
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

export function CampusBase({
  theme,
  paused = false,
  reducedMotion = false,
  onClearSelection,
}: {
  theme: CampusThemePalette;
  paused?: boolean;
  reducedMotion?: boolean;
  onClearSelection: () => void;
}) {
  const aiZoneTex = useMemo(() => createZoneFloorTexture('AI 加速工坊', '晶柱液位 = 显存 · 颜色 = 占用者', theme), [theme]);
  const cpuZoneTex = useMemo(() => createZoneFloorTexture('CPU 与大内存', '透光棱镜层 = 分人占比', theme), [theme]);
  const llmZoneTex = useMemo(() => createZoneFloorTexture('大模型天文穹顶', '公共推理网关', theme), [theme]);
  const terrazzoMaps = useMemo(() => getTerrazzoMicroMaps(), []);
  const brushedMaps = useMemo(() => getBrushedMetalMicroMaps(), []);
  const terrazzoNormalScale = useMemo(() => new THREE.Vector2(0.14, 0.14), []);
  const brushedNormalScale = useMemo(() => new THREE.Vector2(0.12, 0.12), []);

  useEffect(() => {
    return () => {
      aiZoneTex.dispose();
      cpuZoneTex.dispose();
      llmZoneTex.dispose();
    };
  }, [aiZoneTex, cpuZoneTex, llmZoneTex]);

  const hw = CAMPUS_WIDTH / 2;
  const hd = CAMPUS_DEPTH / 2;
  const isDark = theme.mode === 'dark';

  const seamHdrColor = useMemo(
    () => new THREE.Color(theme.plinthSeamGlow).multiplyScalar(isDark ? 1.55 : 1.18),
    [theme.plinthSeamGlow, isDark],
  );

  return (
    <group
      name="campus-diorama-base"
      onClick={(e) => {
        e.stopPropagation();
        onClearSelection();
      }}
    >
      {/* 1. Brushed Anodized-Aluminum Floating Under-Chassis with Procedural Micro-Grain */}
      <RoundedBox
        args={[CAMPUS_WIDTH + 0.34, 0.16, CAMPUS_DEPTH + 0.34]}
        radius={0.07}
        smoothness={4}
        position={[0, -0.22, 0]}
        receiveShadow
      >
        <meshStandardMaterial
          color={theme.plinthChassis}
          roughness={0.34}
          metalness={0.68}
          roughnessMap={brushedMaps.roughnessMap}
          normalMap={brushedMaps.normalMap}
          normalScale={brushedNormalScale}
        />
      </RoundedBox>

      {/* Luminous Optical Light-Reveal Seam */}
      <mesh position={[0, -0.125, 0]}>
        <boxGeometry args={[CAMPUS_WIDTH + 0.44, 0.022, CAMPUS_DEPTH + 0.44]} />
        <meshBasicMaterial
          color={seamHdrColor}
          toneMapped={false}
          transparent
          opacity={isDark ? 0.72 : 0.48}
        />
      </mesh>

      {/* 2. Chamfered Frosted-Crystal Rim Frame */}
      <RoundedBox
        args={[CAMPUS_WIDTH + 0.62, 0.11, CAMPUS_DEPTH + 0.62]}
        radius={0.055}
        smoothness={4}
        position={[0, -0.058, 0]}
        receiveShadow
      >
        <meshPhysicalMaterial
          color={theme.oakRim}
          roughness={0.18}
          metalness={0.08}
          clearcoat={1}
          clearcoatRoughness={0.08}
          envMapIntensity={1.65}
          roughnessMap={brushedMaps.roughnessMap}
        />
      </RoundedBox>

      {/* Precision Anodized Champagne Corner Pins */}
      {[
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].map(([sx, sz], i) => (
        <mesh key={i} position={[sx! * (hw + 0.14), 0.014, sz! * (hd + 0.14)]}>
          <cylinderGeometry args={[0.075, 0.085, 0.036, 18]} />
          <meshStandardMaterial color={theme.brassAccent} roughness={0.20} metalness={0.88} />
        </mesh>
      ))}

      {/* 3. Main Gallery Courtyard Floor with Procedural Terrazzo Roughness + Normal Micro-Shimmer */}
      <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[CAMPUS_WIDTH, CAMPUS_DEPTH]} />
        <MeshReflectorMaterial
          resolution={256}
          blur={[320, 110]}
          mixBlur={1}
          mixStrength={theme.floorReflectStrength}
          mirror={0.24}
          roughness={0.78}
          metalness={0.0}
          roughnessMap={terrazzoMaps.roughnessMap}
          normalMap={terrazzoMaps.normalMap}
          normalScale={terrazzoNormalScale}
          color={theme.terrazzoFloor}
          depthScale={0.2}
          minDepthThreshold={0.82}
          maxDepthThreshold={1.0}
        />
      </mesh>
      {/* Solid thin floor backing under reflector plane */}
      <mesh position={[0, -0.008, 0]}>
        <boxGeometry args={[CAMPUS_WIDTH, 0.02, CAMPUS_DEPTH]} />
        <meshStandardMaterial color={theme.terrazzoFloor} roughness={0.5} />
      </mesh>

      {/* Translucent Sea-Glass Courtyard Garden Beds */}
      {[
        { args: [4.5, 0.022, 1.42] as [number, number, number], pos: [-7.0, 0.02, 5.1] as [number, number, number] },
        { args: [3.5, 0.022, 2.2] as [number, number, number], pos: [7.5, 0.02, 4.75] as [number, number, number] },
        { args: [2.0, 0.022, 3.7] as [number, number, number], pos: [8.9, 0.02, -1.6] as [number, number, number] },
      ].map((bed, idx) => (
        <RoundedBox key={idx} args={bed.args} radius={0.04} smoothness={2} position={bed.pos} receiveShadow>
          <meshPhysicalMaterial
            color={theme.lawnTint}
            transparent
            opacity={isDark ? 0.46 : 0.42}
            roughness={0.28}
            clearcoat={0.6}
          />
        </RoundedBox>
      ))}

      {/* Subtle Etched Optical Floor Hairline Grid */}
      <group position={[0, 0.017, 0]}>
        {Array.from({ length: 11 }, (_, i) => {
          const z = -hd + 0.4 + i * ((CAMPUS_DEPTH - 0.8) / 10);
          return (
            <mesh key={`hz-${i}`} position={[0, 0, z]}>
              <boxGeometry args={[CAMPUS_WIDTH - 0.6, 0.001, 0.016]} />
              <meshBasicMaterial color={theme.gridLine} transparent opacity={isDark ? 0.36 : 0.44} depthWrite={false} />
            </mesh>
          );
        })}
        {Array.from({ length: 15 }, (_, i) => {
          const x = -hw + 0.6 + i * ((CAMPUS_WIDTH - 1.2) / 14);
          return (
            <mesh key={`hx-${i}`} position={[x, 0, 0]}>
              <boxGeometry args={[0.016, 0.001, CAMPUS_DEPTH - 0.6]} />
              <meshBasicMaterial color={theme.gridLine} transparent opacity={isDark ? 0.36 : 0.44} depthWrite={false} />
            </mesh>
          );
        })}
      </group>

      {/* Ground-Silkscreened Zone Titles */}
      <mesh position={[1.65, 0.024, 5.45]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[4.8, 0.87]} />
        <meshBasicMaterial map={aiZoneTex} transparent depthWrite={false} />
      </mesh>
      <mesh position={[-6.45, 0.024, -2.02]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[4.0, 0.73]} />
        <meshBasicMaterial map={cpuZoneTex} transparent depthWrite={false} />
      </mesh>
      <mesh position={[7.25, 0.024, 3.02]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[3.4, 0.62]} />
        <meshBasicMaterial map={llmZoneTex} transparent depthWrite={false} />
      </mesh>

      {/* 4. Open Backlit Glass Colonnade Along Rear Terrace */}
      <group position={[0, 0, -hd + 0.14]}>
        <mesh position={[0, 0.09, 0]}>
          <boxGeometry args={[CAMPUS_WIDTH - 0.2, 0.16, 0.10]} />
          <meshStandardMaterial
            color={theme.plinthChassis}
            roughness={0.32}
            metalness={0.58}
            roughnessMap={brushedMaps.roughnessMap}
            normalMap={brushedMaps.normalMap}
            normalScale={brushedNormalScale}
          />
        </mesh>
        <mesh position={[0, 2.26, 0]} castShadow>
          <boxGeometry args={[CAMPUS_WIDTH - 0.4, 0.055, 0.12]} />
          <meshStandardMaterial
            color={theme.windowFrame}
            roughness={0.28}
            metalness={0.72}
            roughnessMap={brushedMaps.roughnessMap}
          />
        </mesh>
        {[-9.8, -7.2, -4.0, -1.6, 1.6, 4.0, 7.2, 9.8].map((mx) => (
          <mesh key={mx} position={[mx, 1.18, 0]} castShadow>
            <boxGeometry args={[0.055, 2.12, 0.09]} />
            <meshStandardMaterial color={theme.windowFrame} roughness={0.26} metalness={0.72} />
          </mesh>
        ))}
        {[-5.6, 0, 5.6].map((wx) => (
          <QuartzGlassPane key={wx} width={3.05} height={2.02} position={[wx, 1.18, 0]} theme={theme} />
        ))}
      </group>

      {/* Left Wing Ultra-Low Crystal Guardrail Balustrade */}
      <group position={[-hw + 0.12, 0, -0.8]}>
        <mesh position={[0, 0.24, 0]}>
          <boxGeometry args={[0.03, 0.025, CAMPUS_DEPTH - 2.6]} />
          <meshStandardMaterial color={theme.windowFrame} roughness={0.24} metalness={0.72} />
        </mesh>
        <mesh position={[0, 0.12, 0]} renderOrder={3}>
          <boxGeometry args={[0.016, 0.20, CAMPUS_DEPTH - 2.7]} />
          <meshPhysicalMaterial
            color={theme.glassTint}
            transparent
            opacity={0.22}
            roughness={0.075}
            clearcoat={1}
            depthWrite={false}
          />
        </mesh>
      </group>

      {/* Diagonal Sunlit / Starlit Volumetric Window Beams */}
      {theme.shaftOpacity > 0.01 && <WindowLightShafts theme={theme} />}

      {/* Starry Night Ambient Floating Light Motes */}
      <AmbientNightMotes visible={isDark} paused={paused} reducedMotion={reducedMotion} />

      {/* Miniature Architectural Campus Trees with Gentle Breeze Sway */}
      <CampusTreeProp position={[-9.25, 0.02, 5.35]} scale={1.08} phase={0.0} paused={paused} reducedMotion={reducedMotion} />
      <CampusTreeProp position={[8.95, 0.02, 4.95]} scale={1.14} phase={1.4} paused={paused} reducedMotion={reducedMotion} />
      <CampusTreeProp position={[9.05, 0.02, -3.25]} scale={0.94} phase={2.7} paused={paused} reducedMotion={reducedMotion} />
      <CampusTreeProp position={[6.95, 0.02, 4.35]} scale={0.82} phase={4.1} paused={paused} reducedMotion={reducedMotion} />
      <CampusTreeProp position={[-9.25, 0.02, -3.05]} scale={0.88} phase={5.3} paused={paused} reducedMotion={reducedMotion} />

      {/* Translucent Glass-Globe Courtyard Lamps */}
      <CampusStreetLamp position={[-3.35, 0.02, 5.2]} theme={theme} />
      <CampusStreetLamp position={[5.15, 0.02, 5.0]} theme={theme} />
      <CampusStreetLamp position={[-3.1, 0.02, -2.95]} theme={theme} />
      <CampusStreetLamp position={[5.25, 0.02, -2.95]} theme={theme} />
    </group>
  );
}
