import type { Project, SceneObject } from '../../types';

export type EngineMode = '2d' | '3d';

export function resolveEngineMode(project?: Project | null): EngineMode {
  return project?.engineMode === '2d' ? '2d' : '3d';
}

/**
 * Unified scene policy:
 * Every object (2D sprites, 2D UI controls/texts/images/containers, 3D meshes,
 * lights, cameras, armatures, terrains, and empties) belongs to the same scene graph
 * and remains synchronized across both 2D and 3D views without duplicating objects.
 */
export function isObjectCompatibleWithMode(
  obj: SceneObject | null | undefined,
  _mode?: EngineMode,
  _allObjects?: SceneObject[],
): boolean {
  return Boolean(obj);
}

export function filterObjectsForMode(objects: SceneObject[], _mode?: EngineMode): SceneObject[] {
  return objects;
}
