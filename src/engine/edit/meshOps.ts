import type { MeshData, Vec3 } from '../../types';
import {
  edgeKey, faceCenter, faceNormal, getVertex, removeUnusedVertices, weld,
} from '../geometry/meshData';

export interface EditResult {
  mesh: MeshData;
  verts: number[];
  edges: string[];
  faces: number[];
}

const cloneMesh = (m: MeshData): MeshData => ({ positions: [...m.positions], faces: m.faces.map((f) => [...f]) });

export function extrudeFaces(m: MeshData, faceIndices: number[], distance: number): EditResult {
  const out = cloneMesh(m);
  const selected = new Set(faceIndices);
  const avgNormal: Vec3 = [0, 0, 0];
  for (const fi of selected) {
    const n = faceNormal(m, m.faces[fi]);
    avgNormal[0] += n[0]; avgNormal[1] += n[1]; avgNormal[2] += n[2];
  }
  const len = Math.hypot(avgNormal[0], avgNormal[1], avgNormal[2]) || 1;
  const dir: Vec3 = [avgNormal[0] / len, avgNormal[1] / len, avgNormal[2] / len];

  const map = new Map<number, number>();
  const duplicate = (v: number) => {
    const hit = map.get(v);
    if (hit !== undefined) return hit;
    const p = getVertex(m, v);
    out.positions.push(p[0] + dir[0] * distance, p[1] + dir[1] * distance, p[2] + dir[2] * distance);
    const idx = out.positions.length / 3 - 1;
    map.set(v, idx);
    return idx;
  };

  const boundary = new Map<string, [number, number]>();
  for (const fi of selected) {
    const f = m.faces[fi];
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      const k = edgeKey(a, b);
      const shared = [...selected].some((other) => other !== fi && m.faces[other].includes(a) && m.faces[other].includes(b));
      if (!shared) boundary.set(k, [a, b]);
    }
  }

  const newFaces: number[] = [];
  for (const fi of selected) {
    const f = m.faces[fi];
    const nf = f.map(duplicate);
    out.faces[fi] = nf;
    newFaces.push(fi);
  }
  for (const [a, b] of boundary.values()) {
    const na = map.get(a), nb = map.get(b);
    if (na === undefined || nb === undefined) continue;
    out.faces.push([a, b, nb, na]);
  }
  return { mesh: out, verts: [...map.values()], edges: [], faces: newFaces };
}

export function insetFaces(m: MeshData, faceIndices: number[], amount: number): EditResult {
  const out = cloneMesh(m);
  const newFaces: number[] = [];
  const verts: number[] = [];
  for (const fi of faceIndices) {
    const f = m.faces[fi];
    const c = faceCenter(m, f);
    const inner: number[] = [];
    for (const v of f) {
      const p = getVertex(m, v);
      out.positions.push(
        c[0] + (p[0] - c[0]) * (1 - amount),
        c[1] + (p[1] - c[1]) * (1 - amount),
        c[2] + (p[2] - c[2]) * (1 - amount),
      );
      const idx = out.positions.length / 3 - 1;
      inner.push(idx);
      verts.push(idx);
    }
    out.faces[fi] = inner;
    newFaces.push(fi);
    for (let i = 0; i < f.length; i++) {
      const j = (i + 1) % f.length;
      out.faces.push([f[i], f[j], inner[j], inner[i]]);
    }
  }
  return { mesh: out, verts, edges: [], faces: newFaces };
}

export function bevelFaces(m: MeshData, faceIndices: number[], amount: number): EditResult {
  const inset = insetFaces(m, faceIndices, amount);
  return extrudeFaces(inset.mesh, inset.faces, amount * 0.6);
}

export function subdivideFaces(m: MeshData, faceIndices: number[]): EditResult {
  const out = cloneMesh(m);
  const selected = new Set(faceIndices);
  const mids = new Map<string, number>();
  const mid = (a: number, b: number) => {
    const k = edgeKey(a, b);
    const hit = mids.get(k);
    if (hit !== undefined) return hit;
    const p = getVertex(m, a);
    const q = getVertex(m, b);
    out.positions.push((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
    const idx = out.positions.length / 3 - 1;
    mids.set(k, idx);
    return idx;
  };
  const newFaces: number[] = [];
  for (const fi of [...selected].sort((a, b) => b - a)) {
    const f = m.faces[fi];
    if (f.length === 3) {
      const a = mid(f[0], f[1]); const b = mid(f[1], f[2]); const c = mid(f[2], f[0]);
      out.faces.splice(fi, 1,
        [f[0], a, c], [a, f[1], b], [c, b, f[2]], [a, b, c]);
    } else if (f.length === 4) {
      const center = faceCenter(m, f);
      out.positions.push(center[0], center[1], center[2]);
      const c = out.positions.length / 3 - 1;
      const e = f.map((v, i) => mid(v, f[(i + 1) % f.length]));
      out.faces.splice(fi, 1,
        [f[0], e[0], c, e[3]], [f[1], e[1], c, e[0]],
        [f[2], e[2], c, e[1]], [f[3], e[3], c, e[2]]);
    } else {
      const center = faceCenter(m, f);
      out.positions.push(center[0], center[1], center[2]);
      const c = out.positions.length / 3 - 1;
      const pieces = f.map((v, i) => [v, f[(i + 1) % f.length], c]);
      out.faces.splice(fi, 1, ...pieces);
    }
  }
  out.faces.forEach((_, i) => newFaces.push(i));
  return { mesh: out, verts: [], edges: [], faces: [] };
}

export function deleteFaces(m: MeshData, faceIndices: number[]): EditResult {
  const del = new Set(faceIndices);
  const out: MeshData = { positions: m.positions, faces: m.faces.filter((_, i) => !del.has(i)) };
  const compact = removeUnusedVertices(out);
  return { mesh: compact, verts: [], edges: [], faces: [] };
}

export function deleteVertices(m: MeshData, verts: number[]): EditResult {
  const del = new Set(verts);
  const out: MeshData = {
    positions: m.positions,
    faces: m.faces.filter((f) => !f.some((v) => del.has(v))),
  };
  return { mesh: removeUnusedVertices(out), verts: [], edges: [], faces: [] };
}

export function flipFaces(m: MeshData, faceIndices: number[]): EditResult {
  const out = cloneMesh(m);
  for (const fi of faceIndices) out.faces[fi] = [...out.faces[fi]].reverse();
  return { mesh: out, verts: [], edges: [], faces: faceIndices };
}

export function mergeSelected(m: MeshData, verts: number[]): EditResult {
  if (verts.length < 2) return { mesh: m, verts, edges: [], faces: [] };
  const out = cloneMesh(m);
  const center: Vec3 = [0, 0, 0];
  for (const v of verts) {
    const p = getVertex(m, v);
    center[0] += p[0]; center[1] += p[1]; center[2] += p[2];
  }
  center[0] /= verts.length; center[1] /= verts.length; center[2] /= verts.length;
  const keep = verts[0];
  out.positions[keep * 3] = center[0];
  out.positions[keep * 3 + 1] = center[1];
  out.positions[keep * 3 + 2] = center[2];
  const remap = new Map<number, number>();
  for (const v of verts) remap.set(v, keep);
  out.faces = out.faces.map((f) => {
    const nf: number[] = [];
    for (const v of f) {
      const r = remap.get(v) ?? v;
      if (!nf.length || nf[nf.length - 1] !== r) nf.push(r);
    }
    if (nf.length > 1 && nf[0] === nf[nf.length - 1]) nf.pop();
    return nf;
  }).filter((f) => f.length >= 3);
  return { mesh: weld(out, 0.000001), verts: [], edges: [], faces: [] };
}

export function fillHoles(m: MeshData, edgeKeys: string[]): EditResult {
  const out = cloneMesh(m);
  const wanted = new Set(edgeKeys);
  const adjacency = new Map<number, number[]>();
  for (const f of m.faces) {
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      if (!wanted.has(edgeKey(a, b))) continue;
      if (!adjacency.has(a)) adjacency.set(a, []);
      if (!adjacency.has(b)) adjacency.set(b, []);
      adjacency.get(a)!.push(b);
      adjacency.get(b)!.push(a);
    }
  }
  const newFaces: number[] = [];
  const visited = new Set<string>();
  for (const [a, list] of adjacency) {
    for (const b of list) {
      if (visited.has(edgeKey(a, b))) continue;
      const loop: number[] = [a];
      let prev = a, cur = b;
      visited.add(edgeKey(a, b));
      let guard = 0;
      while (cur !== a && guard++ < 5000) {
        loop.push(cur);
        const nbs = (adjacency.get(cur) ?? []).filter((n) => n !== prev);
        const next = nbs.find((n) => !visited.has(edgeKey(cur, n))) ?? nbs[0];
        if (next === undefined) break;
        visited.add(edgeKey(cur, next));
        prev = cur; cur = next;
      }
      if (loop.length >= 3) {
        out.faces.push([...loop].reverse());
        newFaces.push(out.faces.length - 1);
      }
    }
  }
  return { mesh: out, verts: [], edges: [], faces: newFaces };
}

export function loopCut(m: MeshData, startEdge: [number, number]): EditResult | null {
  const edgeFaces = new Map<string, number[]>();
  m.faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const k = edgeKey(f[i], f[(i + 1) % f.length]);
      if (!edgeFaces.has(k)) edgeFaces.set(k, []);
      edgeFaces.get(k)!.push(fi);
    }
  });
  const opposite = (face: number[], a: number, b: number): [number, number] | null => {
    if (face.length !== 4) return null;
    for (let i = 0; i < 4; i++) {
      if ((face[i] === a && face[(i + 1) % 4] === b) || (face[i] === b && face[(i + 1) % 4] === a)) {
        return [face[(i + 2) % 4], face[(i + 3) % 4]];
      }
    }
    return null;
  };

  const ringEdges = new Set<string>();
  const ringFaces = new Set<number>();
  const walk = (edge: [number, number], fromFace: number | null) => {
    let curEdge = edge;
    let curFace = fromFace;
    for (let guard = 0; guard < 2000; guard++) {
      ringEdges.add(edgeKey(curEdge[0], curEdge[1]));
      const faces = (edgeFaces.get(edgeKey(curEdge[0], curEdge[1])) ?? []).filter((f) => f !== curFace);
      if (!faces.length) break;
      const fi = faces[0];
      const face = m.faces[fi];
      if (face.length !== 4) break;
      ringFaces.add(fi);
      const opp = opposite(face, curEdge[0], curEdge[1]);
      if (!opp) break;
      const key = edgeKey(opp[0], opp[1]);
      if (ringEdges.has(key)) break;
      curFace = fi;
      curEdge = opp;
    }
  };
  const startFaces = edgeFaces.get(edgeKey(startEdge[0], startEdge[1])) ?? [];
  if (!startFaces.length) return null;
  ringFaces.add(startFaces[0]);
  walk(startEdge, null);
  walk([startEdge[1], startEdge[0]], null);

  const out = cloneMesh(m);
  const mids = new Map<string, number>();
  const getMid = (a: number, b: number) => {
    const k = edgeKey(a, b);
    const hit = mids.get(k);
    if (hit !== undefined) return hit;
    const p = getVertex(m, a);
    const q = getVertex(m, b);
    out.positions.push((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
    const idx = out.positions.length / 3 - 1;
    mids.set(k, idx);
    return idx;
  };
  const additions: number[][] = [];
  for (const fi of ringFaces) {
    const f = m.faces[fi];
    if (f.length !== 4) continue;
    let k = -1;
    for (let i = 0; i < 4; i++) {
      const e1 = edgeKey(f[i], f[(i + 1) % 4]);
      const e2 = edgeKey(f[(i + 2) % 4], f[(i + 3) % 4]);
      if (ringEdges.has(e1) && ringEdges.has(e2)) { k = i; break; }
    }
    if (k < 0) continue;
    const m0 = getMid(f[k], f[(k + 1) % 4]);
    const m1 = getMid(f[(k + 3) % 4], f[(k + 2) % 4]);
    out.faces[fi] = [f[k], m0, m1, f[(k + 3) % 4]];
    additions.push([m0, f[(k + 1) % 4], f[(k + 2) % 4], m1]);
  }
  out.faces.push(...additions);
  return { mesh: out, verts: [...mids.values()], edges: [], faces: [] };
}

export function transformVertices(
  m: MeshData, verts: number[], pivot: Vec3, translate: Vec3, rotate: Vec3, scale: Vec3,
): MeshData {
  const out = cloneMesh(m);
  const set = new Set(verts);
  const cx = Math.cos(rotate[0]), sx = Math.sin(rotate[0]);
  const cy = Math.cos(rotate[1]), sy = Math.sin(rotate[1]);
  const cz = Math.cos(rotate[2]), sz = Math.sin(rotate[2]);
  for (let i = 0; i < out.positions.length / 3; i++) {
    if (!set.has(i)) continue;
    let x = (out.positions[i * 3] - pivot[0]) * scale[0];
    let y = (out.positions[i * 3 + 1] - pivot[1]) * scale[1];
    let z = (out.positions[i * 3 + 2] - pivot[2]) * scale[2];
    const y1 = y * cx - z * sx, z1 = y * sx + z * cx;
    const x2 = x * cy + z1 * sy, z2 = -x * sy + z1 * cy;
    const x3 = x2 * cz - y1 * sz, y3 = x2 * sz + y1 * cz;
    out.positions[i * 3] = x3 + pivot[0] + translate[0];
    out.positions[i * 3 + 1] = y3 + pivot[1] + translate[1];
    out.positions[i * 3 + 2] = z2 + pivot[2] + translate[2];
  }
  return out;
}

export function selectedVertsForFaces(m: MeshData, faces: number[]): number[] {
  const s = new Set<number>();
  for (const fi of faces) for (const v of m.faces[fi] ?? []) s.add(v);
  return [...s];
}

export function selectedVertsForEdges(m: MeshData, edges: string[]): number[] {
  const s = new Set<number>();
  for (const k of edges) for (const v of k.split('_')) s.add(Number(v));
  return [...s];
}
