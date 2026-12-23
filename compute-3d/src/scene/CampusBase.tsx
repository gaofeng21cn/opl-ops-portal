import { useEffect, useMemo } from 'react';
import { RoundedBox, useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { GLB_PATHS, cloneSceneWithShadows } from '../components/glbRegistry';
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
    float sideFade = smoothstep(0.0, 0.25, vUv.x) * (1.0 - smoothstep(0.75, 1.0, vUv.x));
    float lenFade = pow(1.0 - vUv.y, 1.35) * smoothstep(0.0, 0.14, vUv.y);
    gl_FragColor = vec4(uColor, sideFade * lenFade * uOpacity);
  }
`;

export const CAMPUS_WIDTH = 20.4;
export const CAMPUS_DEPTH = 12.8;

function CampusTreeProp({ position, scale = 1 }: { position: [number, number, number]; scale?: number }) {
  const gltf = useGLTF(GLB_PATHS.campusTree);
  const obj = useMemo(() => cloneSceneWithShadows(gltf.scene), [gltf.scene]);
  return <primitive object={obj} position={position} scale={scale} />;
}

function CampusStreetLamp({
  position,
  theme,
}: {
  position: [number, number, number];
  theme: CampusThemePalette;
}) {
  const isDark = theme.mode === 'dark';
  return (
    <group position={position}>
      <mesh position={[0, 0.44, 0]} castShadow>
        <cylinderGeometry args={[0.025, 0.036, 0.88, 12]} />
        <meshStandardMaterial color={theme.windowFrame} roughness={0.44} metalness={0.35} />
      </mesh>
      <mesh position={[0, 0.89, 0]}>
        <sphereGeometry args={[0.088, 14, 12]} />
        <meshStandardMaterial
          color="#fff4d4"
          emissive={theme.lampEmissive}
          emissiveIntensity={isDark ? 2.4 : 0.35}
          roughness={0.22}
        />
      </mesh>
      {isDark && (
        <pointLight
          position={[0, 0.85, 0]}
          color={theme.lampEmissive}
          intensity={theme.lampPointIntensity * 0.72}
          distance={5.4}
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
    [theme.shaftColor, theme.shaftOpacity, theme.mode],
  );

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
          position={[wx, 0.95, -CAMPUS_DEPTH / 2 + 1.55]}
          rotation={[-0.95, 0, 0]}
          material={mat}
        >
          <planeGeometry args={[1.9, 2.85]} />
        </mesh>
      ))}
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
  const aiZoneTex = useMemo(() => createZoneFloorTexture('AI 加速工坊', '液位 = 显存 · 颜色 = 占用者', theme), [theme]);
  const cpuZoneTex = useMemo(() => createZoneFloorTexture('CPU 与大内存', '彩色楼层 = 分人占比', theme), [theme]);
  const llmZoneTex = useMemo(() => createZoneFloorTexture('大模型天文穹顶', '公共推理服务', theme), [theme]);

  useEffect(() => {
    return () => {
      aiZoneTex.dispose();
      cpuZoneTex.dispose();
      llmZoneTex.dispose();
    };
  }, [aiZoneTex, cpuZoneTex, llmZoneTex]);

  const wallH = 2.45;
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
      {/* Heavy Warm Oak Presentation Plinth (strictly below Y=0 so terrazzo floor & lawns show cleanly!) */}
      <RoundedBox args={[CAMPUS_WIDTH + 0.92, 0.72, CAMPUS_DEPTH + 0.92]} radius={0.14} smoothness={4} position={[0, -0.46, 0]} receiveShadow castShadow>
        <meshStandardMaterial color={theme.oakBase} roughness={0.5} metalness={0.06} />
      </RoundedBox>

      {/* Light Oak Top Rim Frame (top sits cleanly at Y = -0.02, never burying terrazzo floor or floor labels) */}
      <RoundedBox args={[CAMPUS_WIDTH + 0.56, 0.22, CAMPUS_DEPTH + 0.56]} radius={0.08} smoothness={3} position={[0, -0.13, 0]} receiveShadow castShadow>
        <meshStandardMaterial color={theme.oakRim} roughness={0.48} metalness={0.06} />
      </RoundedBox>

      {/* Brass Corner Rivet Caps */}
      {[
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].map(([sx, sz], i) => (
        <mesh key={i} position={[sx * (hw + 0.14), 0.012, sz * (hd + 0.14)]}>
          <cylinderGeometry args={[0.09, 0.10, 0.05, 16]} />
          <meshStandardMaterial color={theme.brassAccent} roughness={0.24} metalness={0.88} />
        </mesh>
      ))}

      {/* Main Terrazzo Campus Courtyard Floor (top at Y = +0.02) */}
      <mesh position={[0, 0.0, 0]} receiveShadow>
        <boxGeometry args={[CAMPUS_WIDTH, 0.04, CAMPUS_DEPTH]} />
        <meshStandardMaterial color={theme.terrazzoFloor} roughness={0.56} metalness={0.03} />
      </mesh>

      {/* Soft Mint Lawn Courtyards Framing the Compute Stages */}
      <RoundedBox args={[4.6, 0.036, 1.5]} radius={0.05} smoothness={2} position={[-7.0, 0.02, 5.1]} receiveShadow>
        <meshStandardMaterial color={theme.lawnTint} roughness={0.76} />
      </RoundedBox>
      <RoundedBox args={[3.6, 0.036, 2.3]} radius={0.05} smoothness={2} position={[7.5, 0.02, 4.75]} receiveShadow>
        <meshStandardMaterial color={theme.lawnTint} roughness={0.76} />
      </RoundedBox>
      <RoundedBox args={[2.1, 0.036, 3.8]} radius={0.05} smoothness={2} position={[8.9, 0.02, -1.6]} receiveShadow>
        <meshStandardMaterial color={theme.lawnTint} roughness={0.76} />
      </RoundedBox>

      {/* Subtle Architectural Floor Tile Lines clipped strictly inside CAMPUS_WIDTH x CAMPUS_DEPTH */}
      <group position={[0, 0.024, 0]}>
        {Array.from({ length: 11 }, (_, i) => {
          const z = -hd + 0.4 + i * ((CAMPUS_DEPTH - 0.8) / 10);
          return (
            <mesh key={`hz-${i}`} position={[0, 0, z]}>
              <boxGeometry args={[CAMPUS_WIDTH - 0.6, 0.002, 0.022]} />
              <meshBasicMaterial color={theme.gridLine} transparent opacity={0.55} />
            </mesh>
          );
        })}
        {Array.from({ length: 15 }, (_, i) => {
          const x = -hw + 0.6 + i * ((CAMPUS_WIDTH - 1.2) / 14);
          return (
            <mesh key={`hx-${i}`} position={[x, 0, 0]}>
              <boxGeometry args={[0.022, 0.002, CAMPUS_DEPTH - 0.6]} />
              <meshBasicMaterial color={theme.gridLine} transparent opacity={0.55} />
            </mesh>
          );
        })}
      </group>

      {/* Ground-Silkscreened Zone Titles (zero DOM occlusion) */}
      <mesh position={[1.65, 0.032, 5.45]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[4.6, 0.86]} />
        <meshBasicMaterial map={aiZoneTex} transparent />
      </mesh>
      <mesh position={[-6.45, 0.032, -2.02]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[3.8, 0.72]} />
        <meshBasicMaterial map={cpuZoneTex} transparent />
      </mesh>
      <mesh position={[7.25, 0.032, 3.02]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[3.2, 0.6]} />
        <meshBasicMaterial map={llmZoneTex} transparent />
      </mesh>

      {/* L-Shaped Half-Height Campus Cutaway Walls */}
      <mesh position={[0, wallH / 2, -hd + 0.14]} castShadow receiveShadow>
        <boxGeometry args={[CAMPUS_WIDTH, wallH, 0.28]} />
        <meshStandardMaterial color={theme.wallColor} roughness={0.66} />
      </mesh>
      <mesh position={[0, wallH + 0.05, -hd + 0.14]} castShadow>
        <boxGeometry args={[CAMPUS_WIDTH + 0.12, 0.11, 0.36]} />
        <meshStandardMaterial color={theme.wallCap} roughness={0.5} />
      </mesh>

      {/* Left Wing Half-Height Wall */}
      <mesh position={[-hw + 0.14, wallH / 2, -2.1]} castShadow receiveShadow>
        <boxGeometry args={[0.28, wallH, CAMPUS_DEPTH - 4.2]} />
        <meshStandardMaterial color={theme.wallColor} roughness={0.66} />
      </mesh>
      <mesh position={[-hw + 0.14, wallH + 0.05, -2.1]} castShadow>
        <boxGeometry args={[0.36, 0.11, CAMPUS_DEPTH - 4.08]} />
        <meshStandardMaterial color={theme.wallCap} roughness={0.5} />
      </mesh>

      {/* 3 Sunlit Campus Windows on Rear Wall */}
      {[-5.6, 0, 5.6].map((wx) => (
        <group key={wx} position={[wx, 1.48, -hd + 0.29]}>
          <mesh>
            <boxGeometry args={[2.15, 1.15, 0.08]} />
            <meshStandardMaterial color={theme.windowFrame} roughness={0.52} />
          </mesh>
          <mesh position={[0, 0, 0.03]}>
            <boxGeometry args={[1.92, 0.94, 0.05]} />
            <meshStandardMaterial
              color={theme.windowGlass}
              emissive={theme.windowGlow}
              emissiveIntensity={theme.mode === 'dark' ? 0.62 : 0.34}
              roughness={0.14}
              metalness={0.12}
            />
          </mesh>
          <mesh position={[0, 0, 0.06]}>
            <boxGeometry args={[0.055, 0.96, 0.04]} />
            <meshStandardMaterial color={theme.windowFrame} roughness={0.55} />
          </mesh>
          <mesh position={[0, 0, 0.06]}>
            <boxGeometry args={[1.96, 0.055, 0.04]} />
            <meshStandardMaterial color={theme.windowFrame} roughness={0.55} />
          </mesh>
        </group>
      ))}

      {theme.shaftOpacity > 0.01 && <WindowLightShafts theme={theme} />}

      {/* Campus Trees in Warm Oak Planters Framing the Diorama Corners */}
      <CampusTreeProp position={[-9.25, 0.02, 5.35]} scale={1.12} />
      <CampusTreeProp position={[8.95, 0.02, 4.95]} scale={1.18} />
      <CampusTreeProp position={[9.05, 0.02, -3.25]} scale={0.96} />
      <CampusTreeProp position={[6.95, 0.02, 4.35]} scale={0.84} />
      <CampusTreeProp position={[-9.25, 0.02, -3.05]} scale={0.9} />

      {/* Cozy Campus Courtyard Street Lamps (Glow Warm at Night!) */}
      <CampusStreetLamp position={[-3.35, 0.02, 5.2]} theme={theme} />
      <CampusStreetLamp position={[5.15, 0.02, 5.0]} theme={theme} />
      <CampusStreetLamp position={[-3.1, 0.02, -2.95]} theme={theme} />
      <CampusStreetLamp position={[5.25, 0.02, -2.95]} theme={theme} />
    </group>
  );
}
