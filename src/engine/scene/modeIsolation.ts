import type { Project, SceneObject } from '../../types';

export type EngineMode = '2d' | '3d';

export function resolveEngineMode(project?: Project | null): EngineMode {
  return project?.engineMode === '2d' ? '2d' : '3d';
}

function has3dOnlyDescendants(rootId: string, allObjects: SceneObject[]): boolean {
  const byParent = new Map<string, SceneObject[]>();
  for (const o of allObjects) {
    if (!o.parentId) continue;
    const list = byParent.get(o.parentId) ?? [];
    list.push(o);
    byParent.set(o.parentId, list);
  }
  const seen = new Set<string>([rootId]);
  const stack = [...(byParent.get(rootId) ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (seen.has(cur.id)) continue;
    seen.add(cur.id);
    if (!cur.isSprite2d && !cur.ui2d && (
      cur.kind === 'mesh'
      || cur.kind === 'armature'
      || cur.kind === 'particles'
      || cur.kind === 'cloth'
      || cur.kind === 'hair'
      || cur.kind === 'terrain'
    )) {
      return true;
    }
    for (const child of byParent.get(cur.id) ?? []) {
      stack.push(child);
    }
  }
  return false;
}

/**
 * Enforces strict separation between 2D and 3D modes:
 * - In 2D mode: only 2D sprites, 2D UI controls/containers, cameras, lights, and non-3D empties/groups are active.
 * - In 3D mode: 2D sprites and 2D UI nodes are completely excluded from scene, picking, rendering, and physics.
 */
export function isObjectCompatibleWithMode(
  obj: SceneObject | null | undefined,
  mode: EngineMode,
  allObjects?: SceneObject[],
): boolean {
  if (!obj) return false;
  if (mode === '2d') {
    if (obj.isSprite2d || obj.ui2d) return true;
    if (obj.kind === 'camera' || obj.kind === 'light') return true;
    if (obj.kind === 'empty' || obj.kind === 'group') {
      return allObjects ? !has3dOnlyDescendants(obj.id, allObjects) : true;
    }
    return false;
  }
  return !obj.isSprite2d && !obj.ui2d;
}

export function filterObjectsForMode(objects: SceneObject[], mode: EngineMode): SceneObject[] {
  return objects.filter((o) => isObjectCompatibleWithMode(o, mode, objects));
}
