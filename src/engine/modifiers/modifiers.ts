import type { MeshData, ModifierData, Vec3 } from '../../types';
import {
  faceNormal, mergeMeshes, smoothMesh, subdivideMesh, weld,
} from '../geometry/meshData';

function vertexNormals(m: MeshData): Vec3[] {
  const acc: Vec3[] = Array.from({ length: m.positions.length / 3 }, () => [0, 0, 0]);
  for (const f of m.faces) {
    const n = faceNormal(m, f);
    for (const i of f) {
      acc[i][0] += n[0]; acc[i][1] += n[1]; acc[i][2] += n[2];
    }
  }
  return acc.map((n) => {
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  });
}

function hash3(x: number, y: number, z: number): number {
  let h = x * 374761393 + y * 668265263 + z * 2147483647;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

function valueNoise(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz);
  const x00 = c(0, 0, 0) + (c(1, 0, 0) - c(0, 0, 0)) * u;
  const x10 = c(0, 1, 0) + (c(1, 1, 0) - c(0, 1, 0)) * u;
  const x01 = c(0, 0, 1) + (c(1, 0, 1) - c(0, 0, 1)) * u;
  const x11 = c(0, 1, 1) + (c(1, 1, 1) - c(0, 1, 1)) * u;
  const y0 = x00 + (x10 - x00) * v;
  const y1 = x01 + (x11 - x01) * v;
  return y0 + (y1 - y0) * w;
}

function fbm(x: number, y: number, z: number, octaves: number): number {
  let v = 0, amp = 0.5, f = 1;
  for (let i = 0; i < octaves; i++) {
    v += valueNoise(x * f, y * f, z * f) * amp;
    f *= 2; amp *= 0.5;
  }
  return v;
}

export function mirrorMesh(m: MeshData, axis: 'x' | 'y' | 'z', merge: boolean): MeshData {
  const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const mirrored: MeshData = {
    positions: [],
    faces: m.faces.map((f) => [...f].reverse()),
  };
  for (let i = 0; i < m.positions.length; i += 3) {
    mirrored.positions.push(m.positions[i], m.positions[i + 1], m.positions[i + 2]);
    mirrored.positions[i + idx] *= -1;
  }
  const merged = mergeMeshes([{ mesh: m }, { mesh: mirrored }]);
  return merge ? weld(merged, 0.0001) : merged;
}

export function solidifyMesh(m: MeshData, thickness: number, offset = 0): MeshData {
  const normals = vertexNormals(m);
  const out: MeshData = { positions: [...m.positions], faces: m.faces.map((f) => [...f]) };
  const n = m.positions.length / 3;
  for (let i = 0; i < n; i++) {
    out.positions.push(
      m.positions[i * 3] - normals[i][0] * thickness * (1 - offset),
      m.positions[i * 3 + 1] - normals[i][1] * thickness * (1 - offset),
      m.positions[i * 3 + 2] - normals[i][2] * thickness * (1 - offset),
    );
  }
  for (const f of m.faces) out.faces.push([...f].reverse().map((i) => i + n));
  const edgeCount = new Map<string, { a: number; b: number; count: number }>();
  for (const f of m.faces) {
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      const k = a < b ? `${a}_${b}` : `${b}_${a}`;
      const hit = edgeCount.get(k);
      if (hit) hit.count++; else edgeCount.set(k, { a, b, count: 1 });
    }
  }
  for (const e of edgeCount.values()) {
    if (e.count !== 1) continue;
    out.faces.push([e.a, e.b, e.b + n, e.a + n]);
  }
  return out;
}

export function arrayMesh(m: MeshData, count: number, offset: Vec3): MeshData {
  const parts = [];
  for (let i = 0; i < Math.max(1, Math.floor(count)); i++) {
    parts.push({ mesh: m, pos: [offset[0] * i, offset[1] * i, offset[2] * i] as Vec3 });
  }
  return mergeMeshes(parts);
}

export function bevelMesh(m: MeshData, width = 0.04, segments = 1): MeshData {
  const safeW = Math.max(0.001, Math.min(0.45, width));
  const steps = Math.max(1, Math.min(3, Math.round(segments)));
  const norms = vertexNormals(m);
  const positions: number[] = [];
  const faces: number[][] = [];
  const uvs: number[] | undefined = m.uvs ? [] : undefined;
  const colors: number[] | undefined = m.colors ? [] : undefined;
  const skinBoneIds = m.skinBoneIds ? [...m.skinBoneIds] : undefined;
  const skinIndices: number[] | undefined = m.skinIndices ? [] : undefined;
  const skinWeights: number[] | undefined = m.skinWeights ? [] : undefined;

  const pushVert = (srcV: number, p: Vec3): number => {
    const idx = positions.length / 3;
    positions.push(p[0], p[1], p[2]);
    if (uvs && m.uvs) uvs.push(m.uvs[srcV * 2] ?? 0, m.uvs[srcV * 2 + 1] ?? 0);
    if (colors && m.colors) colors.push(m.colors[srcV * 3] ?? 1, m.colors[srcV * 3 + 1] ?? 1, m.colors[srcV * 3 + 2] ?? 1);
    if (skinIndices && m.skinIndices) {
      skinIndices.push(
        m.skinIndices[srcV * 4] ?? 0,
        m.skinIndices[srcV * 4 + 1] ?? 0,
        m.skinIndices[srcV * 4 + 2] ?? 0,
        m.skinIndices[srcV * 4 + 3] ?? 0,
      );
    }
    if (skinWeights && m.skinWeights) {
      skinWeights.push(
        m.skinWeights[srcV * 4] ?? 0,
        m.skinWeights[srcV * 4 + 1] ?? 0,
        m.skinWeights[srcV * 4 + 2] ?? 0,
        m.skinWeights[srcV * 4 + 3] ?? 0,
      );
    }
    return idx;
  };

  for (const f of m.faces) {
    if (f.length < 3) continue;
    const fn = faceNormal(m, f);
    let cx = 0; let cy = 0; let cz = 0;
    for (const vi of f) {
      cx += m.positions[vi * 3];
      cy += m.positions[vi * 3 + 1];
      cz += m.positions[vi * 3 + 2];
    }
    cx /= f.length; cy /= f.length; cz /= f.length;

    const rings: number[][] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const frac = Math.min(0.45, safeW * (0.25 + 0.75 * t));
      const lift = (1 - t) * safeW * 0.45;
      const ring: number[] = [];
      for (const vi of f) {
        const vx = m.positions[vi * 3];
        const vy = m.positions[vi * 3 + 1];
        const vz = m.positions[vi * 3 + 2];
        const nx = vx + (cx - vx) * frac;
        const ny = vy + (cy - vy) * frac;
        const nz = vz + (cz - vz) * frac;
        // Blend between smooth vertex normal and face normal for chamfer profile
        const vn = norms[vi] ?? fn;
        const bx = (nx - vn[0] * lift * 0.4) + fn[0] * (t * safeW * 0.15);
        const by = (ny - vn[1] * lift * 0.4) + fn[1] * (t * safeW * 0.15);
        const bz = (nz - vn[2] * lift * 0.4) + fn[2] * (t * safeW * 0.15);
        ring.push(pushVert(vi, [bx, by, bz]));
      }
      rings.push(ring);
    }

    // Outer edge bridge rings
    for (let s = 0; s < steps; s++) {
      const r0 = rings[s];
      const r1 = rings[s + 1];
      for (let i = 0; i < f.length; i++) {
        const j = (i + 1) % f.length;
        faces.push([r0[i], r0[j], r1[j], r1[i]]);
      }
    }
    // Inner face cap
    faces.push(rings[steps]);
  }

  const out: MeshData = { positions, faces };
  if (uvs) out.uvs = uvs;
  if (colors) out.colors = colors;
  if (skinBoneIds && skinIndices && skinWeights) {
    out.skinBoneIds = skinBoneIds;
    out.skinIndices = skinIndices;
    out.skinWeights = skinWeights;
  }
  return out;
}

export function displaceMesh(m: MeshData, strength: number, scale: number, seed: number, octaves = 3): MeshData {
  const normals = vertexNormals(m);
  const out: MeshData = {
    positions: [...m.positions],
    faces: m.faces,
    ...(m.uvs ? { uvs: [...m.uvs] } : {}),
    ...(m.colors ? { colors: [...m.colors] } : {}),
    ...(m.skinBoneIds ? { skinBoneIds: [...m.skinBoneIds] } : {}),
    ...(m.skinIndices ? { skinIndices: [...m.skinIndices] } : {}),
    ...(m.skinWeights ? { skinWeights: [...m.skinWeights] } : {}),
  };
  const s = Math.max(0.0001, scale);
  for (let i = 0; i < out.positions.length / 3; i++) {
    const x = out.positions[i * 3] / s + seed;
    const y = out.positions[i * 3 + 1] / s + seed * 1.7;
    const z = out.positions[i * 3 + 2] / s + seed * 2.3;
    const d = (fbm(x, y, z, octaves) - 0.5) * 2 * strength;
    out.positions[i * 3] += normals[i][0] * d;
    out.positions[i * 3 + 1] += normals[i][1] * d;
    out.positions[i * 3 + 2] += normals[i][2] * d;
  }
  return out;
}

export function evaluateModifiers(base: MeshData, modifiers: ModifierData[]): MeshData {
  let m = base;
  for (const mod of modifiers) {
    if (!mod.enabled) continue;
    const p = mod.params;
    switch (mod.type) {
      case 'subdivision': {
        const levels = Math.max(0, Math.min(3, Number(p.levels ?? 1)));
        m = subdivideMesh(m, levels, Boolean(p.smooth ?? true));
        break;
      }
      case 'mirror':
        m = mirrorMesh(m, (p.axis as 'x' | 'y' | 'z') ?? 'x', Boolean(p.merge ?? true));
        break;
      case 'array':
        m = arrayMesh(m, Number(p.count ?? 3), [
          Number(p.offsetX ?? 1.2), Number(p.offsetY ?? 0), Number(p.offsetZ ?? 0),
        ]);
        break;
      case 'solidify':
        m = solidifyMesh(m, Number(p.thickness ?? 0.08), Number(p.offset ?? 0));
        break;
      case 'displace':
        m = displaceMesh(m, Number(p.strength ?? 0.2), Number(p.scale ?? 0.6), Number(p.seed ?? 1), Number(p.octaves ?? 3));
        break;
      case 'smooth':
        m = smoothMesh(m, Number(p.factor ?? 0.5), Number(p.iterations ?? 2));
        break;
      case 'bevel':
        m = bevelMesh(m, Number(p.width ?? 0.05), Number(p.segments ?? 1));
        break;
      default:
        break;
    }
  }
  return m;
}

export function defaultModifier(type: ModifierData['type'], id: string): ModifierData {
  const params: Record<string, number | boolean | string> = {};
  switch (type) {
    case 'subdivision': params.levels = 1; params.smooth = true; break;
    case 'mirror': params.axis = 'x'; params.merge = true; break;
    case 'array': params.count = 3; params.offsetX = 1.2; params.offsetY = 0; params.offsetZ = 0; break;
    case 'solidify': params.thickness = 0.08; params.offset = 0; break;
    case 'displace': params.strength = 0.2; params.scale = 0.6; params.seed = 1; params.octaves = 3; break;
    case 'smooth': params.factor = 0.5; params.iterations = 2; break;
    case 'bevel': params.width = 0.05; params.segments = 1; break;
  }
  return { id, type, enabled: true, params };
}

export const MODIFIER_LABELS: Record<string, string> = {
  subdivision: 'Subdivisão', mirror: 'Espelho', array: 'Matriz', solidify: 'Espessura',
  displace: 'Deslocamento', smooth: 'Suavizar', bevel: 'Chanfro',
};

export { vertexNormals, fbm };
