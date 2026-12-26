import type { ID, Project, SceneObject } from '../../types';

/**
 * Finds the top-most hierarchy root of a model object (walking up parentId safely).
 */
export function getModelHierarchyRoot(objects: SceneObject[], objectId: ID): SceneObject | null {
  const byId = new Map(objects.map((o) => [o.id, o]));
  let cur = byId.get(objectId);
  if (!cur) return null;
  const seen = new Set<ID>();
  while (cur.parentId && byId.has(cur.parentId) && !seen.has(cur.id)) {
    seen.add(cur.id);
    const parent = byId.get(cur.parentId);
    if (!parent) break;
    cur = parent;
  }
  return cur;
}

/**
 * Returns the full subtree (root + all descendants: parts, accessories, meshes, armatures).
 */
export function getModelSubtree(objects: SceneObject[], rootId: ID): SceneObject[] {
  const result: SceneObject[] = [];
  const childrenByParent = new Map<ID, SceneObject[]>();
  const byId = new Map(objects.map((o) => [o.id, o]));
  const root = byId.get(rootId);
  if (!root) return result;
  for (const o of objects) {
    if (!o.parentId) continue;
    const list = childrenByParent.get(o.parentId) ?? [];
    list.push(o);
    childrenByParent.set(o.parentId, list);
  }
  const seen = new Set<ID>();
  const visit = (obj: SceneObject) => {
    if (seen.has(obj.id)) return;
    seen.add(obj.id);
    result.push(obj);
    for (const child of childrenByParent.get(obj.id) ?? []) visit(child);
  };
  visit(root);
  return result;
}

/**
 * Returns true if the given object qualifies as an editable model/accessory hierarchy
 * (mesh, armature, or group/empty that contains meshes/parts).
 */
export function isEditableModelObject(objects: SceneObject[], obj: SceneObject | null | undefined): boolean {
  if (!obj || obj.isSprite2d) return false;
  if (obj.kind === 'mesh' || obj.kind === 'armature' || obj.kind === 'group') return true;
  if (obj.kind === 'empty') {
    const sub = getModelSubtree(objects, obj.id);
    return sub.some((s) => !s.isSprite2d && (s.kind === 'mesh' || s.kind === 'armature'));
  }
  return false;
}

/**
 * Returns the first selected editable model from the current selection, or null.
 */
export function getSelectedEditableModel(project: Project | null, selectedIds: ID[]): SceneObject | null {
  if (!project || project.engineMode === '2d' || !selectedIds.length) return null;
  for (const id of selectedIds) {
    const obj = project.objects.find((o) => o.id === id);
    if (isEditableModelObject(project.objects, obj)) return obj!;
  }
  return null;
}
