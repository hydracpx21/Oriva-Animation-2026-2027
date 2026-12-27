import * as THREE from 'three';
import type { ClothData, HairData, ParticleData, SceneObject, Vec3 } from '../../types';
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

  step(dt: number) {
    const d = this.data;
    const n = Math.max(1, Math.min(20000, d.count));
    if (!this.paused) this.acc += dt * d.rate;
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
    const c0 = hexToRgb(this.data.color);
    const c1 = hexToRgb(this.data.colorEnd);
    for (let i = 0; i < n; i++) {
      const p = this.particles[i];
      pos[i * 3] = p.p[0]; pos[i * 3 + 1] = p.p[1]; pos[i * 3 + 2] = p.p[2];
      const t = Math.min(1, p.age / Math.max(0.001, p.life));
      col[i * 3] = c0[0] + (c1[0] - c0[0]) * t;
      col[i * 3 + 1] = c0[1] + (c1[1] - c0[1]) * t;
      col[i * 3 + 2] = c0[2] + (c1[2] - c0[2]) * t;
      size[i] = this.data.size + (this.data.sizeEnd - this.data.size) * t;
      alpha[i] = 1 - Math.pow(t, 3);
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
    return g;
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
/* Rigid bodies & Colliders                                            */
/* ------------------------------------------------------------------ */

import type { ColliderShape, TerrainData, Transform } from '../../types';
import { sampleTerrainHeight } from '../terrain/TerrainSystem';
import { engineEvents } from '../core/EventBus';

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
  isStatic: boolean;
  isTrigger: boolean;
  shape: ColliderShape;
  is2d: boolean;
  grounded: boolean;
  base: Vec3;
  baseRot: Vec3;
  rest: number;
  terrain?: { data: TerrainData; transform: Transform };
}

export interface AddBodyOptions {
  radius: number;
  bottomOffset?: number;
  halfX?: number;
  halfY?: number;
  halfZ?: number;
  mass?: number;
  useGravity?: boolean;
  isStatic?: boolean;
  isTrigger?: boolean;
  shape?: ColliderShape;
  is2d?: boolean;
  terrain?: { data: TerrainData; transform: Transform };
}

export interface RaycastHit {
  bodyId: string;
  distance: number;
  point: Vec3;
  normal: Vec3;
}

export class PhysicsSim {
  bodies: BodyState[] = [];
  private initial = new Map<string, { pos: Vec3; rot: Vec3 }>();
  private activeTriggers = new Set<string>();
  private lastCollisionEmit = new Map<string, number>();

  add(id: string, pos: Vec3, rot: Vec3, opts: number | AddBodyOptions) {
    const o: AddBodyOptions = typeof opts === 'number' ? { radius: opts } : opts;
    const radius = Math.max(0.05, o.radius);
    const halfX = Math.max(0.05, o.halfX ?? radius * 0.7);
    const halfY = Math.max(0.05, o.halfY ?? Math.max(o.bottomOffset ?? radius, radius * 0.7));
    const halfZ = Math.max(0.05, o.halfZ ?? radius * 0.7);
    this.bodies.push({
      id,
      pos: [...pos],
      vel: [0, 0, 0],
      rot: [...rot],
      spin: [0, 0, 0],
      radius,
      bottomOffset: o.bottomOffset ?? radius,
      halfX,
      halfY,
      halfZ,
      mass: Math.max(0.05, o.mass ?? 1),
      useGravity: o.useGravity ?? true,
      isStatic: o.isStatic ?? false,
      isTrigger: Boolean(o.isTrigger),
      shape: o.shape ?? 'auto',
      is2d: Boolean(o.is2d),
      grounded: false,
      base: [...pos],
      baseRot: [...rot],
      rest: 0.35,
      terrain: o.terrain,
    });
    this.initial.set(id, { pos: [...pos], rot: [...rot] });
  }

  reset() {
    this.activeTriggers.clear();
    this.lastCollisionEmit.clear();
    for (const b of this.bodies) {
      const init = this.initial.get(b.id);
      if (init) { b.pos = [...init.pos]; b.rot = [...init.rot]; }
      b.vel = [0, 0, 0];
      b.spin = [0, 0, 0];
      b.grounded = false;
    }
  }

  getBody(id: string): BodyState | undefined {
    return this.bodies.find((b) => b.id === id);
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
    return true;
  }

  moveBodyHorizontal(id: string, x: number, z: number) {
    const b = this.getBody(id);
    if (!b) return false;
    b.pos[0] = x;
    if (!b.is2d) b.pos[2] = z;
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
    return true;
  }

  applyImpulse(id: string, vx: number, vy: number, vz: number, spinX = 0, spinZ = 0) {
    const b = this.getBody(id);
    if (!b || b.isStatic) return false;
    b.vel[0] += vx;
    b.vel[1] += vy;
    b.vel[2] += b.is2d ? 0 : vz;
    b.spin[0] += b.is2d ? 0 : spinX;
    b.spin[2] += spinZ;
    if (vy > 0.1) b.grounded = false;
    return true;
  }

  setVelocity(id: string, vx: number, vy: number, vz: number): boolean {
    const b = this.getBody(id);
    if (!b || b.isStatic) return false;
    b.vel[0] = vx;
    b.vel[1] = vy;
    b.vel[2] = b.is2d ? 0 : vz;
    if (vy > 0.1) b.grounded = false;
    return true;
  }

  getVelocity(id: string): Vec3 {
    const b = this.getBody(id);
    return b ? [...b.vel] : [0, 0, 0];
  }

  setBodyProperties(id: string, patch: { useGravity?: boolean; isStatic?: boolean; mass?: number }): boolean {
    const b = this.getBody(id);
    if (!b) return false;
    if (patch.useGravity !== undefined) b.useGravity = patch.useGravity;
    if (patch.isStatic !== undefined) b.isStatic = patch.isStatic;
    if (patch.mass !== undefined) b.mass = Math.max(0.05, patch.mass);
    return true;
  }

  removeBody(id: string): boolean {
    const idx = this.bodies.findIndex((b) => b.id === id);
    if (idx < 0) return false;
    this.bodies.splice(idx, 1);
    this.initial.delete(id);
    return true;
  }

  /** Raycasts against all active colliders (box, sphere, capsule, terrain). */
  raycast(origin: Vec3, direction: Vec3, maxDistance = 100, excludeId?: string): RaycastHit | null {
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
              best = {
                bodyId: b.id,
                distance: dist,
                point: [px, th, pz],
                normal: [0, 1, 0],
              };
            }
            break;
          }
        }
        continue;
      }

      if (b.shape === 'sphere' || b.shape === 'capsule') {
        const cx = b.pos[0];
        const cy = b.pos[1] - b.bottomOffset + b.halfY;
        const cz = b.pos[2];
        const r = Math.max(0.05, Math.min(b.radius, Math.max(b.halfX, b.halfZ)));
        const ocx = origin[0] - cx;
        const ocy = origin[1] - cy;
        const ocz = origin[2] - cz;
        const half = ocx * dx + ocy * dy + ocz * dz;
        const c = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
        const disc = half * half - c;
        if (disc >= 0) {
          const dist = -half - Math.sqrt(disc);
          if (dist >= 0 && dist <= maxDistance && (!best || dist < best.distance)) {
            const px = origin[0] + dx * dist;
            const py = origin[1] + dy * dist;
            const pz = origin[2] + dz * dist;
            const nl = Math.hypot(px - cx, py - cy, pz - cz) || 1;
            best = {
              bodyId: b.id,
              distance: dist,
              point: [px, py, pz],
              normal: [(px - cx) / nl, (py - cy) / nl, (pz - cz) / nl],
            };
          }
        }
        continue;
      }

      // Slab AABB intersection
      const minX = b.pos[0] - b.halfX;
      const maxX = b.pos[0] + b.halfX;
      const minY = b.pos[1] - b.bottomOffset;
      const maxY = b.pos[1] - b.bottomOffset + b.halfY * 2;
      const minZ = b.pos[2] - b.halfZ;
      const maxZ = b.pos[2] + b.halfZ;
      let tmin = 0;
      let tmax = maxDistance;
      let hitNormal: Vec3 = [0, 1, 0];

      const slabs: Array<[number, number, number, number, Vec3, Vec3]> = [
        [origin[0], dx, minX, maxX, [-1, 0, 0], [1, 0, 0]],
        [origin[1], dy, minY, maxY, [0, -1, 0], [0, 1, 0]],
        [origin[2], dz, minZ, maxZ, [0, 0, -1], [0, 0, 1]],
      ];
      let missed = false;
      for (const [oVal, dVal, bMin, bMax, nLow, nHigh] of slabs) {
        if (Math.abs(dVal) < 1e-8) {
          if (oVal < bMin || oVal > bMax) {
            missed = true;
            break;
          }
        } else {
          let t1 = (bMin - oVal) / dVal;
          let t2 = (bMax - oVal) / dVal;
          let n = nLow;
          if (t1 > t2) {
            const tmp = t1; t1 = t2; t2 = tmp;
            n = nHigh;
          }
          if (t1 > tmin) {
            tmin = t1;
            hitNormal = n;
          }
          tmax = Math.min(tmax, t2);
          if (tmin > tmax) {
            missed = true;
            break;
          }
        }
      }
      if (!missed && tmin >= 0 && tmin <= maxDistance && (!best || tmin < best.distance)) {
        best = {
          bodyId: b.id,
          distance: tmin,
          point: [origin[0] + dx * tmin, origin[1] + dy * tmin, origin[2] + dz * tmin],
          normal: hitNormal,
        };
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
    const steps = Math.max(1, Math.min(8, Math.ceil(dt / 0.01)));
    const h = dt / steps;
    const cachedSurface = new Map<string, number | null>();
    if (sampleGroundY) {
      for (const b of this.bodies) {
        if (b.isStatic || b.isTrigger || b.pos[1] <= -5000) continue;
        cachedSurface.set(b.id, sampleGroundY(b));
      }
    }

    const nextTriggers = new Set<string>();
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    for (let s = 0; s < steps; s++) {
      for (const b of this.bodies) {
        if (b.isStatic || b.isTrigger) continue;
        if (b.pos[1] <= -5000) {
          b.vel[1] = 0;
          b.grounded = false;
          continue;
        }
        const prevBottom = b.pos[1] - b.bottomOffset;
        if (b.useGravity) b.vel[1] -= gravity * h;
        b.pos[0] += b.vel[0] * h;
        b.pos[1] += b.vel[1] * h;
        if (!b.is2d) {
          b.pos[2] += b.vel[2] * h;
          b.rot[0] += b.spin[0] * h;
          b.rot[1] += b.spin[1] * h;
        } else {
          b.vel[2] = 0;
          b.pos[2] = b.base[2];
        }
        b.rot[2] += b.spin[2] * h;

        const terrainY = this.sampleTerrainAtBody(b);
        const rayY = sampleGroundY ? (cachedSurface.get(b.id) ?? null) : null;
        let surfaceY: number | null = terrainY;
        if (rayY !== null && (surfaceY === null || rayY > surfaceY)) surfaceY = rayY;

        const curBottom = b.pos[1] - b.bottomOffset;
        if (
          surfaceY !== null &&
          curBottom <= surfaceY + 0.005 &&
          prevBottom >= surfaceY - Math.max(0.08, Math.abs(b.vel[1] * h) + 0.08)
        ) {
          b.pos[1] = surfaceY + b.bottomOffset;
          if (b.vel[1] < 0) {
            const bounce = -b.vel[1] * restitution;
            b.vel[1] = bounce < 0.45 ? 0 : bounce;
            if (Math.abs(b.vel[1]) > 0.2 && !b.is2d) {
              b.spin[0] += b.vel[2] * 0.06;
              b.spin[2] -= b.vel[0] * 0.06;
            }
          }
          const damp = Math.max(0, 1 - friction * 0.45);
          b.vel[0] *= damp;
          if (!b.is2d) b.vel[2] *= damp;
          b.spin[0] *= Math.max(0, 1 - friction * 0.28);
          b.spin[1] *= Math.max(0, 1 - friction * 0.28);
          b.spin[2] *= Math.max(0, 1 - friction * 0.28);
          b.grounded = b.vel[1] === 0;
        } else {
          b.grounded = false;
        }
      }

      // Pairwise narrowphase collision + trigger dispatch
      for (let i = 0; i < this.bodies.length; i++) {
        for (let j = i + 1; j < this.bodies.length; j++) {
          const a = this.bodies[i];
          const b = this.bodies[j];
          if (a.isStatic && b.isStatic) continue;
          if (a.shape === 'terrain' || b.shape === 'terrain') continue;
          const aIsFloorPlane = a.isStatic && !a.isTrigger && a.shape === 'plane' || (a.isStatic && !a.isTrigger && a.bottomOffset < 0.08 && (a.halfX > 1.5 || a.halfZ > 1.5));
          const bIsFloorPlane = b.isStatic && !b.isTrigger && b.shape === 'plane' || (b.isStatic && !b.isTrigger && b.bottomOffset < 0.08 && (b.halfX > 1.5 || b.halfZ > 1.5));
          if (aIsFloorPlane || bIsFloorPlane) continue;

          const aBottom = a.pos[1] - a.bottomOffset;
          const aTop = a.pos[1] + Math.max(a.bottomOffset, a.halfY);
          const bBottom = b.pos[1] - b.bottomOffset;
          const bTop = b.pos[1] + Math.max(b.bottomOffset, b.halfY);

          let nx = 0;
          let ny = 0;
          let nz = 0;
          let overlap = 0;

          if (a.shape === 'sphere' && b.shape === 'sphere') {
            const acy = (aBottom + aTop) * 0.5;
            const bcy = (bBottom + bTop) * 0.5;
            const dx = b.pos[0] - a.pos[0];
            const dy = bcy - acy;
            const dz = a.is2d || b.is2d ? 0 : b.pos[2] - a.pos[2];
            const dist = Math.hypot(dx, dy, dz);
            const minD = Math.min(a.radius, Math.max(a.halfX, a.halfY)) + Math.min(b.radius, Math.max(b.halfX, b.halfY));
            if (dist >= minD) continue;
            overlap = minD - dist;
            if (dist > 1e-5) {
              nx = dx / dist; ny = dy / dist; nz = dz / dist;
            } else {
              ny = 1;
            }
          } else {
            const ox = (a.halfX + b.halfX) - Math.abs(b.pos[0] - a.pos[0]);
            const oz = (a.is2d || b.is2d) ? 1 : ((a.halfZ + b.halfZ) - Math.abs(b.pos[2] - a.pos[2]));
            const oy = Math.min(aTop, bTop) - Math.max(aBottom, bBottom);
            if (ox <= 0 || oy <= 0 || oz <= 0) continue;

            const aCenterY = (aBottom + aTop) * 0.5;
            const bCenterY = (bBottom + bTop) * 0.5;
            if (oy <= ox && oy <= oz) {
              ny = bCenterY >= aCenterY ? 1 : -1;
              overlap = oy;
            } else if (ox <= oz) {
              nx = b.pos[0] >= a.pos[0] ? 1 : -1;
              overlap = ox;
            } else {
              nz = b.pos[2] >= a.pos[2] ? 1 : -1;
              overlap = oz;
            }
          }

          if (a.isTrigger || b.isTrigger) {
            const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
            const trigId = a.isTrigger ? a.id : b.id;
            const otherId = a.isTrigger ? b.id : a.id;
            nextTriggers.add(key);
            engineEvents.emit('trigger', {
              aId: trigId,
              bId: otherId,
              type: !this.activeTriggers.has(key) ? 'enter' : 'stay',
            });
            continue;
          }

          const invA = a.isStatic ? 0 : 1 / a.mass;
          const invB = b.isStatic ? 0 : 1 / b.mass;
          const invSum = invA + invB || 1;
          a.pos[0] -= nx * overlap * (invA / invSum);
          a.pos[1] -= ny * overlap * (invA / invSum);
          if (!a.is2d) a.pos[2] -= nz * overlap * (invA / invSum);
          b.pos[0] += nx * overlap * (invB / invSum);
          b.pos[1] += ny * overlap * (invB / invSum);
          if (!b.is2d) b.pos[2] += nz * overlap * (invB / invSum);

          if (ny > 0.5 && !b.isStatic && b.vel[1] <= 0.15) b.grounded = true;
          if (ny < -0.5 && !a.isStatic && a.vel[1] <= 0.15) a.grounded = true;

          const rel = (b.vel[0] - a.vel[0]) * nx + (b.vel[1] - a.vel[1]) * ny + (b.vel[2] - a.vel[2]) * nz;
          if (rel < 0) {
            const e = ny !== 0 && Math.abs(rel) < 0.7 ? 0 : restitution;
            const imp = (-(1 + e) * rel) / invSum;
            a.vel[0] -= nx * imp * invA;
            a.vel[1] -= ny * imp * invA;
            if (!a.is2d) a.vel[2] -= nz * imp * invA;
            b.vel[0] += nx * imp * invB;
            b.vel[1] += ny * imp * invB;
            if (!b.is2d) b.vel[2] += nz * imp * invB;

            const cKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
            const prevAt = this.lastCollisionEmit.get(cKey) ?? 0;
            if (nowMs - prevAt > 60) {
              this.lastCollisionEmit.set(cKey, nowMs);
              engineEvents.emit('collision', {
                aId: a.id,
                bId: b.id,
                impulse: Math.abs(imp),
                normal: [nx, ny, nz],
              });
            }
          }
        }
      }
    }

    this.activeTriggers = nextTriggers;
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
    return Math.max(0.05, maxR * Math.max(obj.transform.scale[0], obj.transform.scale[1], obj.transform.scale[2]));
  }
  return 0.5;
}
