declare module 'n8ao' {
  import type * as THREE from 'three';
  import type { Pass } from 'postprocessing';

  export interface N8AOConfiguration {
    aoRadius: number;
    distanceFalloff: number;
    intensity: number;
    aoSamples: number;
    denoiseSamples: number;
    denoiseRadius: number;
    halfRes: boolean;
    color: THREE.Color;
    gammaCorrection: boolean;
    screenSpaceRadius: boolean;
    renderMode: number;
  }

  export class N8AOPostPass extends Pass {
    configuration: N8AOConfiguration;
    constructor(scene: THREE.Scene, camera: THREE.Camera, width?: number, height?: number);
    setQualityMode(mode: 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra'): void;
    setDisplayMode(mode: 'Combined' | 'AO' | 'No AO' | 'Split' | 'Split AO'): void;
  }
}
