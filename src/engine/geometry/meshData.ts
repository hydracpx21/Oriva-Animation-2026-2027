import * as THREE from 'three';
import type { MeshData, Vec3 } from '../../types';

export type PrimitiveParams = Record<string, number>;

const ring = (n: number, radius: number, y: number, cx = 0, cz = 0): Vec3[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [cx + Math.cos(a) * radius, y, cz - Math.sin(a) * radius];
  });

function push(mesh: MeshData, p: Vec3): number {
  mesh.positions.push(p[0], p[1], p[2]);
  return mesh.positions.length / 3 - 1;
}

export function signedVolume(m: MeshData): number {
  let vol = 0;
  for (const f of m.faces) {
    for (let i = 1; i < f.length - 1; i++) {
      const a = getVertex(m, f[0]);
      const b = getVertex(m, f[i]);
      const c = getVertex(m, f[i + 1]);
      vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
  }
  return vol;
}

export function orientOutward(m: MeshData): MeshData {
  if (signedVolume(m) < 0) m.faces = m.faces.map((f) => [...f].reverse());
  return m;
}

export function cube(size = 1, segments = 1): MeshData {
  const s = size / 2;
  const m: MeshData = { positions: [], faces: [] };
  const v = [
    [-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s],
    [-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s],
  ];
  v.forEach((p) => push(m, p as Vec3));
  m.faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [0, 1, 5, 4], [3, 7, 6, 2]];
  if (segments > 1) return orientOutward(subdivideMesh(m, segments - 1, true));
  return orientOutward(m);
}

export function plane(size = 2, segments = 1): MeshData {
  const m: MeshData = { positions: [], faces: [], uvs: [] };
  const half = size / 2;
  const n = Math.max(1, segments);
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      push(m, [-half + (i / n) * size, -half + (j / n) * size, 0]);
      m.uvs!.push(i / n, j / n);
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      m.faces.push([a, a + 1, a + n + 2, a + n + 1]);
    }
  }
  return m;
}

export function grid(size = 2, segments = 8): MeshData {
  const m: MeshData = { positions: [], faces: [] };
  const half = size / 2;
  const n = Math.max(1, segments);
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      push(m, [-half + (i / n) * size, 0, -half + (j / n) * size]);
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      m.faces.push([a, a + n + 1, a + n + 2, a + 1]);
    }
  }
  return m;
}

export function circle(radius = 1, segments = 32): MeshData {
  const m: MeshData = { positions: [], faces: [] };
  const c = push(m, [0, 0, 0]);
  const ids = Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return push(m, [Math.cos(a) * radius, Math.sin(a) * radius, 0]);
  });
  for (let i = 0; i < segments; i++) m.faces.push([c, ids[i], ids[(i + 1) % segments]]);
  return m;
}

export function cylinder(
  radiusTop = 0.5, radiusBottom = 0.5, height = 1, segments = 24, heightSegments = 1, caps = true,
): MeshData {
  const m: MeshData = { positions: [], faces: [] };
  const hs = Math.max(1, heightSegments);
  const rows: number[][] = [];
  for (let j = 0; j <= hs; j++) {
    const t = j / hs;
    const y = -height / 2 + t * height;
    const r = radiusBottom + (radiusTop - radiusBottom) * t;
    rows.push(ring(segments, r, y).map((p) => push(m, p)));
  }
  for (let j = 0; j < hs; j++) {
    for (let i = 0; i < segments; i++) {
      const ni = (i + 1) % segments;
      m.faces.push([rows[j][i], rows[j][ni], rows[j + 1][ni], rows[j + 1][i]]);
    }
  }
  if (caps) {
    if (radiusBottom > 0.0001) {
      const c = push(m, [0, -height / 2, 0]);
      for (let i = 0; i < segments; i++) m.faces.push([c, rows[0][(i + 1) % segments], rows[0][i]]);
    }
    if (radiusTop > 0.0001) {
      const c = push(m, [0, height / 2, 0]);
      for (let i = 0; i < segments; i++) m.faces.push([c, rows[hs][i], rows[hs][(i + 1) % segments]]);
    }
  }
  return orientOutward(m);
}

export function cone(radius = 0.5, height = 1, segments = 24): MeshData {
  const m: MeshData = { positions: [], faces: [] };
  const bottom = ring(segments, radius, -height / 2).map((p) => push(m, p));
  const apex = push(m, [0, height / 2, 0]);
  for (let i = 0; i < segments; i++) {
    m.faces.push([bottom[i], bottom[(i + 1) % segments], apex]);
  }
  const c = push(m, [0, -height / 2, 0]);
  for (let i = 0; i < segments; i++) m.faces.push([c, bottom[(i + 1) % segments], bottom[i]]);
  return orientOutward(m);
}

export function uvSphere(radius = 0.5, widthSegments = 24, heightSegments = 16): MeshData {
  const m: MeshData = { positions: [], faces: [] };
  const rows: number[][] = [];
  for (let j = 0; j <= heightSegments; j++) {
    const phi = (j / heightSegments) * Math.PI;
    const y = Math.cos(phi) * radius;
    const r = Math.sin(phi) * radius;
    const ids: number[] = [];
    for (let i = 0; i < widthSegments; i++) {
      const a = (i / widthSegments) * Math.PI * 2;
      ids.push(push(m, [Math.cos(a) * r, y, -Math.sin(a) * r]));
    }
    rows.push(ids);
  }
  for (let j = 0; j < heightSegments; j++) {
    for (let i = 0; i < widthSegments; i++) {
      const ni = (i + 1) % widthSegments;
      if (j === 0) m.faces.push([rows[0][i], rows[1][ni], rows[1][i]]);
      else if (j === heightSegments - 1) m.faces.push([rows[j][i], rows[j][ni], rows[j + 1][i]]);
      else m.faces.push([rows[j][i], rows[j][ni], rows[j + 1][ni], rows[j + 1][i]]);
    }
  }
  return orientOutward(m);
}

export function icosphere(radius = 0.5, subdivisions = 1): MeshData {
  const t = (1 + Math.sqrt(5)) / 2;
  let verts: Vec3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((v) => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l] as Vec3;
  });
  let faces: number[][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let s = 0; s < subdivisions; s++) {
    const cache = new Map<string, number>();
    const next: number[][] = [];
    const mid = (a: number, b: number) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const p = verts[a];
      const q = verts[b];
      const nv: Vec3 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
      const l = Math.hypot(nv[0], nv[1], nv[2]) || 1;
      verts.push([nv[0] / l, nv[1] / l, nv[2] / l]);
      const idx = verts.length - 1;
      cache.set(key, idx);
      return idx;
    };
    for (const [a, b, c] of faces) {
      const ab = mid(a, b); const bc = mid(b, c); const ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  return orientOutward({ positions: verts.flatMap((v) => [v[0] * radius, v[1] * radius, v[2] * radius]), faces });
}

export function torus(radius = 0.4, tube = 0.15, radialSegments = 16, tubularSegments = 32): MeshData {
  const m: MeshData = { positions: [], faces: [] };
  const rows: number[][] = [];
  for (let j = 0; j <= radialSegments; j++) {
    const v = (j / radialSegments) * Math.PI * 2;
    const ids: number[] = [];
    for (let i = 0; i < tubularSegments; i++) {
      const u = (i / tubularSegments) * Math.PI * 2;
      const x = (radius + tube * Math.cos(v)) * Math.cos(u);
      const y = tube * Math.sin(v);
      const z = -(radius + tube * Math.cos(v)) * Math.sin(u);
      ids.push(push(m, [x, y, z]));
    }
    rows.push(ids);
  }
  for (let j = 0; j < radialSegments; j++) {
    for (let i = 0; i < tubularSegments; i++) {
      const ni = (i + 1) % tubularSegments;
      m.faces.push([rows[j][i], rows[j][ni], rows[j + 1][ni], rows[j + 1][i]]);
    }
  }
  return orientOutward(m);
}

export function capsule(radius = 0.3, height = 1, capSegments = 8, radialSegments = 16): MeshData {
  const m: MeshData = { positions: [], faces: [] };
  const rows: number[][] = [];
  const half = height / 2;
  for (let k = 0; k <= capSegments; k++) {
    const theta = (k / capSegments) * (Math.PI / 2);
    rows.push(ring(radialSegments, Math.sin(theta) * radius, half + Math.cos(theta) * radius).map((p) => push(m, p)));
  }
  for (let k = 0; k <= capSegments; k++) {
    const theta = (k / capSegments) * (Math.PI / 2);
    rows.push(ring(radialSegments, Math.cos(theta) * radius, -half - Math.sin(theta) * radius).map((p) => push(m, p)));
  }
  for (let j = 0; j < rows.length - 1; j++) {
    for (let i = 0; i < radialSegments; i++) {
      const ni = (i + 1) % radialSegments;
      const a = rows[j][i]; const b = rows[j][ni];
      const c = rows[j + 1][ni]; const d = rows[j + 1][i];
      if (j === 0) m.faces.push([b, c, d]);
      else m.faces.push([a, b, c, d]);
    }
  }
  return orientOutward(weld(m, 0.00001));
}

/* ------------------------------------------------------------------ */
/* Operations                                                          */
/* ------------------------------------------------------------------ */

export function triangulate(faces: number[][]): number[] {
  const out: number[] = [];
  for (const f of faces) {
    for (let i = 1; i < f.length - 1; i++) out.push(f[0], f[i], f[i + 1]);
  }
  return out;
}

export function vertexCount(m: MeshData): number {
  return m.positions.length / 3;
}

export function getVertex(m: MeshData, i: number): Vec3 {
  return [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];
}

export function setVertex(m: MeshData, i: number, v: Vec3) {
  m.positions[i * 3] = v[0]; m.positions[i * 3 + 1] = v[1]; m.positions[i * 3 + 2] = v[2];
}

export function faceCenter(m: MeshData, face: number[]): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (const i of face) {
    const p = getVertex(m, i);
    c[0] += p[0]; c[1] += p[1]; c[2] += p[2];
  }
  const n = face.length || 1;
  return [c[0] / n, c[1] / n, c[2] / n];
}

export function faceNormal(m: MeshData, face: number[]): Vec3 {
  const a = getVertex(m, face[0]);
  const b = getVertex(m, face[1]);
  const c = getVertex(m, face[2]);
  const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

export function edgeKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

export function edgesOf(m: MeshData): Map<string, [number, number]> {
  const map = new Map<string, [number, number]>();
  for (const f of m.faces) {
    for (let i = 0; i < f.length; i++) {
      const a = f[i]; const b = f[(i + 1) % f.length];
      const k = edgeKey(a, b);
      if (!map.has(k)) map.set(k, [a, b]);
    }
  }
  return map;
}

export function faceEdges(face: number[]): Array<[number, number]> {
  return face.map((v, i) => [v, face[(i + 1) % face.length]] as [number, number]);
}

export function bounds(m: MeshData): { min: Vec3; max: Vec3; center: Vec3; size: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], m.positions[i + k]);
      max[k] = Math.max(max[k], m.positions[i + k]);
    }
  }
  if (!isFinite(min[0])) { min[0] = min[1] = min[2] = 0; max[0] = max[1] = max[2] = 0; }
  return {
    min, max,
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  };
}

export function cloneMeshData(m: MeshData): MeshData {
  const out: MeshData = {
    positions: [...m.positions],
    faces: m.faces.map((f) => [...f]),
  };
  if (m.uvs) out.uvs = [...m.uvs];
  if (m.normals) out.normals = [...m.normals];
  if (m.colors) out.colors = [...m.colors];
  if (m.skinBoneIds) out.skinBoneIds = [...m.skinBoneIds];
  if (m.skinIndices) out.skinIndices = [...m.skinIndices];
  if (m.skinWeights) out.skinWeights = [...m.skinWeights];
  if (m.skinBindInvs) out.skinBindInvs = [...m.skinBindInvs];
  if (m.hiddenFaces?.length) out.hiddenFaces = [...m.hiddenFaces];
  return out;
}

export function visibleVertices(m: MeshData): Set<number> {
  const hidden = m.hiddenFaces?.length ? new Set(m.hiddenFaces) : null;
  const vis = new Set<number>();
  for (let fi = 0; fi < m.faces.length; fi++) {
    if (hidden?.has(fi)) continue;
    for (const v of m.faces[fi]) vis.add(v);
  }
  return vis;
}

export function visibleTriangleFaceMap(m: MeshData): number[] {
  const hidden = m.hiddenFaces?.length ? new Set(m.hiddenFaces) : null;
  const map: number[] = [];
  for (let fi = 0; fi < m.faces.length; fi++) {
    if (hidden?.has(fi)) continue;
    const f = m.faces[fi];
    for (let i = 1; i < f.length - 1; i++) map.push(fi);
  }
  return map;
}

export function transformMesh(m: MeshData, pos: Vec3, rot: Vec3, scale: Vec3): MeshData {
  const cx = Math.cos(rot[0]), sx = Math.sin(rot[0]);
  const cy = Math.cos(rot[1]), sy = Math.sin(rot[1]);
  const cz = Math.cos(rot[2]), sz = Math.sin(rot[2]);
  const vCount = Math.floor(m.positions.length / 3);
  const out: MeshData = {
    positions: new Array(m.positions.length),
    faces: m.faces.map((f) => [...f]),
  };
  const hasNormals = Boolean(m.normals && m.normals.length === m.positions.length);
  if (hasNormals) out.normals = new Array(m.normals!.length);
  if (m.uvs && m.uvs.length === vCount * 2) out.uvs = [...m.uvs];
  if (m.colors && m.colors.length === m.positions.length) out.colors = [...m.colors];
  if (m.skinBoneIds) out.skinBoneIds = [...m.skinBoneIds];
  if (m.skinIndices && m.skinIndices.length === vCount * 4) out.skinIndices = [...m.skinIndices];
  if (m.skinWeights && m.skinWeights.length === vCount * 4) out.skinWeights = [...m.skinWeights];
  if (m.skinBindInvs) out.skinBindInvs = [...m.skinBindInvs];
  if (m.hiddenFaces?.length) out.hiddenFaces = [...m.hiddenFaces];

  const invSx = Math.abs(scale[0]) > 1e-6 ? 1 / scale[0] : 1;
  const invSy = Math.abs(scale[1]) > 1e-6 ? 1 / scale[1] : 1;
  const invSz = Math.abs(scale[2]) > 1e-6 ? 1 / scale[2] : 1;

  for (let i = 0; i < m.positions.length; i += 3) {
    const x = m.positions[i] * scale[0];
    const y = m.positions[i + 1] * scale[1];
    const z = m.positions[i + 2] * scale[2];
    const y1 = y * cx - z * sx;
    const z1 = y * sx + z * cx;
    const x2 = x * cy + z1 * sy;
    const z2 = -x * sy + z1 * cy;
    const x3 = x2 * cz - y1 * sz;
    const y3 = x2 * sz + y1 * cz;
    out.positions[i] = x3 + pos[0];
    out.positions[i + 1] = y3 + pos[1];
    out.positions[i + 2] = z2 + pos[2];

    if (hasNormals && out.normals) {
      const nx = m.normals![i] * invSx;
      const ny = m.normals![i + 1] * invSy;
      const nz = m.normals![i + 2] * invSz;
      const ny1 = ny * cx - nz * sx;
      const nz1 = ny * sx + nz * cx;
      const nx2 = nx * cy + nz1 * sy;
      const nz2 = -nx * sy + nz1 * cy;
      const nx3 = nx2 * cz - ny1 * sz;
      const ny3 = nx2 * sz + ny1 * cz;
      const nl = Math.hypot(nx3, ny3, nz2) || 1;
      out.normals[i] = nx3 / nl;
      out.normals[i + 1] = ny3 / nl;
      out.normals[i + 2] = nz2 / nl;
    }
  }
  return out;
}

export function mergeMeshes(parts: Array<{ mesh: MeshData; pos?: Vec3; rot?: Vec3; scale?: Vec3 }>): MeshData {
  const out: MeshData = { positions: [], faces: [] };
  const allHaveUvs = parts.length > 0 && parts.every((p) => p.mesh.uvs && p.mesh.uvs.length === (p.mesh.positions.length / 3) * 2);
  const allHaveNormals = parts.length > 0 && parts.every((p) => p.mesh.normals && p.mesh.normals.length === p.mesh.positions.length);
  const allHaveColors = parts.length > 0 && parts.every((p) => p.mesh.colors && p.mesh.colors.length === p.mesh.positions.length);
  if (allHaveUvs) out.uvs = [];
  if (allHaveNormals) out.normals = [];
  if (allHaveColors) out.colors = [];

  for (const part of parts) {
    const m = transformMesh(part.mesh, part.pos ?? [0, 0, 0], part.rot ?? [0, 0, 0], part.scale ?? [1, 1, 1]);
    const offset = out.positions.length / 3;
    out.positions.push(...m.positions);
    if (allHaveUvs && m.uvs) out.uvs!.push(...m.uvs);
    if (allHaveNormals && m.normals) out.normals!.push(...m.normals);
    if (allHaveColors && m.colors) out.colors!.push(...m.colors);
    for (const f of m.faces) out.faces.push(f.map((i) => i + offset));
  }
  return out;
}

export function removeUnusedVertices(m: MeshData): MeshData {
  const vCount = Math.floor(m.positions.length / 3);
  const hasUvs = Boolean(m.uvs && m.uvs.length === vCount * 2);
  const hasNormals = Boolean(m.normals && m.normals.length === vCount * 3);
  const hasColors = Boolean(m.colors && m.colors.length === vCount * 3);
  const hasSkin = Boolean(m.skinIndices && m.skinIndices.length === vCount * 4 && m.skinWeights && m.skinWeights.length === vCount * 4);

  const used = new Set<number>();
  for (const f of m.faces) for (const i of f) used.add(i);
  const map = new Map<number, number>();
  const positions: number[] = [];
  const uvs: number[] | undefined = hasUvs ? [] : undefined;
  const normals: number[] | undefined = hasNormals ? [] : undefined;
  const colors: number[] | undefined = hasColors ? [] : undefined;
  const skinIndices: number[] | undefined = hasSkin ? [] : undefined;
  const skinWeights: number[] | undefined = hasSkin ? [] : undefined;

  for (let i = 0; i < vCount; i++) {
    if (!used.has(i)) continue;
    map.set(i, positions.length / 3);
    positions.push(m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]);
    if (uvs && m.uvs) uvs.push(m.uvs[i * 2], m.uvs[i * 2 + 1]);
    if (normals && m.normals) normals.push(m.normals[i * 3], m.normals[i * 3 + 1], m.normals[i * 3 + 2]);
    if (colors && m.colors) colors.push(m.colors[i * 3], m.colors[i * 3 + 1], m.colors[i * 3 + 2]);
    if (skinIndices && skinWeights && m.skinIndices && m.skinWeights) {
      skinIndices.push(m.skinIndices[i * 4], m.skinIndices[i * 4 + 1], m.skinIndices[i * 4 + 2], m.skinIndices[i * 4 + 3]);
      skinWeights.push(m.skinWeights[i * 4], m.skinWeights[i * 4 + 1], m.skinWeights[i * 4 + 2], m.skinWeights[i * 4 + 3]);
    }
  }

  const out: MeshData = {
    positions,
    faces: m.faces.map((f) => f.map((i) => map.get(i) as number)),
  };
  if (uvs) out.uvs = uvs;
  if (normals) out.normals = normals;
  if (colors) out.colors = colors;
  if (m.skinBoneIds && hasSkin) out.skinBoneIds = [...m.skinBoneIds];
  if (skinIndices) out.skinIndices = skinIndices;
  if (skinWeights) out.skinWeights = skinWeights;
  if (m.hiddenFaces?.length) {
    const valid = m.hiddenFaces.filter((fi) => fi >= 0 && fi < out.faces.length);
    if (valid.length) out.hiddenFaces = valid;
  }
  return out;
}

export function weld(m: MeshData, eps = 0.0001): MeshData {
  const vCount = Math.floor(m.positions.length / 3);
  const hasUvs = Boolean(m.uvs && m.uvs.length === vCount * 2);
  const hasNormals = Boolean(m.normals && m.normals.length === vCount * 3);
  const hasColors = Boolean(m.colors && m.colors.length === vCount * 3);
  const hasSkin = Boolean(m.skinIndices && m.skinIndices.length === vCount * 4 && m.skinWeights && m.skinWeights.length === vCount * 4);

  const map = new Map<string, number>();
  const positions: number[] = [];
  const uvs: number[] | undefined = hasUvs ? [] : undefined;
  const normals: number[] | undefined = hasNormals ? [] : undefined;
  const colors: number[] | undefined = hasColors ? [] : undefined;
  const skinIndices: number[] | undefined = hasSkin ? [] : undefined;
  const skinWeights: number[] | undefined = hasSkin ? [] : undefined;
  const remap: number[] = [];
  const q = 1 / eps;

  for (let i = 0; i < vCount; i++) {
    const key = `${Math.round(m.positions[i * 3] * q)}_${Math.round(m.positions[i * 3 + 1] * q)}_${Math.round(m.positions[i * 3 + 2] * q)}`;
    const found = map.get(key);
    if (found !== undefined) remap[i] = found;
    else {
      const idx = positions.length / 3;
      positions.push(m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]);
      if (uvs && m.uvs) uvs.push(m.uvs[i * 2], m.uvs[i * 2 + 1]);
      if (normals && m.normals) normals.push(m.normals[i * 3], m.normals[i * 3 + 1], m.normals[i * 3 + 2]);
      if (colors && m.colors) colors.push(m.colors[i * 3], m.colors[i * 3 + 1], m.colors[i * 3 + 2]);
      if (skinIndices && skinWeights && m.skinIndices && m.skinWeights) {
        skinIndices.push(m.skinIndices[i * 4], m.skinIndices[i * 4 + 1], m.skinIndices[i * 4 + 2], m.skinIndices[i * 4 + 3]);
        skinWeights.push(m.skinWeights[i * 4], m.skinWeights[i * 4 + 1], m.skinWeights[i * 4 + 2], m.skinWeights[i * 4 + 3]);
      }
      map.set(key, idx);
      remap[i] = idx;
    }
  }
  const hiddenOld = m.hiddenFaces?.length ? new Set(m.hiddenFaces) : null;
  const faces: number[][] = [];
  const hiddenFaces: number[] = [];
  m.faces.forEach((f, oldFi) => {
    const nf: number[] = [];
    for (const i of f) {
      const r = remap[i];
      if (nf.length === 0 || nf[nf.length - 1] !== r) nf.push(r);
    }
    if (nf.length > 1 && nf[0] === nf[nf.length - 1]) nf.pop();
    if (nf.length >= 3) {
      if (hiddenOld?.has(oldFi)) hiddenFaces.push(faces.length);
      faces.push(nf);
    }
  });
  const out: MeshData = { positions, faces };
  if (uvs) out.uvs = uvs;
  if (normals) out.normals = normals;
  if (colors) out.colors = colors;
  if (m.skinBoneIds && hasSkin) out.skinBoneIds = [...m.skinBoneIds];
  if (skinIndices) out.skinIndices = skinIndices;
  if (skinWeights) out.skinWeights = skinWeights;
  if (hiddenFaces.length) out.hiddenFaces = hiddenFaces;
  return out;
}

function appendInterpolatedVertexAttrs(src: MeshData, dst: MeshData, indices: number[]) {
  const n = indices.length || 1;
  const vCount = Math.floor(src.positions.length / 3);
  if (dst.uvs && src.uvs && src.uvs.length === vCount * 2) {
    let u = 0, v = 0;
    for (const idx of indices) { u += src.uvs[idx * 2]; v += src.uvs[idx * 2 + 1]; }
    dst.uvs.push(u / n, v / n);
  }
  if (dst.normals && src.normals && src.normals.length === vCount * 3) {
    let nx = 0, ny = 0, nz = 0;
    for (const idx of indices) { nx += src.normals[idx * 3]; ny += src.normals[idx * 3 + 1]; nz += src.normals[idx * 3 + 2]; }
    const l = Math.hypot(nx, ny, nz) || 1;
    dst.normals.push(nx / l, ny / l, nz / l);
  }
  if (dst.colors && src.colors && src.colors.length === vCount * 3) {
    let r = 0, g = 0, b = 0;
    for (const idx of indices) { r += src.colors[idx * 3]; g += src.colors[idx * 3 + 1]; b += src.colors[idx * 3 + 2]; }
    dst.colors.push(r / n, g / n, b / n);
  }
  if (dst.skinIndices && dst.skinWeights && src.skinIndices && src.skinWeights && src.skinIndices.length === vCount * 4) {
    const accum = new Map<number, number>();
    for (const idx of indices) {
      for (let k = 0; k < 4; k++) {
        const bi = src.skinIndices[idx * 4 + k];
        const bw = src.skinWeights[idx * 4 + k];
        if (bw > 0) accum.set(bi, (accum.get(bi) ?? 0) + bw / n);
      }
    }
    const top = [...accum.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top.reduce((s, x) => s + x[1], 0) || 1;
    for (let k = 0; k < 4; k++) {
      dst.skinIndices.push(top[k]?.[0] ?? 0);
      dst.skinWeights.push(top[k] ? top[k][1] / sum : 0);
    }
  }
}

export function subdivideMesh(m: MeshData, levels = 1, smooth = false): MeshData {
  let cur = cloneMeshData(m);
  for (let l = 0; l < levels; l++) {
    const out = cloneMeshData({ ...cur, faces: [], hiddenFaces: undefined });
    const midpoint = new Map<string, number>();
    const mid = (a: number, b: number) => {
      const k = edgeKey(a, b);
      const hit = midpoint.get(k);
      if (hit !== undefined) return hit;
      const p = getVertex(cur, a);
      const q = getVertex(cur, b);
      const idx = push(out, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]);
      appendInterpolatedVertexAttrs(cur, out, [a, b]);
      midpoint.set(k, idx);
      return idx;
    };
    const hiddenOld = cur.hiddenFaces?.length ? new Set(cur.hiddenFaces) : null;
    const nextHidden: number[] = [];
    cur.faces.forEach((f, oldFi) => {
      const isHidden = Boolean(hiddenOld?.has(oldFi));
      const before = out.faces.length;
      if (f.length === 3) {
        const a = mid(f[0], f[1]); const b = mid(f[1], f[2]); const c = mid(f[2], f[0]);
        out.faces.push([f[0], a, c], [a, f[1], b], [c, b, f[2]], [a, b, c]);
      } else if (f.length === 4) {
        const center = push(out, faceCenter(cur, f));
        appendInterpolatedVertexAttrs(cur, out, f);
        const mids = f.map((v, i) => mid(v, f[(i + 1) % f.length]));
        for (let i = 0; i < 4; i++) out.faces.push([f[i], mids[i], center, mids[(i + 3) % 4]]);
      } else {
        const center = push(out, faceCenter(cur, f));
        appendInterpolatedVertexAttrs(cur, out, f);
        for (let i = 0; i < f.length; i++) out.faces.push([f[i], f[(i + 1) % f.length], center]);
      }
      if (isHidden) {
        for (let fi = before; fi < out.faces.length; fi++) nextHidden.push(fi);
      }
    });
    if (nextHidden.length) out.hiddenFaces = nextHidden;
    cur = out;
  }
  return smooth ? smoothMesh(cur, 0.5, 1) : cur;
}

export function smoothMesh(m: MeshData, factor = 0.5, iterations = 1): MeshData {
  let positions = [...m.positions];
  const neighbors: number[][] = Array.from({ length: positions.length / 3 }, () => []);
  for (const f of m.faces) {
    for (let i = 0; i < f.length; i++) {
      const a = f[i]; const b = f[(i + 1) % f.length];
      neighbors[a].push(b); neighbors[b].push(a);
    }
  }
  for (let it = 0; it < iterations; it++) {
    const next = [...positions];
    for (let v = 0; v < neighbors.length; v++) {
      const nb = neighbors[v];
      if (!nb.length) continue;
      let x = 0, y = 0, z = 0;
      for (const n of nb) { x += positions[n * 3]; y += positions[n * 3 + 1]; z += positions[n * 3 + 2]; }
      x /= nb.length; y /= nb.length; z /= nb.length;
      next[v * 3] = positions[v * 3] + (x - positions[v * 3]) * factor;
      next[v * 3 + 1] = positions[v * 3 + 1] + (y - positions[v * 3 + 1]) * factor;
      next[v * 3 + 2] = positions[v * 3 + 2] + (z - positions[v * 3 + 2]) * factor;
    }
    positions = next;
  }
  const out = cloneMeshData({ ...m, normals: undefined });
  out.positions = positions;
  return out;
}

/* ------------------------------------------------------------------ */
/* Three helpers                                                       */
/* ------------------------------------------------------------------ */

export function toBufferGeometry(m: MeshData, flat = false, useImportedNormals = true): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(m.positions);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (m.uvs && m.uvs.length === (m.positions.length / 3) * 2) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(m.uvs), 2));
  }
  if (m.colors && m.colors.length === m.positions.length) {
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(m.colors), 3));
  }
  if (useImportedNormals && m.normals && m.normals.length === m.positions.length) {
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(m.normals), 3));
  }
  if (useImportedNormals && m.tangents && m.tangents.length === (m.positions.length / 3) * 4) {
    g.setAttribute('tangent', new THREE.BufferAttribute(new Float32Array(m.tangents), 4));
  }
  const hidden = m.hiddenFaces?.length ? new Set(m.hiddenFaces) : null;
  const visibleFaces = hidden ? m.faces.filter((_, fi) => !hidden.has(fi)) : m.faces;
  g.setIndex(triangulate(visibleFaces));
  if (flat || !g.getAttribute('normal')) {
    if (flat) {
      const ng = g.toNonIndexed();
      ng.computeVertexNormals();
      g.dispose();
      ng.computeBoundingSphere();
      ng.computeBoundingBox();
      return ng;
    }
    g.computeVertexNormals();
  }
  if (!g.getAttribute('tangent') && g.getIndex() && g.getAttribute('uv') && g.getAttribute('normal')) {
    try {
      g.computeTangents();
    } catch {
      // Degenerate UVs or non-manifold topology safely skip tangent generation
    }
  }
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

export function createPrimitive(kind: string, params: PrimitiveParams = {}): MeshData {
  switch (kind) {
    case 'plane': return plane(params.size ?? 2, params.segments ?? 1);
    case 'grid': return grid(params.size ?? 2, params.segments ?? 8);
    case 'circle': return circle(params.radius ?? 0.5, params.segments ?? 32);
    case 'cylinder': return cylinder(params.radius ?? 0.5, params.radius ?? 0.5, params.height ?? 1, params.segments ?? 24);
    case 'cone': return cone(params.radius ?? 0.5, params.height ?? 1, params.segments ?? 24);
    case 'sphere': return uvSphere(params.radius ?? 0.5, params.segments ?? 28, params.rings ?? 18);
    case 'icosphere': return icosphere(params.radius ?? 0.5, params.subdivisions ?? 2);
    case 'torus': return torus(params.radius ?? 0.4, params.tube ?? 0.12, params.rings ?? 18, params.segments ?? 36);
    case 'capsule': return capsule(params.radius ?? 0.3, params.height ?? 1.15, 8, 18);
    case 'cube': default: return cube(params.size ?? 1.0, params.segments ?? 1);
  }
}
