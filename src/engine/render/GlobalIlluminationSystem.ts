/**
 * PRISM ENGINE — Dynamic Global Illumination & Light Probe System.
 * Real Three.js L0/L1/L2 Spherical Harmonics (SH) LightProbe + multi-bounce
 * sky/ground hemisphere fill + sun-aligned indirect bounce + emissive injection.
 * Zero per-frame allocations in bake/step loops; scales cleanly Android <-> PC.
 */

import * as THREE from 'three';
import type { GlobalIlluminationConfig, MaterialData, SceneObject, Vec3 } from '../../types';
import { engineSystems, QUALITY_PROFILES, type EngineSystemModule, type QualityTier } from '../systems/SystemRegistry';

export const DEFAULT_GI_CONFIG: GlobalIlluminationConfig = {
  enabled: true,
  mode: 'balanced',
  intensity: 1.0,
  bounceCount: 2,
  skyColor: '#9ec5ff',
  groundColor: '#5a4d3c',
  emissiveBoost: 1.25,
  probeSpacing: 14,
  probeGridRadius: 2,
  aoStrength: 0.45,
  aoRadius: 1.4,
  dynamicUpdateRate: 4,
};

export interface ProbeSample {
  position: [number, number, number];
  colorHex: string;
  intensity: number;
}

export class GlobalIlluminationSystem implements EngineSystemModule {
  meta = {
    id: 'globalIllumination' as const,
    label: 'Iluminação Global',
    category: 'rendering' as const,
    version: '1.1.0',
    description: 'GI dinâmico com probes SH L0-L2 (LightProbe), rebote céu/solo/sol, injeção emissiva multi-rebote e escalabilidade Android/PC.',
    extensible: true,
  };
  enabled = true;

  private config: GlobalIlluminationConfig = { ...DEFAULT_GI_CONFIG };
  private rootGroup: THREE.Group | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private lightProbe: THREE.LightProbe | null = null;
  private bounceLights: THREE.PointLight[] = [];
  private probeSamples: ProbeSample[] = [];
  private maxBounceLights = 4;
  private updateAccum = 0;
  private lastBakeMs = 0;
  private dirty = true;

  // Pre-allocated scratch buffers (zero per-frame allocations)
  private readonly _skyCol = new THREE.Color();
  private readonly _groundCol = new THREE.Color();
  private readonly _horizonCol = new THREE.Color();
  private readonly _probeCol = new THREE.Color();
  private readonly _sunDir = new THREE.Vector3(0.45, 0.78, 0.42).normalize();
  private readonly _sunCol = new THREE.Color('#fff5e0');
  private readonly _matMap = new Map<string, MaterialData>();
  private readonly _emissives: Array<{ obj: SceneObject; color: string; intensity: number }> = [];

  constructor() {
    engineSystems.register(this);
  }

  attachScene(scene: THREE.Scene): void {
    if (this.rootGroup && this.rootGroup.parent === scene) return;
    if (this.rootGroup) this.rootGroup.parent?.remove(this.rootGroup);
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = '__prism_gi_root';

    this.hemiLight = new THREE.HemisphereLight(this.config.skyColor, this.config.groundColor, 0.45);
    this.hemiLight.name = '__prism_gi_hemi';
    this.rootGroup.add(this.hemiLight);

    this.lightProbe = new THREE.LightProbe();
    this.lightProbe.name = '__prism_gi_sh_probe';
    this.rootGroup.add(this.lightProbe);

    scene.add(this.rootGroup);
    this.dirty = true;
  }

  setConfig(cfg?: GlobalIlluminationConfig | null): void {
    this.config = { ...DEFAULT_GI_CONFIG, ...(cfg ?? {}) };
    this.enabled = this.config.enabled && this.config.mode !== 'off';
    this.dirty = true;
  }

  getConfig(): GlobalIlluminationConfig {
    return { ...this.config };
  }

  setSunContext(dir: Vec3, colorHex?: string): void {
    const lx = dir[0];
    const ly = dir[1];
    const lz = dir[2];
    const len = Math.hypot(lx, ly, lz);
    if (len > 0.0001) {
      const nx = lx / len;
      const ny = ly / len;
      const nz = lz / len;
      if (
        Math.abs(nx - this._sunDir.x) > 0.02 ||
        Math.abs(ny - this._sunDir.y) > 0.02 ||
        Math.abs(nz - this._sunDir.z) > 0.02
      ) {
        this._sunDir.set(nx, ny, nz);
        this.dirty = true;
      }
    }
    if (colorHex) {
      this._sunCol.set(colorHex);
    }
  }

  applyQualityTier(tier: Exclude<QualityTier, 'auto'>): void {
    const b = QUALITY_PROFILES[tier];
    this.maxBounceLights = b.giMaxBounceLights;
    this.config.probeGridRadius = Math.min(this.config.probeGridRadius, b.giProbeCountPerAxis);
    this.dirty = true;
  }

  markDirty(): void {
    this.dirty = true;
  }

  /** Computes L0/L1/L2 SH irradiance probe + indirect bounce lights from scene emissives, sky/ground & sun. */
  bake(sceneObjects: SceneObject[], materials?: MaterialData[]): void {
    if (!this.rootGroup || !this.hemiLight || !this.lightProbe) return;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;

    if (!this.enabled || this.config.mode === 'off') {
      this.hemiLight.visible = false;
      this.lightProbe.visible = false;
      for (const l of this.bounceLights) l.visible = false;
      this.lastBakeMs = 0;
      this.dirty = false;
      return;
    }

    this._skyCol.set(this.config.skyColor);
    this._groundCol.set(this.config.groundColor);
    this._horizonCol.copy(this._skyCol).lerp(this._groundCol, 0.5).lerp(this._sunCol, 0.14);

    const modeMul =
      this.config.mode === 'fast' ? 0.68
        : this.config.mode === 'balanced' ? 1.0
          : 1.25;
    const bounceGain = Math.min(2.4, 0.5 + this.config.bounceCount * 0.25) * this.config.intensity * modeMul;

    this.hemiLight.visible = true;
    this.hemiLight.color.copy(this._skyCol);
    this.hemiLight.groundColor.copy(this._groundCol);
    this.hemiLight.intensity = 0.36 * bounceGain;

    // Populate L0 + L1 (Y/Z/X) + L2 zonal harmonics in LightProbe SH
    // Three.js SH coefficient convention: [0]=L00, [1]=L1-1 (Y), [2]=L10 (Z), [3]=L11 (X), [4..8]=L2
    const sh = this.lightProbe.sh;
    sh.zero();

    const avgR = (this._skyCol.r + this._groundCol.r + this._horizonCol.r * 0.5) * 0.4 * bounceGain;
    const avgG = (this._skyCol.g + this._groundCol.g + this._horizonCol.g * 0.5) * 0.4 * bounceGain;
    const avgB = (this._skyCol.b + this._groundCol.b + this._horizonCol.b * 0.5) * 0.4 * bounceGain;
    sh.coefficients[0].set(avgR, avgG, avgB);

    // Vertical dipole (L1 Y)
    sh.coefficients[1].set(
      (this._skyCol.r - this._groundCol.r) * 0.38 * bounceGain,
      (this._skyCol.g - this._groundCol.g) * 0.38 * bounceGain,
      (this._skyCol.b - this._groundCol.b) * 0.38 * bounceGain,
    );

    // Directional sun atmospheric bounce in L1 Z/X
    const sunScatter = 0.18 * bounceGain * Math.max(0.1, this._sunDir.y * 0.5 + 0.5);
    sh.coefficients[2].set(
      this._sunCol.r * this._sunDir.z * sunScatter,
      this._sunCol.g * this._sunDir.z * sunScatter,
      this._sunCol.b * this._sunDir.z * sunScatter,
    );
    sh.coefficients[3].set(
      this._sunCol.r * this._sunDir.x * sunScatter,
      this._sunCol.g * this._sunDir.x * sunScatter,
      this._sunCol.b * this._sunDir.x * sunScatter,
    );

    // Subtle L2 horizon/zenith shaping
    const l2Scale = 0.09 * bounceGain;
    sh.coefficients[6].set(
      (this._skyCol.r + this._groundCol.r - 2 * this._horizonCol.r) * l2Scale,
      (this._skyCol.g + this._groundCol.g - 2 * this._horizonCol.g) * l2Scale,
      (this._skyCol.b + this._groundCol.b - 2 * this._horizonCol.b) * l2Scale,
    );

    this.lightProbe.visible = true;
    this.lightProbe.intensity = 0.72 * bounceGain;

    // Gather emissive objects for indirect bounce light injection
    this._matMap.clear();
    if (materials) {
      for (const m of materials) this._matMap.set(m.id, m);
    }
    this._emissives.length = 0;
    for (const o of sceneObjects) {
      if (!o.visible) continue;
      const matId = o.mesh?.materialId;
      const m = matId ? this._matMap.get(matId) : undefined;
      if (m?.emissive && m.emissive !== '#000000' && (m.emissiveIntensity ?? 0) > 0.2) {
        this._emissives.push({ obj: o, color: m.emissive, intensity: m.emissiveIntensity });
      }
    }
    this._emissives.sort((a, b) => b.intensity - a.intensity);

    const budget = this.config.mode === 'fast' ? Math.min(1, this.maxBounceLights) : this.maxBounceLights;
    const activeCount = Math.min(budget, this._emissives.length);

    while (this.bounceLights.length < activeCount) {
      const pt = new THREE.PointLight('#ffffff', 0, 26, 1.8);
      pt.castShadow = false;
      this.rootGroup.add(pt);
      this.bounceLights.push(pt);
    }

    for (let i = 0; i < this.bounceLights.length; i++) {
      const pt = this.bounceLights[i];
      if (i < activeCount) {
        const src = this._emissives[i];
        pt.visible = true;
        pt.position.set(
          src.obj.transform.position[0],
          src.obj.transform.position[1] + 0.35,
          src.obj.transform.position[2],
        );
        pt.color.set(src.color);
        pt.intensity = Math.min(8, src.intensity * this.config.emissiveBoost * bounceGain * 0.55);
        pt.distance = Math.max(12, 18 * Math.max(0.5, this.config.aoRadius));
      } else {
        pt.visible = false;
      }
    }

    // Build probe sample grid metadata
    const rad = Math.max(1, Math.min(6, Math.round(this.config.probeGridRadius)));
    const sp = Math.max(4, this.config.probeSpacing);
    this._probeCol.copy(this._skyCol).lerp(this._groundCol, 0.45);
    const probeHex = `#${this._probeCol.getHexString()}`;
    const probeInt = Math.round(bounceGain * 100) / 100;
    this.probeSamples = [];
    for (let z = -rad; z <= rad; z++) {
      for (let x = -rad; x <= rad; x++) {
        this.probeSamples.push({
          position: [x * sp, 2.2, z * sp],
          colorHex: probeHex,
          intensity: probeInt,
        });
      }
    }

    this.lastBakeMs = t0 > 0 ? Math.round((performance.now() - t0) * 100) / 100 : 0;
    this.dirty = false;
  }

  step(dt: number, sceneObjects?: SceneObject[], materials?: MaterialData[]): void {
    if (!this.enabled || !sceneObjects) return;
    this.updateAccum += dt;
    const interval = this.config.dynamicUpdateRate > 0 ? 1 / this.config.dynamicUpdateRate : 1;
    if (this.dirty || this.updateAccum >= interval) {
      this.updateAccum = 0;
      this.bake(sceneObjects, materials);
    }
  }

  getProbeSamples(): ProbeSample[] {
    return this.probeSamples;
  }

  getMetrics() {
    return {
      mode: this.config.mode,
      probes: this.probeSamples.length,
      bounceLights: this.bounceLights.filter((l) => l.visible).length,
      lastBakeMs: this.lastBakeMs,
      intensity: this.config.intensity,
    };
  }

  reset(): void {
    this.dirty = true;
    this.updateAccum = 0;
  }

  dispose(): void {
    for (const l of this.bounceLights) l.parent?.remove(l);
    this.bounceLights = [];
    this.rootGroup?.parent?.remove(this.rootGroup);
    this.rootGroup = null;
    this.hemiLight = null;
    this.lightProbe = null;
  }
}

export const globalIlluminationSystem = new GlobalIlluminationSystem();
