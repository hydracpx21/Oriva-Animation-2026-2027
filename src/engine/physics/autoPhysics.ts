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

function getApproxWorldScale(obj: SceneObject, byId: Map<string, SceneObject>): Vec3 {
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

export function computeLocalBoundsForObject(
  obj: SceneObject,
  allObjects?: SceneObject[],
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
        round3(b.center[0]),
        round3(b.center[1]),
        round3(b.center[2]),
      ],
      size: [
        Math.max(0.05, round3(b.size[0])),
        Math.max(0.02, round3(b.size[1])),
        Math.max(0.05, round3(b.size[2])),
      ],
    };
  }

  if (obj.kind === 'armature') {
    const hDefault = WORLD_SCALE_REF.humanHeight;
    if (allObjects?.length) {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let found = false;
      for (const other of allObjects) {
        if (other.kind !== 'mesh' || !other.mesh || other.mesh.positions.length < 3) continue;
        if (other.skin?.armatureId !== obj.id) continue;
        const b = computeMeshBounds(other.mesh);
        const relX = other.parentId === obj.id ? other.transform.position[0] : 0;
        const relY = other.parentId === obj.id ? other.transform.position[1] : 0;
        const relZ = other.parentId === obj.id ? other.transform.position[2] : 0;
        const scX = other.parentId === obj.id ? Math.abs(other.transform.scale[0] || 1) : 1;
        const scY = other.parentId === obj.id ? Math.abs(other.transform.scale[1] || 1) : 1;
        const scZ = other.parentId === obj.id ? Math.abs(other.transform.scale[2] || 1) : 1;
        minX = Math.min(minX, b.min[0] * scX + relX);
        minY = Math.min(minY, b.min[1] * scY + relY);
        minZ = Math.min(minZ, b.min[2] * scZ + relZ);
        maxX = Math.max(maxX, b.max[0] * scX + relX);
        maxY = Math.max(maxY, b.max[1] * scY + relY);
        maxZ = Math.max(maxZ, b.max[2] * scZ + relZ);
        found = true;
      }
      if (found && Number.isFinite(minY) && maxY - minY > 0.1) {
        const sx = Math.max(0.25, maxX - minX);
        const sy = Math.max(0.4, maxY - minY);
        const sz = Math.max(0.25, maxZ - minZ);
        return {
          center: [round3((minX + maxX) * 0.5), round3((minY + maxY) * 0.5), round3((minZ + maxZ) * 0.5)],
          size: [round3(sx), round3(sy), round3(sz)],
        };
      }
    }
    return {
      center: [0, round3(hDefault * 0.5), 0],
      size: [0.6, hDefault, 0.4],
    };
  }

  return { center: [0, 0, 0], size: [1, 1, 1] };
}

function round3(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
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
): ColliderShape {
  if (obj.kind === 'terrain') return 'terrain';
  if (obj.kind === 'armature' || Boolean(obj.aiAgent?.enabled)) return 'capsule';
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
): ColliderData {
  const byId = new Map<string, SceneObject>();
  if (allObjects?.length) {
    for (const o of allObjects) byId.set(o.id, o);
  }
  const worldScale = byId.size ? getApproxWorldScale(obj, byId) : ([
    Math.max(1e-4, Math.abs(obj.transform.scale[0] || 1)),
    Math.max(1e-4, Math.abs(obj.transform.scale[1] || 1)),
    Math.max(1e-4, Math.abs(obj.transform.scale[2] || 1)),
  ] as Vec3);

  const localBounds = computeLocalBoundsForObject(obj, allObjects);
  const worldSize: Vec3 = [
    localBounds.size[0] * worldScale[0],
    localBounds.size[1] * worldScale[1],
    localBounds.size[2] * worldScale[2],
  ];
  const bodyType = classifyObjectBodyType(obj, worldSize);
  const shape: ColliderShape = shapeOverride ?? chooseDefaultColliderShape(obj, bodyType);
  const componentKind: ColliderComponentKind = shape === 'polygon'
    ? 'CollisionPolygon'
    : 'CollisionShape3D';

  const [sx, sy, sz] = localBounds.size;
  const maxR = Math.max(0.05, Math.max(sx, sy, sz) * 0.5);
  const horizR = obj.kind === 'armature'
    ? Math.max(0.22, Math.min(0.42, Math.min(sx, sz) * 0.5))
    : Math.max(0.05, Math.max(sx, sz) * 0.5);

  const fittedSize: Vec3 = shape === 'plane'
    ? [Math.max(0.1, sx), Math.max(0.05, sy), Math.max(0.1, sz)]
    : [Math.max(0.05, sx), Math.max(0.05, sy), Math.max(0.05, sz)];

  const center: Vec3 = shape === 'plane'
    ? [localBounds.center[0], localBounds.center[1], localBounds.center[2]]
    : [localBounds.center[0], localBounds.center[1], localBounds.center[2]];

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
    radius: shape === 'sphere' ? round3(maxR) : round3(horizR),
    height: round3(Math.max(0.1, sy)),
    segmentEnd: shape === 'segment' ? [0, round3(-Math.max(0.5, sy)), 0] : undefined,
    points: shape === 'polygon'
      ? (existing?.points?.length ? existing.points : [
          [round3(-sx * 0.5), round3(-sy * 0.5)],
          [round3(sx * 0.5), round3(-sy * 0.5)],
          [round3(sx * 0.5), round3(sy * 0.5)],
          [round3(-sx * 0.5), round3(sy * 0.5)],
        ])
      : undefined,
    extrudeDepth: shape === 'polygon' ? round3(Math.max(0.05, sz)) : undefined,
    collisionLayer: existing?.collisionLayer ?? 1,
    collisionMask: existing?.collisionMask ?? 1,
  };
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
): NonNullable<SceneObject['physics']> | undefined {
  if (!isAutoPhysicsEligible(obj, allObjects)) return undefined;

  const byId = new Map<string, SceneObject>();
  if (allObjects?.length) {
    for (const o of allObjects) byId.set(o.id, o);
  }
  const worldScale = byId.size ? getApproxWorldScale(obj, byId) : ([
    Math.max(1e-4, Math.abs(obj.transform.scale[0] || 1)),
    Math.max(1e-4, Math.abs(obj.transform.scale[1] || 1)),
    Math.max(1e-4, Math.abs(obj.transform.scale[2] || 1)),
  ] as Vec3);

  const localBounds = computeLocalBoundsForObject(obj, allObjects);
  const worldSize: Vec3 = [
    localBounds.size[0] * worldScale[0],
    localBounds.size[1] * worldScale[1],
    localBounds.size[2] * worldScale[2],
  ];
  const bodyType = classifyObjectBodyType(obj, worldSize);
  const isStatic = bodyType === 'static';
  const isKinematic = bodyType === 'kinematic';
  const shape = chooseDefaultColliderShape(obj, bodyType);
  const collider = buildFittedColliderForObject(obj, shape, allObjects);
  const mass = isStatic ? 0 : isKinematic ? 75 : estimateMassFromVolume(worldSize);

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
  for (const obj of objects) {
    if (!isAutoPhysicsEligible(obj, objects)) continue;
    const hasExplicit = Boolean(
      (obj.physics?.colliders && obj.physics.colliders.length > 0) || obj.physics?.collider,
    );
    if (hasExplicit && !forceOverwrite) continue;
    const phys = buildAutoPhysicsForObject(obj, objects);
    if (!phys) continue;
    obj.physics = phys;
    updated += 1;
  }
  return updated;
}
