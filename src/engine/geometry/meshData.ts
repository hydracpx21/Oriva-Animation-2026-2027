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
  const m: MeshData = { positions: [], faces: [] };
  const half = size / 2;
  const n = Math.max(1, segments);
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      push(m, [-half + (i / n) * size, -half + (j / n) * size, 0]);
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

export function transformMesh(m: MeshData, pos: Vec3, rot: Vec3, scale: Vec3): MeshData {
  const cx = Math.cos(rot[0]), sx = Math.sin(rot[0]);
  const cy = Math.cos(rot[1]), sy = Math.sin(rot[1]);
  const cz = Math.cos(rot[2]), sz = Math.sin(rot[2]);
  const out: MeshData = { positions: new Array(m.positions.length), faces: m.faces.map((f) => [...f]) };
  for (let i = 0; i < m.positions.length; i += 3) {
    let x = m.positions[i] * scale[0];
    let y = m.positions[i + 1] * scale[1];
    let z = m.positions[i + 2] * scale[2];
    // X
    let y1 = y * cx - z * sx;
    let z1 = y * sx + z * cx;
    // Y
    let x2 = x * cy + z1 * sy;
    let z2 = -x * sy + z1 * cy;
    // Z
    let x3 = x2 * cz - y1 * sz;
    let y3 = x2 * sz + y1 * cz;
    out.positions[i] = x3 + pos[0];
    out.positions[i + 1] = y3 + pos[1];
    out.positions[i + 2] = z2 + pos[2];
  }
  return out;
}

export function mergeMeshes(parts: Array<{ mesh: MeshData; pos?: Vec3; rot?: Vec3; scale?: Vec3 }>): MeshData {
  const out: MeshData = { positions: [], faces: [] };
  for (const part of parts) {
    const m = transformMesh(part.mesh, part.pos ?? [0, 0, 0], part.rot ?? [0, 0, 0], part.scale ?? [1, 1, 1]);
    const offset = out.positions.length / 3;
    out.positions.push(...m.positions);
    for (const f of m.faces) out.faces.push(f.map((i) => i + offset));
  }
  return out;
}

export function removeUnusedVertices(m: MeshData): MeshData {
  const used = new Set<number>();
  for (const f of m.faces) for (const i of f) used.add(i);
  const map = new Map<number, number>();
  const positions: number[] = [];
  for (let i = 0; i < m.positions.length / 3; i++) {
    if (!used.has(i)) continue;
    map.set(i, positions.length / 3);
    positions.push(m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]);
  }
  return { positions, faces: m.faces.map((f) => f.map((i) => map.get(i) as number)) };
}

export function weld(m: MeshData, eps = 0.0001): MeshData {
  const map = new Map<string, number>();
  const positions: number[] = [];
  const remap: number[] = [];
  const q = 1 / eps;
  for (let i = 0; i < m.positions.length / 3; i++) {
    const key = `${Math.round(m.positions[i * 3] * q)}_${Math.round(m.positions[i * 3 + 1] * q)}_${Math.round(m.positions[i * 3 + 2] * q)}`;
    const found = map.get(key);
    if (found !== undefined) remap[i] = found;
    else {
      const idx = positions.length / 3;
      positions.push(m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]);
      map.set(key, idx);
      remap[i] = idx;
    }
  }
  const faces: number[][] = [];
  for (const f of m.faces) {
    const nf: number[] = [];
    for (const i of f) {
      const r = remap[i];
      if (nf.length === 0 || nf[nf.length - 1] !== r) nf.push(r);
    }
    if (nf.length > 1 && nf[0] === nf[nf.length - 1]) nf.pop();
    if (nf.length >= 3) faces.push(nf);
  }
  return { positions, faces };
}

export function subdivideMesh(m: MeshData, levels = 1, smooth = false): MeshData {
  let cur = m;
  for (let l = 0; l < levels; l++) {
    const out: MeshData = { positions: [...cur.positions], faces: [] };
    const midpoint = new Map<string, number>();
    const mid = (a: number, b: number) => {
      const k = edgeKey(a, b);
      const hit = midpoint.get(k);
      if (hit !== undefined) return hit;
      const p = getVertex(cur, a);
      const q = getVertex(cur, b);
      const idx = push(out, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]);
      midpoint.set(k, idx);
      return idx;
    };
    for (const f of cur.faces) {
      if (f.length === 3) {
        const a = mid(f[0], f[1]); const b = mid(f[1], f[2]); const c = mid(f[2], f[0]);
        out.faces.push([f[0], a, c], [a, f[1], b], [c, b, f[2]], [a, b, c]);
      } else if (f.length === 4) {
        const center = push(out, faceCenter(cur, f));
        const mids = f.map((v, i) => mid(v, f[(i + 1) % f.length]));
        for (let i = 0; i < 4; i++) out.faces.push([f[i], mids[i], center, mids[(i + 3) % 4]]);
      } else {
        const center = push(out, faceCenter(cur, f));
        for (let i = 0; i < f.length; i++) out.faces.push([f[i], f[(i + 1) % f.length], center]);
      }
    }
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
  return { positions, faces: m.faces };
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
  g.setIndex(triangulate(m.faces));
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
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

export function createPrimitive(kind: string, params: PrimitiveParams = {}): MeshData {
  switch (kind) {
    case 'plane': return plane(params.size ?? 2, params.segments ?? 1);
    case 'grid': return grid(params.size ?? 2, params.segments ?? 8);
    case 'circle': return circle(params.radius ?? 0.75, params.segments ?? 32);
    case 'cylinder': return cylinder(params.radius ?? 0.5, params.radius ?? 0.5, params.height ?? 1, params.segments ?? 24);
    case 'cone': return cone(params.radius ?? 0.5, params.height ?? 1, params.segments ?? 24);
    case 'sphere': return uvSphere(params.radius ?? 0.6, params.segments ?? 28, params.rings ?? 18);
    case 'icosphere': return icosphere(params.radius ?? 0.6, params.subdivisions ?? 2);
    case 'torus': return torus(params.radius ?? 0.45, params.tube ?? 0.16, params.rings ?? 18, params.segments ?? 36);
    case 'capsule': return capsule(params.radius ?? 0.3, params.height ?? 0.9, 8, 18);
    case 'cube': default: return cube(params.size ?? 1.6, params.segments ?? 1);
  }
}
