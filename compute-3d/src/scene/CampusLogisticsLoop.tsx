import { useEffect, useMemo, useRef } from 'react';
import { Billboard, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GLB_PATHS, cloneSceneWithShadows } from '../components/glbRegistry';
import type { HoverBadgeInfo, LogisticsRoute3D } from '../types';
import { createShuttleTagTexture } from './signage';
import type { CampusThemePalette } from './themePalette';

const TRACK_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const TRACK_FRAG = /* glsl */ `
  uniform vec3 uBaseColor;
  uniform vec3 uChevronColor;
  uniform float uOffset;
  varying vec2 vUv;
  void main() {
    float xDist = abs(vUv.x - 0.5) * 2.0;
    float yPos = vUv.y * 28.0 - uOffset;
    float chevron = fract(yPos - xDist * 0.35);
    float band = smoothstep(0.40, 0.48, chevron) * (1.0 - smoothstep(0.62, 0.70, chevron));
    float edgeMask = 1.0 - smoothstep(0.80, 0.96, xDist);
    vec3 col = mix(uBaseColor, uChevronColor, band * edgeMask * 0.75);
    gl_FragColor = vec4(col, 0.92);
  }
`;

export interface FollowedShuttlePose {
  active: boolean;
  x: number;
  y: number;
  z: number;
  angle: number;
}

interface ShuttleInstance {
  id: string;
  route: LogisticsRoute3D;
  curve: THREE.CatmullRomCurve3;
  baseOffset: number;
}

function ShuttleUnit({
  item,
  isFollowed,
  isDimmed,
  paused,
  reducedMotion,
  isDark,
  followedPoseRef,
  onToggleFollow,
  onHover,
}: {
  item: ShuttleInstance;
  isFollowed: boolean;
  isDimmed: boolean;
  paused: boolean;
  reducedMotion: boolean;
  isDark: boolean;
  followedPoseRef: React.MutableRefObject<FollowedShuttlePose>;
  onToggleFollow: (id: string) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const gltf = useGLTF(GLB_PATHS.dataShuttle);
  const groupRef = useRef<THREE.Group>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const progressRef = useRef(item.baseOffset);

  const scene = useMemo(
    () =>
      cloneSceneWithShadows(gltf.scene, {
        shuttleColor: item.route.isHold ? '#f59e0b' : item.route.colorHex,
        dimFactor: isDimmed ? 0.2 : 1,
      }),
    [gltf.scene, item.route.colorHex, item.route.isHold, isDimmed],
  );

  const tagTex = useMemo(
    () => (isFollowed ? createShuttleTagTexture(item.route.label, item.route.colorHex, isDark) : null),
    [isFollowed, item.route.label, item.route.colorHex, isDark],
  );

  useEffect(() => {
    return () => {
      tagTex?.dispose();
    };
  }, [tagTex]);

  const _pos = useMemo(() => new THREE.Vector3(), []);
  const _tan = useMemo(() => new THREE.Vector3(), []);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (!paused && !reducedMotion) {
      const speedMul = item.route.isHold ? 0.06 : 0.12 + item.route.intensity * 0.22;
      progressRef.current = (progressRef.current + dt * speedMul) % 1;
    }

    // Ping-pong along route (Storage -> Compute -> return empty or loaded pulse)
    const rawP = progressRef.current;
    const t = rawP < 0.85 ? rawP / 0.85 : 1 - (rawP - 0.85) / 0.15;
    const safeT = Math.min(0.999, Math.max(0.001, t));
    item.curve.getPointAt(safeT, _pos);
    item.curve.getTangentAt(safeT, _tan);
    const angle = Math.atan2(_tan.x, _tan.z) + (rawP >= 0.85 ? Math.PI : 0);

    const bob =
      paused || reducedMotion ? 0 : Math.sin(clock.getElapsedTime() * 5.2 + item.baseOffset * 12) * 0.018;

    if (groupRef.current) {
      groupRef.current.position.set(_pos.x, _pos.y + 0.04 + bob, _pos.z);
      groupRef.current.rotation.set(0, angle, 0);
      groupRef.current.scale.setScalar(isFollowed ? 1.25 : 1.0);
    }

    if (ringRef.current && isFollowed) {
      ringRef.current.rotation.z = clock.getElapsedTime() * 2.2;
    }

    if (isFollowed) {
      followedPoseRef.current = {
        active: true,
        x: _pos.x,
        y: _pos.y + 0.25,
        z: _pos.z,
        angle,
      };
    }
  });

  return (
    <group
      ref={groupRef}
      onClick={(e) => {
        e.stopPropagation();
        onToggleFollow(item.id);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
        onHover({
          title: item.route.label,
          detail: item.route.isHold ? '占卡低负载滞留小车 · 点击跟拍' : `数据运载 · 负载 ${Math.round(item.route.intensity * 100)}% · 点击跟拍`,
          accent: item.route.isHold ? '#f59e0b' : item.route.colorHex,
        });
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
        onHover(null);
      }}
    >
      <primitive object={scene} scale={0.96} />
      {isFollowed && (
        <>
          <mesh ref={ringRef} position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.26, 0.34, 24]} />
            <meshBasicMaterial color={item.route.colorHex} transparent opacity={0.9} side={THREE.DoubleSide} />
          </mesh>
          {tagTex && (
            <Billboard position={[0, 0.68, 0]}>
              <mesh>
                <planeGeometry args={[1.95, 0.41]} />
                <meshBasicMaterial map={tagTex} transparent depthWrite={false} />
              </mesh>
            </Billboard>
          )}
        </>
      )}
    </group>
  );
}

export function CampusLogisticsLoop({
  routes,
  theme,
  focusedUserKey,
  avgClusterUtilPct,
  followedShuttleId,
  followedPoseRef,
  paused,
  reducedMotion,
  onToggleFollowShuttle,
  onHover,
}: {
  routes: LogisticsRoute3D[];
  theme: CampusThemePalette;
  focusedUserKey: string | null;
  avgClusterUtilPct: number;
  followedShuttleId: string | null;
  followedPoseRef: React.MutableRefObject<FollowedShuttlePose>;
  paused: boolean;
  reducedMotion: boolean;
  onToggleFollowShuttle: (id: string) => void;
  onHover: (info: HoverBadgeInfo) => void;
}) {
  const offsetRef = useRef(0);

  const trackMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uBaseColor: { value: new THREE.Color(theme.trackBed) },
          uChevronColor: { value: new THREE.Color(theme.trackChevron) },
          uOffset: { value: 0 },
        },
        vertexShader: TRACK_VERT,
        fragmentShader: TRACK_FRAG,
        transparent: true,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      trackMat.dispose();
    };
  }, [trackMat]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const speed = paused || reducedMotion ? 0 : 0.7 + (avgClusterUtilPct / 100) * 1.65;
    offsetRef.current += dt * speed;
    trackMat.uniforms.uBaseColor!.value.lerp(new THREE.Color(theme.trackBed), 0.12);
    trackMat.uniforms.uChevronColor!.value.lerp(new THREE.Color(theme.trackChevron), 0.12);
    trackMat.uniforms.uOffset!.value = offsetRef.current;

    if (!followedShuttleId) {
      followedPoseRef.current.active = false;
    }
  });

  // Main campus trunk rail running along z = -2.42 connecting Storage Harbor -> CPU -> AI -> LLM
  const routeCurves = useMemo(() => {
    return routes.map((r) => {
      const vecs = r.points.map((p) => new THREE.Vector3(...p));
      const curve = new THREE.CatmullRomCurve3(vecs, false, 'centripetal', 0.25);
      return { route: r, curve };
    });
  }, [routes]);

  // Spawn 1-3 shuttles per route proportionally to utilization intensity (bounded to <= 24 total)
  const shuttles = useMemo<ShuttleInstance[]>(() => {
    const list: ShuttleInstance[] = [];
    routeCurves.forEach(({ route, curve }, rIdx) => {
      const count = route.isHold ? 1 : route.intensity >= 0.72 ? 2 : 1;
      for (let i = 0; i < count; i += 1) {
        if (list.length >= 24) break;
        list.push({
          id: `${route.id}#${i}`,
          route,
          curve,
          baseOffset: ((rIdx * 0.17 + i * 0.48) % 1),
        });
      }
    });
    return list;
  }, [routeCurves]);

  // Subtle colored guide tubes for each active route
  const tubeGeoms = useMemo(() => {
    return routeCurves.map(({ route, curve }) => ({
      id: route.id,
      userKey: route.userKey,
      colorHex: route.isHold ? '#f59e0b' : route.colorHex,
      geom: new THREE.TubeGeometry(curve, 36, 0.036, 6, false),
    }));
  }, [routeCurves]);

  useEffect(() => {
    return () => {
      tubeGeoms.forEach((t) => t.geom.dispose());
    };
  }, [tubeGeoms]);

  return (
    <group name="campus-logistics-loop">
      {/* Main Horizontal Optical Data Promenade (z = -2.42) */}
      <mesh position={[-0.25, 0.034, -2.42]} rotation={[-Math.PI / 2, 0, Math.PI / 2]} receiveShadow>
        <planeGeometry args={[0.72, 16.4]} />
        <primitive object={trackMat} attach="material" />
      </mesh>
      {/* Brass edge trim along the central data boulevard */}
      {[-2.80, -2.04].map((tz) => (
        <mesh key={tz} position={[-0.25, 0.038, tz]}>
          <boxGeometry args={[16.5, 0.018, 0.04]} />
          <meshStandardMaterial color={theme.brassAccent} roughness={0.28} metalness={0.82} />
        </mesh>
      ))}

      {/* Subtle Color-Coded Branch Conduit Rails */}
      {tubeGeoms.map((tb) => {
        const active = !focusedUserKey || tb.userKey === focusedUserKey;
        return (
          <mesh key={tb.id} geometry={tb.geom} position={[0, -0.02, 0]}>
            <meshBasicMaterial
              color={tb.colorHex}
              transparent
              opacity={focusedUserKey ? (active ? 0.78 : 0.08) : 0.28}
            />
          </mesh>
        );
      })}

      {/* Live Moving Faction-Colored Maglev Data Shuttles */}
      {shuttles.map((item) => {
        const isDimmed = Boolean(focusedUserKey && item.route.userKey !== focusedUserKey);
        return (
          <ShuttleUnit
            key={item.id}
            item={item}
            isFollowed={followedShuttleId === item.id}
            isDimmed={isDimmed}
            paused={paused}
            reducedMotion={reducedMotion}
            isDark={theme.mode === 'dark'}
            followedPoseRef={followedPoseRef}
            onToggleFollow={onToggleFollowShuttle}
            onHover={onHover}
          />
        );
      })}
    </group>
  );
}
