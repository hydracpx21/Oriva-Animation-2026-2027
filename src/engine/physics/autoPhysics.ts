import * as THREE from 'three';
import type {
  ColliderComponentKind,
  ColliderData,
  ColliderShape,
  PhysicsBodyType,
  SceneObject,
  Vec3,
} from '../../types';
import { computeMeshBounds } from '../edit/meshOps';
import { uid } from '../../lib/utils';
import { WORLD_SCALE_REF } from '../scene/worldUnits';

const ARCHITECTURAL_STATIC_RE =
  /\b(wall|walls|parede|paredes|floor|floors|piso|pisos|ground|chao|chão|roof|telhado|ceiling|teto|stair|stairs|escada|escadas|ramp|rampa|pillar|pilar|column|coluna|bridge|ponte|road|estrada|street|rua|map|mapa|building|buildings|predio|prédio|house|casa|room|sala|doorframe|batente|fence|cerca|gate|portao|portão|muro|arch|arco|platform|plataforma|static|terrain|terreno|city|cidade|arena|castle|castelo|tower|torre|corridor|corredor|sidewalk|calcada|calçada|level|fase|cenario|cenário|environment|ambiente|warehouse|galpao|galpão|foundation|fundacao|fundação|sidewall|drywall|brickwall|env)\b/i;

const HELD_ACCESSORY_RE =
  /\b(sword|espada|weapon|arma|shield|escudo|gun|rifle|pistol|pistola|bow|staff|cajado|axe|machado|hammer|martelo|wand|varinha|knife|faca|blade|backpack|mochila|cape|capa|quiver|aljava)\b/i;

function isHeldAccessoryName(name: string): boolean {
  if (!name) return false;
  return HELD_ACCESSORY_RE.test(name.replace(/[_-]+/g, ' '));
}

export const COLLIDER_SHAPE_LABELS: Record<ColliderShape, string> = {
  auto: 'BoundsShape',
  box: 'BoxShape3D',
  sphere: 'SphereShape3D',
  capsule: 'CapsuleShape3D',
  cylinder: 'CylinderShape3D',
  segment: 'SeparationRayShape3D',
  convex: 'ConvexPolygonShape3D',
  trimesh: 'ConcavePolygonShape3D',
  polygon: 'CollisionPolygon2D',
  plane: 'WorldBoundaryShape3D',
  terrain: 'HeightMapShape3D',
};

const ELIGIBLE_KINDS = new Set<SceneObject['kind']>(['mesh', 'armature', 'terrain']);

export function isArchitecturalStaticName(name: string): boolean {
  if (!name) return false;
  return ARCHITECTURAL_STATIC_RE.test(name.replace(/[_-]+/g, ' '));
}

export function estimateMassFromVolume(size: Vec3, fallback = 1.2): number {
  const sx = Math.abs(size[0] || 0);
  const sy = Math.abs(size[1] || 0);
  const sz = Math.abs(size[2] || 0);
  const vol = sx * sy * sz;
  if (!Number.isFinite(vol) || vol <= 1e-5) return fallback;
  // ~1.2 kg/m³ gives responsive Unity-like rigidbody feel across 0.2 m–3 m props.
  const mass = Math.min(80, Math.max(0.5, vol * 1.2));
  return Math.round(mass * 10) / 10;
}

export function getMeshTriangleCount(obj: SceneObject): number {
  const faces = obj.mesh?.faces;
  if (!faces || !faces.length) return 0;
  let tris = 0;
  for (let i = 0; i < faces.length; i++) {
    const len = faces[i]?.length ?? 0;
    if (len >= 3) tris += len - 2;
  }
  return tris;
}

function computeRestBoneMatrixInArm(armObj: SceneObject, boneId: string, cache: Map<string, THREE.Matrix4>): THREE.Matrix4 {
  const key = `${armObj.id}:${boneId}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const bones = armObj.armature?.bones;
  if (!bones?.length) return new THREE.Matrix4();
  const bMap = new Map(bones.map((b) => [b.id, b]));
  const chain = [];
  let cur = bMap.get(boneId);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId ? bMap.get(cur.parentId) : undefined;
  }
  const m = new THREE.Matrix4();
  const tp = new THREE.Vector3();
  const tq = new THREE.Quaternion();
  const ts = new THREE.Vector3();
  const tm = new THREE.Matrix4();
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  for (const b of chain) {
    const rs = b.restLocalScale ?? [1, 1, 1];
    ts.set(rs[0], rs[1], rs[2]);
    if (b.restLocalPos && b.restLocalQuat) {
      tp.set(b.restLocalPos[0], b.restLocalPos[1], b.restLocalPos[2]);
      tq.set(b.restLocalQuat[0], b.restLocalQuat[1], b.restLocalQuat[2], b.restLocalQuat[3]);
    } else {
      tp.set(b.head[0], b.head[1], b.head[2]);
      dir.set(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]);
      if (dir.lengthSq() > 1e-6) tq.setFromUnitVectors(up, dir.normalize());
      else tq.identity();
    }
    tm.compose(tp, tq, ts);
    m.multiply(tm);
  }
  cache.set(key, m.clone());
  return m;
}

function buildWorldMatrices(objects: SceneObject[]): Map<string, THREE.Matrix4> {
  const byId = new Map<string, SceneObject>(objects.map((o) => [o.id, o]));
  const cache = new Map<string, THREE.Matrix4>();
  const boneCache = new Map<string, THREE.Matrix4>();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const local = new THREE.Matrix4();

  const worldOf = (obj: SceneObject): THREE.Matrix4 => {
    const hit = cache.get(obj.id);
    if (hit) return hit;
    const chain: SceneObject[] = [];
    let cur: SceneObject | undefined = obj;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      if (cache.has(cur.id)) break;
      seen.add(cur.id);
      chain.unshift(cur);
      if (cur.boneAttachment && byId.has(cur.boneAttachment.armatureId)) break;
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    let mat: THREE.Matrix4;
    const headAttachment = chain[0]?.boneAttachment;
    if (headAttachment && byId.has(headAttachment.armatureId)) {
      const armObj = byId.get(headAttachment.armatureId)!;
      mat = worldOf(armObj).clone().multiply(computeRestBoneMatrixInArm(armObj, headAttachment.boneId, boneCache));
    } else {
      const base = cur ? cache.get(cur.id) : undefined;
      mat = base ? base.clone() : new THREE.Matrix4();
    }
    for (const item of chain) {
      p.set(item.transform.position[0], item.transform.position[1], item.transform.position[2]);
      e.set(item.transform.rotation[0], item.transform.rotation[1], item.transform.rotation[2], 'XYZ');
      q.setFromEuler(e);
      s.set(item.transform.scale[0], item.transform.scale[1], item.transform.scale[2]);
      local.compose(p, q, s);
      mat.multiply(local);
      cache.set(item.id, mat.clone());
    }
    return cache.get(obj.id) ?? mat;
  };

  for (const o of objects) worldOf(o);
  return cache;
}

function getApproxWorldScale(
  obj: SceneObject,
  byId: Map<string, SceneObject>,
  worldMats?: Map<string, THREE.Matrix4>,
): Vec3 {
  const wm = worldMats?.get(obj.id);
  if (wm) {
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    wm.decompose(p, q, s);
    return [
      Math.max(1e-4, Math.abs(s.x || 1)),
      Math.max(1e-4, Math.abs(s.y || 1)),
      Math.max(1e-4, Math.abs(s.z || 1)),
    ];
  }
  let sx = Math.abs(obj.transform.scale[0] || 1);
  let sy = Math.abs(obj.transform.scale[1] || 1);
  let sz = Math.abs(obj.transform.scale[2] || 1);
  const seen = new Set<string>([obj.id]);
  let curParent = obj.parentId;
  while (curParent && !seen.has(curParent)) {
    seen.add(curParent);
    const parent = byId.get(curParent);
    if (!parent) break;
    sx *= Math.abs(parent.transform.scale[0] || 1);
    sy *= Math.abs(parent.transform.scale[1] || 1);
    sz *= Math.abs(parent.transform.scale[2] || 1);
    curParent = parent.parentId;
  }
  return [
    Math.max(1e-4, sx),
    Math.max(1e-4, sy),
    Math.max(1e-4, sz),
  ];
}

function expandMeshIntoLocalBox(
  meshPositions: number[],
  relMat: THREE.Matrix4,
  box: THREE.Box3,
  tmpV: THREE.Vector3,
) {
  const vCount = Math.floor(meshPositions.length / 3);
  const step = vCount > 2500 ? Math.ceil(vCount / 1500) : 1;
  for (let i = 0; i < vCount; i += step) {
    tmpV.set(meshPositions[i * 3], meshPositions[i * 3 + 1], meshPositions[i * 3 + 2]).applyMatrix4(relMat);
    box.expandByPoint(tmpV);
  }
}

export function computeLocalBoundsForObject(
  obj: SceneObject,
  allObjects?: SceneObject[],
  worldMats?: Map<string, THREE.Matrix4>,
): { center: Vec3; size: Vec3 } {
  if (obj.kind === 'terrain' && obj.terrain) {
    return {
      center: [0, obj.terrain.maxHeight * 0.5, 0],
      size: [
        Math.max(0.5, obj.terrain.width),
        Math.max(0.1, obj.terrain.maxHeight),
        Math.max(0.5, obj.terrain.depth),
      ],
    };
  }

  if (obj.kind === 'mesh' && obj.mesh && obj.mesh.positions.length >= 3) {
    const b = computeMeshBounds(obj.mesh);
    return {
      center: [
        round5(b.center[0]),
        round5(b.center[1]),
        round5(b.center[2]),
      ],
      size: [
        Math.max(1e-4, round5(b.size[0])),
        Math.max(1e-4, round5(b.size[1])),
        Math.max(1e-4, round5(b.size[2])),
      ],
    };
  }

  if (obj.kind === 'armature') {
    const hDefault = WORLD_SCALE_REF.humanHeight;
    const box = new THREE.Box3();
    const tmpV = new THREE.Vector3();
    if (allObjects?.length) {
      const mats = worldMats ?? buildWorldMatrices(allObjects);
      const objWm = mats.get(obj.id);
      const invObjWm = objWm && Math.abs(objWm.determinant()) > 1e-12
        ? objWm.clone().invert()
        : new THREE.Matrix4();
      const subtreeIds = new Set<string>([obj.id]);
      let added = true;
      while (added) {
        added = false;
        for (const o of allObjects) {
          if (subtreeIds.has(o.id)) continue;
          if (
            (o.parentId && subtreeIds.has(o.parentId)) ||
            o.skin?.armatureId === obj.id ||
            (o.boneAttachment && subtreeIds.has(o.boneAttachment.armatureId))
          ) {
            subtreeIds.add(o.id);
            added = true;
          }
        }
      }

      const relMat = new THREE.Matrix4();
      const deferredBoneParts: SceneObject[] = [];
      for (const other of allObjects) {
        if (other.kind !== 'mesh' || !other.mesh || other.mesh.positions.length < 3) continue;
        if (!subtreeIds.has(other.id)) continue;
        if (other.boneAttachment) {
          deferredBoneParts.push(other);
          continue;
        }
        const otherWm = mats.get(other.id);
        if (otherWm) relMat.multiplyMatrices(invObjWm, otherWm);
        else relMat.identity();
        expandMeshIntoLocalBox(other.mesh.positions, relMat, box, tmpV);
      }
      const hasCoreBody = !box.isEmpty();
      for (const other of deferredBoneParts) {
        // Include rigid bone-attached parts (wings, jaws, eyes, legs, shells); skip held weapons if body already exists.
        if (hasCoreBody && isHeldAccessoryName(other.name)) continue;
        const otherWm = mats.get(other.id);
        if (otherWm) relMat.multiplyMatrices(invObjWm, otherWm);
        else relMat.identity();
        expandMeshIntoLocalBox(other.mesh!.positions, relMat, box, tmpV);
      }
    }
    if (box.isEmpty() && obj.armature?.bones?.length) {
      for (const b of obj.armature.bones) {
        tmpV.set(b.head[0], b.head[1], b.head[2]);
        box.expandByPoint(tmpV);
        tmpV.set(b.tail[0], b.tail[1], b.tail[2]);
        box.expandByPoint(tmpV);
      }
    }
    if (!box.isEmpty()) {
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);
      if (Math.max(size.x, size.y, size.z) > 1e-4) {
        return {
          center: [round5(center.x), round5(center.y), round5(center.z)],
          size: [
            Math.max(1e-4, round5(size.x)),
            Math.max(1e-4, round5(size.y)),
            Math.max(1e-4, round5(size.z)),
          ],
        };
      }
    }
    return {
      center: [0, round5(hDefault * 0.5), 0],
      size: [0.6, hDefault, 0.4],
    };
  }

  if ((obj.kind === 'empty' || obj.kind === 'group') && allObjects?.length) {
    const mats = worldMats ?? buildWorldMatrices(allObjects);
    const objWm = mats.get(obj.id);
    const invObjWm = objWm && Math.abs(objWm.determinant()) > 1e-12
      ? objWm.clone().invert()
      : new THREE.Matrix4();
    const subtreeIds = new Set<string>([obj.id]);
    let added = true;
    while (added) {
      added = false;
      for (const o of allObjects) {
        if (!subtreeIds.has(o.id) && o.parentId && subtreeIds.has(o.parentId)) {
          subtreeIds.add(o.id);
          added = true;
        }
      }
    }
    const box = new THREE.Box3();
    const tmpV = new THREE.Vector3();
    const relMat = new THREE.Matrix4();
    for (const other of allObjects) {
      if (other.id === obj.id || other.kind !== 'mesh' || !other.mesh || other.mesh.positions.length < 3) continue;
      if (!subtreeIds.has(other.id)) continue;
      const otherWm = mats.get(other.id);
      if (otherWm) relMat.multiplyMatrices(invObjWm, otherWm);
      else relMat.identity();
      expandMeshIntoLocalBox(other.mesh.positions, relMat, box, tmpV);
    }
    if (!box.isEmpty()) {
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);
      return {
        center: [round5(center.x), round5(center.y), round5(center.z)],
        size: [
          Math.max(1e-4, round5(size.x)),
          Math.max(1e-4, round5(size.y)),
          Math.max(1e-4, round5(size.z)),
        ],
      };
    }
  }

  return { center: [0, 0, 0], size: [1, 1, 1] };
}

function round5(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 1e5) / 1e5 : 0;
}

export function classifyObjectBodyType(
  obj: SceneObject,
  worldSize: Vec3,
): PhysicsBodyType {
  if (obj.kind === 'terrain') return 'static';
  if (obj.kind === 'armature' || Boolean(obj.aiAgent?.enabled)) return 'kinematic';
  if (obj.kind !== 'mesh') return 'static';

  const prim = obj.mesh?.primitive;
  if (prim === 'plane' || prim === 'grid') return 'static';
  if (isArchitecturalStaticName(obj.name)) return 'static';

  const sx = Math.abs(worldSize[0] || 0);
  const sy = Math.abs(worldSize[1] || 0);
  const sz = Math.abs(worldSize[2] || 0);
  const maxDim = Math.max(sx, sy, sz);
  const maxHoriz = Math.max(sx, sz);

  // Large structures, walls, buildings, maps, and wide floor/ceiling slabs default to static.
  if (maxDim >= 3.0) return 'static';
  if (sy < 0.25 && maxHoriz >= 2.0) return 'static';

  return 'dynamic';
}

export function chooseDefaultColliderShape(
  obj: SceneObject,
  bodyType: PhysicsBodyType,
  worldSize?: Vec3,
): ColliderShape {
  if (obj.kind === 'terrain') return 'terrain';
  if (obj.kind === 'armature' || Boolean(obj.aiAgent?.enabled)) {
    if (worldSize) {
      const sx = Math.abs(worldSize[0] || 0);
      const sy = Math.abs(worldSize[1] || 0);
      const sz = Math.abs(worldSize[2] || 0);
      const maxHoriz = Math.max(sx, sz);
      // Horizontal/wide creatures (quadrupeds, reptiles, sharks, spiders, crabs, winged birds)
      // use a yaw-oriented OBB box so snout/tail/wings aren't clipped or vertically inflated by a capsule.
      if (maxHoriz > sy * 1.15) {
        return 'box';
      }
    }
    return 'capsule';
  }
  if (obj.kind !== 'mesh') return 'box';

  const prim = obj.mesh?.primitive;
  if (prim === 'plane' || prim === 'grid') return 'plane';
  if (prim === 'sphere' || prim === 'icosphere') return 'sphere';
  if (prim === 'capsule') return 'capsule';
  if (prim === 'cylinder' || prim === 'cone') return 'cylinder';
  if (prim === 'cube') return 'box';

  const triCount = getMeshTriangleCount(obj);
  // Complex static geometry (buildings, rooms, stairs, arches, maps) uses trimesh within mobile budget.
  if (bodyType === 'static' && triCount > 24 && triCount <= 6000) {
    return 'trimesh';
  }

  return 'box';
}

export function buildFittedColliderForObject(
  obj: SceneObject,
  shapeOverride?: ColliderShape,
  allObjects?: SceneObject[],
  existing?: Partial<ColliderData>,
  precomputedWorldMats?: Map<string, THREE.Matrix4>,
): ColliderData {
  const byId = new Map<string, SceneObject>();
  if (allObjects?.length) {
    for (const o of allObjects) byId.set(o.id, o);
  }
  const worldMats = precomputedWorldMats ?? (allObjects?.length ? buildWorldMatrices(allObjects) : undefined);
  const ws = byId.size ? getApproxWorldScale(obj, byId, worldMats) : ([
    Math.max(1e-4, Math.abs(obj.transform.scale[0] || 1)),
    Math.max(1e-4, Math.abs(obj.transform.scale[1] || 1)),
    Math.max(1e-4, Math.abs(obj.transform.scale[2] || 1)),
  ] as Vec3);

  const localBounds = computeLocalBoundsForObject(obj, allObjects, worldMats);
  const worldSize: Vec3 = [
    localBounds.size[0] * ws[0],
    localBounds.size[1] * ws[1],
    localBounds.size[2] * ws[2],
  ];
  const bodyType = classifyObjectBodyType(obj, worldSize);
  const shape: ColliderShape = shapeOverride ?? chooseDefaultColliderShape(obj, bodyType, worldSize);
  const componentKind: ColliderComponentKind = shape === 'polygon'
    ? 'CollisionPolygon'
    : 'CollisionShape3D';

  const [sx, sy, sz] = localBounds.size;
  const minWorldDim = 0.01;
  const minPlaneY = 0.04;
  const fittedSize: Vec3 = shape === 'plane'
    ? [
        round5(Math.max(minWorldDim / ws[0], sx)),
        round5(Math.max(minPlaneY / ws[1], sy)),
        round5(Math.max(minWorldDim / ws[2], sz)),
      ]
    : [
        round5(Math.max(minWorldDim / ws[0], sx)),
        round5(Math.max(minWorldDim / ws[1], sy)),
        round5(Math.max(minWorldDim / ws[2], sz)),
      ];

  const maxWorldR = Math.max(0.01, Math.max(worldSize[0], worldSize[1], worldSize[2]) * 0.5);
  const horizWorldR = obj.kind === 'armature'
    ? Math.max(0.015, Math.min(worldSize[0], worldSize[2]) * 0.46)
    : Math.max(0.01, Math.max(worldSize[0], worldSize[2]) * 0.5);
  const localRadius = shape === 'sphere'
    ? round5(maxWorldR / Math.max(ws[0], ws[1], ws[2]))
    : round5(horizWorldR / Math.max(ws[0], ws[2]));
  const localHeight = round5(Math.max(0.02 / ws[1], sy));

  // Trimesh vertices already live at mesh-local coordinates; non-zero center shifts it off the model.
  // Plane gizmo/OBB draws top face at +hy above center, so shift plane center down by half-thickness.
  const center: Vec3 = shape === 'trimesh'
    ? [0, 0, 0]
    : shape === 'plane'
      ? [
          round5(localBounds.center[0]),
          round5(localBounds.center[1] - fittedSize[1] * 0.5),
          round5(localBounds.center[2]),
        ]
      : [round5(localBounds.center[0]), round5(localBounds.center[1]), round5(localBounds.center[2])];

  const baseLabel = COLLIDER_SHAPE_LABELS[shape] ?? componentKind;

  return {
    id: existing?.id ?? uid('colsh_'),
    name: existing?.name ?? baseLabel,
    componentKind,
    enabled: existing?.enabled !== false,
    shape,
    isTrigger: Boolean(existing?.isTrigger),
    oneWay: Boolean(existing?.oneWay),
    center,
    rotation: existing?.rotation ? [...existing.rotation] : [0, 0, 0],
    size: fittedSize,
    radius: localRadius,
    height: localHeight,
    segmentEnd: shape === 'segment' ? [0, round5(-Math.max(0.1 / ws[1], sy)), 0] : undefined,
    points: shape === 'polygon'
      ? (existing?.points?.length ? existing.points : [
          [round5(-sx * 0.5), round5(-sy * 0.5)],
          [round5(sx * 0.5), round5(-sy * 0.5)],
          [round5(sx * 0.5), round5(sy * 0.5)],
          [round5(-sx * 0.5), round5(sy * 0.5)],
        ])
      : undefined,
    extrudeDepth: shape === 'polygon' ? round5(Math.max(minWorldDim / ws[2], sz)) : undefined,
    collisionLayer: existing?.collisionLayer ?? 1,
    collisionMask: existing?.collisionMask ?? 1,
  };
}

/**
 * Repairs legacy trimesh colliders that stored mesh-bounds center (which double-shifts triangles off-model).
 */
export function repairMisalignedColliders(objects: SceneObject[]): number {
  let fixed = 0;
  for (const obj of objects) {
    if (obj.kind !== 'mesh' || !obj.mesh || !obj.physics) continue;
    const cols = obj.physics.colliders?.length
      ? obj.physics.colliders
      : (obj.physics.collider ? [obj.physics.collider] : []);
    if (!cols.length) continue;
    const mb = computeMeshBounds(obj.mesh);
    const centerDist = Math.hypot(mb.center[0], mb.center[1], mb.center[2]);
    if (centerDist < 0.01) continue;
    let objChanged = false;
    for (const c of cols) {
      if (c.shape !== 'trimesh' || !c.center) continue;
      if (
        Math.abs(c.center[0] - mb.center[0]) < 0.005 &&
        Math.abs(c.center[1] - mb.center[1]) < 0.005 &&
        Math.abs(c.center[2] - mb.center[2]) < 0.005
      ) {
        c.center = [0, 0, 0];
        objChanged = true;
        fixed++;
      }
    }
    if (objChanged) {
      obj.physics = {
        ...obj.physics,
        collider: cols[0],
        colliders: cols,
      };
    }
  }
  return fixed;
}

export function isPartOfRiggedCharacter(obj: SceneObject, allObjects?: SceneObject[]): boolean {
  if (obj.kind !== 'mesh') return false;
  if (obj.skin?.armatureId) return true;
  if (!allObjects?.length) return false;
  const byId = new Map<string, SceneObject>();
  const armaturesByParent = new Set<string>();
  for (const o of allObjects) {
    byId.set(o.id, o);
    if (o.kind === 'armature' && o.parentId) {
      armaturesByParent.add(o.parentId);
    }
  }
  const seen = new Set<string>([obj.id]);
  let curParent = obj.parentId;
  while (curParent && !seen.has(curParent)) {
    seen.add(curParent);
    const parent = byId.get(curParent);
    if (!parent) break;
    // Any non-skinned mesh inside an armature hierarchy or under an imported character root containing an armature
    if (parent.kind === 'armature' || armaturesByParent.has(parent.id)) {
      return true;
    }
    curParent = parent.parentId;
  }
  return false;
}

export function isAutoPhysicsEligible(obj: SceneObject, allObjects?: SceneObject[]): boolean {
  if (obj.ui2d) return false;
  if (obj.boneAttachment) return false;
  // Skinned meshes and character sub-parts move with their armature; the armature owns the capsule collider.
  if (isPartOfRiggedCharacter(obj, allObjects)) return false;
  if (!ELIGIBLE_KINDS.has(obj.kind)) return false;
  if (obj.kind === 'mesh' && (!obj.mesh || obj.mesh.positions.length < 9)) return false;
  return true;
}

export function buildAutoPhysicsForObject(
  obj: SceneObject,
  allObjects?: SceneObject[],
  precomputedWorldMats?: Map<string, THREE.Matrix4>,
): NonNullable<SceneObject['physics']> | undefined {
  if (!isAutoPhysicsEligible(obj, allObjects)) return undefined;

  const byId = new Map<string, SceneObject>();
  if (allObjects?.length) {
    for (const o of allObjects) byId.set(o.id, o);
  }
  const worldMats = precomputedWorldMats ?? (allObjects?.length ? buildWorldMatrices(allObjects) : undefined);
  const worldScale = byId.size ? getApproxWorldScale(obj, byId, worldMats) : ([
    Math.max(1e-4, Math.abs(obj.transform.scale[0] || 1)),
    Math.max(1e-4, Math.abs(obj.transform.scale[1] || 1)),
    Math.max(1e-4, Math.abs(obj.transform.scale[2] || 1)),
  ] as Vec3);

  const localBounds = computeLocalBoundsForObject(obj, allObjects, worldMats);
  const worldSize: Vec3 = [
    localBounds.size[0] * worldScale[0],
    localBounds.size[1] * worldScale[1],
    localBounds.size[2] * worldScale[2],
  ];
  const bodyType = classifyObjectBodyType(obj, worldSize);
  const isStatic = bodyType === 'static';
  const isKinematic = bodyType === 'kinematic';
  const shape = chooseDefaultColliderShape(obj, bodyType, worldSize);
  const collider = buildFittedColliderForObject(obj, shape, allObjects, undefined, worldMats);
  const kinematicMass = Math.round(Math.max(0.2, Math.min(500, worldSize[0] * worldSize[1] * worldSize[2] * 80)) * 10) / 10;
  const mass = isStatic ? 0 : isKinematic ? kinematicMass : estimateMassFromVolume(worldSize);

  return {
    enabled: true,
    bodyType,
    isStatic,
    mass,
    // Keep kinematic character armatures upright and anchored (no free-fall disassembly without a floor/controller)
    gravity: !isStatic && !isKinematic,
    gravityScale: 1,
    restitution: isStatic ? 0.1 : isKinematic ? 0.05 : 0.25,
    friction: isStatic ? 0.75 : isKinematic ? 0.8 : 0.6,
    lockRotation: isKinematic,
    collider,
    colliders: [collider],
  };
}

/**
 * Applies Unity-like automatic physics & geometry-fitted colliders across objects
 * (including child meshes inside imported buildings/maps). Skips objects that already
 * have explicit colliders unless `forceOverwrite` is true.
 */
export function applyAutoPhysicsToObjects(
  objects: SceneObject[],
  forceOverwrite = false,
): number {
  let updated = 0;
  const worldMats = objects.length ? buildWorldMatrices(objects) : undefined;
  for (const obj of objects) {
    if (!isAutoPhysicsEligible(obj, objects)) continue;
    const hasExplicit = Boolean(
      (obj.physics?.colliders && obj.physics.colliders.length > 0) || obj.physics?.collider,
    );
    if (hasExplicit && !forceOverwrite) continue;
    const phys = buildAutoPhysicsForObject(obj, objects, worldMats);
    if (!phys) continue;
    obj.physics = phys;
    updated += 1;
  }
  return updated;
}
