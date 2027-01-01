/**
 * PRISM ENGINE — Water 3D System.
 * Real GLSL Gerstner multi-wave shader with Fresnel reflection, depth-based
 * absorption tint, crest foam, procedural underwater caustics, arbitrary wave
 * layers, and exact CPU height/normal sampling for buoyancy physics.
 */

import * as THREE from 'three';
import type { Vec3, WaterVolumeConfig, WaterWaveLayer } from '../../types';
import { engineSystems, QUALITY_PROFILES, type EngineSystemModule, type QualityTier } from '../systems/SystemRegistry';

const MAX_SHADER_WAVES = 8;

const WATER_VERT = /* glsl */ `
uniform float uTime;
uniform int uWaveCount;
uniform vec4 uWaveDirAmp[${MAX_SHADER_WAVES}]; // xy=dir, z=amplitude, w=steepness
uniform vec2 uWaveLenSpd[${MAX_SHADER_WAVES}]; // x=wavelength, y=speed

varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vWaveHeight;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec3 pos = position;
  vec3 tangent = vec3(1.0, 0.0, 0.0);
  vec3 binormal = vec3(0.0, 0.0, 1.0);
  float dispY = 0.0;

  for (int i = 0; i < ${MAX_SHADER_WAVES}; i++) {
    if (i >= uWaveCount) break;
    vec2 d = normalize(uWaveDirAmp[i].xy);
    float amp = uWaveDirAmp[i].z;
    float steep = uWaveDirAmp[i].w;
    float wl = max(0.25, uWaveLenSpd[i].x);
    float spd = uWaveLenSpd[i].y;

    float k = 6.2831853 / wl;
    float c = sqrt(9.81 / k) * spd;
    float f = k * (dot(d, position.xz) - c * uTime);
    float sinF = sin(f);
    float cosF = cos(f);
    float q = steep / max(0.001, k * amp * float(uWaveCount));
    q = clamp(q, 0.0, 0.65);

    pos.x += d.x * (q * amp * cosF);
    pos.z += d.y * (q * amp * cosF);
    pos.y += amp * sinF;
    dispY += amp * sinF;

    tangent += vec3(
      -d.x * d.x * (q * sinF),
      d.x * (k * amp * cosF),
      -d.x * d.y * (q * sinF)
    );
    binormal += vec3(
      -d.x * d.y * (q * sinF),
      d.y * (k * amp * cosF),
      -d.y * d.y * (q * sinF)
    );
  }

  vec3 nLocal = normalize(cross(binormal, tangent));
  vec4 worldPos = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPos.xyz;
  vNormalW = normalize(mat3(modelMatrix) * nLocal);
  vWaveHeight = dispY;

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const WATER_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uShallowColor;
uniform vec3 uDeepColor;
uniform vec3 uFoamColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uClarity;
uniform float uOpacity;
uniform float uReflectivity;
uniform float uCaustics;

varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vWaveHeight;
varying vec2 vUv;

float causticPattern(vec2 p, float t) {
  float c1 = sin(p.x * 1.4 + t * 0.9) * cos(p.y * 1.3 - t * 0.7);
  float c2 = sin((p.x + p.y) * 1.9 - t * 1.1) * cos((p.x - p.y) * 1.6 + t * 0.8);
  return pow(max(0.0, 0.5 + 0.5 * (c1 + c2) * 0.5), 3.0);
}

void main() {
  vec3 N = normalize(vNormalW);
  // Subtle micro-ripple detail normal
  float rx = sin(vWorldPos.x * 2.7 + uTime * 1.7) * 0.04;
  float rz = cos(vWorldPos.z * 2.4 - uTime * 1.4) * 0.04;
  N = normalize(N + vec3(rx, 0.0, rz));

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);

  float ndotv = max(0.0, dot(N, V));
  float fresnel = pow(1.0 - ndotv, 4.0);

  // Depth/height absorption tint
  float depthMix = clamp(0.5 - vWaveHeight * 0.65 - (1.0 - uClarity) * 0.2, 0.0, 1.0);
  vec3 baseCol = mix(uShallowColor, uDeepColor, depthMix);

  // Underwater caustics shimmer
  float caust = causticPattern(vWorldPos.xz * 0.65, uTime) * uCaustics * (1.0 - depthMix * 0.6);
  baseCol += vec3(0.45, 0.85, 0.95) * caust * 0.35;

  // Sky reflection tint
  vec3 skyCol = mix(vec3(0.28, 0.45, 0.68), vec3(0.75, 0.88, 1.0), clamp(reflect(-V, N).y, 0.0, 1.0));
  vec3 color = mix(baseCol, skyCol, fresnel * uReflectivity);

  // Crisp sun specular highlight
  float spec = pow(max(0.0, dot(N, H)), 140.0) * 1.65;
  color += uSunColor * spec;

  // Wave crest foam + shoreline ring foam
  float crestFoam = smoothstep(0.18, 0.48, vWaveHeight);
  float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float shoreFoam = (1.0 - smoothstep(0.0, 0.055, edgeDist)) * 0.55;
  float foam = clamp(crestFoam + shoreFoam, 0.0, 1.0);
  color = mix(color, uFoamColor, foam * 0.65);

  float alpha = clamp(uOpacity + fresnel * 0.22 + foam * 0.15, 0.18, 0.97);
  gl_FragColor = vec4(color, alpha);
}
`;

export function createDefaultWaterVolume(id: string, name = 'Oceano 3D'): WaterVolumeConfig {
  return {
    id,
    name,
    enabled: true,
    center: [0, -0.4, 0],
    width: 120,
    depth: 120,
    shallowColor: '#1ca3b8',
    deepColor: '#0b2545',
    foamColor: '#e8f7ff',
    clarity: 0.68,
    opacity: 0.82,
    reflectivity: 0.72,
    causticsIntensity: 0.55,
    buoyancyDensity: 1.05,
    waveLayers: [
      { id: 'w1', directionDeg: 22, amplitude: 0.28, wavelength: 14, speed: 1.0, steepness: 0.36 },
      { id: 'w2', directionDeg: 118, amplitude: 0.14, wavelength: 7.5, speed: 1.25, steepness: 0.28 },
      { id: 'w3', directionDeg: -42, amplitude: 0.08, wavelength: 4.2, speed: 1.45, steepness: 0.2 },
    ],
  };
}

interface WaterMeshEntry {
  config: WaterVolumeConfig;
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  geometry: THREE.PlaneGeometry;
}

export class WaterSystem implements EngineSystemModule {
  meta = {
    id: 'water' as const,
    label: 'Água 3D',
    category: 'rendering' as const,
    version: '1.0.0',
    description: 'Ondas Gerstner multi-camada, Fresnel, espuma de crista/costa, cáusticas procedurais e física de flutuabilidade.',
    extensible: true,
  };
  enabled = true;

  private rootGroup: THREE.Group | null = null;
  private entries = new Map<string, WaterMeshEntry>();
  private timeSec = 0;
  private segments = 72;
  private sunDir = new THREE.Vector3(0.45, 0.78, 0.42).normalize();
  private sunColor = new THREE.Color('#fff5e0');

  constructor() {
    engineSystems.register(this);
  }

  applyQualityTier(tier: Exclude<QualityTier, 'auto'>): void {
    const nextSegs = QUALITY_PROFILES[tier].waterSegments;
    if (nextSegs !== this.segments) {
      this.segments = nextSegs;
      const snapshot = Array.from(this.entries.values()).map((e) => e.config);
      this.syncVolumes(snapshot);
    }
  }

  attachScene(scene: THREE.Scene): void {
    if (this.rootGroup && this.rootGroup.parent === scene) return;
    if (this.rootGroup) this.rootGroup.parent?.remove(this.rootGroup);
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = '__prism_water_system_root';
    scene.add(this.rootGroup);
    for (const e of this.entries.values()) {
      this.rootGroup.add(e.mesh);
    }
  }

  setSun(dir: Vec3, colorHex?: string): void {
    this.sunDir.set(dir[0], dir[1], dir[2]).normalize();
    if (colorHex) this.sunColor.set(colorHex);
    for (const e of this.entries.values()) {
      e.material.uniforms.uSunDir.value.copy(this.sunDir);
      e.material.uniforms.uSunColor.value.copy(this.sunColor);
    }
  }

  syncVolumes(volumes?: WaterVolumeConfig[] | null): void {
    const list = volumes ?? [];
    const seen = new Set<string>();

    for (const cfg of list) {
      seen.add(cfg.id);
      const existing = this.entries.get(cfg.id);
      const needRebuild =
        !existing ||
        existing.geometry.parameters.width !== cfg.width ||
        existing.geometry.parameters.height !== cfg.depth ||
        existing.geometry.parameters.widthSegments !== this.segments;

      if (needRebuild) {
        if (existing) this.disposeEntry(existing);
        const geo = new THREE.PlaneGeometry(Math.max(4, cfg.width), Math.max(4, cfg.depth), this.segments, this.segments);
        geo.rotateX(-Math.PI / 2);

        const dirAmpArr: THREE.Vector4[] = [];
        const lenSpdArr: THREE.Vector2[] = [];
        for (let i = 0; i < MAX_SHADER_WAVES; i++) {
          dirAmpArr.push(new THREE.Vector4(1, 0, 0, 0));
          lenSpdArr.push(new THREE.Vector2(8, 1));
        }

        const mat = new THREE.ShaderMaterial({
          vertexShader: WATER_VERT,
          fragmentShader: WATER_FRAG,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          uniforms: {
            uTime: { value: this.timeSec },
            uWaveCount: { value: 0 },
            uWaveDirAmp: { value: dirAmpArr },
            uWaveLenSpd: { value: lenSpdArr },
            uShallowColor: { value: new THREE.Color(cfg.shallowColor) },
            uDeepColor: { value: new THREE.Color(cfg.deepColor) },
            uFoamColor: { value: new THREE.Color(cfg.foamColor) },
            uSunDir: { value: this.sunDir.clone() },
            uSunColor: { value: this.sunColor.clone() },
            uClarity: { value: cfg.clarity },
            uOpacity: { value: cfg.opacity },
            uReflectivity: { value: cfg.reflectivity },
            uCaustics: { value: cfg.causticsIntensity },
          },
        });

        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = `Water3D_${cfg.name}`;
        mesh.renderOrder = 4;
        const entry: WaterMeshEntry = { config: cfg, mesh, material: mat, geometry: geo };
        this.applyConfigToUniforms(entry, cfg);
        this.entries.set(cfg.id, entry);
        this.rootGroup?.add(mesh);
      } else if (existing) {
        existing.config = cfg;
        this.applyConfigToUniforms(existing, cfg);
      }
    }

    for (const [id, entry] of [...this.entries.entries()]) {
      if (!seen.has(id)) {
        this.disposeEntry(entry);
        this.entries.delete(id);
      }
    }
  }

  private applyConfigToUniforms(entry: WaterMeshEntry, cfg: WaterVolumeConfig): void {
    entry.mesh.visible = this.enabled && cfg.enabled;
    entry.mesh.position.set(cfg.center[0], cfg.center[1], cfg.center[2]);
    const u = entry.material.uniforms;
    u.uShallowColor.value.set(cfg.shallowColor);
    u.uDeepColor.value.set(cfg.deepColor);
    u.uFoamColor.value.set(cfg.foamColor);
    u.uClarity.value = cfg.clarity;
    u.uOpacity.value = cfg.opacity;
    u.uReflectivity.value = cfg.reflectivity;
    u.uCaustics.value = cfg.causticsIntensity;

    const layers: WaterWaveLayer[] = cfg.waveLayers.slice(0, MAX_SHADER_WAVES);
    u.uWaveCount.value = layers.length;
    for (let i = 0; i < layers.length; i++) {
      const w = layers[i];
      const rad = (w.directionDeg * Math.PI) / 180;
      u.uWaveDirAmp.value[i].set(Math.cos(rad), Math.sin(rad), w.amplitude, w.steepness);
      u.uWaveLenSpd.value[i].set(Math.max(0.25, w.wavelength), w.speed);
    }
  }

  step(dt: number): void {
    if (!this.enabled) return;
    this.timeSec += dt;
    for (const e of this.entries.values()) {
      e.mesh.visible = e.config.enabled;
      e.material.uniforms.uTime.value = this.timeSec;
    }
  }

  /** Exact CPU Gerstner height sampling for buoyancy physics & PRISM Script queries. */
  sampleHeightAt(x: number, z: number, timeOverride?: number): number | null {
    const t = timeOverride ?? this.timeSec;
    let best: number | null = null;
    for (const e of this.entries.values()) {
      const c = e.config;
      if (!c.enabled) continue;
      if (Math.abs(x - c.center[0]) > c.width * 0.5 || Math.abs(z - c.center[2]) > c.depth * 0.5) continue;
      const lx = x - c.center[0];
      const lz = z - c.center[2];
      let y = c.center[1];
      for (const w of c.waveLayers) {
        const rad = (w.directionDeg * Math.PI) / 180;
        const dx = Math.cos(rad);
        const dz = Math.sin(rad);
        const k = (Math.PI * 2) / Math.max(0.25, w.wavelength);
        const speed = Math.sqrt(9.81 / k) * w.speed;
        const phase = k * (dx * lx + dz * lz - speed * t);
        y += w.amplitude * Math.sin(phase);
      }
      if (best === null || y > best) best = y;
    }
    return best;
  }

  sampleNormalAt(x: number, z: number): Vec3 {
    const eps = 0.25;
    const hL = this.sampleHeightAt(x - eps, z) ?? 0;
    const hR = this.sampleHeightAt(x + eps, z) ?? 0;
    const hD = this.sampleHeightAt(x, z - eps) ?? 0;
    const hU = this.sampleHeightAt(x, z + eps) ?? 0;
    const nx = hL - hR;
    const ny = 2 * eps;
    const nz = hD - hU;
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  }

  /** Computes upward buoyant force deltaY for a floating body at `pos`. */
  computeBuoyancyForce(pos: Vec3, bodyRadius = 0.5, density = 0.65): number {
    const surf = this.sampleHeightAt(pos[0], pos[2]);
    if (surf === null) return 0;
    const submerged = surf - (pos[1] - bodyRadius);
    if (submerged <= 0) return 0;
    const ratio = Math.min(1, submerged / Math.max(0.1, bodyRadius * 2));
    return ratio * 9.81 * (1.05 / Math.max(0.1, density));
  }

  private disposeEntry(e: WaterMeshEntry): void {
    e.mesh.parent?.remove(e.mesh);
    e.geometry.dispose();
    e.material.dispose();
  }

  getMetrics() {
    let totalWaves = 0;
    for (const e of this.entries.values()) totalWaves += e.config.waveLayers.length;
    return {
      volumes: this.entries.size,
      totalWaves,
      meshSegments: this.segments,
      timeSec: Math.round(this.timeSec * 10) / 10,
    };
  }

  reset(): void {
    this.timeSec = 0;
  }

  dispose(): void {
    for (const e of this.entries.values()) this.disposeEntry(e);
    this.entries.clear();
    this.rootGroup?.parent?.remove(this.rootGroup);
    this.rootGroup = null;
  }
}

export const waterSystem = new WaterSystem();
