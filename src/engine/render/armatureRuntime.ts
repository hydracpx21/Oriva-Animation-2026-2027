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
  bindInvs?: THREE.Matrix4[];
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
    if (data.bones.length > 0) {
      let avgLen = 0;
      for (const b of data.bones) {
        avgLen += Math.hypot(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]);
      }
      avgLen /= data.bones.length;
      const mat = this.joints.material as THREE.PointsMaterial;
      mat.size = Math.max(0.006, Math.min(0.14, avgLen * 0.22));
    }
    this.sig = JSON.stringify(data.bones);
    this.applyPose(data, null);
    this.updateVisuals();
  }

  private _poseEuler = new THREE.Euler();
  private _poseQuat = new THREE.Quaternion();
  private _invGroup = new THREE.Matrix4();
  private _relPool = new Map<string, THREE.Matrix4>();
  private _visHead = new THREE.Vector3();
  private _visTail = new THREE.Vector3();
  private _visQuat = new THREE.Quaternion();
  private _visScale = new THREE.Vector3();

  applyPose(
    data: ArmatureData,
    overrides: Map<string, Vec3> | null,
    posOverrides?: Map<string, Vec3> | null,
    scaleOverrides?: Map<string, Vec3> | null,
  ) {
    const euler = this._poseEuler;
    const q = this._poseQuat;
    for (const [id, b] of this.bones) {
      const pose = overrides?.get(id) ?? data.pose[id] ?? [0, 0, 0];
      const rx = Number.isFinite(pose[0]) ? pose[0] : 0;
      const ry = Number.isFinite(pose[1]) ? pose[1] : 0;
      const rz = Number.isFinite(pose[2]) ? pose[2] : 0;
      euler.set(rx, ry, rz, 'XYZ');
      q.setFromEuler(euler);
      b.obj.quaternion.copy(b.restLocalQuat).multiply(q);

      const posDelta = posOverrides?.get(id) ?? data.posePos?.[id];
      if (posDelta) {
        const px = Number.isFinite(posDelta[0]) ? posDelta[0] : 0;
        const py = Number.isFinite(posDelta[1]) ? posDelta[1] : 0;
        const pz = Number.isFinite(posDelta[2]) ? posDelta[2] : 0;
        b.obj.position.set(
          b.restLocalPos.x + px,
          b.restLocalPos.y + py,
          b.restLocalPos.z + pz,
        );
      } else {
        b.obj.position.copy(b.restLocalPos);
      }

      const scaleMult = scaleOverrides?.get(id) ?? data.poseScale?.[id];
      if (scaleMult) {
        const sx = Math.max(0.01, Math.min(20, Number.isFinite(scaleMult[0]) ? scaleMult[0] : 1));
        const sy = Math.max(0.01, Math.min(20, Number.isFinite(scaleMult[1]) ? scaleMult[1] : 1));
        const sz = Math.max(0.01, Math.min(20, Number.isFinite(scaleMult[2]) ? scaleMult[2] : 1));
        b.obj.scale.set(
          b.restLocalScale.x * sx,
          b.restLocalScale.y * sy,
          b.restLocalScale.z * sz,
        );
      } else {
        b.obj.scale.copy(b.restLocalScale);
      }
    }
    this.group.updateWorldMatrix(true, true);
  }

  relativeMatrices(): Map<string, THREE.Matrix4> {
    const det = this.group.matrixWorld.determinant();
    const hasValidInv = Math.abs(det) > 1e-8 && Number.isFinite(det);
    if (hasValidInv) this._invGroup.copy(this.group.matrixWorld).invert();
    else this._invGroup.identity();
    for (const [id, b] of this.bones) {
      let m = this._relPool.get(id);
      if (!m) {
        m = new THREE.Matrix4();
        this._relPool.set(id, m);
      }
      if (hasValidInv) m.multiplyMatrices(this._invGroup, b.obj.matrixWorld);
      else m.copy(b.obj.matrixWorld);
    }
    return this._relPool;
  }

  updateVisuals(precomputedRel?: Map<string, THREE.Matrix4>) {
    const rel = precomputedRel ?? this.relativeMatrices();
    const lineAttr = this.lines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const jointAttr = this.joints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const head = this._visHead;
    const tail = this._visTail;
    const quat = this._visQuat;
    const scale = this._visScale;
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
    let bindInvs: THREE.Matrix4[] | undefined;
    if (mesh.skinBindInvs && mesh.skinBindInvs.length === mesh.skinBoneIds.length * 16) {
      bindInvs = [];
      for (let b = 0; b < mesh.skinBoneIds.length; b++) {
        bindInvs.push(new THREE.Matrix4().fromArray(mesh.skinBindInvs, b * 16));
      }
    }
    return {
      weights: { boneIds: [...mesh.skinBoneIds], indices, weights, restWorld: [] },
      bindInvs,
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

const _armToMesh = new THREE.Matrix4();
const _boneDelta = new THREE.Matrix4();
const _skinMatPool: THREE.Matrix4[] = [];

export function deformSkin(
  skin: SkinRT,
  arm: ArmatureRuntime,
  expressions: Partial<ExpressionWeights> | null | undefined,
  rel: Map<string, THREE.Matrix4>,
  target: THREE.BufferAttribute,
  poseSig: string,
  meshToArm?: THREE.Matrix4 | null,
  normalTarget?: THREE.BufferAttribute | null,
): boolean {
  const sm = expressions?.smile ?? DEFAULT_EXPR.smile;
  const fr = expressions?.frown ?? DEFAULT_EXPR.frown;
  const bl = expressions?.blink ?? DEFAULT_EXPR.blink;
  const jo = expressions?.jawOpen ?? DEFAULT_EXPR.jawOpen;
  const br = expressions?.browRaise ?? DEFAULT_EXPR.browRaise;
  const sq = expressions?.squint ?? DEFAULT_EXPR.squint;
  const exprSig = `${sm.toFixed(3)}|${fr.toFixed(3)}|${bl.toFixed(3)}|${jo.toFixed(3)}|${br.toFixed(3)}|${sq.toFixed(3)}`;
  if (!skin.exprPositions || skin.exprSig !== exprSig) {
    const hasActiveExpr =
      Math.abs(sm) > 1e-4 || Math.abs(fr) > 1e-4 || Math.abs(bl) > 1e-4 ||
      Math.abs(jo) > 1e-4 || Math.abs(br) > 1e-4 || Math.abs(sq) > 1e-4;
    if (hasActiveExpr) {
      const expr: ExpressionWeights = {
        smile: sm, frown: fr, blink: bl, jawOpen: jo, browRaise: br, squint: sq,
      };
      skin.exprPositions = new Float32Array(applyExpressions(skin.source, expr).positions);
    } else {
      skin.exprPositions = new Float32Array(skin.source.positions);
    }
    skin.exprSig = exprSig;
  }
  if (skin.sig === poseSig) return false;
  skin.sig = poseSig;

  const useMeshSpace = Boolean(meshToArm && Math.abs(meshToArm.determinant()) > 1e-8);
  if (useMeshSpace && meshToArm) {
    _armToMesh.copy(meshToArm).invert();
  }
  const boneIds = skin.weights.boneIds;
  const boneCount = boneIds.length;
  while (_skinMatPool.length < boneCount) {
    _skinMatPool.push(new THREE.Matrix4());
  }
  const boneMats: Array<Float32Array | ArrayLike<number> | null> = new Array(boneCount);
  let anyMatrixMoved = false;
  for (let bi = 0; bi < boneCount; bi++) {
    const boneId = boneIds[bi];
    const rt = arm.bones.get(boneId);
    const relM = rel.get(boneId);
    if (!rt || !relM) {
      boneMats[bi] = null;
      continue;
    }
    const outM = _skinMatPool[bi];
    const invBind = skin.bindInvs?.[bi] ?? rt.restWorldInv;
    _boneDelta.multiplyMatrices(relM, invBind);
    if (useMeshSpace && meshToArm) {
      outM.multiplyMatrices(_armToMesh, _boneDelta).multiply(meshToArm);
    } else {
      outM.copy(_boneDelta);
    }
    const e = outM.elements;
    if (
      !anyMatrixMoved && (
        Math.abs(e[0] - 1) > 1e-4 || Math.abs(e[5] - 1) > 1e-4 || Math.abs(e[10] - 1) > 1e-4 ||
        Math.abs(e[12]) > 1e-4 || Math.abs(e[13]) > 1e-4 || Math.abs(e[14]) > 1e-4 ||
        Math.abs(e[1]) > 1e-4 || Math.abs(e[2]) > 1e-4 || Math.abs(e[4]) > 1e-4 ||
        Math.abs(e[6]) > 1e-4 || Math.abs(e[8]) > 1e-4 || Math.abs(e[9]) > 1e-4
      )
    ) {
      anyMatrixMoved = true;
    }
    boneMats[bi] = e;
  }
  const hasActiveExpr =
    Math.abs(sm) > 1e-4 || Math.abs(fr) > 1e-4 || Math.abs(bl) > 1e-4 ||
    Math.abs(jo) > 1e-4 || Math.abs(br) > 1e-4 || Math.abs(sq) > 1e-4;
  const src = skin.exprPositions;
  const count = Math.min(Math.floor(src.length / 3), target.count);
  const out = target.array as Float32Array;
  const srcNormals =
    normalTarget && skin.source.normals && skin.source.normals.length >= count * 3
      ? skin.source.normals
      : null;
  const nOut = srcNormals && normalTarget ? (normalTarget.array as Float32Array) : null;
  if (!anyMatrixMoved && !hasActiveExpr) {
    let copied = false;
    for (let i = 0; i < count * 3; i++) {
      if (Math.abs(out[i] - src[i]) > 1e-5) {
        out.set(src.subarray(0, count * 3));
        target.needsUpdate = true;
        copied = true;
        break;
      }
    }
    if (srcNormals && nOut && normalTarget) {
      for (let i = 0; i < count * 3; i++) {
        if (Math.abs(nOut[i] - srcNormals[i]) > 1e-5) {
          for (let j = 0; j < count * 3; j++) nOut[j] = srcNormals[j];
          normalTarget.needsUpdate = true;
          copied = true;
          break;
        }
      }
    }
    return copied;
  }
  const allIndices = skin.weights.indices;
  const allWeights = skin.weights.weights;
  for (let v = 0; v < count; v++) {
    const v3 = v * 3;
    const x = src[v3], y = src[v3 + 1], z = src[v3 + 2];
    const ids = allIndices[v];
    const ws = allWeights[v];
    if (!ids?.length) {
      out[v3] = x; out[v3 + 1] = y; out[v3 + 2] = z;
      if (srcNormals && nOut) {
        nOut[v3] = srcNormals[v3];
        nOut[v3 + 1] = srcNormals[v3 + 1];
        nOut[v3 + 2] = srcNormals[v3 + 2];
      }
      continue;
    }
    let ox = 0, oy = 0, oz = 0;
    let nox = 0, noy = 0, noz = 0;
    let applied = 0;
    const nx = srcNormals ? srcNormals[v3] : 0;
    const ny = srcNormals ? srcNormals[v3 + 1] : 0;
    const nz = srcNormals ? srcNormals[v3 + 2] : 0;
    for (let k = 0; k < ids.length; k++) {
      const e = boneMats[ids[k]];
      if (!e) continue;
      const w = ws[k];
      ox += (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
      oy += (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
      oz += (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
      if (srcNormals) {
        nox += (e[0] * nx + e[4] * ny + e[8] * nz) * w;
        noy += (e[1] * nx + e[5] * ny + e[9] * nz) * w;
        noz += (e[2] * nx + e[6] * ny + e[10] * nz) * w;
      }
      applied += w;
    }
    if (applied > 1e-5 && Number.isFinite(ox) && Number.isFinite(oy) && Number.isFinite(oz)) {
      if (Math.abs(applied - 1) > 1e-4) {
        const inv = 1 / applied;
        ox *= inv; oy *= inv; oz *= inv;
      }
      out[v3] = ox; out[v3 + 1] = oy; out[v3 + 2] = oz;
      if (srcNormals && nOut) {
        const nLen = Math.hypot(nox, noy, noz);
        if (nLen > 1e-6 && Number.isFinite(nLen)) {
          const invN = 1 / nLen;
          nOut[v3] = nox * invN;
          nOut[v3 + 1] = noy * invN;
          nOut[v3 + 2] = noz * invN;
        } else {
          nOut[v3] = nx;
          nOut[v3 + 1] = ny;
          nOut[v3 + 2] = nz;
        }
      }
    } else {
      out[v3] = x; out[v3 + 1] = y; out[v3 + 2] = z;
      if (srcNormals && nOut) {
        nOut[v3] = nx;
        nOut[v3 + 1] = ny;
        nOut[v3 + 2] = nz;
      }
    }
  }
  target.needsUpdate = true;
  if (normalTarget && nOut) normalTarget.needsUpdate = true;
  return true;
}

export { getVertex };
