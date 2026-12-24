import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import {
  getBrushedMetalMicroMaps,
  getCeramicMicroMaps,
  getWoodGrainMicroMaps,
} from '../scene/ProceduralMicroMaps';

export const GLB_PATHS = {
  researcher: './models/researcher.glb',
  accelPodBase: './models/accel_pod_base.glb',
  llmReactorDome: './models/llm_reactor_dome.glb',
  bigmemTower: './models/bigmem_tower.glb',
  cpuBladeRack: './models/cpu_blade_rack.glb',
  storageSilo: './models/storage_silo.glb',
  coldVault: './models/cold_vault.glb',
  ledgerOwl: './models/ledger_owl.glb',
  xunxunRabbit: './models/xunxun_rabbit.glb',
  campusTree: './models/campus_tree.glb',
  dataShuttle: './models/data_shuttle.glb',
  campusLoungeProps: './models/campus_lounge_props.glb',
  museumStanchionRing: './models/museum_stanchion_ring.glb',
  wallLabConsole: './models/wall_lab_console.glb',
  loungeSofa: './models/lounge_sofa.glb',
  courtyardLamp: './models/courtyard_lamp.glb',
} as const;

const ASH_WOOD_NAMES = new Set(['StudioPaleAsh']);

const CERAMIC_MAT_HINTS = ['Ceramic', 'Stone', 'Porcelain', 'Graphite', 'DoveSlate'];

export function preloadAllCommonsGlbs(): void {
  Object.values(GLB_PATHS).forEach((p) => {
    useGLTF.preload(p);
  });
}

export function cloneSceneWithShadows(
  source: THREE.Object3D,
  opts?: { shirtColor?: string; shuttleColor?: string; dimFactor?: number },
): THREE.Group {
  const root = source.clone(true) as THREE.Group;
  const brushedMaps = getBrushedMetalMicroMaps();
  const ceramicMaps = getCeramicMicroMaps();
  const woodMaps = getWoodGrainMicroMaps();

  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const hasVertexColor = Boolean(mesh.geometry?.attributes?.color);
      if (mesh.material) {
        const cloneMat = (m: THREE.Material) => {
          const cm = m.clone() as THREE.MeshStandardMaterial;

          if (hasVertexColor) {
            cm.vertexColors = true;
          }

          if (ASH_WOOD_NAMES.has(cm.name)) {
            cm.roughness = 0.52;
            cm.metalness = 0.04;
            cm.envMapIntensity = 0.48;
            cm.roughnessMap = woodMaps.roughnessMap;
            cm.normalMap = woodMaps.normalMap;
            cm.normalScale = new THREE.Vector2(0.14, 0.14);
          }

          if (
            opts?.shirtColor &&
            (cm.name === 'ResearcherShirt' || cm.name === 'ResearcherAccent' || cm.name === 'IdBadge')
          ) {
            cm.color = new THREE.Color(opts.shirtColor);
            if (cm.name === 'IdBadge') {
              cm.emissive = new THREE.Color(opts.shirtColor);
              cm.emissiveIntensity = 0.85;
            }
          }

          if (opts?.shuttleColor && cm.name === 'ShuttleAccent') {
            cm.color = new THREE.Color(opts.shuttleColor);
            cm.emissive = new THREE.Color(opts.shuttleColor);
            cm.emissiveIntensity = 1.35;
            cm.toneMapped = false;
          }

          if (cm.name === 'ReactorCobalt') {
            cm.emissiveIntensity = 1.85;
            cm.toneMapped = false;
          }

          if (cm.name === 'LampBulb') {
            cm.emissiveIntensity = 1.55;
            cm.toneMapped = false;
          }

          if (typeof opts?.dimFactor === 'number' && opts.dimFactor < 1) {
            cm.transparent = true;
            cm.opacity = opts.dimFactor;
          }

          if (cm.metalness >= 0.45) {
            cm.roughness = Math.min(cm.roughness, 0.28);
            cm.envMapIntensity = 1.28;
            if (!cm.normalMap) {
              cm.roughnessMap = brushedMaps.roughnessMap;
              cm.normalMap = brushedMaps.normalMap;
              cm.normalScale = new THREE.Vector2(0.12, 0.12);
            }
          } else if (!ASH_WOOD_NAMES.has(cm.name)) {
            cm.envMapIntensity = 0.45;
            if (!cm.normalMap && CERAMIC_MAT_HINTS.some((hint) => cm.name.includes(hint))) {
              cm.roughnessMap = ceramicMaps.roughnessMap;
              cm.normalMap = ceramicMaps.normalMap;
              cm.normalScale = new THREE.Vector2(0.08, 0.08);
            }
          }

          return cm;
        };
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map(cloneMat);
        } else {
          mesh.material = cloneMat(mesh.material);
        }
      }
    }
  });
  return root;
}
