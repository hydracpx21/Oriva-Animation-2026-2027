import type { ID, Project, SceneEntry, SceneObject } from '../../types';
import { UI2D_DEFAULT_VIEW, UI2D_WORLD_HEIGHT } from './ui2dSync';

export type EngineMode = '2d' | '3d';

export function resolveEngineMode(project?: Project | null): EngineMode {
  return project?.engineMode === '2d' ? '2d' : '3d';
}

export function isUi2DObject(obj: SceneObject | null | undefined): boolean {
  return Boolean(obj?.ui2d);
}

export function is2DOnlyObject(obj: SceneObject | null | undefined): boolean {
  if (!obj) return false;
  if (obj.ui2d || obj.isSprite2d) return true;
  if (obj.godotNode?.mode === '2d') return true;
  return false;
}

export function is3DOnlyObject(obj: SceneObject | null | undefined): boolean {
  if (!obj) return false;
  if (obj.godotNode?.mode === '3d') return true;
  if (obj.kind === 'mesh' && !obj.isSprite2d) return true;
  if (obj.kind === 'armature' || obj.kind === 'terrain' || obj.kind === 'cloth' || obj.kind === 'hair') {
    return true;
  }
  if (obj.kind === 'camera') {
    if (obj.camera?.xrEnabled) return true;
    if (obj.godotNode?.mode === '2d') return false;
    return obj.camera?.projection !== 'orthographic';
  }
  if (obj.kind === 'particles' || obj.kind === 'vfx') {
    return obj.godotNode?.mode !== '2d';
  }
  if (obj.kind === 'light') {
    return obj.godotNode?.mode !== '2d';
  }
  return false;
}

function isDirectMatchForMode(obj: SceneObject, mode: EngineMode): boolean {
  if (mode === '2d') {
    return !is3DOnlyObject(obj);
  }
  // 3D world scene graph excludes 2D sprites, 2D nodes, and Canvas 2D UI/HUD controls
  // (2D UI/HUD controls live in the dedicated Canvas 2D HUD overlay, not the 3D WebGL world).
  return !is2DOnlyObject(obj);
}

/**
 * Enforces strict separation between 2D and 3D scene graphs:
 * - In 2D mode: 3D meshes, lights, armatures, terrains, cloth, hair, particles, and Camera3D/XRCamera3D are excluded.
 * - In 3D mode: 2D sprites, 2D nodes, and Canvas 2D HUD controls are excluded from the 3D world scene
 *   (HUD elements are rendered and edited through the Canvas 2D HUD layer instead).
 */
export function isObjectCompatibleWithMode(
  obj: SceneObject | null | undefined,
  mode?: EngineMode,
  allObjects?: SceneObject[],
): boolean {
  if (!obj) return false;
  const resolvedMode: EngineMode = mode ?? '3d';
  if (!isDirectMatchForMode(obj, resolvedMode)) return false;

  if (allObjects?.length) {
    const byId = new Map(allObjects.map((item) => [item.id, item]));
    const visited = new Set<string>([obj.id]);
    let curParentId = obj.parentId ?? obj.boneAttachment?.armatureId ?? null;
    while (curParentId) {
      if (visited.has(curParentId)) break;
      visited.add(curParentId);
      const parent = byId.get(curParentId);
      if (!parent) break;
      if (!isDirectMatchForMode(parent, resolvedMode)) return false;
      curParentId = parent.parentId ?? parent.boneAttachment?.armatureId ?? null;
    }
  }
  return true;
}

export function filterObjectsForMode(objects: SceneObject[], mode?: EngineMode): SceneObject[] {
  const resolvedMode: EngineMode = mode ?? '3d';
  return objects.filter((obj) => isObjectCompatibleWithMode(obj, resolvedMode, objects));
}

export function getAvailable2DScenes(project?: Project | null): SceneEntry[] {
  if (!project?.scenes?.length) return [];
  return project.scenes.filter((sc) => sc.engineMode === '2d' && sc.id !== project.activeSceneId);
}

export function resolveHudScene(project?: Project | null): SceneEntry | null {
  if (!project) return null;
  if (resolveEngineMode(project) === '2d') return null;
  if (!project.scenes?.length) return null;
  if (project.hudSceneId) {
    const explicit = project.scenes.find((sc) => sc.id === project.hudSceneId && sc.engineMode === '2d');
    if (explicit) return explicit;
  }
  return null;
}

/**
 * Converts a non-UI 2D sprite created inside a 2D scene into a Canvas 2D HUD preview control
 * when that 2D scene is mounted as HUD over a 3D viewport/camera.
 */
function adaptSprite2dToHudPreview(obj: SceneObject, project: Project): SceneObject | null {
  if (!obj.isSprite2d || obj.ui2d) return null;
  const mat = obj.mesh?.materialId
    ? project.materials.find((m) => m.id === obj.mesh?.materialId)
    : undefined;
  const texId = mat?.textureId ?? null;
  const viewH = UI2D_DEFAULT_VIEW.height;
  const pxPerUnit = viewH / UI2D_WORLD_HEIGHT;
  const pos = obj.transform.position ?? [0, 0, 0];
  const scale = obj.transform.scale ?? [1, 1, 1];
  let worldW = 1.6;
  let worldH = 1.6;
  if (obj.mesh?.positions?.length) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < obj.mesh.positions.length; i += 3) {
      const x = obj.mesh.positions[i];
      const y = obj.mesh.positions[i + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (Number.isFinite(minX) && Number.isFinite(maxX)) worldW = Math.max(0.25, maxX - minX);
    if (Number.isFinite(minY) && Number.isFinite(maxY)) worldH = Math.max(0.25, maxY - minY);
  }
  const width = Math.max(24, Math.round(worldW * Math.abs(scale[0] || 1) * pxPerUnit));
  const height = Math.max(24, Math.round(worldH * Math.abs(scale[1] || 1) * pxPerUnit));
  return {
    ...obj,
    ui2d: {
      kind: 'texture_rect',
      anchor: 'center',
      offsetX: Math.round((pos[0] || 0) * pxPerUnit),
      offsetY: Math.round(-(pos[1] || 0) * pxPerUnit),
      width,
      height,
      zIndex: Math.round((pos[2] || 0) * 10) + 4,
      opacity: mat?.opacity ?? 1,
      textureId: texId,
      objectFit: 'contain',
      bgColor: texId ? 'transparent' : (mat?.color ?? '#38bdf8'),
      borderColor: 'transparent',
      borderWidth: 0,
      borderRadius: 4,
    },
  };
}

export interface ResolvedHudData {
  objects: SceneObject[];
  sourceSceneId: string | null;
  sourceSceneName: string | null;
  collectionVisibility: Map<string, boolean>;
}

/**
 * Resolves all Canvas 2D / HUD objects that should render on screen:
 * - In 2D mode: UI controls in the active 2D scene.
 * - In 3D mode (when HUD is enabled): UI controls + adapted 2D elements from the linked 2D scene
 *   plus any HUD controls stored directly in the active scene's HUD layer.
 */
export function resolveHudSourceObjects(
  project?: Project | null,
  options?: { ignoreHudEnabled?: boolean },
): ResolvedHudData {
  const emptyCols = new Map<string, boolean>();
  if (!project) {
    return { objects: [], sourceSceneId: null, sourceSceneName: null, collectionVisibility: emptyCols };
  }
  const mode = resolveEngineMode(project);
  if (mode === '2d') {
    const cols = new Map(project.collections.map((c) => [c.id, c.visible]));
    const objects = filterObjectsForMode(project.objects, '2d').filter((o) => Boolean(o.ui2d));
    return {
      objects,
      sourceSceneId: project.activeSceneId ?? null,
      sourceSceneName: null,
      collectionVisibility: cols,
    };
  }

  const linkedScene = resolveHudScene(project);
  const cols = new Map<string, boolean>();
  for (const c of project.collections) cols.set(c.id, c.visible);
  if (linkedScene) {
    for (const c of linkedScene.collections) cols.set(c.id, c.visible);
  }

  if (!options?.ignoreHudEnabled && project.hudEnabled === false) {
    return {
      objects: [],
      sourceSceneId: linkedScene?.id ?? null,
      sourceSceneName: linkedScene?.name ?? null,
      collectionVisibility: cols,
    };
  }

  const result: SceneObject[] = [];
  const seen = new Set<string>();

  if (linkedScene) {
    const compatible2d = filterObjectsForMode(linkedScene.objects, '2d');
    for (const o of compatible2d) {
      if (o.ui2d) {
        result.push(o);
        seen.add(o.id);
      } else if (o.isSprite2d) {
        const adapted = adaptSprite2dToHudPreview(o, project);
        if (adapted) {
          result.push(adapted);
          seen.add(adapted.id);
        }
      }
    }
  }

  for (const o of project.objects) {
    if (o.ui2d && !seen.has(o.id)) {
      result.push(o);
      seen.add(o.id);
    }
  }

  return {
    objects: result,
    sourceSceneId: linkedScene?.id ?? null,
    sourceSceneName: linkedScene?.name ?? null,
    collectionVisibility: cols,
  };
}

export interface FoundProjectObject {
  obj: SceneObject;
  sceneId: ID | null;
  sceneName: string | null;
  allObjects: SceneObject[];
}

export function findObjectInProjectOrHud(
  project: Project | null | undefined,
  id: ID | null | undefined,
): FoundProjectObject | null {
  if (!project || !id) return null;
  const mode = resolveEngineMode(project);
  const inActive = project.objects.find((o) => o.id === id);
  if (inActive) {
    if (isObjectCompatibleWithMode(inActive, mode, project.objects) || Boolean(inActive.ui2d)) {
      return {
        obj: inActive,
        sceneId: null,
        sceneName: project.scenes?.find((sc) => sc.id === project.activeSceneId)?.name ?? null,
        allObjects: project.objects,
      };
    }
  }
  const hudScene = resolveHudScene(project);
  if (hudScene) {
    const inHud = hudScene.objects.find((o) => o.id === id);
    if (inHud) {
      const adapted = !inHud.ui2d && inHud.isSprite2d ? adaptSprite2dToHudPreview(inHud, project) : null;
      return {
        obj: adapted ?? inHud,
        sceneId: hudScene.id,
        sceneName: hudScene.name,
        allObjects: hudScene.objects,
      };
    }
  }
  return null;
}

export function isHudObject(project: Project | null | undefined, obj: SceneObject | null | undefined): boolean {
  if (!obj) return false;
  if (obj.ui2d) return true;
  const hudScene = resolveHudScene(project);
  return Boolean(hudScene && hudScene.objects.some((o) => o.id === obj.id));
}

export function buildHudHierarchyLookup(
  project: Project | null | undefined,
  hudObjects: SceneObject[],
): Map<string, SceneObject> {
  const byId = new Map<string, SceneObject>();
  if (project) {
    const hudScene = resolveHudScene(project);
    if (hudScene) {
      for (const o of hudScene.objects) byId.set(o.id, o);
    }
    for (const o of project.objects) byId.set(o.id, o);
  }
  for (const o of hudObjects) byId.set(o.id, o);
  return byId;
}

export function isUi2DVisibleInHierarchy(
  obj: SceneObject,
  lookup: Map<string, SceneObject>,
  collectionVisibility: Map<string, boolean>,
  getVisibilityOverride?: (id: string) => boolean | undefined,
): boolean {
  const visited = new Set<string>();
  let cur: SceneObject | undefined = obj;
  while (cur) {
    if (visited.has(cur.id)) break;
    visited.add(cur.id);
    if (!(collectionVisibility.get(cur.collectionId) ?? true)) return false;
    const ov = getVisibilityOverride ? getVisibilityOverride(cur.id) : undefined;
    const selfVisible = ov !== undefined ? ov : cur.visible !== false;
    if (!selfVisible) return false;
    cur = cur.parentId ? lookup.get(cur.parentId) : undefined;
  }
  return true;
}

