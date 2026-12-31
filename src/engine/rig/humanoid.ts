import * as THREE from 'three';
import type { ArmatureData, BoneData, ExpressionWeights, MeshData, SkinBinding, Vec3 } from '../../types';
import {
  capsule, cube, cylinder, mergeMeshes, transformMesh, uvSphere, weld, getVertex,
} from '../geometry/meshData';
import { autoBuildHumanoidAvatar, createDefaultAnimationRigging } from './humanoidAvatar';

const SIDES = ['L', 'R'] as const;
type Side = (typeof SIDES)[number];

interface BoneSpec {
  name: string;
  parent: string | null;
  head: Vec3;
  tail: Vec3;
}

const mirror = (p: Vec3, side: Side): Vec3 => (side === 'L' ? [p[0], p[1], p[2]] : [-p[0], p[1], p[2]]);

function coreSpecs(): BoneSpec[] {
  return [
    { name: 'root', parent: null, head: [0, 0, 0], tail: [0, 0.12, 0] },
    { name: 'hips', parent: 'root', head: [0, 0.92, 0], tail: [0, 1.02, 0] },
    { name: 'spine', parent: 'hips', head: [0, 1.02, 0], tail: [0, 1.18, 0] },
    { name: 'chest', parent: 'spine', head: [0, 1.18, 0], tail: [0, 1.40, 0] },
    { name: 'neck', parent: 'chest', head: [0, 1.40, 0], tail: [0, 1.50, 0] },
    { name: 'head', parent: 'neck', head: [0, 1.50, 0], tail: [0, 1.75, 0] },
  ];
}

const ARM: Record<string, Vec3> = {
  shoulder: [0.045, 1.39, 0],
  upper: [0.20, 1.40, 0],
  elbow: [0.30, 1.10, 0.01],
  wrist: [0.37, 0.84, 0.02],
  handEnd: [0.39, 0.72, 0.02],
};

const LEG: Record<string, Vec3> = {
  hip: [0.10, 0.92, 0],
  knee: [0.105, 0.52, 0.01],
  ankle: [0.105, 0.10, 0.01],
  toe: [0.105, 0.03, 0.14],
  toeEnd: [0.105, 0.03, 0.22],
};

const FINGERS: Record<string, Vec3[]> = {
  thumb: [[0.345, 0.78, 0.05], [0.33, 0.755, 0.075], [0.322, 0.738, 0.09], [0.318, 0.725, 0.1]],
  index: [[0.355, 0.735, 0.035], [0.355, 0.70, 0.04], [0.355, 0.675, 0.04], [0.355, 0.655, 0.04]],
  middle: [[0.378, 0.73, 0.04], [0.378, 0.692, 0.045], [0.378, 0.665, 0.045], [0.378, 0.645, 0.045]],
  ring: [[0.401, 0.735, 0.035], [0.401, 0.70, 0.04], [0.401, 0.675, 0.04], [0.401, 0.655, 0.04]],
  pinky: [[0.424, 0.745, 0.025], [0.424, 0.715, 0.03], [0.424, 0.695, 0.03], [0.424, 0.68, 0.03]],
};

const FINGER_LABELS: Record<string, string> = {
  thumb: 'Polegar', index: 'Indicador', middle: 'Médio', ring: 'Anelar', pinky: 'Mínimo',
};

export function boneId(name: string): string {
  return `bone_${name.replace(/\./g, '_')}`;
}

export function humanoidBoneSpecs(): BoneSpec[] {
  const specs: BoneSpec[] = coreSpecs();
  for (const side of SIDES) {
    specs.push(
      { name: `shoulder.${side}`, parent: 'chest', head: mirror(ARM.shoulder, side), tail: mirror(ARM.upper, side) },
      { name: `upper_arm.${side}`, parent: `shoulder.${side}`, head: mirror(ARM.upper, side), tail: mirror(ARM.elbow, side) },
      { name: `forearm.${side}`, parent: `upper_arm.${side}`, head: mirror(ARM.elbow, side), tail: mirror(ARM.wrist, side) },
      { name: `hand.${side}`, parent: `forearm.${side}`, head: mirror(ARM.wrist, side), tail: mirror(ARM.handEnd, side) },
    );
    for (const [finger, pts] of Object.entries(FINGERS)) {
      for (let i = 0; i < 3; i++) {
        specs.push({
          name: `${finger}.0${i + 1}.${side}`,
          parent: i === 0 ? `hand.${side}` : `${finger}.0${i}.${side}`,
          head: mirror(pts[i], side),
          tail: mirror(pts[i + 1], side),
        });
      }
    }
    specs.push(
      { name: `thigh.${side}`, parent: 'hips', head: mirror(LEG.hip, side), tail: mirror(LEG.knee, side) },
      { name: `shin.${side}`, parent: `thigh.${side}`, head: mirror(LEG.knee, side), tail: mirror(LEG.ankle, side) },
      { name: `foot.${side}`, parent: `shin.${side}`, head: mirror(LEG.ankle, side), tail: mirror(LEG.toe, side) },
      { name: `toe.${side}`, parent: `foot.${side}`, head: mirror(LEG.toe, side), tail: mirror(LEG.toeEnd, side) },
    );
  }
  return specs;
}

export const MANNEQUIN_HEIGHT_METERS = 1.85;
const MANNEQUIN_SCALE = MANNEQUIN_HEIGHT_METERS / 1.75;
const scaleV = (p: Vec3, s = MANNEQUIN_SCALE): Vec3 => [p[0] * s, p[1] * s, p[2] * s];

export function createHumanoidArmature(): ArmatureData {
  const bones: BoneData[] = humanoidBoneSpecs().map((s) => ({
    id: boneId(s.name),
    name: s.name,
    parentId: s.parent ? boneId(s.parent) : null,
    head: scaleV(s.head),
    tail: scaleV(s.tail),
    rest: [0, 0, 0],
  }));
  const arm: ArmatureData = { bones, pose: {}, display: 'octahedral' };
  arm.avatar = autoBuildHumanoidAvatar(arm);
  arm.rigging = createDefaultAnimationRigging(arm);
  return arm;
}

export function boneLabel(name: string): string {
  const cleaned = name
    .replace(/^(SK_|SKM_|Armature\||Root\||mixamorig\d*[:_])/i, '')
    .trim();
  const isLeft = /(\.L|_l)$/i.test(cleaned) || /^Left/i.test(cleaned);
  const isRight = /(\.R|_r)$/i.test(cleaned) || /^Right/i.test(cleaned);
  const side = isLeft ? 'E' : isRight ? 'D' : '';
  const base = cleaned
    .replace(/\.(L|R)$/i, '')
    .replace(/_(l|r)$/i, '')
    .replace(/^(Left|Right)/i, '')
    .toLowerCase();

  const core: Record<string, string> = {
    root: 'Raiz',
    hips: 'Quadril',
    pelvis: 'Pélvis',
    spine: 'Coluna',
    spine_01: 'Coluna 01',
    spine_02: 'Coluna 02',
    spine_03: 'Coluna 03',
    spine_04: 'Coluna 04',
    spine_05: 'Coluna 05',
    spine1: 'Coluna 01',
    spine2: 'Coluna 02',
    chest: 'Peito',
    neck: 'Pescoço',
    neck_01: 'Pescoço 01',
    neck_02: 'Pescoço 02',
    head: 'Cabeça',
    jaw: 'Mandíbula',
    eye: 'Olho',
    shoulder: 'Ombro',
    clavicle: 'Clavícula',
    upper_arm: 'Braço',
    upperarm: 'Braço',
    arm: 'Braço',
    forearm: 'Antebraço',
    lowerarm: 'Antebraço',
    hand: 'Mão',
    thigh: 'Coxa',
    upleg: 'Coxa',
    shin: 'Canela',
    calf: 'Panturrilha',
    leg: 'Canela',
    foot: 'Pé',
    toe: 'Dedo do pé',
    ball: 'Ponta do pé',
    toebase: 'Ponta do pé',
    ik_foot_root: 'IK Pé Raiz',
    ik_hand_root: 'IK Mão Raiz',
    ik_hand_gun: 'IK Arma',
    ik_foot: 'IK Pé',
    ik_hand: 'IK Mão',
  };
  if (core[base]) return `${core[base]}${side ? ' ' + side : ''}`;

  const twist = base.match(/^(upperarm|lowerarm|thigh|calf)_twist_(\d+)$/);
  if (twist) {
    const partLabel: Record<string, string> = {
      upperarm: 'Braço',
      lowerarm: 'Antebraço',
      thigh: 'Coxa',
      calf: 'Panturrilha',
    };
    return `Torção ${partLabel[twist[1]] ?? twist[1]} ${twist[2]}${side ? ' ' + side : ''}`;
  }

  const fingerDot = base.match(/^(\w+)\.(\d+)$/);
  if (fingerDot && FINGER_LABELS[fingerDot[1]]) {
    return `${FINGER_LABELS[fingerDot[1]]} ${fingerDot[2]}${side ? ' ' + side : ''}`;
  }
  const fingerUe = base.match(/^(thumb|index|middle|ring|pinky)(?:_metacarpal)?_(\d+)$/);
  if (fingerUe && FINGER_LABELS[fingerUe[1]]) {
    return `${FINGER_LABELS[fingerUe[1]]} ${fingerUe[2]}${side ? ' ' + side : ''}`;
  }
  return name;
}

/* ------------------------------------------------------------------ */
/* Mannequin mesh                                                      */
/* ------------------------------------------------------------------ */

function eulerForDirection(from: Vec3, to: Vec3): Vec3 {
  const dir = new THREE.Vector3(to[0] - from[0], to[1] - from[1], to[2] - from[2]).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return [e.x, e.y, e.z];
}

function limb(from: Vec3, to: Vec3, radius: number, radial = 12): { mesh: MeshData; pos: Vec3; rot: Vec3 } {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const mesh = cylinder(radius, radius * 0.92, len, radial, 2, true);
  return {
    mesh,
    pos: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2],
    rot: eulerForDirection(from, to),
  };
}

export function createMannequinMesh(): MeshData {
  const parts: Array<{ mesh: MeshData; pos?: Vec3; rot?: Vec3; scale?: Vec3 }> = [];

  const pelvis = uvSphere(1, 20, 12);
  parts.push({ mesh: pelvis, pos: [0, 0.95, 0], scale: [0.165, 0.13, 0.115] });

  parts.push({ mesh: cylinder(0.155, 0.145, 0.40, 22, 4, true), pos: [0, 1.20, 0], scale: [1, 1, 0.66] });
  parts.push({ mesh: uvSphere(1, 20, 12), pos: [0, 1.34, 0], scale: [0.185, 0.15, 0.115] });
  for (const side of SIDES) {
    parts.push({ mesh: uvSphere(1, 14, 10), pos: mirror([0.185, 1.39, 0], side), scale: [0.075, 0.065, 0.075] });
  }
  parts.push({ mesh: cylinder(0.046, 0.050, 0.13, 14, 2, true), pos: [0, 1.465, 0] });
  parts.push({ mesh: uvSphere(1, 28, 18), pos: [0, 1.635, 0.005], scale: [0.098, 0.115, 0.108] });

  for (const side of SIDES) {
    const shoulder = mirror(ARM.upper, side);
    const elbow = mirror(ARM.elbow, side);
    const wrist = mirror(ARM.wrist, side);
    const handEnd = mirror(ARM.handEnd, side);
    parts.push(limb(shoulder, elbow, 0.052, 12));
    parts.push({ mesh: uvSphere(1, 12, 8), pos: elbow, scale: [0.05, 0.05, 0.05] });
    parts.push(limb(elbow, wrist, 0.042, 12));
    parts.push(limb(wrist, handEnd, 0.036, 10));
    const palm = mirror([0.385, 0.79, 0.02], side);
    parts.push({ mesh: uvSphere(1, 14, 10), pos: palm, scale: [0.045, 0.062, 0.028] });

    for (const [finger, pts] of Object.entries(FINGERS)) {
      for (let i = 0; i < 3; i++) {
        const a = mirror(pts[i], side);
        const b = mirror(pts[i + 1], side);
        const r = finger === 'thumb' ? 0.014 : finger === 'pinky' ? 0.0105 : 0.012;
        parts.push(limb(a, b, r, 8));
        parts.push({ mesh: uvSphere(1, 8, 6), pos: b, scale: [r * 1.15, r * 1.15, r * 1.15] });
      }
    }

    const hip = mirror(LEG.hip, side);
    const knee = mirror(LEG.knee, side);
    const ankle = mirror(LEG.ankle, side);
    const toe = mirror(LEG.toe, side);
    parts.push(limb(hip, knee, 0.078, 14));
    parts.push({ mesh: uvSphere(1, 12, 8), pos: knee, scale: [0.062, 0.062, 0.062] });
    parts.push(limb(knee, ankle, 0.055, 12));
    parts.push({ mesh: uvSphere(1, 12, 8), pos: ankle, scale: [0.052, 0.052, 0.052] });
    parts.push({ mesh: cube(1, 1), pos: mirror([0.105, 0.03, 0.075], side), scale: [0.088, 0.06, 0.20] });
    parts.push({ mesh: cube(1, 1), pos: mirror([0.105, 0.0225, 0.185], side), scale: [0.082, 0.045, 0.07] });
  }

  const welded = weld(mergeMeshes(parts), 0.00002);
  return transformMesh(welded, [0, 0, 0], [0, 0, 0], [MANNEQUIN_SCALE, MANNEQUIN_SCALE, MANNEQUIN_SCALE]);
}

export function defaultExpressions(): ExpressionWeights {
  return { smile: 0, frown: 0, blink: 0, jawOpen: 0, browRaise: 0, squint: 0 };
}

/* ------------------------------------------------------------------ */
/* Skinning                                                            */
/* ------------------------------------------------------------------ */

export interface SkinWeights {
  boneIds: string[];
  indices: number[][];
  weights: number[][];
  restWorld: Float32Array[];
}

function segDistance(p: Vec3, a: Vec3, b: Vec3): number {
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap: Vec3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const len2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1e-6;
  const t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2));
  const q: Vec3 = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

export function computeSkinWeights(mesh: MeshData, armature: ArmatureData, influences = 4): SkinWeights {
  const deform = armature.bones.filter((b) => b.name !== 'root');
  const boneIds: string[] = [];
  const indices: number[][] = [];
  const weights: number[][] = [];
  const count = mesh.positions.length / 3;
  for (let v = 0; v < count; v++) {
    const p = getVertex(mesh, v);
    const dists = deform
      .map((b) => ({ id: b.id, d: segDistance(p, b.head, b.tail) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, influences);
    const raw = dists.map((d) => 1 / Math.pow(d.d + 0.012, 4));
    const sum = raw.reduce((a, b) => a + b, 0) || 1;
    const vi: number[] = [];
    const vw: number[] = [];
    dists.forEach((d, i) => {
      const w = raw[i] / sum;
      if (w <= 0.003) return;
      let idx = boneIds.indexOf(d.id);
      if (idx === -1) { boneIds.push(d.id); idx = boneIds.length - 1; }
      vi.push(idx);
      vw.push(w);
    });
    const norm = vw.reduce((a, b) => a + b, 0) || 1;
    indices.push(vi);
    weights.push(vw.map((x) => x / norm));
  }
  return { boneIds, indices, weights, restWorld: [] };
}

/* ------------------------------------------------------------------ */
/* Pose helpers                                                        */
/* ------------------------------------------------------------------ */

export const HAND_POSES: Record<string, Record<string, number>> = {
  relaxado: { curl: 0.28, spread: 0.06, thumb: 0.22 },
  aberta: { curl: 0.02, spread: 0.22, thumb: 0.05 },
  punho: { curl: 1.35, spread: 0.0, thumb: 0.85 },
  apontar: { index: 0.02, middle: 1.25, ring: 1.3, pinky: 1.3, thumb: 0.7 },
  segurar: { curl: 0.85, spread: 0.1, thumb: 0.65 },
};

const FINGER_NAMES = ['thumb', 'index', 'middle', 'ring', 'pinky'];

/** Applies a curl amount per finger to the pose of an armature. */
export function applyHandPose(
  armature: ArmatureData, side: Side, curls: Record<string, number>, spread = 0.1,
) {
  FINGER_NAMES.forEach((finger, fi) => {
    const curl = curls[finger] ?? 0;
    for (let seg = 1; seg <= 3; seg++) {
      const id = boneId(`${finger}.0${seg}.${side}`);
      const amount = finger === 'thumb' ? curl * 0.75 : curl;
      const bend = amount * (seg === 1 ? 0.9 : seg === 2 ? 1.05 : 0.7);
      const spreadRot = seg === 1 ? (fi - 2) * spread : 0;
      armature.pose[id] = [bend, 0, spreadRot];
    }
  });
}

export function resetPose(armature: ArmatureData) {
  armature.pose = {};
}

/* ------------------------------------------------------------------ */
/* Facial expressions                                                  */
/* ------------------------------------------------------------------ */

const HEAD_CENTER: Vec3 = [0, 1.635 * MANNEQUIN_SCALE, 0.005 * MANNEQUIN_SCALE];

export function applyExpressions(mesh: MeshData, w: ExpressionWeights): MeshData {
  const out: MeshData = { positions: [...mesh.positions], faces: mesh.faces };
  const count = mesh.positions.length / 3;
  const [hx, hy, hz] = HEAD_CENTER;
  for (let i = 0; i < count; i++) {
    const x = out.positions[i * 3];
    const y = out.positions[i * 3 + 1];
    const z = out.positions[i * 3 + 2];
    const dx = x - hx, dy = y - hy, dz = z - hz;
    if (Math.abs(dx) > 0.16 || Math.abs(dy) > 0.18 || Math.abs(dz) > 0.16) continue;
    const front = Math.max(0, dz / 0.11);
    if (front <= 0.05) continue;
    const mouthBand = dy < -0.018 && dy > -0.075 && Math.abs(dx) < 0.075;
    const eyeBand = dy > 0.008 && dy < 0.05 && Math.abs(dx) > 0.018 && Math.abs(dx) < 0.075;
    const browBand = dy >= 0.045 && dy < 0.085 && Math.abs(dx) < 0.08;
    let oy = 0, ox = 0, oz = 0;
    if (mouthBand) {
      const corner = Math.min(1, Math.abs(dx) / 0.06);
      oy += w.smile * corner * 0.022 - w.frown * corner * 0.014 - w.jawOpen * 0.035;
      oz += w.jawOpen * 0.008;
    }
    if (eyeBand) {
      const t = (dy - 0.008) / 0.042;
      oy -= w.blink * (1 - t) * 0.016;
      oy -= w.squint * 0.008;
      const cx = Math.abs(dx);
      if (w.smile > 0) oy += w.smile * Math.max(0, 1 - cx / 0.07) * 0.006;
    }
    if (browBand) {
      oy += w.browRaise * 0.018;
      oy -= w.frown * 0.008;
    }
    if (mouthBand || eyeBand || browBand) {
      out.positions[i * 3] = x + ox * front;
      out.positions[i * 3 + 1] = y + oy * front;
      out.positions[i * 3 + 2] = z + oz * front;
    }
  }
  return out;
}

export function skinBinding(armatureId: string, influences = 4): SkinBinding {
  return { armatureId, influences };
}

export const MANNEQUIN_BONE_NAMES = humanoidBoneSpecs().map((s) => s.name);
