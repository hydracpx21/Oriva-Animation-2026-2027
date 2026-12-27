import * as THREE from 'three';
import type { TerrainData, Transform } from '../../types';

function hash2d(ix: number, iz: number, seed: number): number {
  let n = ix * 374761393 + iz * 668265263 + seed * 1442695041;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash2d(ix, iz, seed);
  const b = hash2d(ix + 1, iz, seed);
  const c = hash2d(ix, iz + 1, seed);
  const d = hash2d(ix + 1, iz + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, z: number, data: Pick<TerrainData, 'seed' | 'noiseScale' | 'octaves' | 'persistence' | 'lacunarity'>): number {
  let total = 0;
  let amplitude = 1;
  let frequency = Math.max(0.005, data.noiseScale);
  let maxAmp = 0;
  const octaves = Math.max(1, Math.min(8, Math.round(data.octaves)));
  for (let i = 0; i < octaves; i++) {
    total += smoothNoise(x * frequency, z * frequency, data.seed + i * 31) * amplitude;
    maxAmp += amplitude;
    amplitude *= data.persistence;
    frequency *= data.lacunarity;
  }
  return maxAmp > 0 ? total / maxAmp : 0;
}

export function generateTerrainHeights(data: Omit<TerrainData, 'heights'>): number[] {
  const cols = Math.max(2, Math.floor(data.segmentsX) + 1);
  const rows = Math.max(2, Math.floor(data.segmentsZ) + 1);
  const heights = new Array<number>(cols * rows);
  for (let iz = 0; iz < rows; iz++) {
    const wz = (iz / (rows - 1) - 0.5) * data.depth;
    for (let ix = 0; ix < cols; ix++) {
      const wx = (ix / (cols - 1) - 0.5) * data.width;
      const n = fbm(wx, wz, data);
      const shaped = Math.pow(Math.max(0, n), 1.35) * data.maxHeight;
      heights[iz * cols + ix] = Number.isFinite(shaped) ? shaped : 0;
    }
  }
  return heights;
}

export function createDefaultTerrainData(opts: Partial<Omit<TerrainData, 'heights'>> = {}): TerrainData {
  const base: Omit<TerrainData, 'heights'> = {
    width: opts.width ?? 40,
    depth: opts.depth ?? 40,
    segmentsX: opts.segmentsX ?? 64,
    segmentsZ: opts.segmentsZ ?? 64,
    maxHeight: opts.maxHeight ?? 6,
    seed: opts.seed ?? 42,
    noiseScale: opts.noiseScale ?? 0.08,
    octaves: opts.octaves ?? 4,
    persistence: opts.persistence ?? 0.5,
    lacunarity: opts.lacunarity ?? 2.05,
    waterLevel: opts.waterLevel ?? 0.65,
    colors: opts.colors ?? {
      low: '#c8b382',
      mid: '#4d7f46',
      high: '#686b73',
      peak: '#e8eef5',
    },
  };
  return {
    ...base,
    heights: generateTerrainHeights(base),
  };
}

function hexToRgbVec(hex: string, fallback: [number, number, number]): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return fallback;
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return fallback;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function lerp3(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

export function buildTerrainGeometry(data: TerrainData): THREE.BufferGeometry {
  const cols = Math.max(2, Math.floor(data.segmentsX) + 1);
  const rows = Math.max(2, Math.floor(data.segmentsZ) + 1);
  const count = cols * rows;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const colors = new Float32Array(count * 3);
  const indices: number[] = [];

  const cLow = hexToRgbVec(data.colors?.low ?? '#c8b382', [0.78, 0.7, 0.51]);
  const cMid = hexToRgbVec(data.colors?.mid ?? '#4d7f46', [0.3, 0.5, 0.27]);
  const cHigh = hexToRgbVec(data.colors?.high ?? '#686b73', [0.41, 0.42, 0.45]);
  const cPeak = hexToRgbVec(data.colors?.peak ?? '#e8eef5', [0.91, 0.93, 0.96]);

  for (let iz = 0; iz < rows; iz++) {
    const vz = iz / (rows - 1);
    const z = (vz - 0.5) * data.depth;
    for (let ix = 0; ix < cols; ix++) {
      const ux = ix / (cols - 1);
      const x = (ux - 0.5) * data.width;
      const idx = iz * cols + ix;
      const h = data.heights[idx] ?? 0;

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = h;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = ux;
      uvs[idx * 2 + 1] = vz;
    }
  }

  for (let iz = 0; iz < rows - 1; iz++) {
    for (let ix = 0; ix < cols - 1; ix++) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const maxH = Math.max(0.5, data.maxHeight);
  for (let i = 0; i < count; i++) {
    const h = positions[i * 3 + 1];
    const ny = Math.max(0, Math.min(1, normAttr.getY(i)));
    const slope = 1 - ny;
    const hNorm = Math.max(0, Math.min(1, h / maxH));

    let col: [number, number, number];
    if (h <= data.waterLevel + 0.12) {
      col = lerp3(cLow, cMid, Math.max(0, (h - data.waterLevel * 0.6) / Math.max(0.2, data.waterLevel * 0.6 + 0.12)));
    } else if (hNorm < 0.55) {
      col = lerp3(cMid, cHigh, Math.max(0, (hNorm - 0.15) / 0.4));
    } else {
      col = lerp3(cHigh, cPeak, Math.max(0, (hNorm - 0.55) / 0.35));
    }
    if (slope > 0.22) {
      col = lerp3(col, cHigh, Math.min(1, (slope - 0.22) * 2.6));
    }
    colors[i * 3] = col[0];
    colors[i * 3 + 1] = col[1];
    colors[i * 3 + 2] = col[2];
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function sampleTerrainHeight(
  data: TerrainData,
  transform: Transform,
  worldX: number,
  worldZ: number,
): number | null {
  const sx = Math.max(0.01, Math.abs(transform.scale[0] || 1));
  const sy = transform.scale[1] || 1;
  const sz = Math.max(0.01, Math.abs(transform.scale[2] || 1));

  const lx = (worldX - transform.position[0]) / sx;
  const lz = (worldZ - transform.position[2]) / sz;

  const halfW = data.width * 0.5;
  const halfD = data.depth * 0.5;
  if (lx < -halfW || lx > halfW || lz < -halfD || lz > halfD) {
    return null;
  }

  const cols = Math.max(2, Math.floor(data.segmentsX) + 1);
  const rows = Math.max(2, Math.floor(data.segmentsZ) + 1);
  const u = ((lx + halfW) / Math.max(0.001, data.width)) * (cols - 1);
  const v = ((lz + halfD) / Math.max(0.001, data.depth)) * (rows - 1);

  const ix0 = Math.max(0, Math.min(cols - 2, Math.floor(u)));
  const iz0 = Math.max(0, Math.min(rows - 2, Math.floor(v)));
  const tx = u - ix0;
  const tz = v - iz0;

  const h00 = data.heights[iz0 * cols + ix0] ?? 0;
  const h10 = data.heights[iz0 * cols + ix0 + 1] ?? 0;
  const h01 = data.heights[(iz0 + 1) * cols + ix0] ?? 0;
  const h11 = data.heights[(iz0 + 1) * cols + ix0 + 1] ?? 0;

  const hx0 = h00 + (h10 - h00) * tx;
  const hx1 = h01 + (h11 - h01) * tx;
  const localH = hx0 + (hx1 - hx0) * tz;
  return transform.position[1] + localH * sy;
}

export function sampleTerrainNormal(
  data: TerrainData,
  transform: Transform,
  worldX: number,
  worldZ: number,
): [number, number, number] {
  const eps = Math.max(0.2, data.width / Math.max(8, data.segmentsX));
  const hL = sampleTerrainHeight(data, transform, worldX - eps, worldZ);
  const hR = sampleTerrainHeight(data, transform, worldX + eps, worldZ);
  const hD = sampleTerrainHeight(data, transform, worldX, worldZ - eps);
  const hU = sampleTerrainHeight(data, transform, worldX, worldZ + eps);
  const c = sampleTerrainHeight(data, transform, worldX, worldZ) ?? transform.position[1];
  const dx = ((hR ?? c) - (hL ?? c)) / (eps * 2);
  const dz = ((hU ?? c) - (hD ?? c)) / (eps * 2);
  const nx = -dx;
  const ny = 1;
  const nz = -dz;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

export type TerrainBrushMode = 'raise' | 'lower' | 'smooth' | 'flatten';

export function sculptTerrainAt(
  data: TerrainData,
  transform: Transform,
  worldX: number,
  worldZ: number,
  brush: {
    mode: TerrainBrushMode;
    radius: number;
    strength: number;
    targetHeight?: number;
  },
): TerrainData {
  const cols = Math.max(2, Math.floor(data.segmentsX) + 1);
  const rows = Math.max(2, Math.floor(data.segmentsZ) + 1);
  const next = [...data.heights];
  const sx = Math.max(0.01, Math.abs(transform.scale[0] || 1));
  const sz = Math.max(0.01, Math.abs(transform.scale[2] || 1));
  const lxCenter = (worldX - transform.position[0]) / sx;
  const lzCenter = (worldZ - transform.position[2]) / sz;
  const radius = Math.max(0.25, brush.radius);
  const strength = Math.max(0.01, brush.strength);

  const centerHeight =
    brush.targetHeight ??
    ((sampleTerrainHeight(data, transform, worldX, worldZ) ?? transform.position[1]) - transform.position[1]) /
      Math.max(0.01, Math.abs(transform.scale[1] || 1));

  for (let iz = 0; iz < rows; iz++) {
    const lz = (iz / (rows - 1) - 0.5) * data.depth;
    for (let ix = 0; ix < cols; ix++) {
      const lx = (ix / (cols - 1) - 0.5) * data.width;
      const dist = Math.hypot(lx - lxCenter, lz - lzCenter);
      if (dist > radius) continue;
      const t = 1 - dist / radius;
      const falloff = t * t * (3 - 2 * t);
      const idx = iz * cols + ix;
      const cur = data.heights[idx] ?? 0;

      if (brush.mode === 'raise') {
        next[idx] = cur + falloff * strength;
      } else if (brush.mode === 'lower') {
        next[idx] = cur - falloff * strength;
      } else if (brush.mode === 'flatten') {
        next[idx] = cur + (centerHeight - cur) * Math.min(1, falloff * strength);
      } else if (brush.mode === 'smooth') {
        let sum = 0;
        let cnt = 0;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = ix + dx;
            const nz = iz + dz;
            if (nx >= 0 && nx < cols && nz >= 0 && nz < rows) {
              sum += data.heights[nz * cols + nx] ?? 0;
              cnt++;
            }
          }
        }
        const avg = cnt > 0 ? sum / cnt : cur;
        next[idx] = cur + (avg - cur) * Math.min(1, falloff * strength);
      }
    }
  }

  return {
    ...data,
    heights: next,
  };
}
