import * as THREE from 'three';
import type {
  ActionData,
  AnimatorCondition,
  AnimatorControllerData,
  AnimatorLayerData,
  AnimatorStateData,
  ArmatureData,
  BlendTreeData,
  ID,
  Project,
  Vec3,
} from '../../types';
import { ensureHumanoidAvatar, resolveAvatarMaskBoneIds } from '../rig/humanoidAvatar';
import { sampleActionPoseForArmature, type EvaluatedBonePose } from './retargeting';

interface ActiveTransitionRuntime {
  fromStateId: ID;
  toStateId: ID;
  elapsedSec: number;
  durationSec: number;
  fromSnapshot: EvaluatedBonePose;
}

interface LayerRuntimeState {
  currentStateId: ID | null;
  stateTimeSec: number;
  normalizedTime: number;
  transition: ActiveTransitionRuntime | null;
}

export interface RootMotionDelta {
  dx: number;
  dy: number;
  dz: number;
  dyaw: number;
}

export interface AnimatorEvaluationOutput {
  rotations: Map<ID, Vec3>;
  positions: Map<ID, Vec3>;
  scales: Map<ID, Vec3>;
  rootMotion: RootMotionDelta;
  activeStateNames: Record<string, string>;
}

interface ArmatureAnimatorInstance {
  params: Map<string, number | boolean>;
  triggers: Set<string>;
  layers: Map<ID, LayerRuntimeState>;
  prevRootPos: Vec3 | null;
  prevRootYaw: number | null;
  lastRootStateKey: string;
}

// Pre-allocated scratch helpers for slerp/lerp composition
const _eA = new THREE.Euler(0, 0, 0, 'XYZ');
const _eB = new THREE.Euler(0, 0, 0, 'XYZ');
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qIdent = new THREE.Quaternion();
const _qOut = new THREE.Quaternion();

function cloneEvaluatedPose(pose: EvaluatedBonePose): EvaluatedBonePose {
  const rotations = new Map<ID, Vec3>();
  const positions = new Map<ID, Vec3>();
  const scales = new Map<ID, Vec3>();
  for (const [k, v] of pose.rotations) rotations.set(k, [v[0], v[1], v[2]]);
  for (const [k, v] of pose.positions) positions.set(k, [v[0], v[1], v[2]]);
  for (const [k, v] of pose.scales) scales.set(k, [v[0], v[1], v[2]]);
  return { rotations, positions, scales };
}

function blendPoses(
  poseA: EvaluatedBonePose,
  poseB: EvaluatedBonePose,
  alpha: number,
  allowedBoneIds: Set<ID> | null = null,
): EvaluatedBonePose {
  const t = Math.max(0, Math.min(1, alpha));
  if (t <= 1e-4) return poseA;
  const rotations = new Map<ID, Vec3>(poseA.rotations);
  const positions = new Map<ID, Vec3>(poseA.positions);
  const scales = new Map<ID, Vec3>(poseA.scales);

  const rotKeys = new Set<ID>([...poseA.rotations.keys(), ...poseB.rotations.keys()]);
  for (const id of rotKeys) {
    if (allowedBoneIds && !allowedBoneIds.has(id)) continue;
    const a = poseA.rotations.get(id) ?? [0, 0, 0];
    const b = poseB.rotations.get(id) ?? [0, 0, 0];
    _eA.set(a[0], a[1], a[2], 'XYZ');
    _eB.set(b[0], b[1], b[2], 'XYZ');
    _qA.setFromEuler(_eA);
    _qB.setFromEuler(_eB);
    _qOut.copy(_qA).slerp(_qB, t);
    _eA.setFromQuaternion(_qOut, 'XYZ');
    rotations.set(id, [_eA.x, _eA.y, _eA.z]);
  }

  const posKeys = new Set<ID>([...poseA.positions.keys(), ...poseB.positions.keys()]);
  for (const id of posKeys) {
    if (allowedBoneIds && !allowedBoneIds.has(id)) continue;
    const a = poseA.positions.get(id) ?? [0, 0, 0];
    const b = poseB.positions.get(id) ?? [0, 0, 0];
    positions.set(id, [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ]);
  }

  const scaleKeys = new Set<ID>([...poseA.scales.keys(), ...poseB.scales.keys()]);
  for (const id of scaleKeys) {
    if (allowedBoneIds && !allowedBoneIds.has(id)) continue;
    const a = poseA.scales.get(id) ?? [1, 1, 1];
    const b = poseB.scales.get(id) ?? [1, 1, 1];
    scales.set(id, [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ]);
  }

  return { rotations, positions, scales };
}

function applyAdditivePose(
  basePose: EvaluatedBonePose,
  additivePose: EvaluatedBonePose,
  weight: number,
  allowedBoneIds: Set<ID> | null = null,
): EvaluatedBonePose {
  const w = Math.max(0, Math.min(1, weight));
  if (w <= 1e-4) return basePose;
  const rotations = new Map<ID, Vec3>(basePose.rotations);
  const positions = new Map<ID, Vec3>(basePose.positions);
  const scales = new Map<ID, Vec3>(basePose.scales);

  for (const [id, addRot] of additivePose.rotations) {
    if (allowedBoneIds && !allowedBoneIds.has(id)) continue;
    const baseRot = basePose.rotations.get(id) ?? [0, 0, 0];
    _eA.set(baseRot[0], baseRot[1], baseRot[2], 'XYZ');
    _eB.set(addRot[0], addRot[1], addRot[2], 'XYZ');
    _qA.setFromEuler(_eA);
    _qB.setFromEuler(_eB);
    _qOut.copy(_qIdent).slerp(_qB, w);
    _qA.multiply(_qOut).normalize();
    _eA.setFromQuaternion(_qA, 'XYZ');
    rotations.set(id, [_eA.x, _eA.y, _eA.z]);
  }

  for (const [id, addPos] of additivePose.positions) {
    if (allowedBoneIds && !allowedBoneIds.has(id)) continue;
    const basePos = basePose.positions.get(id) ?? [0, 0, 0];
    positions.set(id, [
      basePos[0] + addPos[0] * w,
      basePos[1] + addPos[1] * w,
      basePos[2] + addPos[2] * w,
    ]);
  }

  return { rotations, positions, scales };
}

function blendMultiPoses(
  items: Array<{ pose: EvaluatedBonePose; weight: number }>,
): EvaluatedBonePose {
  if (!items.length) return { rotations: new Map(), positions: new Map(), scales: new Map() };
  let totalW = 0;
  for (const it of items) totalW += Math.max(0, it.weight);
  if (totalW <= 1e-5) return items[0].pose;

  let acc = items[0].pose;
  let accumW = Math.max(0, items[0].weight) / totalW;
  for (let i = 1; i < items.length; i++) {
    const wi = Math.max(0, items[i].weight) / totalW;
    if (wi <= 1e-4) continue;
    const alpha = wi / Math.max(1e-5, accumW + wi);
    acc = blendPoses(acc, items[i].pose, alpha);
    accumW += wi;
  }
  return acc;
}

export class AnimatorRuntimeSystem {
  private instances = new Map<ID, ArmatureAnimatorInstance>();

  resetAll() {
    this.instances.clear();
  }

  resetArmature(armatureId: ID) {
    this.instances.delete(armatureId);
  }

  private ensureInstance(armatureId: ID, ctrl: AnimatorControllerData): ArmatureAnimatorInstance {
    let inst = this.instances.get(armatureId);
    if (!inst) {
      inst = {
        params: new Map(),
        triggers: new Set(),
        layers: new Map(),
        prevRootPos: null,
        prevRootYaw: null,
        lastRootStateKey: '',
      };
      for (const p of ctrl.parameters) {
        inst.params.set(p.name, p.defaultValue);
      }
      this.instances.set(armatureId, inst);
    } else {
      // Ensure newly added parameters in editor are present
      for (const p of ctrl.parameters) {
        if (!inst.params.has(p.name)) inst.params.set(p.name, p.defaultValue);
      }
    }
    return inst;
  }

  setParam(armatureId: ID, ctrl: AnimatorControllerData, name: string, value: number | boolean) {
    const inst = this.ensureInstance(armatureId, ctrl);
    const paramDef = ctrl.parameters.find((p) => p.name === name);
    if (paramDef?.type === 'int') inst.params.set(name, Math.round(Number(value) || 0));
    else if (paramDef?.type === 'bool') inst.params.set(name, Boolean(value));
    else if (paramDef?.type === 'trigger') {
      if (value) inst.triggers.add(name);
      else inst.triggers.delete(name);
      inst.params.set(name, Boolean(value));
    } else {
      inst.params.set(name, Number(value) || 0);
    }
  }

  setTrigger(armatureId: ID, ctrl: AnimatorControllerData, name: string) {
    const inst = this.ensureInstance(armatureId, ctrl);
    inst.triggers.add(name);
    inst.params.set(name, true);
  }

  resetTrigger(armatureId: ID, ctrl: AnimatorControllerData, name: string) {
    const inst = this.ensureInstance(armatureId, ctrl);
    inst.triggers.delete(name);
    inst.params.set(name, false);
  }

  getParam(armatureId: ID, ctrl: AnimatorControllerData, name: string): number | boolean {
    const inst = this.ensureInstance(armatureId, ctrl);
    return inst.params.get(name) ?? 0;
  }

  getActiveStateName(armatureId: ID, layerIndex = 0): string {
    const inst = this.instances.get(armatureId);
    if (!inst) return '';
    const entries = [...inst.layers.values()];
    return entries[layerIndex]?.currentStateId ?? '';
  }

  private checkCondition(inst: ArmatureAnimatorInstance, cond: AnimatorCondition): boolean {
    if (cond.op === 'triggered') {
      return inst.triggers.has(cond.param);
    }
    const cur = inst.params.get(cond.param);
    if (typeof cond.value === 'boolean' || typeof cur === 'boolean') {
      const bCur = Boolean(cur);
      const bVal = Boolean(cond.value);
      return cond.op === '!=' ? bCur !== bVal : bCur === bVal;
    }
    const nCur = Number(cur ?? 0);
    const nVal = Number(cond.value ?? 0);
    switch (cond.op) {
      case '>': return nCur > nVal;
      case '<': return nCur < nVal;
      case '>=': return nCur >= nVal;
      case '<=': return nCur <= nVal;
      case '==': return Math.abs(nCur - nVal) < 1e-4;
      case '!=': return Math.abs(nCur - nVal) >= 1e-4;
      default: return false;
    }
  }

  private resolveAction(project: Project, actionId: ID | null): ActionData | null {
    if (!actionId) return null;
    return project.actions.find((a) => a.id === actionId || a.name === actionId) ?? null;
  }

  private computeBlendTreeWeights(
    tree: BlendTreeData,
    paramX: number,
    paramY: number,
  ): number[] {
    const motions = tree.motions;
    if (!motions.length) return [];
    if (motions.length === 1) return [1];

    if (tree.blendType === '1d') {
      const indexed = motions.map((m, i) => ({ i, t: m.threshold })).sort((a, b) => a.t - b.t);
      const weights = new Array<number>(motions.length).fill(0);
      if (paramX <= indexed[0].t) {
        weights[indexed[0].i] = 1;
        return weights;
      }
      const last = indexed[indexed.length - 1];
      if (paramX >= last.t) {
        weights[last.i] = 1;
        return weights;
      }
      for (let k = 0; k < indexed.length - 1; k++) {
        const a = indexed[k];
        const b = indexed[k + 1];
        if (paramX >= a.t && paramX <= b.t) {
          const span = Math.max(1e-5, b.t - a.t);
          const alpha = (paramX - a.t) / span;
          weights[a.i] = 1 - alpha;
          weights[b.i] = alpha;
          return weights;
        }
      }
      weights[indexed[0].i] = 1;
      return weights;
    }

    // 2D Inverse-Distance-Squared (Polar / Cartesian) Blend Tree
    const weights = new Array<number>(motions.length).fill(0);
    let exactIdx = -1;
    let total = 0;
    for (let i = 0; i < motions.length; i++) {
      const px = motions[i].position?.[0] ?? 0;
      const py = motions[i].position?.[1] ?? 0;
      const d2 = (paramX - px) * (paramX - px) + (paramY - py) * (paramY - py);
      if (d2 < 1e-6) {
        exactIdx = i;
        break;
      }
      const w = 1 / (d2 + 0.002);
      weights[i] = w;
      total += w;
    }
    if (exactIdx >= 0) {
      weights.fill(0);
      weights[exactIdx] = 1;
      return weights;
    }
    if (total > 1e-6) {
      for (let i = 0; i < weights.length; i++) weights[i] /= total;
    } else {
      weights[0] = 1;
    }
    return weights;
  }

  private evaluateStateMotion(
    project: Project,
    armatureObjId: ID,
    armature: ArmatureData,
    ctrl: AnimatorControllerData,
    inst: ArmatureAnimatorInstance,
    state: AnimatorStateData,
    stateTimeSec: number,
  ): { pose: EvaluatedBonePose; durationSec: number } {
    const fps = Math.max(1, project.render.fps || 30);

    const sampleClipNormalized = (
      actionId: ID | null,
      sourceArmId: ID | null | undefined,
      normPhase: number,
      loop: boolean,
      mirror: boolean,
    ): { pose: EvaluatedBonePose; durationSec: number } => {
      const act = this.resolveAction(project, actionId);
      if (!act) {
        return { pose: { rotations: new Map(), positions: new Map(), scales: new Map() }, durationSec: 1 };
      }
      const fStart = act.frameStart ?? 0;
      const fEnd = Math.max(fStart + 1, act.frameEnd ?? 60);
      const spanFrames = Math.max(1, fEnd - fStart);
      const durSec = spanFrames / fps;
      const phase = loop ? ((normPhase % 1) + 1) % 1 : Math.min(1, Math.max(0, normPhase));
      const frame = fStart + phase * spanFrames;
      const srcObj = sourceArmId ? project.objects.find((o) => o.id === sourceArmId) : null;
      const pose = sampleActionPoseForArmature(
        act,
        frame,
        armatureObjId,
        armature,
        sourceArmId,
        srcObj?.armature ?? null,
        mirror,
      );
      return { pose, durationSec: durSec };
    };

    if (state.motionType === 'blend_tree' && state.blendTreeId) {
      const tree = ctrl.blendTrees.find((bt) => bt.id === state.blendTreeId);
      if (tree && tree.motions.length) {
        const px = Number(inst.params.get(tree.paramX) ?? 0);
        const py = tree.paramY ? Number(inst.params.get(tree.paramY) ?? 0) : 0;
        const weights = this.computeBlendTreeWeights(tree, px, py);

        // Compute weighted average duration so gait cycles stay phase-locked
        let weightedDur = 0;
        let weightSum = 0;
        const childActs = tree.motions.map((m) => this.resolveAction(project, m.actionId));
        for (let i = 0; i < tree.motions.length; i++) {
          const w = weights[i] ?? 0;
          if (w <= 1e-4) continue;
          const act = childActs[i];
          const dur = act
            ? Math.max(1, (act.frameEnd ?? 60) - (act.frameStart ?? 0)) / (fps * Math.max(0.05, tree.motions[i].speed || 1))
            : 1;
          weightedDur += dur * w;
          weightSum += w;
        }
        const cycleDur = Math.max(0.05, weightSum > 1e-4 ? weightedDur / weightSum : 1);
        const normPhase = (stateTimeSec * Math.max(0.05, state.speed || 1)) / cycleDur;

        const weightedPoses: Array<{ pose: EvaluatedBonePose; weight: number }> = [];
        for (let i = 0; i < tree.motions.length; i++) {
          const w = weights[i] ?? 0;
          if (w <= 1e-3) continue;
          const m = tree.motions[i];
          const sampled = sampleClipNormalized(m.actionId, m.sourceArmatureId, normPhase, state.loop, state.mirror);
          weightedPoses.push({ pose: sampled.pose, weight: w });
        }
        return {
          pose: blendMultiPoses(weightedPoses),
          durationSec: cycleDur,
        };
      }
    }

    // Single clip state
    const act = this.resolveAction(project, state.actionId);
    const fStart = act?.frameStart ?? 0;
    const fEnd = Math.max(fStart + 1, act?.frameEnd ?? 60);
    const durSec = Math.max(0.05, (fEnd - fStart) / (fps * Math.max(0.05, state.speed || 1)));
    const normPhase = (stateTimeSec * Math.max(0.05, state.speed || 1)) / ((fEnd - fStart) / fps);
    const sampled = sampleClipNormalized(state.actionId, state.sourceArmatureId, normPhase, state.loop, state.mirror);
    return { pose: sampled.pose, durationSec: durSec };
  }

  stepArmature(
    project: Project,
    armatureObjId: ID,
    armature: ArmatureData,
    dt: number,
  ): AnimatorEvaluationOutput | null {
    const ctrl = armature.animator;
    if (!ctrl?.enabled || !ctrl.layers.length) return null;

    const inst = this.ensureInstance(armatureObjId, ctrl);
    const consumedTriggers = new Set<string>();

    let compositePose: EvaluatedBonePose = {
      rotations: new Map(),
      positions: new Map(),
      scales: new Map(),
    };
    const activeStateNames: Record<string, string> = {};

    for (let li = 0; li < ctrl.layers.length; li++) {
      const layer: AnimatorLayerData = ctrl.layers[li];
      if (!layer.states.length || layer.weight <= 1e-4) continue;

      let lState = inst.layers.get(layer.id);
      const defaultState = layer.states.find((s) => s.isDefault) ?? layer.states[0];
      if (!lState) {
        lState = {
          currentStateId: defaultState.id,
          stateTimeSec: 0,
          normalizedTime: 0,
          transition: null,
        };
        inst.layers.set(layer.id, lState);
      }

      const curState = layer.states.find((s) => s.id === lState!.currentStateId) ?? defaultState;
      lState.currentStateId = curState.id;

      // Advance state clock
      lState.stateTimeSec += Math.max(0, dt);

      // Evaluate current state pose & duration
      const curEval = this.evaluateStateMotion(project, armatureObjId, armature, ctrl, inst, curState, lState.stateTimeSec);
      lState.normalizedTime = curEval.durationSec > 1e-4 ? lState.stateTimeSec / curEval.durationSec : 0;

      // Check active transition crossfade completion
      let layerPose = curEval.pose;
      if (lState.transition) {
        lState.transition.elapsedSec += Math.max(0, dt);
        const alpha = lState.transition.durationSec > 1e-4
          ? Math.min(1, lState.transition.elapsedSec / lState.transition.durationSec)
          : 1;
        layerPose = blendPoses(lState.transition.fromSnapshot, curEval.pose, alpha);
        if (alpha >= 1) lState.transition = null;
      }

      // Check outgoing transitions if not currently mid-transition (allow interrupting on trigger)
      const candidates = layer.transitions.filter(
        (tr) => tr.fromStateId === curState.id || (tr.fromStateId === '*' && tr.toStateId !== curState.id),
      );
      for (const tr of candidates) {
        if (tr.hasExitTime && lState.normalizedTime < tr.exitTime) continue;
        if (tr.conditions.length === 0 && !tr.hasExitTime) continue;
        const ok = tr.conditions.every((c) => this.checkCondition(inst, c));
        if (!ok) continue;

        const nextState = layer.states.find((s) => s.id === tr.toStateId);
        if (!nextState) continue;

        for (const c of tr.conditions) {
          if (c.op === 'triggered') consumedTriggers.add(c.param);
        }

        const fromSnapshot = cloneEvaluatedPose(layerPose);
        lState.currentStateId = nextState.id;
        lState.stateTimeSec = 0;
        lState.normalizedTime = 0;
        lState.transition = {
          fromStateId: curState.id,
          toStateId: nextState.id,
          elapsedSec: 0,
          durationSec: Math.max(0, tr.durationSec),
          fromSnapshot,
        };
        const nextEval = this.evaluateStateMotion(project, armatureObjId, armature, ctrl, inst, nextState, 0);
        layerPose = tr.durationSec > 1e-4
          ? blendPoses(fromSnapshot, nextEval.pose, 0)
          : nextEval.pose;
        break;
      }

      const activeNow = layer.states.find((s) => s.id === lState!.currentStateId) ?? curState;
      activeStateNames[layer.name] = activeNow.name;

      const maskIds = resolveAvatarMaskBoneIds(armature, layer.mask, layer.customBoneIds);
      if (li === 0 && layer.mask === 'full_body' && layer.blendingMode === 'override' && layer.weight >= 0.999) {
        compositePose = layerPose;
      } else if (layer.blendingMode === 'additive') {
        compositePose = applyAdditivePose(compositePose, layerPose, layer.weight, maskIds);
      } else {
        compositePose = blendPoses(compositePose, layerPose, layer.weight, maskIds);
      }
    }

    for (const trig of consumedTriggers) {
      inst.triggers.delete(trig);
      inst.params.set(trig, false);
    }

    // Root Motion Delta extraction & Pose Baking
    const rootMotion: RootMotionDelta = { dx: 0, dy: 0, dz: 0, dyaw: 0 };
    const rm = armature.rigging?.rootMotion;
    if (rm?.enabled) {
      const avatar = ensureHumanoidAvatar(armature);
      const rootBoneId =
        rm.rootBoneSlot === 'hips'
          ? (avatar.boneMap.hips ?? armature.bones[0]?.id)
          : armature.bones.find((b) => !b.parentId)?.id ?? armature.bones[0]?.id;

      if (rootBoneId) {
        const curPos = compositePose.positions.get(rootBoneId) ?? [0, 0, 0];
        const curRot = compositePose.rotations.get(rootBoneId) ?? [0, 0, 0];
        const stateKey = Object.values(activeStateNames).join('|');
        const curYaw = curRot[1];

        if (inst.prevRootPos && inst.lastRootStateKey === stateKey) {
          const rawDx = curPos[0] - inst.prevRootPos[0];
          const rawDy = curPos[1] - inst.prevRootPos[1];
          const rawDz = curPos[2] - inst.prevRootPos[2];
          let rawDyaw = curYaw - (inst.prevRootYaw ?? curYaw);
          while (rawDyaw > Math.PI) rawDyaw -= Math.PI * 2;
          while (rawDyaw < -Math.PI) rawDyaw += Math.PI * 2;

          // Ignore wrap-around teleport jumps at clip loop boundary
          const distJump = Math.hypot(rawDx, rawDy, rawDz);
          if (distJump < 0.75) {
            if (rm.applyPositionXZ) {
              rootMotion.dx = rawDx;
              rootMotion.dz = rawDz;
            }
            if (rm.applyPositionY) {
              rootMotion.dy = rawDy;
            }
            if (rm.applyRotationY && Math.abs(rawDyaw) < 0.7) {
              rootMotion.dyaw = rawDyaw;
            }
          }
        }

        inst.prevRootPos = [curPos[0], curPos[1], curPos[2]];
        inst.prevRootYaw = curYaw;
        inst.lastRootStateKey = stateKey;

        // Bake root delta out of bone pose so mesh stays centered on its character collider
        if (rm.bakeIntoPose) {
          const nextPos: Vec3 = [
            rm.applyPositionXZ ? 0 : curPos[0],
            rm.applyPositionY ? 0 : curPos[1],
            rm.applyPositionXZ ? 0 : curPos[2],
          ];
          compositePose.positions.set(rootBoneId, nextPos);
          if (rm.applyRotationY) {
            compositePose.rotations.set(rootBoneId, [curRot[0], 0, curRot[2]]);
          }
        }
      }
    }

    return {
      rotations: compositePose.rotations,
      positions: compositePose.positions,
      scales: compositePose.scales,
      rootMotion,
      activeStateNames,
    };
  }
}
