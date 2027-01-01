/**
 * PRISM ENGINE — GPU-Instanced Vegetation System.
 * Uses Three.js InstancedMesh with:
 * - Extensible procedural species registry (grass, shrub, conifer, broadleaf, fern, rock)
 * - Terrain height/slope/biome scattering (unlimited layers & count)
 * - Real-time wind sway vertex shader via onBeforeCompile (full PBR lighting preserved)
 * - Interactive bend around player/focus position
 * - Per-instance color tint & scale variation
 * - Android/PC density scaling and draw distance culling
 */

import * as THREE from 'three';
import type { SceneObject, Vec3, VegetationLayerConfig, VegetationSpeciesKind } from '../../types';
import { sampleTerrainHeight, sampleTerrainNormal } from '../terrain/TerrainSystem';
import { engineSystems, QUALITY_PROFILES, type EngineSystemModule, type QualityTier } from '../systems/SystemRegistry';

function seededRand(seed: number): () => number {
  let s = (Math.floor(seed) | 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function mergeGeometriesSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  for (const g of geos) {
    const nonIdx = g.index ? g.toNonIndexed() : g;
    totalVerts += nonIdx.attributes.position.count;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (const g of geos) {
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    const p = nonIdx.attributes.position.array as Float32Array;
    const n = nonIdx.attributes.normal.array as Float32Array;
    positions.set(p, offset);
    normals.set(n, offset);
    offset += p.length;
    if (g.index) nonIdx.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return out;
}

function buildSpeciesGeometry(species: VegetationSpeciesKind): THREE.BufferGeometry {
  switch (species) {
    case 'grass': {
      const blades: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 3; i++) {
        const g = new THREE.ConeGeometry(0.06, 0.72 + (i % 2) * 0.22, 4, 2);
        g.translate(0, 0.36, 0);
        g.rotateY((i * Math.PI * 2) / 3);
        g.rotateZ((i - 1) * 0.14);
        blades.push(g);
      }
      const merged = mergeGeometriesSimple(blades);
      blades.forEach((b) => b.dispose());
      return merged;
    }
    case 'fern': {
      const fronds: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 5; i++) {
        const g = new THREE.BoxGeometry(0.18, 0.04, 0.95, 1, 1, 2);
        g.translate(0, 0.28, 0.42);
        g.rotateX(-0.32);
        g.rotateY((i * Math.PI * 2) / 5);
        fronds.push(g);
      }
      const merged = mergeGeometriesSimple(fronds);
      fronds.forEach((b) => b.dispose());
      return merged;
    }
    case 'shrub': {
      const parts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 3; i++) {
        const g = new THREE.DodecahedronGeometry(0.45 + (i === 0 ? 0.18 : 0), 0);
        g.translate((i - 1) * 0.32, 0.42 + (i === 0 ? 0.15 : 0), i === 2 ? 0.2 : -0.1);
        parts.push(g);
      }
      const merged = mergeGeometriesSimple(parts);
      parts.forEach((b) => b.dispose());
      return merged;
    }
    case 'conifer': {
      const trunk = new THREE.CylinderGeometry(0.12, 0.22, 1.4, 6);
      trunk.translate(0, 0.7, 0);
      const t1 = new THREE.ConeGeometry(1.15, 2.2, 7);
      t1.translate(0, 2.1, 0);
      const t2 = new THREE.ConeGeometry(0.86, 1.9, 7);
      t2.translate(0, 3.25, 0);
      const t3 = new THREE.ConeGeometry(0.56, 1.5, 7);
      t3.translate(0, 4.2, 0);
      const merged = mergeGeometriesSimple([trunk, t1, t2, t3]);
      [trunk, t1, t2, t3].forEach((b) => b.dispose());
      return merged;
    }
    case 'broadleaf': {
      const trunk = new THREE.CylinderGeometry(0.18, 0.28, 2.1, 7);
      trunk.translate(0, 1.05, 0);
      const c1 = new THREE.DodecahedronGeometry(1.25, 1);
      c1.translate(0, 2.8, 0);
      const c2 = new THREE.DodecahedronGeometry(0.9, 0);
      c2.translate(0.75, 2.55, 0.4);
      const c3 = new THREE.DodecahedronGeometry(0.85, 0);
      c3.translate(-0.7, 2.65, -0.35);
      const merged = mergeGeometriesSimple([trunk, c1, c2, c3]);
      [trunk, c1, c2, c3].forEach((b) => b.dispose());
      return merged;
    }
    case 'rock': {
      const rock = new THREE.DodecahedronGeometry(0.62, 0);
      rock.scale(1.25, 0.78, 1.05);
      rock.translate(0, 0.28, 0);
      return rock;
    }
  }
}

export function createDefaultVegetationLayer(
  id: string,
  species: VegetationSpeciesKind = 'grass',
  name?: string,
): VegetationLayerConfig {
  const presets: Record<VegetationSpeciesKind, Partial<VegetationLayerConfig>> = {
    grass: { name: 'Grama', count: 600, areaSize: 70, minScale: 0.7, maxScale: 1.45, baseColor: '#2f6d31', tipColor: '#76c453', windStrength: 0.22, windSpeed: 1.9 },
    fern: { name: 'Samambaias', count: 160, areaSize: 60, minScale: 0.8, maxScale: 1.4, baseColor: '#21572d', tipColor: '#4fa84b', windStrength: 0.16, windSpeed: 1.5 },
    shrub: { name: 'Arbustos', count: 90, areaSize: 80, minScale: 0.8, maxScale: 1.5, baseColor: '#29512d', tipColor: '#568d3e', windStrength: 0.08, windSpeed: 1.2 },
    conifer: { name: 'Pinheiros', count: 48, areaSize: 100, minScale: 0.8, maxScale: 1.55, baseColor: '#1f442a', tipColor: '#356c3b', windStrength: 0.06, windSpeed: 0.9 },
    broadleaf: { name: 'Árvores', count: 36, areaSize: 100, minScale: 0.85, maxScale: 1.45, baseColor: '#2f5e2c', tipColor: '#6da33f', windStrength: 0.07, windSpeed: 1.0 },
    rock: { name: 'Rochas', count: 40, areaSize: 90, minScale: 0.65, maxScale: 2.1, baseColor: '#5e6268', tipColor: '#8d9299', windStrength: 0.0, windSpeed: 0.0 },
  };
  const p = presets[species];
  return {
    id,
    name: name ?? p.name ?? 'Vegetação',
    species,
    enabled: true,
    seed: Math.floor(Math.random() * 9000) + 100,
    count: p.count ?? 100,
    areaSize: p.areaSize ?? 80,
    center: [0, 0],
    minScale: p.minScale ?? 0.8,
    maxScale: p.maxScale ?? 1.4,
    maxSlopeDeg: species === 'rock' ? 65 : 42,
    minHeight: -50,
    maxHeight: 200,
    baseColor: p.baseColor ?? '#2f6d31',
    tipColor: p.tipColor ?? '#76c453',
    windStrength: p.windStrength ?? 0.14,
    windSpeed: p.windSpeed ?? 1.4,
    lodDistance: 140,
    alignToSlope: species === 'grass' || species === 'fern',
    castShadow: species === 'conifer' || species === 'broadleaf' || species === 'rock',
  };
}

interface VegetationLayerEntry {
  config: VegetationLayerConfig;
  mesh: THREE.InstancedMesh;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  uniforms: {
    uTime: { value: number };
    uWindStrength: { value: number };
    uWindSpeed: { value: number };
    uPlayerPos: { value: THREE.Vector3 };
  };
  signature: string;
  instanceCount: number;
}

export class VegetationSystem implements EngineSystemModule {
  meta = {
    id: 'vegetation' as const,
    label: 'Vegetação',
    category: 'world' as const,
    version: '1.0.0',
    description: 'Foliagem GPU-instanced extensível com vento procedural em shader, flexão por proximidade do jogador, LOD e espalhamento por terreno.',
    extensible: true,
  };
  enabled = true;

  private rootGroup: THREE.Group | null = null;
  private entries = new Map<string, VegetationLayerEntry>();
  private customSpecies = new Map<string, () => THREE.BufferGeometry>();
  private timeSec = 0;
  private densityScale = 1.0;
  private maxDrawDistance = 140;
  private shadowsAllowed = true;
  private playerPos = new THREE.Vector3(0, 0, 0);

  constructor() {
    engineSystems.register(this);
  }

  registerSpecies(id: string, builder: () => THREE.BufferGeometry): void {
    this.customSpecies.set(id, builder);
  }

  applyQualityTier(tier: Exclude<QualityTier, 'auto'>): void {
    const b = QUALITY_PROFILES[tier];
    this.densityScale = b.vegetationDensityScale;
    this.maxDrawDistance = b.vegetationDrawDistance;
    this.shadowsAllowed = tier !== 'android-low';
    for (const e of this.entries.values()) {
      e.mesh.castShadow = this.shadowsAllowed && e.config.castShadow;
    }
  }

  attachScene(scene: THREE.Scene): void {
    if (this.rootGroup && this.rootGroup.parent === scene) return;
    if (this.rootGroup) this.rootGroup.parent?.remove(this.rootGroup);
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = '__prism_vegetation_root';
    scene.add(this.rootGroup);
    for (const e of this.entries.values()) this.rootGroup.add(e.mesh);
  }

  setPlayerFocus(pos: Vec3): void {
    this.playerPos.set(pos[0], pos[1], pos[2]);
  }

  syncLayers(layers: VegetationLayerConfig[] | undefined, sceneObjects: SceneObject[]): void {
    const list = layers ?? [];
    const seen = new Set<string>();
    const terrains = sceneObjects.filter((o) => o.visible && o.kind === 'terrain' && o.terrain);

    const _mat4 = new THREE.Matrix4();
    const _quat = new THREE.Quaternion();
    const _euler = new THREE.Euler();
    const _pos = new THREE.Vector3();
    const _scale = new THREE.Vector3();
    const _up = new THREE.Vector3(0, 1, 0);
    const _nrm = new THREE.Vector3();
    const _c1 = new THREE.Color();
    const _c2 = new THREE.Color();
    const _outCol = new THREE.Color();

    for (const cfg of list) {
      seen.add(cfg.id);
      const effCount = Math.max(1, Math.round(cfg.count * this.densityScale));
      const sig = `${cfg.species}:${cfg.seed}:${effCount}:${cfg.areaSize}:${cfg.center.join(',')}:${cfg.minScale}:${cfg.maxScale}:${cfg.maxSlopeDeg}:${cfg.baseColor}:${cfg.tipColor}:${terrains.length}`;
      const existing = this.entries.get(cfg.id);

      if (existing && existing.signature === sig) {
        existing.config = cfg;
        existing.mesh.visible = this.enabled && cfg.enabled;
        existing.uniforms.uWindStrength.value = cfg.windStrength;
        existing.uniforms.uWindSpeed.value = cfg.windSpeed;
        existing.mesh.castShadow = this.shadowsAllowed && cfg.castShadow;
        continue;
      }

      if (existing) this.disposeEntry(existing);

      const builder = this.customSpecies.get(cfg.species);
      const geometry = builder ? builder() : buildSpeciesGeometry(cfg.species);
      const uniforms = {
        uTime: { value: this.timeSec },
        uWindStrength: { value: cfg.windStrength },
        uWindSpeed: { value: cfg.windSpeed },
        uPlayerPos: { value: this.playerPos },
      };

      const isThinFoliage = cfg.species === 'grass' || cfg.species === 'fern';
      const material = new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: cfg.species === 'rock' ? 0.92 : 0.78,
        metalness: cfg.species === 'rock' ? 0.08 : 0.02,
        side: isThinFoliage ? THREE.DoubleSide : THREE.FrontSide,
        shadowSide: THREE.FrontSide,
      });

      if (cfg.windStrength > 0.001) {
        material.onBeforeCompile = (shader) => {
          shader.uniforms.uTime = uniforms.uTime;
          shader.uniforms.uWindStrength = uniforms.uWindStrength;
          shader.uniforms.uWindSpeed = uniforms.uWindSpeed;
          shader.uniforms.uPlayerPos = uniforms.uPlayerPos;
          shader.vertexShader = shader.vertexShader
            .replace(
              '#include <common>',
              `#include <common>
              uniform float uTime;
              uniform float uWindStrength;
              uniform float uWindSpeed;
              uniform vec3 uPlayerPos;`,
            )
            .replace(
              '#include <begin_vertex>',
              `#include <begin_vertex>
              float hFactor = clamp(position.y * 0.65, 0.0, 2.2);
              vec4 instOrigin = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
              float sway = sin(uTime * uWindSpeed + instOrigin.x * 0.35 + instOrigin.z * 0.27) * uWindStrength * hFactor;
              transformed.x += sway;
              transformed.z += cos(uTime * uWindSpeed * 0.8 + instOrigin.z * 0.4) * uWindStrength * 0.55 * hFactor;
              vec2 toPlayer = instOrigin.xz - uPlayerPos.xz;
              float pDist = length(toPlayer);
              if (pDist < 2.2 && pDist > 0.01) {
                float bend = (1.0 - pDist / 2.2) * 0.65 * hFactor;
                transformed.xz += normalize(toPlayer) * bend;
              }`,
            );
        };
      }

      const mesh = new THREE.InstancedMesh(geometry, material, effCount);
      mesh.name = `Vegetation_${cfg.name}`;
      mesh.castShadow = this.shadowsAllowed && cfg.castShadow;
      mesh.receiveShadow = true;
      mesh.visible = this.enabled && cfg.enabled;

      const rng = seededRand(cfg.seed);
      const minNormalY = Math.cos((cfg.maxSlopeDeg * Math.PI) / 180);
      _c1.set(cfg.baseColor);
      _c2.set(cfg.tipColor);

      let placed = 0;
      let attempts = 0;
      const maxAttempts = effCount * 4;
      while (placed < effCount && attempts++ < maxAttempts) {
        const wx = cfg.center[0] + (rng() - 0.5) * cfg.areaSize;
        const wz = cfg.center[1] + (rng() - 0.5) * cfg.areaSize;
        let wy = 0;
        let ny = 1;
        let nx = 0;
        let nz = 0;
        if (terrains.length > 0) {
          let bestH: number | null = null;
          for (const t of terrains) {
            const h = sampleTerrainHeight(t.terrain!, t.transform, wx, wz);
            if (h !== null && (bestH === null || h > bestH)) {
              bestH = h;
              const sn = sampleTerrainNormal(t.terrain!, t.transform, wx, wz);
              nx = sn[0]; ny = sn[1]; nz = sn[2];
            }
          }
          if (bestH !== null) wy = bestH;
        }
        if (ny < minNormalY || wy < cfg.minHeight || wy > cfg.maxHeight) continue;

        const sc = cfg.minScale + rng() * Math.max(0.01, cfg.maxScale - cfg.minScale);
        _pos.set(wx, wy, wz);
        _scale.set(sc * (0.9 + rng() * 0.2), sc * (0.9 + rng() * 0.24), sc * (0.9 + rng() * 0.2));
        if (cfg.alignToSlope) {
          _nrm.set(nx, ny, nz).normalize();
          _quat.setFromUnitVectors(_up, _nrm);
          const yawQ = new THREE.Quaternion().setFromAxisAngle(_up, rng() * Math.PI * 2);
          _quat.multiply(yawQ);
        } else {
          _euler.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
          _quat.setFromEuler(_euler);
        }
        _mat4.compose(_pos, _quat, _scale);
        mesh.setMatrixAt(placed, _mat4);
        _outCol.copy(_c1).lerp(_c2, rng());
        mesh.setColorAt(placed, _outCol);
        placed++;
      }

      mesh.count = placed;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();

      const entry: VegetationLayerEntry = { config: cfg, mesh, geometry, material, uniforms, signature: sig, instanceCount: placed };
      this.entries.set(cfg.id, entry);
      this.rootGroup?.add(mesh);
    }

    for (const [id, entry] of [...this.entries.entries()]) {
      if (!seen.has(id)) {
        this.disposeEntry(entry);
        this.entries.delete(id);
      }
    }
  }

  step(dt: number, cameraPos?: Vec3): void {
    if (!this.enabled) return;
    this.timeSec += dt;
    for (const e of this.entries.values()) {
      e.uniforms.uTime.value = this.timeSec;
      let vis = e.config.enabled;
      if (vis && cameraPos) {
        const d = Math.hypot(e.config.center[0] - cameraPos[0], e.config.center[1] - cameraPos[2]);
        const maxD = Math.min(this.maxDrawDistance, e.config.lodDistance) + e.config.areaSize * 0.7;
        vis = d <= maxD;
      }
      e.mesh.visible = vis;
    }
  }

  private disposeEntry(e: VegetationLayerEntry): void {
    e.mesh.parent?.remove(e.mesh);
    e.geometry.dispose();
    e.material.dispose();
  }

  getMetrics() {
    let totalInstances = 0;
    for (const e of this.entries.values()) totalInstances += e.instanceCount;
    return {
      layers: this.entries.size,
      totalInstances,
      densityScale: this.densityScale,
      maxDrawDistance: this.maxDrawDistance,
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

export const vegetationSystem = new VegetationSystem();
