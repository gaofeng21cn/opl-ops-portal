import { useEffect, useMemo, useRef } from 'react';
import { Environment, Lightformer } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { CampusThemePalette } from './themePalette';

/* -------------------------------------------------------------------------- */
/* 1. 3D Atmospheric Sky Gradient Dome (Airy Horizon + Refraction Backdrop)   */
/* -------------------------------------------------------------------------- */

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSunGlow;
  uniform float uSunStrength;
  varying vec3 vWorldDir;
  void main() {
    vec3 dir = normalize(vWorldDir + vec3(0.0, 1e-5, 0.0));
    float h = clamp(dir.y, -1.0, 1.0);
    float upT = pow(clamp(h * 1.45, 1e-4, 1.0), 0.72);
    float dnT = pow(clamp(-h * 2.1, 1e-4, 1.0), 0.85);
    vec3 col = h >= 0.0 ? mix(uHorizon, uZenith, upT) : mix(uHorizon, uGround, dnT);
    vec3 sunDir = normalize(vec3(-0.35, 0.26, -0.90));
    float sunDot = clamp(dot(dir, sunDir), 1e-4, 1.0);
    float sunAmt = pow(sunDot, 7.0);
    col += uSunGlow * (sunAmt * uSunStrength);
    gl_FragColor = vec4(clamp(col, 0.0, 4.0), 1.0);
  }
`;

export function SkyGradientBackdrop({ theme }: { theme: CampusThemePalette }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uZenith: { value: new THREE.Color(theme.skyZenith) },
          uHorizon: { value: new THREE.Color(theme.skyHorizon) },
          uGround: { value: new THREE.Color(theme.skyGround) },
          uSunGlow: { value: new THREE.Color(theme.mode === 'dark' ? '#1e40af' : '#ffffff') },
          uSunStrength: { value: theme.mode === 'dark' ? 0.34 : 0.28 },
        },
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    [],
  );

  const zCol = useMemo(() => new THREE.Color(), []);
  const hCol = useMemo(() => new THREE.Color(), []);
  const gCol = useMemo(() => new THREE.Color(), []);
  const sCol = useMemo(() => new THREE.Color(), []);

  useEffect(() => {
    return () => {
      mat.dispose();
    };
  }, [mat]);

  useFrame((_, rawDelta) => {
    const k = Math.min(1, Math.min(rawDelta, 0.05) * 6);
    mat.uniforms.uZenith!.value.lerp(zCol.set(theme.skyZenith), k);
    mat.uniforms.uHorizon!.value.lerp(hCol.set(theme.skyHorizon), k);
    mat.uniforms.uGround!.value.lerp(gCol.set(theme.skyGround), k);
    mat.uniforms.uSunGlow!.value.lerp(sCol.set(theme.mode === 'dark' ? '#1d4ed8' : '#ffffff'), k);
    mat.uniforms.uSunStrength!.value = THREE.MathUtils.lerp(
      mat.uniforms.uSunStrength!.value,
      theme.mode === 'dark' ? 0.34 : 0.28,
      k,
    );
  });

  return (
    <mesh material={mat} renderOrder={-10}>
      <sphereGeometry args={[112, 32, 20]} />
    </mesh>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. High-Contrast Studio <Lightformer> Rig (Replaces Milky RoomEnvironment) */
/* -------------------------------------------------------------------------- */

export function StudioLightformerRig({ theme }: { theme: CampusThemePalette }) {
  const isDark = theme.mode === 'dark';
  return (
    <Environment
      key={theme.mode}
      resolution={256}
      frames={1}
      environmentIntensity={theme.envIntensity}
    >
      <color attach="background" args={[isDark ? '#050b16' : '#8fb0d8']} />

      <Lightformer
        form="rect"
        intensity={isDark ? 2.2 : 2.5}
        color="#ffffff"
        scale={[15, 5.5, 1]}
        position={[0, 14, 2]}
        rotation={[Math.PI / 2, 0, 0]}
      />

      <Lightformer
        form="rect"
        intensity={isDark ? 4.6 : 4.8}
        color="#f0f9ff"
        scale={[2.2, 15, 1]}
        position={[-13, 7, -10]}
        target={[0, 0.8, 0]}
      />

      <Lightformer
        form="rect"
        intensity={isDark ? 3.8 : 4.0}
        color={isDark ? '#bae6fd' : '#ffffff'}
        scale={[1.9, 13, 1]}
        position={[14, 6.5, 9]}
        target={[0, 0.8, 0]}
      />

      <Lightformer
        form="ring"
        intensity={isDark ? 3.2 : 2.6}
        color={isDark ? '#38bdf8' : '#e0f2fe'}
        scale={11}
        position={[-1.5, 5.5, -15]}
        target={[0, 0.6, 0]}
      />

      <Lightformer
        form="rect"
        intensity={isDark ? 2.0 : 1.5}
        color="#fde68a"
        scale={[6, 2.4, 1]}
        position={[11, 4.2, -11]}
        target={[0, 0.6, 0]}
      />
    </Environment>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Linear HalfFloat HDR Selective Bloom + Khronos PBR Neutral OutputPass   */
/* -------------------------------------------------------------------------- */

const SAFE_HIGH_PASS_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform vec3 defaultColor;
  uniform float defaultOpacity;
  uniform float luminosityThreshold;
  uniform float smoothWidth;
  varying vec2 vUv;
  void main() {
    vec4 texel = texture2D(tDiffuse, vUv);
    vec3 rgb = texel.rgb;
    if (!(rgb.r >= 0.0 && rgb.r <= 60000.0)) rgb.r = 0.0;
    if (!(rgb.g >= 0.0 && rgb.g <= 60000.0)) rgb.g = 0.0;
    if (!(rgb.b >= 0.0 && rgb.b <= 60000.0)) rgb.b = 0.0;
    rgb = min(rgb, vec3(8.0));
    float v = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    vec4 outputColor = vec4(defaultColor.rgb, defaultOpacity);
    float alpha = smoothstep(luminosityThreshold, luminosityThreshold + smoothWidth, v);
    gl_FragColor = mix(outputColor, vec4(rgb, 1.0), alpha);
  }
`;

export function OpticalPostFX({ theme }: { theme: CampusThemePalette }) {
  const { gl, scene, camera, size, viewport } = useThree();
  const bloomRef = useRef<UnrealBloomPass | null>(null);

  const composer = useMemo(() => {
    const rt = new THREE.WebGLRenderTarget(Math.max(1, size.width), Math.max(1, size.height), {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      colorSpace: THREE.LinearSRGBColorSpace,
      depthBuffer: true,
      stencilBuffer: false,
      samples: 4,
    });
    const comp = new EffectComposer(gl, rt);
    const renderPass = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, size.width), Math.max(1, size.height)),
      theme.bloomStrength,
      theme.bloomRadius,
      theme.bloomThreshold,
    );
    bloomPass.materialHighPassFilter.fragmentShader = SAFE_HIGH_PASS_FRAG;
    bloomPass.materialHighPassFilter.needsUpdate = true;

    const outputPass = new OutputPass();
    comp.addPass(renderPass);
    comp.addPass(bloomPass);
    comp.addPass(outputPass);
    bloomRef.current = bloomPass;
    return comp;
  }, [gl, scene, camera]);

  useEffect(() => {
    composer.setPixelRatio(viewport.dpr);
    composer.setSize(size.width, size.height);
  }, [composer, size.width, size.height, viewport.dpr]);

  useEffect(() => {
    if (bloomRef.current) {
      bloomRef.current.threshold = theme.bloomThreshold;
      bloomRef.current.strength = theme.bloomStrength;
      bloomRef.current.radius = theme.bloomRadius;
    }
  }, [theme.bloomThreshold, theme.bloomStrength, theme.bloomRadius]);

  useEffect(() => {
    return () => {
      bloomRef.current?.dispose();
      composer.renderTarget1.dispose();
      composer.renderTarget2.dispose();
    };
  }, [composer]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    gl.toneMapping = THREE.NeutralToneMapping;
    gl.toneMappingExposure = THREE.MathUtils.damp(gl.toneMappingExposure, theme.toneExposure, 6, dt);
    composer.render();
  }, 1);

  return null;
}

/* -------------------------------------------------------------------------- */
/* 4. Zero-FBO Fresnel + Specular Ribbon Optical Quartz Glass Assemblies      */
/* -------------------------------------------------------------------------- */

const QUARTZ_RIM_VERT = /* glsl */ `
  varying vec3 vViewNormal;
  varying vec3 vViewDir;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewNormal = normalMatrix * normal;
    vViewDir = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const QUARTZ_RIM_FRAG = /* glsl */ `
  uniform vec3 uTint;
  uniform vec3 uRimColor;
  uniform float uOpacity;
  uniform float uIsLight;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;
  varying vec2 vUv;
  void main() {
    vec3 rawN = gl_FrontFacing ? vViewNormal : -vViewNormal;
    vec3 n = normalize(rawN + vec3(0.0, 0.0, 1e-5));
    vec3 v = normalize(vViewDir + vec3(0.0, 0.0, 1e-5));
    float ndv = clamp(dot(n, v), 0.0, 0.9995);
    float fresnel = pow(max(1.0 - ndv, 1e-4), 2.55);

    vec3 keyHalf = normalize(vec3(-0.48, 0.32, 0.82));
    float specRibbon = pow(max(dot(n, keyHalf), 1e-3), 24.0) * 0.78;
    vec3 counterHalf = normalize(vec3(0.55, 0.25, 0.79));
    float specSecond = pow(max(dot(n, counterHalf), 1e-3), 28.0) * 0.45;
    float capCatch = smoothstep(0.92, 1.0, vUv.y) * 0.45 + (1.0 - smoothstep(0.0, 0.08, vUv.y)) * 0.28;

    // In light gallery mode, refractive quartz walls show a crisp ice-cobalt rim + bright white specular ribbon
    vec3 rimEdge = mix(uRimColor, vec3(0.14, 0.42, 0.68), uIsLight * 0.72);
    vec3 col = mix(uTint, rimEdge, clamp(fresnel * 0.90, 0.0, 1.0));
    col = mix(col, vec3(1.0), clamp(specRibbon + specSecond * 0.8 + capCatch * 0.5, 0.0, 1.0));

    float baseFilm = mix(0.04, 0.08, uIsLight);
    float alpha = clamp((baseFilm + fresnel * 0.64 + specRibbon + specSecond + capCatch) * uOpacity, 0.0, 0.92);
    gl_FragColor = vec4(clamp(col, 0.0, 2.0), alpha);
  }
`;

export function QuartzGlassCylinder({
  radius,
  height,
  position = [0, 0, 0],
  theme,
  isDimmed = false,
  segments = 26,
}: {
  radius: number;
  height: number;
  position?: [number, number, number];
  theme: CampusThemePalette;
  isDimmed?: boolean;
  segments?: number;
}) {
  const rimMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTint: { value: new THREE.Color(theme.glassTint) },
          uRimColor: { value: new THREE.Color(theme.glassRimColor) },
          uOpacity: { value: 1.0 },
          uIsLight: { value: theme.mode === 'light' ? 1.0 : 0.0 },
        },
        vertexShader: QUARTZ_RIM_VERT,
        fragmentShader: QUARTZ_RIM_FRAG,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => {
    rimMat.uniforms.uTint!.value.set(theme.glassTint);
    rimMat.uniforms.uRimColor!.value.set(theme.glassRimColor);
    rimMat.uniforms.uOpacity!.value = isDimmed ? 0.26 : theme.mode === 'dark' ? 1.05 : 1.0;
    rimMat.uniforms.uIsLight!.value = theme.mode === 'light' ? 1.0 : 0.0;
  }, [rimMat, theme.glassTint, theme.glassRimColor, theme.mode, isDimmed]);

  useEffect(() => {
    return () => {
      rimMat.dispose();
    };
  }, [rimMat]);

  return (
    <group position={position}>
      <mesh renderOrder={3}>
        <cylinderGeometry args={[radius, radius, height, segments, 1, true]} />
        <meshPhysicalMaterial
          color={theme.glassTint}
          transparent
          opacity={isDimmed ? 0.04 : theme.mode === 'dark' ? 0.14 : 0.14}
          roughness={0.075}
          metalness={0.0}
          ior={1.52}
          reflectivity={1.0}
          clearcoat={1.0}
          clearcoatRoughness={0.075}
          envMapIntensity={2.0}
          depthWrite={false}
        />
      </mesh>
      <mesh material={rimMat} renderOrder={4}>
        <cylinderGeometry args={[radius + 0.0015, radius + 0.0015, height, segments, 1, true]} />
      </mesh>
      <mesh position={[0, height * 0.5 - 0.006, 0]} rotation={[Math.PI / 2, 0, 0]} renderOrder={4}>
        <torusGeometry args={[radius, 0.0065, 8, segments]} />
        <meshBasicMaterial
          color={theme.mode === 'dark' ? theme.glassRimColor : '#38bdf8'}
          transparent
          opacity={isDimmed ? 0.12 : theme.mode === 'dark' ? 0.55 : 0.58}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

export function QuartzGlassPane({
  width,
  height,
  position = [0, 0, 0],
  theme,
  isDimmed = false,
}: {
  width: number;
  height: number;
  position?: [number, number, number];
  theme: CampusThemePalette;
  isDimmed?: boolean;
}) {
  return (
    <group position={position}>
      <mesh renderOrder={3}>
        <planeGeometry args={[width, height]} />
        <meshPhysicalMaterial
          color={theme.glassTint}
          transparent
          opacity={isDimmed ? 0.05 : theme.mode === 'dark' ? 0.16 : 0.16}
          roughness={0.08}
          ior={1.5}
          reflectivity={1}
          clearcoat={1}
          clearcoatRoughness={0.08}
          envMapIntensity={1.85}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      {[
        [0, height / 2, width, 0.012],
        [0, -height / 2, width, 0.012],
        [-width / 2, 0, 0.012, height],
        [width / 2, 0, 0.012, height],
      ].map(([px, py, bw, bh], idx) => (
        <mesh key={idx} position={[px!, py!, 0.002]} renderOrder={4}>
          <planeGeometry args={[bw!, bh!]} />
          <meshBasicMaterial
            color={theme.mode === 'dark' ? theme.glassRimColor : '#0284c7'}
            transparent
            opacity={isDimmed ? 0.12 : theme.mode === 'dark' ? 0.45 : 0.42}
            depthWrite={false}
          />
        </mesh>
      ))}
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Dual-Layer Optical Liquid Medium (Translucent Gel + HDR Core + Meniscus)*/
/* -------------------------------------------------------------------------- */

const LIQUID_GEL_VERT = /* glsl */ `
  varying vec3 vViewNormal;
  varying vec3 vViewDir;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewNormal = normalMatrix * normal;
    vViewDir = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const LIQUID_GEL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uGlowBoost;
  uniform float uWhiteMix;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;
  varying vec2 vUv;
  void main() {
    vec3 n = normalize(vViewNormal + vec3(0.0, 0.0, 1e-5));
    vec3 v = normalize(vViewDir + vec3(0.0, 0.0, 1e-5));
    float ndv = clamp(dot(n, v), 1e-4, 1.0);
    float coreTrans = pow(ndv, 1.45);
    float verticalLift = mix(0.80, 1.16, pow(max(vUv.y, 1e-4), 1.15));
    vec3 deepTone = uColor * 0.68;
    vec3 brightTone = mix(uColor, vec3(1.0), uWhiteMix) * uGlowBoost;
    vec3 col = mix(deepTone, brightTone, coreTrans * 0.62 + vUv.y * 0.34) * verticalLift;
    float alpha = clamp(uOpacity * mix(0.92, 0.64, coreTrans * 0.56), 0.08, 0.95);
    gl_FragColor = vec4(clamp(col, 0.0, 3.0), alpha);
  }
`;

export function OpticalLiquidColumn({
  radius,
  height,
  bottomY,
  offsetZ = 0,
  color,
  isDark,
  isDimmed = false,
  isFree = false,
  segments = 24,
}: {
  radius: number;
  height: number;
  bottomY: number;
  offsetZ?: number;
  color: string;
  isDark: boolean;
  isDimmed?: boolean;
  isFree?: boolean;
  segments?: number;
}) {
  const gelMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(color) },
          uOpacity: { value: 0.78 },
          uGlowBoost: { value: 1.10 },
          uWhiteMix: { value: 0.14 },
        },
        vertexShader: LIQUID_GEL_VERT,
        fragmentShader: LIQUID_GEL_FRAG,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => {
    gelMat.uniforms.uColor!.value.set(color);
    // Rich Beer-Lambert stained-glass saturation on white gallery floor; luminous glow on dark floor
    gelMat.uniforms.uOpacity!.value = isDimmed ? 0.22 : isFree ? (isDark ? 0.44 : 0.60) : isDark ? 0.70 : 0.82;
    gelMat.uniforms.uGlowBoost!.value = isDimmed ? 0.85 : isDark ? 1.25 : 1.05;
    gelMat.uniforms.uWhiteMix!.value = isDark ? 0.34 : 0.12;
  }, [gelMat, color, isDark, isDimmed, isFree]);

  useEffect(() => {
    return () => {
      gelMat.dispose();
    };
  }, [gelMat]);

  const hdrCoreColor = useMemo(() => {
    const c = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), isDark ? 0.40 : 0.20);
    const mult = isDimmed ? 0.45 : isFree ? (isDark ? 1.20 : 1.02) : isDark ? 1.62 : 1.22;
    return c.multiplyScalar(mult);
  }, [color, isDark, isDimmed, isFree]);

  const meniscusColor = useMemo(() => {
    const c = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), isDark ? 0.56 : 0.32);
    const mult = isDimmed ? 0.5 : isDark ? 1.40 : 1.15;
    return c.multiplyScalar(mult);
  }, [color, isDark, isDimmed]);

  const centerY = bottomY + height * 0.5;
  const topY = bottomY + height;
  const coreRadius = Math.max(0.028, radius * 0.34);

  return (
    <group position={[0, 0, offsetZ]}>
      <mesh position={[0, centerY, 0]} renderOrder={1}>
        <cylinderGeometry args={[coreRadius * 0.82, coreRadius, Math.max(0.04, height * 0.92), 14]} />
        <meshBasicMaterial
          color={hdrCoreColor}
          toneMapped={false}
          transparent
          opacity={isDimmed ? 0.24 : 0.92}
        />
      </mesh>

      <mesh position={[0, centerY, 0]} material={gelMat} renderOrder={2}>
        <cylinderGeometry args={[radius, radius, height, segments]} />
      </mesh>

      <mesh position={[0, topY - 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}>
        <circleGeometry args={[radius * 0.98, segments]} />
        <meshBasicMaterial
          color={meniscusColor}
          toneMapped={false}
          transparent
          opacity={isDimmed ? 0.18 : 0.62}
          depthWrite={false}
        />
      </mesh>
      <mesh position={[0, topY, 0]} rotation={[Math.PI / 2, 0, 0]} renderOrder={3}>
        <torusGeometry args={[radius * 0.97, Math.max(0.008, radius * 0.055), 8, segments]} />
        <meshBasicMaterial
          color={meniscusColor}
          toneMapped={false}
          transparent
          opacity={isDimmed ? 0.22 : 0.92}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
