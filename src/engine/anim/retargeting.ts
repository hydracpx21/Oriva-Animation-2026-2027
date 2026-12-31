import * as THREE from 'three';
import type {
  ActionData,
  ArmatureData,
  BoneData,
  HumanoidBoneSlot,
  ID,
  Keyframe,
  Track,
  Vec3,
} from '../../types';
import { evaluateTrack } from './anim';
import { ensureHumanoidAvatar } from '../rig/humanoidAvatar';

interface RestBoneCache {
  byId: Map<ID, BoneData>;
  ordered: BoneData[];
  restLocalPos: Map<ID, THREE.Vector3>;
  restLocalQuat: Map<ID, THREE.Quaternion>;
  restWorldQuat: Map<ID, THREE.Quaternion>;
}

const _vec = new THREE.Vector3();
const _quatA = new THREE.Quaternion();
const _quatB = new THREE.Quaternion();
const _quatC = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'XYZ');

function computeRestBoneCache(bones: BoneData[]): RestBoneCache {
  const byId = new Map(bones.map((b) => [b.id, b]));
  const depthOf = (b: BoneData): number => {
    let d = 0;
    let cur = b.parentId;
    const seen = new Set<ID>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      d++;
      cur = byId.get(cur)?.parentId ?? null;
    }
    return d;
  };
  const ordered = [...bones].sort((a, b) => depthOf(a) - depthOf(b));
  const restDirQuat = new Map<ID, THREE.Quaternion>();
  for (const b of ordered) {
    _vec.set(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]);
    if (_vec.lengthSq() < 1e-8) _vec.set(0, 1, 0);
    else _vec.normalize();
    restDirQuat.set(b.id, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), _vec));
  }

  const restLocalPos = new Map<ID, THREE.Vector3>();
  const restLocalQuat = new Map<ID, THREE.Quaternion>();
  const restWorldQuat = new Map<ID, THREE.Quaternion>();

  for (const b of ordered) {
    const parent = b.parentId && byId.has(b.parentId) ? byId.get(b.parentId)! : null;
    let lPos: THREE.Vector3;
    let lQuat: THREE.Quaternion;
    if (b.restLocalPos && b.restLocalQuat) {
      lPos = new THREE.Vector3(b.restLocalPos[0], b.restLocalPos[1], b.restLocalPos[2]);
      lQuat = new THREE.Quaternion(b.restLocalQuat[0], b.restLocalQuat[1], b.restLocalQuat[2], b.restLocalQuat[3]).normalize();
    } else if (parent) {
      const pDirInv = restDirQuat.get(parent.id)!.clone().invert();
      lPos = new THREE.Vector3(
        b.head[0] - parent.head[0],
        b.head[1] - parent.head[1],
        b.head[2] - parent.head[2],
      ).applyQuaternion(pDirInv);
      lQuat = pDirInv.clone().multiply(restDirQuat.get(b.id)!).normalize();
    } else {
      lPos = new THREE.Vector3(b.head[0], b.head[1], b.head[2]);
      lQuat = restDirQuat.get(b.id)!.clone().normalize();
    }

    const wQuat = parent
      ? restWorldQuat.get(parent.id)!.clone().multiply(lQuat).normalize()
      : lQuat.clone();

    restLocalPos.set(b.id, lPos);
    restLocalQuat.set(b.id, lQuat);
    restWorldQuat.set(b.id, wQuat);
  }

  return { byId, ordered, restLocalPos, restLocalQuat, restWorldQuat };
}

export interface EvaluatedBonePose {
  rotations: Map<ID, Vec3>;
  positions: Map<ID, Vec3>;
  scales: Map<ID, Vec3>;
}

/**
 * Evaluates a clip at a specific frame for an armature.
 * If sourceArmature is provided and belongs to a different rig, automatically performs
 * rest-pose-invariant Humanoid Avatar retargeting in real time!
 */
export function sampleActionPoseForArmature(
  action: ActionData,
  frame: number,
  targetArmatureObjId: ID,
  targetArmature: ArmatureData,
  sourceArmatureObjId?: ID | null,
  sourceArmature?: ArmatureData | null,
  mirror = false,
): EvaluatedBonePose {
  const rotations = new Map<ID, Vec3>();
  const positions = new Map<ID, Vec3>();
  const scales = new Map<ID, Vec3>();

  const targetBoneSet = new Set(targetArmature.bones.map((b) => b.id));
  const rawRotByTrackBone = new Map<ID, Vec3>();
  const rawPosByTrackBone = new Map<ID, Vec3>();
  const rawScaleByTrackBone = new Map<ID, Vec3>();

  let directHitCount = 0;
  let totalBoneTracks = 0;
  for (const track of action.tracks) {
    if (!track.path.startsWith('bone.')) continue;
    totalBoneTracks++;
    const parts = track.path.split('.');
    const boneId = parts[1];
    const prop = parts[2] ?? 'rotation';
    if (sourceArmatureObjId && track.targetId !== sourceArmatureObjId && track.targetId !== targetArmatureObjId) {
      // Allow fallback if action tracks only belong to one armature
      if (action.tracks.some((t) => t.targetId === sourceArmatureObjId)) continue;
    }
    const val = evaluateTrack(track, frame);
    if (!val || val.length < 3) continue;
    if (targetBoneSet.has(boneId)) directHitCount++;
    if (prop === 'position') rawPosByTrackBone.set(boneId, [val[0], val[1], val[2]]);
    else if (prop === 'scale') rawScaleByTrackBone.set(boneId, [val[0], val[1], val[2]]);
    else rawRotByTrackBone.set(boneId, [val[0], val[1], val[2]]);
  }

  // Direct playback path when bone IDs match the target armature (same skeleton)
  const sameRig = !sourceArmature || sourceArmatureObjId === targetArmatureObjId || (totalBoneTracks > 0 && directHitCount >= Math.max(1, totalBoneTracks * 0.5));
  if (sameRig && !mirror) {
    for (const [bId, v] of rawRotByTrackBone) {
      if (targetBoneSet.has(bId)) rotations.set(bId, v);
    }
    for (const [bId, v] of rawPosByTrackBone) {
      if (targetBoneSet.has(bId)) positions.set(bId, v);
    }
    for (const [bId, v] of rawScaleByTrackBone) {
      if (targetBoneSet.has(bId)) scales.set(bId, v);
    }
    return { rotations, positions, scales };
  }

  // Cross-rig Humanoid Retargeting path (rest-pose invariant quaternion transfer + hip height scaling)
  const srcArm = sourceArmature ?? targetArmature;
  const srcAvatar = ensureHumanoidAvatar(srcArm);
  const tgtAvatar = ensureHumanoidAvatar(targetArmature);

  const srcCache = computeRestBoneCache(srcArm.bones);
  const tgtCache = computeRestBoneCache(targetArmature.bones);

  // Compute animated world quaternions on Source Armature
  const srcAnimWorldQuat = new Map<ID, THREE.Quaternion>();
  for (const sb of srcCache.ordered) {
    const poseE = rawRotByTrackBone.get(sb.id) ?? [0, 0, 0];
    _euler.set(poseE[0], poseE[1], poseE[2], 'XYZ');
    _quatA.setFromEuler(_euler);
    const localAnim = _quatB.copy(srcCache.restLocalQuat.get(sb.id)!).multiply(_quatA).normalize();
    const pWorld = sb.parentId && srcAnimWorldQuat.has(sb.parentId)
      ? srcAnimWorldQuat.get(sb.parentId)!
      : _quatC.identity();
    srcAnimWorldQuat.set(sb.id, pWorld.clone().multiply(localAnim).normalize());
  }

  // Build Source Bone ID <-> Humanoid Slot mapping
  const srcBoneBySlot = new Map<HumanoidBoneSlot, ID>();
  for (const [slot, id] of Object.entries(srcAvatar.boneMap) as Array<[HumanoidBoneSlot, ID]>) {
    if (id && srcCache.byId.has(id)) srcBoneBySlot.set(slot, id);
  }
  const tgtSlotByBoneId = new Map<ID, HumanoidBoneSlot>();
  for (const [slot, id] of Object.entries(tgtAvatar.boneMap) as Array<[HumanoidBoneSlot, ID]>) {
    if (id && tgtCache.byId.has(id)) tgtSlotByBoneId.set(id, slot);
  }

  const swapMirrorSlot = (slot: HumanoidBoneSlot): HumanoidBoneSlot => {
    if (!mirror) return slot;
    if (slot.startsWith('left')) return (`right${slot.slice(4)}`) as HumanoidBoneSlot;
    if (slot.startsWith('right')) return (`left${slot.slice(5)}`) as HumanoidBoneSlot;
    return slot;
  };

  // Fallback name match for non-humanoid/custom bones if slot not found
  const srcByLowerName = new Map<string, ID>();
  for (const sb of srcArm.bones) srcByLowerName.set(sb.name.toLowerCase(), sb.id);

  // Walk target bones top-down so target animated parent world rotation is always available
  const tgtAnimWorldQuat = new Map<ID, THREE.Quaternion>();
  const hipsHeightRatio = (tgtAvatar.hipsHeight > 0.05 && srcAvatar.hipsHeight > 0.05)
    ? tgtAvatar.hipsHeight / srcAvatar.hipsHeight
    : 1;

  for (const tb of tgtCache.ordered) {
    const tgtRestLocal = tgtCache.restLocalQuat.get(tb.id)!;
    const tgtRestWorld = tgtCache.restWorldQuat.get(tb.id)!;
    const parentWorldAnim = tb.parentId && tgtAnimWorldQuat.has(tb.parentId)
      ? tgtAnimWorldQuat.get(tb.parentId)!
      : _quatC.identity();

    const rawSlot = tgtSlotByBoneId.get(tb.id);
    const srcSlot = rawSlot ? swapMirrorSlot(rawSlot) : undefined;
    const srcBoneId = (srcSlot ? srcBoneBySlot.get(srcSlot) : undefined)
      ?? srcByLowerName.get(tb.name.toLowerCase())
      ?? (targetBoneSet.has(tb.id) && srcCache.byId.has(tb.id) ? tb.id : undefined);

    if (srcBoneId && srcAnimWorldQuat.has(srcBoneId)) {
      const sAnimW = srcAnimWorldQuat.get(srcBoneId)!;
      const sRestW = srcCache.restWorldQuat.get(srcBoneId)!;
      // World delta relative to Source Rest Pose: Delta_W = sAnimW * inv(sRestW)
      const deltaWorld = sAnimW.clone().multiply(sRestW.clone().invert()).normalize();
      if (mirror) {
        // Mirror rotation across X-plane (YZ symmetry plane): negate Y and Z components of quaternion
        deltaWorld.y = -deltaWorld.y;
        deltaWorld.z = -deltaWorld.z;
        deltaWorld.normalize();
      }
      // Desired World Rotation for Target Bone: W_desired = Delta_W * tgtRestWorld
      const desiredWorld = deltaWorld.multiply(tgtRestWorld).normalize();
      // Solve Target Local Pose Quaternion: q_pose = inv(parentWorldAnim * tgtRestLocal) * W_desired
      const baseWorld = parentWorldAnim.clone().multiply(tgtRestLocal).normalize();
      const poseQuat = baseWorld.invert().multiply(desiredWorld).normalize();
      _euler.setFromQuaternion(poseQuat, 'XYZ');
      rotations.set(tb.id, [_euler.x, _euler.y, _euler.z]);
      tgtAnimWorldQuat.set(tb.id, desiredWorld);

      // Retarget Hips / Root position offset scaled by skeleton hip height ratio
      const srcPos = rawPosByTrackBone.get(srcBoneId);
      if (srcPos && (rawSlot === 'hips' || !tb.parentId)) {
        positions.set(tb.id, [
          (mirror ? -srcPos[0] : srcPos[0]) * hipsHeightRatio,
          srcPos[1] * hipsHeightRatio,
          srcPos[2] * hipsHeightRatio,
        ]);
      }
      const srcScale = rawScaleByTrackBone.get(srcBoneId);
      if (srcScale) {
        scales.set(tb.id, [...srcScale]);
      }
    } else {
      tgtAnimWorldQuat.set(tb.id, parentWorldAnim.clone().multiply(tgtRestLocal).normalize());
    }
  }

  return { rotations, positions, scales };
}

/**
 * Bakes a retargeted copy of an ActionData clip onto a target armature so it can be edited
 * frame-by-frame in the Timeline/Animation Editor or played natively without source rig dependency.
 */
export function retargetActionToArmature(
  sourceAction: ActionData,
  sourceArmatureObjId: ID,
  sourceArmature: ArmatureData,
  targetArmatureObjId: ID,
  targetArmature: ArmatureData,
  newName?: string,
  fps = 30,
  mirror = false,
): ActionData {
  const frameStart = sourceAction.frameStart ?? 0;
  const frameEnd = Math.max(frameStart + 1, sourceAction.frameEnd ?? 60);
  const keyFrameSet = new Set<number>([frameStart, frameEnd]);
  for (const t of sourceAction.tracks) {
    for (const k of t.keys) keyFrameSet.add(k.frame);
  }
  // Ensure dense enough sampling if frames are sparse so rest-corrected SLERP paths stay crisp
  const step = Math.max(1, Math.round(fps / 15));
  for (let f = frameStart; f <= frameEnd; f += step) keyFrameSet.add(f);
  const frames = [...keyFrameSet].sort((a, b) => a - b);

  const rotTracks = new Map<ID, Keyframe[]>();
  const posTracks = new Map<ID, Keyframe[]>();
  let keyCounter = 0;
  const makeKey = (frame: number, val: Vec3): Keyframe => ({
    id: `rk_${Date.now().toString(36)}_${++keyCounter}`,
    frame,
    value: val,
    interp: 'linear',
    handleIn: [-2, 0],
    handleOut: [2, 0],
  });

  for (const f of frames) {
    const pose = sampleActionPoseForArmature(
      sourceAction,
      f,
      targetArmatureObjId,
      targetArmature,
      sourceArmatureObjId,
      sourceArmature,
      mirror,
    );
    for (const [bId, rot] of pose.rotations) {
      let arr = rotTracks.get(bId);
      if (!arr) { arr = []; rotTracks.set(bId, arr); }
      arr.push(makeKey(f, rot));
    }
    for (const [bId, pos] of pose.positions) {
      let arr = posTracks.get(bId);
      if (!arr) { arr = []; posTracks.set(bId, arr); }
      arr.push(makeKey(f, pos));
    }
  }

  const tracks: Track[] = [];
  let trackCounter = 0;
  for (const [bId, keys] of rotTracks) {
    tracks.push({
      id: `rt_${Date.now().toString(36)}_${++trackCounter}`,
      targetId: targetArmatureObjId,
      path: `bone.${bId}.rotation`,
      keys,
    });
  }
  for (const [bId, keys] of posTracks) {
    tracks.push({
      id: `rt_${Date.now().toString(36)}_${++trackCounter}`,
      targetId: targetArmatureObjId,
      path: `bone.${bId}.position`,
      keys,
    });
  }

  return {
    id: `act_rt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: newName || `${sourceAction.name} (Retarget)`,
    tracks,
    frameStart,
    frameEnd,
    loop: sourceAction.loop,
  };
}
