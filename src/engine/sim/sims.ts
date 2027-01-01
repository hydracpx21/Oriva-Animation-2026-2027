import * as THREE from 'three';
import type {
  ClothData,
  ColliderComponentKind,
  ColliderData,
  ColliderShape,
  HairData,
  ParticleData,
  PhysicsBodyType,
  SceneObject,
  TerrainData,
  Transform,
  Vec3,
} from '../../types';
import { hexToRgb } from '../../lib/utils';

const rng = (seed: number) => {
  let s = seed || 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
};

/* ------------------------------------------------------------------ */
/* Particles                                                           */
/* ------------------------------------------------------------------ */

interface Particle {
  p: Vec3; v: Vec3; age: number; life: number;
}

export class ParticleSystem {
  particles: Particle[] = [];
  paused = false;
  private acc = 0;
  private rand: () => number;

  constructor(public data: ParticleData) {
    this.rand = rng(data.seed || 7);
    this.reset();
  }

  reset() {
    this.particles = [];
    this.acc = 0;
    this.paused = false;
    const n = Math.max(1, Math.min(20000, this.data.count));
    for (let i = 0; i < n; i++) {
      const life = this.data.lifetime * (0.5 + this.rand() * 0.5);
      this.particles.push(this.spawn(this.rand() * life, life));
    }
  }

  burst(count = 24) {
    const n = Math.max(1, Math.min(2000, Math.round(count)));
    for (let i = 0; i < n; i++) {
      const life = this.data.lifetime * (0.45 + this.rand() * 0.55);
      if (this.particles.length < 20000) {
        this.particles.push(this.spawn(0, life));
      } else {
        this.particles[i % this.particles.length] = this.spawn(0, life);
      }
    }
  }

  private spawn(age: number, life: number): Particle {
    const d = this.data;
    const r = this.rand;
    let p: Vec3 = [0, 0, 0];
    if (d.emitter === 'sphere') {
      const th = r() * Math.PI * 2, ph = Math.acos(2 * r() - 1), rad = d.radius * Math.cbrt(r());
      p = [Math.sin(ph) * Math.cos(th) * rad, Math.cos(ph) * rad, Math.sin(ph) * Math.sin(th) * rad];
    } else if (d.emitter === 'box') {
      p = [(r() - 0.5) * d.radius * 2, (r() - 0.5) * d.radius * 2, (r() - 0.5) * d.radius * 2];
    } else if (d.emitter === 'disc') {
      const th = r() * Math.PI * 2, rad = Math.sqrt(r()) * d.radius;
      p = [Math.cos(th) * rad, 0, Math.sin(th) * rad];
    }
    const spread = d.spread;
    const v: Vec3 = [
      (r() - 0.5) * 2 * spread * d.speed,
      (0.6 + r() * 0.6) * d.speed,
      (r() - 0.5) * 2 * spread * d.speed,
    ];
    return { p, v, age, life };
  }

  step(dt: number, densityScale = 1) {
    const d = this.data;
    const scale = Math.max(0.25, Math.min(1.5, densityScale || 1));
    const n = Math.max(1, Math.min(20000, Math.round(d.count * scale)));
    if (this.particles.length > n) {
      this.particles.length = n;
    }
    if (!this.paused) this.acc += dt * d.rate * scale;
    for (const pt of this.particles) {
      pt.age += dt;
      pt.v[1] -= d.gravity * dt;
      pt.v[0] *= 1 - 0.4 * dt;
      pt.v[2] *= 1 - 0.4 * dt;
      pt.p[0] += pt.v[0] * dt;
      pt.p[1] += pt.v[1] * dt;
      pt.p[2] += pt.v[2] * dt;
      if (pt.age >= pt.life) {
        if (!this.paused && this.particles.length <= n) Object.assign(pt, this.spawn(0, d.lifetime * (0.5 + this.rand() * 0.5)));
        else pt.age = pt.life;
      }
    }
    if (!this.paused && this.acc >= 1 && this.particles.length < n) {
      this.particles.push(this.spawn(0, d.lifetime * (0.5 + this.rand() * 0.5)));
      this.acc = 0;
    }
  }

  buildGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const n = this.particles.length;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const alpha = new Float32Array(n);
    this.fillArrays(pos, col, size, alpha, n);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
    g.setDrawRange(0, n);
    return g;
  }

  private fillArrays(pos: Float32Array, col: Float32Array, size: Float32Array, alpha: Float32Array, n: number): void {
    const c0 = hexToRgb(this.data.color);
    const c1 = hexToRgb(this.data.colorEnd);
    const baseSize = this.data.size;
    const dSize = this.data.sizeEnd - baseSize;
    const dR = c1[0] - c0[0];
    const dG = c1[1] - c0[1];
    const dB = c1[2] - c0[2];
    for (let i = 0; i < n; i++) {
      const p = this.particles[i];
      const i3 = i * 3;
      pos[i3] = p.p[0]; pos[i3 + 1] = p.p[1]; pos[i3 + 2] = p.p[2];
      const t = Math.min(1, p.age / Math.max(0.001, p.life));
      col[i3] = c0[0] + dR * t;
      col[i3 + 1] = c0[1] + dG * t;
      col[i3 + 2] = c0[2] + dB * t;
      size[i] = baseSize + dSize * t;
      alpha[i] = 1 - t * t * t;
    }
  }

  updateGeometry(geo: THREE.BufferGeometry): boolean {
    const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    const colAttr = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
    const sizeAttr = geo.getAttribute('aSize') as THREE.BufferAttribute | undefined;
    const alphaAttr = geo.getAttribute('aAlpha') as THREE.BufferAttribute | undefined;
    const n = this.particles.length;
    if (!posAttr || !colAttr || !sizeAttr || !alphaAttr || n > sizeAttr.count) {
      return false;
    }
    this.fillArrays(
      posAttr.array as Float32Array,
      colAttr.array as Float32Array,
      sizeAttr.array as Float32Array,
      alphaAttr.array as Float32Array,
      n,
    );
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
    geo.setDrawRange(0, n);
    return true;
  }
}

export const PARTICLE_VERTEX = `
attribute float aSize;
attribute float aAlpha;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = color;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * (320.0 / max(0.05, -mv.z));
  gl_Position = projectionMatrix * mv;
}`;

export const PARTICLE_FRAGMENT = `
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - vec2(0.5);
  float d = length(c);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.08, d) * vAlpha;
  gl_FragColor = vec4(vColor, a);
}`;

export function particleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: PARTICLE_VERTEX,
    fragmentShader: PARTICLE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    blending: THREE.NormalBlending,
  });
}

/* ------------------------------------------------------------------ */
/* Cloth                                                               */
/* ------------------------------------------------------------------ */

export class ClothSim {
  positions: Vec3[] = [];
  prev: Vec3[] = [];
  pinned: boolean[] = [];
  cols: number;
  rows: number;
  constraints: Array<[number, number, number]> = [];
  private time = 0;

  constructor(public data: ClothData) {
    this.cols = Math.max(3, Math.floor(data.cols));
    this.rows = Math.max(3, Math.floor(data.rows));
    this.reset();
  }

  reset() {
    const d = this.data;
    this.positions = [];
    this.prev = [];
    this.pinned = [];
    this.constraints = [];
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const x = (c / (this.cols - 1) - 0.5) * d.width;
        const y = d.height - (r / (this.rows - 1)) * d.height;
        this.positions.push([x, y, 0]);
        this.prev.push([x, y, 0]);
        const pinTop = d.pinTop && r === 0;
        const pinCorner = d.pinCorners && (r === 0 && (c === 0 || c === this.cols - 1));
        this.pinned.push(pinTop || pinCorner);
      }
    }
    const idx = (r: number, c: number) => r * this.cols + c;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        if (c < this.cols - 1) this.constraints.push([idx(r, c), idx(r, c + 1), d.width / (this.cols - 1)]);
        if (r < this.rows - 1) this.constraints.push([idx(r, c), idx(r + 1, c), d.height / (this.rows - 1)]);
        if (c < this.cols - 1 && r < this.rows - 1) {
          this.constraints.push([idx(r, c), idx(r + 1, c + 1), Math.hypot(d.width / (this.cols - 1), d.height / (this.rows - 1))]);
          this.constraints.push([idx(r, c + 1), idx(r + 1, c), Math.hypot(d.width / (this.cols - 1), d.height / (this.rows - 1))]);
        }
      }
    }
    this.time = 0;
  }

  step(dt: number) {
    const d = this.data;
    this.time += dt;
    const damp = Math.max(0, 1 - d.damping * dt);
    const g = d.gravity * dt * dt;
    for (let i = 0; i < this.positions.length; i++) {
      if (this.pinned[i]) continue;
      const p = this.positions[i];
      const q = this.prev[i];
      const vx = (p[0] - q[0]) * damp;
      const vy = (p[1] - q[1]) * damp;
      const vz = (p[2] - q[2]) * damp;
      q[0] = p[0]; q[1] = p[1]; q[2] = p[2];
      const wind = Math.sin(this.time * 1.7 + p[0] * 2.2 + p[1]) * d.wind * dt * dt;
      p[0] += vx + wind * 0.4;
      p[1] += vy - g;
      p[2] += vz + wind;
    }
    const iters = Math.max(1, Math.min(8, Math.round(d.stiffness * 5)));
    for (let k = 0; k < iters; k++) {
      for (const [a, b, rest] of this.constraints) {
        const pa = this.positions[a], pb = this.positions[b];
        const dx = pb[0] - pa[0], dy = pb[1] - pa[1], dz = pb[2] - pa[2];
        const dist = Math.hypot(dx, dy, dz) || 0.0001;
        const diff = (dist - rest) / dist * 0.5;
        const wa = this.pinned[a] ? 0 : 1, wb = this.pinned[b] ? 0 : 1;
        const tw = wa + wb || 1;
        if (wa) { pa[0] += dx * diff * (2 * wa / tw); pa[1] += dy * diff * (2 * wa / tw); pa[2] += dz * diff * (2 * wa / tw); }
        if (wb) { pb[0] -= dx * diff * (2 * wb / tw); pb[1] -= dy * diff * (2 * wb / tw); pb[2] -= dz * diff * (2 * wb / tw); }
      }
    }
  }

  buildGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(this.positions.length * 3);
    this.positions.forEach((p, i) => { pos[i * 3] = p[0]; pos[i * 3 + 1] = p[1]; pos[i * 3 + 2] = p[2]; });
    const idx: number[] = [];
    for (let r = 0; r < this.rows - 1; r++) {
      for (let c = 0; c < this.cols - 1; c++) {
        const a = r * this.cols + c, b = a + 1, d2 = a + this.cols, e = d2 + 1;
        idx.push(a, d2, e, a, e, b);
      }
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  updateGeometry(g: THREE.BufferGeometry) {
    const attr = g.getAttribute('position') as THREE.BufferAttribute;
    this.positions.forEach((p, i) => attr.setXYZ(i, p[0], p[1], p[2]));
    attr.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }
}

/* ------------------------------------------------------------------ */
/* Hair                                                                */
/* ------------------------------------------------------------------ */

export class HairSim {
  strands: Vec3[][] = [];
  rest: Vec3[][] = [];
  private time = 0;

  constructor(public data: HairData) {
    this.reset();
  }

  reset() {
    const d = this.data;
    const r = rng(d.seed || 3);
    this.strands = [];
    this.rest = [];
    const strands = Math.max(1, Math.min(3000, d.strands));
    const segs = Math.max(2, Math.min(30, d.segments));
    for (let s = 0; s < strands; s++) {
      const ang = r() * Math.PI * 2;
      const rad = Math.sqrt(r()) * d.radius;
      const base: Vec3 = [Math.cos(ang) * rad, 0, Math.sin(ang) * rad];
      const pts: Vec3[] = [base];
      const dirOut = Math.hypot(base[0], base[2]) || 1;
      for (let i = 1; i <= segs; i++) {
        const t = i / segs;
        pts.push([
          base[0] + (base[0] / dirOut) * d.length * t * 0.25 + (r() - 0.5) * 0.01,
          -d.length * t + d.length * t * t * 0.15,
          base[2] + (base[2] / dirOut) * d.length * t * 0.25 + (r() - 0.5) * 0.01,
        ]);
      }
      this.strands.push(pts.map((p) => [...p] as Vec3));
      this.rest.push(pts.map((p) => [...p] as Vec3));
    }
    this.time = 0;
  }

  step(dt: number) {
    const d = this.data;
    this.time += dt;
    const g = d.gravity * dt * dt;
    for (let s = 0; s < this.strands.length; s++) {
      const strand = this.strands[s];
      const rest = this.rest[s];
      for (let i = 1; i < strand.length; i++) {
        const p = strand[i];
        const vx = (p[0] - strand[i - 1][0]) * 0.02;
        const vz = (p[2] - strand[i - 1][2]) * 0.02;
        p[0] += vx * d.stiffness;
        p[2] += vz * d.stiffness;
        p[1] -= g;
        const wind = Math.sin(this.time * 2.1 + i * 0.4 + s * 0.1) * d.wind * 0.0015 * i;
        p[0] += wind;
        p[2] += wind * 0.6;
        // shape memory
        p[0] += (rest[i][0] - p[0]) * d.stiffness * 0.12;
        p[1] += (rest[i][1] - p[1]) * d.stiffness * 0.06;
        p[2] += (rest[i][2] - p[2]) * d.stiffness * 0.12;
      }
      // enforce segment length
      for (let iter = 0; iter < 2; iter++) {
        for (let i = 1; i < strand.length; i++) {
          const a = strand[i - 1], b = strand[i];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 0.0001;
          const target = d.length / (strand.length - 1);
          const diff = (len - target) / len;
          b[0] -= (b[0] - a[0]) * diff;
          b[1] -= (b[1] - a[1]) * diff;
          b[2] -= (b[2] - a[2]) * diff;
        }
      }
    }
  }

  buildGeometry(): THREE.BufferGeometry {
    const verts: number[] = [];
    for (const strand of this.strands) {
      for (let i = 0; i < strand.length - 1; i++) {
        verts.push(...strand[i], ...strand[i + 1]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    return g;
  }

  updateGeometry(g: THREE.BufferGeometry) {
    const verts: number[] = [];
    for (const strand of this.strands) {
      for (let i = 0; i < strand.length - 1; i++) verts.push(...strand[i], ...strand[i + 1]);
    }
    const attr = g.getAttribute('position') as THREE.BufferAttribute;
    if (attr.array.length === verts.length) {
      (attr.array as Float32Array).set(verts);
      attr.needsUpdate = true;
      g.computeBoundingSphere();
    }
  }
}

/* ------------------------------------------------------------------ */
/* Rigid bodies & Colliders (Godot 4-inspired 2D & 3D Physics)         */
/* ------------------------------------------------------------------ */

import { sampleTerrainHeight } from '../terrain/TerrainSystem';
import { engineEvents } from '../core/EventBus';

export interface BodyColliderShape {
  id: string;
  componentKind: ColliderComponentKind;
  enabled: boolean;
  shape: ColliderShape;
  isTrigger: boolean;
  oneWay: boolean;
  offset: Vec3;
  rotation: Vec3;
  halfExtents: Vec3;
  radius: number;
  height: number;
  segmentEnd: Vec3;
  points: Array<[number, number]>;
  convexParts: Array<Array<[number, number]>>;
  extrudeHalfZ: number;
  /** Optional local triangle vertices for trimesh/convex shapes (9 floats per tri). */
  meshTriangles?: Float32Array;
  /** Precomputed local AABBs for each triangle (6 floats per tri: minX,minY,minZ,maxX,maxY,maxZ). */
  triBounds?: Float32Array;
  /** Overall local AABB for trimesh fast rejection: [minX,minY,minZ,maxX,maxY,maxZ]. */
  triAabb?: [number, number, number, number, number, number];
  collisionLayer: number;
  collisionMask: number;
  /** Conservative local bounding radius around shape offset for fast broadphase AABB. */
  localBoundRadius: number;
}

export interface BodyState {
  id: string;
  pos: Vec3;
  vel: Vec3;
  rot: Vec3;
  spin: Vec3;
  radius: number;
  bottomOffset: number;
  halfX: number;
  halfY: number;
  halfZ: number;
  mass: number;
  useGravity: boolean;
  gravityScale: number;
  restitution: number;
  friction: number;
  lockRotation: boolean;
  bodyType: PhysicsBodyType;
  isStatic: boolean;
  isTrigger: boolean;
  shape: ColliderShape;
  shapes: BodyColliderShape[];
  collidingWith: Set<string>;
  triggeringWith: Set<string>;
  is2d: boolean;
  grounded: boolean;
  sleeping: boolean;
  sleepTimer: number;
  base: Vec3;
  baseRot: Vec3;
  rest: number;
  suspendGravity?: boolean;
  terrain?: { data: TerrainData; transform: Transform };
  /** Cached world AABB updated once per substep for O(1) broadphase rejection. */
  aabbMinX: number;
  aabbMinY: number;
  aabbMinZ: number;
  aabbMaxX: number;
  aabbMaxY: number;
  aabbMaxZ: number;
  broadRadius: number;
}

export interface AddBodyOptions {
  radius: number;
  bottomOffset?: number;
  halfX?: number;
  halfY?: number;
  halfZ?: number;
  mass?: number;
  useGravity?: boolean;
  gravityScale?: number;
  restitution?: number;
  friction?: number;
  lockRotation?: boolean;
  bodyType?: PhysicsBodyType;
  isStatic?: boolean;
  isTrigger?: boolean;
  shape?: ColliderShape;
  shapes?: BodyColliderShape[];
  is2d?: boolean;
  terrain?: { data: TerrainData; transform: Transform };
}

export interface RaycastHit {
  bodyId: string;
  distance: number;
  point: Vec3;
  normal: Vec3;
}

export interface MoveCollideResult {
  hit: boolean;
  otherId: string;
  normal: Vec3;
  point: Vec3;
  grounded: boolean;
  wall: boolean;
  ceiling: boolean;
  deltaMoved: Vec3;
}

/* --------------------- Polygon & Geometry Helpers ------------------ */

export function polygonSignedArea2D(pts: ReadonlyArray<[number, number]>): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a * 0.5;
}

function pointInTriangle2D(px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
  const c1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  const c2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
  const c3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
  return c1 >= -1e-6 && c2 >= -1e-6 && c3 >= -1e-6;
}

/** Ear-clipping 2D triangulator producing CCW triangles for convex and concave polygons. */
export function triangulatePolygon2D(rawPts: ReadonlyArray<[number, number]>): Array<Array<[number, number]>> {
  const pts: Array<[number, number]> = [];
  for (const p of rawPts) {
    if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 1e-5) {
      pts.push([p[0], p[1]]);
    }
  }
  if (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-5) {
    pts.pop();
  }
  if (pts.length < 3) {
    return [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]], [[-0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]];
  }
  if (polygonSignedArea2D(pts) < 0) pts.reverse();
  if (pts.length === 3) return [pts];

  const remaining = pts.map((_, i) => i);
  const tris: Array<Array<[number, number]>> = [];
  let guard = 0;
  while (remaining.length > 3 && guard < 256) {
    guard++;
    let clipped = false;
    const n = remaining.length;
    for (let i = 0; i < n; i++) {
      const i0 = remaining[(i - 1 + n) % n];
      const i1 = remaining[i];
      const i2 = remaining[(i + 1) % n];
      const a = pts[i0], b = pts[i1], c = pts[i2];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-7) continue;
      let containsOther = false;
      for (let j = 0; j < n; j++) {
        const idx = remaining[j];
        if (idx === i0 || idx === i1 || idx === i2) continue;
        if (pointInTriangle2D(pts[idx][0], pts[idx][1], a[0], a[1], b[0], b[1], c[0], c[1])) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        tris.push([a, b, c]);
        remaining.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (remaining.length === 3) {
    tris.push([pts[remaining[0]], pts[remaining[1]], pts[remaining[2]]]);
  }
  if (tris.length === 0) {
    for (let i = 1; i < pts.length - 1; i++) {
      tris.push([pts[0], pts[i], pts[i + 1]]);
    }
  }
  return tris;
}

export function buildBodyColliderShape(
  raw: ColliderData | undefined,
  fallback: {
    id?: string;
    shape: ColliderShape;
    halfX: number;
    halfY: number;
    halfZ: number;
    radius: number;
    height?: number;
    center?: Vec3;
    isTrigger?: boolean;
    scale?: Vec3;
    segmentEnd?: Vec3;
    meshTriangles?: Float32Array;
  },
): BodyColliderShape {
  const sc = fallback.scale ?? [1, 1, 1];
  const signX = sc[0] < 0 ? -1 : 1;
  const signY = sc[1] < 0 ? -1 : 1;
  const signZ = sc[2] < 0 ? -1 : 1;
  const sx = Math.max(1e-4, Math.abs(sc[0]));
  const sy = Math.max(1e-4, Math.abs(sc[1]));
  const sz = Math.max(1e-4, Math.abs(sc[2]));
  const shape: ColliderShape = raw?.shape ?? fallback.shape ?? 'auto';
  const componentKind: ColliderComponentKind = raw?.componentKind
    ?? (shape === 'polygon' ? 'CollisionPolygon' : 'CollisionShape');

  const baseSize = raw?.size;
  const hx = Math.max(0.001, baseSize ? Math.abs(baseSize[0]) * 0.5 * sx : fallback.halfX);
  let hy = Math.max(0.001, baseSize ? Math.abs(baseSize[1]) * 0.5 * sy : fallback.halfY);
  const hz = Math.max(0.001, baseSize ? Math.abs(baseSize[2]) * 0.5 * sz : fallback.halfZ);
  if (shape === 'plane') hy = Math.max(0.02, hy);

  const radius = Math.max(0.001, raw?.radius !== undefined ? Math.abs(raw.radius) * Math.max(sx, sz) : fallback.radius);
  const height = shape === 'cylinder'
    ? Math.max(0.005, raw?.height !== undefined ? Math.abs(raw.height) * sy : (fallback.height ?? Math.max(hy * 2, 0.5)))
    : Math.max(radius * 2, raw?.height !== undefined ? Math.abs(raw.height) * sy : (fallback.height ?? Math.max(hy * 2, radius * 2)));

  // raw.center is in local pre-scale coordinates; fallback.center is already in world-meter coordinates.
  const offset: Vec3 = raw?.center
    ? [raw.center[0] * sx * signX, raw.center[1] * sy * signY, raw.center[2] * sz * signZ]
    : fallback.center
      ? [fallback.center[0], fallback.center[1], fallback.center[2]]
      : [0, 0, 0];
  if (shape === 'plane' && !raw?.center) {
    offset[1] -= hy;
  }

  const rawSegEnd = raw?.segmentEnd ?? fallback.segmentEnd ?? [0, -1, 0];
  const segmentEnd: Vec3 = [rawSegEnd[0] * sx * signX, rawSegEnd[1] * sy * signY, rawSegEnd[2] * sz * signZ];

  const rawPts = raw?.points && raw.points.length >= 3
    ? raw.points
    : ([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as Array<[number, number]>);
  const scaledPts: Array<[number, number]> = rawPts.map(([px, py]) => [px * sx * signX, py * sy * signY]);
  const convexParts = shape === 'polygon' ? triangulatePolygon2D(scaledPts) : [];
  const extrudeHalfZ = Math.max(0.005, ((raw?.extrudeDepth ?? 1) * 0.5) * sz);
  const meshTriangles = raw?.shape === 'trimesh' || shape === 'trimesh' || shape === 'convex'
    ? fallback.meshTriangles
    : undefined;

  let triBounds: Float32Array | undefined;
  let triAabb: [number, number, number, number, number, number] | undefined;

  let localBoundRadius = Math.hypot(hx, hy, hz);
  if (shape === 'sphere') {
    localBoundRadius = radius;
  } else if (shape === 'capsule') {
    localBoundRadius = Math.max(radius, height * 0.5);
  } else if (shape === 'cylinder') {
    localBoundRadius = Math.hypot(radius, height * 0.5);
  } else if (shape === 'segment') {
    localBoundRadius = Math.max(0.05, Math.hypot(segmentEnd[0], segmentEnd[1], segmentEnd[2]) + radius * 0.15);
  } else if (shape === 'polygon') {
    let maxP = 0.05;
    for (let i = 0; i < scaledPts.length; i++) {
      const d = Math.hypot(scaledPts[i][0], scaledPts[i][1]);
      if (d > maxP) maxP = d;
    }
    localBoundRadius = Math.hypot(maxP, extrudeHalfZ);
  } else if (shape === 'trimesh' && meshTriangles && meshTriangles.length >= 9) {
    const triCount = Math.floor(meshTriangles.length / 9);
    triBounds = new Float32Array(triCount * 6);
    let gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity;
    let gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity;
    let maxD2 = 0.01;
    for (let t = 0; t < triCount; t++) {
      const i = t * 9;
      const ax = meshTriangles[i], ay = meshTriangles[i + 1], az = meshTriangles[i + 2];
      const bx = meshTriangles[i + 3], by = meshTriangles[i + 4], bz = meshTriangles[i + 5];
      const cx = meshTriangles[i + 6], cy = meshTriangles[i + 7], cz = meshTriangles[i + 8];
      const minX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
      const maxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
      const minY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
      const maxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
      const minZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
      const maxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);
      const b = t * 6;
      triBounds[b] = minX; triBounds[b + 1] = minY; triBounds[b + 2] = minZ;
      triBounds[b + 3] = maxX; triBounds[b + 4] = maxY; triBounds[b + 5] = maxZ;
      if (minX < gMinX) gMinX = minX; if (maxX > gMaxX) gMaxX = maxX;
      if (minY < gMinY) gMinY = minY; if (maxY > gMaxY) gMaxY = maxY;
      if (minZ < gMinZ) gMinZ = minZ; if (maxZ > gMaxZ) gMaxZ = maxZ;
      const da = ax * ax + ay * ay + az * az;
      const db = bx * bx + by * by + bz * bz;
      const dc = cx * cx + cy * cy + cz * cz;
      if (da > maxD2) maxD2 = da;
      if (db > maxD2) maxD2 = db;
      if (dc > maxD2) maxD2 = dc;
    }
    if (Number.isFinite(gMinX)) {
      triAabb = [gMinX, gMinY, gMinZ, gMaxX, gMaxY, gMaxZ];
    }
    localBoundRadius = Math.sqrt(maxD2);
  }

  return {
    id: raw?.id ?? fallback.id ?? 'col_0',
    componentKind,
    enabled: raw?.enabled !== false,
    shape,
    isTrigger: Boolean(raw?.isTrigger ?? fallback.isTrigger),
    oneWay: Boolean(raw?.oneWay),
    offset,
    rotation: raw?.rotation ? [...raw.rotation] : [0, 0, 0],
    halfExtents: [hx, hy, hz],
    radius,
    height,
    segmentEnd,
    points: scaledPts,
    convexParts,
    extrudeHalfZ,
    meshTriangles,
    triBounds,
    triAabb,
    collisionLayer: raw?.collisionLayer ?? 1,
    collisionMask: raw?.collisionMask ?? 1,
    localBoundRadius,
  };
}

/* --------------------- Zero-Alloc Math Scratch --------------------- */

const _eTmp = new THREE.Euler(0, 0, 0, 'XYZ');
const _qBody = new THREE.Quaternion();
const _qShape = new THREE.Quaternion();
const _qWorld = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const _vOff = new THREE.Vector3();
const _vCenterA = new THREE.Vector3();
const _vCenterB = new THREE.Vector3();
const _vTmp1 = new THREE.Vector3();
const _vTmp2 = new THREE.Vector3();
const _vTmp3 = new THREE.Vector3();
const _vSegA0 = new THREE.Vector3();
const _vSegA1 = new THREE.Vector3();
const _vSegB0 = new THREE.Vector3();
const _vSegB1 = new THREE.Vector3();
const _axA0 = new THREE.Vector3();
const _axA1 = new THREE.Vector3();
const _axA2 = new THREE.Vector3();
const _axB0 = new THREE.Vector3();
const _axB1 = new THREE.Vector3();
const _axB2 = new THREE.Vector3();
const _satAxes: THREE.Vector3[] = Array.from({ length: 24 }, () => new THREE.Vector3());
const _vertsA: THREE.Vector3[] = Array.from({ length: 8 }, () => new THREE.Vector3());
const _vertsB: THREE.Vector3[] = Array.from({ length: 8 }, () => new THREE.Vector3());

interface Contact {
  nx: number;
  ny: number;
  nz: number;
  depth: number;
  px: number;
  py: number;
  pz: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function layersCanCollide(a: BodyColliderShape, b: BodyColliderShape): boolean {
  if (!a.enabled || !b.enabled) return false;
  return (a.collisionLayer & b.collisionMask) !== 0 || (b.collisionLayer & a.collisionMask) !== 0;
}

function computeShapeWorldPose(body: BodyState, shape: BodyColliderShape, outCenter: THREE.Vector3, outQuat: THREE.Quaternion, is2d: boolean) {
  if (is2d) {
    _eTmp.set(0, 0, body.rot[2], 'XYZ');
    _qBody.setFromEuler(_eTmp);
    _eTmp.set(0, 0, shape.rotation[2], 'XYZ');
    _qShape.setFromEuler(_eTmp);
    outQuat.multiplyQuaternions(_qBody, _qShape);
    _vOff.set(shape.offset[0], shape.offset[1], 0).applyQuaternion(_qBody);
    outCenter.set(body.pos[0] + _vOff.x, body.pos[1] + _vOff.y, body.base[2]);
  } else {
    _eTmp.set(body.rot[0], body.rot[1], body.rot[2], 'XYZ');
    _qBody.setFromEuler(_eTmp);
    _eTmp.set(shape.rotation[0], shape.rotation[1], shape.rotation[2], 'XYZ');
    _qShape.setFromEuler(_eTmp);
    outQuat.multiplyQuaternions(_qBody, _qShape);
    _vOff.set(shape.offset[0], shape.offset[1], shape.offset[2]).applyQuaternion(_qBody);
    outCenter.set(body.pos[0] + _vOff.x, body.pos[1] + _vOff.y, body.pos[2] + _vOff.z);
  }
}

function closestPointsSegments(
  p1: THREE.Vector3, q1: THREE.Vector3,
  p2: THREE.Vector3, q2: THREE.Vector3,
  c1: THREE.Vector3, c2: THREE.Vector3,
) {
  const d1x = q1.x - p1.x, d1y = q1.y - p1.y, d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x, d2y = q2.y - p2.y, d2z = q2.z - p2.z;
  const rx = p1.x - p2.x, ry = p1.y - p2.y, rz = p1.z - p2.z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;
  let s = 0, t = 0;

  if (a <= 1e-8 && e <= 1e-8) {
    c1.copy(p1); c2.copy(p2); return;
  }
  if (a <= 1e-8) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-8) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  c1.set(p1.x + d1x * s, p1.y + d1y * s, p1.z + d1z * s);
  c2.set(p2.x + d2x * t, p2.y + d2y * t, p2.z + d2z * t);
}

function closestPointSegmentToPoint(p0: THREE.Vector3, p1: THREE.Vector3, pt: THREE.Vector3, out: THREE.Vector3) {
  const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
  const lenSq = dx * dx + dy * dy + dz * dz;
  if (lenSq <= 1e-8) {
    out.copy(p0);
    return;
  }
  const t = clamp(((pt.x - p0.x) * dx + (pt.y - p0.y) * dy + (pt.z - p0.z) * dz) / lenSq, 0, 1);
  out.set(p0.x + dx * t, p0.y + dy * t, p0.z + dz * t);
}

function closestPointTriangle2D(
  px: number, py: number,
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
): { qx: number; qy: number; inside: boolean } {
  const abx = bx - ax, aby = by - ay;
  const acx = cx - ax, acy = cy - ay;
  const apx = px - ax, apy = py - ay;
  const d1 = abx * apx + aby * apy;
  const d2 = acx * apx + acy * apy;
  if (d1 <= 0 && d2 <= 0) return { qx: ax, qy: ay, inside: false };

  const bpx = px - bx, bpy = py - by;
  const d3 = abx * bpx + aby * bpy;
  const d4 = acx * bpx + acy * bpy;
  if (d3 >= 0 && d4 <= d3) return { qx: bx, qy: by, inside: false };

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return { qx: ax + v * abx, qy: ay + v * aby, inside: false };
  }

  const cpx = px - cx, cpy = py - cy;
  const d5 = abx * cpx + aby * cpy;
  const d6 = acx * cpx + acy * cpy;
  if (d6 >= 0 && d5 <= d6) return { qx: cx, qy: cy, inside: false };

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return { qx: ax + w * acx, qy: ay + w * acy, inside: false };
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return { qx: bx + w * (cx - bx), qy: by + w * (cy - by), inside: false };
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return { qx: ax + abx * v + acx * w, qy: ay + aby * v + acy * w, inside: true };
}

function collideSphereOBB(
  sCenter: THREE.Vector3, sRadius: number,
  bCenter: THREE.Vector3, bQuat: THREE.Quaternion, bHalf: Vec3,
  is2d: boolean,
): Contact | null {
  _qInv.copy(bQuat).invert();
  _vTmp1.subVectors(sCenter, bCenter).applyQuaternion(_qInv);
  if (is2d) _vTmp1.z = 0;

  const hx = bHalf[0], hy = bHalf[1], hz = is2d ? 1e6 : bHalf[2];
  const lx = _vTmp1.x, ly = _vTmp1.y, lz = is2d ? 0 : _vTmp1.z;
  const cx = clamp(lx, -hx, hx);
  const cy = clamp(ly, -hy, hy);
  const cz = is2d ? 0 : clamp(lz, -hz, hz);

  const dx = lx - cx, dy = ly - cy, dz = is2d ? 0 : lz - cz;
  const distSq = dx * dx + dy * dy + dz * dz;

  let locNx = 0, locNy = 0, locNz = 0, depth = 0;
  if (distSq > 1e-10) {
    const dist = Math.sqrt(distSq);
    if (dist >= sRadius) return null;
    depth = sRadius - dist;
    locNx = -dx / dist;
    locNy = -dy / dist;
    locNz = -dz / dist;
  } else {
    // Sphere center inside box — push out shortest face
    const px = hx - Math.abs(lx);
    const py = hy - Math.abs(ly);
    const pz = is2d ? Infinity : hz - Math.abs(lz);
    if (px <= py && px <= pz) {
      locNx = lx >= 0 ? -1 : 1;
      depth = px + sRadius;
    } else if (py <= pz) {
      locNy = ly >= 0 ? -1 : 1;
      depth = py + sRadius;
    } else {
      locNz = lz >= 0 ? -1 : 1;
      depth = pz + sRadius;
    }
  }

  _vTmp2.set(locNx, locNy, locNz).applyQuaternion(bQuat).normalize();
  if (is2d) _vTmp2.z = 0;
  _vTmp3.set(cx, cy, is2d ? 0 : cz).applyQuaternion(bQuat).add(bCenter);
  return {
    nx: _vTmp2.x, ny: _vTmp2.y, nz: _vTmp2.z,
    depth,
    px: _vTmp3.x, py: _vTmp3.y, pz: _vTmp3.z,
  };
}

function collideSpherePolygon(
  sCenter: THREE.Vector3, sRadius: number,
  pCenter: THREE.Vector3, pQuat: THREE.Quaternion, poly: BodyColliderShape,
  is2d: boolean,
): Contact | null {
  _qInv.copy(pQuat).invert();
  _vTmp1.subVectors(sCenter, pCenter).applyQuaternion(_qInv);
  const lx = _vTmp1.x, ly = _vTmp1.y;
  const lz = is2d ? 0 : _vTmp1.z;
  const hz = poly.extrudeHalfZ;
  if (!is2d && Math.abs(lz) > hz + sRadius) return null;

  let bestDistSq = Infinity;
  let bestQx = lx, bestQy = ly;
  let insideAny = false;

  for (const tri of poly.convexParts) {
    const res = closestPointTriangle2D(
      lx, ly,
      tri[0][0], tri[0][1],
      tri[1][0], tri[1][1],
      tri[2][0], tri[2][1],
    );
    if (res.inside) {
      insideAny = true;
      break;
    }
    const d2 = (lx - res.qx) * (lx - res.qx) + (ly - res.qy) * (ly - res.qy);
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestQx = res.qx;
      bestQy = res.qy;
    }
  }

  let locNx = 0, locNy = 0, locNz = 0, depth = 0;
  let contactLx = bestQx, contactLy = bestQy, contactLz = is2d ? 0 : clamp(lz, -hz, hz);

  if (insideAny) {
    // Compute nearest boundary edge of the polygon outline for smooth push-out
    let minEdgeDist = Infinity;
    let ex = 0, ey = 0, enx = 0, eny = 1;
    const pts = poly.points;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const abx = b[0] - a[0], aby = b[1] - a[1];
      const lenSq = abx * abx + aby * aby;
      if (lenSq < 1e-8) continue;
      const t = clamp(((lx - a[0]) * abx + (ly - a[1]) * aby) / lenSq, 0, 1);
      const qx = a[0] + abx * t, qy = a[1] + aby * t;
      const d = Math.hypot(lx - qx, ly - qy);
      if (d < minEdgeDist) {
        minEdgeDist = d;
        ex = qx; ey = qy;
        const nLen = Math.sqrt(lenSq);
        enx = aby / nLen; eny = -abx / nLen; // outward normal for CCW edge
      }
    }
    const dzPen = is2d ? Infinity : (hz - Math.abs(lz));
    if (!is2d && dzPen < minEdgeDist && Math.abs(lz) <= hz) {
      locNz = lz >= 0 ? -1 : 1;
      depth = dzPen + sRadius;
      contactLx = lx; contactLy = ly; contactLz = lz >= 0 ? hz : -hz;
    } else if (!is2d && Math.abs(lz) > hz) {
      const d = Math.abs(lz) - hz;
      if (d >= sRadius) return null;
      locNz = lz >= 0 ? -1 : 1;
      depth = sRadius - d;
      contactLx = lx; contactLy = ly; contactLz = lz >= 0 ? hz : -hz;
    } else {
      // Sphere center inside polygon: normal points FROM sphere (A) TOWARD polygon center (negative outward normal)
      locNx = -enx; locNy = -eny;
      depth = minEdgeDist + sRadius;
      contactLx = ex; contactLy = ey;
    }
  } else {
    const dx = lx - bestQx, dy = ly - bestQy;
    const dz = is2d ? 0 : lz - contactLz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= sRadius * sRadius) return null;
    const dist = Math.sqrt(Math.max(1e-12, d2));
    depth = sRadius - dist;
    locNx = -dx / dist;
    locNy = -dy / dist;
    locNz = -dz / dist;
  }

  _vTmp2.set(locNx, locNy, is2d ? 0 : locNz).applyQuaternion(pQuat).normalize();
  if (is2d) _vTmp2.z = 0;
  _vTmp3.set(contactLx, contactLy, contactLz).applyQuaternion(pQuat).add(pCenter);
  return {
    nx: _vTmp2.x, ny: _vTmp2.y, nz: _vTmp2.z,
    depth,
    px: _vTmp3.x, py: _vTmp3.y, pz: _vTmp3.z,
  };
}

function projectVerts(verts: THREE.Vector3[], count: number, axis: THREE.Vector3): [number, number] {
  let mn = verts[0].dot(axis);
  let mx = mn;
  for (let i = 1; i < count; i++) {
    const d = verts[i].dot(axis);
    if (d < mn) mn = d;
    if (d > mx) mx = d;
  }
  return [mn, mx];
}

function collideConvexVerts3D(
  vertsA: THREE.Vector3[], countA: number,
  vertsB: THREE.Vector3[], countB: number,
  axes: THREE.Vector3[], axisCount: number,
  centerA: THREE.Vector3, centerB: THREE.Vector3,
  is2d: boolean,
): Contact | null {
  let minOverlap = Infinity;
  let bestNx = 0, bestNy = 1, bestNz = 0;

  for (let i = 0; i < axisCount; i++) {
    const ax = axes[i];
    if (is2d) ax.z = 0;
    const lenSq = ax.lengthSq();
    if (lenSq < 1e-8) continue;
    const invL = 1 / Math.sqrt(lenSq);
    const nx = ax.x * invL, ny = ax.y * invL, nz = ax.z * invL;
    ax.set(nx, ny, nz);

    const [minA, maxA] = projectVerts(vertsA, countA, ax);
    const [minB, maxB] = projectVerts(vertsB, countB, ax);
    const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
    if (overlap <= 0) return null;
    if (overlap < minOverlap) {
      minOverlap = overlap;
      bestNx = nx; bestNy = ny; bestNz = nz;
    }
  }

  if (!Number.isFinite(minOverlap)) return null;
  const dirX = centerB.x - centerA.x;
  const dirY = centerB.y - centerA.y;
  const dirZ = is2d ? 0 : (centerB.z - centerA.z);
  if (dirX * bestNx + dirY * bestNy + dirZ * bestNz < 0) {
    bestNx = -bestNx; bestNy = -bestNy; bestNz = -bestNz;
  }

  return {
    nx: bestNx, ny: bestNy, nz: is2d ? 0 : bestNz,
    depth: minOverlap,
    px: (centerA.x + centerB.x) * 0.5,
    py: (centerA.y + centerB.y) * 0.5,
    pz: is2d ? centerA.z : (centerA.z + centerB.z) * 0.5,
  };
}

function fillBoxVerts(center: THREE.Vector3, quat: THREE.Quaternion, half: Vec3, out: THREE.Vector3[], ax0: THREE.Vector3, ax1: THREE.Vector3, ax2: THREE.Vector3) {
  ax0.set(1, 0, 0).applyQuaternion(quat);
  ax1.set(0, 1, 0).applyQuaternion(quat);
  ax2.set(0, 0, 1).applyQuaternion(quat);
  const hx = half[0], hy = half[1], hz = half[2];
  let idx = 0;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        out[idx++].set(
          center.x + ax0.x * sx * hx + ax1.x * sy * hy + ax2.x * sz * hz,
          center.y + ax0.y * sx * hx + ax1.y * sy * hy + ax2.y * sz * hz,
          center.z + ax0.z * sx * hx + ax1.z * sy * hy + ax2.z * sz * hz,
        );
      }
    }
  }
}

function fillTriPrismVerts(
  center: THREE.Vector3, quat: THREE.Quaternion,
  tri: Array<[number, number]>, halfZ: number,
  out: THREE.Vector3[], ax0: THREE.Vector3, ax1: THREE.Vector3, ax2: THREE.Vector3,
  edgeAxes: THREE.Vector3[],
) {
  ax0.set(1, 0, 0).applyQuaternion(quat);
  ax1.set(0, 1, 0).applyQuaternion(quat);
  ax2.set(0, 0, 1).applyQuaternion(quat);
  let idx = 0;
  for (const zSign of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const lx = tri[i][0], ly = tri[i][1], lz = zSign * halfZ;
      out[idx++].set(
        center.x + ax0.x * lx + ax1.x * ly + ax2.x * lz,
        center.y + ax0.y * lx + ax1.y * ly + ax2.y * lz,
        center.z + ax0.z * lx + ax1.z * ly + ax2.z * lz,
      );
    }
  }
  for (let i = 0; i < 3; i++) {
    const a = tri[i], b = tri[(i + 1) % 3];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    // Outward 2D normal in XY -> local (ey, -ex, 0) rotated into world
    edgeAxes[i].set(
      ax0.x * ey - ax1.x * ex,
      ax0.y * ey - ax1.y * ex,
      ax0.z * ey - ax1.z * ex,
    );
  }
}

function effectiveKind(s: BodyColliderShape): 'sphere' | 'capsule' | 'cylinder' | 'segment' | 'box' | 'polygon' {
  if (s.shape === 'sphere' || s.shape === 'capsule' || s.shape === 'cylinder' || s.shape === 'segment' || s.shape === 'polygon') {
    return s.shape;
  }
  return 'box'; // 'auto', 'box', 'plane', 'convex', 'trimesh'
}

function closestPointOnTriangle3D(
  p: THREE.Vector3,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  out: THREE.Vector3,
) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = p.x - ax, apy = p.y - ay, apz = p.z - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) { out.set(ax, ay, az); return; }

  const bpx = p.x - bx, bpy = p.y - by, bpz = p.z - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) { out.set(bx, by, bz); return; }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    out.set(ax + v * abx, ay + v * aby, az + v * abz);
    return;
  }

  const cpx = p.x - cx, cpy = p.y - cy, cpz = p.z - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) { out.set(cx, cy, cz); return; }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    out.set(ax + w * acx, ay + w * acy, az + w * acz);
    return;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    out.set(bx + w * (cx - bx), by + w * (cy - by), bz + w * (cz - bz));
    return;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  out.set(ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w);
}

const _triLocalPt = new THREE.Vector3();
const _triClosest = new THREE.Vector3();
const _triWorldNorm = new THREE.Vector3();

function collideSphereTrimesh(
  sphereCenter: THREE.Vector3,
  sphereRadius: number,
  meshCenter: THREE.Vector3,
  meshQuat: THREE.Quaternion,
  meshShape: BodyColliderShape,
  is2d: boolean,
): Contact | null {
  const tris = meshShape.meshTriangles;
  if (!tris || tris.length < 9) return null;
  _qInv.copy(meshQuat).invert();
  _triLocalPt.copy(sphereCenter).sub(meshCenter).applyQuaternion(_qInv);
  if (is2d) _triLocalPt.z = 0;

  const sx0 = _triLocalPt.x - sphereRadius;
  const sx1 = _triLocalPt.x + sphereRadius;
  const sy0 = _triLocalPt.y - sphereRadius;
  const sy1 = _triLocalPt.y + sphereRadius;
  const sz0 = is2d ? -Infinity : _triLocalPt.z - sphereRadius;
  const sz1 = is2d ? Infinity : _triLocalPt.z + sphereRadius;

  // Whole-mesh local AABB rejection before iterating triangles
  const aabb = meshShape.triAabb;
  if (aabb) {
    if (
      aabb[3] < sx0 || aabb[0] > sx1 ||
      aabb[4] < sy0 || aabb[1] > sy1 ||
      (!is2d && (aabb[5] < sz0 || aabb[2] > sz1))
    ) {
      return null;
    }
  }

  let deepest = 0;
  let bestNx = 0, bestNy = 1, bestNz = 0;
  let bestPx = 0, bestPy = 0, bestPz = 0;
  const r2 = sphereRadius * sphereRadius;
  const tb = meshShape.triBounds;
  const triCount = Math.floor(tris.length / 9);

  for (let t = 0; t < triCount; t++) {
    if (tb) {
      const b = t * 6;
      if (
        tb[b + 3] < sx0 || tb[b] > sx1 ||
        tb[b + 4] < sy0 || tb[b + 1] > sy1 ||
        (!is2d && (tb[b + 5] < sz0 || tb[b + 2] > sz1))
      ) {
        continue;
      }
    }
    const i = t * 9;
    const ax = tris[i], ay = tris[i + 1], az = tris[i + 2];
    const bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5];
    const cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
    closestPointOnTriangle3D(_triLocalPt, ax, ay, az, bx, by, bz, cx, cy, cz, _triClosest);
    const dx = _triLocalPt.x - _triClosest.x;
    const dy = _triLocalPt.y - _triClosest.y;
    const dz = is2d ? 0 : (_triLocalPt.z - _triClosest.z);
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= r2) continue;
    const dist = Math.sqrt(Math.max(1e-12, d2));
    const depth = sphereRadius - dist;
    if (depth > deepest) {
      deepest = depth;
      // Normal from sphere (A) toward mesh (B)
      bestNx = -dx / dist;
      bestNy = -dy / dist;
      bestNz = is2d ? 0 : -dz / dist;
      bestPx = _triClosest.x;
      bestPy = _triClosest.y;
      bestPz = _triClosest.z;
    }
  }
  if (deepest <= 0) return null;
  _triWorldNorm.set(bestNx, bestNy, bestNz).applyQuaternion(meshQuat).normalize();
  if (is2d) _triWorldNorm.z = 0;
  _vTmp3.set(bestPx, bestPy, bestPz).applyQuaternion(meshQuat).add(meshCenter);
  return {
    nx: _triWorldNorm.x,
    ny: _triWorldNorm.y,
    nz: _triWorldNorm.z,
    depth: deepest,
    px: _vTmp3.x,
    py: _vTmp3.y,
    pz: _vTmp3.z,
  };
}

function collideSphereCylinder(
  sphereCenter: THREE.Vector3,
  sphereRadius: number,
  cylCenter: THREE.Vector3,
  cylQuat: THREE.Quaternion,
  cylRadius: number,
  cylHalfH: number,
  is2d: boolean,
): Contact | null {
  _qInv.copy(cylQuat).invert();
  _vTmp1.copy(sphereCenter).sub(cylCenter).applyQuaternion(_qInv);
  const lx = _vTmp1.x;
  const ly = _vTmp1.y;
  const lz = is2d ? 0 : _vTmp1.z;
  const rXZ = Math.hypot(lx, lz);
  const clampedY = clamp(ly, -cylHalfH, cylHalfH);
  let cx = lx, cz = lz;
  if (rXZ > cylRadius && rXZ > 1e-6) {
    const s = cylRadius / rXZ;
    cx *= s;
    cz *= s;
  }
  const dx = lx - cx;
  const dy = ly - clampedY;
  const dz = lz - cz;
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 >= sphereRadius * sphereRadius) return null;

  let nx = 0, ny = -1, nz = 0, depth = 0;
  if (d2 > 1e-10) {
    const dist = Math.sqrt(d2);
    depth = sphereRadius - dist;
    nx = -dx / dist;
    ny = -dy / dist;
    nz = is2d ? 0 : -dz / dist;
  } else {
    // Sphere center inside cylinder: push out through nearest face/wall
    const dCap = cylHalfH - Math.abs(ly);
    const dWall = cylRadius - rXZ;
    if (dCap <= dWall) {
      ny = ly >= 0 ? -1 : 1;
      depth = dCap + sphereRadius;
    } else {
      const inv = rXZ > 1e-6 ? 1 / rXZ : 1;
      nx = -(lx * inv);
      nz = is2d ? 0 : -(lz * inv);
      ny = 0;
      depth = dWall + sphereRadius;
    }
  }
  _vTmp2.set(nx, ny, is2d ? 0 : nz).applyQuaternion(cylQuat).normalize();
  if (is2d) _vTmp2.z = 0;
  _vTmp3.set(cx, clampedY, cz).applyQuaternion(cylQuat).add(cylCenter);
  return {
    nx: _vTmp2.x, ny: _vTmp2.y, nz: _vTmp2.z,
    depth,
    px: _vTmp3.x, py: _vTmp3.y, pz: _vTmp3.z,
  };
}

const _qWorldA = new THREE.Quaternion();
const _qWorldB = new THREE.Quaternion();
const _triNormA = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _triNormB = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _triEdgeDirA = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _triEdgeDirB = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _cylProxyShape: BodyColliderShape = {
  id: '__cyl_proxy',
  componentKind: 'CollisionShape3D',
  enabled: true,
  shape: 'box',
  isTrigger: false,
  oneWay: false,
  offset: [0, 0, 0],
  rotation: [0, 0, 0],
  halfExtents: [0.5, 0.5, 0.5],
  radius: 0.5,
  height: 1,
  segmentEnd: [0, -1, 0],
  points: [],
  convexParts: [],
  extrudeHalfZ: 0.5,
  collisionLayer: 1,
  collisionMask: 1,
  localBoundRadius: 1,
};
const _cylProxyBodyA = { pos: [0, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3 } as BodyState;
const _cylProxyBodyB = { pos: [0, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3 } as BodyState;

function collideShapes(
  bodyA: BodyState, shapeA: BodyColliderShape,
  bodyB: BodyState, shapeB: BodyColliderShape,
  is2d: boolean,
): Contact | null {
  if (!layersCanCollide(shapeA, shapeB)) return null;
  if (shapeA.shape === 'terrain' || shapeB.shape === 'terrain') return null;

  computeShapeWorldPose(bodyA, shapeA, _vCenterA, _qWorldA, is2d);
  computeShapeWorldPose(bodyB, shapeB, _vCenterB, _qWorldB, is2d);

  const kindA = effectiveKind(shapeA);
  const kindB = effectiveKind(shapeB);

  // Normalize order when symmetrical helpers apply
  const flipContact = (c: Contact | null): Contact | null =>
    c ? { nx: -c.nx, ny: -c.ny, nz: -c.nz, depth: c.depth, px: c.px, py: c.py, pz: c.pz } : null;

  // 0a. Trimesh (real triangle narrowphase when mesh triangles are attached)
  if ((shapeA.shape === 'trimesh' && shapeA.meshTriangles?.length) || (shapeB.shape === 'trimesh' && shapeB.meshTriangles?.length)) {
    const isFlip = shapeA.shape === 'trimesh' && Boolean(shapeA.meshTriangles?.length);
    const triShape = isFlip ? shapeA : shapeB;
    const triCenter = isFlip ? _vCenterA : _vCenterB;
    const triQuat = isFlip ? _qWorldA : _qWorldB;
    const otherShape = isFlip ? shapeB : shapeA;
    const otherCenter = isFlip ? _vCenterB : _vCenterA;
    const otherQuat = isFlip ? _qWorldB : _qWorldA;
    if (otherShape.shape !== 'trimesh') {
      const otherKind = effectiveKind(otherShape);
      if (otherKind === 'capsule' || otherKind === 'cylinder') {
        const r = Math.max(0.01, otherShape.radius);
        const halfShaft = otherKind === 'capsule'
          ? Math.max(0, otherShape.height * 0.5 - r)
          : Math.max(0, otherShape.height * 0.5 - Math.min(r, otherShape.height * 0.25));
        let deepest: Contact | null = null;
        if (halfShaft <= 0.01) {
          deepest = collideSphereTrimesh(otherCenter, r, triCenter, triQuat, triShape, is2d);
        } else {
          _axA1.set(0, 1, 0).applyQuaternion(otherQuat).normalize();
          const steps = [-halfShaft, 0, halfShaft];
          for (let si = 0; si < steps.length; si++) {
            _vSegA0.copy(otherCenter).addScaledVector(_axA1, steps[si]);
            const hit = collideSphereTrimesh(_vSegA0, r, triCenter, triQuat, triShape, is2d);
            if (hit && (!deepest || hit.depth > deepest.depth)) deepest = hit;
          }
        }
        if (deepest) return isFlip ? flipContact(deepest) : deepest;
        return null;
      }
      const otherRadius = otherShape.shape === 'sphere'
        ? otherShape.radius
        : Math.max(otherShape.radius, Math.min(otherShape.halfExtents[0], otherShape.halfExtents[1], otherShape.halfExtents[2]));
      const hit = collideSphereTrimesh(otherCenter, otherRadius, triCenter, triQuat, triShape, is2d);
      if (hit) return isFlip ? flipContact(hit) : hit;
      // Fall through only when triangles don't exist
      return null;
    }
  }

  // 0b. Segment / SeparationRay shape vs Sphere/Capsule/Box/Cylinder
  if (kindA === 'segment' || kindB === 'segment') {
    const isFlip = kindB === 'segment';
    const segShape = isFlip ? shapeB : shapeA;
    const segCenter = isFlip ? _vCenterB : _vCenterA;
    const segQuat = isFlip ? _qWorldB : _qWorldA;
    const otherShape = isFlip ? shapeA : shapeB;
    const otherCenter = isFlip ? _vCenterA : _vCenterB;
    const otherQuat = isFlip ? _qWorldA : _qWorldB;
    const segRad = Math.max(0.015, Math.min(0.06, segShape.radius * 0.08));
    _vSegA0.copy(segCenter);
    _vSegA1.set(segShape.segmentEnd[0], segShape.segmentEnd[1], is2d ? 0 : segShape.segmentEnd[2])
      .applyQuaternion(segQuat)
      .add(segCenter);
    if (effectiveKind(otherShape) === 'segment') {
      _vSegB0.copy(otherCenter);
      _vSegB1.set(otherShape.segmentEnd[0], otherShape.segmentEnd[1], is2d ? 0 : otherShape.segmentEnd[2])
        .applyQuaternion(otherQuat)
        .add(otherCenter);
      closestPointsSegments(_vSegA0, _vSegA1, _vSegB0, _vSegB1, _vTmp1, _vTmp2);
      const dx = _vTmp2.x - _vTmp1.x;
      const dy = _vTmp2.y - _vTmp1.y;
      const dz = is2d ? 0 : (_vTmp2.z - _vTmp1.z);
      const dist = Math.hypot(dx, dy, dz);
      const minD = segRad * 2;
      if (dist >= minD) return null;
      const nx = dist > 1e-6 ? dx / dist : 0;
      const ny = dist > 1e-6 ? dy / dist : 1;
      const nz = dist > 1e-6 ? dz / dist : 0;
      const hit: Contact = { nx, ny, nz, depth: minD - dist, px: _vTmp1.x, py: _vTmp1.y, pz: _vTmp1.z };
      return isFlip ? flipContact(hit) : hit;
    }
    const otherKind = effectiveKind(otherShape);
    if (otherKind === 'sphere') {
      closestPointSegmentToPoint(_vSegA0, _vSegA1, otherCenter, _vTmp1);
      const dx = otherCenter.x - _vTmp1.x;
      const dy = otherCenter.y - _vTmp1.y;
      const dz = is2d ? 0 : (otherCenter.z - _vTmp1.z);
      const dist = Math.hypot(dx, dy, dz);
      const minD = segRad + otherShape.radius;
      if (dist >= minD) return null;
      const nx = dist > 1e-6 ? dx / dist : 0;
      const ny = dist > 1e-6 ? dy / dist : 1;
      const nz = dist > 1e-6 ? dz / dist : 0;
      const hit: Contact = { nx, ny, nz, depth: minD - dist, px: _vTmp1.x, py: _vTmp1.y, pz: _vTmp1.z };
      return isFlip ? flipContact(hit) : hit;
    }
    // Sample segment against box / capsule / cylinder / polygon
    let deepest: Contact | null = null;
    for (let s = 0; s <= 4; s++) {
      _vTmp1.lerpVectors(_vSegA0, _vSegA1, s / 4);
      let hit: Contact | null = null;
      if (otherKind === 'cylinder') {
        hit = collideSphereCylinder(_vTmp1, segRad, otherCenter, otherQuat, otherShape.radius, otherShape.height * 0.5, is2d);
      } else if (otherKind === 'polygon') {
        hit = collideSpherePolygon(_vTmp1, segRad, otherCenter, otherQuat, otherShape, is2d);
      } else {
        hit = collideSphereOBB(_vTmp1, segRad, otherCenter, otherQuat, otherShape.halfExtents, is2d);
      }
      if (hit && (!deepest || hit.depth > deepest.depth)) deepest = hit;
    }
    return isFlip ? flipContact(deepest) : deepest;
  }

  // 0c. Cylinder vs Sphere / Cylinder / Capsule / Box / Polygon
  if (kindA === 'cylinder' || kindB === 'cylinder') {
    const isFlip = kindB === 'cylinder' && kindA !== 'cylinder';
    const cylShape = isFlip ? shapeB : shapeA;
    const cylCenter = isFlip ? _vCenterB : _vCenterA;
    const cylQuat = isFlip ? _qWorldB : _qWorldA;
    const otherShape = isFlip ? shapeA : shapeB;
    const otherCenter = isFlip ? _vCenterA : _vCenterB;
    const otherQuat = isFlip ? _qWorldA : _qWorldB;
    const otherKind = effectiveKind(otherShape);
    if (otherKind === 'sphere') {
      const hit = flipContact(collideSphereCylinder(otherCenter, otherShape.radius, cylCenter, cylQuat, cylShape.radius, cylShape.height * 0.5, is2d));
      return isFlip ? flipContact(hit) : hit;
    }
    if (otherKind === 'cylinder') {
      // Cylindrical bounding proxy: compare axial and radial extents in world space
      const halfHA = cylShape.height * 0.5;
      const halfHB = otherShape.height * 0.5;
      const dy = otherCenter.y - cylCenter.y;
      const overlapY = halfHA + halfHB - Math.abs(dy);
      if (overlapY <= 0) return null;
      const dx = otherCenter.x - cylCenter.x;
      const dz = is2d ? 0 : (otherCenter.z - cylCenter.z);
      const rDist = Math.hypot(dx, dz);
      const minR = cylShape.radius + otherShape.radius;
      if (rDist >= minR) return null;
      const overlapR = minR - rDist;
      if (overlapY < overlapR) {
        const ny = dy >= 0 ? 1 : -1;
        return {
          nx: 0, ny, nz: 0, depth: overlapY,
          px: (cylCenter.x + otherCenter.x) * 0.5,
          py: cylCenter.y + ny * halfHA,
          pz: is2d ? cylCenter.z : (cylCenter.z + otherCenter.z) * 0.5,
        };
      }
      const nx = rDist > 1e-6 ? dx / rDist : 1;
      const nz = is2d ? 0 : (rDist > 1e-6 ? dz / rDist : 0);
      return {
        nx, ny: 0, nz, depth: overlapR,
        px: cylCenter.x + nx * cylShape.radius,
        py: (cylCenter.y + otherCenter.y) * 0.5,
        pz: is2d ? cylCenter.z : cylCenter.z + nz * cylShape.radius,
      };
    }
    if (otherKind === 'capsule') {
      const halfSeg = Math.max(0, otherShape.height * 0.5 - otherShape.radius);
      _axA1.set(0, halfSeg, 0).applyQuaternion(otherQuat);
      _vSegA0.subVectors(otherCenter, _axA1);
      _vSegA1.addVectors(otherCenter, _axA1);
      let deepest: Contact | null = null;
      for (let s = 0; s <= 4; s++) {
        _vTmp1.lerpVectors(_vSegA0, _vSegA1, s / 4);
        const hit = flipContact(collideSphereCylinder(_vTmp1, otherShape.radius, cylCenter, cylQuat, cylShape.radius, cylShape.height * 0.5, is2d));
        if (hit && (!deepest || hit.depth > deepest.depth)) deepest = hit;
      }
      return isFlip ? flipContact(deepest) : deepest;
    }
    // Cylinder vs Box / Polygon: use reusable tight OBB proxy (zero allocations)
    const proxyShape = _cylProxyShape;
    proxyShape.collisionLayer = cylShape.collisionLayer;
    proxyShape.collisionMask = cylShape.collisionMask;
    proxyShape.isTrigger = cylShape.isTrigger;
    proxyShape.oneWay = cylShape.oneWay;
    proxyShape.enabled = cylShape.enabled;
    proxyShape.halfExtents[0] = cylShape.radius;
    proxyShape.halfExtents[1] = cylShape.height * 0.5;
    proxyShape.halfExtents[2] = is2d ? 0.05 : cylShape.radius;
    proxyShape.radius = cylShape.radius;
    proxyShape.height = cylShape.height;
    proxyShape.offset[0] = 0; proxyShape.offset[1] = 0; proxyShape.offset[2] = 0;
    proxyShape.rotation[0] = 0; proxyShape.rotation[1] = 0; proxyShape.rotation[2] = 0;
    _cylProxyBodyA.pos[0] = cylCenter.x; _cylProxyBodyA.pos[1] = cylCenter.y; _cylProxyBodyA.pos[2] = cylCenter.z;
    _cylProxyBodyA.rot[0] = 0; _cylProxyBodyA.rot[1] = 0; _cylProxyBodyA.rot[2] = 0;
    _cylProxyBodyB.pos[0] = otherCenter.x; _cylProxyBodyB.pos[1] = otherCenter.y; _cylProxyBodyB.pos[2] = otherCenter.z;
    _cylProxyBodyB.rot[0] = 0; _cylProxyBodyB.rot[1] = 0; _cylProxyBodyB.rot[2] = 0;
    const res = collideShapes(_cylProxyBodyA, proxyShape, _cylProxyBodyB, otherShape, is2d);
    return isFlip ? flipContact(res) : res;
  }

  // 1. Sphere vs Sphere
  if (kindA === 'sphere' && kindB === 'sphere') {
    const dx = _vCenterB.x - _vCenterA.x;
    const dy = _vCenterB.y - _vCenterA.y;
    const dz = is2d ? 0 : (_vCenterB.z - _vCenterA.z);
    const dist = Math.hypot(dx, dy, dz);
    const minD = shapeA.radius + shapeB.radius;
    if (dist >= minD) return null;
    const nx = dist > 1e-6 ? dx / dist : 0;
    const ny = dist > 1e-6 ? dy / dist : 1;
    const nz = dist > 1e-6 ? dz / dist : 0;
    return {
      nx, ny, nz,
      depth: minD - dist,
      px: _vCenterA.x + nx * shapeA.radius,
      py: _vCenterA.y + ny * shapeA.radius,
      pz: is2d ? _vCenterA.z : _vCenterA.z + nz * shapeA.radius,
    };
  }

  // 2. Sphere vs Capsule (or vice versa)
  if ((kindA === 'sphere' && kindB === 'capsule') || (kindA === 'capsule' && kindB === 'sphere')) {
    const isFlip = kindA === 'capsule';
    const sCenter = isFlip ? _vCenterB : _vCenterA;
    const sRad = isFlip ? shapeB.radius : shapeA.radius;
    const cCenter = isFlip ? _vCenterA : _vCenterB;
    const cQuat = isFlip ? _qWorldA : _qWorldB;
    const cShape = isFlip ? shapeA : shapeB;
    const halfSeg = Math.max(0, cShape.height * 0.5 - cShape.radius);
    _axA1.set(0, halfSeg, 0).applyQuaternion(cQuat);
    _vSegB0.subVectors(cCenter, _axA1);
    _vSegB1.addVectors(cCenter, _axA1);
    closestPointSegmentToPoint(_vSegB0, _vSegB1, sCenter, _vTmp1);
    const dx = _vTmp1.x - sCenter.x;
    const dy = _vTmp1.y - sCenter.y;
    const dz = is2d ? 0 : (_vTmp1.z - sCenter.z);
    const dist = Math.hypot(dx, dy, dz);
    const minD = sRad + cShape.radius;
    if (dist >= minD) return null;
    const nx = dist > 1e-6 ? dx / dist : 0;
    const ny = dist > 1e-6 ? dy / dist : 1;
    const nz = dist > 1e-6 ? dz / dist : 0;
    const contact: Contact = {
      nx, ny, nz,
      depth: minD - dist,
      px: sCenter.x + nx * sRad,
      py: sCenter.y + ny * sRad,
      pz: is2d ? sCenter.z : sCenter.z + nz * sRad,
    };
    return isFlip ? flipContact(contact) : contact;
  }

  // 3. Capsule vs Capsule
  if (kindA === 'capsule' && kindB === 'capsule') {
    const halfSegA = Math.max(0, shapeA.height * 0.5 - shapeA.radius);
    const halfSegB = Math.max(0, shapeB.height * 0.5 - shapeB.radius);
    _axA1.set(0, halfSegA, 0).applyQuaternion(_qWorldA);
    _axB1.set(0, halfSegB, 0).applyQuaternion(_qWorldB);
    _vSegA0.subVectors(_vCenterA, _axA1); _vSegA1.addVectors(_vCenterA, _axA1);
    _vSegB0.subVectors(_vCenterB, _axB1); _vSegB1.addVectors(_vCenterB, _axB1);
    closestPointsSegments(_vSegA0, _vSegA1, _vSegB0, _vSegB1, _vTmp1, _vTmp2);
    const dx = _vTmp2.x - _vTmp1.x;
    const dy = _vTmp2.y - _vTmp1.y;
    const dz = is2d ? 0 : (_vTmp2.z - _vTmp1.z);
    const dist = Math.hypot(dx, dy, dz);
    const minD = shapeA.radius + shapeB.radius;
    if (dist >= minD) return null;
    const nx = dist > 1e-6 ? dx / dist : 0;
    const ny = dist > 1e-6 ? dy / dist : 1;
    const nz = dist > 1e-6 ? dz / dist : 0;
    return {
      nx, ny, nz,
      depth: minD - dist,
      px: _vTmp1.x + nx * shapeA.radius,
      py: _vTmp1.y + ny * shapeA.radius,
      pz: is2d ? _vCenterA.z : _vTmp1.z + nz * shapeA.radius,
    };
  }

  // 4. Sphere vs Box
  if (kindA === 'sphere' && kindB === 'box') {
    return collideSphereOBB(_vCenterA, shapeA.radius, _vCenterB, _qWorldB, shapeB.halfExtents, is2d);
  }
  if (kindA === 'box' && kindB === 'sphere') {
    return flipContact(collideSphereOBB(_vCenterB, shapeB.radius, _vCenterA, _qWorldA, shapeA.halfExtents, is2d));
  }

  // 5. Capsule vs Box
  if ((kindA === 'capsule' && kindB === 'box') || (kindA === 'box' && kindB === 'capsule')) {
    const isFlip = kindA === 'box';
    const capCenter = isFlip ? _vCenterB : _vCenterA;
    const capQuat = isFlip ? _qWorldB : _qWorldA;
    const capShape = isFlip ? shapeB : shapeA;
    const boxCenter = isFlip ? _vCenterA : _vCenterB;
    const boxQuat = isFlip ? _qWorldA : _qWorldB;
    const boxHalf = isFlip ? shapeA.halfExtents : shapeB.halfExtents;
    const halfSeg = Math.max(0, capShape.height * 0.5 - capShape.radius);
    _axA1.set(0, halfSeg, 0).applyQuaternion(capQuat);
    _vSegA0.subVectors(capCenter, _axA1);
    _vSegA1.addVectors(capCenter, _axA1);

    let deepest: Contact | null = null;
    for (let s = 0; s <= 4; s++) {
      const t = s / 4;
      _vTmp1.lerpVectors(_vSegA0, _vSegA1, t);
      const hit = collideSphereOBB(_vTmp1, capShape.radius, boxCenter, boxQuat, boxHalf, is2d);
      if (hit && (!deepest || hit.depth > deepest.depth)) deepest = hit;
    }
    return isFlip ? flipContact(deepest) : deepest;
  }

  // 6. Sphere vs Polygon
  if (kindA === 'sphere' && kindB === 'polygon') {
    return collideSpherePolygon(_vCenterA, shapeA.radius, _vCenterB, _qWorldB, shapeB, is2d);
  }
  if (kindA === 'polygon' && kindB === 'sphere') {
    return flipContact(collideSpherePolygon(_vCenterB, shapeB.radius, _vCenterA, _qWorldA, shapeA, is2d));
  }

  // 7. Capsule vs Polygon
  if ((kindA === 'capsule' && kindB === 'polygon') || (kindA === 'polygon' && kindB === 'capsule')) {
    const isFlip = kindA === 'polygon';
    const capCenter = isFlip ? _vCenterB : _vCenterA;
    const capQuat = isFlip ? _qWorldB : _qWorldA;
    const capShape = isFlip ? shapeB : shapeA;
    const polyCenter = isFlip ? _vCenterA : _vCenterB;
    const polyQuat = isFlip ? _qWorldA : _qWorldB;
    const polyShape = isFlip ? shapeA : shapeB;
    const halfSeg = Math.max(0, capShape.height * 0.5 - capShape.radius);
    _axA1.set(0, halfSeg, 0).applyQuaternion(capQuat);
    _vSegA0.subVectors(capCenter, _axA1);
    _vSegA1.addVectors(capCenter, _axA1);

    let deepest: Contact | null = null;
    for (let s = 0; s <= 4; s++) {
      const t = s / 4;
      _vTmp1.lerpVectors(_vSegA0, _vSegA1, t);
      const hit = collideSpherePolygon(_vTmp1, capShape.radius, polyCenter, polyQuat, polyShape, is2d);
      if (hit && (!deepest || hit.depth > deepest.depth)) deepest = hit;
    }
    return isFlip ? flipContact(deepest) : deepest;
  }

  // 8. Box vs Box (SAT)
  if (kindA === 'box' && kindB === 'box') {
    fillBoxVerts(_vCenterA, _qWorldA, shapeA.halfExtents, _vertsA, _axA0, _axA1, _axA2);
    fillBoxVerts(_vCenterB, _qWorldB, shapeB.halfExtents, _vertsB, _axB0, _axB1, _axB2);
    let ac = 0;
    if (is2d) {
      _satAxes[ac++].copy(_axA0);
      _satAxes[ac++].copy(_axA1);
      _satAxes[ac++].copy(_axB0);
      _satAxes[ac++].copy(_axB1);
      return collideConvexVerts3D(_vertsA, 4, _vertsB, 4, _satAxes, ac, _vCenterA, _vCenterB, true);
    }
    _satAxes[ac++].copy(_axA0);
    _satAxes[ac++].copy(_axA1);
    _satAxes[ac++].copy(_axA2);
    _satAxes[ac++].copy(_axB0);
    _satAxes[ac++].copy(_axB1);
    _satAxes[ac++].copy(_axB2);
    const arrA = [_axA0, _axA1, _axA2];
    const arrB = [_axB0, _axB1, _axB2];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        _satAxes[ac++].crossVectors(arrA[i], arrB[j]);
      }
    }
    return collideConvexVerts3D(_vertsA, 8, _vertsB, 8, _satAxes, ac, _vCenterA, _vCenterB, false);
  }

  // 9. Polygon vs Box
  if ((kindA === 'polygon' && kindB === 'box') || (kindA === 'box' && kindB === 'polygon')) {
    const isFlip = kindA === 'box';
    const polyShape = isFlip ? shapeB : shapeA;
    const polyCenter = isFlip ? _vCenterB : _vCenterA;
    const polyQuat = isFlip ? _qWorldB : _qWorldA;
    const boxShape = isFlip ? shapeA : shapeB;
    const boxCenter = isFlip ? _vCenterA : _vCenterB;
    const boxQuat = isFlip ? _qWorldA : _qWorldB;
    fillBoxVerts(boxCenter, boxQuat, boxShape.halfExtents, _vertsB, _axB0, _axB1, _axB2);
    let deepest: Contact | null = null;
    for (const tri of polyShape.convexParts) {
      fillTriPrismVerts(polyCenter, polyQuat, tri, polyShape.extrudeHalfZ, _vertsA, _axA0, _axA1, _axA2, _triNormA);
      let ac = 0;
      _satAxes[ac++].copy(_triNormA[0]);
      _satAxes[ac++].copy(_triNormA[1]);
      _satAxes[ac++].copy(_triNormA[2]);
      _satAxes[ac++].copy(_axB0);
      _satAxes[ac++].copy(_axB1);
      if (!is2d) {
        _satAxes[ac++].copy(_axA2);
        _satAxes[ac++].copy(_axB2);
        for (let i = 0; i < 3; i++) {
          const t0 = tri[i], t1 = tri[(i + 1) % 3];
          _triEdgeDirA[i].set(
            _axA0.x * (t1[0] - t0[0]) + _axA1.x * (t1[1] - t0[1]),
            _axA0.y * (t1[0] - t0[0]) + _axA1.y * (t1[1] - t0[1]),
            _axA0.z * (t1[0] - t0[0]) + _axA1.z * (t1[1] - t0[1]),
          );
          _satAxes[ac++].crossVectors(_triEdgeDirA[i], _axB0);
          _satAxes[ac++].crossVectors(_triEdgeDirA[i], _axB1);
          _satAxes[ac++].crossVectors(_triEdgeDirA[i], _axB2);
        }
        _satAxes[ac++].crossVectors(_axA2, _axB0);
        _satAxes[ac++].crossVectors(_axA2, _axB1);
        _satAxes[ac++].crossVectors(_axA2, _axB2);
      }
      const c = collideConvexVerts3D(_vertsA, is2d ? 3 : 6, _vertsB, is2d ? 4 : 8, _satAxes, ac, polyCenter, boxCenter, is2d);
      if (c && (!deepest || c.depth > deepest.depth)) deepest = c;
    }
    return isFlip ? flipContact(deepest) : deepest;
  }

  // 10. Polygon vs Polygon
  if (kindA === 'polygon' && kindB === 'polygon') {
    let deepest: Contact | null = null;
    for (const triA of shapeA.convexParts) {
      fillTriPrismVerts(_vCenterA, _qWorldA, triA, shapeA.extrudeHalfZ, _vertsA, _axA0, _axA1, _axA2, _triNormA);
      for (const triB of shapeB.convexParts) {
        fillTriPrismVerts(_vCenterB, _qWorldB, triB, shapeB.extrudeHalfZ, _vertsB, _axB0, _axB1, _axB2, _triNormB);
        let ac = 0;
        _satAxes[ac++].copy(_triNormA[0]);
        _satAxes[ac++].copy(_triNormA[1]);
        _satAxes[ac++].copy(_triNormA[2]);
        _satAxes[ac++].copy(_triNormB[0]);
        _satAxes[ac++].copy(_triNormB[1]);
        _satAxes[ac++].copy(_triNormB[2]);
        if (!is2d) {
          _satAxes[ac++].copy(_axA2);
          _satAxes[ac++].copy(_axB2);
          for (let i = 0; i < 3; i++) {
            const ta0 = triA[i], ta1 = triA[(i + 1) % 3];
            _triEdgeDirA[i].set(
              _axA0.x * (ta1[0] - ta0[0]) + _axA1.x * (ta1[1] - ta0[1]),
              _axA0.y * (ta1[0] - ta0[0]) + _axA1.y * (ta1[1] - ta0[1]),
              _axA0.z * (ta1[0] - ta0[0]) + _axA1.z * (ta1[1] - ta0[1]),
            );
            const tb0 = triB[i], tb1 = triB[(i + 1) % 3];
            _triEdgeDirB[i].set(
              _axB0.x * (tb1[0] - tb0[0]) + _axB1.x * (tb1[1] - tb0[1]),
              _axB0.y * (tb1[0] - tb0[0]) + _axB1.y * (tb1[1] - tb0[1]),
              _axB0.z * (tb1[0] - tb0[0]) + _axB1.z * (tb1[1] - tb0[1]),
            );
          }
          for (let i = 0; i < 3; i++) {
            for (let j = 0; j < 3; j++) {
              _satAxes[ac++].crossVectors(_triEdgeDirA[i], _triEdgeDirB[j]);
            }
          }
          _satAxes[ac++].crossVectors(_axA2, _axB0);
          _satAxes[ac++].crossVectors(_axA2, _axB1);
        }
        const c = collideConvexVerts3D(_vertsA, is2d ? 3 : 6, _vertsB, is2d ? 3 : 6, _satAxes, ac, _vCenterA, _vCenterB, is2d);
        if (c && (!deepest || c.depth > deepest.depth)) deepest = c;
      }
    }
    return deepest;
  }

  return null;
}

/* ---------------------------- PhysicsSim --------------------------- */

export class PhysicsSim {
  bodies: BodyState[] = [];
  private bodyById = new Map<string, BodyState>();
  private initial = new Map<string, { pos: Vec3; rot: Vec3 }>();
  private activeTriggers = new Map<string, { trigId: string; otherId: string }>();
  private nextTriggers = new Map<string, { trigId: string; otherId: string }>();
  private cachedSurface = new Map<string, number | null>();
  private lastCollisionEmit = new Map<string, number>();

  // Spatial Hash Grid broadphase scratch pools (zero per-frame allocations)
  private gridBuckets = new Map<number, number[]>();
  private activeBucketKeys: number[] = [];
  private largeBodyIndices: number[] = [];
  private visitedPairs = new Set<number>();

  // Lightweight diagnostics for profiling/benchmarks
  lastPairsTested = 0;
  lastNarrowphaseCalls = 0;
  lastSleepingCount = 0;
  lastBroadphaseCells = 0;

  private updateBodyBroadAabb(b: BodyState) {
    let maxR = b.radius;
    for (let i = 0; i < b.shapes.length; i++) {
      const s = b.shapes[i];
      if (!s.enabled) continue;
      const offLen = Math.hypot(s.offset[0], s.offset[1], b.is2d ? 0 : s.offset[2]);
      const r = offLen + (s.localBoundRadius || Math.hypot(s.halfExtents[0], s.halfExtents[1], s.halfExtents[2]));
      if (r > maxR) maxR = r;
    }
    if (!Number.isFinite(maxR) || maxR < 0.001) maxR = 0.05;
    b.broadRadius = maxR;
    b.aabbMinX = b.pos[0] - maxR;
    b.aabbMaxX = b.pos[0] + maxR;
    b.aabbMinY = b.pos[1] - maxR;
    b.aabbMaxY = b.pos[1] + maxR;
    b.aabbMinZ = b.is2d ? b.pos[2] - 0.1 : b.pos[2] - maxR;
    b.aabbMaxZ = b.is2d ? b.pos[2] + 0.1 : b.pos[2] + maxR;
  }

  private wakeBody(b: BodyState | undefined) {
    if (!b || b.isStatic) return;
    b.sleeping = false;
    b.sleepTimer = 0;
  }

  add(id: string, pos: Vec3, rot: Vec3, opts: number | AddBodyOptions) {
    const o: AddBodyOptions = typeof opts === 'number' ? { radius: opts } : opts;
    const radius = Math.max(0.001, o.radius);
    const halfX = Math.max(0.001, o.halfX ?? radius * 0.7);
    const halfY = Math.max(0.001, o.halfY ?? Math.max(o.bottomOffset ?? radius, radius * 0.7));
    const halfZ = Math.max(0.001, o.halfZ ?? radius * 0.7);
    const bodyType: PhysicsBodyType = o.bodyType ?? (o.isStatic ? 'static' : 'dynamic');
    const isStatic = bodyType === 'static' || Boolean(o.isStatic);
    const shapes = o.shapes && o.shapes.length > 0
      ? o.shapes
      : [buildBodyColliderShape(undefined, {
          id: `${id}_col0`,
          shape: o.shape ?? 'auto',
          halfX,
          halfY,
          halfZ,
          radius,
          height: halfY * 2,
          isTrigger: Boolean(o.isTrigger),
        })];
    const allTriggers = shapes.every((s) => s.isTrigger);

    const body: BodyState = {
      id,
      pos: [...pos],
      vel: [0, 0, 0],
      rot: [...rot],
      spin: [0, 0, 0],
      radius,
      bottomOffset: o.bottomOffset ?? halfY,
      halfX,
      halfY,
      halfZ,
      mass: Math.max(0.05, o.mass ?? 1),
      useGravity: isStatic ? false : (o.useGravity ?? true),
      gravityScale: o.gravityScale ?? 1,
      restitution: o.restitution ?? 0.25,
      friction: o.friction ?? 0.6,
      lockRotation: Boolean(o.lockRotation),
      bodyType,
      isStatic,
      isTrigger: Boolean(o.isTrigger) || (shapes.length > 0 && allTriggers),
      shape: shapes[0]?.shape ?? o.shape ?? 'auto',
      shapes,
      collidingWith: new Set(),
      triggeringWith: new Set(),
      is2d: Boolean(o.is2d),
      grounded: false,
      sleeping: false,
      sleepTimer: 0,
      base: [...pos],
      baseRot: [...rot],
      rest: o.restitution ?? 0.35,
      terrain: o.terrain,
      aabbMinX: 0, aabbMinY: 0, aabbMinZ: 0,
      aabbMaxX: 0, aabbMaxY: 0, aabbMaxZ: 0,
      broadRadius: radius,
    };
    this.updateBodyBroadAabb(body);

    const existing = this.bodyById.get(id);
    if (existing) {
      const idx = this.bodies.indexOf(existing);
      if (idx >= 0) this.bodies[idx] = body;
      else this.bodies.push(body);
    } else {
      this.bodies.push(body);
    }
    this.bodyById.set(id, body);
    this.initial.set(id, { pos: [...pos], rot: [...rot] });
  }

  reset() {
    this.activeTriggers.clear();
    this.nextTriggers.clear();
    this.lastCollisionEmit.clear();
    this.cachedSurface.clear();
    for (const b of this.bodies) {
      const init = this.initial.get(b.id);
      if (init) { b.pos = [...init.pos]; b.rot = [...init.rot]; }
      b.vel = [0, 0, 0];
      b.spin = [0, 0, 0];
      b.grounded = false;
      b.sleeping = false;
      b.sleepTimer = 0;
      b.collidingWith.clear();
      b.triggeringWith.clear();
      this.updateBodyBroadAabb(b);
    }
  }

  getBody(id: string): BodyState | undefined {
    return this.bodyById.get(id);
  }

  setBodyPosition(id: string, x: number, y: number, z: number) {
    const b = this.getBody(id);
    if (!b) return false;
    b.pos[0] = x;
    b.pos[1] = y;
    b.pos[2] = b.is2d ? b.base[2] : z;
    b.vel[0] = 0;
    b.vel[1] = 0;
    b.vel[2] = 0;
    this.wakeBody(b);
    this.updateBodyBroadAabb(b);
    return true;
  }

  moveBodyHorizontal(id: string, x: number, z: number) {
    const b = this.getBody(id);
    if (!b) return false;
    b.pos[0] = x;
    if (!b.is2d) b.pos[2] = z;
    this.wakeBody(b);
    this.updateBodyBroadAabb(b);
    return true;
  }

  setBodyRotation(id: string, rx: number, ry: number, rz: number) {
    const b = this.getBody(id);
    if (!b) return false;
    b.rot[0] = rx;
    b.rot[1] = ry;
    b.rot[2] = rz;
    b.spin[0] = 0;
    b.spin[1] = 0;
    b.spin[2] = 0;
    this.wakeBody(b);
    return true;
  }

  applyImpulse(id: string, vx: number, vy: number, vz: number, spinX = 0, spinZ = 0) {
    const b = this.getBody(id);
    if (!b || b.isStatic) return false;
    b.vel[0] += vx;
    b.vel[1] += vy;
    b.vel[2] += b.is2d ? 0 : vz;
    if (!b.lockRotation) {
      b.spin[0] += b.is2d ? 0 : spinX;
      b.spin[2] += spinZ;
    }
    this.wakeBody(b);
    if (vy > 0.1) b.grounded = false;
    return true;
  }

  setVelocity(id: string, vx: number, vy: number, vz: number): boolean {
    const b = this.getBody(id);
    if (!b || b.isStatic) return false;
    b.vel[0] = vx;
    b.vel[1] = vy;
    b.vel[2] = b.is2d ? 0 : vz;
    if (Math.abs(vx) > 1e-4 || Math.abs(vy) > 1e-4 || Math.abs(vz) > 1e-4) {
      this.wakeBody(b);
    }
    if (vy > 0.1) b.grounded = false;
    return true;
  }

  getVelocity(id: string): Vec3 {
    const b = this.getBody(id);
    return b ? [...b.vel] : [0, 0, 0];
  }

  setBodyProperties(id: string, patch: { useGravity?: boolean; isStatic?: boolean; mass?: number; gravityScale?: number; lockRotation?: boolean; bodyType?: PhysicsBodyType }): boolean {
    const b = this.getBody(id);
    if (!b) return false;
    if (patch.bodyType !== undefined) {
      b.bodyType = patch.bodyType;
      b.isStatic = patch.bodyType === 'static';
    }
    if (patch.isStatic !== undefined) {
      b.isStatic = patch.isStatic;
      if (patch.isStatic) b.bodyType = 'static';
    }
    if (patch.useGravity !== undefined) b.useGravity = patch.useGravity;
    if (patch.mass !== undefined) b.mass = Math.max(0.05, patch.mass);
    if (patch.gravityScale !== undefined) b.gravityScale = patch.gravityScale;
    if (patch.lockRotation !== undefined) b.lockRotation = patch.lockRotation;
    return true;
  }

  setColliderProps(
    bodyId: string,
    colliderIndexOrId: number | string,
    patch: { enabled?: boolean; isTrigger?: boolean; collisionLayer?: number; collisionMask?: number },
  ): boolean {
    const b = this.getBody(bodyId);
    if (!b) return false;
    const targets = colliderIndexOrId === '*' || colliderIndexOrId === -1
      ? b.shapes
      : b.shapes.filter((s, idx) => (typeof colliderIndexOrId === 'number' ? idx === colliderIndexOrId : s.id === colliderIndexOrId));
    const list = targets.length > 0 ? targets : b.shapes.slice(0, 1);
    for (const s of list) {
      if (patch.enabled !== undefined) s.enabled = patch.enabled;
      if (patch.isTrigger !== undefined) s.isTrigger = patch.isTrigger;
      if (patch.collisionLayer !== undefined) s.collisionLayer = patch.collisionLayer;
      if (patch.collisionMask !== undefined) s.collisionMask = patch.collisionMask;
    }
    b.isTrigger = b.shapes.length > 0 && b.shapes.every((s) => s.isTrigger);
    return true;
  }

  isColliding(bodyId: string, otherId?: string): boolean {
    const b = this.getBody(bodyId);
    if (!b) return false;
    if (otherId) return b.collidingWith.has(otherId) || b.triggeringWith.has(otherId);
    return b.collidingWith.size > 0 || b.triggeringWith.size > 0;
  }

  removeBody(id: string): boolean {
    const idx = this.bodies.findIndex((b) => b.id === id);
    if (idx < 0) return false;
    this.bodies.splice(idx, 1);
    this.initial.delete(id);
    return true;
  }

  /** Continuous swept character/kinematic/rigid movement with real narrowphase collision resolution & sliding. */
  moveAndCollide(id: string, dx: number, dy: number, dz: number, slide = true): MoveCollideResult {
    const b = this.getBody(id);
    if (!b) {
      return {
        hit: false, otherId: '', normal: [0, 0, 0], point: [0, 0, 0],
        grounded: false, wall: false, ceiling: false, deltaMoved: [0, 0, 0],
      };
    }
    const startX = b.pos[0], startY = b.pos[1], startZ = b.pos[2];
    const reqDz = b.is2d ? 0 : dz;
    const dist = Math.hypot(dx, dy, reqDz);
    const substeps = Math.max(1, Math.min(8, Math.ceil(dist / 0.25)));
    const sx = dx / substeps, sy = dy / substeps, sz = reqDz / substeps;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    let hit = false;
    let otherId = '';
    let lastNormal: Vec3 = [0, 0, 0];
    let lastPoint: Vec3 = [...b.pos];
    let grounded = false;
    let wall = false;
    let ceiling = false;

    for (let stepIdx = 0; stepIdx < substeps; stepIdx++) {
      b.pos[0] += sx;
      b.pos[1] += sy;
      if (!b.is2d) b.pos[2] += sz;

      // Terrain floor resolution
      const terrainY = this.sampleTerrainAtBody(b);
      if (terrainY !== null) {
        const curBottom = b.pos[1] - b.bottomOffset;
        if (curBottom <= terrainY + 0.002) {
          b.pos[1] = terrainY + b.bottomOffset;
          if (b.vel[1] < 0) b.vel[1] = 0;
          grounded = true;
          b.grounded = true;
        }
      }

      this.updateBodyBroadAabb(b);
      for (const other of this.bodies) {
        if (other.id === b.id) continue;
        if (other.shape === 'terrain') continue;
        // Fast world AABB overlap rejection before touching narrowphase
        if (
          b.aabbMaxX < other.aabbMinX || b.aabbMinX > other.aabbMaxX ||
          b.aabbMaxY < other.aabbMinY || b.aabbMinY > other.aabbMaxY ||
          b.aabbMaxZ < other.aabbMinZ || b.aabbMinZ > other.aabbMaxZ
        ) {
          continue;
        }
        for (const sA of b.shapes) {
          if (!sA.enabled) continue;
          for (const sB of other.shapes) {
            if (!sB.enabled) continue;
            const c = collideShapes(b, sA, other, sB, b.is2d || other.is2d);
            if (!c) continue;

            if (sA.isTrigger || sB.isTrigger) {
              b.triggeringWith.add(other.id);
              other.triggeringWith.add(b.id);
              continue;
            }

            // One-way platform check (only block downward crossing)
            if (sB.oneWay) {
              if (-c.ny < 0.35 || sy > 0.01) continue;
            }

            hit = true;
            otherId = other.id;
            // Push b along -c.normal
            const nx = -c.nx, ny = -c.ny, nz = b.is2d ? 0 : -c.nz;
            b.pos[0] += nx * c.depth;
            b.pos[1] += ny * c.depth;
            if (!b.is2d) b.pos[2] += nz * c.depth;

            lastNormal = [nx, ny, nz];
            lastPoint = [c.px, c.py, c.pz];
            if (ny > 0.55) {
              grounded = true;
              b.grounded = true;
              if (b.vel[1] < 0) b.vel[1] = 0;
            } else if (ny < -0.55) {
              ceiling = true;
              if (b.vel[1] > 0) b.vel[1] = 0;
            } else {
              wall = true;
            }

            if (slide) {
              const vDot = b.vel[0] * nx + b.vel[1] * ny + b.vel[2] * nz;
              if (vDot < 0) {
                b.vel[0] -= nx * vDot;
                b.vel[1] -= ny * vDot;
                if (!b.is2d) b.vel[2] -= nz * vDot;
              }
            }

            b.collidingWith.add(other.id);
            other.collidingWith.add(b.id);

            const cKey = b.id < other.id ? `${b.id}|${other.id}` : `${other.id}|${b.id}`;
            const prevAt = this.lastCollisionEmit.get(cKey) ?? 0;
            if (nowMs - prevAt > 60) {
              this.lastCollisionEmit.set(cKey, nowMs);
              engineEvents.emit('collision', {
                aId: b.id,
                bId: other.id,
                normal: [nx, ny, nz],
                point: [c.px, c.py, c.pz],
                impulse: Math.max(0.1, dist / Math.max(0.001, 0.016)),
              });
            }
          }
        }
      }
    }

    return {
      hit,
      otherId,
      normal: lastNormal,
      point: lastPoint,
      grounded,
      wall,
      ceiling,
      deltaMoved: [b.pos[0] - startX, b.pos[1] - startY, b.pos[2] - startZ],
    };
  }

  /** Raycasts against all active colliders (box/OBB, sphere, capsule, polygon, plane, terrain). */
  raycast(origin: Vec3, direction: Vec3, maxDistance = 100, excludeId?: string, layerMask = 0xffffffff): RaycastHit | null {
    const dl = Math.hypot(direction[0], direction[1], direction[2]) || 1;
    const dx = direction[0] / dl;
    const dy = direction[1] / dl;
    const dz = direction[2] / dl;
    let best: RaycastHit | null = null;

    for (const b of this.bodies) {
      if (excludeId && b.id === excludeId) continue;

      if (b.shape === 'terrain' && b.terrain) {
        const steps = Math.max(16, Math.min(128, Math.ceil(maxDistance * 2)));
        const stepLen = maxDistance / steps;
        for (let s = 1; s <= steps; s++) {
          const dist = s * stepLen;
          const px = origin[0] + dx * dist;
          const py = origin[1] + dy * dist;
          const pz = origin[2] + dz * dist;
          const th = sampleTerrainHeight(b.terrain.data, b.terrain.transform, px, pz);
          if (th !== null && py <= th) {
            if (!best || dist < best.distance) {
              best = { bodyId: b.id, distance: dist, point: [px, th, pz], normal: [0, 1, 0] };
            }
            break;
          }
        }
        continue;
      }

      for (const sh of b.shapes) {
        if (!sh.enabled) continue;
        if ((sh.collisionLayer & layerMask) === 0) continue;

        computeShapeWorldPose(b, sh, _vCenterB, _qWorldB, b.is2d);
        const kind = effectiveKind(sh);

        if (kind === 'sphere' || kind === 'capsule') {
          const r = sh.radius;
          const ocx = origin[0] - _vCenterB.x;
          const ocy = origin[1] - _vCenterB.y;
          const ocz = origin[2] - _vCenterB.z;
          const half = ocx * dx + ocy * dy + ocz * dz;
          const radEff = kind === 'capsule' ? Math.max(r, sh.height * 0.5) : r;
          const c = ocx * ocx + ocy * ocy + ocz * ocz - radEff * radEff;
          const disc = half * half - c;
          if (disc >= 0) {
            const dist = -half - Math.sqrt(disc);
            if (dist >= 0 && dist <= maxDistance && (!best || dist < best.distance)) {
              const px = origin[0] + dx * dist;
              const py = origin[1] + dy * dist;
              const pz = origin[2] + dz * dist;
              const nl = Math.hypot(px - _vCenterB.x, py - _vCenterB.y, pz - _vCenterB.z) || 1;
              best = {
                bodyId: b.id,
                distance: dist,
                point: [px, py, pz],
                normal: [(px - _vCenterB.x) / nl, (py - _vCenterB.y) / nl, (pz - _vCenterB.z) / nl],
              };
            }
          }
          continue;
        }

        // Transform ray into shape's OBB local space for box, plane, or polygon bounds
        _qInv.copy(_qWorldB).invert();
        _vTmp1.set(origin[0] - _vCenterB.x, origin[1] - _vCenterB.y, origin[2] - _vCenterB.z).applyQuaternion(_qInv);
        _vTmp2.set(dx, dy, dz).applyQuaternion(_qInv).normalize();

        let minX = -sh.halfExtents[0], maxX = sh.halfExtents[0];
        let minY = -sh.halfExtents[1], maxY = sh.halfExtents[1];
        let minZ = -sh.halfExtents[2], maxZ = sh.halfExtents[2];
        if (kind === 'polygon' && sh.points.length >= 3) {
          minX = Infinity; maxX = -Infinity; minY = Infinity; maxY = -Infinity;
          for (const [px, py] of sh.points) {
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
          minZ = -sh.extrudeHalfZ;
          maxZ = sh.extrudeHalfZ;
        }

        let tmin = 0;
        let tmax = maxDistance;
        let locNormal: Vec3 = [0, 1, 0];
        const slabs: Array<[number, number, number, number, Vec3, Vec3]> = [
          [_vTmp1.x, _vTmp2.x, minX, maxX, [-1, 0, 0], [1, 0, 0]],
          [_vTmp1.y, _vTmp2.y, minY, maxY, [0, -1, 0], [0, 1, 0]],
          [_vTmp1.z, _vTmp2.z, minZ, maxZ, [0, 0, -1], [0, 0, 1]],
        ];
        let missed = false;
        for (const [oVal, dVal, bMin, bMax, nLow, nHigh] of slabs) {
          if (Math.abs(dVal) < 1e-8) {
            if (oVal < bMin || oVal > bMax) { missed = true; break; }
          } else {
            let t1 = (bMin - oVal) / dVal;
            let t2 = (bMax - oVal) / dVal;
            let n = nLow;
            if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; n = nHigh; }
            if (t1 > tmin) { tmin = t1; locNormal = n; }
            tmax = Math.min(tmax, t2);
            if (tmin > tmax) { missed = true; break; }
          }
        }
        if (!missed && tmin >= 0 && tmin <= maxDistance && (!best || tmin < best.distance)) {
          _vTmp3.set(locNormal[0], locNormal[1], locNormal[2]).applyQuaternion(_qWorldB).normalize();
          best = {
            bodyId: b.id,
            distance: tmin,
            point: [origin[0] + dx * tmin, origin[1] + dy * tmin, origin[2] + dz * tmin],
            normal: [_vTmp3.x, _vTmp3.y, _vTmp3.z],
          };
        }
      }
    }

    return best;
  }

  private sampleTerrainAtBody(b: BodyState): number | null {
    let highest: number | null = null;
    for (const candidate of this.bodies) {
      if (candidate.shape !== 'terrain' || !candidate.terrain || candidate.id === b.id) continue;
      const th = sampleTerrainHeight(candidate.terrain.data, candidate.terrain.transform, b.pos[0], b.pos[2]);
      if (th !== null && (highest === null || th > highest)) {
        highest = th;
      }
    }
    return highest;
  }

  step(
    dt: number,
    gravity: number,
    restitution: number,
    friction: number,
    sampleGroundY?: (body: BodyState) => number | null,
  ) {
    const n = this.bodies.length;
    if (n === 0) return;

    const steps = Math.max(1, Math.min(4, Math.ceil(dt / 0.016)));
    const h = dt / steps;
    this.cachedSurface.clear();
    if (sampleGroundY) {
      for (let i = 0; i < n; i++) {
        const b = this.bodies[i];
        if (b.isStatic || b.isTrigger || b.sleeping || b.pos[1] <= -5000) continue;
        this.cachedSurface.set(b.id, sampleGroundY(b));
      }
    }

    for (let i = 0; i < n; i++) {
      const b = this.bodies[i];
      b.collidingWith.clear();
      b.triggeringWith.clear();
    }

    const nextTriggers = this.nextTriggers;
    nextTriggers.clear();
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const SLEEP_LIN_SQ = 0.0009;
    const SLEEP_ANG_SQ = 0.0016;
    const SLEEP_TIME = 0.45;
    const STRIDE = 65536;
    const useBroadphase = n >= 10;

    // Pick adaptive spatial hash cell size based on typical body diameter
    let cellSize = 2.0;
    if (useBroadphase) {
      let sumR = 0;
      let countR = 0;
      for (let i = 0; i < n; i++) {
        const r = this.bodies[i].broadRadius;
        if (r > 0.01 && r < 12) { sumR += r; countR++; }
      }
      if (countR > 0) cellSize = Math.max(0.5, Math.min(12, (sumR / countR) * 2.5));
    }
    const invCell = 1 / cellSize;

    const resolvePair = (i: number, j: number, s: number) => {
      const a = this.bodies[i];
      const b = this.bodies[j];
      if (a.isStatic && b.isStatic) return;
      if ((a.isStatic || a.sleeping) && (b.isStatic || b.sleeping)) return;
      if (a.shape === 'terrain' || b.shape === 'terrain') return;
      // Fast world AABB overlap rejection before touching narrowphase
      if (
        a.aabbMaxX < b.aabbMinX || a.aabbMinX > b.aabbMaxX ||
        a.aabbMaxY < b.aabbMinY || a.aabbMinY > b.aabbMaxY ||
        a.aabbMaxZ < b.aabbMinZ || a.aabbMinZ > b.aabbMaxZ
      ) {
        return;
      }
      this.lastPairsTested++;
      const is2dPair = a.is2d || b.is2d;

      for (let ia = 0; ia < a.shapes.length; ia++) {
        const sA = a.shapes[ia];
        if (!sA.enabled) continue;
        for (let ib = 0; ib < b.shapes.length; ib++) {
          const sB = b.shapes[ib];
          if (!sB.enabled) continue;
          this.lastNarrowphaseCalls++;
          const contact = collideShapes(a, sA, b, sB, is2dPair);
          if (!contact) continue;

          const { nx, ny, nz, depth, px, py, pz } = contact;

          if (sA.isTrigger || sB.isTrigger) {
            const trigId = sA.isTrigger ? a.id : b.id;
            const otherId = sA.isTrigger ? b.id : a.id;
            const key = `${trigId}|${otherId}`;
            a.triggeringWith.add(b.id);
            b.triggeringWith.add(a.id);
            if (!nextTriggers.has(key)) {
              nextTriggers.set(key, { trigId, otherId });
              if (s === steps - 1 || !this.activeTriggers.has(key)) {
                engineEvents.emit('trigger', {
                  aId: trigId,
                  bId: otherId,
                  type: !this.activeTriggers.has(key) ? 'enter' : 'stay',
                });
              }
            }
            continue;
          }

          // One-way platform check
          if (sA.oneWay && b.bodyType !== 'static') {
            if (ny < 0.35 || b.vel[1] > 0.15) continue;
          }
          if (sB.oneWay && a.bodyType !== 'static') {
            if (ny > -0.35 || a.vel[1] > 0.15) continue;
          }

          // Wake sleeping bodies on real contact with moving body
          if (a.sleeping && !b.isStatic && !b.sleeping) this.wakeBody(a);
          if (b.sleeping && !a.isStatic && !a.sleeping) this.wakeBody(b);

          a.collidingWith.add(b.id);
          b.collidingWith.add(a.id);

          const invA = a.isStatic ? 0 : (a.bodyType === 'kinematic' ? 0.05 / a.mass : 1 / a.mass);
          const invB = b.isStatic ? 0 : (b.bodyType === 'kinematic' ? 0.05 / b.mass : 1 / b.mass);
          const invSum = invA + invB;
          if (invSum <= 0) continue;

          a.pos[0] -= nx * depth * (invA / invSum);
          a.pos[1] -= ny * depth * (invA / invSum);
          if (!a.is2d) a.pos[2] -= nz * depth * (invA / invSum);
          b.pos[0] += nx * depth * (invB / invSum);
          b.pos[1] += ny * depth * (invB / invSum);
          if (!b.is2d) b.pos[2] += nz * depth * (invB / invSum);

          if (ny > 0.5 && !b.isStatic && b.vel[1] <= 0.15) b.grounded = true;
          if (ny < -0.5 && !a.isStatic && a.vel[1] <= 0.15) a.grounded = true;

          const rvx = b.vel[0] - a.vel[0];
          const rvy = b.vel[1] - a.vel[1];
          const rvz = is2dPair ? 0 : (b.vel[2] - a.vel[2]);
          const rel = rvx * nx + rvy * ny + rvz * nz;

          if (rel < 0) {
            const effRest = Math.min(1, Math.max(0, (a.restitution + b.restitution) * 0.5 || restitution));
            const e = Math.abs(ny) > 0.5 && Math.abs(rel) < 0.7 ? 0 : effRest;
            const imp = (-(1 + e) * rel) / invSum;

            a.vel[0] -= nx * imp * invA;
            a.vel[1] -= ny * imp * invA;
            if (!a.is2d) a.vel[2] -= nz * imp * invA;
            b.vel[0] += nx * imp * invB;
            b.vel[1] += ny * imp * invB;
            if (!b.is2d) b.vel[2] += nz * imp * invB;

            const effFric = Math.max(0, Math.min(1, (a.friction + b.friction) * 0.5 || friction));
            const tx = rvx - rel * nx;
            const ty = rvy - rel * ny;
            const tz = rvz - rel * nz;
            const tLen = Math.hypot(tx, ty, tz);
            if (tLen > 1e-5 && effFric > 0) {
              const ux = tx / tLen, uy = ty / tLen, uz = tz / tLen;
              const fricImp = Math.min(tLen / invSum, Math.abs(imp) * effFric);
              a.vel[0] += ux * fricImp * invA;
              a.vel[1] += uy * fricImp * invA;
              if (!a.is2d) a.vel[2] += uz * fricImp * invA;
              b.vel[0] -= ux * fricImp * invB;
              b.vel[1] -= uy * fricImp * invB;
              if (!b.is2d) b.vel[2] -= uz * fricImp * invB;
            }

            const cKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
            const prevAt = this.lastCollisionEmit.get(cKey) ?? 0;
            if (nowMs - prevAt > 60) {
              this.lastCollisionEmit.set(cKey, nowMs);
              engineEvents.emit('collision', {
                aId: a.id,
                bId: b.id,
                impulse: Math.abs(imp),
                normal: [nx, ny, nz],
                point: [px, py, pz],
              });
            }
          }
        }
      }
    };

    this.lastPairsTested = 0;
    this.lastNarrowphaseCalls = 0;
    this.lastBroadphaseCells = 0;

    for (let s = 0; s < steps; s++) {
      // 1. Integrate active velocities & positions and refresh broadphase AABBs
      for (let i = 0; i < n; i++) {
        const b = this.bodies[i];
        if (b.isStatic || b.isTrigger) continue;
        if (b.sleeping) continue;
        if (b.pos[1] <= -5000) {
          b.vel[1] = 0;
          b.grounded = false;
          continue;
        }
        const prevBottom = b.pos[1] - b.bottomOffset;
        if (b.useGravity && !b.suspendGravity) {
          b.vel[1] -= gravity * (b.gravityScale ?? 1) * h;
        }
        b.pos[0] += b.vel[0] * h;
        b.pos[1] += b.vel[1] * h;
        if (!b.is2d) {
          b.pos[2] += b.vel[2] * h;
          if (!b.lockRotation) {
            b.rot[0] += b.spin[0] * h;
            b.rot[1] += b.spin[1] * h;
            b.rot[2] += b.spin[2] * h;
          }
        } else {
          b.vel[2] = 0;
          b.pos[2] = b.base[2];
          if (!b.lockRotation) {
            b.rot[2] += b.spin[2] * h;
          }
        }

        const terrainY = this.sampleTerrainAtBody(b);
        const rayY = sampleGroundY ? (this.cachedSurface.get(b.id) ?? null) : null;
        let surfaceY: number | null = terrainY;
        if (rayY !== null && (surfaceY === null || rayY > surfaceY)) surfaceY = rayY;

        const curBottom = b.pos[1] - b.bottomOffset;
        if (
          surfaceY !== null &&
          curBottom <= surfaceY + 0.005 &&
          prevBottom >= surfaceY - Math.max(0.08, Math.abs(b.vel[1] * h) + 0.08)
        ) {
          b.pos[1] = surfaceY + b.bottomOffset;
          const bRest = Math.max(0, Math.min(1, b.restitution ?? restitution));
          const bFric = Math.max(0, Math.min(1, b.friction ?? friction));
          if (b.vel[1] < 0) {
            const bounce = -b.vel[1] * bRest;
            b.vel[1] = bounce < 0.45 ? 0 : bounce;
            if (!b.lockRotation && Math.abs(b.vel[1]) > 0.2 && !b.is2d) {
              b.spin[0] += b.vel[2] * 0.06;
              b.spin[2] -= b.vel[0] * 0.06;
            }
          }
          const damp = Math.max(0, 1 - bFric * 0.35);
          b.vel[0] *= damp;
          if (!b.is2d) b.vel[2] *= damp;
          b.spin[0] *= Math.max(0, 1 - bFric * 0.28);
          b.spin[1] *= Math.max(0, 1 - bFric * 0.28);
          b.spin[2] *= Math.max(0, 1 - bFric * 0.28);
          b.grounded = b.vel[1] === 0;
        } else {
          b.grounded = false;
        }
        this.updateBodyBroadAabb(b);
      }

      // 2. Broadphase collision dispatch (Spatial Hash Grid for 10+ bodies, direct AABB for tiny scenes)
      if (!useBroadphase) {
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) {
            resolvePair(i, j, s);
          }
        }
      } else {
        for (let k = 0; k < this.activeBucketKeys.length; k++) {
          const arr = this.gridBuckets.get(this.activeBucketKeys[k]);
          if (arr) arr.length = 0;
        }
        this.activeBucketKeys.length = 0;
        this.largeBodyIndices.length = 0;
        this.visitedPairs.clear();

        for (let i = 0; i < n; i++) {
          const b = this.bodies[i];
          if (b.shape === 'terrain') continue;
          const x0 = Math.floor(b.aabbMinX * invCell);
          const x1 = Math.floor(b.aabbMaxX * invCell);
          const y0 = Math.floor(b.aabbMinY * invCell);
          const y1 = Math.floor(b.aabbMaxY * invCell);
          const z0 = b.is2d ? 0 : Math.floor(b.aabbMinZ * invCell);
          const z1 = b.is2d ? 0 : Math.floor(b.aabbMaxZ * invCell);
          const span = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
          if (span > 27) {
            this.largeBodyIndices.push(i);
            continue;
          }
          for (let x = x0; x <= x1; x++) {
            for (let y = y0; y <= y1; y++) {
              for (let z = z0; z <= z1; z++) {
                // Spatial hash folded to positive 32-bit int
                const hash = (((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) >>> 0);
                let bucket = this.gridBuckets.get(hash);
                if (!bucket) {
                  bucket = [];
                  this.gridBuckets.set(hash, bucket);
                }
                if (bucket.length === 0) this.activeBucketKeys.push(hash);
                bucket.push(i);
              }
            }
          }
        }
        this.lastBroadphaseCells = this.activeBucketKeys.length;

        for (let k = 0; k < this.activeBucketKeys.length; k++) {
          const bucket = this.gridBuckets.get(this.activeBucketKeys[k]);
          if (!bucket || bucket.length < 2) continue;
          const blen = bucket.length;
          for (let u = 0; u < blen; u++) {
            const aIdx = bucket[u];
            for (let v = u + 1; v < blen; v++) {
              const bIdx = bucket[v];
              const lo = aIdx < bIdx ? aIdx : bIdx;
              const hi = aIdx < bIdx ? bIdx : aIdx;
              const pairKey = lo * STRIDE + hi;
              if (this.visitedPairs.has(pairKey)) continue;
              this.visitedPairs.add(pairKey);
              resolvePair(lo, hi, s);
            }
          }
        }

        // Test large/world-boundary bodies against all other bodies (O(L*N), typically L <= 2)
        for (let li = 0; li < this.largeBodyIndices.length; li++) {
          const aIdx = this.largeBodyIndices[li];
          for (let bIdx = 0; bIdx < n; bIdx++) {
            if (aIdx === bIdx) continue;
            const lo = aIdx < bIdx ? aIdx : bIdx;
            const hi = aIdx < bIdx ? bIdx : aIdx;
            const pairKey = lo * STRIDE + hi;
            if (this.visitedPairs.has(pairKey)) continue;
            this.visitedPairs.add(pairKey);
            resolvePair(lo, hi, s);
          }
        }
      }
    }

    // 3. Sleep check for settled dynamic bodies
    let sleepingCount = 0;
    for (let i = 0; i < n; i++) {
      const b = this.bodies[i];
      if (b.isStatic || b.isTrigger) continue;
      const linSq = b.vel[0] * b.vel[0] + b.vel[1] * b.vel[1] + b.vel[2] * b.vel[2];
      const angSq = b.spin[0] * b.spin[0] + b.spin[1] * b.spin[1] + b.spin[2] * b.spin[2];
      if (b.grounded && linSq < SLEEP_LIN_SQ && angSq < SLEEP_ANG_SQ) {
        b.sleepTimer += dt;
        if (b.sleepTimer >= SLEEP_TIME) {
          b.sleeping = true;
          b.vel[0] = 0; b.vel[1] = 0; b.vel[2] = 0;
          b.spin[0] = 0; b.spin[1] = 0; b.spin[2] = 0;
        }
      } else {
        b.sleepTimer = 0;
      }
      if (b.sleeping) sleepingCount++;
    }
    this.lastSleepingCount = sleepingCount;

    // Emit trigger 'exit' events for triggers left during this step
    for (const [key, info] of this.activeTriggers.entries()) {
      if (!nextTriggers.has(key)) {
        engineEvents.emit('trigger', {
          aId: info.trigId,
          bId: info.otherId,
          type: 'exit',
        });
      }
    }
    // Swap trigger maps without allocating new Map every frame
    const prevMap = this.activeTriggers;
    this.activeTriggers = nextTriggers;
    this.nextTriggers = prevMap;
    this.nextTriggers.clear();

    for (let i = 0; i < n; i++) {
      this.bodies[i].suspendGravity = false;
    }
  }
}

export function bodyRadius(obj: SceneObject): number {
  if (obj.kind === 'mesh') {
    const m = obj.mesh;
    if (!m) return 0.5;
    let maxR = 0;
    for (let i = 0; i < m.positions.length; i += 3) {
      maxR = Math.max(maxR, Math.hypot(m.positions[i], m.positions[i + 1], m.positions[i + 2]));
    }
    return Math.max(0.001, maxR * Math.max(obj.transform.scale[0], obj.transform.scale[1], obj.transform.scale[2]));
  }
  return 0.5;
}
