/**
 * PRISM ENGINE — Dynamic Global Illumination & Light Probe System.
 * Real Three.js Spherical Harmonics (SH) LightProbe + multi-bounce sky/ground
 * hemisphere fill + emissive surface indirect bounce light injection.
 * Scales seamlessly between Android ('fast') and PC ('balanced' / 'ultra').
 */

import * as THREE from 'three';
import type { GlobalIlluminationConfig, MaterialData, SceneObject } from '../../types';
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
    version: '1.0.0',
    description: 'GI dinâmico com probes SH (LightProbe), rebote céu/solo, injeção emissiva multi-rebote e controle de qualidade Android/PC.',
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

  constructor() {
    engineSystems.register(this);
  }

  attachScene(scene: THREE.Scene): void {
    if (this.rootGroup && this.rootGroup.parent === scene) return;
    if (this.rootGroup) this.rootGroup.parent?.remove(this.rootGroup);
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = '__prism_gi_root';

    this.hemiLight = new THREE.HemisphereLight(this.config.skyColor, this.config.groundColor, 0.55);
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

  applyQualityTier(tier: Exclude<QualityTier, 'auto'>): void {
    const b = QUALITY_PROFILES[tier];
    this.maxBounceLights = b.giMaxBounceLights;
    this.config.probeGridRadius = Math.min(this.config.probeGridRadius, b.giProbeCountPerAxis);
    this.dirty = true;
  }

  markDirty(): void {
    this.dirty = true;
  }

  /** Computes SH irradiance probe + indirect bounce lights from scene emissives and sky/ground colors. */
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

    const sky = new THREE.Color(this.config.skyColor);
    const ground = new THREE.Color(this.config.groundColor);
    const modeMul =
      this.config.mode === 'fast' ? 0.65
        : this.config.mode === 'balanced' ? 1.0
          : 1.25;
    const bounceGain = Math.min(2.2, 0.5 + this.config.bounceCount * 0.25) * this.config.intensity * modeMul;

    this.hemiLight.visible = true;
    this.hemiLight.color.copy(sky);
    this.hemiLight.groundColor.copy(ground);
    this.hemiLight.intensity = 0.42 * bounceGain;

    // Populate real L2 Spherical Harmonics irradiance from sky/ground gradient
    const sh = this.lightProbe.sh;
    sh.zero();
    const avgR = (sky.r + ground.r) * 0.5 * bounceGain * 0.6;
    const avgG = (sky.g + ground.g) * 0.5 * bounceGain * 0.6;
    const avgB = (sky.b + ground.b) * 0.5 * bounceGain * 0.6;
    // DC band (L0)
    sh.coefficients[0].set(avgR, avgG, avgB);
    // Vertical dipole band (L1 Y)
    sh.coefficients[1].set(
      (sky.r - ground.r) * 0.35 * bounceGain,
      (sky.g - ground.g) * 0.35 * bounceGain,
      (sky.b - ground.b) * 0.35 * bounceGain,
    );
    this.lightProbe.visible = true;
    this.lightProbe.intensity = 0.65 * bounceGain;

    // Gather emissive objects for indirect bounce light injection
    const matMap = new Map<string, MaterialData>();
    if (materials) {
      for (const m of materials) matMap.set(m.id, m);
    }
    const emissives: Array<{ obj: SceneObject; color: string; intensity: number }> = [];
    for (const o of sceneObjects) {
      if (!o.visible) continue;
      const matId = o.mesh?.materialId;
      const m = matId ? matMap.get(matId) : undefined;
      if (m?.emissive && m.emissive !== '#000000' && (m.emissiveIntensity ?? 0) > 0.2) {
        emissives.push({ obj: o, color: m.emissive, intensity: m.emissiveIntensity });
      }
    }
    emissives.sort((a, b) => b.intensity - a.intensity);

    const budget = this.config.mode === 'fast' ? Math.min(1, this.maxBounceLights) : this.maxBounceLights;
    const activeCount = Math.min(budget, emissives.length);

    while (this.bounceLights.length < activeCount) {
      const pt = new THREE.PointLight('#ffffff', 0, 26, 1.8);
      pt.castShadow = false;
      this.rootGroup.add(pt);
      this.bounceLights.push(pt);
    }

    for (let i = 0; i < this.bounceLights.length; i++) {
      const pt = this.bounceLights[i];
      if (i < activeCount) {
        const src = emissives[i];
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
    this.probeSamples = [];
    for (let z = -rad; z <= rad; z++) {
      for (let x = -rad; x <= rad; x++) {
        this.probeSamples.push({
          position: [x * sp, 2.2, z * sp],
          colorHex: `#${sky.clone().lerp(ground, 0.45).getHexString()}`,
          intensity: Math.round(bounceGain * 100) / 100,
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
