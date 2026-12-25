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
  private acc = 0;
  private rand: () => number;

  constructor(public data: ParticleData) {
    this.rand = rng(data.seed || 7);
    this.reset();
  }

  reset() {
    this.particles = [];
    this.acc = 0;
    const n = Math.max(1, Math.min(20000, this.data.count));
    for (let i = 0; i < n; i++) {
      const life = this.data.lifetime * (0.5 + this.rand() * 0.5);
      this.particles.push(this.spawn(this.rand() * life, life));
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
    this.acc += dt * d.rate;
    for (const pt of this.particles) {
      pt.age += dt;
      pt.v[1] -= d.gravity * dt;
      pt.v[0] *= 1 - 0.4 * dt;
      pt.v[2] *= 1 - 0.4 * dt;
      pt.p[0] += pt.v[0] * dt;
      pt.p[1] += pt.v[1] * dt;
      pt.p[2] += pt.v[2] * dt;
      if (pt.age >= pt.life) {
        if (this.particles.length <= n) Object.assign(pt, this.spawn(0, d.lifetime * (0.5 + this.rand() * 0.5)));
        else pt.age = pt.life;
      }
    }
    if (this.acc >= 1 && this.particles.length < n) {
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
/* Rigid bodies                                                        */
/* ------------------------------------------------------------------ */

export interface BodyState {
  id: string;
  pos: Vec3;
  vel: Vec3;
  rot: Vec3;
  spin: Vec3;
  radius: number;
  bottomOffset: number;
  halfX: number;
  halfZ: number;
  mass: number;
  useGravity: boolean;
  isStatic: boolean;
  grounded: boolean;
  base: Vec3;
  baseRot: Vec3;
  rest: number;
}

export interface AddBodyOptions {
  radius: number;
  bottomOffset?: number;
  halfX?: number;
  halfZ?: number;
  mass?: number;
  useGravity?: boolean;
  isStatic?: boolean;
}

export class PhysicsSim {
  bodies: BodyState[] = [];
  private initial = new Map<string, { pos: Vec3; rot: Vec3 }>();

  add(id: string, pos: Vec3, rot: Vec3, opts: number | AddBodyOptions) {
    const o: AddBodyOptions = typeof opts === 'number' ? { radius: opts } : opts;
    this.bodies.push({
      id,
      pos: [...pos],
      vel: [0, 0, 0],
      rot: [...rot],
      spin: [0, 0, 0],
      radius: Math.max(0.05, o.radius),
      bottomOffset: Math.max(0, o.bottomOffset ?? o.radius),
      halfX: Math.max(0.05, o.halfX ?? o.radius * 0.7),
      halfZ: Math.max(0.05, o.halfZ ?? o.radius * 0.7),
      mass: Math.max(0.05, o.mass ?? 1),
      useGravity: o.useGravity ?? true,
      isStatic: o.isStatic ?? false,
      grounded: false,
      base: [...pos],
      baseRot: [...rot],
      rest: 0.35,
    });
    this.initial.set(id, { pos: [...pos], rot: [...rot] });
  }

  reset() {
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
    b.pos[2] = z;
    b.vel[0] = 0;
    b.vel[1] = 0;
    b.vel[2] = 0;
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
    b.vel[2] += vz;
    b.spin[0] += spinX;
    b.spin[2] += spinZ;
    if (vy > 0.1) b.grounded = false;
    return true;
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
    // Query real scene collision surface once per body per frame for smooth mobile performance.
    const cachedSurface = new Map<string, number | null>();
    if (sampleGroundY) {
      for (const b of this.bodies) {
        if (b.isStatic || b.pos[1] <= -500) continue;
        cachedSurface.set(b.id, sampleGroundY(b));
      }
    }

    for (let s = 0; s < steps; s++) {
      for (const b of this.bodies) {
        if (b.isStatic) continue;
        if (b.pos[1] <= -500) {
          b.vel[1] = 0;
          b.grounded = false;
          continue;
        }
        const prevBottom = b.pos[1] - b.bottomOffset;
        if (b.useGravity) b.vel[1] -= gravity * h;
        b.pos[0] += b.vel[0] * h;
        b.pos[1] += b.vel[1] * h;
        b.pos[2] += b.vel[2] * h;
        b.rot[0] += b.spin[0] * h;
        b.rot[1] += b.spin[1] * h;
        b.rot[2] += b.spin[2] * h;

        const surfaceY = sampleGroundY ? (cachedSurface.get(b.id) ?? null) : null;
        const curBottom = b.pos[1] - b.bottomOffset;

        if (
          surfaceY !== null &&
          curBottom <= surfaceY + 0.04 &&
          prevBottom >= surfaceY - Math.max(0.6, Math.abs(b.vel[1] * h) + 0.35)
        ) {
          b.pos[1] = surfaceY + b.bottomOffset;
          if (b.vel[1] < 0) {
            const bounce = -b.vel[1] * restitution;
            b.vel[1] = bounce < 0.45 ? 0 : bounce;
            if (Math.abs(b.vel[1]) > 0.2) {
              b.spin[0] += b.vel[2] * 0.06;
              b.spin[2] -= b.vel[0] * 0.06;
            }
          }
          const damp = Math.max(0, 1 - friction * 0.45);
          b.vel[0] *= damp;
          b.vel[2] *= damp;
          b.spin[0] *= Math.max(0, 1 - friction * 0.28);
          b.spin[1] *= Math.max(0, 1 - friction * 0.28);
          b.spin[2] *= Math.max(0, 1 - friction * 0.28);
          b.grounded = b.vel[1] === 0;
        } else {
          b.grounded = false;
        }
      }

      // Real AABB + mass-weighted pairwise collision resolution (supports stacking & horizontal walls)
      for (let i = 0; i < this.bodies.length; i++) {
        for (let j = i + 1; j < this.bodies.length; j++) {
          const a = this.bodies[i];
          const b = this.bodies[j];
          if (a.isStatic && b.isStatic) continue;
          // Flat thin planes/grids are handled by surface raycast so bodies fall cleanly past their edges
          const aIsFloorPlane = a.isStatic && a.bottomOffset < 0.08 && (a.halfX > 1.5 || a.halfZ > 1.5);
          const bIsFloorPlane = b.isStatic && b.bottomOffset < 0.08 && (b.halfX > 1.5 || b.halfZ > 1.5);
          if (aIsFloorPlane || bIsFloorPlane) continue;

          const aBottom = a.pos[1] - a.bottomOffset;
          const aTop = a.pos[1] + Math.max(a.bottomOffset, a.radius * 0.7);
          const bBottom = b.pos[1] - b.bottomOffset;
          const bTop = b.pos[1] + Math.max(b.bottomOffset, b.radius * 0.7);

          const ox = (a.halfX + b.halfX) - Math.abs(b.pos[0] - a.pos[0]);
          const oz = (a.halfZ + b.halfZ) - Math.abs(b.pos[2] - a.pos[2]);
          const oy = Math.min(aTop, bTop) - Math.max(aBottom, bBottom);

          if (ox <= 0 || oy <= 0 || oz <= 0) continue;

          const aCenterY = (aBottom + aTop) * 0.5;
          const bCenterY = (bBottom + bTop) * 0.5;
          let nx = 0, ny = 0, nz = 0, overlap = 0;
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

          const invA = a.isStatic ? 0 : 1 / a.mass;
          const invB = b.isStatic ? 0 : 1 / b.mass;
          const invSum = invA + invB || 1;
          a.pos[0] -= nx * overlap * (invA / invSum);
          a.pos[1] -= ny * overlap * (invA / invSum);
          a.pos[2] -= nz * overlap * (invA / invSum);
          b.pos[0] += nx * overlap * (invB / invSum);
          b.pos[1] += ny * overlap * (invB / invSum);
          b.pos[2] += nz * overlap * (invB / invSum);

          if (ny > 0.5 && !b.isStatic && b.vel[1] <= 0.15) b.grounded = true;
          if (ny < -0.5 && !a.isStatic && a.vel[1] <= 0.15) a.grounded = true;

          const rel = (b.vel[0] - a.vel[0]) * nx + (b.vel[1] - a.vel[1]) * ny + (b.vel[2] - a.vel[2]) * nz;
          if (rel < 0) {
            const e = ny !== 0 && Math.abs(rel) < 0.7 ? 0 : restitution;
            const imp = (-(1 + e) * rel) / invSum;
            a.vel[0] -= nx * imp * invA;
            a.vel[1] -= ny * imp * invA;
            a.vel[2] -= nz * imp * invA;
            b.vel[0] += nx * imp * invB;
            b.vel[1] += ny * imp * invB;
            b.vel[2] += nz * imp * invB;
          }
        }
      }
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
    return Math.max(0.05, maxR * Math.max(obj.transform.scale[0], obj.transform.scale[1], obj.transform.scale[2]));
  }
  return 0.5;
}
