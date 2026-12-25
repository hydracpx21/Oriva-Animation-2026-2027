import * as THREE from 'three';
import type { MeshData, Vec3 } from '../../types';
import {
  cloneMeshData, edgeKey, faceCenter, faceNormal, getVertex, removeUnusedVertices, weld,
} from '../geometry/meshData';

export interface EditResult {
  mesh: MeshData;
  verts: number[];
  edges: string[];
  faces: number[];
}

function appendVertexAttrs(src: MeshData, dst: MeshData, vertexIndices: number[]) {
  const n = vertexIndices.length || 1;
  const vCount = Math.floor(src.positions.length / 3);
  if (dst.uvs && src.uvs && src.uvs.length === vCount * 2) {
    let u = 0, v = 0;
    for (const idx of vertexIndices) { u += src.uvs[idx * 2]; v += src.uvs[idx * 2 + 1]; }
    dst.uvs.push(u / n, v / n);
  }
  if (dst.normals && src.normals && src.normals.length === vCount * 3) {
    let nx = 0, ny = 0, nz = 0;
    for (const idx of vertexIndices) { nx += src.normals[idx * 3]; ny += src.normals[idx * 3 + 1]; nz += src.normals[idx * 3 + 2]; }
    const l = Math.hypot(nx, ny, nz) || 1;
    dst.normals.push(nx / l, ny / l, nz / l);
  }
  if (dst.colors && src.colors && src.colors.length === vCount * 3) {
    let r = 0, g = 0, b = 0;
    for (const idx of vertexIndices) { r += src.colors[idx * 3]; g += src.colors[idx * 3 + 1]; b += src.colors[idx * 3 + 2]; }
    dst.colors.push(r / n, g / n, b / n);
  }
  if (dst.skinIndices && dst.skinWeights && src.skinIndices && src.skinWeights && src.skinIndices.length === vCount * 4) {
    const accum = new Map<number, number>();
    for (const idx of vertexIndices) {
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

export function extrudeFaces(m: MeshData, faceIndices: number[], distance: number): EditResult {
  const out = cloneMeshData(m);
  const selected = new Set(faceIndices);
  const avgNormal: Vec3 = [0, 0, 0];
  for (const fi of selected) {
    const face = m.faces[fi];
    if (!face) continue;
    const n = faceNormal(m, face);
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
    appendVertexAttrs(m, out, [v]);
    const idx = out.positions.length / 3 - 1;
    map.set(v, idx);
    return idx;
  };

  const boundary = new Map<string, [number, number]>();
  for (const fi of selected) {
    const f = m.faces[fi];
    if (!f) continue;
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      const k = edgeKey(a, b);
      const shared = [...selected].some((other) => other !== fi && m.faces[other]?.includes(a) && m.faces[other]?.includes(b));
      if (!shared) boundary.set(k, [a, b]);
    }
  }

  const newFaces: number[] = [];
  for (const fi of selected) {
    const f = m.faces[fi];
    if (!f) continue;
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
  const out = cloneMeshData(m);
  const newFaces: number[] = [];
  const verts: number[] = [];
  for (const fi of faceIndices) {
    const f = m.faces[fi];
    if (!f) continue;
    const c = faceCenter(m, f);
    const inner: number[] = [];
    for (const v of f) {
      const p = getVertex(m, v);
      out.positions.push(
        c[0] + (p[0] - c[0]) * (1 - amount),
        c[1] + (p[1] - c[1]) * (1 - amount),
        c[2] + (p[2] - c[2]) * (1 - amount),
      );
      appendVertexAttrs(m, out, [v]);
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
  const out = cloneMeshData(m);
  const selected = new Set(faceIndices);
  const mids = new Map<string, number>();
  const mid = (a: number, b: number) => {
    const k = edgeKey(a, b);
    const hit = mids.get(k);
    if (hit !== undefined) return hit;
    const p = getVertex(m, a);
    const q = getVertex(m, b);
    out.positions.push((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
    appendVertexAttrs(m, out, [a, b]);
    const idx = out.positions.length / 3 - 1;
    mids.set(k, idx);
    return idx;
  };
  for (const fi of [...selected].sort((a, b) => b - a)) {
    const f = m.faces[fi];
    if (!f) continue;
    if (f.length === 3) {
      const a = mid(f[0], f[1]); const b = mid(f[1], f[2]); const c = mid(f[2], f[0]);
      out.faces.splice(fi, 1,
        [f[0], a, c], [a, f[1], b], [c, b, f[2]], [a, b, c]);
    } else if (f.length === 4) {
      const center = faceCenter(m, f);
      out.positions.push(center[0], center[1], center[2]);
      appendVertexAttrs(m, out, f);
      const c = out.positions.length / 3 - 1;
      const e = f.map((v, i) => mid(v, f[(i + 1) % f.length]));
      out.faces.splice(fi, 1,
        [f[0], e[0], c, e[3]], [f[1], e[1], c, e[0]],
        [f[2], e[2], c, e[1]], [f[3], e[3], c, e[2]]);
    } else {
      const center = faceCenter(m, f);
      out.positions.push(center[0], center[1], center[2]);
      appendVertexAttrs(m, out, f);
      const c = out.positions.length / 3 - 1;
      const pieces = f.map((v, i) => [v, f[(i + 1) % f.length], c]);
      out.faces.splice(fi, 1, ...pieces);
    }
  }
  out.hiddenFaces = undefined;
  return { mesh: out, verts: [], edges: [], faces: [] };
}

function remapHiddenAfterRemoval(hiddenFaces: number[] | undefined, removedSet: Set<number>, totalFaces: number): number[] | undefined {
  if (!hiddenFaces?.length) return undefined;
  const oldToNew = new Map<number, number>();
  let nextIdx = 0;
  for (let fi = 0; fi < totalFaces; fi++) {
    if (!removedSet.has(fi)) {
      oldToNew.set(fi, nextIdx);
      nextIdx++;
    }
  }
  const remapped: number[] = [];
  for (const h of hiddenFaces) {
    const mapped = oldToNew.get(h);
    if (mapped !== undefined) remapped.push(mapped);
  }
  return remapped.length ? remapped : undefined;
}

export function deleteFaces(m: MeshData, faceIndices: number[]): EditResult {
  const del = new Set(faceIndices);
  const cloned = cloneMeshData(m);
  cloned.faces = cloned.faces.filter((_, i) => !del.has(i));
  cloned.hiddenFaces = remapHiddenAfterRemoval(m.hiddenFaces, del, m.faces.length);
  const compact = removeUnusedVertices(cloned);
  return { mesh: compact, verts: [], edges: [], faces: [] };
}

export function deleteVertices(m: MeshData, verts: number[]): EditResult {
  const delVerts = new Set(verts);
  const delFaces = new Set<number>();
  m.faces.forEach((f, fi) => {
    if (f.some((v) => delVerts.has(v))) delFaces.add(fi);
  });
  return deleteFaces(m, [...delFaces]);
}

export function deleteEdges(m: MeshData, edgeKeys: string[]): EditResult {
  const delFaces = new Set(facesTouchingEdges(m, edgeKeys));
  return deleteFaces(m, [...delFaces]);
}

export function flipFaces(m: MeshData, faceIndices: number[]): EditResult {
  const out = cloneMeshData(m);
  for (const fi of faceIndices) {
    if (out.faces[fi]) out.faces[fi] = [...out.faces[fi]].reverse();
  }
  return { mesh: out, verts: [], edges: [], faces: faceIndices };
}

export function mergeSelected(m: MeshData, verts: number[]): EditResult {
  if (verts.length < 2) return { mesh: m, verts, edges: [], faces: [] };
  const out = cloneMeshData(m);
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
  if (out.uvs && out.uvs.length >= (keep + 1) * 2) {
    let u = 0, v = 0;
    for (const idx of verts) { u += m.uvs![idx * 2]; v += m.uvs![idx * 2 + 1]; }
    out.uvs[keep * 2] = u / verts.length;
    out.uvs[keep * 2 + 1] = v / verts.length;
  }
  const remap = new Map<number, number>();
  for (const v of verts) remap.set(v, keep);
  const hiddenOld = m.hiddenFaces?.length ? new Set(m.hiddenFaces) : null;
  const nextFaces: number[][] = [];
  const nextHidden: number[] = [];
  out.faces.forEach((f, oldFi) => {
    const nf: number[] = [];
    for (const v of f) {
      const r = remap.get(v) ?? v;
      if (!nf.length || nf[nf.length - 1] !== r) nf.push(r);
    }
    if (nf.length > 1 && nf[0] === nf[nf.length - 1]) nf.pop();
    if (nf.length >= 3) {
      if (hiddenOld?.has(oldFi)) nextHidden.push(nextFaces.length);
      nextFaces.push(nf);
    }
  });
  out.faces = nextFaces;
  out.hiddenFaces = nextHidden.length ? nextHidden : undefined;
  return { mesh: weld(out, 0.000001), verts: [], edges: [], faces: [] };
}

export function fillHoles(m: MeshData, edgeKeys: string[]): EditResult {
  const out = cloneMeshData(m);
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

  const out = cloneMeshData(m);
  const mids = new Map<string, number>();
  const getMid = (a: number, b: number) => {
    const k = edgeKey(a, b);
    const hit = mids.get(k);
    if (hit !== undefined) return hit;
    const p = getVertex(m, a);
    const q = getVertex(m, b);
    out.positions.push((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
    appendVertexAttrs(m, out, [a, b]);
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
  const out = cloneMeshData(m);
  const set = new Set(verts);
  const cx = Math.cos(rotate[0]), sx = Math.sin(rotate[0]);
  const cy = Math.cos(rotate[1]), sy = Math.sin(rotate[1]);
  const cz = Math.cos(rotate[2]), sz = Math.sin(rotate[2]);
  for (let i = 0; i < out.positions.length / 3; i++) {
    if (!set.has(i)) continue;
    const x = (out.positions[i * 3] - pivot[0]) * scale[0];
    const y = (out.positions[i * 3 + 1] - pivot[1]) * scale[1];
    const z = (out.positions[i * 3 + 2] - pivot[2]) * scale[2];
    const y1 = y * cx - z * sx, z1 = y * sx + z * cx;
    const x2 = x * cy + z1 * sy, z2 = -x * sy + z1 * cy;
    const x3 = x2 * cz - y1 * sz, y3 = x2 * sz + y1 * cz;
    out.positions[i * 3] = x3 + pivot[0] + translate[0];
    out.positions[i * 3 + 1] = y3 + pivot[1] + translate[1];
    out.positions[i * 3 + 2] = z2 + pivot[2] + translate[2];
  }
  return out;
}

export function selectionCentroid(m: MeshData, verts: number[]): Vec3 | null {
  if (!verts.length) return null;
  let x = 0, y = 0, z = 0;
  let count = 0;
  const maxIdx = Math.floor(m.positions.length / 3);
  for (const v of verts) {
    if (v < 0 || v >= maxIdx) continue;
    x += m.positions[v * 3];
    y += m.positions[v * 3 + 1];
    z += m.positions[v * 3 + 2];
    count++;
  }
  if (!count) return null;
  return [x / count, y / count, z / count];
}

export function selectedVertsForFaces(m: MeshData, faces: number[]): number[] {
  const s = new Set<number>();
  for (const fi of faces) for (const v of m.faces[fi] ?? []) s.add(v);
  return [...s];
}

export function selectedVertsForEdges(m: MeshData, edges: string[]): number[] {
  const s = new Set<number>();
  for (const k of edges) {
    for (const v of k.split('_')) {
      const n = Number(v);
      if (Number.isInteger(n)) s.add(n);
    }
  }
  return [...s];
}

export function edgesForFaces(m: MeshData, faces: number[]): string[] {
  const s = new Set<string>();
  for (const fi of faces) {
    const f = m.faces[fi];
    if (!f) continue;
    for (let i = 0; i < f.length; i++) {
      s.add(edgeKey(f[i], f[(i + 1) % f.length]));
    }
  }
  return [...s];
}

export function facesTouchingVertices(m: MeshData, verts: number[]): number[] {
  const vSet = new Set(verts);
  const hidden = m.hiddenFaces?.length ? new Set(m.hiddenFaces) : null;
  const touching: number[] = [];
  const allInside: number[] = [];
  m.faces.forEach((f, fi) => {
    if (hidden?.has(fi)) return;
    if (f.every((v) => vSet.has(v))) allInside.push(fi);
    else if (f.some((v) => vSet.has(v))) touching.push(fi);
  });
  return allInside.length ? allInside : touching;
}

export function facesTouchingEdges(m: MeshData, edgeKeys: string[]): number[] {
  const eSet = new Set(edgeKeys);
  const hidden = m.hiddenFaces?.length ? new Set(m.hiddenFaces) : null;
  const out: number[] = [];
  m.faces.forEach((f, fi) => {
    if (hidden?.has(fi)) return;
    for (let i = 0; i < f.length; i++) {
      if (eSet.has(edgeKey(f[i], f[(i + 1) % f.length]))) {
        out.push(fi);
        break;
      }
    }
  });
  return out;
}

/**
 * Builds face-to-face adjacency across BOTH shared vertex indices and coincident
 * spatial positions (e.g. UV/normal seams), ignoring hidden faces.
 */
function buildFaceAdjacency(m: MeshData, spatialEps = 1e-4): Map<number, number[]> {
  const hidden = m.hiddenFaces?.length ? new Set(m.hiddenFaces) : null;
  const q = 1 / spatialEps;
  const posKey = (vi: number) =>
    `${Math.round(m.positions[vi * 3] * q)}_${Math.round(m.positions[vi * 3 + 1] * q)}_${Math.round(m.positions[vi * 3 + 2] * q)}`;

  const vertToFaces = new Map<number, number[]>();
  const posToFaces = new Map<string, number[]>();

  m.faces.forEach((f, fi) => {
    if (hidden?.has(fi)) return;
    for (const v of f) {
      let vf = vertToFaces.get(v);
      if (!vf) { vf = []; vertToFaces.set(v, vf); }
      vf.push(fi);

      const pk = posKey(v);
      let pf = posToFaces.get(pk);
      if (!pf) { pf = []; posToFaces.set(pk, pf); }
      pf.push(fi);
    }
  });

  const adj = new Map<number, number[]>();
  m.faces.forEach((f, fi) => {
    if (hidden?.has(fi)) return;
    const neighbors = new Set<number>();
    for (const v of f) {
      for (const nfi of vertToFaces.get(v) ?? []) if (nfi !== fi) neighbors.add(nfi);
      for (const nfi of posToFaces.get(posKey(v)) ?? []) if (nfi !== fi) neighbors.add(nfi);
    }
    adj.set(fi, [...neighbors]);
  });
  return adj;
}

export function selectLinkedFaces(m: MeshData, seedFaces: number[]): number[] {
  if (!seedFaces.length) return [];
  const hidden = m.hiddenFaces?.length ? new Set(m.hiddenFaces) : null;
  const adj = buildFaceAdjacency(m);
  const visited = new Set<number>();
  const queue: number[] = [];
  for (const fi of seedFaces) {
    if (fi >= 0 && fi < m.faces.length && !hidden?.has(fi) && !visited.has(fi)) {
      visited.add(fi);
      queue.push(fi);
    }
  }
  while (queue.length) {
    const cur = queue.shift()!;
    for (const nb of adj.get(cur) ?? []) {
      if (!visited.has(nb)) {
        visited.add(nb);
        queue.push(nb);
      }
    }
  }
  return [...visited].sort((a, b) => a - b);
}

export function hideFaces(m: MeshData, faceIndices: number[]): MeshData {
  const out = cloneMeshData(m);
  const next = new Set(out.hiddenFaces ?? []);
  for (const fi of faceIndices) {
    if (fi >= 0 && fi < out.faces.length) next.add(fi);
  }
  out.hiddenFaces = next.size ? [...next].sort((a, b) => a - b) : undefined;
  return out;
}

export function hideUnselectedFaces(m: MeshData, keepFaces: number[]): MeshData {
  const keep = new Set(keepFaces);
  const next = new Set(m.hiddenFaces ?? []);
  for (let fi = 0; fi < m.faces.length; fi++) {
    if (!keep.has(fi)) next.add(fi);
  }
  const out = cloneMeshData(m);
  out.hiddenFaces = next.size ? [...next].sort((a, b) => a - b) : undefined;
  return out;
}

export function revealAllFaces(m: MeshData): { mesh: MeshData; revealedFaces: number[] } {
  const revealedFaces = [...(m.hiddenFaces ?? [])];
  const out = cloneMeshData(m);
  out.hiddenFaces = undefined;
  return { mesh: out, revealedFaces };
}

export function separateFaces(
  m: MeshData,
  faceIndices: number[],
): { remaining: MeshData; separated: MeshData } {
  const pick = new Set(faceIndices);
  const remClone = cloneMeshData(m);
  remClone.faces = m.faces.filter((_, fi) => !pick.has(fi));
  remClone.hiddenFaces = remapHiddenAfterRemoval(m.hiddenFaces, pick, m.faces.length);

  const sepClone = cloneMeshData(m);
  sepClone.faces = m.faces.filter((_, fi) => pick.has(fi));
  sepClone.hiddenFaces = undefined;

  return {
    remaining: removeUnusedVertices(remClone),
    separated: removeUnusedVertices(sepClone),
  };
}

export function splitLooseIslands(m: MeshData): MeshData[] {
  const hidden = m.hiddenFaces?.length ? new Set(m.hiddenFaces) : null;
  const adj = buildFaceAdjacency(m);
  const visited = new Set<number>();
  const islands: number[][] = [];
  for (let fi = 0; fi < m.faces.length; fi++) {
    if (hidden?.has(fi) || visited.has(fi)) continue;
    const comp: number[] = [];
    const queue = [fi];
    visited.add(fi);
    while (queue.length) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const nb of adj.get(cur) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
    islands.push(comp);
  }
  return islands.map((faceGroup) => {
    const part = cloneMeshData(m);
    part.faces = faceGroup.map((fi) => [...m.faces[fi]]);
    part.hiddenFaces = undefined;
    return removeUnusedVertices(part);
  });
}

export function computeMeshBounds(m: MeshData): {
  min: Vec3;
  max: Vec3;
  center: Vec3;
  size: Vec3;
  geometryCenter: Vec3;
} {
  const vertCount = Math.floor(m.positions.length / 3);
  if (!vertCount) {
    return {
      min: [0, 0, 0],
      max: [0, 0, 0],
      center: [0, 0, 0],
      size: [0, 0, 0],
      geometryCenter: [0, 0, 0],
    };
  }
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let sx = 0, sy = 0, sz = 0;
  for (let i = 0; i < vertCount; i++) {
    const x = m.positions[i * 3];
    const y = m.positions[i * 3 + 1];
    const z = m.positions[i * 3 + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
    sx += x; sy += y; sz += z;
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
    geometryCenter: [sx / vertCount, sy / vertCount, sz / vertCount],
  };
}

export function shiftMeshVertices(m: MeshData, delta: Vec3): MeshData {
  const out = cloneMeshData(m);
  for (let i = 0; i < out.positions.length; i += 3) {
    out.positions[i] += delta[0];
    out.positions[i + 1] += delta[1];
    out.positions[i + 2] += delta[2];
  }
  return out;
}

export function bakeMatrixIntoMesh(m: MeshData, rot: Vec3, scale: Vec3): MeshData {
  const out = cloneMeshData(m);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'XYZ'));
  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 0, 0),
    q,
    new THREE.Vector3(scale[0], scale[1], scale[2]),
  );
  const v = new THREE.Vector3();
  for (let i = 0; i < out.positions.length; i += 3) {
    v.set(out.positions[i], out.positions[i + 1], out.positions[i + 2]).applyMatrix4(mat);
    out.positions[i] = v.x;
    out.positions[i + 1] = v.y;
    out.positions[i + 2] = v.z;
  }
  if (out.normals && out.normals.length === out.positions.length) {
    const nMat = new THREE.Matrix3().getNormalMatrix(mat);
    for (let i = 0; i < out.normals.length; i += 3) {
      v.set(out.normals[i], out.normals[i + 1], out.normals[i + 2]).applyMatrix3(nMat).normalize();
      out.normals[i] = v.x;
      out.normals[i + 1] = v.y;
      out.normals[i + 2] = v.z;
    }
  }
  return out;
}

export function recalculateNormalsOutward(m: MeshData, flip = false): MeshData {
  const out = cloneMeshData(m);
  if (flip) {
    out.faces = out.faces.map((f) => [...f].reverse());
  } else {
    // Check signed volume / outward flux from mesh centroid
    const bounds = computeMeshBounds(out);
    const cx = bounds.center[0];
    const cy = bounds.center[1];
    const cz = bounds.center[2];
    let flux = 0;
    for (const f of out.faces) {
      if (f.length < 3) continue;
      const n = faceNormal(out, f);
      const vx = out.positions[f[0] * 3] - cx;
      const vy = out.positions[f[0] * 3 + 1] - cy;
      const vz = out.positions[f[0] * 3 + 2] - cz;
      flux += vx * n[0] + vy * n[1] + vz * n[2];
    }
    if (flux < 0) {
      out.faces = out.faces.map((f) => [...f].reverse());
    }
  }
  // Recompute smooth vertex normals cleanly
  const vertCount = Math.floor(out.positions.length / 3);
  const acc = new Float32Array(vertCount * 3);
  for (const f of out.faces) {
    const n = faceNormal(out, f);
    for (const vi of f) {
      acc[vi * 3] += n[0];
      acc[vi * 3 + 1] += n[1];
      acc[vi * 3 + 2] += n[2];
    }
  }
  const normals: number[] = new Array(vertCount * 3);
  for (let i = 0; i < vertCount; i++) {
    const x = acc[i * 3], y = acc[i * 3 + 1], z = acc[i * 3 + 2];
    const l = Math.hypot(x, y, z) || 1;
    normals[i * 3] = x / l;
    normals[i * 3 + 1] = y / l;
    normals[i * 3 + 2] = z / l;
  }
  out.normals = normals;
  return out;
}

export function generateBoxUvs(m: MeshData, tiling = 1): MeshData {
  const out = cloneMeshData(m);
  const vertCount = Math.floor(out.positions.length / 3);
  const bounds = computeMeshBounds(out);
  const span = Math.max(0.001, bounds.size[0], bounds.size[1], bounds.size[2]);
  const vertNorm = new Float32Array(vertCount * 3);
  for (const f of out.faces) {
    const n = faceNormal(out, f);
    for (const vi of f) {
      vertNorm[vi * 3] += n[0];
      vertNorm[vi * 3 + 1] += n[1];
      vertNorm[vi * 3 + 2] += n[2];
    }
  }
  const uvs = new Array<number>(vertCount * 2);
  for (let i = 0; i < vertCount; i++) {
    const x = (out.positions[i * 3] - bounds.min[0]) / span;
    const y = (out.positions[i * 3 + 1] - bounds.min[1]) / span;
    const z = (out.positions[i * 3 + 2] - bounds.min[2]) / span;
    const nx = Math.abs(vertNorm[i * 3]);
    const ny = Math.abs(vertNorm[i * 3 + 1]);
    const nz = Math.abs(vertNorm[i * 3 + 2]);
    let u = x, v = y;
    if (nx >= ny && nx >= nz) { u = z; v = y; }
    else if (ny >= nx && ny >= nz) { u = x; v = z; }
    uvs[i * 2] = u * tiling;
    uvs[i * 2 + 1] = v * tiling;
  }
  out.uvs = uvs;
  return out;
}

export function normalizeUvs(m: MeshData): MeshData {
  if (!m.uvs || m.uvs.length < 2) return generateBoxUvs(m, 1);
  const out = cloneMeshData(m);
  const uvs = out.uvs!;
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (let i = 0; i < uvs.length; i += 2) {
    if (uvs[i] < minU) minU = uvs[i];
    if (uvs[i + 1] < minV) minV = uvs[i + 1];
    if (uvs[i] > maxU) maxU = uvs[i];
    if (uvs[i + 1] > maxV) maxV = uvs[i + 1];
  }
  const du = Math.max(1e-5, maxU - minU);
  const dv = Math.max(1e-5, maxV - minV);
  const s = Math.max(du, dv);
  for (let i = 0; i < uvs.length; i += 2) {
    uvs[i] = (uvs[i] - minU) / s;
    uvs[i + 1] = (uvs[i + 1] - minV) / s;
  }
  return out;
}
