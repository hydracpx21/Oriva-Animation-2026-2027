import * as THREE from 'three';
import type { ArmatureData, ExpressionWeights, MeshData, Vec3 } from '../../types';
import { applyExpressions, computeSkinWeights, type SkinWeights } from '../rig/humanoid';
import { getVertex } from '../geometry/meshData';

const ACCENT = 0x8b7cff;
const BONE_COLOR = 0x7f8ca6;

export interface BoneRT {
  data: ArmatureData['bones'][number];
  obj: THREE.Object3D;
  length: number;
  restQuat: THREE.Quaternion;
  restLocalPos: THREE.Vector3;
  restLocalQuat: THREE.Quaternion;
  restLocalScale: THREE.Vector3;
  restWorldInv: THREE.Matrix4;
}

export interface SkinRT {
  weights: SkinWeights;
  source: MeshData;
  sig: string;
  exprPositions: Float32Array | null;
  exprSig: string;
}

const boneDirection = (head: Vec3, tail: Vec3) => {
  const d = new THREE.Vector3(tail[0] - head[0], tail[1] - head[1], tail[2] - head[2]);
  const length = d.length() || 0.001;
  d.normalize();
  return { dir: d, length };
};

export class ArmatureRuntime {
  group: THREE.Group;
  bones = new Map<string, BoneRT>();
  lines: THREE.LineSegments;
  joints: THREE.Points;
  selectedLine: THREE.Line;
  selectedBoneId: string | null = null;
  sig = '';

  constructor(group: THREE.Group) {
    this.group = group;
    this.lines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: BONE_COLOR, transparent: true, opacity: 0.9, depthTest: false }),
    );
    this.lines.userData.helper = true;
    this.lines.renderOrder = 10;
    this.joints = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({ color: ACCENT, size: 0.035, sizeAttenuation: true, depthTest: false }),
    );
    this.joints.userData.helper = true;
    this.joints.renderOrder = 11;
    this.selectedLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: ACCENT, depthTest: false }),
    );
    this.selectedLine.userData.helper = true;
    this.selectedLine.renderOrder = 12;
    this.selectedLine.visible = false;
    group.add(this.lines, this.joints, this.selectedLine);
  }

  build(data: ArmatureData) {
    for (const b of this.bones.values()) b.obj.removeFromParent();
    this.bones.clear();
    const byId = new Map(data.bones.map((b) => [b.id, b]));
    const restQuat = new Map<string, THREE.Quaternion>();
    for (const b of data.bones) {
      const { dir } = boneDirection(b.head, b.tail);
      restQuat.set(b.id, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    }
    const ordered = [...data.bones].sort((a, b) => {
      const depth = (x: typeof a): number => {
        let d = 0; let cur: string | null = x.parentId;
        while (cur) { d++; cur = byId.get(cur)?.parentId ?? null; }
        return d;
      };
      return depth(a) - depth(b);
    });
    for (const b of ordered) {
      const parent = b.parentId ? this.bones.get(b.parentId) : null;
      const q = restQuat.get(b.id)!;
      const { length } = boneDirection(b.head, b.tail);
      const obj = new THREE.Object3D();
      obj.name = b.name;
      obj.userData.boneId = b.id;
      if (b.restLocalPos && b.restLocalQuat) {
        obj.position.set(b.restLocalPos[0], b.restLocalPos[1], b.restLocalPos[2]);
        obj.quaternion.set(b.restLocalQuat[0], b.restLocalQuat[1], b.restLocalQuat[2], b.restLocalQuat[3]);
        if (parent) parent.obj.add(obj);
        else this.group.add(obj);
      } else if (parent) {
        const inv = parent.restQuat.clone().invert();
        const offset = new THREE.Vector3(
          b.head[0] - parent.data.head[0], b.head[1] - parent.data.head[1], b.head[2] - parent.data.head[2],
        ).applyQuaternion(inv);
        obj.position.copy(offset);
        obj.quaternion.copy(inv.clone().multiply(q));
        parent.obj.add(obj);
      } else {
        obj.position.set(b.head[0], b.head[1], b.head[2]);
        obj.quaternion.copy(q);
        this.group.add(obj);
      }
      if (b.restLocalScale) {
        obj.scale.set(b.restLocalScale[0], b.restLocalScale[1], b.restLocalScale[2]);
      }
      const restWorld = b.restWorldInv && b.restWorldInv.length === 16
        ? null
        : new THREE.Matrix4().compose(
            new THREE.Vector3(b.head[0], b.head[1], b.head[2]), q, new THREE.Vector3(1, 1, 1),
          );
      this.bones.set(b.id, {
        data: b,
        obj,
        length,
        restQuat: q,
        restLocalPos: obj.position.clone(),
        restLocalQuat: obj.quaternion.clone(),
        restLocalScale: obj.scale.clone(),
        restWorldInv: b.restWorldInv && b.restWorldInv.length === 16
          ? new THREE.Matrix4().fromArray(b.restWorldInv)
          : restWorld!.clone().invert(),
      });
    }
    const linePos = new Float32Array(data.bones.length * 6);
    this.lines.geometry.dispose();
    this.lines.geometry = new THREE.BufferGeometry();
    this.lines.geometry.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
    const jointPos = new Float32Array(data.bones.length * 3);
    this.joints.geometry.dispose();
    this.joints.geometry = new THREE.BufferGeometry();
    this.joints.geometry.setAttribute('position', new THREE.BufferAttribute(jointPos, 3));
    this.sig = JSON.stringify(data.bones);
    this.applyPose(data, null);
    this.updateVisuals();
  }

  applyPose(
    data: ArmatureData,
    overrides: Map<string, Vec3> | null,
    posOverrides?: Map<string, Vec3> | null,
    scaleOverrides?: Map<string, Vec3> | null,
  ) {
    const euler = new THREE.Euler();
    const q = new THREE.Quaternion();
    for (const [id, b] of this.bones) {
      const pose = overrides?.get(id) ?? data.pose[id] ?? [0, 0, 0];
      euler.set(pose[0], pose[1], pose[2], 'XYZ');
      q.setFromEuler(euler);
      b.obj.quaternion.copy(b.restLocalQuat).multiply(q);

      const posDelta = posOverrides?.get(id);
      if (posDelta) {
        b.obj.position.set(
          b.restLocalPos.x + posDelta[0],
          b.restLocalPos.y + posDelta[1],
          b.restLocalPos.z + posDelta[2],
        );
      } else {
        b.obj.position.copy(b.restLocalPos);
      }

      const scaleMult = scaleOverrides?.get(id);
      if (scaleMult) {
        b.obj.scale.set(
          b.restLocalScale.x * scaleMult[0],
          b.restLocalScale.y * scaleMult[1],
          b.restLocalScale.z * scaleMult[2],
        );
      } else {
        b.obj.scale.copy(b.restLocalScale);
      }
    }
    this.group.updateMatrixWorld(true);
  }

  relativeMatrices(): Map<string, THREE.Matrix4> {
    const invGroup = new THREE.Matrix4().copy(this.group.matrixWorld).invert();
    const map = new Map<string, THREE.Matrix4>();
    for (const [id, b] of this.bones) {
      const m = new THREE.Matrix4().multiplyMatrices(invGroup, b.obj.matrixWorld);
      map.set(id, m);
    }
    return map;
  }

  updateVisuals() {
    const rel = this.relativeMatrices();
    const lineAttr = this.lines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const jointAttr = this.joints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const head = new THREE.Vector3();
    const tail = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    let i = 0;
    for (const [id, b] of this.bones) {
      const m = rel.get(id)!;
      m.decompose(head, quat, scale);
      tail.set(0, b.length, 0).applyQuaternion(quat).add(head);
      lineAttr.setXYZ(i * 2, head.x, head.y, head.z);
      lineAttr.setXYZ(i * 2 + 1, tail.x, tail.y, tail.z);
      jointAttr.setXYZ(i, head.x, head.y, head.z);
      i++;
    }
    lineAttr.needsUpdate = true;
    jointAttr.needsUpdate = true;
    this.lines.geometry.computeBoundingSphere();
    this.joints.geometry.computeBoundingSphere();
    if (this.selectedBoneId && this.bones.has(this.selectedBoneId)) {
      const b = this.bones.get(this.selectedBoneId)!;
      const m = rel.get(this.selectedBoneId)!;
      m.decompose(head, quat, scale);
      tail.set(0, b.length, 0).applyQuaternion(quat).add(head);
      this.selectedLine.geometry.dispose();
      this.selectedLine.geometry = new THREE.BufferGeometry().setFromPoints([head.clone(), tail.clone()]);
      this.selectedLine.visible = true;
    } else {
      this.selectedLine.visible = false;
    }
  }

  boneWorldSegment(id: string): [THREE.Vector3, THREE.Vector3] | null {
    const b = this.bones.get(id);
    if (!b) return null;
    const head = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    b.obj.matrixWorld.decompose(head, quat, scale);
    const tail = new THREE.Vector3(0, b.length, 0).applyQuaternion(quat).add(head);
    return [head, tail];
  }

  dispose() {
    this.lines.geometry.dispose();
    this.joints.geometry.dispose();
    this.selectedLine.geometry.dispose();
    this.lines.removeFromParent();
    this.joints.removeFromParent();
    this.selectedLine.removeFromParent();
  }
}

export function buildSkin(mesh: MeshData, armature: ArmatureData, influences: number): SkinRT {
  const vCount = Math.floor(mesh.positions.length / 3);
  if (
    mesh.skinBoneIds?.length &&
    mesh.skinIndices &&
    mesh.skinWeights &&
    mesh.skinIndices.length === vCount * 4 &&
    mesh.skinWeights.length === vCount * 4
  ) {
    const indices: number[][] = [];
    const weights: number[][] = [];
    for (let v = 0; v < vCount; v++) {
      const vi: number[] = [];
      const vw: number[] = [];
      for (let k = 0; k < 4; k++) {
        const bi = mesh.skinIndices[v * 4 + k];
        const bw = mesh.skinWeights[v * 4 + k];
        if (bw > 1e-5 && bi >= 0 && bi < mesh.skinBoneIds.length) {
          vi.push(bi);
          vw.push(bw);
        }
      }
      const sum = vw.reduce((a, b) => a + b, 0);
      indices.push(vi);
      weights.push(sum > 0 ? vw.map((w) => w / sum) : vw);
    }
    return {
      weights: { boneIds: [...mesh.skinBoneIds], indices, weights, restWorld: [] },
      source: mesh,
      sig: '',
      exprPositions: null,
      exprSig: '',
    };
  }
  return {
    weights: computeSkinWeights(mesh, armature, influences),
    source: mesh,
    sig: '',
    exprPositions: null,
    exprSig: '',
  };
}

const DEFAULT_EXPR: ExpressionWeights = {
  smile: 0, frown: 0, blink: 0, jawOpen: 0, browRaise: 0, squint: 0,
};

export function deformSkin(
  skin: SkinRT,
  arm: ArmatureRuntime,
  expressions: Partial<ExpressionWeights> | null | undefined,
  rel: Map<string, THREE.Matrix4>,
  target: THREE.BufferAttribute,
  poseSig: string,
  meshToArm?: THREE.Matrix4 | null,
): boolean {
  const expr = { ...DEFAULT_EXPR, ...(expressions ?? {}) };
  const exprSig = JSON.stringify(expr);
  if (!skin.exprPositions || skin.exprSig !== exprSig) {
    const hasActiveExpr = Object.values(expr).some((v) => Math.abs(v) > 1e-4);
    skin.exprPositions = hasActiveExpr
      ? new Float32Array(applyExpressions(skin.source, expr).positions)
      : new Float32Array(skin.source.positions);
    skin.exprSig = exprSig;
  }
  if (skin.sig === poseSig) return false;
  skin.sig = poseSig;

  const armToMesh = meshToArm ? meshToArm.clone().invert() : null;
  const mats = new Map<string, THREE.Matrix4>();
  for (const boneId of skin.weights.boneIds) {
    const rt = arm.bones.get(boneId);
    if (!rt) continue;
    const relM = rel.get(boneId)!;
    const boneDelta = new THREE.Matrix4().multiplyMatrices(relM, rt.restWorldInv);
    if (meshToArm && armToMesh) {
      mats.set(boneId, armToMesh.clone().multiply(boneDelta).multiply(meshToArm));
    } else {
      mats.set(boneId, boneDelta);
    }
  }
  const src = skin.exprPositions;
  const count = Math.min(Math.floor(src.length / 3), target.count);
  const out = target.array as Float32Array;
  for (let v = 0; v < count; v++) {
    const x = src[v * 3], y = src[v * 3 + 1], z = src[v * 3 + 2];
    const ids = skin.weights.indices[v];
    const ws = skin.weights.weights[v];
    if (!ids?.length) {
      out[v * 3] = x; out[v * 3 + 1] = y; out[v * 3 + 2] = z;
      continue;
    }
    let ox = 0, oy = 0, oz = 0;
    let applied = 0;
    for (let k = 0; k < ids.length; k++) {
      const m = mats.get(skin.weights.boneIds[ids[k]]);
      if (!m) continue;
      const e = m.elements;
      const w = ws[k];
      ox += (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
      oy += (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
      oz += (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
      applied += w;
    }
    if (applied > 1e-5) {
      out[v * 3] = ox; out[v * 3 + 1] = oy; out[v * 3 + 2] = oz;
    } else {
      out[v * 3] = x; out[v * 3 + 1] = y; out[v * 3 + 2] = z;
    }
  }
  target.needsUpdate = true;
  return true;
}

export { getVertex };
