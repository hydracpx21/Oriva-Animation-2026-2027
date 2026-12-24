import { create } from 'zustand';
import type {
  ActionData, AudioClip, CollectionData, DialogueLine, EditMode, ExpressionWeights, ID, LightData, MaterialData,
  MaterialStyleData, MeshData, ModifierData, ObjectMotionStyle, Project, ProjectStyleSettings,
  SceneObject, SculptSettings, SelectMode, SelectionState, TextureAsset, ToolId, Transform,
  Vec3, Workspace,
} from '../types';
import {
  baseObject, clamp, createEmptyProject, createMeshObject, defaultMaterial, hexToRgb, uid,
} from '../lib/utils';
import { normalizeMaterialStyle, normalizeObjectMotionStyle, normalizeProjectStyle } from '../engine/style/animationStyle';
import { bounds, createPrimitive, getVertex } from '../engine/geometry/meshData';
import {
  bevelFaces, extrudeFaces, fillHoles, flipFaces, insetFaces, loopCut, mergeSelected, subdivideFaces,
} from '../engine/edit/meshOps';
import { createHumanoidArmature, createMannequinMesh, defaultExpressions, skinBinding } from '../engine/rig/humanoid';
import { defaultModifier } from '../engine/modifiers/modifiers';
import { keyframeLabel, objectChannelValue } from '../engine/anim/channels';
import { ensureTrack, removeKeyframe, removeTrack, setKeyframe } from '../engine/anim/anim';
import { bakeDialogueToAction } from '../engine/audio/lipSync';
import { aimRotationAt, computeCameraMove, resolveCamera, type CameraMoveKind } from '../engine/camera/cinematic';
import { clock } from './clock';
import { notify } from './toastStore';

export const PRIMITIVE_LABELS: Record<string, string> = {
  cube: 'Cubo', plane: 'Plano', grid: 'Grade', circle: 'Círculo', cylinder: 'Cilindro',
  cone: 'Cone', sphere: 'Esfera', icosphere: 'Icoesfera', torus: 'Toro', capsule: 'Cápsula',
};

const emptySelection = (): SelectionState => ({ objectIds: [], vertices: [], edges: [], faces: [], boneId: null });

interface StudioState {
  project: Project | null;
  revision: number;
  past: Project[];
  future: Project[];
  dirty: boolean;
  selection: SelectionState;
  mode: EditMode;
  selectMode: SelectMode;
  tool: ToolId;
  workspace: Workspace;
  transformSpace: 'world' | 'local';
  snap: boolean;
  showOverlays: boolean;
  shading: 'solid' | 'material' | 'wireframe' | 'rendered';
  cameraView: boolean;
  orthographic: boolean;
  autoKey: boolean;
  sculpt: SculptSettings;
  console: string[];
  bottomTab: 'timeline' | 'dope' | 'graph' | 'audio' | 'assets' | 'console';
  activeMaterialId: string | null;
  historyLabel: string;

  openProject: (project: Project) => void;
  closeProject: () => void;
  markSaved: () => void;
  renameProject: (name: string) => void;

  mutate: (label: string, fn: (p: Project) => void, coalesce?: boolean) => void;
  pushHistory: () => void;
  undo: () => void;
  redo: () => void;

  setSelection: (ids: string[], additive?: boolean) => void;
  setBone: (id: string | null) => void;
  setMode: (mode: EditMode) => void;
  setSelectMode: (m: SelectMode) => void;
  setTool: (t: ToolId) => void;
  setWorkspace: (w: Workspace) => void;
  setTransformSpace: (s: 'world' | 'local') => void;
  setSnap: (v: boolean) => void;
  setShowOverlays: (v: boolean) => void;
  setShading: (s: 'solid' | 'material' | 'wireframe' | 'rendered') => void;
  setCameraView: (v: boolean) => void;
  setActiveCamera: (id: ID | null) => void;
  addCameraMotion: (kind: CameraMoveKind, duration: number) => void;
  aimCameraAt: (cameraId: ID, targetId: ID) => void;
  setOrthographic: (v: boolean) => void;
  setAutoKey: (v: boolean) => void;
  setSculpt: (s: Partial<SculptSettings>) => void;
  setBottomTab: (t: 'timeline' | 'dope' | 'graph' | 'audio' | 'assets' | 'console') => void;
  setActiveMaterial: (id: string | null) => void;
  log: (msg: string) => void;

  updateObject: (id: ID, patch: Partial<SceneObject>, coalesce?: boolean) => void;
  setTransform: (id: ID, t: Transform, coalesce?: boolean) => void;
  addObject: (obj: SceneObject, label?: string) => void;
  addPrimitive: (kind: string) => void;
  addLight: (type: LightData['type']) => void;
  addCamera: () => void;
  addArmature: () => void;
  addCharacter: () => void;
  addParticles: () => void;
  addCloth: () => void;
  addHair: () => void;
  addEmpty: () => void;
  duplicateSelected: () => void;
  deleteSelected: () => void;
  setParent: (id: ID, parentId: ID | null) => void;
  setCollection: (id: ID, collectionId: ID) => void;
  toggleVisible: (id: ID) => void;
  toggleLock: (id: ID) => void;
  togglePhysics: (id: ID) => void;
  setObjectPhysics: (id: ID, patch: Partial<NonNullable<SceneObject['physics']>>, coalesce?: boolean) => void;

  addCollection: (name?: string) => void;
  renameCollection: (id: ID, name: string) => void;
  toggleCollection: (id: ID) => void;
  deleteCollection: (id: ID) => void;

  addModifier: (id: ID, type: ModifierData['type']) => void;
  updateModifier: (id: ID, modId: ID, patch: Partial<ModifierData>, coalesce?: boolean) => void;
  removeModifier: (id: ID, modId: ID) => void;
  moveModifier: (id: ID, modId: ID, dir: -1 | 1) => void;

  addMaterial: () => void;
  updateMaterial: (id: ID, patch: Partial<MaterialData>, coalesce?: boolean) => void;
  deleteMaterial: (id: ID) => void;
  assignMaterial: (objectId: ID, materialId: ID) => void;
  addTexture: (name: string, dataUrl: string, width: number, height: number) => ID;
  removeTexture: (id: ID) => void;

  replaceMesh: (id: ID, mesh: MeshData, history?: boolean) => void;
  applyMeshTool: (tool: ToolId, amount?: number) => boolean;

  addAction: () => void;
  duplicateAction: () => void;
  deleteAction: (id: ID) => void;
  setActiveAction: (id: ID) => void;
  renameAction: (id: ID, name: string) => void;
  setActionRange: (id: ID, start: number, end: number) => void;
  keyframeObject: (id: ID, paths: string[]) => void;
  keyframeBone: (id: ID, boneId: ID) => void;
  setBonePose: (id: ID, boneId: ID, pose: Vec3, coalesce?: boolean) => void;
  resetPose: (id: ID) => void;
  setExpression: (id: ID, key: keyof ExpressionWeights, value: number, coalesce?: boolean) => void;
  deleteKeysAtFrame: (id: ID) => void;
  updateKeyframe: (trackId: ID, keyId: ID, patch: Partial<{ frame: number; value: number[]; handleIn: [number, number]; handleOut: [number, number]; interp: 'bezier' | 'linear' | 'constant' }>, coalesce?: boolean) => void;
  deleteKeyframe: (trackId: ID, keyId: ID) => void;
  deleteTrack: (trackId: ID) => void;
  setMaterialNodes: (materialId: ID, nodes: MaterialData['nodes']) => void;
  setTrackInterpolation: (trackIds: ID[], interp: 'bezier' | 'linear' | 'constant') => void;
  importObjects: (objects: SceneObject[], materials: MaterialData[], textures?: TextureAsset[]) => void;
  updateRender: (patch: Partial<Project['render']>, coalesce?: boolean) => void;
  updateEnvironment: (patch: Partial<Project['environment']>, coalesce?: boolean) => void;
  updatePhysics: (patch: Partial<Project['physics']>, coalesce?: boolean) => void;
  updateProjectStyle: (patch: Partial<ProjectStyleSettings>, coalesce?: boolean) => void;
  updateMaterialStyle: (materialId: ID, patch: Partial<MaterialStyleData>, coalesce?: boolean) => void;
  updateObjectMotionStyle: (objectId: ID, patch: Partial<ObjectMotionStyle>, coalesce?: boolean) => void;

  addAudioClip: (clip: AudioClip) => void;
  updateAudioClip: (clipId: ID, patch: Partial<AudioClip>, coalesce?: boolean) => void;
  removeAudioClip: (clipId: ID) => void;
  addDialogue: (dialogue: DialogueLine) => void;
  updateDialogue: (dialogueId: ID, patch: Partial<DialogueLine>, coalesce?: boolean) => void;
  removeDialogue: (dialogueId: ID) => void;
  importDialogues: (lines: DialogueLine[]) => void;
  bakeDialogueLipSync: (dialogueId: ID, intensityScale?: number) => number;
}

let coalesceState = { label: '', time: 0 };

const activeActionOf = (p: Project) => p.actions.find((a) => a.id === p.activeActionId) ?? p.actions[0];

function nextName(project: Project, base: string): string {
  const names = new Set(project.objects.map((o) => o.name));
  let i = 1;
  while (names.has(`${base}.${String(i).padStart(3, '0')}`)) i++;
  return `${base}.${String(i).padStart(3, '0')}`;
}

function ensureDefaultMaterial(p: Project): MaterialData {
  if (!p.materials.length) {
    const m = defaultMaterial('Material base');
    m.color = '#b9c1cf';
    p.materials.push(m);
    return m;
  }
  return p.materials[0];
}

export const useStudio = create<StudioState>((set, get) => ({
  project: null,
  revision: 0,
  past: [],
  future: [],
  dirty: false,
  selection: emptySelection(),
  mode: 'object',
  selectMode: 'vertex',
  tool: 'select',
  workspace: 'layout',
  transformSpace: 'world',
  snap: false,
  showOverlays: true,
  shading: 'material',
  cameraView: false,
  orthographic: false,
  autoKey: false,
  sculpt: { radius: 0.25, strength: 0.5, symmetryX: false },
  console: [],
  bottomTab: 'timeline',
  activeMaterialId: null,
  historyLabel: '',

  openProject: (project) => {
    const action = activeActionOf(project);
    clock.setRange(action.frameStart, action.frameEnd);
    clock.setFps(project.render.fps);
    clock.setFrame(action.frameStart);
    clock.pause();
    set({
      project, revision: get().revision + 1, past: [], future: [], dirty: false,
      selection: emptySelection(), mode: 'object', workspace: 'layout', tool: 'select',
      activeMaterialId: project.materials[0]?.id ?? null,
      console: [`Projeto “${project.name}” aberto.`],
    });
  },
  closeProject: () => {
    clock.pause();
    set({ project: null, selection: emptySelection(), past: [], future: [], dirty: false });
  },
  markSaved: () => set({ dirty: false }),
  renameProject: (name) => get().mutate('Renomear projeto', (p) => { p.name = name; }),

  mutate: (label, fn, coalesce = false) => {
    const project = get().project;
    if (!project) return;
    const next = structuredClone(project);
    fn(next);
    next.updatedAt = Date.now();
    const now = Date.now();
    let past = get().past;
    const coalescing = coalesce && coalesceState.label === label && now - coalesceState.time < 900;
    if (!coalescing) past = [...past, project].slice(-80);
    coalesceState = { label, time: now };
    set({ project: next, revision: get().revision + 1, past, future: [], dirty: true, historyLabel: label });
    const action = activeActionOf(next);
    if (action) clock.setRange(action.frameStart, action.frameEnd);
  },

  pushHistory: () => {
    const project = get().project;
    if (!project) return;
    set({ past: [...get().past, project].slice(-80), future: [], dirty: true });
    coalesceState = { label: '__push__', time: 0 };
  },

  undo: () => {
    const { past, project, future } = get();
    if (!past.length || !project) return;
    const prev = past[past.length - 1];
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future].slice(0, 80), revision: get().revision + 1, dirty: true });
    const action = activeActionOf(prev);
    if (action) clock.setRange(action.frameStart, action.frameEnd);
    const ids = new Set(prev.objects.map((o) => o.id));
    const sel = get().selection;
    if (sel.objectIds.some((id) => !ids.has(id))) set({ selection: { ...sel, objectIds: sel.objectIds.filter((id) => ids.has(id)) } });
  },

  redo: () => {
    const { future, project, past } = get();
    if (!future.length || !project) return;
    const next = future[0];
    set({ project: next, future: future.slice(1), past: [...past, project].slice(-80), revision: get().revision + 1, dirty: true });
  },

  setSelection: (ids, additive = false) => {
    const cur = get().selection;
    let objectIds: string[];
    if (additive) {
      objectIds = [...cur.objectIds];
      for (const id of ids) {
        const i = objectIds.indexOf(id);
        if (i >= 0) objectIds.splice(i, 1); else objectIds.push(id);
      }
    } else objectIds = [...ids];
    set({ selection: { ...emptySelection(), objectIds } });
  },
  setBone: (boneId) => set({ selection: { ...get().selection, boneId } }),
  setMode: (mode) => set({ mode, selection: { ...emptySelection(), objectIds: get().selection.objectIds }, tool: mode === 'sculpt' ? 'sculptDraw' : get().tool }),
  setSelectMode: (selectMode) => set({ selectMode, selection: { ...get().selection, vertices: [], edges: [], faces: [] } }),
  setTool: (tool) => set({ tool }),
  setWorkspace: (workspace) => {
    const mode: EditMode = workspace === 'sculpt' ? 'sculpt' : workspace === 'rig' ? 'pose' : workspace === 'model' ? 'edit' : 'object';
    set({ workspace, mode, selection: { ...emptySelection(), objectIds: get().selection.objectIds } });
    if (workspace === 'animate') clock.pause();
  },
  setTransformSpace: (transformSpace) => set({ transformSpace }),
  setSnap: (snap) => set({ snap }),
  setShowOverlays: (showOverlays) => set({ showOverlays }),
  setShading: (shading) => set({ shading }),
  setCameraView: (cameraView) => set({ cameraView }),
  setActiveCamera: (activeCameraId) => {
    const project = get().project;
    if (!project || project.activeCameraId === activeCameraId) return;
    set({ project: { ...project, activeCameraId, updatedAt: Date.now() }, revision: get().revision + 1, dirty: true });
  },
  addCameraMotion: (kind, durationFrames) => {
    const p = get().project;
    if (!p) return;
    const selected = p.objects.find((o) => o.id === get().selection.objectIds[0] && o.kind === 'camera');
    const cameraObj = selected ?? p.objects.find((o) => o.id === p.activeCameraId && o.kind === 'camera') ?? p.objects.find((o) => o.kind === 'camera');
    if (!cameraObj?.camera) return;
    const duration = Math.max(2, Math.round(durationFrames));
    const start = Math.round(clock.frame);
    const end = start + duration;
    const move = computeCameraMove(cameraObj, kind);
    get().mutate(`Movimento de câmera · ${kind}`, (proj) => {
      const obj = proj.objects.find((o) => o.id === cameraObj.id);
      const action = activeActionOf(proj);
      if (!obj || !action) return;
      if (kind === 'dollyIn' || kind === 'dollyOut' || kind === 'trackLeft' || kind === 'trackRight') {
        setKeyframe(action, obj.id, 'position', start, obj.transform.position, 'bezier');
        setKeyframe(action, obj.id, 'position', end, move.position, 'bezier');
      } else if (kind === 'panLeft' || kind === 'panRight' || kind === 'tiltUp' || kind === 'tiltDown') {
        setKeyframe(action, obj.id, 'rotation', start, obj.transform.rotation, 'bezier');
        setKeyframe(action, obj.id, 'rotation', end, move.rotation, 'bezier');
      } else if (kind === 'zoomIn' || kind === 'zoomOut') {
        setKeyframe(action, obj.id, 'camera.fov', start, [resolveCamera(obj.camera).fov], 'bezier');
        setKeyframe(action, obj.id, 'camera.fov', end, [move.fov ?? resolveCamera(obj.camera).fov], 'bezier');
      } else {
        setKeyframe(action, obj.id, 'position', start, obj.transform.position, 'bezier');
        setKeyframe(action, obj.id, 'position', end, move.position, 'bezier');
        setKeyframe(action, obj.id, 'rotation', start, obj.transform.rotation, 'bezier');
        setKeyframe(action, obj.id, 'rotation', end, move.rotation, 'bezier');
      }
      action.frameEnd = Math.max(action.frameEnd, end);
      proj.render.frameEnd = Math.max(proj.render.frameEnd, end);
    });
    clock.setRange(Math.min(clock.start, start), Math.max(clock.end, end));
    set({ dirty: true });
  },
  aimCameraAt: (cameraId, targetId) => {
    const p = get().project;
    if (!p) return;
    const cameraObj = p.objects.find((o) => o.id === cameraId && o.kind === 'camera');
    const target = p.objects.find((o) => o.id === targetId);
    if (!cameraObj || !target) return;
    const rotation = aimRotationAt(cameraObj, target);
    get().setTransform(cameraId, { ...cameraObj.transform, rotation }, false);
  },
  setOrthographic: (orthographic) => set({ orthographic }),
  setAutoKey: (autoKey) => set({ autoKey }),
  setSculpt: (s) => set({ sculpt: { ...get().sculpt, ...s } }),
  setBottomTab: (bottomTab) => set({ bottomTab }),
  setActiveMaterial: (activeMaterialId) => set({ activeMaterialId }),
  log: (msg) => set({ console: [`${new Date().toLocaleTimeString('pt-BR')}  ${msg}`, ...get().console].slice(0, 200) }),

  updateObject: (id, patch, coalesce) => get().mutate('Editar objeto', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (obj) Object.assign(obj, patch);
  }, coalesce),

  setTransform: (id, t, coalesce = true) => {
    get().mutate('Transformar', (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj) return;
      obj.transform = t;
      if (get().autoKey) {
        const action = activeActionOf(p);
        if (action) {
          setKeyframe(action, id, 'position', clock.frame, t.position);
          setKeyframe(action, id, 'rotation', clock.frame, t.rotation);
          setKeyframe(action, id, 'scale', clock.frame, t.scale);
        }
      }
    }, coalesce);
  },

  addObject: (obj, label = 'Adicionar objeto') => get().mutate(label, (p) => {
    p.objects.push(obj);
    set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
  }),

  addPrimitive: (kind) => {
    const p = get().project;
    if (!p) return;
    const collectionId = p.collections[0]?.id ?? '';
    const label = PRIMITIVE_LABELS[kind] ?? kind;
    get().mutate(`Adicionar ${label}`, (proj) => {
      const mat = ensureDefaultMaterial(proj);
      const mesh = createPrimitive(kind);
      const obj = createMeshObject({ ...mesh, primitive: kind as any }, nextName(proj, PRIMITIVE_LABELS[kind] ?? 'Objeto'), collectionId, mat.id);
      const b = bounds(mesh);
      if (b.min[1] < -0.0001) obj.transform.position = [0, -b.min[1], 0];
      const isFloor = kind === 'plane' || kind === 'grid';
      obj.physics = isFloor
        ? { enabled: false, mass: 0, gravity: false, isStatic: true }
        : { enabled: true, mass: 1, gravity: true, isStatic: false };
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] }, activeMaterialId: mat.id });
    });
    get().log(`Objeto criado: ${label}`);
    notify(`${label} adicionado à cena.`, { title: 'Objeto adicionado', variant: 'success' });
  },

  addLight: (type) => {
    const p = get().project;
    if (!p) return;
    const lightLabel = type === 'directional' ? 'Sol' : type === 'spot' ? 'Spot' : type === 'area' ? 'Área' : type === 'ambient' ? 'Ambiente' : 'Ponto';
    get().mutate('Adicionar luz', (proj) => {
      const obj = baseObject('light', nextName(proj, lightLabel), p.collections[0]?.id ?? '');
      obj.transform.position = [2.5, 3.5, 2.5];
      obj.light = {
        type, color: '#ffffff', intensity: type === 'ambient' ? 0.4 : 8, distance: 0, decay: 2,
        angle: 0.6, penumbra: 0.4, castShadow: true, width: 1, height: 1,
      };
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    notify(`Luz "${lightLabel}" adicionada à cena.`, { title: 'Iluminação atualizada', variant: 'success' });
  },

  addCamera: () => {
    const p = get().project;
    if (!p) return;
    get().mutate('Adicionar câmera', (proj) => {
      const obj = baseObject('camera', nextName(proj, 'Câmera'), p.collections[0]?.id ?? '');
      obj.transform.position = [3.5, 2.2, 4.5];
      obj.camera = resolveCamera({
        projection: 'perspective', fov: 40, near: 0.1, far: 500, orthoSize: 4,
        dofEnabled: false, dofFocus: 5, dofAperture: 2.8,
      });
      proj.objects.push(obj);
      proj.activeCameraId = obj.id;
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    notify('Nova câmera adicionada e definida como ativa.', { title: 'Câmera adicionada', variant: 'success' });
  },

  addArmature: () => {
    const p = get().project;
    if (!p) return;
    get().mutate('Adicionar esqueleto', (proj) => {
      const obj = baseObject('armature', nextName(proj, 'Armadura'), p.collections[0]?.id ?? '');
      obj.armature = createHumanoidArmature();
      obj.physics = { enabled: true, mass: 1, gravity: true, isStatic: false };
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] }, mode: 'pose', workspace: 'rig' });
    });
    notify('Esqueleto humanoide adicionado ao rig.', { title: 'Armadura adicionada', variant: 'success' });
  },

  addCharacter: () => {
    const p = get().project;
    if (!p) return;
    get().mutate('Adicionar personagem base', (proj) => {
      const mat = ensureDefaultMaterial(proj);
      const armature = baseObject('armature', nextName(proj, 'Armadura'), p.collections[0]?.id ?? '');
      armature.armature = createHumanoidArmature();
      armature.physics = { enabled: true, mass: 1, gravity: true, isStatic: false };
      const mesh = createMannequinMesh();
      const body = createMeshObject({ ...mesh, primitive: 'mannequin' }, nextName(proj, 'Personagem'), p.collections[0]?.id ?? '', mat.id);
      body.skin = skinBinding(armature.id);
      body.expressions = defaultExpressions();
      body.parentId = armature.id;
      proj.objects.push(armature, body);
      set({ selection: { ...emptySelection(), objectIds: [armature.id] }, mode: 'pose', workspace: 'rig' });
    });
    get().log('Personagem base criado com esqueleto humanoide e pesos automáticos.');
    notify('Personagem base criado com esqueleto e pesos.', { title: 'Personagem adicionado', variant: 'success' });
  },

  addParticles: () => {
    const p = get().project;
    if (!p) return;
    get().mutate('Adicionar partículas', (proj) => {
      const obj = baseObject('particles', nextName(proj, 'Partículas'), p.collections[0]?.id ?? '');
      obj.transform.position = [0, 1.2, 0];
      obj.particles = {
        count: 600, lifetime: 2.4, rate: 240, speed: 1.2, spread: 0.6, gravity: 0.8,
        size: 0.05, sizeEnd: 0.01, color: '#ffd27a', colorEnd: '#ff5d6c', emitter: 'sphere',
        radius: 0.25, seed: Math.floor(Math.random() * 1000),
      };
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    notify('Sistema de partículas adicionado à cena.', { title: 'Efeito adicionado', variant: 'success' });
  },

  addCloth: () => {
    const p = get().project;
    if (!p) return;
    get().mutate('Adicionar tecido', (proj) => {
      const obj = baseObject('cloth', nextName(proj, 'Tecido'), p.collections[0]?.id ?? '');
      obj.transform.position = [0, 1.9, 0];
      obj.cloth = {
        cols: 32, rows: 24, width: 1.6, height: 1.4, stiffness: 0.8, damping: 0.6,
        gravity: 9.8, wind: 0.5, pinTop: true, pinCorners: false, thickness: 0.01, color: '#d7c9ff',
      };
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    notify('Simulação de tecido adicionada à cena.', { title: 'Efeito adicionado', variant: 'success' });
  },

  addHair: () => {
    const p = get().project;
    if (!p) return;
    get().mutate('Adicionar cabelo', (proj) => {
      const obj = baseObject('hair', nextName(proj, 'Cabelo'), p.collections[0]?.id ?? '');
      obj.transform.position = [0, 1.74, 0];
      obj.hair = {
        strands: 420, segments: 10, length: 0.42, radius: 0.13, stiffness: 0.7,
        gravity: 0.8, wind: 0.6, color: '#3b2a21', seed: Math.floor(Math.random() * 1000),
      };
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    notify('Sistema de cabelo adicionado à cena.', { title: 'Efeito adicionado', variant: 'success' });
  },

  addEmpty: () => {
    const p = get().project;
    if (!p) return;
    get().mutate('Adicionar vazio', (proj) => {
      const obj = baseObject('empty', nextName(proj, 'Vazio'), p.collections[0]?.id ?? '');
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    notify('Objeto vazio adicionado à cena.', { title: 'Objeto adicionado', variant: 'success' });
  },

  duplicateSelected: () => {
    const p = get().project;
    const sel = get().selection.objectIds;
    if (!p || !sel.length) return;
    let count = 0;
    get().mutate('Duplicar', (proj) => {
      const idMap = new Map<string, string>();
      const toDup = proj.objects.filter((o) => sel.includes(o.id));
      count = toDup.length;
      for (const obj of toDup) idMap.set(obj.id, uid('obj_'));
      const copies = toDup.map((obj) => {
        const c = structuredClone(obj);
        c.id = idMap.get(obj.id)!;
        c.name = `${obj.name} cópia`;
        if (c.parentId && idMap.has(c.parentId)) c.parentId = idMap.get(c.parentId)!;
        c.transform.position = [c.transform.position[0] + 0.6, c.transform.position[1], c.transform.position[2]];
        if (c.mesh) c.meshRev = (c.meshRev ?? 0) + 1;
        if (c.skin) c.skin.armatureId = idMap.get(c.skin.armatureId) ?? c.skin.armatureId;
        return c;
      });
      proj.objects.push(...copies);
      set({ selection: { ...emptySelection(), objectIds: copies.map((c) => c.id) } });
    });
    notify(`${count} objeto(s) duplicado(s).`, { title: 'Seleção duplicada', variant: 'info' });
  },

  deleteSelected: () => {
    const p = get().project;
    const ids = new Set(get().selection.objectIds);
    if (!p || !ids.size) return;
    let removedCount = 0;
    get().mutate('Excluir', (proj) => {
      const remove = new Set(ids);
      let changed = true;
      while (changed) {
        changed = false;
        for (const o of proj.objects) {
          if (o.parentId && remove.has(o.parentId) && !remove.has(o.id)) { remove.add(o.id); changed = true; }
        }
      }
      removedCount = remove.size;
      proj.objects = proj.objects.filter((o) => !remove.has(o.id));
      for (const o of proj.objects) {
        if (o.skin && remove.has(o.skin.armatureId)) o.skin = undefined;
      }
      for (const action of proj.actions) action.tracks = action.tracks.filter((t) => !remove.has(t.targetId));
      set({ selection: emptySelection() });
    });
    get().log('Objetos excluídos.');
    notify(`${removedCount} objeto(s) removido(s) da cena.`, { title: 'Objeto removido', variant: 'warning' });
  },

  setParent: (id, parentId) => get().mutate('Reagrupar', (p) => {
    if (id === parentId) return;
    let cur = parentId;
    while (cur) {
      if (cur === id) return;
      cur = p.objects.find((o) => o.id === cur)?.parentId ?? null;
    }
    const obj = p.objects.find((o) => o.id === id);
    if (obj) obj.parentId = parentId;
  }),

  setCollection: (id, collectionId) => get().mutate('Mover para coleção', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (obj) obj.collectionId = collectionId;
  }),

  toggleVisible: (id) => get().mutate('Visibilidade', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (obj) obj.visible = !obj.visible;
  }),
  toggleLock: (id) => get().mutate('Bloqueio', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (obj) obj.locked = !obj.locked;
  }),
  togglePhysics: (id) => get().mutate('Corpo rígido', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj) return;
    const prev = obj.physics ?? { enabled: true, mass: 1, gravity: true, isStatic: false };
    const nextEnabled = !prev.enabled;
    obj.physics = { ...prev, enabled: nextEnabled, isStatic: nextEnabled ? false : prev.isStatic };
  }),
  setObjectPhysics: (id, patch, coalesce = false) => get().mutate('Física do objeto', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj) return;
    const isFloor = obj.kind === 'mesh' && (obj.mesh?.primitive === 'plane' || obj.mesh?.primitive === 'grid');
    const prev = obj.physics ?? {
      enabled: !isFloor,
      mass: isFloor ? 0 : 1,
      gravity: !isFloor,
      isStatic: isFloor,
    };
    const next = { ...prev, ...patch };
    if (patch.isStatic === true) {
      next.gravity = false;
      next.enabled = false;
    } else if (patch.gravity === true) {
      next.isStatic = false;
      next.enabled = true;
    } else if (patch.enabled === false) {
      next.gravity = false;
    }
    obj.physics = next;
  }, coalesce),

  addCollection: (name) => get().mutate('Nova coleção', (p) => {
    p.collections.push({ id: uid('col_'), name: name ?? `Coleção ${p.collections.length}`, visible: true, color: '#35d6c8' });
  }),
  renameCollection: (id, name) => get().mutate('Renomear coleção', (p) => {
    const c = p.collections.find((x) => x.id === id);
    if (c) c.name = name;
  }, true),
  toggleCollection: (id) => get().mutate('Visibilidade da coleção', (p) => {
    const c = p.collections.find((x) => x.id === id);
    if (c) c.visible = !c.visible;
  }),
  deleteCollection: (id) => get().mutate('Excluir coleção', (p) => {
    if (p.collections.length <= 1) return;
    const fallback = p.collections.find((c) => c.id !== id)!.id;
    for (const o of p.objects) if (o.collectionId === id) o.collectionId = fallback;
    p.collections = p.collections.filter((c) => c.id !== id);
  }),

  addModifier: (id, type) => get().mutate('Adicionar modificador', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj) return;
    obj.modifiers = [...(obj.modifiers ?? []), defaultModifier(type, uid('mod_'))];
  }),
  updateModifier: (id, modId, patch, coalesce) => get().mutate('Editar modificador', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    const mod = obj?.modifiers?.find((m) => m.id === modId);
    if (mod) Object.assign(mod, patch);
  }, coalesce),
  removeModifier: (id, modId) => get().mutate('Remover modificador', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (obj?.modifiers) obj.modifiers = obj.modifiers.filter((m) => m.id !== modId);
  }),
  moveModifier: (id, modId, dir) => get().mutate('Reordenar modificador', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj?.modifiers) return;
    const i = obj.modifiers.findIndex((m) => m.id === modId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= obj.modifiers.length) return;
    const [m] = obj.modifiers.splice(i, 1);
    obj.modifiers.splice(j, 0, m);
  }),

  addMaterial: () => {
    const p = get().project;
    if (!p) return;
    const mat = defaultMaterial(`Material ${p.materials.length + 1}`);
    get().mutate('Novo material', (proj) => { proj.materials.push(mat); set({ activeMaterialId: mat.id }); });
  },
  updateMaterial: (id, patch, coalesce) => get().mutate('Editar material', (p) => {
    const m = p.materials.find((x) => x.id === id);
    if (m) Object.assign(m, patch);
  }, coalesce),
  deleteMaterial: (id) => get().mutate('Excluir material', (p) => {
    if (p.materials.length <= 1) return;
    p.materials = p.materials.filter((m) => m.id !== id);
    for (const o of p.objects) if (o.mesh?.materialId === id) o.mesh.materialId = p.materials[0]?.id ?? null;
    set({ activeMaterialId: p.materials[0]?.id ?? null });
  }),
  assignMaterial: (objectId, materialId) => get().mutate('Atribuir material', (p) => {
    const o = p.objects.find((x) => x.id === objectId);
    if (o?.mesh) o.mesh.materialId = materialId;
  }),
  addTexture: (name, dataUrl, width, height) => {
    const tex = { id: uid('tex_'), name, dataUrl, width, height };
    get().mutate('Importar textura', (p) => { p.textures.push(tex); });
    return tex.id;
  },
  removeTexture: (id) => get().mutate('Excluir textura', (p) => {
    p.textures = p.textures.filter((t) => t.id !== id);
    for (const m of p.materials) if (m.textureId === id) m.textureId = null;
    for (const m of p.materials) {
      if (!m.nodes) continue;
      for (const n of m.nodes.nodes) if (n.type === 'image' && n.params.assetId === id) n.params.assetId = '';
    }
  }),

  replaceMesh: (id, mesh, history = false) => {
    const project = get().project;
    if (!project) return;
    if (history) get().pushHistory();
    const objects = project.objects.map((o) => {
      if (o.id !== id || !o.mesh) return o;
      return { ...o, mesh: { ...o.mesh, positions: mesh.positions, faces: mesh.faces }, meshRev: (o.meshRev ?? 0) + 1 };
    });
    set({ project: { ...project, objects, updatedAt: Date.now() }, revision: get().revision + 1, dirty: true });
  },

  applyMeshTool: (tool, amount = 0.22) => {
    const st = get();
    const obj = st.project?.objects.find((o) => o.id === st.selection.objectIds[0] && o.kind === 'mesh');
    if (!obj?.mesh) { st.log('Selecione um objeto de malha.'); return false; }
    const mesh = obj.mesh;
    const sel = st.selection;
    const allFaces = mesh.faces.map((_, i) => i);
    let res: { mesh: MeshData; verts: number[]; edges: string[]; faces: number[] } | null = null;
    let error = '';
    try {
      switch (tool) {
        case 'extrude':
          res = extrudeFaces(mesh, sel.faces.length ? sel.faces : allFaces, amount);
          break;
        case 'inset':
          res = insetFaces(mesh, sel.faces.length ? sel.faces : allFaces, amount);
          break;
        case 'bevel':
          res = bevelFaces(mesh, sel.faces.length ? sel.faces : allFaces, amount * 0.6);
          break;
        case 'subdivide':
          res = subdivideFaces(mesh, sel.faces.length ? sel.faces : allFaces);
          break;
        case 'loopcut': {
          if (!sel.edges.length) { error = 'Selecione uma aresta para cortar o laço.'; break; }
          const [a, b] = sel.edges[0].split('_').map(Number);
          res = loopCut(mesh, [a, b]);
          if (!res) error = 'Não foi possível encontrar um laço de quadriláteros nesta aresta.';
          break;
        }
        case 'merge':
          if (sel.vertices.length < 2) { error = 'Selecione ao menos dois vértices.'; break; }
          res = mergeSelected(mesh, sel.vertices);
          break;
        case 'fill':
          if (!sel.edges.length) { error = 'Selecione as arestas do furo.'; break; }
          res = fillHoles(mesh, sel.edges);
          break;
        case 'flip':
          res = flipFaces(mesh, sel.faces.length ? sel.faces : allFaces);
          break;
        default:
          error = 'Ferramenta de malha não disponível.';
      }
    } catch {
      error = 'A operação não pôde ser aplicada a esta seleção.';
    }
    if (!res) { st.log(error || 'A operação não produziu geometria.'); return false; }
    st.pushHistory();
    st.replaceMesh(obj.id, res.mesh, false);
    set({
      selection: {
        ...st.selection,
        vertices: res.verts,
        edges: res.edges,
        faces: res.faces,
      },
    });
    st.log(`Operação de malha aplicada · ${Math.round(res.mesh.positions.length / 3)} vértices.`);
    return true;
  },

  addAction: () => get().mutate('Nova ação', (p) => {
    const action: ActionData = {
      id: uid('act_'), name: `Ação ${p.actions.length + 1}`, tracks: [],
      frameStart: 0, frameEnd: p.render.frameEnd, loop: true,
    };
    p.actions.push(action);
    p.activeActionId = action.id;
    clock.setRange(action.frameStart, action.frameEnd);
  }),
  duplicateAction: () => get().mutate('Duplicar ação', (p) => {
    const src = activeActionOf(p);
    const copy = structuredClone(src);
    copy.id = uid('act_');
    copy.name = `${src.name} cópia`;
    for (const t of copy.tracks) { t.id = uid('trk_'); for (const k of t.keys) k.id = uid('key_'); }
    p.actions.push(copy);
    p.activeActionId = copy.id;
  }),
  deleteAction: (id) => get().mutate('Excluir ação', (p) => {
    if (p.actions.length <= 1) return;
    p.actions = p.actions.filter((a) => a.id !== id);
    if (p.activeActionId === id) p.activeActionId = p.actions[0].id;
  }),
  setActiveAction: (id) => {
    get().mutate('Trocar ação', (p) => { p.activeActionId = id; });
    const action = get().project?.actions.find((a) => a.id === id);
    if (action) { clock.setRange(action.frameStart, action.frameEnd); clock.setFrame(action.frameStart); }
  },
  renameAction: (id, name) => get().mutate('Renomear ação', (p) => {
    const a = p.actions.find((x) => x.id === id);
    if (a) a.name = name;
  }, true),
  setActionRange: (id, start, end) => get().mutate('Intervalo da ação', (p) => {
    const a = p.actions.find((x) => x.id === id);
    if (a) { a.frameStart = Math.max(0, Math.round(start)); a.frameEnd = Math.max(a.frameStart + 1, Math.round(end)); }
  }, true),

  keyframeObject: (id, paths) => {
    const project = get().project;
    if (!project) return;
    get().mutate('Inserir keyframe', (p) => {
      const action = activeActionOf(p);
      const obj = p.objects.find((o) => o.id === id);
      if (!action || !obj) return;
      for (const path of paths) {
        const v = objectChannelValue(p, obj, path);
        if (v) setKeyframe(action, id, path, clock.frame, v);
      }
    });
    get().log(`Keyframe inserido no frame ${Math.round(clock.frame)}.`);
  },

  keyframeBone: (id, boneId) => {
    const project = get().project;
    if (!project) return;
    get().mutate('Keyframe de osso', (p) => {
      const action = activeActionOf(p);
      const obj = p.objects.find((o) => o.id === id);
      if (!action || !obj?.armature) return;
      const pose = obj.armature.pose[boneId] ?? [0, 0, 0];
      setKeyframe(action, id, `bone.${boneId}.rotation`, clock.frame, pose);
    });
  },

  setBonePose: (id, boneId, pose, coalesce = true) => {
    get().mutate('Posar osso', (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj?.armature) return;
      obj.armature.pose[boneId] = pose;
      if (get().autoKey) {
        const action = activeActionOf(p);
        if (action) setKeyframe(action, id, `bone.${boneId}.rotation`, clock.frame, pose);
      }
    }, coalesce);
  },

  resetPose: (id) => get().mutate('Redefinir pose', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (obj?.armature) obj.armature.pose = {};
  }),

  setExpression: (id, key, value, coalesce = true) => get().mutate('Expressão facial', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj) return;
    obj.expressions = { ...(obj.expressions ?? defaultExpressions()), [key]: clamp(value, 0, 1) };
    if (get().autoKey) {
      const action = activeActionOf(p);
      if (action) setKeyframe(action, id, `expression.${key}`, clock.frame, [clamp(value, 0, 1)]);
    }
  }, coalesce),

  deleteKeysAtFrame: (id) => get().mutate('Excluir keyframes', (p) => {
    const action = activeActionOf(p);
    if (!action) return;
    const frame = Math.round(clock.frame);
    for (const track of [...action.tracks]) {
      if (track.targetId !== id) continue;
      for (const key of [...track.keys]) if (key.frame === frame) removeKeyframe(action, track.id, key.id);
    }
  }),

  updateKeyframe: (trackId, keyId, patch, coalesce = true) => get().mutate('Editar keyframe', (p) => {
    const action = activeActionOf(p);
    const track = action?.tracks.find((t) => t.id === trackId);
    const key = track?.keys.find((k) => k.id === keyId);
    if (!key || !track) return;
    Object.assign(key, patch);
    if (patch.frame !== undefined) track.keys.sort((a, b) => a.frame - b.frame);
  }, coalesce),

  deleteKeyframe: (trackId, keyId) => get().mutate('Excluir keyframe', (p) => {
    const action = activeActionOf(p);
    if (action) removeKeyframe(action, trackId, keyId);
  }),
  deleteTrack: (trackId) => get().mutate('Excluir faixa', (p) => {
    const action = activeActionOf(p);
    if (action) removeTrack(action, trackId);
  }),
  setMaterialNodes: (materialId, nodes) => get().mutate('Editar nós', (p) => {
    const m = p.materials.find((x) => x.id === materialId);
    if (m) m.nodes = nodes;
  }),
  importObjects: (objects, materials, textures = []) => get().mutate('Importar modelo 3D', (p) => {
    const importedIds = new Set(objects.map((o) => o.id));
    for (const o of objects) {
      const isRoot = !o.parentId || !importedIds.has(o.parentId);
      if (isRoot && !o.physics && (o.kind === 'mesh' || o.kind === 'empty' || o.kind === 'group' || o.kind === 'armature')) {
        o.physics = { enabled: true, mass: 1, gravity: true, isStatic: false };
      }
    }
    p.materials.push(...materials);
    p.textures.push(...textures);
    p.objects.push(...objects);
    set({ selection: { ...emptySelection(), objectIds: objects.map((o) => o.id) }, activeMaterialId: materials[0]?.id ?? get().activeMaterialId });
  }),
  setTrackInterpolation: (trackIds, interp) => get().mutate('Interpolação', (p) => {
    const action = activeActionOf(p);
    if (!action) return;
    for (const t of action.tracks) {
      if (!trackIds.includes(t.id)) continue;
      for (const k of t.keys) k.interp = interp;
    }
  }),
  updateRender: (patch, coalesce = true) => get().mutate('Configurações de render', (p) => {
    Object.assign(p.render, patch);
    clock.setFps(p.render.fps);
  }, coalesce),
  updateEnvironment: (patch, coalesce = true) => get().mutate('Ambiente', (p) => {
    Object.assign(p.environment, patch);
  }, coalesce),
  updatePhysics: (patch, coalesce = true) => get().mutate('Física', (p) => {
    Object.assign(p.physics, patch);
  }, coalesce),
  updateProjectStyle: (patch, coalesce = true) => get().mutate('Estilo de animação', (p) => {
    p.style = { ...normalizeProjectStyle(p.style), ...patch };
  }, coalesce),
  updateMaterialStyle: (materialId, patch, coalesce = true) => get().mutate('Estilo do material', (p) => {
    const m = p.materials.find((x) => x.id === materialId);
    if (m) m.style = { ...normalizeMaterialStyle(m.style), ...patch };
  }, coalesce),
  updateObjectMotionStyle: (objectId, patch, coalesce = true) => get().mutate('Movimento estilizado', (p) => {
    const o = p.objects.find((x) => x.id === objectId);
    if (o) o.motionStyle = { ...normalizeObjectMotionStyle(o.motionStyle), ...patch };
  }, coalesce),

  addAudioClip: (clip) => get().mutate('Adicionar áudio', (p) => {
    if (!p.audioClips) p.audioClips = [];
    p.audioClips.push(clip);
    const clipEnd = Math.ceil(clip.startFrame + clip.duration * Math.max(1, p.render.fps));
    const act = activeActionOf(p);
    if (act && clipEnd > act.frameEnd) {
      act.frameEnd = clipEnd;
      p.render.frameEnd = Math.max(p.render.frameEnd, clipEnd);
      clock.setRange(act.frameStart, act.frameEnd);
    }
  }),
  updateAudioClip: (clipId, patch, coalesce = true) => get().mutate('Editar áudio', (p) => {
    const c = p.audioClips?.find((x) => x.id === clipId);
    if (c) Object.assign(c, patch);
  }, coalesce),
  removeAudioClip: (clipId) => get().mutate('Remover áudio', (p) => {
    p.audioClips = (p.audioClips ?? []).filter((c) => c.id !== clipId);
    if (p.dialogues) {
      for (const d of p.dialogues) if (d.audioClipId === clipId) d.audioClipId = null;
    }
  }),
  addDialogue: (dialogue) => get().mutate('Adicionar diálogo', (p) => {
    if (!p.dialogues) p.dialogues = [];
    p.dialogues.push(dialogue);
  }),
  updateDialogue: (dialogueId, patch, coalesce = true) => get().mutate('Editar diálogo', (p) => {
    const d = p.dialogues?.find((x) => x.id === dialogueId);
    if (d) Object.assign(d, patch);
  }, coalesce),
  removeDialogue: (dialogueId) => get().mutate('Remover diálogo', (p) => {
    p.dialogues = (p.dialogues ?? []).filter((d) => d.id !== dialogueId);
  }),
  importDialogues: (lines) => get().mutate('Importar legendas SRT', (p) => {
    if (!p.dialogues) p.dialogues = [];
    p.dialogues.push(...lines);
  }),
  bakeDialogueLipSync: (dialogueId, intensityScale = 1) => {
    let written = 0;
    get().mutate('Aplicar Lip Sync (Keyframes)', (p) => {
      const dlg = p.dialogues?.find((d) => d.id === dialogueId);
      const act = activeActionOf(p);
      if (!dlg || !act || !dlg.characterId) return;
      written = bakeDialogueToAction(act, dlg, dlg.characterId, intensityScale);
    });
    return written;
  },
}));

export const activeAction = (p: Project | null) => (p ? activeActionOf(p) : null);
export { ensureTrack, keyframeLabel };
