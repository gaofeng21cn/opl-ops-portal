import { useEffect, useMemo, useRef, useState } from 'react';
import { Billboard, useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GLB_PATHS, cloneSceneWithShadows } from '../components/glbRegistry';
import type { HoverBadgeInfo, LogisticsRoute3D } from '../types';
import { createShuttleTagTexture, createZoneFloorTexture } from './signage';
import type { CampusThemePalette } from './themePalette';

/**
 * Calm Dual-Lane Bidirectional Storage I/O Trench Shader (replaces one-way >>>>>> conveyor arrows).
 * Top lane drifts gently Storage -> Compute (Read); bottom lane drifts Compute -> Storage (Write).
 * Completely calm when uActivity === 0.
 */
const IO_BUS_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const IO_BUS_FRAG = /* glsl */ `
  uniform vec3 uBaseColor;
  uniform vec3 uPulseColor;
  uniform float uPhase;
  uniform float uBaseAlpha;
  uniform float uActivity;
  varying vec2 vUv;
  void main() {
    // vUv.x across width (0..1), vUv.y along corridor length (0..1)
    float centerDist = abs(vUv.x - 0.5) * 2.0;
    float divider = 1.0 - smoothstep(0.0, 0.055, centerDist);
    float outerRim = smoothstep(0.86, 0.96, centerDist) * (1.0 - smoothstep(0.96, 1.0, centerDist));

    // Dual opposing micro-pulse ticks along the two lanes (only visible when active routes exist)
    float laneSign = vUv.x < 0.5 ? 1.0 : -1.0;
    float laneMask = smoothstep(0.10, 0.22, centerDist) * (1.0 - smoothstep(0.72, 0.84, centerDist));
    float tick = fract(vUv.y * 18.0 - uPhase * laneSign);
    float pulse = smoothstep(0.72, 0.86, tick) * (1.0 - smoothstep(0.88, 0.96, tick)) * laneMask * uActivity;

    vec3 col = mix(uBaseColor, uPulseColor * 1.28, clamp(pulse * 0.75 + divider * 0.35 + outerRim * 0.48, 0.0, 1.0));
    float alpha = clamp(uBaseAlpha + pulse * 0.36 + divider * 0.18 + outerRim * 0.30, 0.10, 0.86);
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

function easeCosine(u: number): number {
  const c = Math.max(0, Math.min(1, u));
  return 0.5 - 0.5 * Math.cos(c * Math.PI);
}

/**
 * Symmetric 4-phase Storage <-> Active Compute round-trip evaluator:
 * - [0.00, 0.43): Outbound Read (ICFS -> Compute Node), t: 0 -> 1, yawOffset: 0
 * - [0.43, 0.50): Docked at Compute Node (loading batch & smooth 180° turnaround)
 * - [0.50, 0.93): Inbound Write (Compute Node -> ICFS), t: 1 -> 0, yawOffset: PI (identical cruise speed!)
 * - [0.93, 1.00): Docked at Storage Silo (committing checkpoint & smooth 180° turnaround)
 */
function evaluateShuttleCycle(rawP: number): {
  curveT: number;
  turnOffset: number;
  isWriteBack: boolean;
  isDocked: boolean;
} {
  if (rawP < 0.43) {
    const u = rawP / 0.43;
    // Gentle ease near endpoints, steady linear cruise in the middle
    const t = 0.82 * u + 0.18 * easeCosine(u);
    return { curveT: t, turnOffset: 0, isWriteBack: false, isDocked: false };
  }
  if (rawP < 0.50) {
    const turnU = easeCosine((rawP - 0.43) / 0.07);
    return { curveT: 0.999, turnOffset: turnU * Math.PI, isWriteBack: turnU >= 0.5, isDocked: true };
  }
  if (rawP < 0.93) {
    const u = (rawP - 0.50) / 0.43;
    const t = 1 - (0.82 * u + 0.18 * easeCosine(u));
    return { curveT: t, turnOffset: Math.PI, isWriteBack: true, isDocked: false };
  }
  const turnU = easeCosine((rawP - 0.93) / 0.07);
  return { curveT: 0.001, turnOffset: Math.PI + turnU * Math.PI, isWriteBack: turnU < 0.5, isDocked: true };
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
  const writeBeaconRef = useRef<THREE.Mesh>(null);
  const progressRef = useRef(item.baseOffset);
  const [writePhaseUi, setWritePhaseUi] = useState(() => item.baseOffset >= 0.465 && item.baseOffset < 0.965);

  const scene = useMemo(
    () =>
      cloneSceneWithShadows(gltf.scene, {
        shuttleColor: item.route.colorHex,
        dimFactor: isDimmed ? 0.2 : 1,
      }),
    [gltf.scene, item.route.colorHex, isDimmed],
  );

  const followTagText = writePhaseUi
    ? `回写结果 · ${item.route.targetNodeId} → ${item.route.sourceTitle}`
    : `读取数据 · ${item.route.sourceTitle} → ${item.route.targetNodeId}`;

  const tagTex = useMemo(
    () => (isFollowed ? createShuttleTagTexture(followTagText, item.route.colorHex, isDark) : null),
    [isFollowed, followTagText, item.route.colorHex, isDark],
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
      // Calm, readable ~11s–16s full round-trip cycle proportional to real compute utilization
      const speedMul = 0.055 + item.route.intensity * 0.068;
      progressRef.current = (progressRef.current + dt * speedMul) % 1;
    }

    const { curveT, turnOffset, isWriteBack, isDocked } = evaluateShuttleCycle(progressRef.current);
    if (isFollowed && isWriteBack !== writePhaseUi) {
      setWritePhaseUi(isWriteBack);
    }

    const safeT = Math.min(0.999, Math.max(0.001, curveT));
    item.curve.getPointAt(safeT, _pos);
    item.curve.getTangentAt(safeT, _tan);
    const angle = Math.atan2(_tan.x, _tan.z) + turnOffset;

    const bob =
      paused || reducedMotion || isDocked
        ? 0
        : Math.sin(clock.getElapsedTime() * 4.4 + item.baseOffset * 12) * 0.014;

    if (groupRef.current) {
      groupRef.current.position.set(_pos.x, _pos.y + 0.04 + bob, _pos.z);
      groupRef.current.rotation.set(0, angle, 0);
      groupRef.current.scale.setScalar(isFollowed ? 1.24 : 0.98);
    }

    if (writeBeaconRef.current) {
      writeBeaconRef.current.visible = isWriteBack && !isDimmed;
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
        const { isWriteBack } = evaluateShuttleCycle(progressRef.current);
        onHover({
          title: isWriteBack
            ? `${item.route.ownerLabel} · 回写结果/检查点 (${item.route.targetNodeId} → ${item.route.sourceTitle})`
            : `${item.route.ownerLabel} · 读取训练数据 (${item.route.sourceTitle} → ${item.route.targetNodeId})`,
          detail: `活跃作业存储 I/O · 算力负载 ${Math.round(item.route.intensity * 100)}% · 点击跟拍数据流`,
          accent: item.route.colorHex,
        });
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
        onHover(null);
      }}
    >
      <primitive object={scene} scale={0.95} />

      {/* Warm Gold Checkpoint Crystal lit only during Inbound Write-Back (Compute -> ICFS) */}
      <mesh ref={writeBeaconRef} position={[0, 0.29, -0.07]} visible={false}>
        <octahedronGeometry args={[0.045, 0]} />
        <meshBasicMaterial color="#fbbf24" toneMapped={false} />
      </mesh>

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
                <planeGeometry args={[3.18, 0.44]} />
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
  const phaseRef = useRef(0);
  const hasActiveRoutes = routes.length > 0;

  const busLabelTex = useMemo(
    () => createZoneFloorTexture('共享存储 I/O 轨道', '仅活跃任务发车：去程读数据 ⇄ 返程写结果', theme),
    [theme],
  );

  const trackMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uBaseColor: { value: new THREE.Color(theme.trackBed) },
          uPulseColor: { value: new THREE.Color(theme.trackChevron) },
          uPhase: { value: 0 },
          uBaseAlpha: { value: theme.mode === 'dark' ? 0.38 : 0.28 },
          uActivity: { value: hasActiveRoutes ? 1.0 : 0.0 },
        },
        vertexShader: IO_BUS_VERT,
        fragmentShader: IO_BUS_FRAG,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      busLabelTex.dispose();
    };
  }, [busLabelTex]);

  useEffect(() => {
    return () => {
      trackMat.dispose();
    };
  }, [trackMat]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const speed = paused || reducedMotion || !hasActiveRoutes ? 0 : 0.45 + (avgClusterUtilPct / 100) * 0.95;
    phaseRef.current += dt * speed;
    trackMat.uniforms.uBaseColor!.value.lerp(new THREE.Color(theme.trackBed), 0.14);
    trackMat.uniforms.uPulseColor!.value.lerp(new THREE.Color(theme.trackChevron), 0.14);
    trackMat.uniforms.uBaseAlpha!.value = THREE.MathUtils.lerp(
      trackMat.uniforms.uBaseAlpha!.value,
      theme.mode === 'dark' ? 0.38 : 0.28,
      0.14,
    );
    trackMat.uniforms.uActivity!.value = THREE.MathUtils.lerp(
      trackMat.uniforms.uActivity!.value,
      hasActiveRoutes ? 1.0 : 0.0,
      0.14,
    );
    trackMat.uniforms.uPhase!.value = phaseRef.current;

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
      // 1 shuttle for normal active workload, 2 staggered shuttles for heavy (>=80%) sustained training
      const count = route.intensity >= 0.80 ? 2 : 1;
      for (let i = 0; i < count; i += 1) {
        if (list.length >= 18) break;
        list.push({
          id: `${route.id}#${i}`,
          route,
          curve,
          baseOffset: (rIdx * 0.23 + i * 0.50) % 1,
        });
      }
    });
    return list;
  }, [routeCurves]);

  const tubeGeoms = useMemo(() => {
    return routeCurves.map(({ route, curve }) => ({
      id: route.id,
      userKey: route.userKey,
      colorHex: route.colorHex,
      geom: new THREE.TubeGeometry(curve, 36, 0.024, 6, false),
    }));
  }, [routeCurves]);

  useEffect(() => {
    return () => {
      tubeGeoms.forEach((t) => t.geom.dispose());
    };
  }, [tubeGeoms]);

  // Storage I/O Bus spans ONLY Storage <-> CPU/GPU Compute Wing (x = -8.35 .. +4.65, center -1.85, len 13.0),
  // terminating cleanly 2.6m BEFORE the right-hand VRAM-resident LLM Observatory Plaza!
  const busCenterX = -1.85;
  const busLength = 13.0;

  return (
    <group name="campus-logistics-loop">
      {/* Recessed Dual-Lane Bidirectional Storage I/O Bus (terminates before LLM Dome!) */}
      <mesh position={[busCenterX, 0.026, -2.42]} rotation={[-Math.PI / 2, 0, Math.PI / 2]} renderOrder={1}>
        <planeGeometry args={[0.62, busLength]} />
        <primitive object={trackMat} attach="material" />
      </mesh>
      {[-2.74, -2.10].map((tz) => (
        <mesh key={tz} position={[busCenterX, 0.028, tz]}>
          <boxGeometry args={[busLength + 0.08, 0.010, 0.022]} />
          <meshStandardMaterial color={theme.windowFrame} roughness={0.22} metalness={0.78} />
        </mesh>
      ))}
      {/* Clean Anodized End-Stop Cap at x = +4.65 separating Storage Bus from LLM API Plaza */}
      <mesh position={[busCenterX + busLength / 2 + 0.03, 0.028, -2.42]}>
        <boxGeometry args={[0.026, 0.012, 0.66]} />
        <meshStandardMaterial color={theme.windowFrame} roughness={0.22} metalness={0.78} />
      </mesh>

      {/* Subtle Ground-Silkscreened Self-Explaining Legend in Open Central Plaza beside Storage I/O Bus */}
      <mesh position={[-2.68, 0.023, -1.48]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[2.36, 0.43]} />
        <meshBasicMaterial map={busLabelTex} transparent opacity={0.86} depthWrite={false} />
      </mesh>

      {/* Luminous Fiber-Optic Branch Conduits (strictly Storage <-> Active Compute Nodes) */}
      {tubeGeoms.map((tb) => {
        const active = !focusedUserKey || tb.userKey === focusedUserKey;
        return (
          <mesh key={tb.id} geometry={tb.geom} position={[0, -0.028, 0]} renderOrder={1}>
            <meshBasicMaterial
              color={tb.colorHex}
              toneMapped={!focusedUserKey || !active}
              transparent
              opacity={focusedUserKey ? (active ? 0.85 : 0.06) : 0.30}
              depthWrite={false}
            />
          </mesh>
        );
      })}

      {/* Live Bidirectional Dataset Read / Checkpoint Write Shuttles */}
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
