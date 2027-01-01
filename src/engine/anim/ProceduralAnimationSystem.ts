/**
 * PRISM ENGINE — Procedural Animation & Kinematics System.
 * Real 3D runtime solvers: Two-Bone Analytic IK (with pole target), FABRIK, CCD,
 * damped Look-At with angular clamping, second-order spring/jiggle secondary motion,
 * procedural bipedal/hover gait generator, foot planting ground adaptation,
 * and an extensible custom modifier registry.
 */

import * as THREE from 'three';
import type { ProceduralRigConfig } from '../../types';
import {
  engineSystems,
  type EngineSystemModule,
  type QualityTier,
  type SystemCapabilityMeta,
} from '../systems/SystemRegistry';

export interface ProceduralModifierContext {
  rig: ProceduralRigConfig;
  object: THREE.Object3D;
  target: THREE.Vector3;
  dt: number;
  timeSec: number;
  groundSampler?: (x: number, z: number) => number;
}

export type ProceduralModifierFn = (ctx: ProceduralModifierContext) => void;

interface SpringState {
  offset: THREE.Vector3;
  velocity: THREE.Vector3;
  lastWorldPos: THREE.Vector3;
  initialized: boolean;
}

interface LookAtState {
  yaw: number;
  pitch: number;
  baseQuat: THREE.Quaternion;
  initialized: boolean;
}

interface RigRuntimeState {
  basePos: THREE.Vector3;
  baseRot: THREE.Euler;
  baseCaptured: boolean;
  spring: SpringState;
  lookAt: LookAtState;
  phase: number;
}

export interface FabrikResult {
  points: THREE.Vector3[];
  iterations: number;
  reached: boolean;
}

export interface TwoBoneIkResult {
  mid: THREE.Vector3;
  end: THREE.Vector3;
  reached: boolean;
}

/**
 * Analytic Two-Bone IK solver with optional pole vector.
 * Pure math — usable from the editor, game loop, and PRISM Script.
 */
export function solveTwoBoneIK(
  root: THREE.Vector3,
  target: THREE.Vector3,
  pole: THREE.Vector3,
  lenA: number,
  lenB: number,
): TwoBoneIkResult {
  const dir = new THREE.Vector3().subVectors(target, root);
  const rawDist = dir.length();
  const minDist = Math.abs(lenA - lenB) + 1e-4;
  const maxDist = Math.max(minDist, lenA + lenB - 1e-4);
  const reached = rawDist <= maxDist && rawDist >= minDist;
  const dist = THREE.MathUtils.clamp(rawDist, minDist, maxDist);

  if (rawDist > 1e-6) dir.multiplyScalar(1 / rawDist);
  else dir.set(0, -1, 0);

  // Law of cosines for angle at root.
  const cosAngle = THREE.MathUtils.clamp(
    (lenA * lenA + dist * dist - lenB * lenB) / (2 * lenA * dist),
    -1,
    1,
  );
  const sinAngle = Math.sqrt(Math.max(0, 1 - cosAngle * cosAngle));

  // Build bend plane orthogonal to dir using pole vector.
  const toPole = new THREE.Vector3().subVectors(pole, root);
  const proj = toPole.clone().addScaledVector(dir, -toPole.dot(dir));
  if (proj.lengthSq() < 1e-6) {
    proj.set(0, 0, 1);
    if (Math.abs(proj.dot(dir)) > 0.9) proj.set(1, 0, 0);
    proj.addScaledVector(dir, -proj.dot(dir));
  }
  proj.normalize();

  const mid = root
    .clone()
    .addScaledVector(dir, cosAngle * lenA)
    .addScaledVector(proj, sinAngle * lenA);
  const end = root.clone().addScaledVector(dir, dist);
  return { mid, end, reached };
}

/**
 * FABRIK (Forward And Backward Reaching Inverse Kinematics) for N-joint chains.
 */
export function solveFABRIK(
  joints: THREE.Vector3[],
  target: THREE.Vector3,
  maxIterations = 10,
  tolerance = 0.005,
): FabrikResult {
  const n = joints.length;
  const pts = joints.map((j) => j.clone());
  if (n < 2) return { points: pts, iterations: 0, reached: false };

  const lengths: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < n - 1; i++) {
    const l = Math.max(1e-4, pts[i].distanceTo(pts[i + 1]));
    lengths.push(l);
    totalLen += l;
  }

  const rootOrigin = pts[0].clone();
  const rootToTarget = rootOrigin.distanceTo(target);
  const tmp = new THREE.Vector3();

  if (rootToTarget >= totalLen) {
    tmp.subVectors(target, rootOrigin).normalize();
    for (let i = 0; i < n - 1; i++) {
      pts[i + 1].copy(pts[i]).addScaledVector(tmp, lengths[i]);
    }
    return { points: pts, iterations: 1, reached: false };
  }

  let iter = 0;
  while (iter < maxIterations) {
    iter++;
    if (pts[n - 1].distanceTo(target) <= tolerance) {
      return { points: pts, iterations: iter, reached: true };
    }
    // Forward pass (end -> root)
    pts[n - 1].copy(target);
    for (let i = n - 2; i >= 0; i--) {
      const r = pts[i].distanceTo(pts[i + 1]) || 1e-6;
      const lam = lengths[i] / r;
      pts[i].lerpVectors(pts[i + 1], pts[i], lam);
    }
    // Backward pass (root -> end)
    pts[0].copy(rootOrigin);
    for (let i = 0; i < n - 1; i++) {
      const r = pts[i + 1].distanceTo(pts[i]) || 1e-6;
      const lam = lengths[i] / r;
      pts[i + 1].lerpVectors(pts[i], pts[i + 1], lam);
    }
  }
  return {
    points: pts,
    iterations: iter,
    reached: pts[n - 1].distanceTo(target) <= tolerance,
  };
}

/**
 * CCD (Cyclic Coordinate Descent) IK solver for N-joint chains with per-step angular cap.
 */
export function solveCCD(
  joints: THREE.Vector3[],
  target: THREE.Vector3,
  maxIterations = 12,
  maxStepRad = Math.PI * 0.45,
  tolerance = 0.008,
): FabrikResult {
  const n = joints.length;
  const pts = joints.map((j) => j.clone());
  if (n < 2) return { points: pts, iterations: 0, reached: false };

  const toEnd = new THREE.Vector3();
  const toTarget = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const rel = new THREE.Vector3();

  let iter = 0;
  while (iter < maxIterations) {
    iter++;
    if (pts[n - 1].distanceTo(target) <= tolerance) {
      return { points: pts, iterations: iter, reached: true };
    }
    for (let i = n - 2; i >= 0; i--) {
      toEnd.subVectors(pts[n - 1], pts[i]);
      toTarget.subVectors(target, pts[i]);
      const le = toEnd.length();
      const lt = toTarget.length();
      if (le < 1e-5 || lt < 1e-5) continue;
      toEnd.divideScalar(le);
      toTarget.divideScalar(lt);
      const dot = THREE.MathUtils.clamp(toEnd.dot(toTarget), -1, 1);
      const angle = Math.min(maxStepRad, Math.acos(dot));
      if (angle < 1e-4) continue;
      axis.crossVectors(toEnd, toTarget);
      if (axis.lengthSq() < 1e-8) continue;
      axis.normalize();
      q.setFromAxisAngle(axis, angle);
      for (let j = i + 1; j < n; j++) {
        rel.subVectors(pts[j], pts[i]).applyQuaternion(q);
        pts[j].copy(pts[i]).add(rel);
      }
    }
  }
  return {
    points: pts,
    iterations: iter,
    reached: pts[n - 1].distanceTo(target) <= tolerance,
  };
}

export class ProceduralAnimationSystem implements EngineSystemModule {
  readonly meta: SystemCapabilityMeta = {
    id: 'proceduralAnim',
    label: 'Animação Procedural',
    category: 'animation',
    version: '1.0.0',
    description: 'Two-Bone IK, FABRIK, CCD, Look-At, Spring/Jiggle, Gait procedural e Foot Planting.',
    extensible: true,
  };

  enabled = true;
  private rigs: ProceduralRigConfig[] = [];
  private states = new Map<string, RigRuntimeState>();
  private customModifiers = new Map<string, ProceduralModifierFn>();
  private qualityTier: Exclude<QualityTier, 'auto'> = 'pc-balanced';
  private maxIkIterations = 10;
  private elapsedSec = 0;
  private lastUpdatedCount = 0;
  private groundSampler: ((x: number, z: number) => number) | undefined;

  // Scratch vectors to avoid GC churn per frame
  private _worldPos = new THREE.Vector3();
  private _targetPos = new THREE.Vector3();
  private _dir = new THREE.Vector3();
  private _delta = new THREE.Vector3();
  private _acc = new THREE.Vector3();
  private _pole = new THREE.Vector3();
  private _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private _quat = new THREE.Quaternion();
  private _quatB = new THREE.Quaternion();

  constructor() {
    engineSystems.register(this);
  }

  registerModifier(name: string, fn: ProceduralModifierFn): () => void {
    this.customModifiers.set(name, fn);
    return () => this.customModifiers.delete(name);
  }

  setGroundSampler(fn: ((x: number, z: number) => number) | undefined): void {
    this.groundSampler = fn;
  }

  setRigs(rigs: ProceduralRigConfig[]): void {
    this.rigs = rigs;
    const valid = new Set(rigs.map((r) => r.id));
    for (const id of this.states.keys()) {
      if (!valid.has(id)) this.states.delete(id);
    }
  }

  getRigs(): ProceduralRigConfig[] {
    return this.rigs;
  }

  applyQualityTier(tier: Exclude<QualityTier, 'auto'>): void {
    this.qualityTier = tier;
    this.maxIkIterations =
      tier === 'android-low' ? 4 : tier === 'android-mid' ? 7 : tier === 'pc-balanced' ? 10 : 16;
  }

  private ensureState(rigId: string, obj: THREE.Object3D): RigRuntimeState {
    let st = this.states.get(rigId);
    if (!st) {
      st = {
        basePos: obj.position.clone(),
        baseRot: obj.rotation.clone(),
        baseCaptured: true,
        spring: {
          offset: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          lastWorldPos: new THREE.Vector3(),
          initialized: false,
        },
        lookAt: {
          yaw: 0,
          pitch: 0,
          baseQuat: obj.quaternion.clone(),
          initialized: true,
        },
        phase: 0,
      };
      this.states.set(rigId, st);
    }
    return st;
  }

  update(
    dt: number,
    resolveObject: (id: string) => THREE.Object3D | null | undefined,
    fallbackTarget?: THREE.Vector3,
  ): void {
    if (!this.enabled || this.rigs.length === 0) {
      this.lastUpdatedCount = 0;
      return;
    }
    const clampedDt = Math.min(0.05, Math.max(0.001, dt));
    this.elapsedSec += clampedDt;
    let updated = 0;

    for (let i = 0; i < this.rigs.length; i++) {
      const rig = this.rigs[i];
      if (!rig.enabled) continue;
      const obj = resolveObject(rig.objectId);
      if (!obj) continue;

      const weight = THREE.MathUtils.clamp(rig.weight, 0, 1);
      if (weight <= 0.001) continue;

      const st = this.ensureState(rig.id, obj);
      obj.getWorldPosition(this._worldPos);

      const targetObj = rig.targetObjectId ? resolveObject(rig.targetObjectId) : null;
      if (targetObj) {
        targetObj.getWorldPosition(this._targetPos);
      } else if (fallbackTarget && rig.mode === 'lookAt' && !rig.targetObjectId) {
        this._targetPos.copy(fallbackTarget);
      } else {
        this._targetPos.set(rig.targetPos[0], rig.targetPos[1], rig.targetPos[2]);
      }

      const custom = this.customModifiers.get(rig.mode);
      if (custom) {
        custom({
          rig,
          object: obj,
          target: this._targetPos,
          dt: clampedDt,
          timeSec: this.elapsedSec,
          groundSampler: this.groundSampler,
        });
        updated++;
        continue;
      }

      switch (rig.mode) {
        case 'lookAt':
          this.applyLookAt(rig, obj, st, clampedDt, weight);
          break;
        case 'spring':
          this.applySpring(rig, obj, st, clampedDt, weight);
          break;
        case 'gait':
          this.applyGait(rig, obj, st, clampedDt, weight);
          break;
        case 'ik-two-bone':
          this.applyTwoBoneChain(rig, obj, weight);
          break;
        case 'fabrik':
          this.applyFabrikChain(rig, obj, weight);
          break;
        case 'footPlant':
          this.applyFootPlant(rig, obj, st, clampedDt, weight);
          break;
      }
      updated++;
    }

    this.lastUpdatedCount = updated;
  }

  private applyLookAt(
    rig: ProceduralRigConfig,
    obj: THREE.Object3D,
    st: RigRuntimeState,
    dt: number,
    weight: number,
  ): void {
    this._dir.subVectors(this._targetPos, this._worldPos);
    if (this._dir.lengthSq() < 1e-5) return;
    this._dir.normalize();

    const maxRad = THREE.MathUtils.degToRad(Math.max(5, Math.min(180, rig.maxAngleDeg)));
    const targetYaw = THREE.MathUtils.clamp(Math.atan2(this._dir.x, this._dir.z), -maxRad, maxRad);
    const horiz = Math.sqrt(this._dir.x * this._dir.x + this._dir.z * this._dir.z);
    const targetPitch = THREE.MathUtils.clamp(-Math.atan2(this._dir.y, Math.max(1e-4, horiz)), -maxRad * 0.65, maxRad * 0.65);

    const smooth = 1 - Math.exp(-Math.max(0.5, rig.stiffness * 0.12) * dt);
    st.lookAt.yaw = THREE.MathUtils.lerp(st.lookAt.yaw, targetYaw, smooth);
    st.lookAt.pitch = THREE.MathUtils.lerp(st.lookAt.pitch, targetPitch, smooth);

    this._euler.set(st.lookAt.pitch, st.lookAt.yaw, 0, 'YXZ');
    this._quat.setFromEuler(this._euler);
    obj.quaternion.slerp(this._quat, weight);
  }

  private applySpring(
    rig: ProceduralRigConfig,
    obj: THREE.Object3D,
    st: RigRuntimeState,
    dt: number,
    weight: number,
  ): void {
    const sp = st.spring;
    if (!sp.initialized) {
      sp.lastWorldPos.copy(this._worldPos);
      sp.initialized = true;
    }

    const stiffness = Math.max(2, rig.stiffness);
    const damping = Math.max(0.2, rig.damping);
    const freq = Math.max(0.1, rig.frequency);
    const amp = rig.amplitude;

    // External excitation from world movement + subtle harmonic breathing
    this._delta.subVectors(this._worldPos, sp.lastWorldPos);
    sp.lastWorldPos.copy(this._worldPos);

    const exciteX = Math.sin(this.elapsedSec * freq * Math.PI * 2) * amp * 0.4;
    const exciteZ = Math.cos(this.elapsedSec * freq * Math.PI * 1.6) * amp * 0.25;

    this._acc.set(
      -stiffness * (sp.offset.x - exciteX) - damping * sp.velocity.x - this._delta.x * 12,
      -stiffness * sp.offset.y - damping * sp.velocity.y - this._delta.y * 12,
      -stiffness * (sp.offset.z - exciteZ) - damping * sp.velocity.z - this._delta.z * 12,
    );
    sp.velocity.addScaledVector(this._acc, dt);
    sp.offset.addScaledVector(sp.velocity, dt);

    const maxTilt = THREE.MathUtils.degToRad(Math.max(2, rig.maxAngleDeg));
    const rx = THREE.MathUtils.clamp(sp.offset.z, -maxTilt, maxTilt) * weight;
    const rz = THREE.MathUtils.clamp(-sp.offset.x, -maxTilt, maxTilt) * weight;

    this._euler.set(st.baseRot.x + rx, st.baseRot.y, st.baseRot.z + rz);
    this._quat.setFromEuler(this._euler);
    obj.quaternion.slerp(this._quat, weight);
  }

  private applyGait(
    rig: ProceduralRigConfig,
    obj: THREE.Object3D,
    st: RigRuntimeState,
    dt: number,
    weight: number,
  ): void {
    const freq = Math.max(0.2, rig.frequency);
    st.phase += dt * freq * Math.PI * 2;
    const bob = Math.abs(Math.sin(st.phase)) * rig.amplitude * weight;
    const sway = Math.sin(st.phase * 0.5) * rig.amplitude * 0.45 * weight;
    const pitch = Math.sin(st.phase * 2) * THREE.MathUtils.degToRad(Math.min(25, rig.maxAngleDeg)) * 0.25 * weight;
    const roll = Math.sin(st.phase) * THREE.MathUtils.degToRad(Math.min(25, rig.maxAngleDeg)) * 0.3 * weight;

    obj.position.y = st.basePos.y + bob;
    obj.position.x = st.basePos.x + sway;
    obj.rotation.set(st.baseRot.x + pitch, st.baseRot.y, st.baseRot.z + roll);
  }

  private applyTwoBoneChain(
    rig: ProceduralRigConfig,
    obj: THREE.Object3D,
    weight: number,
  ): void {
    const c1 = obj.children[0];
    const c2 = c1?.children[0];
    if (!c1 || !c2) {
      // Fallback: orient single object toward target
      this._dir.subVectors(this._targetPos, this._worldPos);
      if (this._dir.lengthSq() > 1e-5) {
        this._quat.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          this._dir.normalize(),
        );
        obj.quaternion.slerp(this._quat, weight);
      }
      return;
    }

    const lenA = Math.max(0.05, c1.position.length());
    const lenB = Math.max(0.05, c2.position.length());
    this._pole.copy(this._worldPos).add(new THREE.Vector3(0, 0.5, 1.0));
    const solved = solveTwoBoneIK(this._worldPos, this._targetPos, this._pole, lenA, lenB);

    this._dir.subVectors(solved.mid, this._worldPos).normalize();
    this._quat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this._dir);
    obj.quaternion.slerp(this._quat, weight);

    this._dir.subVectors(solved.end, solved.mid).normalize();
    this._quatB.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this._dir);
    c1.quaternion.slerp(this._quatB, weight);
  }

  private applyFabrikChain(
    rig: ProceduralRigConfig,
    obj: THREE.Object3D,
    weight: number,
  ): void {
    const chain: THREE.Object3D[] = [obj];
    let cur = obj;
    while (cur.children.length > 0 && chain.length < 8) {
      cur = cur.children[0];
      chain.push(cur);
    }
    if (chain.length < 2) return;

    const pts = chain.map((node) => node.getWorldPosition(new THREE.Vector3()));
    const result = solveFABRIK(pts, this._targetPos, this.maxIkIterations, 0.01);

    for (let i = 0; i < chain.length - 1; i++) {
      this._dir.subVectors(result.points[i + 1], result.points[i]);
      if (this._dir.lengthSq() < 1e-6) continue;
      this._dir.normalize();
      this._quat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this._dir);
      chain[i].quaternion.slerp(this._quat, weight);
    }
  }

  private applyFootPlant(
    rig: ProceduralRigConfig,
    obj: THREE.Object3D,
    st: RigRuntimeState,
    dt: number,
    weight: number,
  ): void {
    const sampleY = this.groundSampler
      ? this.groundSampler(this._worldPos.x, this._worldPos.z)
      : 0;
    const targetY = sampleY + rig.amplitude;
    const smooth = 1 - Math.exp(-Math.max(2, rig.stiffness * 0.4) * dt);
    obj.position.y = THREE.MathUtils.lerp(obj.position.y, targetY, smooth * weight);

    // Align slightly to ground normal
    if (this.groundSampler) {
      const eps = 0.25;
      const hx = this.groundSampler(this._worldPos.x + eps, this._worldPos.z) - sampleY;
      const hz = this.groundSampler(this._worldPos.x, this._worldPos.z + eps) - sampleY;
      const maxTilt = THREE.MathUtils.degToRad(Math.min(35, rig.maxAngleDeg));
      const tiltX = THREE.MathUtils.clamp(Math.atan2(hz, eps), -maxTilt, maxTilt);
      const tiltZ = THREE.MathUtils.clamp(-Math.atan2(hx, eps), -maxTilt, maxTilt);
      obj.rotation.x = THREE.MathUtils.lerp(obj.rotation.x, st.baseRot.x + tiltX, smooth * weight);
      obj.rotation.z = THREE.MathUtils.lerp(obj.rotation.z, st.baseRot.z + tiltZ, smooth * weight);
    }
  }

  /** Direct solver helpers exposed for PRISM Script & tooling. */
  solveTwoBone(
    root: [number, number, number],
    target: [number, number, number],
    pole: [number, number, number],
    lenA: number,
    lenB: number,
  ): { mid: [number, number, number]; end: [number, number, number]; reached: boolean } {
    const res = solveTwoBoneIK(
      new THREE.Vector3(...root),
      new THREE.Vector3(...target),
      new THREE.Vector3(...pole),
      lenA,
      lenB,
    );
    return {
      mid: [res.mid.x, res.mid.y, res.mid.z],
      end: [res.end.x, res.end.y, res.end.z],
      reached: res.reached,
    };
  }

  solveFabrik(
    points: Array<[number, number, number]>,
    target: [number, number, number],
    iterations?: number,
  ): { points: Array<[number, number, number]>; reached: boolean } {
    const res = solveFABRIK(
      points.map((p) => new THREE.Vector3(...p)),
      new THREE.Vector3(...target),
      iterations ?? this.maxIkIterations,
    );
    return {
      points: res.points.map((p) => [p.x, p.y, p.z]),
      reached: res.reached,
    };
  }

  solveCcd(
    points: Array<[number, number, number]>,
    target: [number, number, number],
    iterations?: number,
  ): { points: Array<[number, number, number]>; reached: boolean } {
    const res = solveCCD(
      points.map((p) => new THREE.Vector3(...p)),
      new THREE.Vector3(...target),
      iterations ?? this.maxIkIterations,
    );
    return {
      points: res.points.map((p) => [p.x, p.y, p.z]),
      reached: res.reached,
    };
  }

  reset(): void {
    this.states.clear();
    this.elapsedSec = 0;
    this.lastUpdatedCount = 0;
  }

  getMetrics(): Record<string, number | string | boolean> {
    return {
      tier: this.qualityTier,
      rigs: this.rigs.length,
      active: this.lastUpdatedCount,
      maxIkIter: this.maxIkIterations,
      customModifiers: this.customModifiers.size,
    };
  }
}

export const proceduralAnimationSystem = new ProceduralAnimationSystem();
