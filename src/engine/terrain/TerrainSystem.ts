import * as THREE from 'three';
import type { TerrainBrushTool, TerrainData, Transform } from '../../types';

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

export function resizeTerrainHeights(
  prev: Pick<TerrainData, 'segmentsX' | 'segmentsZ' | 'heights'>,
  nextSegmentsX: number,
  nextSegmentsZ: number,
): number[] {
  const prevCols = Math.max(2, Math.floor(prev.segmentsX) + 1);
  const prevRows = Math.max(2, Math.floor(prev.segmentsZ) + 1);
  const nextCols = Math.max(2, Math.floor(nextSegmentsX) + 1);
  const nextRows = Math.max(2, Math.floor(nextSegmentsZ) + 1);
  const out = new Array<number>(nextCols * nextRows).fill(0);
  if (!prev.heights.length) return out;
  for (let iz = 0; iz < nextRows; iz++) {
    const v = (iz / (nextRows - 1)) * (prevRows - 1);
    const iz0 = Math.max(0, Math.min(prevRows - 2, Math.floor(v)));
    const tz = v - iz0;
    for (let ix = 0; ix < nextCols; ix++) {
      const u = (ix / (nextCols - 1)) * (prevCols - 1);
      const ix0 = Math.max(0, Math.min(prevCols - 2, Math.floor(u)));
      const tx = u - ix0;
      const h00 = prev.heights[iz0 * prevCols + ix0] ?? 0;
      const h10 = prev.heights[iz0 * prevCols + ix0 + 1] ?? 0;
      const h01 = prev.heights[(iz0 + 1) * prevCols + ix0] ?? 0;
      const h11 = prev.heights[(iz0 + 1) * prevCols + ix0 + 1] ?? 0;
      const hx0 = h00 + (h10 - h00) * tx;
      const hx1 = h01 + (h11 - h01) * tx;
      out[iz * nextCols + ix] = hx0 + (hx1 - hx0) * tz;
    }
  }
  return out;
}

export function createBlankTerrainData(opts: Partial<Omit<TerrainData, 'heights'>> = {}): TerrainData {
  const base: Omit<TerrainData, 'heights'> = {
    width: opts.width ?? 40,
    depth: opts.depth ?? 40,
    segmentsX: opts.segmentsX ?? 64,
    segmentsZ: opts.segmentsZ ?? 64,
    maxHeight: opts.maxHeight ?? 8,
    seed: opts.seed ?? 1,
    noiseScale: opts.noiseScale ?? 0.08,
    octaves: opts.octaves ?? 4,
    persistence: opts.persistence ?? 0.5,
    lacunarity: opts.lacunarity ?? 2.05,
    waterLevel: opts.waterLevel ?? -1,
    colors: opts.colors ?? {
      low: '#c8b382',
      mid: '#4d7f46',
      high: '#686b73',
      peak: '#e8eef5',
    },
  };
  const cols = Math.max(2, Math.floor(base.segmentsX) + 1);
  const rows = Math.max(2, Math.floor(base.segmentsZ) + 1);
  return {
    ...base,
    heights: new Array<number>(cols * rows).fill(0),
  };
}

export function createDefaultTerrainData(opts: Partial<Omit<TerrainData, 'heights'>> = {}): TerrainData {
  return createBlankTerrainData(opts);
}

function hexToRgbVec(hex: string, fallback: [number, number, number]): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return fallback;
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return fallback;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function computeBiomeSplat(h: number, ny: number, maxH: number, waterLevel: number): [number, number, number, number] {
  const slope = 1 - Math.max(0, Math.min(1, ny));
  const hNorm = Math.max(0, Math.min(1, h / Math.max(0.5, maxH)));

  let grass = 0;
  let rock = 0;
  let sand = 0;
  let snow = 0;

  if (h <= waterLevel + 0.15) {
    const t = Math.max(0, (h - waterLevel * 0.5) / Math.max(0.25, waterLevel * 0.5 + 0.15));
    sand = 1 - t;
    grass = t;
  } else if (hNorm < 0.58) {
    const t = Math.max(0, (hNorm - 0.18) / 0.4);
    grass = 1 - t;
    rock = t;
  } else {
    const t = Math.max(0, (hNorm - 0.58) / 0.32);
    rock = 1 - t;
    snow = t;
  }

  if (slope > 0.2) {
    const rockBoost = Math.min(1, (slope - 0.2) * 2.7);
    grass *= 1 - rockBoost;
    sand *= 1 - rockBoost * 0.8;
    snow *= 1 - rockBoost * 0.7;
    rock += rockBoost;
  }

  const sum = grass + rock + sand + snow;
  if (sum <= 1e-5) return [1, 0, 0, 0];
  return [grass / sum, rock / sum, sand / sum, snow / sum];
}

function fillTerrainBuffers(
  data: TerrainData,
  positions: Float32Array,
  uvs: Float32Array,
  colors: Float32Array,
  splatOut: Float32Array,
  normalsReadyGeo?: THREE.BufferGeometry,
) {
  const cols = Math.max(2, Math.floor(data.segmentsX) + 1);
  const rows = Math.max(2, Math.floor(data.segmentsZ) + 1);
  const count = cols * rows;

  const cSand = hexToRgbVec(data.colors?.low ?? '#c8b382', [0.78, 0.7, 0.51]);
  const cGrass = hexToRgbVec(data.colors?.mid ?? '#4d7f46', [0.3, 0.5, 0.27]);
  const cRock = hexToRgbVec(data.colors?.high ?? '#686b73', [0.41, 0.42, 0.45]);
  const cSnow = hexToRgbVec(data.colors?.peak ?? '#e8eef5', [0.91, 0.93, 0.96]);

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

  if (normalsReadyGeo) {
    (normalsReadyGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (normalsReadyGeo.getAttribute('uv') as THREE.BufferAttribute).needsUpdate = true;
    normalsReadyGeo.computeVertexNormals();
  }

  const normAttr = normalsReadyGeo?.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const hasSplat = Boolean(data.splatWeights && data.splatWeights.length === count * 4);
  const hasPaintColor = Boolean(data.paintColors && data.paintColors.length === count * 4);

  for (let i = 0; i < count; i++) {
    const h = positions[i * 3 + 1];
    const ny = normAttr ? normAttr.getY(i) : 1;
    let w0: number;
    let w1: number;
    let w2: number;
    let w3: number;

    if (hasSplat) {
      w0 = data.splatWeights![i * 4];
      w1 = data.splatWeights![i * 4 + 1];
      w2 = data.splatWeights![i * 4 + 2];
      w3 = data.splatWeights![i * 4 + 3];
      const sum = w0 + w1 + w2 + w3;
      if (sum > 1e-5) {
        w0 /= sum; w1 /= sum; w2 /= sum; w3 /= sum;
      } else {
        [w0, w1, w2, w3] = computeBiomeSplat(h, ny, data.maxHeight, data.waterLevel);
      }
    } else {
      [w0, w1, w2, w3] = computeBiomeSplat(h, ny, data.maxHeight, data.waterLevel);
    }

    splatOut[i * 4] = w0;
    splatOut[i * 4 + 1] = w1;
    splatOut[i * 4 + 2] = w2;
    splatOut[i * 4 + 3] = w3;

    let r = cGrass[0] * w0 + cRock[0] * w1 + cSand[0] * w2 + cSnow[0] * w3;
    let g = cGrass[1] * w0 + cRock[1] * w1 + cSand[1] * w2 + cSnow[1] * w3;
    let b = cGrass[2] * w0 + cRock[2] * w1 + cSand[2] * w2 + cSnow[2] * w3;

    if (hasPaintColor) {
      const a = Math.max(0, Math.min(1, data.paintColors![i * 4 + 3]));
      if (a > 0.001) {
        r = r * (1 - a) + data.paintColors![i * 4] * a;
        g = g * (1 - a) + data.paintColors![i * 4 + 1] * a;
        b = b * (1 - a) + data.paintColors![i * 4 + 2] * a;
      }
    }

    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
}

export function buildTerrainGeometry(data: TerrainData): THREE.BufferGeometry {
  const cols = Math.max(2, Math.floor(data.segmentsX) + 1);
  const rows = Math.max(2, Math.floor(data.segmentsZ) + 1);
  const count = cols * rows;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const colors = new Float32Array(count * 3);
  const splats = new Float32Array(count * 4);
  const indices: number[] = [];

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
  fillTerrainBuffers(data, positions, uvs, colors, splats, geo);

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('splatWeight', new THREE.BufferAttribute(splats, 4));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function updateTerrainGeometryInPlace(geo: THREE.BufferGeometry, data: TerrainData): boolean {
  const cols = Math.max(2, Math.floor(data.segmentsX) + 1);
  const rows = Math.max(2, Math.floor(data.segmentsZ) + 1);
  const count = cols * rows;
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const colAttr = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
  const splatAttr = geo.getAttribute('splatWeight') as THREE.BufferAttribute | undefined;
  if (!posAttr || !uvAttr || !colAttr || !splatAttr || posAttr.count !== count) {
    return false;
  }

  fillTerrainBuffers(
    data,
    posAttr.array as Float32Array,
    uvAttr.array as Float32Array,
    colAttr.array as Float32Array,
    splatAttr.array as Float32Array,
    geo,
  );
  colAttr.needsUpdate = true;
  splatAttr.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return true;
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

export type TerrainBrushMode = 'raise' | 'lower' | 'smooth' | 'flatten' | 'noise';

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
      } else if (brush.mode === 'noise') {
        const n = (smoothNoise(lx * 0.45, lz * 0.45, data.seed + 97) - 0.48) * 2;
        next[idx] = cur + n * falloff * strength;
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

export function ensureTerrainSplatWeights(data: TerrainData): number[] {
  const cols = Math.max(2, Math.floor(data.segmentsX) + 1);
  const rows = Math.max(2, Math.floor(data.segmentsZ) + 1);
  const count = cols * rows;
  if (data.splatWeights && data.splatWeights.length === count * 4) {
    return [...data.splatWeights];
  }
  const splats = new Array<number>(count * 4);
  for (let i = 0; i < count; i++) {
    const h = data.heights[i] ?? 0;
    const [w0, w1, w2, w3] = computeBiomeSplat(h, 0.92, data.maxHeight, data.waterLevel);
    splats[i * 4] = w0;
    splats[i * 4 + 1] = w1;
    splats[i * 4 + 2] = w2;
    splats[i * 4 + 3] = w3;
  }
  return splats;
}

export function paintTerrainAt(
  data: TerrainData,
  transform: Transform,
  worldX: number,
  worldZ: number,
  brush: {
    tool: Extract<TerrainBrushTool, 'paintGrass' | 'paintRock' | 'paintSand' | 'paintSnow' | 'paintColor' | 'erasePaint'>;
    radius: number;
    strength: number;
    paintColor?: string;
  },
): TerrainData {
  const cols = Math.max(2, Math.floor(data.segmentsX) + 1);
  const rows = Math.max(2, Math.floor(data.segmentsZ) + 1);
  const count = cols * rows;
  const sx = Math.max(0.01, Math.abs(transform.scale[0] || 1));
  const sz = Math.max(0.01, Math.abs(transform.scale[2] || 1));
  const lxCenter = (worldX - transform.position[0]) / sx;
  const lzCenter = (worldZ - transform.position[2]) / sz;
  const radius = Math.max(0.25, brush.radius);
  const strength = Math.max(0.02, Math.min(1, brush.strength));

  const nextSplats = ensureTerrainSplatWeights(data);
  const nextColors =
    data.paintColors && data.paintColors.length === count * 4
      ? [...data.paintColors]
      : new Array<number>(count * 4).fill(0);

  const customRgb = hexToRgbVec(brush.paintColor ?? '#558844', [0.33, 0.53, 0.27]);
  const layerMap: Record<string, number> = {
    paintGrass: 0,
    paintRock: 1,
    paintSand: 2,
    paintSnow: 3,
  };
  const targetLayer = layerMap[brush.tool] ?? -1;

  for (let iz = 0; iz < rows; iz++) {
    const lz = (iz / (rows - 1) - 0.5) * data.depth;
    for (let ix = 0; ix < cols; ix++) {
      const lx = (ix / (cols - 1) - 0.5) * data.width;
      const dist = Math.hypot(lx - lxCenter, lz - lzCenter);
      if (dist > radius) continue;
      const t = 1 - dist / radius;
      const falloff = t * t * (3 - 2 * t);
      const blend = Math.min(1, falloff * strength);
      const idx = iz * cols + ix;
      const off = idx * 4;

      if (brush.tool === 'erasePaint') {
        const h = data.heights[idx] ?? 0;
        const [bw0, bw1, bw2, bw3] = computeBiomeSplat(h, 0.92, data.maxHeight, data.waterLevel);
        nextSplats[off] += (bw0 - nextSplats[off]) * blend;
        nextSplats[off + 1] += (bw1 - nextSplats[off + 1]) * blend;
        nextSplats[off + 2] += (bw2 - nextSplats[off + 2]) * blend;
        nextSplats[off + 3] += (bw3 - nextSplats[off + 3]) * blend;
        nextColors[off + 3] *= 1 - blend;
      } else if (brush.tool === 'paintColor') {
        const prevA = nextColors[off + 3];
        const nextA = prevA + (1 - prevA) * blend;
        const w = nextA > 1e-4 ? blend / Math.max(nextA, 1e-4) : 1;
        nextColors[off] = nextColors[off] * (1 - w) + customRgb[0] * w;
        nextColors[off + 1] = nextColors[off + 1] * (1 - w) + customRgb[1] * w;
        nextColors[off + 2] = nextColors[off + 2] * (1 - w) + customRgb[2] * w;
        nextColors[off + 3] = nextA;
      } else if (targetLayer >= 0) {
        for (let k = 0; k < 4; k++) {
          const target = k === targetLayer ? 1 : 0;
          nextSplats[off + k] += (target - nextSplats[off + k]) * blend;
        }
        const sum = nextSplats[off] + nextSplats[off + 1] + nextSplats[off + 2] + nextSplats[off + 3];
        if (sum > 1e-5) {
          nextSplats[off] /= sum;
          nextSplats[off + 1] /= sum;
          nextSplats[off + 2] /= sum;
          nextSplats[off + 3] /= sum;
        }
        // Softly reduce custom tint so material splat shows through
        nextColors[off + 3] *= 1 - blend * 0.65;
      }
    }
  }

  return {
    ...data,
    splatWeights: nextSplats,
    paintColors: nextColors,
  };
}
