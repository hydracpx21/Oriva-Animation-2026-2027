import type { MeshData, Vec3 } from '../../types';
import { getVertex } from '../geometry/meshData';
import { vertexNormals } from '../modifiers/modifiers';

export type SculptBrush = 'draw' | 'smooth' | 'inflate' | 'pinch' | 'flatten' | 'grab';

const falloff = (d: number, r: number) => {
  const t = Math.max(0, 1 - d / r);
  return t * t * (3 - 2 * t);
};

function neighborMap(m: MeshData): number[][] {
  const nb: number[][] = Array.from({ length: m.positions.length / 3 }, () => []);
  for (const f of m.faces) {
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      if (!nb[a].includes(b)) nb[a].push(b);
      if (!nb[b].includes(a)) nb[b].push(a);
    }
  }
  return nb;
}

export function sculptMesh(
  mesh: MeshData,
  brush: SculptBrush,
  center: Vec3,
  radius: number,
  strength: number,
  delta: Vec3 = [0, 0, 0],
  symmetryX = false,
): MeshData {
  const out: MeshData = { positions: [...mesh.positions], faces: mesh.faces };
  const normals = vertexNormals(mesh);
  const nb = brush === 'smooth' ? neighborMap(mesh) : null;
  const centers: Vec3[] = [center];
  if (symmetryX) centers.push([-center[0], center[1], center[2]]);

  for (const c of centers) {
    const affected: number[] = [];
    for (let i = 0; i < out.positions.length / 3; i++) {
      const p = getVertex(mesh, i);
      const d = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
      if (d > radius) continue;
      affected.push(i);
    }
    if (!affected.length) continue;

    if (brush === 'flatten') {
      const avg: Vec3 = [0, 0, 0];
      for (const i of affected) {
        const p = getVertex(mesh, i);
        avg[0] += p[0]; avg[1] += p[1]; avg[2] += p[2];
      }
      avg[0] /= affected.length; avg[1] /= affected.length; avg[2] /= affected.length;
      const planeNormal: Vec3 = [0, 0, 0];
      for (const i of affected) { planeNormal[0] += normals[i][0]; planeNormal[1] += normals[i][1]; planeNormal[2] += normals[i][2]; }
      const nl = Math.hypot(planeNormal[0], planeNormal[1], planeNormal[2]) || 1;
      planeNormal[0] /= nl; planeNormal[1] /= nl; planeNormal[2] /= nl;
      for (const i of affected) {
        const p = getVertex(mesh, i);
        const d = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
        const f = falloff(d, radius) * strength;
        const dist = (p[0] - avg[0]) * planeNormal[0] + (p[1] - avg[1]) * planeNormal[1] + (p[2] - avg[2]) * planeNormal[2];
        out.positions[i * 3] = p[0] - planeNormal[0] * dist * f;
        out.positions[i * 3 + 1] = p[1] - planeNormal[1] * dist * f;
        out.positions[i * 3 + 2] = p[2] - planeNormal[2] * dist * f;
      }
      continue;
    }

    for (const i of affected) {
      const p = getVertex(mesh, i);
      const d = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
      const f = falloff(d, radius);
      const n = normals[i];
      switch (brush) {
        case 'draw':
        case 'inflate': {
          const amt = f * strength * radius * 0.18;
          out.positions[i * 3] = p[0] + n[0] * amt;
          out.positions[i * 3 + 1] = p[1] + n[1] * amt;
          out.positions[i * 3 + 2] = p[2] + n[2] * amt;
          break;
        }
        case 'smooth': {
          const nbs = nb![i];
          if (!nbs.length) break;
          let ax = 0, ay = 0, az = 0;
          for (const j of nbs) {
            const q = getVertex(mesh, j);
            ax += q[0]; ay += q[1]; az += q[2];
          }
          ax /= nbs.length; ay /= nbs.length; az /= nbs.length;
          const t = f * Math.min(1, strength);
          out.positions[i * 3] = p[0] + (ax - p[0]) * t;
          out.positions[i * 3 + 1] = p[1] + (ay - p[1]) * t;
          out.positions[i * 3 + 2] = p[2] + (az - p[2]) * t;
          break;
        }
        case 'pinch': {
          const t = f * strength * 0.25;
          out.positions[i * 3] = p[0] + (c[0] - p[0]) * t;
          out.positions[i * 3 + 1] = p[1] + (c[1] - p[1]) * t;
          out.positions[i * 3 + 2] = p[2] + (c[2] - p[2]) * t;
          break;
        }
        case 'grab': {
          const t = f;
          out.positions[i * 3] = p[0] + delta[0] * t;
          out.positions[i * 3 + 1] = p[1] + delta[1] * t;
          out.positions[i * 3 + 2] = p[2] + delta[2] * t;
          break;
        }
      }
    }
  }
  return out;
}
