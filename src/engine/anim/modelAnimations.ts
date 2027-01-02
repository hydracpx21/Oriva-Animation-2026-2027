import { create } from 'zustand';
import type { ActionData, ID, Project, SceneObject } from '../../types';
import { getModelHierarchyRoot, getModelSubtree } from '../scene/modelHierarchy';
import { uid } from '../../lib/utils';

export interface ModelAnimationInfo {
  rootObj: SceneObject | null;
  targetObj: SceneObject | null;
  isArmature: boolean;
  /** All clips linked to this model (both original and extracted). */
  clips: ActionData[];
  /** Original clips preserved from the model (not extracted copies). */
  originalClips: ActionData[];
  /** Map of originalActionId -> extracted editable copy in the Animation editor. */
  extractedBySourceId: Record<ID, ActionData>;
}

export function resolveModelAnimationInfo(
  project: Project | null,
  objectIds: ID[],
): ModelAnimationInfo {
  if (!project || !objectIds.length) {
    return {
      rootObj: null,
      targetObj: null,
      isArmature: false,
      clips: [],
      originalClips: [],
      extractedBySourceId: {},
    };
  }

  let selected: SceneObject | null = null;
  for (const id of objectIds) {
    const found = project.objects.find((o) => o.id === id);
    if (found) {
      selected = found;
      break;
    }
  }
  if (!selected) {
    return {
      rootObj: null,
      targetObj: null,
      isArmature: false,
      clips: [],
      originalClips: [],
      extractedBySourceId: {},
    };
  }

  const rootObj = getModelHierarchyRoot(project.objects, selected.id) ?? selected;
  const subtree = getModelSubtree(project.objects, rootObj.id);
  const subtreeIds = new Set<ID>(subtree.map((o) => o.id));
  subtreeIds.add(rootObj.id);
  subtreeIds.add(selected.id);

  // Include any linked armature referenced via skin or boneAttachment.
  for (const obj of [...subtree, selected]) {
    if (obj.skin?.armatureId) {
      subtreeIds.add(obj.skin.armatureId);
      const armRoot = getModelHierarchyRoot(project.objects, obj.skin.armatureId);
      if (armRoot) {
        subtreeIds.add(armRoot.id);
        for (const sub of getModelSubtree(project.objects, armRoot.id)) {
          subtreeIds.add(sub.id);
        }
      }
    }
    if (obj.boneAttachment?.armatureId) {
      subtreeIds.add(obj.boneAttachment.armatureId);
    }
  }

  let targetObj: SceneObject | null = null;
  if (selected.kind === 'armature' && selected.armature) {
    targetObj = selected;
  } else if (selected.skin?.armatureId) {
    targetObj = project.objects.find((o) => o.id === selected!.skin!.armatureId) ?? null;
  }
  if (!targetObj) {
    targetObj =
      subtree.find((o) => o.kind === 'armature' && Boolean(o.armature))
      ?? Array.from(subtreeIds)
        .map((id) => project.objects.find((o) => o.id === id))
        .find((o): o is SceneObject => Boolean(o && o.kind === 'armature' && o.armature))
      ?? rootObj;
  }

  const isArmature = targetObj?.kind === 'armature' && Boolean(targetObj.armature);

  const clips: ActionData[] = [];
  const seen = new Set<ID>();
  for (const act of project.actions) {
    if (seen.has(act.id)) continue;
    const matchesSource = Boolean(act.sourceObjectId && subtreeIds.has(act.sourceObjectId));
    const matchesTrack = act.tracks.some((t) => subtreeIds.has(t.targetId));
    if (matchesSource || matchesTrack) {
      seen.add(act.id);
      clips.push(act);
    }
  }

  const extractedBySourceId: Record<ID, ActionData> = {};
  const originalClips: ActionData[] = [];
  for (const act of clips) {
    if (act.extractedFromActionId) {
      extractedBySourceId[act.extractedFromActionId] = act;
    } else {
      originalClips.push(act);
    }
  }

  // Fallback: if an extracted copy's source was deleted or came from another model, still map globally.
  for (const act of project.actions) {
    if (act.extractedFromActionId && !extractedBySourceId[act.extractedFromActionId]) {
      extractedBySourceId[act.extractedFromActionId] = act;
    }
  }

  return { rootObj, targetObj, isArmature, clips, originalClips, extractedBySourceId };
}

export function deepCloneAction(
  source: ActionData,
  overrides?: Partial<Pick<ActionData, 'name' | 'sourceObjectId' | 'extractedFromActionId'>>,
): ActionData {
  return {
    id: uid('act_'),
    name: overrides?.name ?? source.name,
    frameStart: source.frameStart,
    frameEnd: source.frameEnd,
    loop: source.loop,
    sourceObjectId: overrides?.sourceObjectId !== undefined ? overrides.sourceObjectId : (source.sourceObjectId ?? null),
    extractedFromActionId: overrides?.extractedFromActionId !== undefined ? overrides.extractedFromActionId : (source.extractedFromActionId ?? null),
    tracks: source.tracks.map((t) => ({
      id: uid('trk_'),
      targetId: t.targetId,
      path: t.path,
      keys: t.keys.map((k) => ({
        id: uid('key_'),
        frame: k.frame,
        value: [...k.value],
        interp: k.interp,
        handleIn: [k.handleIn[0], k.handleIn[1]],
        handleOut: [k.handleOut[0], k.handleOut[1]],
      })),
    })),
  };
}

export function formatClipDuration(clip: Pick<ActionData, 'frameStart' | 'frameEnd'>, fps = 30): {
  frames: number;
  seconds: string;
} {
  const frames = Math.max(1, Math.round((clip.frameEnd ?? 0) - (clip.frameStart ?? 0)));
  const seconds = `${(frames / Math.max(1, fps)).toFixed(1)}s`;
  return { frames, seconds };
}

export interface AnimDragPayload {
  actionId: ID;
  actionName: string;
  targetObjectId: ID | null;
  frames: number;
  seconds: string;
  isExtracted: boolean;
}

interface AnimDragState {
  active: boolean;
  payload: AnimDragPayload | null;
  x: number;
  y: number;
  overDropzone: boolean;
  startDrag: (payload: AnimDragPayload, x: number, y: number) => void;
  updatePointer: (x: number, y: number, overDropzone: boolean) => void;
  endDrag: () => void;
}

export const useAnimDrag = create<AnimDragState>((set) => ({
  active: false,
  payload: null,
  x: 0,
  y: 0,
  overDropzone: false,
  startDrag: (payload, x, y) => set({ active: true, payload, x, y, overDropzone: false }),
  updatePointer: (x, y, overDropzone) => set({ x, y, overDropzone }),
  endDrag: () => set({ active: false, payload: null, overDropzone: false }),
}));

export function isPointInsideAnimDropzone(clientX: number, clientY: number): boolean {
  if (typeof document === 'undefined') return false;
  const zones = document.querySelectorAll<HTMLElement>('[data-anim-dropzone="true"]');
  for (const zone of zones) {
    const rect = zone.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
      return true;
    }
  }
  return false;
}
