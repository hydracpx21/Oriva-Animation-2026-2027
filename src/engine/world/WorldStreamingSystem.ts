/**
 * PRISM ENGINE — Open World Streaming System.
 * Supports unlimited spatial coordinates via chunk coordinates (cx, cz),
 * hysteresis load/unload rings, priority time-budgeted queue, HLOD tiers,
 * extensible custom chunk generators, and memory budget eviction.
 */

import * as THREE from 'three';
import type { Vec3, WorldStreamingConfig } from '../../types';
import { engineSystems, QUALITY_PROFILES, type EngineSystemModule, type QualityTier } from '../systems/SystemRegistry';

export type ChunkState = 'queued' | 'active' | 'prefetched' | 'evicted';
export type ChunkLodTier = 0 | 1 | 2;

export interface WorldChunkRecord {
  key: string;
  cx: number;
  cz: number;
  centerX: number;
  centerZ: number;
  distance: number;
  state: ChunkState;
  lod: ChunkLodTier;
  memoryKb: number;
  lastTouchedAt: number;
  group: THREE.Group | null;
}

export type ChunkGeneratorFn = (
  cx: number,
  cz: number,
  config: WorldStreamingConfig,
  lod: ChunkLodTier,
) => { group: THREE.Group; memoryKb: number };

export const DEFAULT_WORLD_STREAMING_CONFIG: WorldStreamingConfig = {
  enabled: false,
  chunkSize: 48,
  activeRadius: 3,
  prefetchRadius: 4,
  lodTier1Distance: 96,
  lodTier2Distance: 170,
  maxLoadsPerFrame: 2,
  memoryBudgetMb: 128,
  seed: 1337,
  autoGenerateTerrain: true,
};

function chunkKey(cx: number, cz: number): string {
  return `${cx}:${cz}`;
}

function hash2d(x: number, z: number, seed: number): number {
  const n = Math.sin(x * 127.1 + z * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise2d(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2d(ix, iz, seed);
  const b = hash2d(ix + 1, iz, seed);
  const c = hash2d(ix, iz + 1, seed);
  const d = hash2d(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function sampleStreamingHeight(x: number, z: number, seed: number): number {
  const h1 = smoothNoise2d(x * 0.015, z * 0.015, seed) * 14;
  const h2 = smoothNoise2d(x * 0.045, z * 0.045, seed + 17) * 4.2;
  const h3 = smoothNoise2d(x * 0.11, z * 0.11, seed + 53) * 1.1;
  return h1 + h2 + h3 - 7.5;
}

function defaultProceduralChunkGenerator(
  cx: number,
  cz: number,
  cfg: WorldStreamingConfig,
  lod: ChunkLodTier,
): { group: THREE.Group; memoryKb: number } {
  const group = new THREE.Group();
  group.name = `StreamingChunk_${cx}_${cz}`;
  const size = cfg.chunkSize;
  const originX = cx * size;
  const originZ = cz * size;
  group.position.set(originX, 0, originZ);

  const segs = lod === 0 ? 18 : lod === 1 ? 10 : 5;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);
  const color = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const wx = posAttr.getX(i) + originX;
    const wz = posAttr.getZ(i) + originZ;
    const h = sampleStreamingHeight(wx, wz, cfg.seed);
    posAttr.setY(i, h);
    if (h < -1.5) color.set('#3f5146');
    else if (h < 3.5) color.set('#4c6b47');
    else if (h < 7.0) color.set('#696b59');
    else color.set('#8f949a');
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.04,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = lod === 0;
  group.add(mesh);

  const vertexBytes = posAttr.count * 32;
  const memoryKb = Math.max(8, Math.round(vertexBytes / 1024));
  return { group, memoryKb };
}

export class WorldStreamingSystem implements EngineSystemModule {
  meta = {
    id: 'worldStreaming' as const,
    label: 'Streaming de Mundo Aberto',
    category: 'world' as const,
    version: '1.0.0',
    description: 'Carregamento infinito por chunks com anéis de histerese, fila assíncrona priorizada, HLOD dinâmico e controle de memória.',
    extensible: true,
  };
  enabled = true;

  private config: WorldStreamingConfig = { ...DEFAULT_WORLD_STREAMING_CONFIG };
  private rootGroup: THREE.Group | null = null;
  private chunks = new Map<string, WorldChunkRecord>();
  private loadQueue: string[] = [];
  private generators = new Map<string, ChunkGeneratorFn>();
  private activeGeneratorId = 'procedural-terrain';
  private focusPos: Vec3 = [0, 0, 0];
  private totalLoads = 0;
  private totalEvictions = 0;

  constructor() {
    this.registerGenerator('procedural-terrain', defaultProceduralChunkGenerator);
    engineSystems.register(this);
  }

  registerGenerator(id: string, fn: ChunkGeneratorFn): void {
    this.generators.set(id, fn);
  }

  setActiveGenerator(id: string): void {
    if (this.generators.has(id)) {
      this.activeGeneratorId = id;
      this.clearChunks();
    }
  }

  attachScene(scene: THREE.Scene): void {
    if (this.rootGroup && this.rootGroup.parent === scene) return;
    if (this.rootGroup) this.rootGroup.parent?.remove(this.rootGroup);
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = '__prism_world_streaming_root';
    scene.add(this.rootGroup);
  }

  setConfig(cfg?: WorldStreamingConfig | null): void {
    const next = { ...DEFAULT_WORLD_STREAMING_CONFIG, ...(cfg ?? {}) };
    const structureChanged =
      next.chunkSize !== this.config.chunkSize ||
      next.seed !== this.config.seed ||
      next.enabled !== this.config.enabled;
    this.config = next;
    this.enabled = next.enabled;
    if (structureChanged) {
      this.clearChunks();
    }
  }

  getConfig(): WorldStreamingConfig {
    return { ...this.config };
  }

  applyQualityTier(tier: Exclude<QualityTier, 'auto'>): void {
    const b = QUALITY_PROFILES[tier];
    this.config.activeRadius = Math.min(this.config.activeRadius, b.streamingActiveRadius);
    this.config.prefetchRadius = Math.max(this.config.activeRadius + 1, this.config.prefetchRadius);
    this.config.maxLoadsPerFrame = b.streamingLoadsPerFrame;
  }

  update(focusPos: Vec3, _dt: number): void {
    this.focusPos = focusPos;
    if (!this.config.enabled || !this.config.autoGenerateTerrain || !this.rootGroup) {
      if (this.chunks.size > 0 && !this.config.enabled) this.clearChunks();
      return;
    }

    const size = Math.max(12, this.config.chunkSize);
    const centerCx = Math.floor(focusPos[0] / size);
    const centerCz = Math.floor(focusPos[2] / size);
    const actR = Math.max(1, Math.round(this.config.activeRadius));
    const preR = Math.max(actR, Math.round(this.config.prefetchRadius));
    const now = Date.now();

    const desired = new Set<string>();
    for (let dz = -preR; dz <= preR; dz++) {
      for (let dx = -preR; dx <= preR; dx++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const key = chunkKey(cx, cz);
        desired.add(key);
        const worldX = (cx + 0.5) * size;
        const worldZ = (cz + 0.5) * size;
        const dist = Math.hypot(worldX - focusPos[0], worldZ - focusPos[2]);
        const targetLod: ChunkLodTier =
          dist <= this.config.lodTier1Distance ? 0 : dist <= this.config.lodTier2Distance ? 1 : 2;

        const existing = this.chunks.get(key);
        if (existing) {
          existing.distance = dist;
          existing.lastTouchedAt = now;
          const isAct = Math.abs(dx) <= actR && Math.abs(dz) <= actR;
          existing.state = existing.group ? (isAct ? 'active' : 'prefetched') : 'queued';
          if (existing.group) {
            existing.group.visible = isAct;
            if (existing.lod !== targetLod) {
              existing.lod = targetLod;
              this.loadQueue.push(key);
            }
          }
        } else {
          this.chunks.set(key, {
            key,
            cx,
            cz,
            centerX: worldX,
            centerZ: worldZ,
            distance: dist,
            state: 'queued',
            lod: targetLod,
            memoryKb: 0,
            lastTouchedAt: now,
            group: null,
          });
          this.loadQueue.push(key);
        }
      }
    }

    // Evict chunks outside prefetch radius (hysteresis)
    for (const [key, rec] of [...this.chunks.entries()]) {
      if (!desired.has(key)) {
        this.disposeChunkRecord(rec);
        this.chunks.delete(key);
        this.totalEvictions++;
      }
    }

    // Enforce memory budget eviction
    let memKb = this.getMemoryKb();
    const budgetKb = Math.max(8, this.config.memoryBudgetMb) * 1024;
    if (memKb > budgetKb) {
      const sorted = Array.from(this.chunks.values())
        .filter((r) => r.group !== null)
        .sort((a, b) => b.distance - a.distance);
      for (const rec of sorted) {
        if (memKb <= budgetKb) break;
        memKb -= rec.memoryKb;
        this.disposeChunkRecord(rec);
        this.chunks.delete(rec.key);
        this.totalEvictions++;
      }
    }

    // Dedupe & prioritize closest chunks first
    if (this.loadQueue.length > 0) {
      const uniq = Array.from(new Set(this.loadQueue)).filter((k) => this.chunks.has(k));
      uniq.sort((a, b) => (this.chunks.get(a)!.distance - this.chunks.get(b)!.distance));
      const gen = this.generators.get(this.activeGeneratorId) ?? defaultProceduralChunkGenerator;
      const limit = Math.max(1, this.config.maxLoadsPerFrame);
      let loaded = 0;
      const remain: string[] = [];
      for (const key of uniq) {
        const rec = this.chunks.get(key);
        if (!rec) continue;
        if (loaded >= limit) {
          remain.push(key);
          continue;
        }
        if (rec.group) this.disposeChunkRecord(rec);
        const built = gen(rec.cx, rec.cz, this.config, rec.lod);
        rec.group = built.group;
        rec.memoryKb = built.memoryKb;
        rec.state = 'active';
        rec.lastTouchedAt = now;
        this.rootGroup.add(built.group);
        loaded++;
        this.totalLoads++;
      }
      this.loadQueue = remain;
    }
  }

  private getMemoryKb(): number {
    let sum = 0;
    for (const r of this.chunks.values()) sum += r.memoryKb;
    return sum;
  }

  private disposeChunkRecord(rec: WorldChunkRecord): void {
    if (!rec.group) return;
    rec.group.parent?.remove(rec.group);
    rec.group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        m.geometry?.dispose();
        if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
        else m.material?.dispose();
      }
    });
    rec.group = null;
    rec.memoryKb = 0;
    rec.state = 'evicted';
  }

  clearChunks(): void {
    for (const r of this.chunks.values()) this.disposeChunkRecord(r);
    this.chunks.clear();
    this.loadQueue = [];
  }

  getChunkList(): Array<Omit<WorldChunkRecord, 'group'>> {
    return Array.from(this.chunks.values()).map(({ group: _g, ...rest }) => rest);
  }

  getMetrics() {
    let active = 0;
    let prefetched = 0;
    for (const r of this.chunks.values()) {
      if (r.state === 'active') active++;
      else if (r.state === 'prefetched') prefetched++;
    }
    return {
      activeChunks: active,
      prefetchedChunks: prefetched,
      queuedChunks: this.loadQueue.length,
      memoryMb: Math.round((this.getMemoryKb() / 1024) * 100) / 100,
      totalLoads: this.totalLoads,
      totalEvictions: this.totalEvictions,
      chunkSize: this.config.chunkSize,
      focus: `${Math.round(this.focusPos[0])},${Math.round(this.focusPos[2])}`,
    };
  }

  reset(): void {
    this.clearChunks();
    this.totalLoads = 0;
    this.totalEvictions = 0;
  }

  dispose(): void {
    this.clearChunks();
    this.rootGroup?.parent?.remove(this.rootGroup);
    this.rootGroup = null;
  }
}

export const worldStreamingSystem = new WorldStreamingSystem();
