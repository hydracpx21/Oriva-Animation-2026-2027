import * as THREE from 'three';
import type {
  AimConstraintData,
  AnimationRiggingData,
  ArmatureData,
  HumanoidBoneSlot,
  ID,
  TwoBoneIKConstraintData,
  Vec3,
} from '../../types';
import type { ArmatureRuntime, BoneRT } from '../render/armatureRuntime';
import { ensureHumanoidAvatar } from '../rig/humanoidAvatar';

export interface RigSurfaceSampler {
  sampleGroundY?: (x: number, y: number, z: number, excludeArmatureId: ID) => { y: number; normal?: Vec3 } | null;
  getObjectWorldPosition?: (objectId: ID) => Vec3 | null;
  getObjectWorldRotation?: (objectId: ID) => Vec3 | null;
}

// Pre-allocated scratch math helpers (zero per-frame GC allocations)
const _posA = new THREE.Vector3();
const _posB = new THREE.Vector3();
const _posC = new THREE.Vector3();
const _posT = new THREE.Vector3();
const _posH = new THREE.Vector3();
const _desiredB = new THREE.Vector3();
const _dirAT = new THREE.Vector3();
const _curDir = new THREE.Vector3();
const _newDir = new THREE.Vector3();
const _bendDir = new THREE.Vector3();
const _poleProj = new THREE.Vector3();
const _armPos = new THREE.Vector3();

const _worldQ = new THREE.Quaternion();
const _parentWorldQ = new THREE.Quaternion();
const _parentWorldInvQ = new THREE.Quaternion();
const _deltaQ = new THREE.Quaternion();
const _blendedDeltaQ = new THREE.Quaternion();
const _identQ = new THREE.Quaternion();
const _targetQ = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'XYZ');

function applyWorldDeltaToBone(
  bone: BoneRT,
  worldDeltaQ: THREE.Quaternion,
  weight: number,
  rootGroup: THREE.Object3D,
) {
  const w = Math.max(0, Math.min(1, weight));
  if (w <= 1e-4) return;

  _blendedDeltaQ.copy(_identQ).slerp(worldDeltaQ, w).normalize();
  bone.obj.getWorldQuaternion(_worldQ);
  const parent = bone.obj.parent ?? rootGroup;
  parent.getWorldQuaternion(_parentWorldQ);
  _parentWorldInvQ.copy(_parentWorldQ).invert();

  // New world rotation = blendedDeltaQ * curWorldQ
  _targetQ.copy(_blendedDeltaQ).multiply(_worldQ).normalize();
  // Convert to local quaternion relative to parent
  bone.obj.quaternion.copy(_parentWorldInvQ).multiply(_targetQ).normalize();
}

function setBoneWorldQuaternion(
  bone: BoneRT,
  desiredWorldQ: THREE.Quaternion,
  weight: number,
  rootGroup: THREE.Object3D,
) {
  const w = Math.max(0, Math.min(1, weight));
  if (w <= 1e-4) return;

  bone.obj.getWorldQuaternion(_worldQ);
  _targetQ.copy(_worldQ).slerp(desiredWorldQ, w).normalize();
  const parent = bone.obj.parent ?? rootGroup;
  parent.getWorldQuaternion(_parentWorldQ);
  _parentWorldInvQ.copy(_parentWorldQ).invert();
  bone.obj.quaternion.copy(_parentWorldInvQ).multiply(_targetQ).normalize();
}

/**
 * Analytical Two-Bone IK solver in World Space with Pole Hint & optional End-Effector Rotation.
 */
export function solveTwoBoneIK(
  armRt: ArmatureRuntime,
  rootBoneId: ID | null,
  midBoneId: ID | null,
  tipBoneId: ID | null,
  targetWorldPos: Vec3,
  hintWorldPos: Vec3 | null,
  weight: number,
  hintWeight = 0.75,
  targetWorldRot?: Vec3 | null,
  matchTargetRotation = false,
): boolean {
  const w = Math.max(0, Math.min(1, weight));
  if (w <= 1e-4 || !rootBoneId || !midBoneId || !tipBoneId) return false;
  const rootB = armRt.bones.get(rootBoneId);
  const midB = armRt.bones.get(midBoneId);
  const tipB = armRt.bones.get(tipBoneId);
  if (!rootB || !midB || !tipB) return false;

  armRt.group.updateWorldMatrix(true, true);
  rootB.obj.getWorldPosition(_posA);
  midB.obj.getWorldPosition(_posB);
  tipB.obj.getWorldPosition(_posC);
  _posT.set(targetWorldPos[0], targetWorldPos[1], targetWorldPos[2]);

  const lenAB = Math.max(1e-4, _posA.distanceTo(_posB));
  const lenBC = Math.max(1e-4, _posB.distanceTo(_posC));
  const totalLen = lenAB + lenBC;
  const minLen = Math.abs(lenAB - lenBC) + 1e-4;

  _dirAT.subVectors(_posT, _posA);
  const rawDist = _dirAT.length();
  if (rawDist < 1e-5) return false;
  _dirAT.multiplyScalar(1 / rawDist);
  const d = Math.max(minLen, Math.min(totalLen - 1e-4, rawDist));

  // Law of cosines for upper limb angle
  const cosAlpha = Math.max(-1, Math.min(1, (lenAB * lenAB + d * d - lenBC * lenBC) / (2 * lenAB * d)));
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  // Bend plane direction from current bend blended toward pole hint
  _bendDir.subVectors(_posB, _posA);
  _bendDir.addScaledVector(_dirAT, -_bendDir.dot(_dirAT));
  if (_bendDir.lengthSq() < 1e-6) {
    // Fallback perpendicular vector when limb starts completely straight
    _bendDir.set(0, 0, 1);
    _bendDir.addScaledVector(_dirAT, -_bendDir.dot(_dirAT));
    if (_bendDir.lengthSq() < 1e-6) _bendDir.set(1, 0, 0);
  }
  _bendDir.normalize();

  if (hintWorldPos && hintWeight > 1e-4) {
    _posH.set(hintWorldPos[0], hintWorldPos[1], hintWorldPos[2]);
    _poleProj.subVectors(_posH, _posA);
    _poleProj.addScaledVector(_dirAT, -_poleProj.dot(_dirAT));
    if (_poleProj.lengthSq() > 1e-6) {
      _poleProj.normalize();
      const hw = Math.max(0, Math.min(1, hintWeight));
      _bendDir.lerp(_poleProj, hw);
      if (_bendDir.lengthSq() > 1e-6) _bendDir.normalize();
    }
  }

  // Desired mid-joint world position
  _desiredB
    .copy(_posA)
    .addScaledVector(_dirAT, cosAlpha * lenAB)
    .addScaledVector(_bendDir, sinAlpha * lenAB);

  // Rotate root bone to align (A -> B) toward (A -> B_desired)
  _curDir.subVectors(_posB, _posA).normalize();
  _newDir.subVectors(_desiredB, _posA).normalize();
  _deltaQ.setFromUnitVectors(_curDir, _newDir);
  applyWorldDeltaToBone(rootB, _deltaQ, w, armRt.group);
  rootB.obj.updateWorldMatrix(true, true);

  // Re-evaluate mid & tip world positions after rotating root
  midB.obj.getWorldPosition(_posB);
  tipB.obj.getWorldPosition(_posC);
  _curDir.subVectors(_posC, _posB);
  _newDir.subVectors(_posT, _posB);
  if (_curDir.lengthSq() > 1e-7 && _newDir.lengthSq() > 1e-7) {
    _curDir.normalize();
    _newDir.normalize();
    _deltaQ.setFromUnitVectors(_curDir, _newDir);
    applyWorldDeltaToBone(midB, _deltaQ, w, armRt.group);
    midB.obj.updateWorldMatrix(true, true);
  }

  if (matchTargetRotation && targetWorldRot) {
    _euler.set(targetWorldRot[0], targetWorldRot[1], targetWorldRot[2], 'XYZ');
    _targetQ.setFromEuler(_euler);
    setBoneWorldQuaternion(tipB, _targetQ, w, armRt.group);
    tipB.obj.updateWorldMatrix(true, true);
  }

  return true;
}

/**
 * Aim Constraint solver: swings a single bone's local aimAxis toward a world target position.
 */
function solveAimBone(
  armRt: ArmatureRuntime,
  boneId: ID | null,
  targetWorldPos: Vec3,
  aimAxis: Vec3,
  weight: number,
  maxAngleDeg = 85,
) {
  const w = Math.max(0, Math.min(1, weight));
  if (w <= 1e-4 || !boneId) return;
  const bone = armRt.bones.get(boneId);
  if (!bone) return;

  armRt.group.updateWorldMatrix(true, false);
  bone.obj.getWorldPosition(_posA);
  _posT.set(targetWorldPos[0], targetWorldPos[1], targetWorldPos[2]);
  _newDir.subVectors(_posT, _posA);
  if (_newDir.lengthSq() < 1e-6) return;
  _newDir.normalize();

  bone.obj.getWorldQuaternion(_worldQ);
  _curDir.set(aimAxis[0], aimAxis[1], aimAxis[2]);
  if (_curDir.lengthSq() < 1e-6) _curDir.set(0, 0, 1);
  _curDir.normalize().applyQuaternion(_worldQ);

  const dot = Math.max(-1, Math.min(1, _curDir.dot(_newDir)));
  let angle = Math.acos(dot);
  const maxRad = (Math.max(5, Math.min(175, maxAngleDeg)) * Math.PI) / 180;
  if (angle < 1e-4) return;

  _deltaQ.setFromUnitVectors(_curDir, _newDir);
  let effWeight = w;
  if (angle > maxRad) {
    effWeight *= maxRad / angle;
  }
  applyWorldDeltaToBone(bone, _deltaQ, effWeight, armRt.group);
  bone.obj.updateWorldMatrix(true, true);
}

function applyBoneEulerOffset(
  bone: BoneRT | undefined,
  offset: Vec3,
  weight = 1,
) {
  if (!bone) return;
  const rx = offset[0] * weight;
  const ry = offset[1] * weight;
  const rz = offset[2] * weight;
  if (Math.abs(rx) < 1e-5 && Math.abs(ry) < 1e-5 && Math.abs(rz) < 1e-5) return;
  _euler.set(rx, ry, rz, 'XYZ');
  _deltaQ.setFromEuler(_euler);
  bone.obj.quaternion.multiply(_deltaQ).normalize();
}

function applyFingerRig(
  armRt: ArmatureRuntime,
  armData: ArmatureData,
  rig: AnimationRiggingData,
) {
  const avatar = ensureHumanoidAvatar(armData);
  const applySide = (side: 'left' | 'right') => {
    const f = rig.fingerRig[side];
    if (!f?.enabled) return;
    const prefix = side;
    const sign = side === 'left' ? 1 : -1;
    const fingerSpecs: Array<{
      curl: number;
      slots: [HumanoidBoneSlot, HumanoidBoneSlot, HumanoidBoneSlot];
      splaySlot: HumanoidBoneSlot;
      splayMult: number;
    }> = [
      {
        curl: f.thumbCurl,
        slots: [`${prefix}ThumbProximal`, `${prefix}ThumbIntermediate`, `${prefix}ThumbDistal`] as [HumanoidBoneSlot, HumanoidBoneSlot, HumanoidBoneSlot],
        splaySlot: `${prefix}ThumbProximal` as HumanoidBoneSlot,
        splayMult: -0.35,
      },
      {
        curl: f.indexCurl,
        slots: [`${prefix}IndexProximal`, `${prefix}IndexIntermediate`, `${prefix}IndexDistal`] as [HumanoidBoneSlot, HumanoidBoneSlot, HumanoidBoneSlot],
        splaySlot: `${prefix}IndexProximal` as HumanoidBoneSlot,
        splayMult: 0.22,
      },
      {
        curl: f.middleCurl,
        slots: [`${prefix}MiddleProximal`, `${prefix}MiddleIntermediate`, `${prefix}MiddleDistal`] as [HumanoidBoneSlot, HumanoidBoneSlot, HumanoidBoneSlot],
        splaySlot: `${prefix}MiddleProximal` as HumanoidBoneSlot,
        splayMult: 0,
      },
      {
        curl: f.ringCurl,
        slots: [`${prefix}RingProximal`, `${prefix}RingIntermediate`, `${prefix}RingDistal`] as [HumanoidBoneSlot, HumanoidBoneSlot, HumanoidBoneSlot],
        splaySlot: `${prefix}RingProximal` as HumanoidBoneSlot,
        splayMult: -0.22,
      },
      {
        curl: f.pinkyCurl,
        slots: [`${prefix}PinkyProximal`, `${prefix}PinkyIntermediate`, `${prefix}PinkyDistal`] as [HumanoidBoneSlot, HumanoidBoneSlot, HumanoidBoneSlot],
        splaySlot: `${prefix}PinkyProximal` as HumanoidBoneSlot,
        splayMult: -0.4,
      },
    ];

    for (const spec of fingerSpecs) {
      const c = Math.max(-0.5, Math.min(1.6, spec.curl));
      const angs = [c * 0.72, c * 0.86, c * 0.7];
      for (let i = 0; i < 3; i++) {
        const bId = avatar.boneMap[spec.slots[i]];
        if (!bId) continue;
        const b = armRt.bones.get(bId);
        if (!b) continue;
        // Fingers flex around local X axis (and thumb uses Z+X)
        const isThumb = spec.slots[0].includes('Thumb');
        const rx = angs[i] * (isThumb ? 0.55 : 1);
        const rz = isThumb ? sign * angs[i] * 0.55 : 0;
        const splayZ = i === 0 ? sign * f.spread * spec.splayMult : 0;
        applyBoneEulerOffset(b, [rx, 0, rz + splayZ], 1);
      }
    }
  };
  applySide('left');
  applySide('right');
}

function resolveConstraintTargetPos(
  armRt: ArmatureRuntime,
  targetObjectId: ID | null,
  fallbackPos: Vec3,
  sampler?: RigSurfaceSampler,
): Vec3 {
  if (targetObjectId && sampler?.getObjectWorldPosition) {
    const wp = sampler.getObjectWorldPosition(targetObjectId);
    if (wp) return wp;
  }
  // Treat fallbackPos as armature-local coordinates converted to world space
  _armPos.set(fallbackPos[0], fallbackPos[1], fallbackPos[2]);
  armRt.group.updateWorldMatrix(true, false);
  _armPos.applyMatrix4(armRt.group.matrixWorld);
  return [_armPos.x, _armPos.y, _armPos.z];
}

function resolveConstraintTargetRot(
  targetObjectId: ID | null,
  fallbackRot: Vec3,
  sampler?: RigSurfaceSampler,
): Vec3 {
  if (targetObjectId && sampler?.getObjectWorldRotation) {
    const wr = sampler.getObjectWorldRotation(targetObjectId);
    if (wr) return wr;
  }
  return fallbackRot;
}

/**
 * Evaluates full Animation Rigging pipeline on an ArmatureRuntime after keyframe/Animator poses are applied:
 *  1. Manual Body Part Controls (Pelvis/Spine/Chest/Head bends)
 *  2. Finger Rigging (per-hand curl & spread across 5 fingers × 3 phalanges)
 *  3. LookAt IK (Body + Chest + Neck + Head smooth tracking)
 *  4. Aim Constraints (custom bone aiming)
 *  5. Foot Grounding IK (terrain/collider raycast + pelvis drop + Left/Right leg Two-Bone IK)
 *  6. Custom/Limb Two-Bone IK Chains (arms, legs, custom chains with Pole Hints)
 */
export function evaluateAnimationRigging(
  armatureObjId: ID,
  armRt: ArmatureRuntime,
  armData: ArmatureData,
  sampler?: RigSurfaceSampler,
): boolean {
  const rig = armData.rigging;
  if (!rig || !rig.enabled) return false;

  const avatar = ensureHumanoidAvatar(armData);
  let modified = false;

  // 1. Body-part manual controls
  if (rig.bodyControls?.enabled) {
    const bc = rig.bodyControls;
    const hipsId = avatar.boneMap.hips;
    if (hipsId && (Math.abs(bc.pelvisOffset[0]) > 1e-4 || Math.abs(bc.pelvisOffset[1]) > 1e-4 || Math.abs(bc.pelvisOffset[2]) > 1e-4)) {
      const hipsB = armRt.bones.get(hipsId);
      if (hipsB) {
        hipsB.obj.position.x += bc.pelvisOffset[0];
        hipsB.obj.position.y += bc.pelvisOffset[1];
        hipsB.obj.position.z += bc.pelvisOffset[2];
        modified = true;
      }
    }
    if (avatar.boneMap.spine) { applyBoneEulerOffset(armRt.bones.get(avatar.boneMap.spine), bc.spineBend, 1); modified = true; }
    if (avatar.boneMap.chest) { applyBoneEulerOffset(armRt.bones.get(avatar.boneMap.chest), bc.chestBend, 1); modified = true; }
    if (avatar.boneMap.head) { applyBoneEulerOffset(armRt.bones.get(avatar.boneMap.head), bc.headBend, 1); modified = true; }
    armRt.group.updateWorldMatrix(true, true);
  }

  // 2. Finger Rigging (per-hand curl & spread)
  if (rig.fingerRig?.left?.enabled || rig.fingerRig?.right?.enabled) {
    applyFingerRig(armRt, armData, rig);
    armRt.group.updateWorldMatrix(true, true);
    modified = true;
  }

  // 3. LookAt IK (Body / Head distribution)
  if (rig.lookAt?.enabled && rig.lookAt.weight > 1e-4) {
    const la = rig.lookAt;
    const tPos = resolveConstraintTargetPos(armRt, la.targetObjectId, la.targetPos, sampler);
    const maxDeg = Math.max(15, 110 * Math.max(0.15, la.clampWeight || 0.7));
    if (la.bodyWeight > 1e-3 && avatar.boneMap.spine) {
      solveAimBone(armRt, avatar.boneMap.spine, tPos, [0, 0, 1], la.weight * la.bodyWeight * 0.45, maxDeg * 0.45);
    }
    if (la.bodyWeight > 1e-3 && avatar.boneMap.chest) {
      solveAimBone(armRt, avatar.boneMap.chest, tPos, [0, 0, 1], la.weight * la.bodyWeight * 0.55, maxDeg * 0.55);
    }
    if (la.headWeight > 1e-3 && avatar.boneMap.neck) {
      solveAimBone(armRt, avatar.boneMap.neck, tPos, [0, 0, 1], la.weight * la.headWeight * 0.4, maxDeg * 0.65);
    }
    if (la.headWeight > 1e-3 && avatar.boneMap.head) {
      solveAimBone(armRt, avatar.boneMap.head, tPos, [0, 0, 1], la.weight * la.headWeight, maxDeg);
    }
    modified = true;
  }

  // 4. Custom Aim Constraints
  if (rig.aimConstraints?.length) {
    for (const aim of rig.aimConstraints as AimConstraintData[]) {
      if (!aim.enabled || aim.weight <= 1e-4 || !aim.boneId) continue;
      const tPos = resolveConstraintTargetPos(armRt, aim.targetObjectId, aim.targetPos, sampler);
      solveAimBone(armRt, aim.boneId, tPos, aim.aimAxis, aim.weight, aim.maxAngleDeg);
      modified = true;
    }
  }

  // 5. Foot Grounding IK
  if (rig.footGrounding?.enabled && rig.footGrounding.weight > 1e-4 && sampler?.sampleGroundY) {
    const fg = rig.footGrounding;
    const w = Math.max(0, Math.min(1, fg.weight));
    const lHip = avatar.boneMap.leftUpperLeg ?? null;
    const lKnee = avatar.boneMap.leftLowerLeg ?? null;
    const lFoot = avatar.boneMap.leftFoot ?? null;
    const rHip = avatar.boneMap.rightUpperLeg ?? null;
    const rKnee = avatar.boneMap.rightLowerLeg ?? null;
    const rFoot = avatar.boneMap.rightFoot ?? null;
    const hipsId = avatar.boneMap.hips ?? null;

    armRt.group.updateWorldMatrix(true, true);

    const sampleFoot = (footId: ID | null) => {
      if (!footId) return null;
      const fb = armRt.bones.get(footId);
      if (!fb) return null;
      fb.obj.getWorldPosition(_posA);
      const hit = sampler.sampleGroundY!(_posA.x, _posA.y + fg.maxStepHeight, _posA.z, armatureObjId);
      if (!hit) return null;
      const desiredY = hit.y + fg.footOffset;
      const deltaY = desiredY - _posA.y;
      if (Math.abs(deltaY) > fg.rayDistance) return null;
      return { cur: [_posA.x, _posA.y, _posA.z] as Vec3, targetY: desiredY, deltaY, normal: hit.normal };
    };

    const leftRes = sampleFoot(lFoot);
    const rightRes = sampleFoot(rFoot);

    // Lower pelvis toward lowest grounded foot so legs stay comfortably bent instead of hyperextending
    if (hipsId && fg.pelvisDropWeight > 1e-4 && (leftRes || rightRes)) {
      const hipsB = armRt.bones.get(hipsId);
      if (hipsB) {
        let minDelta = 0;
        if (leftRes && leftRes.deltaY < minDelta) minDelta = leftRes.deltaY;
        if (rightRes && rightRes.deltaY < minDelta) minDelta = rightRes.deltaY;
        if (minDelta < -1e-4) {
          hipsB.obj.position.y += minDelta * fg.pelvisDropWeight * w;
          armRt.group.updateWorldMatrix(true, true);
        }
      }
    }

    if (leftRes && lHip && lKnee && lFoot) {
      const kneeB = armRt.bones.get(lKnee);
      let hint: Vec3 | null = null;
      if (kneeB) {
        kneeB.obj.getWorldPosition(_posB);
        _posC.set(0, 0, 0.5).applyQuaternion(armRt.group.getWorldQuaternion(_worldQ)).add(_posB);
        hint = [_posC.x, _posC.y, _posC.z];
      }
      solveTwoBoneIK(armRt, lHip, lKnee, lFoot, [leftRes.cur[0], leftRes.targetY, leftRes.cur[2]], hint, w, 0.85);
      modified = true;
    }

    if (rightRes && rHip && rKnee && rFoot) {
      const kneeB = armRt.bones.get(rKnee);
      let hint: Vec3 | null = null;
      if (kneeB) {
        kneeB.obj.getWorldPosition(_posB);
        _posC.set(0, 0, 0.5).applyQuaternion(armRt.group.getWorldQuaternion(_worldQ)).add(_posB);
        hint = [_posC.x, _posC.y, _posC.z];
      }
      solveTwoBoneIK(armRt, rHip, rKnee, rFoot, [rightRes.cur[0], rightRes.targetY, rightRes.cur[2]], hint, w, 0.85);
      modified = true;
    }
  }

  // 6. Two-Bone IK Constraints (Hands, Feet, Custom Limbs)
  if (rig.twoBoneIK?.length) {
    for (const ik of rig.twoBoneIK as TwoBoneIKConstraintData[]) {
      if (!ik.enabled || ik.weight <= 1e-4) continue;
      const tPos = resolveConstraintTargetPos(armRt, ik.targetObjectId, ik.targetPos, sampler);
      const hPos = (ik.hintObjectId || ik.hintWeight > 1e-4)
        ? resolveConstraintTargetPos(armRt, ik.hintObjectId, ik.hintPos, sampler)
        : null;
      const tRot = ik.matchTargetRotation
        ? resolveConstraintTargetRot(ik.targetObjectId, ik.targetRot, sampler)
        : null;
      if (solveTwoBoneIK(
        armRt,
        ik.rootBoneId,
        ik.midBoneId,
        ik.tipBoneId,
        tPos,
        hPos,
        ik.weight,
        ik.hintWeight,
        tRot,
        ik.matchTargetRotation,
      )) {
        modified = true;
      }
    }
  }

  return modified;
}
