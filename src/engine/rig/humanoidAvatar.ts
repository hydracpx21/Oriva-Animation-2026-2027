import type {
  AnimationRiggingData,
  AnimatorControllerData,
  ArmatureData,
  AvatarMaskPreset,
  BoneData,
  HumanoidAvatarData,
  HumanoidBoneSlot,
  ID,
  TwoBoneIKConstraintData,
  Vec3,
} from '../../types';

export interface HumanoidSlotSpec {
  slot: HumanoidBoneSlot;
  label: string;
  group: 'core' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg' | 'leftFingers' | 'rightFingers';
  required?: boolean;
  /** Anatomical min/max euler rotation limits [minX, maxX, minY, maxY, minZ, maxZ] in radians */
  muscleRange?: [number, number, number, number, number, number];
}

export const HUMANOID_SLOT_SPECS: HumanoidSlotSpec[] = [
  { slot: 'hips', label: 'Quadril (Hips)', group: 'core', required: true },
  { slot: 'spine', label: 'Coluna (Spine)', group: 'core', required: true, muscleRange: [-0.9, 0.9, -0.7, 0.7, -0.6, 0.6] },
  { slot: 'chest', label: 'Peito (Chest)', group: 'core', muscleRange: [-0.8, 0.8, -0.7, 0.7, -0.6, 0.6] },
  { slot: 'upperChest', label: 'Peito Superior', group: 'core', muscleRange: [-0.5, 0.5, -0.5, 0.5, -0.4, 0.4] },
  { slot: 'neck', label: 'Pescoço (Neck)', group: 'core', muscleRange: [-0.8, 0.8, -1.1, 1.1, -0.7, 0.7] },
  { slot: 'head', label: 'Cabeça (Head)', group: 'core', required: true, muscleRange: [-0.85, 0.85, -1.35, 1.35, -0.75, 0.75] },
  { slot: 'jaw', label: 'Mandíbula (Jaw)', group: 'core', muscleRange: [0, 0.7, -0.2, 0.2, -0.15, 0.15] },
  { slot: 'leftEye', label: 'Olho Esquerdo', group: 'core' },
  { slot: 'rightEye', label: 'Olho Direito', group: 'core' },

  { slot: 'leftShoulder', label: 'Ombro E (Clavicle)', group: 'leftArm', muscleRange: [-0.5, 0.5, -0.5, 0.5, -0.6, 0.6] },
  { slot: 'leftUpperArm', label: 'Braço E (UpperArm)', group: 'leftArm', required: true, muscleRange: [-2.4, 2.4, -2.0, 2.0, -2.6, 2.6] },
  { slot: 'leftLowerArm', label: 'Antebraço E (LowerArm)', group: 'leftArm', required: true, muscleRange: [-2.6, 2.6, -2.4, 2.4, -2.6, 2.6] },
  { slot: 'leftHand', label: 'Mão E (Hand)', group: 'leftArm', required: true, muscleRange: [-1.4, 1.4, -1.4, 1.4, -1.4, 1.4] },

  { slot: 'rightShoulder', label: 'Ombro D (Clavicle)', group: 'rightArm', muscleRange: [-0.5, 0.5, -0.5, 0.5, -0.6, 0.6] },
  { slot: 'rightUpperArm', label: 'Braço D (UpperArm)', group: 'rightArm', required: true, muscleRange: [-2.4, 2.4, -2.0, 2.0, -2.6, 2.6] },
  { slot: 'rightLowerArm', label: 'Antebraço D (LowerArm)', group: 'rightArm', required: true, muscleRange: [-2.6, 2.6, -2.4, 2.4, -2.6, 2.6] },
  { slot: 'rightHand', label: 'Mão D (Hand)', group: 'rightArm', required: true, muscleRange: [-1.4, 1.4, -1.4, 1.4, -1.4, 1.4] },

  { slot: 'leftUpperLeg', label: 'Coxa E (UpperLeg)', group: 'leftLeg', required: true, muscleRange: [-2.2, 2.2, -1.3, 1.3, -1.5, 1.5] },
  { slot: 'leftLowerLeg', label: 'Canela E (LowerLeg)', group: 'leftLeg', required: true, muscleRange: [-2.6, 2.6, -0.5, 0.5, -0.5, 0.5] },
  { slot: 'leftFoot', label: 'Pé E (Foot)', group: 'leftLeg', required: true, muscleRange: [-1.2, 1.2, -0.8, 0.8, -0.8, 0.8] },
  { slot: 'leftToes', label: 'Dedos do Pé E', group: 'leftLeg', muscleRange: [-1.0, 1.0, -0.4, 0.4, -0.4, 0.4] },

  { slot: 'rightUpperLeg', label: 'Coxa D (UpperLeg)', group: 'rightLeg', required: true, muscleRange: [-2.2, 2.2, -1.3, 1.3, -1.5, 1.5] },
  { slot: 'rightLowerLeg', label: 'Canela D (LowerLeg)', group: 'rightLeg', required: true, muscleRange: [-2.6, 2.6, -0.5, 0.5, -0.5, 0.5] },
  { slot: 'rightFoot', label: 'Pé D (Foot)', group: 'rightLeg', required: true, muscleRange: [-1.2, 1.2, -0.8, 0.8, -0.8, 0.8] },
  { slot: 'rightToes', label: 'Dedos do Pé D', group: 'rightLeg', muscleRange: [-1.0, 1.0, -0.4, 0.4, -0.4, 0.4] },

  // Left fingers
  { slot: 'leftThumbProximal', label: 'Polegar E 1', group: 'leftFingers' },
  { slot: 'leftThumbIntermediate', label: 'Polegar E 2', group: 'leftFingers' },
  { slot: 'leftThumbDistal', label: 'Polegar E 3', group: 'leftFingers' },
  { slot: 'leftIndexProximal', label: 'Indicador E 1', group: 'leftFingers' },
  { slot: 'leftIndexIntermediate', label: 'Indicador E 2', group: 'leftFingers' },
  { slot: 'leftIndexDistal', label: 'Indicador E 3', group: 'leftFingers' },
  { slot: 'leftMiddleProximal', label: 'Médio E 1', group: 'leftFingers' },
  { slot: 'leftMiddleIntermediate', label: 'Médio E 2', group: 'leftFingers' },
  { slot: 'leftMiddleDistal', label: 'Médio E 3', group: 'leftFingers' },
  { slot: 'leftRingProximal', label: 'Anelar E 1', group: 'leftFingers' },
  { slot: 'leftRingIntermediate', label: 'Anelar E 2', group: 'leftFingers' },
  { slot: 'leftRingDistal', label: 'Anelar E 3', group: 'leftFingers' },
  { slot: 'leftPinkyProximal', label: 'Mínimo E 1', group: 'leftFingers' },
  { slot: 'leftPinkyIntermediate', label: 'Mínimo E 2', group: 'leftFingers' },
  { slot: 'leftPinkyDistal', label: 'Mínimo E 3', group: 'leftFingers' },

  // Right fingers
  { slot: 'rightThumbProximal', label: 'Polegar D 1', group: 'rightFingers' },
  { slot: 'rightThumbIntermediate', label: 'Polegar D 2', group: 'rightFingers' },
  { slot: 'rightThumbDistal', label: 'Polegar D 3', group: 'rightFingers' },
  { slot: 'rightIndexProximal', label: 'Indicador D 1', group: 'rightFingers' },
  { slot: 'rightIndexIntermediate', label: 'Indicador D 2', group: 'rightFingers' },
  { slot: 'rightIndexDistal', label: 'Indicador D 3', group: 'rightFingers' },
  { slot: 'rightMiddleProximal', label: 'Médio D 1', group: 'rightFingers' },
  { slot: 'rightMiddleIntermediate', label: 'Médio D 2', group: 'rightFingers' },
  { slot: 'rightMiddleDistal', label: 'Médio D 3', group: 'rightFingers' },
  { slot: 'rightRingProximal', label: 'Anelar D 1', group: 'rightFingers' },
  { slot: 'rightRingIntermediate', label: 'Anelar D 2', group: 'rightFingers' },
  { slot: 'rightRingDistal', label: 'Anelar D 3', group: 'rightFingers' },
  { slot: 'rightPinkyProximal', label: 'Mínimo D 1', group: 'rightFingers' },
  { slot: 'rightPinkyIntermediate', label: 'Mínimo D 2', group: 'rightFingers' },
  { slot: 'rightPinkyDistal', label: 'Mínimo D 3', group: 'rightFingers' },
];

export const HUMANOID_REQUIRED_SLOTS: HumanoidBoneSlot[] = HUMANOID_SLOT_SPECS
  .filter((s) => s.required)
  .map((s) => s.slot);

export const HUMANOID_SLOT_MAP = new Map<HumanoidBoneSlot, HumanoidSlotSpec>(
  HUMANOID_SLOT_SPECS.map((s) => [s.slot, s]),
);

function normalizeBoneNameForMatch(raw: string): {
  clean: string;
  side: 'L' | 'R' | null;
} {
  let s = raw
    .replace(/^(SK_|SKM_|Armature\||Root\||Character\d*[:_]|mixamorig\d*[:_]|Bip\d*\s*|J_Bip_[CLR]_)/i, '')
    .trim();

  // Detect VRM prefix before stripping
  const vrmMatch = raw.match(/J_Bip_([CLR])_(.+)$/i);
  let side: 'L' | 'R' | null = null;
  if (vrmMatch) {
    const vSide = vrmMatch[1].toUpperCase();
    if (vSide === 'L' || vSide === 'R') side = vSide;
    s = vrmMatch[2];
  }

  if (!side) {
    if (/(?:^|[\s._-])(?:left|l)(?:$|[\s._-])/i.test(s) || /(?:^left|(?:\.|_)l$)/i.test(s)) {
      side = 'L';
    } else if (/(?:^|[\s._-])(?:right|r)(?:$|[\s._-])/i.test(s) || /(?:^right|(?:\.|_)r$)/i.test(s)) {
      side = 'R';
    } else if (/^Left/i.test(s) || /Left/i.test(s)) {
      side = 'L';
    } else if (/^Right/i.test(s) || /Right/i.test(s)) {
      side = 'R';
    }
  }

  const clean = s
    .replace(/\.(L|R)$/i, '')
    .replace(/_(l|r)$/i, '')
    .replace(/(?:^|[\s._-])(?:left|right)(?:$|[\s._-])/gi, '')
    .replace(/(?:Left|Right)/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();

  return { clean, side };
}

function matchFingerSlot(
  clean: string,
  side: 'L' | 'R',
): HumanoidBoneSlot | null {
  const fingerMap: Array<{ key: string; re: RegExp }> = [
    { key: 'Thumb', re: /thumb|polegar|handthumb/i },
    { key: 'Index', re: /index|indicador|handindex/i },
    { key: 'Middle', re: /middle|medio|handmiddle/i },
    { key: 'Ring', re: /ring|anelar|handring/i },
    { key: 'Pinky', re: /pinky|little|minimo|handpinky/i },
  ];
  const f = fingerMap.find((x) => x.re.test(clean));
  if (!f) return null;
  if (/twist|ik|end|nub|leaf|tip/i.test(clean) && !/03|3$/.test(clean)) return null;

  let phalanx: 'Proximal' | 'Intermediate' | 'Distal' | null = null;
  if (/proximal|metacarpal|(?:\b|_)0?1(?:\b|_)|1$/.test(clean)) phalanx = 'Proximal';
  else if (/intermediate|middle_phalanx|(?:\b|_)0?2(?:\b|_)|2$/.test(clean)) phalanx = 'Intermediate';
  else if (/distal|(?:\b|_)0?3(?:\b|_)|3$/.test(clean)) phalanx = 'Distal';

  if (!phalanx) return null;
  const prefix = side === 'L' ? 'left' : 'right';
  return `${prefix}${f.key}${phalanx}` as HumanoidBoneSlot;
}

export function detectHumanoidProfileName(bones: BoneData[]): string {
  const joined = bones.map((b) => b.name).join(' ');
  if (/mixamorig/i.test(joined)) return 'Mixamo';
  if (/J_Bip_/i.test(joined)) return 'VRM';
  if (/(?:thigh_l|calf_l|pelvis|upperarm_l)/i.test(joined)) return 'Unreal Mannequin';
  if (bones.some((b) => b.name === 'upper_arm.L' || b.name === 'forearm.L')) return 'PRISM Humanoid';
  if (/Bip01/i.test(joined)) return '3ds Max Biped';
  return 'Humanoid Auto';
}

export function autoMapHumanoidBones(bones: BoneData[]): Partial<Record<HumanoidBoneSlot, ID>> {
  const map: Partial<Record<HumanoidBoneSlot, ID>> = {};
  const usedBoneIds = new Set<ID>();
  const assign = (slot: HumanoidBoneSlot, b: BoneData | undefined) => {
    if (!b || map[slot] || usedBoneIds.has(b.id)) return;
    map[slot] = b.id;
    usedBoneIds.add(b.id);
  };

  // Exclude IK helper bones from automatic physical bone mapping
  const realBones = bones.filter((b) => !/^ik_|_ik$|helper|target|pole|socket/i.test(b.name));

  // Pass 1: exact & canonical name matching
  const spineCandidates: BoneData[] = [];
  const neckCandidates: BoneData[] = [];

  for (const b of realBones) {
    const { clean, side } = normalizeBoneNameForMatch(b.name);
    if (!clean) continue;
    if (/twist|leaf|end|nub/i.test(clean) && !/hand|foot|toe|head/i.test(clean)) continue;

    if (!side) {
      if (clean === 'hips' || clean === 'pelvis' || clean === 'hip' || clean === 'cog' || clean === 'waist') {
        assign('hips', b);
        continue;
      }
      if (clean === 'head' || clean === 'head_01' || clean === 'cabeca') {
        assign('head', b);
        continue;
      }
      if (clean === 'jaw' || clean === 'mandibula') {
        assign('jaw', b);
        continue;
      }
      if (clean === 'upperchest' || clean === 'upper_chest' || clean === 'spine_03' || clean === 'spine2') {
        assign('upperChest', b);
        continue;
      }
      if (clean === 'chest' || clean === 'torso' || clean === 'upper_body' || clean === 'spine_02' || clean === 'spine1') {
        assign('chest', b);
        continue;
      }
      if (clean.startsWith('spine') || clean.startsWith('abdomen') || clean === 'back' || clean === 'coluna') {
        spineCandidates.push(b);
        continue;
      }
      if (clean.startsWith('neck') || clean === 'pescoco') {
        neckCandidates.push(b);
        continue;
      }
    } else {
      const p = side === 'L' ? 'left' : 'right';
      const fingerSlot = matchFingerSlot(clean, side);
      if (fingerSlot) {
        assign(fingerSlot, b);
        continue;
      }

      if (clean === 'eye') {
        assign(`${p}Eye` as HumanoidBoneSlot, b);
      } else if (clean === 'shoulder' || clean === 'clavicle' || clean === 'collar' || clean === 'ombro') {
        assign(`${p}Shoulder` as HumanoidBoneSlot, b);
      } else if (
        clean === 'upper_arm' || clean === 'upperarm' || clean === 'arm' ||
        clean === 'uparm' || clean === 'shoulder_arm' || clean === 'braco'
      ) {
        assign(`${p}UpperArm` as HumanoidBoneSlot, b);
      } else if (
        clean === 'forearm' || clean === 'lowerarm' || clean === 'lower_arm' ||
        clean === 'elbow' || clean === 'antebraco'
      ) {
        assign(`${p}LowerArm` as HumanoidBoneSlot, b);
      } else if (clean === 'hand' || clean === 'wrist' || clean === 'mao') {
        assign(`${p}Hand` as HumanoidBoneSlot, b);
      } else if (
        clean === 'thigh' || clean === 'upleg' || clean === 'upperleg' ||
        clean === 'upper_leg' || clean === 'hip_leg' || clean === 'coxa'
      ) {
        assign(`${p}UpperLeg` as HumanoidBoneSlot, b);
      } else if (
        clean === 'shin' || clean === 'calf' || clean === 'leg' ||
        clean === 'lowerleg' || clean === 'lower_leg' || clean === 'knee' || clean === 'canela'
      ) {
        assign(`${p}LowerLeg` as HumanoidBoneSlot, b);
      } else if (clean === 'foot' || clean === 'ankle' || clean === 'pe') {
        assign(`${p}Foot` as HumanoidBoneSlot, b);
      } else if (clean === 'toe' || clean === 'toes' || clean === 'ball' || clean === 'toebase') {
        assign(`${p}Toes` as HumanoidBoneSlot, b);
      }
    }
  }

  // Resolve spine chain in vertical Y order
  if (spineCandidates.length) {
    spineCandidates.sort((a, b) => a.head[1] - b.head[1]);
    assign('spine', spineCandidates[0]);
    if (!map.chest && spineCandidates.length >= 2) {
      assign('chest', spineCandidates[1]);
    }
    if (!map.upperChest && spineCandidates.length >= 3) {
      assign('upperChest', spineCandidates[spineCandidates.length - 1]);
    }
  }
  if (neckCandidates.length) {
    neckCandidates.sort((a, b) => a.head[1] - b.head[1]);
    assign('neck', neckCandidates[0]);
  }

  // Pass 2: Fallback structural check for spine/hips if root was named pelvis/center
  if (!map.hips) {
    const centerFallback = realBones.find((b) => {
      const n = b.name.toLowerCase();
      return (n.includes('hip') || n.includes('pelv') || n === 'center') && !/left|right|\.l|\.r|_l$|_r$/i.test(n);
    });
    assign('hips', centerFallback);
  }
  if (!map.chest && map.spine) {
    const childOfSpine = realBones.find((b) => b.parentId === map.spine && !usedBoneIds.has(b.id) && b.head[1] >= (bones.find((x) => x.id === map.spine)?.head[1] ?? 0));
    if (childOfSpine && childOfSpine.id !== map.neck && childOfSpine.id !== map.head) {
      assign('chest', childOfSpine);
    }
  }

  return map;
}

export function validateHumanoidAvatar(
  bones: BoneData[],
  boneMap: Partial<Record<HumanoidBoneSlot, ID>>,
): { validated: boolean; missingRequired: HumanoidBoneSlot[]; hipsHeight: number; skeletonHeight: number } {
  const validIds = new Set(bones.map((b) => b.id));
  const cleanMap: Partial<Record<HumanoidBoneSlot, ID>> = {};
  for (const [slot, id] of Object.entries(boneMap) as Array<[HumanoidBoneSlot, ID]>) {
    if (id && validIds.has(id)) cleanMap[slot] = id;
  }
  const missingRequired: HumanoidBoneSlot[] = [];
  for (const req of HUMANOID_REQUIRED_SLOTS) {
    if (!cleanMap[req]) missingRequired.push(req);
  }
  let minY = Infinity;
  let maxY = -Infinity;
  for (const b of bones) {
    minY = Math.min(minY, b.head[1], b.tail[1]);
    maxY = Math.max(maxY, b.head[1], b.tail[1]);
  }
  const skeletonHeight = Number.isFinite(maxY - minY) ? Math.max(0.1, maxY - minY) : 1.75;
  const hipsBone = cleanMap.hips ? bones.find((b) => b.id === cleanMap.hips) : null;
  const hipsHeight = hipsBone ? Math.max(0.1, hipsBone.head[1] - (Number.isFinite(minY) ? minY : 0)) : skeletonHeight * 0.52;
  return {
    validated: missingRequired.length === 0,
    missingRequired,
    hipsHeight,
    skeletonHeight,
  };
}

export function autoBuildHumanoidAvatar(armature: ArmatureData): HumanoidAvatarData {
  const boneMap = autoMapHumanoidBones(armature.bones);
  const val = validateHumanoidAvatar(armature.bones, boneMap);
  return {
    enabled: val.validated || Object.keys(boneMap).length >= 6,
    profileName: detectHumanoidProfileName(armature.bones),
    boneMap,
    hipsHeight: val.hipsHeight,
    skeletonHeight: val.skeletonHeight,
    muscleLimits: true,
    twistWeight: 0.5,
    validated: val.validated,
    missingRequired: val.missingRequired,
  };
}

export function ensureHumanoidAvatar(armature: ArmatureData): HumanoidAvatarData {
  if (armature.avatar) {
    const val = validateHumanoidAvatar(armature.bones, armature.avatar.boneMap);
    return {
      ...armature.avatar,
      hipsHeight: val.hipsHeight,
      skeletonHeight: val.skeletonHeight,
      validated: val.validated,
      missingRequired: val.missingRequired,
    };
  }
  return autoBuildHumanoidAvatar(armature);
}

export function createDefaultTwoBoneIKFromAvatar(
  avatar: HumanoidAvatarData,
  bones: BoneData[],
  preset: 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg',
): TwoBoneIKConstraintData | null {
  const byId = new Map(bones.map((b) => [b.id, b]));
  const slotTriple: Record<typeof preset, [HumanoidBoneSlot, HumanoidBoneSlot, HumanoidBoneSlot, string]> = {
    leftArm: ['leftUpperArm', 'leftLowerArm', 'leftHand', 'Mão Esquerda IK'],
    rightArm: ['rightUpperArm', 'rightLowerArm', 'rightHand', 'Mão Direita IK'],
    leftLeg: ['leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'Pé Esquerdo IK'],
    rightLeg: ['rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'Pé Direito IK'],
  };
  const [rootSlot, midSlot, tipSlot, label] = slotTriple[preset];
  const rootBoneId = avatar.boneMap[rootSlot] ?? null;
  const midBoneId = avatar.boneMap[midSlot] ?? null;
  const tipBoneId = avatar.boneMap[tipSlot] ?? null;
  if (!rootBoneId || !midBoneId || !tipBoneId) return null;

  const midBone = byId.get(midBoneId);
  const tipBone = byId.get(tipBoneId);
  const targetPos: Vec3 = tipBone ? [...tipBone.head] : [0, 1, 0];
  const isLeg = preset === 'leftLeg' || preset === 'rightLeg';
  const hintPos: Vec3 = midBone
    ? [midBone.head[0], midBone.head[1], midBone.head[2] + (isLeg ? 0.55 : -0.55)]
    : [0, 1, isLeg ? 0.5 : -0.5];

  return {
    id: `ik_${preset}`,
    name: label,
    enabled: false,
    limbPreset: preset,
    rootBoneId,
    midBoneId,
    tipBoneId,
    targetObjectId: null,
    targetPos,
    targetRot: [0, 0, 0],
    matchTargetRotation: false,
    hintObjectId: null,
    hintPos,
    weight: 1,
    hintWeight: 0.75,
    maintainLength: true,
  };
}

export function createDefaultAnimationRigging(armature?: ArmatureData): AnimationRiggingData {
  const twoBoneIK: TwoBoneIKConstraintData[] = [];
  if (armature) {
    const avatar = ensureHumanoidAvatar(armature);
    for (const preset of ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as const) {
      const ikPreset =
        preset === 'leftHand' ? 'leftArm' :
        preset === 'rightHand' ? 'rightArm' :
        preset === 'leftFoot' ? 'leftLeg' : 'rightLeg';
      const item = createDefaultTwoBoneIKFromAvatar(avatar, armature.bones, ikPreset);
      if (item) twoBoneIK.push(item);
    }
  }
  return {
    enabled: true,
    rootMotion: {
      enabled: false,
      applyPositionXZ: true,
      applyPositionY: false,
      applyRotationY: true,
      rootBoneSlot: 'hips',
      bakeIntoPose: true,
    },
    footGrounding: {
      enabled: false,
      weight: 1,
      footOffset: 0.03,
      rayDistance: 0.9,
      maxStepHeight: 0.45,
      alignToNormal: true,
      pelvisDropWeight: 0.85,
    },
    lookAt: {
      enabled: false,
      weight: 1,
      bodyWeight: 0.35,
      headWeight: 0.85,
      eyesWeight: 0.9,
      clampWeight: 0.65,
      targetObjectId: null,
      targetPos: [0, 1.65, 2],
    },
    twoBoneIK,
    aimConstraints: [],
    fingerRig: {
      left: { enabled: false, thumbCurl: 0, indexCurl: 0, middleCurl: 0, ringCurl: 0, pinkyCurl: 0, spread: 0 },
      right: { enabled: false, thumbCurl: 0, indexCurl: 0, middleCurl: 0, ringCurl: 0, pinkyCurl: 0, spread: 0 },
    },
    bodyControls: {
      enabled: false,
      pelvisOffset: [0, 0, 0],
      spineBend: [0, 0, 0],
      chestBend: [0, 0, 0],
      headBend: [0, 0, 0],
    },
  };
}

export function createDefaultAnimatorController(defaultActionId: ID | null = null): AnimatorControllerData {
  return {
    enabled: false,
    autoFeedMovementParams: true,
    parameters: [
      { id: 'prm_speed', name: 'Speed', type: 'float', defaultValue: 0 },
      { id: 'prm_grounded', name: 'Grounded', type: 'bool', defaultValue: true },
      { id: 'prm_jump', name: 'Jump', type: 'trigger', defaultValue: false },
    ],
    blendTrees: [],
    layers: [
      {
        id: 'layer_base',
        name: 'Base Layer',
        weight: 1,
        blendingMode: 'override',
        mask: 'full_body',
        states: [
          {
            id: 'st_idle',
            name: 'Idle',
            motionType: 'clip',
            actionId: defaultActionId,
            blendTreeId: null,
            speed: 1,
            loop: true,
            mirror: false,
            isDefault: true,
            x: 120,
            y: 120,
          },
        ],
        transitions: [],
      },
    ],
  };
}

/**
 * Resolves the set of bone IDs affected by a Mecanim Avatar Mask preset.
 * Returns null if 'full_body' (all bones allowed).
 */
export function resolveAvatarMaskBoneIds(
  armature: ArmatureData,
  mask: AvatarMaskPreset,
  customBoneIds?: ID[],
): Set<ID> | null {
  if (mask === 'full_body') return null;
  if (mask === 'custom') return new Set(customBoneIds ?? []);

  const avatar = ensureHumanoidAvatar(armature);
  const bySlot = avatar.boneMap;
  const result = new Set<ID>();

  const addSlots = (slots: HumanoidBoneSlot[]) => {
    for (const s of slots) {
      const id = bySlot[s];
      if (id) result.add(id);
    }
  };
  const addSubtree = (rootBoneId: ID | undefined) => {
    if (!rootBoneId) return;
    result.add(rootBoneId);
    const queue = [rootBoneId];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const b of armature.bones) {
        if (b.parentId === cur && !result.has(b.id)) {
          result.add(b.id);
          queue.push(b.id);
        }
      }
    }
  };

  if (mask === 'upper_body') {
    addSubtree(bySlot.spine ?? bySlot.chest);
    return result;
  }
  if (mask === 'lower_body') {
    addSlots(['hips']);
    addSubtree(bySlot.leftUpperLeg);
    addSubtree(bySlot.rightUpperLeg);
    return result;
  }
  if (mask === 'left_arm') {
    addSlots(['leftShoulder']);
    addSubtree(bySlot.leftUpperArm);
    return result;
  }
  if (mask === 'right_arm') {
    addSlots(['rightShoulder']);
    addSubtree(bySlot.rightUpperArm);
    return result;
  }
  if (mask === 'hands_only') {
    addSubtree(bySlot.leftHand);
    addSubtree(bySlot.rightHand);
    return result;
  }
  if (mask === 'head_only') {
    addSubtree(bySlot.neck ?? bySlot.head);
    return result;
  }
  return null;
}

export function clampBonePoseToMuscleLimits(
  armature: ArmatureData,
  boneId: ID,
  euler: Vec3,
): Vec3 {
  const avatar = armature.avatar;
  if (!avatar?.muscleLimits) return euler;
  for (const [slot, mappedId] of Object.entries(avatar.boneMap) as Array<[HumanoidBoneSlot, ID]>) {
    if (mappedId !== boneId) continue;
    const spec = HUMANOID_SLOT_MAP.get(slot);
    if (!spec?.muscleRange) return euler;
    const [minX, maxX, minY, maxY, minZ, maxZ] = spec.muscleRange;
    return [
      Math.max(minX, Math.min(maxX, euler[0])),
      Math.max(minY, Math.min(maxY, euler[1])),
      Math.max(minZ, Math.min(maxZ, euler[2])),
    ];
  }
  return euler;
}
