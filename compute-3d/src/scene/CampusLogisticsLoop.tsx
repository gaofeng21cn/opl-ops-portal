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
  uniform float uBaseAlpha;
  varying vec2 vUv;
  void main() {
    float xDist = abs(vUv.x - 0.5) * 2.0;
    float yPos = vUv.y * 26.0 - uOffset;
    float chevron = fract(yPos - xDist * 0.38);
    float band = smoothstep(0.42, 0.49, chevron) * (1.0 - smoothstep(0.58, 0.66, chevron));
    float edgeMask = 1.0 - smoothstep(0.76, 0.96, xDist);
    float railRim = smoothstep(0.86, 0.96, xDist) * (1.0 - smoothstep(0.96, 1.0, xDist));
    vec3 pulseCol = uChevronColor * 1.38;
    vec3 col = mix(uBaseColor, pulseCol, clamp(band * edgeMask * 0.85 + railRim * 0.55, 0.0, 1.0));
    float alpha = clamp(uBaseAlpha + band * edgeMask * 0.46 + railRim * 0.35, 0.12, 0.92);
    gl_FragColor = vec4(col, alpha);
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
          detail: item.route.isHold
            ? '占卡低负载滞留小车 · 点击跟拍'
            : `数据运载 · 负载 ${Math.round(item.route.intensity * 100)}% · 点击跟拍`,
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
            <meshBasicMaterial
              color={item.route.colorHex}
              toneMapped={false}
              transparent
              opacity={0.9}
              side={THREE.DoubleSide}
            />
          </mesh>
          {tagTex && (
            <Billboard position={[0, 0.68, 0]}>
              <mesh renderOrder={8}>
                <planeGeometry args={[2.0, 0.42]} />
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
          uBaseAlpha: { value: theme.mode === 'dark' ? 0.42 : 0.34 },
        },
        vertexShader: TRACK_VERT,
        fragmentShader: TRACK_FRAG,
        transparent: true,
        depthWrite: false,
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
    const speed = paused || reducedMotion ? 0 : 0.72 + (avgClusterUtilPct / 100) * 1.65;
    offsetRef.current += dt * speed;
    trackMat.uniforms.uBaseColor!.value.lerp(new THREE.Color(theme.trackBed), 0.14);
    trackMat.uniforms.uChevronColor!.value.lerp(new THREE.Color(theme.trackChevron), 0.14);
    trackMat.uniforms.uBaseAlpha!.value = THREE.MathUtils.lerp(
      trackMat.uniforms.uBaseAlpha!.value,
      theme.mode === 'dark' ? 0.44 : 0.32,
      0.14,
    );
    trackMat.uniforms.uOffset!.value = offsetRef.current;

    if (!followedShuttleId) {
      followedPoseRef.current.active = false;
    }
  });

  const routeCurves = useMemo(() => {
    return routes.map((r) => {
      const vecs = r.points.map((p) => new THREE.Vector3(...p));
      const curve = new THREE.CatmullRomCurve3(vecs, false, 'centripetal', 0.25);
      return { route: r, curve };
    });
  }, [routes]);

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
          baseOffset: (rIdx * 0.17 + i * 0.48) % 1,
        });
      }
    });
    return list;
  }, [routeCurves]);

  const tubeGeoms = useMemo(() => {
    return routeCurves.map(({ route, curve }) => ({
      id: route.id,
      userKey: route.userKey,
      colorHex: route.isHold ? '#f59e0b' : route.colorHex,
      geom: new THREE.TubeGeometry(curve, 36, 0.028, 6, false),
    }));
  }, [routeCurves]);

  useEffect(() => {
    return () => {
      tubeGeoms.forEach((t) => t.geom.dispose());
    };
  }, [tubeGeoms]);

  return (
    <group name="campus-logistics-loop">
      {/* Recessed Translucent Optical Fiber-Glass Conduit Channel (z = -2.42) */}
      <mesh position={[-0.25, 0.026, -2.42]} rotation={[-Math.PI / 2, 0, Math.PI / 2]} renderOrder={1}>
        <planeGeometry args={[0.66, 16.4]} />
        <primitive object={trackMat} attach="material" />
      </mesh>
      {/* Ultra-slim anodized edge hairlines framing the glass trench */}
      {[-2.76, -2.08].map((tz) => (
        <mesh key={tz} position={[-0.25, 0.028, tz]}>
          <boxGeometry args={[16.5, 0.010, 0.024]} />
          <meshStandardMaterial color={theme.windowFrame} roughness={0.22} metalness={0.78} />
        </mesh>
      ))}

      {/* Luminous Fiber-Optic Branch Conduits */}
      {tubeGeoms.map((tb) => {
        const active = !focusedUserKey || tb.userKey === focusedUserKey;
        return (
          <mesh key={tb.id} geometry={tb.geom} position={[0, -0.028, 0]} renderOrder={1}>
            <meshBasicMaterial
              color={tb.colorHex}
              toneMapped={!focusedUserKey || !active}
              transparent
              opacity={focusedUserKey ? (active ? 0.85 : 0.06) : 0.34}
              depthWrite={false}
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
