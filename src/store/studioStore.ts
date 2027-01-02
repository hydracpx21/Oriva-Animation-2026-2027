import * as THREE from 'three';
import { create } from 'zustand';
import type {
  ActionData, AIAgentData, AnimationRiggingData, AnimatorControllerData, AudioClip, BlueprintGraph, CharacterMovementConfig, CollectionData, ColliderComponentKind, ColliderData, ColliderShape, DialogueLine, EditMode, ExpressionWeights, HumanoidAvatarData, ID, InputActionMapEntry, LightData, MaterialData, PrismScriptAsset, PrismScriptRunContext,
  MaterialStyleData, MeshData, ModifierData, ObjectMotionStyle, PivotMode, PostProcessingSettings, Project, ProjectAudioConfig, ProjectDebugConfig, ProjectStyleSettings,
  SceneEntry, SceneObject, SculptSettings, SelectMode, SelectionState, TerrainBrushSettings, TerrainData, TextureAsset, ToolId, Transform,
  Ui2DData, Ui2DKind, Vec3, VfxEffectData, Workspace,
} from '../types';
import { resolveCharacterConfig } from '../engine/input/inputMap';
import { computeLocalBoundsForObject } from '../engine/physics/autoPhysics';
import { useSettings } from '../settings/settingsStore';
import { createEmptyBlueprint } from '../engine/blueprint/blueprintNodes';
import { createDefaultVfxData } from '../engine/vfx/vfxEngine';
import { getViewportRenderer } from '../engine/render/bridge';
import {
  DEFAULT_ENVIRONMENT, baseObject, clamp, cloneObjectDeep, createEmptyProject, createMeshObject, defaultMaterial, hexToRgb, uid,
} from '../lib/utils';
import { isMobileOnlyUiKind } from '../lib/uiMode';
import { normalizeMaterialStyle, normalizeObjectMotionStyle, normalizeProjectStyle } from '../engine/style/animationStyle';
import { cloneMeshData, createPrimitive, getVertex, visibleVertices } from '../engine/geometry/meshData';
import {
  CHECKER_GROUND_SIZE,
  CHECKER_GROUND_TILE_REPEAT,
  createCheckerGroundMaterial,
  createCheckerGroundMesh,
  createCheckerGroundObject,
} from '../engine/geometry/checkerGround';
import {
  bakeMatrixIntoMesh, bevelFaces, computeMeshBounds, deleteEdges, deleteFaces, deleteVertices, edgesForFaces,
  extrudeFaces, facesTouchingEdges, facesTouchingVertices, fillHoles, flipFaces, generateBoxUvs, hideFaces,
  hideUnselectedFaces, insetFaces, loopCut, mergeSelected, normalizeUvs, recalculateNormalsOutward,
  revealAllFaces, selectLinkedFaces, selectedVertsForEdges, selectedVertsForFaces, separateFaces,
  shiftMeshVertices, splitLooseIslands, subdivideFaces,
} from '../engine/edit/meshOps';
import { createHumanoidArmature, createMannequinMesh, defaultExpressions, skinBinding } from '../engine/rig/humanoid';
import {
  autoBuildHumanoidAvatar,
  createDefaultAnimationRigging,
  createDefaultAnimatorController,
  ensureHumanoidAvatar,
  validateHumanoidAvatar,
} from '../engine/rig/humanoidAvatar';
import { retargetActionToArmature } from '../engine/anim/retargeting';
import { defaultModifier, evaluateModifiers } from '../engine/modifiers/modifiers';
import { keyframeLabel, objectChannelValue } from '../engine/anim/channels';
import { ensureTrack, removeKeyframe, removeTrack, setKeyframe } from '../engine/anim/anim';
import { bakeDialogueToAction } from '../engine/audio/lipSync';
import { aimRotationAt, computeCameraMove, resolveCamera, type CameraMoveKind } from '../engine/camera/cinematic';
import { aimDirectionRotation, normalizeLightData } from '../engine/render/lightingUtils';
import { resolveEngineMode } from '../engine/scene/modeIsolation';
import { getModelHierarchyRoot, getModelSubtree } from '../engine/scene/modelHierarchy';
import { getLiveUi2DViewportSize, syncTransformToUi2D, syncUi2DToTransform } from '../engine/scene/ui2dSync';
import { getGodotNodeDef } from '../engine/scene/godotNodesCatalog';
import { instantiateGodotNodeInProject } from '../engine/scene/godotNodeFactory';
import {
  createBlankTerrainData,
  paintTerrainAt,
  resizeTerrainHeights,
  sculptTerrainAt,
  type TerrainBrushMode,
} from '../engine/terrain/TerrainSystem';
import {
  buildAutoPhysicsForObject,
  buildFittedColliderForObject,
  repairMisalignedColliders,
} from '../engine/physics/autoPhysics';
import { clock } from './clock';
import { notify } from './toastStore';
import {
  deleteDiskEntry,
  moveDiskEntry,
  readDiskFile,
  renameDiskEntry,
  uploadDiskImage,
  writeDiskFile,
} from '../storage/orviaFsClient';

export const PRIMITIVE_LABELS: Record<string, string> = {
  cube: 'Cubo', plane: 'Plano', checker_ground: 'Chão Quadriculado', grid: 'Grade', circle: 'Círculo', cylinder: 'Cilindro',
  cone: 'Cone', sphere: 'Esfera', icosphere: 'Icoesfera', torus: 'Toro', capsule: 'Cápsula',
};

const emptySelection = (): SelectionState => ({ objectIds: [], vertices: [], edges: [], faces: [], boneId: null });

interface StudioState {
  project: Project | null;
  revision: number;
  past: Project[];
  future: Project[];
  dirty: boolean;
  saving: boolean;
  lastSavedAt: number | null;
  selection: SelectionState;
  mode: EditMode;
  selectMode: SelectMode;
  tool: ToolId;
  workspace: Workspace;
  previousWorkspace: Workspace;
  transformSpace: 'world' | 'local';
  pivotMode: PivotMode;
  cursor3d: Vec3;
  activeCollectionId: string | null;
  assetStoreOpen: boolean;
  assetStoreCategory?: 'all' | 'models' | 'characters' | 'animations' | 'textures' | 'materials' | 'environments' | 'audio' | '2d' | 'imported';
  assetStoreTargetMode?: 'root' | 'bone' | 'replace';
  snap: boolean;
  showOverlays: boolean;
  showGrid: boolean;
  showColliders: boolean;
  selectedCollider: { objectId: ID; colliderId: string } | null;
  boxSelectMode: boolean;
  orbitLocked: boolean;
  shading: 'solid' | 'material' | 'wireframe' | 'rendered';
  cameraView: boolean;
  orthographic: boolean;
  screenMode: boolean;
  autoKey: boolean;
  sculpt: SculptSettings;
  terrainBrush: TerrainBrushSettings;
  console: string[];
  bottomTab: 'anim' | 'dope' | 'graph' | 'audio' | 'console' | 'profiler' | 'shader';
  activeMaterialId: string | null;
  historyLabel: string;
  blueprintTarget: { kind: 'object'; objectId: ID } | { kind: 'project'; blueprintId: ID } | null;
  blueprintWorkspaceOpen: boolean;
  psEditorOpen: boolean;
  psEditorTarget: { kind: 'object'; objectId: ID; scriptId?: ID } | { kind: 'project'; scriptId?: ID } | null;
  vfxWorkspaceOpen: boolean;
  vfxTarget: { kind: 'object'; objectId: ID } | { kind: 'file'; path: string; data: VfxEffectData } | null;

  openProject: (project: Project) => void;
  closeProject: () => void;
  createNewScene: (mode?: '2d' | '3d', opts?: { name?: string; linkAsHud?: boolean; stayInCurrent?: boolean }) => ID | null;
  switchScene: (sceneId: ID) => void;
  closeSceneTab: (sceneId: ID) => boolean;
  setHudScene: (sceneId: ID | null) => void;
  setHudEnabled: (enabled: boolean) => void;
  addHudElement: (kind: Ui2DKind, parentId?: ID | null, collectionId?: ID | null) => ID | null;
  markSaved: (savedRevision?: number, savedAt?: number) => void;
  setSaving: (saving: boolean) => void;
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
  setPivotMode: (m: PivotMode) => void;
  setCursor3d: (pos: Vec3) => void;
  snapCursorToSelection: () => void;
  setActiveCollection: (id: ID | null) => void;
  openAssetStore: (opts?: { category?: 'all' | 'models' | 'characters' | 'animations' | 'textures' | 'materials' | 'environments' | 'audio' | '2d' | 'imported'; targetMode?: 'root' | 'bone' | 'replace' }) => void;
  closeAssetStore: () => void;
  setSnap: (v: boolean) => void;
  setShowOverlays: (v: boolean) => void;
  setShowGrid: (v: boolean) => void;
  setShowColliders: (v: boolean) => void;
  setSelectedCollider: (target: { objectId: ID; colliderId: string } | null) => void;
  setBoxSelectMode: (v: boolean) => void;
  setOrbitLocked: (v: boolean) => void;
  setShading: (s: 'solid' | 'material' | 'wireframe' | 'rendered') => void;
  setCameraView: (v: boolean) => void;
  setActiveCamera: (id: ID | null) => void;
  addCameraMotion: (kind: CameraMoveKind, duration: number) => void;
  aimCameraAt: (cameraId: ID, targetId: ID) => void;
  setOrthographic: (v: boolean) => void;
  setScreenMode: (v: boolean) => void;
  toggleScreenMode: () => void;
  setAutoKey: (v: boolean) => void;
  setSculpt: (s: Partial<SculptSettings>) => void;
  setTerrainBrush: (patch: Partial<TerrainBrushSettings>) => void;
  enterTerrainMode: () => void;
  setBottomTab: (t: 'anim' | 'dope' | 'graph' | 'audio' | 'console' | 'profiler' | 'shader') => void;
  setActiveMaterial: (id: string | null) => void;
  log: (msg: string) => void;

  updateObject: (id: ID, patch: Partial<SceneObject>, coalesce?: boolean) => void;
  setTransform: (id: ID, t: Transform, coalesce?: boolean) => void;
  setMultiTransforms: (updates: Array<{ id: ID; transform: Transform }>) => void;
  addObject: (obj: SceneObject, label?: string) => void;
  addPrimitive: (kind: string, atPosition?: Vec3) => void;
  addGodotNode: (nodeId: string, options?: { atPosition?: Vec3; parentId?: ID | null; collectionId?: ID | null }) => ID | null;
  addTerrain: (atPosition?: Vec3, opts?: Partial<Omit<TerrainData, 'heights'>>) => void;
  updateTerrain: (id: ID, patch: Partial<TerrainData>, coalesce?: boolean) => void;
  flattenTerrain: (id: ID) => void;
  sculptTerrain: (id: ID, worldX: number, worldZ: number, mode: TerrainBrushMode, radius?: number, strength?: number) => void;
  paintTerrain: (
    id: ID,
    worldX: number,
    worldZ: number,
    tool: 'paintGrass' | 'paintRock' | 'paintSand' | 'paintSnow' | 'paintColor' | 'erasePaint',
    radius?: number,
    strength?: number,
    paintColor?: string,
  ) => void;
  addLight: (type: LightData['type']) => void;
  aimLightAt: (lightId: ID, targetPos: Vec3) => void;
  addCamera: (variant?: 'camera3d' | 'xrcamera3d') => void;
  alignCameraToTransform: (cameraId: ID, position: Vec3, rotation: Vec3) => void;
  addArmature: () => void;
  addCharacter: () => void;
  addParticles: () => void;
  addVfx: (opts?: { openEditor?: boolean; name?: string }) => ID | null;
  updateObjectVfx: (id: ID, patch: Partial<VfxEffectData>, coalesce?: boolean) => void;
  openVfxEditor: (target?: { kind: 'object'; objectId: ID } | { kind: 'file'; path: string; data: VfxEffectData } | null) => void;
  closeVfxEditor: () => void;
  openVfxFileFromDisk: (relPath: string, rawJson: string) => void;
  updateVfxFileData: (patch: Partial<VfxEffectData>, saveToDiskProjectId?: string) => void;
  addCloth: () => void;
  addHair: () => void;
  addEmpty: () => void;
  addFolder: (opts?: { name?: string; parentId?: ID | null; collectionId?: ID | null }) => ID | null;
  duplicateSelected: () => void;
  duplicateHierarchy: (rootIds?: ID[]) => void;
  deleteSelected: () => void;
  deleteObjectKeepChildren: (id: ID) => void;
  setParent: (id: ID, parentId: ID | null) => void;
  attachToBone: (objectId: ID, armatureId: ID, boneId: ID) => void;
  detachFromBone: (objectId: ID) => void;
  reorderObject: (id: ID, targetId: ID, position?: 'before' | 'after') => void;
  isolateObjects: (ids: ID[]) => void;
  setCollection: (id: ID, collectionId: ID) => void;
  toggleVisible: (id: ID) => void;
  toggleLock: (id: ID) => void;
  togglePhysics: (id: ID) => void;
  setObjectPhysics: (id: ID, patch: Partial<NonNullable<SceneObject['physics']>>, coalesce?: boolean) => void;
  setObjectCollider: (id: ID, patch: Partial<ColliderData>, coalesce?: boolean) => void;
  addObjectCollider: (id: ID, componentKind?: ColliderComponentKind, shape?: ColliderShape) => void;
  updateObjectCollider: (id: ID, colliderId: ID | number, patch: Partial<ColliderData>, coalesce?: boolean) => void;
  removeObjectCollider: (id: ID, colliderId: ID | number) => void;
  setObjectAI: (id: ID, patch: Partial<AIAgentData>, coalesce?: boolean) => void;

  setObjectOrigin: (id: ID, mode: 'geometryCenter' | 'boundsCenter' | 'bottom' | 'cursor' | 'world') => void;
  applyObjectTransform: (id: ID, opts: { rotation?: boolean; scale?: boolean }) => void;
  recalculateObjectNormals: (id: ID, flip?: boolean) => void;
  generateObjectUvs: (id: ID, mode: 'box' | 'normalize') => void;

  addCollection: (name?: string) => void;
  renameCollection: (id: ID, name: string) => void;
  setCollectionColor: (id: ID, color: string) => void;
  toggleCollection: (id: ID) => void;
  deleteCollection: (id: ID) => void;

  addModifier: (id: ID, type: ModifierData['type']) => void;
  updateModifier: (id: ID, modId: ID, patch: Partial<ModifierData>, coalesce?: boolean) => void;
  removeModifier: (id: ID, modId: ID) => void;
  moveModifier: (id: ID, modId: ID, dir: -1 | 1) => void;
  applyModifier: (id: ID, modId: ID) => void;
  applyAllModifiers: (id: ID) => void;

  addMaterial: () => void;
  updateMaterial: (id: ID, patch: Partial<MaterialData>, coalesce?: boolean) => void;
  deleteMaterial: (id: ID) => void;
  assignMaterial: (objectId: ID, materialId: ID) => void;
  isolateObjectMaterial: (objectId: ID) => ID | null;
  setObjectPartMaterial: (objectId: ID, patch: Partial<MaterialData>, coalesce?: boolean) => void;
  applyTextureToObjectPart: (
    objectId: ID,
    slot: 'textureId' | 'normalTextureId' | 'roughnessTextureId' | 'metalnessTextureId' | 'aoTextureId' | 'bumpTextureId' | 'emissiveTextureId',
    name: string,
    dataUrl: string,
    width: number,
    height: number,
  ) => ID | null;
  addTexture: (name: string, dataUrl: string, width: number, height: number) => ID;
  removeTexture: (id: ID) => void;

  importIntoTarget: (
    payload: { objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] },
    options?: {
      mode?: 'root' | 'child' | 'bone' | 'replace';
      targetObjectId?: ID | null;
      boneId?: ID | null;
      collectionId?: ID | null;
      keepTargetMaterial?: boolean;
    },
  ) => void;

  replaceMesh: (id: ID, mesh: MeshData, history?: boolean) => void;
  applyMeshTool: (tool: ToolId, amount?: number) => boolean;
  setEditSelection: (patch: Partial<Pick<SelectionState, 'vertices' | 'edges' | 'faces'>>) => void;
  selectAllGeometry: () => void;
  selectLinkedGeometry: (seedFace?: number) => boolean;
  hideSelected: () => boolean;
  hideUnselected: () => boolean;
  revealHidden: () => boolean;
  deleteGeometrySelection: () => boolean;
  separateSelectedGeometry: (kind?: 'selection' | 'loose') => boolean;

  addAction: () => void;
  duplicateAction: () => void;
  deleteAction: (id: ID) => void;
  setActiveAction: (id: ID) => void;
  renameAction: (id: ID, name: string) => void;
  setActionRange: (id: ID, start: number, end: number) => void;
  extractAnimationToEditor: (sourceActionId: ID, targetObjectId?: ID | null) => ID | null;
  extractAllModelAnimations: (objectId: ID) => number;
  keyframeObject: (id: ID, paths: string[]) => void;
  keyframeBone: (id: ID, boneId: ID) => void;
  keyframeAllBones: (id: ID) => void;
  setBonePose: (id: ID, boneId: ID, pose: Vec3, coalesce?: boolean) => void;
  setBonePosePos: (id: ID, boneId: ID, pos: Vec3, coalesce?: boolean) => void;
  setBonePoseScale: (id: ID, boneId: ID, scale: Vec3, coalesce?: boolean) => void;
  applyFullBonePose: (id: ID, poseMap: Record<ID, Vec3>, label?: string) => void;
  resetPose: (id: ID) => void;
  setArmatureAvatar: (id: ID, patch: Partial<HumanoidAvatarData>) => void;
  autoBuildArmatureAvatar: (id: ID) => void;
  setArmatureRigging: (id: ID, rigging: AnimationRiggingData, coalesce?: boolean) => void;
  setArmatureAnimator: (id: ID, animator: AnimatorControllerData, coalesce?: boolean) => void;
  retargetClipToArmature: (sourceActionId: ID, targetArmatureId: ID, sourceArmatureId?: ID | null, mirror?: boolean, name?: string) => ID | null;
  setExpression: (id: ID, key: keyof ExpressionWeights, value: number, coalesce?: boolean) => void;
  deleteKeysAtFrame: (id: ID) => void;
  updateKeyframe: (trackId: ID, keyId: ID, patch: Partial<{ frame: number; value: number[]; handleIn: [number, number]; handleOut: [number, number]; interp: 'bezier' | 'linear' | 'constant' }>, coalesce?: boolean) => void;
  deleteKeyframe: (trackId: ID, keyId: ID) => void;
  deleteTrack: (trackId: ID) => void;
  setMaterialNodes: (materialId: ID, nodes: MaterialData['nodes']) => void;
  setTrackInterpolation: (trackIds: ID[], interp: 'bezier' | 'linear' | 'constant') => void;
  importObjects: (objects: SceneObject[], materials: MaterialData[], textures?: TextureAsset[], actions?: ActionData[]) => void;
  updateRender: (patch: Partial<Project['render']>, coalesce?: boolean) => void;
  updateEnvironment: (patch: Partial<Project['environment']>, coalesce?: boolean) => void;
  updatePhysics: (patch: Partial<Project['physics']>, coalesce?: boolean) => void;
  updatePostProcessing: (patch: Partial<PostProcessingSettings>, coalesce?: boolean) => void;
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

  setEngineMode: (mode: '2d' | '3d') => void;
  addImageSprite: (name: string, dataUrl: string, width: number, height: number, atPosition?: Vec3) => void;
  addImageTexture: (name: string, dataUrl: string, width: number, height: number) => void;
  addUi2D: (kind: Ui2DKind, parentId?: ID | null, collectionId?: ID | null) => ID | null;
  updateUi2D: (id: ID, patch: Partial<Ui2DData>, coalesce?: boolean) => void;
  openBlueprintEditor: (target: { kind: 'object'; objectId: ID } | { kind: 'project'; blueprintId: ID } | null) => void;
  openBlueprintWorkspace: () => void;
  closeBlueprintWorkspace: () => void;
  addProjectBlueprint: (name?: string) => ID;
  updateProjectBlueprint: (id: ID, updater: (bp: BlueprintGraph) => void, coalesce?: boolean) => void;
  deleteProjectBlueprint: (id: ID) => void;
  attachBlueprintToObject: (objectId: ID) => void;
  updateObjectBlueprint: (objectId: ID, updater: (bp: BlueprintGraph) => void, coalesce?: boolean) => void;
  removeObjectBlueprint: (objectId: ID) => void;
  openPsEditor: (target?: { kind: 'object'; objectId: ID; scriptId?: ID } | { kind: 'project'; scriptId?: ID } | null) => void;
  closePsEditor: () => void;
  addPsScript: (
    target: { kind: 'object'; objectId: ID } | { kind: 'project' },
    opts?: {
      name?: string;
      folder?: string;
      filePath?: string;
      source?: string;
      runContext?: PrismScriptRunContext;
      openEditor?: boolean;
    },
  ) => ID | null;
  updatePsScript: (target: { kind: 'object'; objectId: ID } | { kind: 'project' }, scriptId: ID, patch: Partial<PrismScriptAsset>, coalesce?: boolean) => void;
  deletePsScript: (target: { kind: 'object'; objectId: ID } | { kind: 'project' }, scriptId: ID, removeDiskFile?: boolean) => void;
  reassignPsScript: (from: { kind: 'object'; objectId: ID } | { kind: 'project' }, scriptId: ID, to: { kind: 'object'; objectId: ID } | { kind: 'project' }) => void;
  renamePsScript: (target: { kind: 'object'; objectId: ID } | { kind: 'project' }, scriptId: ID, newName: string) => Promise<boolean>;
  movePsScriptToFolder: (target: { kind: 'object'; objectId: ID } | { kind: 'project' }, scriptId: ID, targetFolder: string) => Promise<boolean>;
  detachPsScript: (objectId: ID, scriptId: ID) => void;
  openDiskPsInEditor: (filePath: string) => Promise<void>;
  attachDiskPsToObject: (filePath: string, objectId: ID) => Promise<void>;
  syncPsFileCreated: (filePath: string, content: string) => void;
  syncPsPathRenamed: (oldPath: string, newPath: string, isFolder: boolean) => void;
  syncPsPathMoved: (fromPath: string, toPath: string, isFolder: boolean) => void;
  syncPsPathDeleted: (entryPath: string, isFolder: boolean) => void;
  syncPsFileContentUpdated: (filePath: string, content: string) => void;
  addProjectFolder: (path: string) => void;
  removeProjectFolder: (path: string) => void;

  addObjectTag: (objectId: ID, tag: string) => void;
  removeObjectTag: (objectId: ID, tag: string) => void;
  setObjectCharacter: (id: ID, patch: Partial<CharacterMovementConfig>, coalesce?: boolean) => void;
  updateInputMap: (actions: InputActionMapEntry[], coalesce?: boolean) => void;
  updateProjectAudioConfig: (patch: Partial<ProjectAudioConfig>, coalesce?: boolean) => void;
  updateDebugConfig: (patch: Partial<ProjectDebugConfig>, coalesce?: boolean) => void;
  pruneUnusedResources: () => { removedMaterials: number; removedTextures: number };
}

let coalesceState = { label: '', time: 0 };

const activeActionOf = (p: Project) => p.actions.find((a) => a.id === p.activeActionId) ?? p.actions[0];

function nextName(project: Project, base: string, extraObjects?: SceneObject[]): string {
  const names = new Set((extraObjects ?? project.objects).map((o) => o.name));
  let i = 1;
  while (names.has(`${base}.${String(i).padStart(3, '0')}`)) i++;
  return `${base}.${String(i).padStart(3, '0')}`;
}

function findObjectContainer(
  proj: Project,
  id: ID,
): { objects: SceneObject[]; obj: SceneObject; scene?: SceneEntry } | null {
  const direct = proj.objects.find((o) => o.id === id);
  if (direct) return { objects: proj.objects, obj: direct };
  if (proj.scenes?.length) {
    if (proj.hudSceneId) {
      const hudSc = proj.scenes.find((sc) => sc.id === proj.hudSceneId);
      if (hudSc) {
        const inHud = hudSc.objects.find((o) => o.id === id);
        if (inHud) return { objects: hudSc.objects, obj: inHud, scene: hudSc };
      }
    }
    for (const sc of proj.scenes) {
      if (sc.id === proj.activeSceneId) continue;
      const found = sc.objects.find((o) => o.id === id);
      if (found) return { objects: sc.objects, obj: found, scene: sc };
    }
  }
  return null;
}

function createCleanObjectMaterial(p: Project, baseName = 'Material base'): MaterialData {
  const m = defaultMaterial(nextName(p, baseName));
  m.color = '#b9c1cf';
  m.roughness = 0.5;
  m.metallic = 0;
  m.textureId = null;
  m.normalTextureId = null;
  m.roughnessTextureId = null;
  m.metalnessTextureId = null;
  m.aoTextureId = null;
  m.bumpTextureId = null;
  m.emissiveTextureId = null;
  m.alphaTextureId = null;
  m.nodes = null;
  p.materials.push(m);
  return m;
}

function cloneMaterialForObject(p: Project, source: MaterialData | undefined, baseName: string): MaterialData {
  if (!source) return createCleanObjectMaterial(p, `${baseName} Mat`);
  const clone: MaterialData = {
    ...structuredClone(source),
    id: uid('mat_'),
    name: nextName(p, `${baseName} Mat`),
  };
  p.materials.push(clone);
  return clone;
}

export const useStudio = create<StudioState>((set, get) => ({
  project: null,
  revision: 0,
  past: [],
  future: [],
  dirty: false,
  saving: false,
  lastSavedAt: null,
  selection: emptySelection(),
  mode: 'object',
  selectMode: 'vertex',
  tool: 'select',
  workspace: 'layout',
  previousWorkspace: 'layout',
  transformSpace: 'world',
  pivotMode: 'median',
  cursor3d: [0, 0, 0],
  activeCollectionId: null,
  assetStoreOpen: false,
  assetStoreCategory: 'all',
  assetStoreTargetMode: 'root',
  snap: false,
  showOverlays: true,
  showGrid: true,
  showColliders: true,
  selectedCollider: null,
  boxSelectMode: false,
  orbitLocked: false,
  shading: 'material',
  cameraView: false,
  orthographic: false,
  screenMode: false,
  autoKey: false,
  sculpt: { radius: 0.25, strength: 0.5, symmetryX: false },
  terrainBrush: { tool: 'raise', radius: 3.5, strength: 0.45, paintColor: '#568c4a' },
  console: [],
  bottomTab: 'anim',
  activeMaterialId: null,
  historyLabel: '',
  blueprintTarget: null,
  blueprintWorkspaceOpen: false,
  psEditorOpen: false,
  psEditorTarget: null,
  vfxWorkspaceOpen: false,
  vfxTarget: null,

  openProject: (project) => {
    const action = activeActionOf(project);
    const is2d = project.engineMode === '2d';
    const initialScenes: SceneEntry[] = project.scenes?.length
      ? project.scenes
      : [{
          id: uid('scn_'),
          name: project.name || 'Cena Principal',
          engineMode: is2d ? '2d' : '3d',
          objects: cloneObjectDeep(project.objects),
          collections: cloneObjectDeep(project.collections),
          activeCameraId: project.activeCameraId ?? null,
          environment: cloneObjectDeep(project.environment),
          hudSceneId: project.hudSceneId ?? null,
          hudEnabled: project.hudEnabled ?? true,
        }];
    const initialActiveSceneId = project.activeSceneId && initialScenes.some((sc) => sc.id === project.activeSceneId)
      ? project.activeSceneId
      : initialScenes[0].id;
    const activeSceneMeta = initialScenes.find((sc) => sc.id === initialActiveSceneId);
    const normalizedProject: Project = {
      ...project,
      materials: cloneObjectDeep(project.materials),
      textures: cloneObjectDeep(project.textures),
      scenes: cloneObjectDeep(initialScenes),
      activeSceneId: initialActiveSceneId,
      hudSceneId: project.hudSceneId !== undefined ? project.hudSceneId : (activeSceneMeta?.hudSceneId ?? null),
      hudEnabled: project.hudEnabled !== undefined ? project.hudEnabled : (activeSceneMeta?.hudEnabled ?? true),
    };
    if (!is2d && normalizedProject.objects.length === 0 && normalizedProject.collections[0]) {
      const groundObj = createCheckerGroundObject(normalizedProject, normalizedProject.collections[0].id);
      normalizedProject.objects.push(groundObj);
      const actIdx = normalizedProject.scenes!.findIndex((sc) => sc.id === initialActiveSceneId);
      if (actIdx >= 0 && normalizedProject.scenes![actIdx].objects.length === 0) {
        normalizedProject.scenes![actIdx].objects.push(cloneObjectDeep(groundObj));
      }
    }
    repairMisalignedColliders(normalizedProject.objects);
    for (const sc of normalizedProject.scenes ?? []) {
      repairMisalignedColliders(sc.objects);
    }
    clock.setRange(action.frameStart, action.frameEnd);
    clock.setFps(project.render.fps);
    clock.setFrame(action.frameStart);
    clock.pause();
    const defaultGrid = useSettings.getState().editor.defaultGridVisible;
    set({
      project: normalizedProject, revision: get().revision + 1, past: [], future: [], dirty: false,
      selection: emptySelection(), mode: 'object', workspace: 'layout', tool: 'select',
      transformSpace: 'world', pivotMode: 'median', cursor3d: [0, 0, 0],
      shading: 'material', showOverlays: true, showGrid: defaultGrid, showColliders: get().showColliders, selectedCollider: null,
      boxSelectMode: false, orbitLocked: false, snap: false,
      orthographic: is2d,
      cameraView: false,
      screenMode: false,
      activeCollectionId: normalizedProject.collections[0]?.id ?? null,
      activeMaterialId: normalizedProject.materials[0]?.id ?? null,
      assetStoreOpen: false,
      console: [`Projeto ${is2d ? '2D' : '3D'} “${project.name}” aberto no PRISM ENGINE.`],
    });
  },
  createNewScene: (mode, opts) => {
    const state = get();
    const project = state.project;
    if (!project) return null;
    const curIs2d = project.engineMode === '2d';
    const targetMode: '2d' | '3d' = mode ?? (curIs2d ? '2d' : '3d');
    const targetIs2d = targetMode === '2d';
    const currentScenes: SceneEntry[] = project.scenes?.length
      ? cloneObjectDeep(project.scenes)
      : [{
          id: project.activeSceneId ?? uid('scn_'),
          name: project.name || 'Cena Principal',
          engineMode: curIs2d ? '2d' : '3d',
          objects: cloneObjectDeep(project.objects),
          collections: cloneObjectDeep(project.collections),
          activeCameraId: project.activeCameraId ?? null,
          environment: cloneObjectDeep(project.environment),
          hudSceneId: project.hudSceneId ?? null,
          hudEnabled: project.hudEnabled ?? true,
        }];
    const activeId = project.activeSceneId ?? currentScenes[0].id;
    const activeIdx = currentScenes.findIndex((sc) => sc.id === activeId);
    if (activeIdx >= 0) {
      currentScenes[activeIdx] = {
        ...currentScenes[activeIdx],
        engineMode: curIs2d ? '2d' : '3d',
        objects: cloneObjectDeep(project.objects),
        collections: cloneObjectDeep(project.collections),
        activeCameraId: project.activeCameraId ?? null,
        environment: cloneObjectDeep(project.environment),
        hudSceneId: project.hudSceneId ?? null,
        hudEnabled: project.hudEnabled ?? true,
      };
    }
    const nextCol: CollectionData = {
      id: uid('col_'),
      name: targetIs2d ? 'Cena 2D' : 'Cena 3D',
      visible: true,
      color: targetIs2d ? '#35d6c8' : '#8b7cff',
    };
    const nextEnv = targetIs2d
      ? { ...cloneObjectDeep(DEFAULT_ENVIRONMENT), groundVisible: false, gridVisible: true, fogEnabled: false }
      : cloneObjectDeep(DEFAULT_ENVIRONMENT);
    const existingNames = new Set(currentScenes.map((sc) => sc.name));
    let nextNameStr = opts?.name?.trim() || '';
    if (!nextNameStr) {
      const prefix = targetIs2d ? 'Cena 2D' : 'Cena 3D';
      let idx = 1;
      nextNameStr = `${prefix} ${idx}`;
      while (existingNames.has(nextNameStr)) {
        idx += 1;
        nextNameStr = `${prefix} ${idx}`;
      }
    } else if (existingNames.has(nextNameStr)) {
      let idx = 2;
      while (existingNames.has(`${nextNameStr} ${idx}`)) idx += 1;
      nextNameStr = `${nextNameStr} ${idx}`;
    }
    const nextMaterials = cloneObjectDeep(project.materials);
    const nextTextures = cloneObjectDeep(project.textures);
    const nextObjects: SceneObject[] = [];
    if (!targetIs2d) {
      const tempProj = { ...project, materials: nextMaterials, textures: nextTextures };
      nextObjects.push(createCheckerGroundObject(tempProj, nextCol.id));
    }
    const newScene: SceneEntry = {
      id: uid('scn_'),
      name: nextNameStr,
      engineMode: targetMode,
      objects: nextObjects,
      collections: [nextCol],
      activeCameraId: null,
      environment: nextEnv,
      hudSceneId: null,
      hudEnabled: true,
    };
    currentScenes.push(newScene);
    if (opts?.linkAsHud && !curIs2d && targetIs2d && activeIdx >= 0) {
      currentScenes[activeIdx].hudSceneId = newScene.id;
      currentScenes[activeIdx].hudEnabled = true;
    }
    if (opts?.stayInCurrent) {
      const nextProject: Project = {
        ...project,
        materials: nextMaterials,
        textures: nextTextures,
        scenes: currentScenes,
        hudSceneId: opts?.linkAsHud && !curIs2d && targetIs2d ? newScene.id : project.hudSceneId,
        hudEnabled: opts?.linkAsHud && !curIs2d && targetIs2d ? true : project.hudEnabled,
        updatedAt: Date.now(),
      };
      set({
        project: nextProject,
        revision: state.revision + 1,
        dirty: true,
        console: [...state.console.slice(-80), `Nova cena ${targetMode.toUpperCase()} criada: “${newScene.name}”.`],
      });
      return newScene.id;
    }
    const nextProject: Project = {
      ...project,
      materials: nextMaterials,
      textures: nextTextures,
      scenes: currentScenes,
      activeSceneId: newScene.id,
      objects: cloneObjectDeep(nextObjects),
      collections: [cloneObjectDeep(nextCol)],
      activeCameraId: null,
      environment: cloneObjectDeep(nextEnv),
      engineMode: newScene.engineMode,
      hudSceneId: newScene.hudSceneId ?? null,
      hudEnabled: newScene.hudEnabled ?? true,
      updatedAt: Date.now(),
    };
    set({
      project: nextProject,
      revision: state.revision + 1,
      dirty: true,
      selection: emptySelection(),
      tool: 'select',
      activeCollectionId: nextCol.id,
      orthographic: targetIs2d,
      cameraView: false,
      mode: 'object',
      workspace: targetIs2d && (state.workspace === 'model' || state.workspace === 'rig' || state.workspace === 'sculpt')
        ? 'layout'
        : state.workspace,
      console: [...state.console.slice(-80), `Nova cena ${targetMode.toUpperCase()} criada: “${newScene.name}”.`],
    });
    return newScene.id;
  },
  switchScene: (sceneId) => {
    const state = get();
    const project = state.project;
    if (!project || !project.scenes?.length) return;
    if (project.activeSceneId === sceneId) return;
    const targetIdx = project.scenes.findIndex((sc) => sc.id === sceneId);
    if (targetIdx < 0) return;
    const is2d = project.engineMode === '2d';
    const nextScenes = cloneObjectDeep(project.scenes);
    const currentIdx = nextScenes.findIndex((sc) => sc.id === project.activeSceneId);
    if (currentIdx >= 0) {
      nextScenes[currentIdx] = {
        ...nextScenes[currentIdx],
        engineMode: is2d ? '2d' : '3d',
        objects: cloneObjectDeep(project.objects),
        collections: cloneObjectDeep(project.collections),
        activeCameraId: project.activeCameraId ?? null,
        environment: cloneObjectDeep(project.environment),
        hudSceneId: project.hudSceneId ?? null,
        hudEnabled: project.hudEnabled ?? true,
      };
    }
    const target = nextScenes[targetIdx];
    const targetIs2d = target.engineMode === '2d';
    const nextProject: Project = {
      ...project,
      scenes: nextScenes,
      activeSceneId: target.id,
      engineMode: target.engineMode,
      objects: cloneObjectDeep(target.objects),
      collections: cloneObjectDeep(target.collections),
      activeCameraId: target.activeCameraId ?? null,
      environment: cloneObjectDeep(target.environment),
      hudSceneId: target.hudSceneId ?? null,
      hudEnabled: target.hudEnabled ?? true,
      updatedAt: Date.now(),
    };
    set({
      project: nextProject,
      revision: state.revision + 1,
      selection: emptySelection(),
      tool: 'select',
      activeCollectionId: nextProject.collections[0]?.id ?? null,
      orthographic: targetIs2d,
      cameraView: false,
      mode: 'object',
      workspace: targetIs2d && (state.workspace === 'model' || state.workspace === 'rig' || state.workspace === 'sculpt')
        ? 'layout'
        : state.workspace,
    });
  },
  closeSceneTab: (sceneId) => {
    const state = get();
    const project = state.project;
    if (!project || !project.scenes || project.scenes.length <= 1) return false;
    const idx = project.scenes.findIndex((sc) => sc.id === sceneId);
    if (idx < 0) return false;
    const isClosingActive = project.activeSceneId === sceneId;
    const nextScenes = cloneObjectDeep(project.scenes);
    if (!isClosingActive) {
      const activeIdx = nextScenes.findIndex((sc) => sc.id === project.activeSceneId);
      if (activeIdx >= 0) {
        nextScenes[activeIdx] = {
          ...nextScenes[activeIdx],
          engineMode: project.engineMode === '2d' ? '2d' : '3d',
          objects: cloneObjectDeep(project.objects),
          collections: cloneObjectDeep(project.collections),
          activeCameraId: project.activeCameraId ?? null,
          environment: cloneObjectDeep(project.environment),
          hudSceneId: project.hudSceneId ?? null,
          hudEnabled: project.hudEnabled ?? true,
        };
      }
      nextScenes.splice(idx, 1);
      for (const sc of nextScenes) {
        if (sc.hudSceneId === sceneId) sc.hudSceneId = null;
      }
      set({
        project: {
          ...project,
          scenes: nextScenes,
          hudSceneId: project.hudSceneId === sceneId ? null : project.hudSceneId,
          updatedAt: Date.now(),
        },
        revision: state.revision + 1,
        dirty: true,
      });
      return true;
    }
    nextScenes.splice(idx, 1);
    for (const sc of nextScenes) {
      if (sc.hudSceneId === sceneId) sc.hudSceneId = null;
    }
    const nextActive = nextScenes[Math.min(idx, nextScenes.length - 1)];
    const nextIs2d = nextActive.engineMode === '2d';
    const nextProject: Project = {
      ...project,
      scenes: nextScenes,
      activeSceneId: nextActive.id,
      engineMode: nextActive.engineMode,
      objects: cloneObjectDeep(nextActive.objects),
      collections: cloneObjectDeep(nextActive.collections),
      activeCameraId: nextActive.activeCameraId ?? null,
      environment: cloneObjectDeep(nextActive.environment),
      hudSceneId: nextActive.hudSceneId ?? null,
      hudEnabled: nextActive.hudEnabled ?? true,
      updatedAt: Date.now(),
    };
    set({
      project: nextProject,
      revision: state.revision + 1,
      dirty: true,
      selection: emptySelection(),
      tool: 'select',
      activeCollectionId: nextProject.collections[0]?.id ?? null,
      orthographic: nextIs2d,
      cameraView: false,
      mode: 'object',
      workspace: nextIs2d && (state.workspace === 'model' || state.workspace === 'rig' || state.workspace === 'sculpt')
        ? 'layout'
        : state.workspace,
    });
    return true;
  },
  setHudScene: (sceneId) => get().mutate('Vincular Overlay 2D', (proj) => {
    proj.hudSceneId = sceneId;
    if (sceneId) proj.hudEnabled = true;
    const activeSc = proj.scenes?.find((sc) => sc.id === proj.activeSceneId);
    if (activeSc) {
      activeSc.hudSceneId = sceneId;
      if (sceneId) activeSc.hudEnabled = true;
    }
  }),
  setHudEnabled: (enabled) => get().mutate(enabled ? 'Exibir Overlay 2D' : 'Ocultar Overlay 2D', (proj) => {
    proj.hudEnabled = enabled;
    const activeSc = proj.scenes?.find((sc) => sc.id === proj.activeSceneId);
    if (activeSc) activeSc.hudEnabled = enabled;
  }),
  closeProject: () => {
    clock.pause();
    set({
      project: null,
      selection: emptySelection(),
      mode: 'object',
      workspace: 'layout',
      tool: 'select',
      transformSpace: 'world',
      pivotMode: 'median',
      cursor3d: [0, 0, 0],
      shading: 'material',
      boxSelectMode: false,
      orbitLocked: false,
      past: [],
      future: [],
      dirty: false,
      saving: false,
      lastSavedAt: null,
      activeCollectionId: null,
      previousWorkspace: 'layout',
      blueprintTarget: null,
      blueprintWorkspaceOpen: false,
      psEditorOpen: false,
      psEditorTarget: null,
      screenMode: false,
      assetStoreOpen: false,
    });
  },
  markSaved: (savedRevision, savedAt) => set((state) => {
    const isLatest = savedRevision === undefined || state.revision === savedRevision;
    const nextProject = state.project && typeof savedAt === 'number'
      ? { ...state.project, updatedAt: savedAt }
      : state.project;
    return {
      project: nextProject,
      dirty: isLatest ? false : state.dirty,
      lastSavedAt: savedAt ?? Date.now(),
    };
  }),
  setSaving: (saving) => set({ saving }),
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
    const undoCap = Math.max(10, Math.min(200, useSettings.getState().editor.undoLimit || 60));
    if (!coalescing) past = [...past, project].slice(-undoCap);
    coalesceState = { label, time: now };
    set({ project: next, revision: get().revision + 1, past, future: [], dirty: true, historyLabel: label });
    const action = activeActionOf(next);
    if (action) clock.setRange(action.frameStart, action.frameEnd);
  },

  pushHistory: () => {
    const project = get().project;
    if (!project) return;
    const undoCap = Math.max(10, Math.min(200, useSettings.getState().editor.undoLimit || 60));
    set({ past: [...get().past, project].slice(-undoCap), future: [], dirty: true });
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
    for (const sc of prev.scenes ?? []) {
      for (const o of sc.objects) ids.add(o.id);
    }
    const sel = get().selection;
    if (sel.objectIds.some((id) => !ids.has(id))) {
      const nextIds = sel.objectIds.filter((id) => ids.has(id));
      set({ selection: { ...sel, objectIds: nextIds } });
    }
  },

  redo: () => {
    const { future, project, past } = get();
    if (!future.length || !project) return;
    const next = future[0];
    set({ project: next, future: future.slice(1), past: [...past, project].slice(-80), revision: get().revision + 1, dirty: true });
    const ids = new Set(next.objects.map((o) => o.id));
    for (const sc of next.scenes ?? []) {
      for (const o of sc.objects) ids.add(o.id);
    }
    const sel = get().selection;
    if (sel.objectIds.some((id) => !ids.has(id))) {
      const nextIds = sel.objectIds.filter((id) => ids.has(id));
      set({ selection: { ...sel, objectIds: nextIds } });
    }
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
    const curCol = get().selectedCollider;
    const nextCol = curCol && objectIds.includes(curCol.objectId) ? curCol : null;
    const proj = get().project;
    let nextActiveMaterialId = get().activeMaterialId;
    if (proj && objectIds.length > 0) {
      const firstObj = findObjectContainer(proj, objectIds[0])?.obj;
      if (firstObj?.kind === 'mesh' && firstObj.mesh) {
        nextActiveMaterialId = firstObj.mesh.materialId && proj.materials.some((m) => m.id === firstObj.mesh!.materialId)
          ? firstObj.mesh.materialId
          : null;
      }
    }
    set({
      selection: { ...emptySelection(), objectIds },
      selectedCollider: nextCol,
      activeMaterialId: nextActiveMaterialId,
    });
  },
  setBone: (boneId) => set({ selection: { ...get().selection, boneId } }),
  setMode: (mode) => {
    const is2d = resolveEngineMode(get().project) === '2d';
    const nextMode: EditMode = is2d ? 'object' : mode;
    const curTool = get().tool;
    const nextTool = nextMode === 'sculpt'
      ? 'sculptDraw'
      : curTool.startsWith('sculpt')
        ? 'select'
        : curTool;
    set({
      mode: nextMode,
      selection: { ...emptySelection(), objectIds: get().selection.objectIds },
      tool: nextTool,
    });
  },
  setSelectMode: (selectMode) => set({ selectMode, selection: { ...get().selection, vertices: [], edges: [], faces: [] } }),
  setTool: (tool) => {
    set({ tool });
  },
  setWorkspace: (workspace) => {
    if (workspace === 'store') {
      set({ assetStoreOpen: true });
      return;
    }
    const is2d = resolveEngineMode(get().project) === '2d';
    const safeWs: Workspace = is2d && (workspace === 'sculpt' || workspace === 'rig' || workspace === 'model')
      ? 'layout'
      : workspace;
    const mode: EditMode = safeWs === 'sculpt' ? 'sculpt' : safeWs === 'rig' ? 'pose' : safeWs === 'model' ? 'edit' : 'object';
    const curTool = get().tool;
    const nextTool = mode === 'sculpt'
      ? 'sculptDraw'
      : curTool.startsWith('sculpt')
        ? 'select'
        : curTool;
    set({
      workspace: safeWs,
      previousWorkspace: safeWs,
      mode,
      tool: nextTool,
      selection: { ...emptySelection(), objectIds: get().selection.objectIds },
    });
    if (safeWs === 'animate') clock.pause();
  },
  setTerrainBrush: (patch) => set({ terrainBrush: { ...get().terrainBrush, ...patch } }),
  enterTerrainMode: () => {
    const st = get();
    const p = st.project;
    if (!p || resolveEngineMode(p) === '2d') return;
    const selectedTerrain = p.objects.find((o) => st.selection.objectIds.includes(o.id) && o.kind === 'terrain');
    const anyTerrain = selectedTerrain ?? p.objects.find((o) => o.kind === 'terrain');
    set({
      workspace: 'layout',
      mode: 'terrain',
      selection: {
        ...emptySelection(),
        objectIds: anyTerrain ? [anyTerrain.id] : [],
      },
    });
  },
  setTransformSpace: (transformSpace) => set({ transformSpace }),
  setPivotMode: (pivotMode) => set({ pivotMode }),
  setCursor3d: (cursor3d) => set({ cursor3d }),
  snapCursorToSelection: () => {
    const p = get().project;
    const id = get().selection.objectIds[0];
    if (!p || !id) {
      set({ cursor3d: [0, 0, 0] });
      return;
    }
    const obj = p.objects.find((o) => o.id === id);
    if (!obj) return;
    set({ cursor3d: [...obj.transform.position] as Vec3 });
  },
  setActiveCollection: (activeCollectionId) => set({ activeCollectionId }),
  openAssetStore: (opts) => {
    set({
      assetStoreOpen: true,
      assetStoreCategory: opts?.category ?? 'all',
      assetStoreTargetMode: opts?.targetMode ?? 'root',
    });
  },
  closeAssetStore: () => {
    set({ assetStoreOpen: false });
  },
  setSnap: (snap) => set({ snap }),
  setShowOverlays: (showOverlays) => set({ showOverlays }),
  setShowGrid: (showGrid) => set({ showGrid }),
  setShowColliders: (showColliders) => set({ showColliders }),
  setSelectedCollider: (selectedCollider) => set({ selectedCollider }),
  setBoxSelectMode: (boxSelectMode) => set({ boxSelectMode }),
  setOrbitLocked: (orbitLocked) => set({ orbitLocked }),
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
  setScreenMode: (screenMode) => set({ screenMode }),
  toggleScreenMode: () => set((state) => ({ screenMode: !state.screenMode })),
  setAutoKey: (autoKey) => set({ autoKey }),
  setSculpt: (s) => set({ sculpt: { ...get().sculpt, ...s } }),
  setBottomTab: (bottomTab) => set({ bottomTab }),
  setActiveMaterial: (activeMaterialId) => set({ activeMaterialId }),
  log: (msg) => set({ console: [`${new Date().toLocaleTimeString('pt-BR')}  ${msg}`, ...get().console].slice(0, 200) }),

  updateObject: (id, patch, coalesce) => get().mutate('Editar objeto', (p) => {
    const found = findObjectContainer(p, id);
    if (found) Object.assign(found.obj, patch);
  }, coalesce),

  setTransform: (id, t, coalesce = true) => {
    get().mutate('Transformar', (p) => {
      const found = findObjectContainer(p, id);
      if (!found) return;
      found.obj.transform = t;
      if (found.obj.ui2d) {
        syncTransformToUi2D(found.obj, t, found.objects, getLiveUi2DViewportSize());
      }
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

  setMultiTransforms: (updates) => {
    if (!updates.length) return;
    get().mutate('Transformar seleção', (p) => {
      const action = get().autoKey ? activeActionOf(p) : undefined;
      const viewSize = getLiveUi2DViewportSize();
      for (const u of updates) {
        const obj = p.objects.find((o) => o.id === u.id);
        if (!obj || obj.locked) continue;
        obj.transform = u.transform;
        if (obj.ui2d) {
          syncTransformToUi2D(obj, u.transform, p.objects, viewSize);
        }
        if (action) {
          setKeyframe(action, u.id, 'position', clock.frame, u.transform.position);
          setKeyframe(action, u.id, 'rotation', clock.frame, u.transform.rotation);
          setKeyframe(action, u.id, 'scale', clock.frame, u.transform.scale);
        }
      }
    }, false);
  },

  addObject: (obj, label = 'Adicionar objeto') => get().mutate(label, (p) => {
    let nextActiveMatId = get().activeMaterialId;
    if (obj.kind === 'mesh' && obj.mesh) {
      if (!obj.mesh.materialId || !p.materials.some((m) => m.id === obj.mesh!.materialId)) {
        const mat = createCleanObjectMaterial(p, `${obj.name} Mat`);
        obj.mesh.materialId = mat.id;
      }
      nextActiveMatId = obj.mesh.materialId;
    }
    p.objects.push(obj);
    set({ selection: { ...emptySelection(), objectIds: [obj.id] }, activeMaterialId: nextActiveMatId });
  }),

  addPrimitive: (kind, atPosition?: Vec3) => {
    const p = get().project;
    if (!p) return;
    if (resolveEngineMode(p) === '2d') {
      notify('Objetos 3D não são permitidos em cenas 2D. Alterne ou crie uma cena 3D.', {
        title: 'Contexto 2D ativo',
        variant: 'warning',
      });
      return;
    }
    const collectionId = get().activeCollectionId && p.collections.some((c) => c.id === get().activeCollectionId)
      ? get().activeCollectionId!
      : p.collections[0]?.id ?? '';
    const label = PRIMITIVE_LABELS[kind] ?? kind;
    get().mutate(`Adicionar ${label}`, (proj) => {
      const objName = nextName(proj, PRIMITIVE_LABELS[kind] ?? 'Objeto');
      const isChecker = kind === 'checker_ground';
      const mat = isChecker
        ? createCheckerGroundMaterial(proj, `${objName} Mat`, CHECKER_GROUND_TILE_REPEAT)
        : createCleanObjectMaterial(proj, `${objName} Mat`);
      const mesh = isChecker ? createCheckerGroundMesh(CHECKER_GROUND_SIZE, 1) : createPrimitive(kind);
      const obj = createMeshObject(
        { ...mesh, primitive: (isChecker ? 'plane' : kind) as any },
        objName,
        collectionId,
        mat.id,
      );
      const isFlatGround = kind === 'plane' || kind === 'grid' || kind === 'circle' || kind === 'checker_ground';
      const meshBounds = isFlatGround ? null : computeMeshBounds(mesh);
      const liftY = meshBounds && Number.isFinite(meshBounds.min[1]) && meshBounds.min[1] < -1e-4
        ? -meshBounds.min[1] * (obj.transform.scale[1] || 1)
        : 0;
      obj.transform.position = atPosition
        ? [atPosition[0], atPosition[1] + liftY, atPosition[2]]
        : [0, liftY, 0];
      obj.physics = buildAutoPhysicsForObject(obj, proj.objects) ?? { enabled: false, mass: 1, gravity: false, isStatic: false };
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] }, activeMaterialId: mat.id });
    });
    get().log(`Objeto criado: ${label}`);
    notify(`${label} adicionado à cena.`, { title: 'Objeto adicionado', variant: 'success' });
  },

  addGodotNode: (nodeId, options) => {
    const p = get().project;
    if (!p) return null;
    const def = getGodotNodeDef(nodeId);
    if (!def) return null;
    const curMode = resolveEngineMode(p);
    if (curMode === '2d' && def.mode === '3d') {
      notify(`"${def.className}" é um nó 3D e não pode ser inserido em uma cena 2D.`, {
        title: 'Contexto 2D ativo',
        variant: 'warning',
      });
      return null;
    }
    if (curMode === '3d' && def.mode === '2d' && def.builder.type !== 'ui2d') {
      notify(`"${def.className}" é um recurso exclusivo de cena 2D. Crie ou abra uma Cena 2D para utilizá-lo.`, {
        title: 'Contexto 3D ativo',
        variant: 'warning',
      });
      return null;
    }
    const targetColId = options?.collectionId && p.collections.some((c) => c.id === options.collectionId)
      ? options.collectionId
      : get().activeCollectionId && p.collections.some((c) => c.id === get().activeCollectionId)
        ? get().activeCollectionId!
        : p.collections[0]?.id ?? '';
    let createdId = '';
    let appliedTargetName: string | null = null;
    get().mutate(`Adicionar ${def.className}`, (proj) => {
      const prevIds = new Set(proj.objects.map((o) => o.id));
      const obj = instantiateGodotNodeInProject(proj, def, targetColId, {
        atPosition: options?.atPosition,
        parentId: options?.parentId ?? null,
      });
      createdId = obj.id;
      if (prevIds.has(obj.id)) {
        appliedTargetName = obj.name;
      }
      set({
        selection: { ...emptySelection(), objectIds: [obj.id] },
        ...(obj.mesh?.materialId ? { activeMaterialId: obj.mesh.materialId } : {}),
        ...(obj.kind === 'armature' ? { mode: 'pose', workspace: 'rig' } : {}),
      });
    });
    if (appliedTargetName) {
      get().log(`Material aplicado: ${def.className} -> ${appliedTargetName}`);
      notify(`${def.className} aplicado em ${appliedTargetName}.`, {
        title: def.category,
        variant: 'success',
      });
    } else {
      get().log(`Elemento adicionado: ${def.className} (${def.category})`);
      notify(`${def.className} adicionado à cena.`, {
        title: def.category,
        variant: 'success',
      });
    }
    return createdId || null;
  },

  addTerrain: (atPosition?: Vec3, opts?: Partial<Omit<TerrainData, 'heights'>>) => {
    const p = get().project;
    if (!p) return;
    if (resolveEngineMode(p) === '2d') {
      notify('Terrenos 3D não são permitidos em cenas 2D.', { title: 'Contexto 2D ativo', variant: 'warning' });
      return;
    }
    const collectionId = get().activeCollectionId && p.collections.some((c) => c.id === get().activeCollectionId)
      ? get().activeCollectionId!
      : p.collections[0]?.id ?? '';
    get().mutate('Adicionar Terreno', (proj) => {
      const obj = baseObject('terrain', nextName(proj, 'Terreno'), collectionId);
      obj.terrain = createBlankTerrainData(opts);
      obj.transform.position = [
        atPosition ? atPosition[0] : 0,
        atPosition ? atPosition[1] : 0,
        atPosition ? atPosition[2] : 0,
      ];
      obj.physics = {
        enabled: false,
        mass: 0,
        gravity: false,
        isStatic: true,
        collider: { shape: 'terrain' },
      };
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    get().log('Terreno vazio criado na cena.');
    notify('Terreno vazio criado. Use os pincéis para esculpir e pintar.', { title: 'Terreno criado', variant: 'success' });
  },

  updateTerrain: (id, patch, coalesce = true) => get().mutate('Editar terreno', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj || obj.kind !== 'terrain') return;
    const prev = obj.terrain ?? createBlankTerrainData();
    const next: TerrainData = { ...prev, ...patch };
    const segsChanged =
      (patch.segmentsX !== undefined && Math.floor(patch.segmentsX) !== Math.floor(prev.segmentsX)) ||
      (patch.segmentsZ !== undefined && Math.floor(patch.segmentsZ) !== Math.floor(prev.segmentsZ));
    if (segsChanged && patch.heights === undefined) {
      next.heights = resizeTerrainHeights(prev, next.segmentsX, next.segmentsZ);
    }
    obj.terrain = next;
    obj.meshRev = (obj.meshRev ?? 0) + 1;
  }, coalesce),

  flattenTerrain: (id) => get().mutate('Aplainar terreno', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj || obj.kind !== 'terrain') return;
    const t = obj.terrain ?? createBlankTerrainData();
    const cols = Math.max(2, Math.floor(t.segmentsX) + 1);
    const rows = Math.max(2, Math.floor(t.segmentsZ) + 1);
    obj.terrain = {
      ...t,
      heights: new Array<number>(cols * rows).fill(0),
      splatWeights: undefined,
      paintColors: undefined,
    };
    obj.meshRev = (obj.meshRev ?? 0) + 1;
  }, false),

  sculptTerrain: (id, worldX, worldZ, mode, radius = 4, strength = 0.6) => get().mutate('Esculpir terreno', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj || obj.kind !== 'terrain' || !obj.terrain) return;
    obj.terrain = sculptTerrainAt(obj.terrain, obj.transform, worldX, worldZ, { mode, radius, strength });
    obj.meshRev = (obj.meshRev ?? 0) + 1;
  }, true),

  paintTerrain: (id, worldX, worldZ, tool, radius = 4, strength = 0.55, paintColor) => get().mutate('Pintar terreno', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj || obj.kind !== 'terrain' || !obj.terrain) return;
    obj.terrain = paintTerrainAt(obj.terrain, obj.transform, worldX, worldZ, {
      tool,
      radius,
      strength,
      paintColor,
    });
    obj.meshRev = (obj.meshRev ?? 0) + 1;
  }, true),

  addLight: (type) => {
    const p = get().project;
    if (!p) return;
    const is2d = resolveEngineMode(p) === '2d';
    const lightLabel = is2d ? 'Luz 2D' : (type === 'directional' ? 'Sol' : type === 'spot' ? 'Spot' : type === 'area' ? 'Área' : type === 'ambient' ? 'Ambiente' : 'Ponto');
    get().mutate('Adicionar luz', (proj) => {
      const obj = baseObject('light', nextName(proj, lightLabel), p.collections[0]?.id ?? '');
      const pos: Vec3 = is2d
        ? [0, 0, 2]
        : type === 'directional'
          ? [4.5, 6.5, 4.5]
          : type === 'spot'
            ? [2.8, 4.2, 2.8]
            : type === 'area'
              ? [2.6, 2.8, 3.0]
              : type === 'ambient'
                ? [0, 3.2, 0]
                : [2.2, 3.0, 2.2];
      obj.transform.position = pos;
      if (!is2d && (type === 'directional' || type === 'spot' || type === 'area')) {
        obj.transform.rotation = aimDirectionRotation(pos, [0, 0.8, 0]);
      }
      obj.light = normalizeLightData({ type: is2d ? 'point' : type });
      if (is2d) {
        obj.godotNode = {
          id: '2d:PointLight2D',
          className: 'PointLight2D',
          mode: '2d',
          category: 'Node2D / Iluminação & Sombras 2D',
          inheritance: ['Node', 'CanvasItem', 'Node2D', 'Light2D', 'PointLight2D'],
          description: 'Luz pontual radial 2D com energia e sombra.',
          iconKey: 'light',
        };
      }
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    notify(`Luz "${lightLabel}" adicionada à cena.`, { title: 'Iluminação atualizada', variant: 'success' });
  },

  aimLightAt: (lightId, targetPos) => {
    const p = get().project;
    if (!p) return;
    const lightObj = p.objects.find((o) => o.id === lightId && o.kind === 'light');
    if (!lightObj) return;
    const rotation = aimDirectionRotation(lightObj.transform.position, targetPos);
    get().setTransform(lightId, { ...lightObj.transform, rotation }, false);
  },

  addCamera: (variant) => {
    const p = get().project;
    if (!p) return;
    const is2d = resolveEngineMode(p) === '2d';
    const isXr = !is2d && variant === 'xrcamera3d';
    const baseLabel = is2d ? 'Camera2D' : isXr ? 'XRCamera3D' : variant === 'camera3d' ? 'Camera3D' : 'Câmera';
    get().mutate(is2d ? 'Adicionar Camera2D' : isXr ? 'Adicionar XRCamera3D' : 'Adicionar câmera', (proj) => {
      const obj = baseObject('camera', nextName(proj, baseLabel), p.collections[0]?.id ?? '');
      obj.transform.position = is2d ? [0, 0, 10] : isXr ? [0, 1.65, 3.8] : [3.5, 2.2, 4.5];
      obj.camera = resolveCamera({
        projection: is2d ? 'orthographic' : 'perspective',
        fov: isXr ? 90 : 40,
        near: is2d ? 0.1 : isXr ? 0.05 : 0.1,
        far: isXr ? 1000 : 500,
        orthoSize: is2d ? 3.2 : 4,
        dofEnabled: false,
        dofFocus: 5,
        dofAperture: 2.8,
        xrEnabled: isXr,
        ipdMm: 63,
        guides: isXr || is2d ? 'center' : 'thirds',
      });
      if (is2d) {
        obj.godotNode = {
          id: '2d:Camera2D',
          className: 'Camera2D',
          mode: '2d',
          category: 'Node2D / Câmeras & Visibilidade 2D',
          inheritance: ['Node', 'CanvasItem', 'Node2D', 'Camera2D'],
          description: 'Câmera principal 2D com zoom, limites e suavização.',
          iconKey: 'camera',
        };
      }
      proj.objects.push(obj);
      proj.activeCameraId = obj.id;
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    notify(
      is2d
        ? 'Camera2D ortográfica adicionada e definida como ativa.'
        : isXr
          ? 'XRCamera3D adicionada (estéreo XR, IPD 63 mm) e definida como ativa.'
          : `${baseLabel} adicionada e definida como ativa.`,
      { title: isXr ? 'XRCamera3D adicionada' : 'Câmera adicionada', variant: 'success' },
    );
  },

  alignCameraToTransform: (cameraId, position, rotation) => {
    const p = get().project;
    if (!p) return;
    const cam = p.objects.find((o) => o.id === cameraId && o.kind === 'camera');
    if (!cam) return;
    get().setTransform(cameraId, { ...cam.transform, position: [...position], rotation: [...rotation] }, false);
    notify(`Câmera "${cam.name}" alinhada à vista atual.`);
  },

  addArmature: () => {
    const p = get().project;
    if (!p) return;
    if (resolveEngineMode(p) === '2d') {
      notify('Armaduras 3D não são permitidas em cenas 2D.', { title: 'Contexto 2D ativo', variant: 'warning' });
      return;
    }
    get().mutate('Adicionar esqueleto', (proj) => {
      const obj = baseObject('armature', nextName(proj, 'Armadura'), p.collections[0]?.id ?? '');
      obj.armature = createHumanoidArmature();
      obj.physics = buildAutoPhysicsForObject(obj, proj.objects) ?? { enabled: false, mass: 75, gravity: false, isStatic: false };
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] }, mode: 'pose', workspace: 'rig' });
    });
    notify('Esqueleto humanoide adicionado ao rig.', { title: 'Armadura adicionada', variant: 'success' });
  },

  addCharacter: () => {
    const p = get().project;
    if (!p) return;
    if (resolveEngineMode(p) === '2d') {
      notify('Personagens 3D não são permitidos em cenas 2D.', { title: 'Contexto 2D ativo', variant: 'warning' });
      return;
    }
    get().mutate('Adicionar personagem base', (proj) => {
      const bodyName = nextName(proj, 'Personagem');
      const mat = createCleanObjectMaterial(proj, `${bodyName} Mat`);
      const armature = baseObject('armature', nextName(proj, 'Armadura'), p.collections[0]?.id ?? '');
      armature.armature = createHumanoidArmature();
      const mesh = createMannequinMesh();
      const body = createMeshObject({ ...mesh, primitive: 'mannequin' }, bodyName, p.collections[0]?.id ?? '', mat.id);
      body.skin = skinBinding(armature.id);
      body.expressions = defaultExpressions();
      body.parentId = armature.id;
      armature.physics = buildAutoPhysicsForObject(armature, [armature, body]) ?? { enabled: false, mass: 75, gravity: false, isStatic: false };
      proj.objects.push(armature, body);
      set({ selection: { ...emptySelection(), objectIds: [armature.id] }, activeMaterialId: mat.id, mode: 'pose', workspace: 'rig' });
    });
    get().log('Personagem base criado com esqueleto humanoide e pesos automáticos.');
    notify('Personagem base criado com esqueleto e pesos.', { title: 'Personagem adicionado', variant: 'success' });
  },

  addParticles: () => {
    const p = get().project;
    if (!p) return;
    const is2d = resolveEngineMode(p) === '2d';
    get().mutate(is2d ? 'Adicionar partículas 2D' : 'Adicionar partículas', (proj) => {
      const obj = baseObject('particles', nextName(proj, is2d ? 'Partículas 2D' : 'Partículas'), p.collections[0]?.id ?? '');
      obj.transform.position = is2d ? [0, 0, 0] : [0, 1.2, 0];
      obj.particles = {
        count: 600, lifetime: 2.4, rate: 240, speed: 1.2, spread: 0.6, gravity: 0.8,
        size: 0.05, sizeEnd: 0.01, color: '#ffd27a', colorEnd: '#ff5d6c', emitter: 'sphere',
        radius: 0.25, seed: Math.floor(Math.random() * 1000),
      };
      if (is2d) {
        obj.godotNode = {
          id: '2d:CPUParticles2D',
          className: 'CPUParticles2D',
          mode: '2d',
          category: 'Node2D / Partículas & Efeitos 2D',
          inheritance: ['Node', 'CanvasItem', 'Node2D', 'CPUParticles2D'],
          description: 'Sistema de partículas 2D compatível com todos os dispositivos.',
          iconKey: 'fx',
        };
      }
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    notify('Sistema de partículas adicionado à cena.', { title: 'Efeito adicionado', variant: 'success' });
  },

  addVfx: (opts) => {
    const p = get().project;
    if (!p) return null;
    const is2d = resolveEngineMode(p) === '2d';
    let createdId: ID | null = null;
    get().mutate('Adicionar efeito VFX', (proj) => {
      const name = nextName(proj, opts?.name || (is2d ? 'Efeito VFX 2D' : 'Efeito VFX'));
      const obj = baseObject('vfx', name, proj.collections[0]?.id ?? p.collections[0]?.id ?? '');
      obj.transform.position = is2d ? [0, 0, 0] : [0, 1.0, 0];
      obj.vfx = createDefaultVfxData(name);
      if (is2d) {
        obj.isSprite2d = true;
      }
      proj.objects.push(obj);
      createdId = obj.id;
      set({
        selection: { ...emptySelection(), objectIds: [obj.id] },
        ...(opts?.openEditor !== false
          ? { vfxTarget: { kind: 'object', objectId: obj.id }, vfxWorkspaceOpen: true }
          : {}),
      });
    });
    notify(
      opts?.openEditor !== false
        ? 'Efeito VFX criado — Cena VFX separada aberta para edição manual.'
        : 'Efeito VFX adicionado à cena.',
      { title: 'VFX', variant: 'success' },
    );
    return createdId;
  },

  updateObjectVfx: (id, patch, coalesce = false) => {
    get().mutate('Editar efeito VFX', (proj) => {
      const found = findObjectContainer(proj, id);
      if (!found) return;
      const base = found.obj.vfx ?? createDefaultVfxData(found.obj.name);
      found.obj.vfx = { ...base, ...patch };
    }, coalesce);
  },

  openVfxEditor: (target) => {
    if (target) {
      set({ vfxTarget: target, vfxWorkspaceOpen: true });
      return;
    }
    const st = get();
    const p = st.project;
    if (!p) return;
    const selVfx = st.selection.objectIds.length
      ? p.objects.find((o) => o.id === st.selection.objectIds[0] && o.kind === 'vfx')
      : undefined;
    if (selVfx) {
      set({ vfxTarget: { kind: 'object', objectId: selVfx.id }, vfxWorkspaceOpen: true });
      return;
    }
    const firstVfx = p.objects.find((o) => o.kind === 'vfx');
    if (firstVfx) {
      set({ vfxTarget: { kind: 'object', objectId: firstVfx.id }, vfxWorkspaceOpen: true });
      return;
    }
    st.addVfx({ openEditor: true });
  },

  closeVfxEditor: () => set({ vfxWorkspaceOpen: false }),

  openVfxFileFromDisk: (relPath, rawJson) => {
    let data: VfxEffectData;
    try {
      const parsed = JSON.parse(rawJson);
      const fallback = createDefaultVfxData(relPath.split('/').pop()?.replace(/\.(?:pvfx|ovfx)$/i, '') || 'Efeito VFX');
      data = {
        ...fallback,
        ...(parsed && typeof parsed === 'object' ? parsed : {}),
        assetPath: relPath,
        layers: Array.isArray(parsed?.layers) && parsed.layers.length ? parsed.layers : fallback.layers,
        bursts: Array.isArray(parsed?.bursts) ? parsed.bursts : [],
        tracks: Array.isArray(parsed?.tracks) ? parsed.tracks : [],
      };
    } catch {
      data = {
        ...createDefaultVfxData(relPath.split('/').pop()?.replace(/\.(?:pvfx|ovfx)$/i, '') || 'Efeito VFX'),
        assetPath: relPath,
      };
    }
    set({ vfxTarget: { kind: 'file', path: relPath, data }, vfxWorkspaceOpen: true });
  },

  updateVfxFileData: (patch, saveToDiskProjectId) => {
    const cur = get().vfxTarget;
    if (!cur || cur.kind !== 'file') return;
    const nextData: VfxEffectData = { ...cur.data, ...patch };
    set({ vfxTarget: { kind: 'file', path: cur.path, data: nextData } });
    if (saveToDiskProjectId) {
      void writeDiskFile(
        saveToDiskProjectId,
        cur.path,
        JSON.stringify({ format: '.pvfx', version: 1, ...nextData }, null, 2),
      );
    }
  },

  addCloth: () => {
    const p = get().project;
    if (!p) return;
    if (resolveEngineMode(p) === '2d') {
      notify('Simulação de tecido 3D não é permitida em cenas 2D.', { title: 'Contexto 2D ativo', variant: 'warning' });
      return;
    }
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
    if (resolveEngineMode(p) === '2d') {
      notify('Sistema de cabelo 3D não é permitido em cenas 2D.', { title: 'Contexto 2D ativo', variant: 'warning' });
      return;
    }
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

  addFolder: (opts) => {
    const st = get();
    const p = st.project;
    if (!p) return null;
    const targetColId = opts?.collectionId ?? st.activeCollectionId ?? p.collections[0]?.id ?? '';
    let parentId: ID | null = opts?.parentId ?? null;
    if (parentId && !p.objects.some((o) => o.id === parentId)) parentId = null;
    let createdId: ID | null = null;
    get().mutate('Nova pasta na hierarquia', (proj) => {
      const colId = proj.collections.some((c) => c.id === targetColId)
        ? targetColId
        : (proj.collections[0]?.id ?? '');
      const obj = baseObject('group', nextName(proj, opts?.name ?? 'Pasta'), colId);
      obj.parentId = parentId;
      proj.objects.push(obj);
      createdId = obj.id;
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    return createdId;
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
        if (c.mesh) {
          const srcMat = c.mesh.materialId ? proj.materials.find((m) => m.id === c.mesh!.materialId) : undefined;
          const clonedMat = cloneMaterialForObject(proj, srcMat, c.name);
          c.mesh.materialId = clonedMat.id;
          c.meshRev = (c.meshRev ?? 0) + 1;
        }
        if (c.skin) c.skin.armatureId = idMap.get(c.skin.armatureId) ?? c.skin.armatureId;
        return c;
      });
      proj.objects.push(...copies);
      const firstMeshCopy = copies.find((c) => c.kind === 'mesh' && c.mesh?.materialId);
      set({
        selection: { ...emptySelection(), objectIds: copies.map((c) => c.id) },
        ...(firstMeshCopy?.mesh?.materialId ? { activeMaterialId: firstMeshCopy.mesh.materialId } : {}),
      });
    });
    notify(`${count} objeto(s) duplicado(s).`, { title: 'Seleção duplicada', variant: 'info' });
  },

  duplicateHierarchy: (rootIds) => {
    const p = get().project;
    const seeds = rootIds?.length ? rootIds : get().selection.objectIds;
    if (!p || !seeds.length) return;
    let total = 0;
    get().mutate('Duplicar hierarquia', (proj) => {
      const include = new Set<ID>(seeds);
      let added = true;
      while (added) {
        added = false;
        for (const o of proj.objects) {
          if (include.has(o.id)) continue;
          if ((o.parentId && include.has(o.parentId)) || (o.boneAttachment && include.has(o.boneAttachment.armatureId))) {
            include.add(o.id);
            added = true;
          }
        }
      }
      const list = proj.objects.filter((o) => include.has(o.id));
      total = list.length;
      const idMap = new Map<ID, ID>();
      for (const o of list) idMap.set(o.id, uid('obj_'));
      const newRoots: ID[] = [];
      const copies = list.map((obj) => {
        const c = structuredClone(obj);
        c.id = idMap.get(obj.id)!;
        c.name = nextName(proj, `${obj.name}`);
        const isRoot = !obj.parentId || !include.has(obj.parentId);
        if (isRoot) {
          newRoots.push(c.id);
          c.transform.position = [c.transform.position[0] + 0.85, c.transform.position[1], c.transform.position[2]];
        } else {
          c.parentId = idMap.get(obj.parentId!)!;
        }
        if (c.skin) c.skin.armatureId = idMap.get(c.skin.armatureId) ?? c.skin.armatureId;
        if (c.boneAttachment) {
          c.boneAttachment = {
            armatureId: idMap.get(c.boneAttachment.armatureId) ?? c.boneAttachment.armatureId,
            boneId: c.boneAttachment.boneId,
          };
        }
        if (c.mesh) {
          const srcMat = c.mesh.materialId ? proj.materials.find((m) => m.id === c.mesh!.materialId) : undefined;
          const clonedMat = cloneMaterialForObject(proj, srcMat, c.name);
          c.mesh.materialId = clonedMat.id;
          c.meshRev = (c.meshRev ?? 0) + 1;
        }
        return c;
      });
      proj.objects.push(...copies);
      const nextSel = newRoots.length ? newRoots : copies.map((c) => c.id);
      const primaryCopy = copies.find((c) => c.id === nextSel[0]);
      set({
        selection: { ...emptySelection(), objectIds: nextSel },
        ...(primaryCopy?.kind === 'mesh' && primaryCopy.mesh?.materialId ? { activeMaterialId: primaryCopy.mesh.materialId } : {}),
      });
    });
    notify(`Hierarquia completa duplicada (${total} parte(s)).`, { title: 'Hierarquia duplicada', variant: 'success' });
  },

  deleteSelected: () => {
    const p = get().project;
    const ids = new Set(get().selection.objectIds);
    if (!p || !ids.size) return;
    let removedCount = 0;
    get().mutate('Excluir', (proj) => {
      const lists: SceneObject[][] = [proj.objects];
      if (proj.hudSceneId) {
        const hudSc = proj.scenes?.find((sc) => sc.id === proj.hudSceneId);
        if (hudSc && hudSc.objects !== proj.objects) lists.push(hudSc.objects);
      }
      const totalRemove = new Set<ID>();
      for (const list of lists) {
        const localRemove = new Set<ID>([...ids].filter((id) => list.some((o) => o.id === id)));
        if (!localRemove.size) continue;
        let changed = true;
        while (changed) {
          changed = false;
          for (const o of list) {
            if (o.parentId && localRemove.has(o.parentId) && !localRemove.has(o.id)) {
              localRemove.add(o.id);
              changed = true;
            }
          }
        }
        for (const rid of localRemove) totalRemove.add(rid);
        const filtered = list.filter((o) => !localRemove.has(o.id));
        list.length = 0;
        list.push(...filtered);
        for (const o of list) {
          if (o.skin && localRemove.has(o.skin.armatureId)) o.skin = undefined;
          if (o.boneAttachment && localRemove.has(o.boneAttachment.armatureId)) o.boneAttachment = undefined;
        }
      }
      removedCount = totalRemove.size;
      for (const action of proj.actions) action.tracks = action.tracks.filter((t) => !totalRemove.has(t.targetId));
      const remainingCams = proj.objects.filter((o) => o.kind === 'camera');
      const nextActiveCam = proj.activeCameraId && !totalRemove.has(proj.activeCameraId)
        ? proj.activeCameraId
        : (remainingCams[0]?.id ?? null);
      proj.activeCameraId = nextActiveCam;
      set({
        selection: emptySelection(),
        ...(remainingCams.length === 0 ? { cameraView: false } : {}),
      });
    });
    if (removedCount > 0) {
      get().log('Objetos excluídos.');
      notify(`${removedCount} objeto(s) removido(s) da cena.`, { title: 'Objeto removido', variant: 'warning' });
    }
  },

  deleteObjectKeepChildren: (id) => {
    const p = get().project;
    if (!p) return;
    const targetInfo = findObjectContainer(p, id);
    if (!targetInfo) return;
    const targetName = targetInfo.obj.name;
    get().mutate('Remover componente preservando hierarquia', (proj) => {
      const found = findObjectContainer(proj, id);
      if (!found) return;
      const list = found.objects;
      const t = found.obj;
      for (const o of list) {
        if (o.parentId === t.id) o.parentId = t.parentId;
        if (o.skin?.armatureId === t.id) o.skin = undefined;
        if (o.boneAttachment?.armatureId === t.id) o.boneAttachment = undefined;
      }
      const nextList = list.filter((o) => o.id !== id);
      list.length = 0;
      list.push(...nextList);
      for (const action of proj.actions) action.tracks = action.tracks.filter((tr) => tr.targetId !== id);
      const remainingCams = proj.objects.filter((o) => o.kind === 'camera');
      if (proj.activeCameraId === id) {
        proj.activeCameraId = remainingCams[0]?.id ?? null;
      }
      const sel = get().selection.objectIds.filter((x) => x !== id);
      set({
        selection: { ...emptySelection(), objectIds: sel },
        ...(remainingCams.length === 0 ? { cameraView: false } : {}),
      });
    });
    notify(`Componente "${targetName}" removido sem desmontar filhos.`, { title: 'Componente removido', variant: 'info' });
  },

  setParent: (id, parentId) => get().mutate('Reagrupar', (p) => {
    if (id === parentId) return;
    const found = findObjectContainer(p, id);
    if (!found) return;
    const list = found.objects;
    if (parentId && !list.some((o) => o.id === parentId)) return;
    let cur = parentId;
    while (cur) {
      if (cur === id) return;
      cur = list.find((o) => o.id === cur)?.parentId ?? null;
    }
    const obj = found.obj;
    obj.parentId = parentId;
    if (obj.boneAttachment && obj.boneAttachment.armatureId !== parentId) {
      obj.boneAttachment = undefined;
    }
    if (obj.ui2d) {
      syncUi2DToTransform(obj, list, getLiveUi2DViewportSize(), true);
    }
  }),

  attachToBone: (objectId, armatureId, boneId) => {
    get().mutate('Acoplar ao osso', (p) => {
      const obj = p.objects.find((o) => o.id === objectId);
      const arm = p.objects.find((o) => o.id === armatureId && o.armature);
      if (!obj || !arm || objectId === armatureId) return;
      obj.parentId = armatureId;
      obj.boneAttachment = { armatureId, boneId };
      obj.collectionId = arm.collectionId;
    });
    notify('Componente acoplado ao osso preservando movimento da animação.', { title: 'Acoplado ao osso', variant: 'success' });
  },

  detachFromBone: (objectId) => get().mutate('Desacoplar do osso', (p) => {
    const obj = p.objects.find((o) => o.id === objectId);
    if (obj) obj.boneAttachment = undefined;
  }),

  reorderObject: (id, targetId, position = 'before') => get().mutate('Reordenar hierarquia', (p) => {
    if (id === targetId) return;
    const found = findObjectContainer(p, id);
    if (!found) return;
    const list = found.objects;
    const fromIdx = list.findIndex((o) => o.id === id);
    if (fromIdx < 0) return;
    const [item] = list.splice(fromIdx, 1);
    let toIdx = list.findIndex((o) => o.id === targetId);
    if (toIdx < 0) {
      list.push(item);
      return;
    }
    if (position === 'after') toIdx += 1;
    list.splice(toIdx, 0, item);
  }),

  isolateObjects: (ids) => get().mutate('Isolar seleção', (p) => {
    if (!ids.length) {
      for (const o of p.objects) o.visible = true;
      return;
    }
    const keep = new Set<ID>(ids);
    // Keep ancestors
    for (const id of ids) {
      let cur = p.objects.find((o) => o.id === id);
      while (cur?.parentId) {
        keep.add(cur.parentId);
        cur = p.objects.find((o) => o.id === cur!.parentId);
      }
    }
    // Keep descendants
    let added = true;
    while (added) {
      added = false;
      for (const o of p.objects) {
        if (keep.has(o.id)) continue;
        if ((o.parentId && keep.has(o.parentId)) || (o.boneAttachment && keep.has(o.boneAttachment.armatureId))) {
          keep.add(o.id);
          added = true;
        }
      }
    }
    const othersVisible = p.objects.some((o) => !keep.has(o.id) && o.visible);
    if (othersVisible) {
      for (const o of p.objects) o.visible = keep.has(o.id);
    } else {
      for (const o of p.objects) o.visible = true;
    }
  }),

  setCollection: (id, collectionId) => get().mutate('Mover para coleção', (p) => {
    const found = findObjectContainer(p, id);
    if (found) found.obj.collectionId = collectionId;
  }),

  toggleVisible: (id) => get().mutate('Visibilidade', (p) => {
    const found = findObjectContainer(p, id);
    if (found) found.obj.visible = !found.obj.visible;
  }),
  toggleLock: (id) => get().mutate('Bloqueio', (p) => {
    const found = findObjectContainer(p, id);
    if (found) found.obj.locked = !found.obj.locked;
  }),
  togglePhysics: (id) => get().mutate('Corpo rígido', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj) return;
    const prev = obj.physics ?? { enabled: false, mass: 1, gravity: false, isStatic: false };
    const nextEnabled = !prev.enabled;
    obj.physics = { ...prev, enabled: nextEnabled, isStatic: nextEnabled ? false : prev.isStatic };
  }),
  setObjectPhysics: (id, patch, coalesce = false) => get().mutate('Física do objeto', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj) return;
    const isFloor = obj.kind === 'mesh' && (obj.mesh?.primitive === 'plane' || obj.mesh?.primitive === 'grid');
    const prev = obj.physics ?? {
      enabled: false,
      bodyType: (isFloor || obj.kind === 'terrain' ? 'static' : 'dynamic') as 'dynamic' | 'static' | 'kinematic',
      mass: isFloor || obj.kind === 'terrain' ? 0 : 1,
      gravity: false,
      gravityScale: 1,
      restitution: 0.2,
      friction: 0.6,
      lockRotation: obj.kind === 'armature' || Boolean(obj.aiAgent?.enabled),
      isStatic: isFloor || obj.kind === 'terrain',
    };
    const next = { ...prev, ...patch };
    if (patch.bodyType === 'static' || patch.isStatic === true) {
      next.bodyType = 'static';
      next.isStatic = true;
      next.gravity = false;
      next.mass = 0;
      next.enabled = patch.enabled !== undefined ? patch.enabled : true;
    } else if (patch.bodyType === 'kinematic') {
      next.bodyType = 'kinematic';
      next.isStatic = false;
      next.enabled = patch.enabled !== undefined ? patch.enabled : true;
      if (!next.mass || next.mass <= 0) next.mass = 75;
    } else if (patch.bodyType === 'dynamic') {
      next.bodyType = 'dynamic';
      next.isStatic = false;
      next.enabled = patch.enabled !== undefined ? patch.enabled : true;
      if (!next.mass || next.mass <= 0) next.mass = 1;
    } else if (patch.gravity === true) {
      next.isStatic = false;
      next.enabled = true;
      if (!next.bodyType || next.bodyType === 'static') next.bodyType = 'dynamic';
      if (!next.mass || next.mass <= 0) next.mass = 1;
    } else if (patch.enabled === false) {
      next.gravity = false;
    } else if (patch.enabled === true && !patch.isStatic) {
      // Preserve explicit static bodyType when user enables a static collider.
      if (!next.bodyType) next.bodyType = next.isStatic ? 'static' : 'dynamic';
    }
    obj.physics = next;
  }, coalesce),

  setObjectCollider: (id, patch, coalesce = false) => get().mutate('Configurar colisor', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj) return;
    const isFloor = obj.kind === 'mesh' && (obj.mesh?.primitive === 'plane' || obj.mesh?.primitive === 'grid');
    const isArmature = obj.kind === 'armature' || Boolean(obj.aiAgent?.enabled);
    const prevPhys = obj.physics ?? {
      enabled: false,
      bodyType: isFloor || obj.kind === 'terrain' ? 'static' : isArmature ? 'kinematic' : 'dynamic',
      mass: isFloor || obj.kind === 'terrain' ? 0 : 1,
      gravity: false,
      gravityScale: 1,
      isStatic: isFloor || obj.kind === 'terrain',
    };
    const existingList = prevPhys.colliders?.length
      ? prevPhys.colliders.map((c) => ({ ...c }))
      : prevPhys.collider
        ? [{ ...prevPhys.collider }]
        : [];
    const defaultShape: ColliderShape = obj.kind === 'terrain'
      ? 'terrain'
      : isArmature
        ? 'capsule'
        : 'auto';
    const primary: ColliderData = {
      enabled: true,
      collisionLayer: 1,
      collisionMask: 1,
      ...existingList[0],
      ...patch,
      id: existingList[0]?.id ?? uid('colsh_'),
      componentKind:
        patch.componentKind ??
        existingList[0]?.componentKind ??
        ((patch.shape ?? existingList[0]?.shape ?? defaultShape) === 'polygon' ? 'CollisionPolygon' : 'CollisionShape'),
      shape: patch.shape ?? existingList[0]?.shape ?? defaultShape,
    };
    if (primary.shape === 'polygon' && (!primary.points || primary.points.length < 3)) {
      primary.componentKind = 'CollisionPolygon';
      primary.points = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
      primary.extrudeDepth = primary.extrudeDepth ?? 1;
    } else if (patch.shape && patch.shape !== 'polygon' && !patch.componentKind) {
      primary.componentKind = 'CollisionShape';
    }
    const nextList = existingList.length ? [primary, ...existingList.slice(1)] : [primary];
    obj.physics = {
      ...prevPhys,
      collider: primary,
      colliders: nextList,
    };
  }, coalesce),

  addObjectCollider: (id, componentKind = 'CollisionShape', shape) => get().mutate('Adicionar colisor', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj) return;
    const isFloor = obj.kind === 'mesh' && (obj.mesh?.primitive === 'plane' || obj.mesh?.primitive === 'grid');
    const isArmature = obj.kind === 'armature' || Boolean(obj.aiAgent?.enabled);
    const prevPhys = obj.physics ?? {
      enabled: !isFloor && obj.kind !== 'terrain',
      bodyType: isFloor || obj.kind === 'terrain' ? 'static' : isArmature ? 'kinematic' : 'dynamic',
      mass: isFloor || obj.kind === 'terrain' ? 0 : 1,
      gravity: !isFloor && obj.kind !== 'terrain' && obj.kind !== 'empty',
      gravityScale: 1,
      restitution: 0.2,
      friction: 0.6,
      lockRotation: isArmature,
      isStatic: isFloor || obj.kind === 'terrain',
    };
    const existingList = prevPhys.colliders?.length
      ? prevPhys.colliders.map((c) => ({ ...c }))
      : prevPhys.collider
        ? [{ ...prevPhys.collider }]
        : [];
    const resolvedShape: ColliderShape = shape
      ?? (componentKind === 'CollisionPolygon'
        ? 'polygon'
        : obj.kind === 'terrain'
          ? 'terrain'
          : isArmature
            ? 'capsule'
            : p.engineMode === '2d'
              ? 'box'
              : 'box');
    const idx = existingList.length + 1;
    const labelMap: Record<ColliderShape, string> = {
      auto: 'BoundsShape',
      box: p.engineMode === '2d' ? 'RectangleShape2D' : 'BoxShape3D',
      sphere: p.engineMode === '2d' ? 'CircleShape2D' : 'SphereShape3D',
      capsule: p.engineMode === '2d' ? 'CapsuleShape2D' : 'CapsuleShape3D',
      cylinder: 'CylinderShape3D',
      segment: p.engineMode === '2d' ? 'SegmentShape2D' : 'SeparationRayShape3D',
      convex: 'ConvexPolygonShape3D',
      trimesh: 'ConcavePolygonShape3D',
      polygon: 'CollisionPolygon2D',
      plane: p.engineMode === '2d' ? 'WorldBoundaryShape2D' : 'WorldBoundaryShape3D',
      terrain: 'HeightMapShape3D',
    };
    const fitted = buildFittedColliderForObject(obj, resolvedShape, p.objects, {
      id: uid('colsh_'),
      name: `${labelMap[resolvedShape] ?? componentKind} ${idx}`,
      componentKind,
      enabled: true,
      isTrigger: false,
      oneWay: false,
      collisionLayer: 1,
      collisionMask: 1,
    });
    const created: ColliderData = {
      ...fitted,
      componentKind,
    };
    const nextList = [...existingList, created];
    obj.physics = {
      ...prevPhys,
      collider: nextList[0],
      colliders: nextList,
    };
  }),

  updateObjectCollider: (id, colliderId, patch, coalesce = false) => get().mutate('Editar colisor', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj) return;
    const prevPhys = obj.physics ?? { enabled: false, mass: 1, gravity: false, isStatic: false };
    const existingList = prevPhys.colliders?.length
      ? prevPhys.colliders.map((c) => ({ ...c }))
      : prevPhys.collider
        ? [{ ...prevPhys.collider }]
        : [];
    const targetIdx = typeof colliderId === 'number'
      ? colliderId
      : existingList.findIndex((c, i) => (c.id ?? String(i)) === colliderId);
    if (targetIdx < 0 || targetIdx >= existingList.length) return;
    const prevItem = existingList[targetIdx];
    let nextItem: ColliderData = { ...prevItem, ...patch };
    if (patch.shape && patch.shape !== prevItem.shape && patch.center === undefined && patch.size === undefined) {
      const refit = buildFittedColliderForObject(obj, patch.shape, p.objects, nextItem);
      nextItem = {
        ...refit,
        componentKind: nextItem.componentKind ?? refit.componentKind,
        name: nextItem.name,
      };
    } else if (nextItem.shape === 'trimesh' && patch.shape === 'trimesh' && patch.center === undefined) {
      nextItem.center = [0, 0, 0];
    }
    if (nextItem.shape === 'polygon') {
      nextItem.componentKind = 'CollisionPolygon';
      if (!nextItem.points || nextItem.points.length < 3) {
        nextItem.points = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
      }
      if (!nextItem.extrudeDepth || nextItem.extrudeDepth <= 0) {
        nextItem.extrudeDepth = 1;
      }
    } else if (patch.shape && patch.shape !== 'polygon' && !patch.componentKind) {
      nextItem.componentKind = 'CollisionShape';
    }
    existingList[targetIdx] = nextItem;
    obj.physics = {
      ...prevPhys,
      collider: existingList[0],
      colliders: existingList,
    };
  }, coalesce),

  removeObjectCollider: (id, colliderId) => get().mutate('Remover colisor', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj?.physics) return;
    const existingList = obj.physics.colliders?.length
      ? obj.physics.colliders.map((c) => ({ ...c }))
      : obj.physics.collider
        ? [{ ...obj.physics.collider }]
        : [];
    const targetIdx = typeof colliderId === 'number'
      ? colliderId
      : existingList.findIndex((c, i) => (c.id ?? String(i)) === colliderId);
    if (targetIdx < 0) return;
    const nextList = existingList.filter((_, i) => i !== targetIdx);
    obj.physics = {
      ...obj.physics,
      collider: nextList[0],
      colliders: nextList,
    };
  }),

  setObjectAI: (id, patch, coalesce = false) => get().mutate('Configurar Agente IA', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj) return;
    const prev = obj.aiAgent ?? {
      enabled: false,
      state: 'patrol',
      speed: 2.6,
      detectionRadius: 9,
      attackRadius: 1.8,
      stoppingDistance: 1.2,
      targetObjectId: null,
      waypoints: [],
      patrolLoop: true,
      avoidObstacles: true,
    };
    obj.aiAgent = { ...prev, ...patch };
  }, coalesce),

  setObjectOrigin: (id, mode) => {
    get().mutate('Definir origem do objeto', (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj?.mesh) return;
      const b = computeMeshBounds(obj.mesh);
      let localDelta: Vec3 = [0, 0, 0];
      if (mode === 'geometryCenter') localDelta = b.geometryCenter;
      else if (mode === 'boundsCenter') localDelta = b.center;
      else if (mode === 'bottom') localDelta = [b.center[0], b.min[1], b.center[2]];
      else {
        const targetWorld = mode === 'cursor' ? get().cursor3d : ([0, 0, 0] as Vec3);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...obj.transform.rotation, 'XYZ'));
        const mat = new THREE.Matrix4().compose(
          new THREE.Vector3(...obj.transform.position),
          q,
          new THREE.Vector3(...obj.transform.scale),
        );
        const inv = mat.clone().invert();
        const lp = new THREE.Vector3(...targetWorld).applyMatrix4(inv);
        localDelta = [lp.x, lp.y, lp.z];
      }
      // Shift vertices by -localDelta and compensate transform.position by +rotScale(localDelta)
      obj.mesh = {
        ...shiftMeshVertices(obj.mesh, [-localDelta[0], -localDelta[1], -localDelta[2]]),
        primitive: obj.mesh.primitive,
        materialId: obj.mesh.materialId,
      };
      obj.meshRev = (obj.meshRev ?? 0) + 1;

      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...obj.transform.rotation, 'XYZ'));
      const offsetParent = new THREE.Vector3(
        localDelta[0] * obj.transform.scale[0],
        localDelta[1] * obj.transform.scale[1],
        localDelta[2] * obj.transform.scale[2],
      ).applyQuaternion(q);

      obj.transform.position = [
        obj.transform.position[0] + offsetParent.x,
        obj.transform.position[1] + offsetParent.y,
        obj.transform.position[2] + offsetParent.z,
      ];
      if (obj.physics) {
        const cols = obj.physics.colliders?.length
          ? obj.physics.colliders.map((c) => ({ ...c }))
          : obj.physics.collider
            ? [{ ...obj.physics.collider }]
            : [];
        for (const c of cols) {
          if (c.shape === 'trimesh') {
            c.center = [0, 0, 0];
          } else {
            const curC = c.center ?? [0, 0, 0];
            c.center = [curC[0] - localDelta[0], curC[1] - localDelta[1], curC[2] - localDelta[2]];
          }
        }
        if (cols.length) {
          obj.physics = { ...obj.physics, collider: cols[0], colliders: cols };
        }
      }
    });
    notify('Origem / pivô redefinido mantendo posição visual.', { title: 'Origem atualizada', variant: 'info' });
  },

  applyObjectTransform: (id, opts) => {
    get().mutate('Aplicar transformação na malha', (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj?.mesh) return;
      const rot: Vec3 = opts.rotation ? obj.transform.rotation : [0, 0, 0];
      const scale: Vec3 = opts.scale ? obj.transform.scale : [1, 1, 1];
      obj.mesh = {
        ...bakeMatrixIntoMesh(obj.mesh, rot, scale),
        primitive: obj.mesh.primitive,
        materialId: obj.mesh.materialId,
      };
      obj.meshRev = (obj.meshRev ?? 0) + 1;
      if (opts.rotation) obj.transform.rotation = [0, 0, 0];
      if (opts.scale) obj.transform.scale = [1, 1, 1];
      if (obj.physics) {
        const cols = obj.physics.colliders?.length
          ? obj.physics.colliders
          : obj.physics.collider
            ? [obj.physics.collider]
            : [];
        if (cols.length) {
          const refitted = cols.map((c) => buildFittedColliderForObject(obj, c.shape, p.objects, c));
          obj.physics = { ...obj.physics, collider: refitted[0], colliders: refitted };
        }
      }
    });
    notify('Rotação/Escala aplicadas permanentemente à geometria.', { title: 'Transformação aplicada', variant: 'success' });
  },

  recalculateObjectNormals: (id, flip = false) => {
    get().mutate(flip ? 'Inverter normais' : 'Recalcular normais', (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj?.mesh) return;
      obj.mesh = {
        ...recalculateNormalsOutward(obj.mesh, flip),
        primitive: obj.mesh.primitive,
        materialId: obj.mesh.materialId,
      };
      obj.meshRev = (obj.meshRev ?? 0) + 1;
    });
    notify(flip ? 'Normais da malha invertidas.' : 'Normais recalculadas para fora.', { title: 'Malha atualizada', variant: 'info' });
  },

  generateObjectUvs: (id, mode) => {
    get().mutate(mode === 'box' ? 'Gerar UVs (Caixa)' : 'Normalizar UVs', (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj?.mesh) return;
      const next = mode === 'box' ? generateBoxUvs(obj.mesh, 1) : normalizeUvs(obj.mesh);
      obj.mesh = { ...next, primitive: obj.mesh.primitive, materialId: obj.mesh.materialId };
      obj.meshRev = (obj.meshRev ?? 0) + 1;
    });
    notify(mode === 'box' ? 'Mapeamento UV cúbico gerado.' : 'Coordenadas UV normalizadas.', { title: 'UVs atualizadas', variant: 'info' });
  },

  addCollection: (name) => get().mutate('Nova coleção', (p) => {
    const col: CollectionData = {
      id: uid('col_'),
      name: name ?? `Coleção ${p.collections.length}`,
      visible: true,
      color: '#35d6c8',
    };
    p.collections.push(col);
    set({ activeCollectionId: col.id });
  }),
  renameCollection: (id, name) => get().mutate('Renomear coleção', (p) => {
    const c = p.collections.find((x) => x.id === id);
    if (c) c.name = name;
  }, true),
  setCollectionColor: (id, color) => get().mutate('Cor da coleção', (p) => {
    const c = p.collections.find((x) => x.id === id);
    if (c) c.color = color;
  }),
  toggleCollection: (id) => get().mutate('Visibilidade da coleção', (p) => {
    const c = p.collections.find((x) => x.id === id);
    if (c) c.visible = !c.visible;
  }),
  deleteCollection: (id) => get().mutate('Excluir coleção', (p) => {
    if (p.collections.length <= 1) return;
    const fallback = p.collections.find((c) => c.id !== id)!.id;
    for (const o of p.objects) if (o.collectionId === id) o.collectionId = fallback;
    p.collections = p.collections.filter((c) => c.id !== id);
    if (get().activeCollectionId === id) set({ activeCollectionId: fallback });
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
  applyModifier: (id, modId) => {
    get().mutate('Aplicar modificador na malha', (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj?.mesh || !obj.modifiers?.length) return;
      const idx = obj.modifiers.findIndex((m) => m.id === modId);
      if (idx < 0) return;
      const targetMod = obj.modifiers[idx];
      if (!targetMod.enabled) {
        obj.modifiers.splice(idx, 1);
        return;
      }
      const baked = evaluateModifiers(obj.mesh, [targetMod]);
      obj.mesh = {
        ...baked,
        primitive: 'custom',
        materialId: obj.mesh.materialId,
      };
      obj.modifiers.splice(idx, 1);
      obj.meshRev = (obj.meshRev ?? 0) + 1;
    });
    notify('Modificador aplicado permanentemente na malha.', { title: 'Modificador aplicado', variant: 'success' });
  },
  applyAllModifiers: (id) => {
    get().mutate('Aplicar todos os modificadores', (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj?.mesh || !obj.modifiers?.length) return;
      const baked = evaluateModifiers(obj.mesh, obj.modifiers);
      obj.mesh = { ...baked, primitive: 'custom', materialId: obj.mesh.materialId };
      obj.modifiers = [];
      obj.meshRev = (obj.meshRev ?? 0) + 1;
    });
    notify('Pilha de modificadores aplicada na malha.', { title: 'Modificadores aplicados', variant: 'success' });
  },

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
    p.materials = p.materials.filter((m) => m.id !== id);
    for (const o of p.objects) {
      if (o.kind === 'mesh' && o.mesh?.materialId === id) {
        const cleanMat = createCleanObjectMaterial(p, `${o.name} Mat`);
        o.mesh.materialId = cleanMat.id;
      }
    }
    const selId = get().selection.objectIds[0];
    const selObj = selId ? p.objects.find((o) => o.id === selId) : undefined;
    const nextActiveMatId = selObj?.kind === 'mesh' && selObj.mesh?.materialId
      ? selObj.mesh.materialId
      : (p.materials[0]?.id ?? null);
    set({ activeMaterialId: nextActiveMatId });
  }),
  assignMaterial: (objectId, materialId) => get().mutate('Atribuir material', (p) => {
    const o = p.objects.find((x) => x.id === objectId);
    if (o?.mesh) {
      o.mesh.materialId = materialId;
      set({ activeMaterialId: materialId });
    }
  }),
  isolateObjectMaterial: (objectId) => {
    const curProj = get().project;
    if (!curProj) return null;
    const targetObj = curProj.objects.find((o) => o.id === objectId && o.kind === 'mesh' && o.mesh);
    if (!targetObj?.mesh) return null;
    let isolatedId: string | null = targetObj.mesh.materialId ?? null;
    const users = isolatedId
      ? curProj.objects.filter((o) => o.kind === 'mesh' && o.mesh?.materialId === isolatedId).length
      : 2;
    if (isolatedId && users <= 1) {
      set({ activeMaterialId: isolatedId });
      return isolatedId;
    }
    get().mutate('Isolar material da parte', (p) => {
      const o = p.objects.find((x) => x.id === objectId && x.kind === 'mesh' && x.mesh);
      if (!o?.mesh) return;
      const base = o.mesh.materialId ? p.materials.find((m) => m.id === o.mesh!.materialId) : undefined;
      const clone = cloneMaterialForObject(p, base, o.name);
      o.mesh.materialId = clone.id;
      isolatedId = clone.id;
    });
    if (isolatedId) set({ activeMaterialId: isolatedId });
    return isolatedId;
  },
  setObjectPartMaterial: (objectId, patch, coalesce = false) => {
    let targetMatId: string | null = null;
    get().mutate('Texturizar parte isolada', (p) => {
      const o = p.objects.find((x) => x.id === objectId && x.kind === 'mesh' && x.mesh);
      if (!o?.mesh) return;
      const curId = o.mesh.materialId;
      const sharedUsers = curId
        ? p.objects.filter((other) => other.kind === 'mesh' && other.mesh?.materialId === curId).length
        : 2;
      let mat = curId ? p.materials.find((m) => m.id === curId) : undefined;
      if (!mat || sharedUsers > 1) {
        mat = cloneMaterialForObject(p, mat, o.name);
        o.mesh.materialId = mat.id;
      }
      Object.assign(mat, patch);
      targetMatId = mat.id;
    }, coalesce);
    if (targetMatId) set({ activeMaterialId: targetMatId });
  },
  applyTextureToObjectPart: (objectId, slot, name, dataUrl, width, height) => {
    const curProj = get().project;
    if (!curProj) return null;
    const cleanName = (name.trim() || 'Textura').replace(/[\\/]/g, '_');
    const texId = uid('tex_');
    let targetMatId: string | null = null;
    get().mutate('Aplicar textura na parte', (p) => {
      p.textures.push({
        id: texId,
        name: cleanName,
        dataUrl,
        width: width || 512,
        height: height || 512,
        flipY: true,
      });
      const o = p.objects.find((x) => x.id === objectId && x.kind === 'mesh' && x.mesh);
      if (!o?.mesh) return;
      const curId = o.mesh.materialId;
      const sharedUsers = curId
        ? p.objects.filter((other) => other.kind === 'mesh' && other.mesh?.materialId === curId).length
        : 2;
      let mat = curId ? p.materials.find((m) => m.id === curId) : undefined;
      if (!mat || sharedUsers > 1) {
        mat = cloneMaterialForObject(p, mat, o.name);
        o.mesh.materialId = mat.id;
      }
      mat[slot] = texId;
      targetMatId = mat.id;
    });
    if (targetMatId) set({ activeMaterialId: targetMatId });
    void uploadDiskImage(curProj.id, cleanName, dataUrl, curProj.emptyRoot ? '' : 'Textures').catch(() => {});
    return texId;
  },
  addTexture: (name, dataUrl, width, height) => {
    const tex = { id: uid('tex_'), name, dataUrl, width, height };
    get().mutate('Importar textura', (p) => { p.textures.push(tex); });
    return tex.id;
  },
  removeTexture: (id) => get().mutate('Excluir textura', (p) => {
    p.textures = p.textures.filter((t) => t.id !== id);
    for (const m of p.materials) {
      if (m.textureId === id) m.textureId = null;
      if (m.normalTextureId === id) m.normalTextureId = null;
      if (m.roughnessTextureId === id) m.roughnessTextureId = null;
      if (m.metalnessTextureId === id) m.metalnessTextureId = null;
      if (m.aoTextureId === id) m.aoTextureId = null;
      if (m.bumpTextureId === id) m.bumpTextureId = null;
      if (m.emissiveTextureId === id) m.emissiveTextureId = null;
    }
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
      const preserved = {
        ...cloneMeshData(mesh),
        primitive: o.mesh.primitive,
        materialId: o.mesh.materialId,
      };
      return { ...o, mesh: preserved, meshRev: (o.meshRev ?? 0) + 1 };
    });
    set({ project: { ...project, objects, updatedAt: Date.now() }, revision: get().revision + 1, dirty: true });
  },

  applyMeshTool: (tool, amount = 0.22) => {
    const st = get();
    const obj = st.project?.objects.find((o) => o.id === st.selection.objectIds[0] && o.kind === 'mesh');
    if (!obj?.mesh) { st.log('Selecione um objeto de malha.'); return false; }
    const mesh = obj.mesh;
    const sel = st.selection;
    const hidden = new Set(mesh.hiddenFaces ?? []);
    const allVisibleFaces = mesh.faces.map((_, i) => i).filter((i) => !hidden.has(i));
    const activeFaces = sel.faces.filter((i) => !hidden.has(i));
    let res: { mesh: MeshData; verts: number[]; edges: string[]; faces: number[] } | null = null;
    let error = '';
    try {
      switch (tool) {
        case 'extrude':
          res = extrudeFaces(mesh, activeFaces.length ? activeFaces : allVisibleFaces, amount);
          break;
        case 'inset':
          res = insetFaces(mesh, activeFaces.length ? activeFaces : allVisibleFaces, amount);
          break;
        case 'bevel':
          res = bevelFaces(mesh, activeFaces.length ? activeFaces : allVisibleFaces, amount * 0.6);
          break;
        case 'subdivide':
          res = subdivideFaces(mesh, activeFaces.length ? activeFaces : allVisibleFaces);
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
          res = flipFaces(mesh, activeFaces.length ? activeFaces : allVisibleFaces);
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

  setEditSelection: (patch) => {
    const cur = get().selection;
    set({ selection: { ...cur, ...patch } });
  },

  selectAllGeometry: () => {
    const st = get();
    const obj = st.project?.objects.find((o) => o.id === st.selection.objectIds[0] && o.kind === 'mesh');
    if (!obj?.mesh) return;
    const mesh = obj.mesh;
    const hidden = new Set(mesh.hiddenFaces ?? []);
    const visFaces = mesh.faces.map((_, i) => i).filter((i) => !hidden.has(i));
    const visEdges = edgesForFaces(mesh, visFaces);
    const visVerts = mesh.faces.length
      ? [...visibleVertices(mesh)]
      : Array.from({ length: Math.floor(mesh.positions.length / 3) }, (_, i) => i);
    set({
      selection: {
        ...st.selection,
        vertices: st.selectMode === 'vertex' ? visVerts : selectedVertsForFaces(mesh, visFaces),
        edges: st.selectMode === 'edge' ? visEdges : st.selectMode === 'face' ? visEdges : [],
        faces: st.selectMode === 'face' ? visFaces : [],
      },
    });
  },

  selectLinkedGeometry: (seedFace) => {
    const st = get();
    const obj = st.project?.objects.find((o) => o.id === st.selection.objectIds[0] && o.kind === 'mesh');
    if (!obj?.mesh) return false;
    const mesh = obj.mesh;
    const hidden = new Set(mesh.hiddenFaces ?? []);
    let seeds: number[] = [];
    if (typeof seedFace === 'number' && seedFace >= 0 && seedFace < mesh.faces.length && !hidden.has(seedFace)) {
      seeds = [seedFace];
    } else if (st.selection.faces.length) {
      seeds = st.selection.faces.filter((fi) => !hidden.has(fi));
    } else if (st.selection.edges.length) {
      seeds = facesTouchingEdges(mesh, st.selection.edges);
    } else if (st.selection.vertices.length) {
      seeds = facesTouchingVertices(mesh, st.selection.vertices);
    }
    if (!seeds.length) {
      notify('Selecione um vértice, aresta ou face da parte para selecionar toda a ilha.', { title: 'Seleção ligada', variant: 'info' });
      return false;
    }
    const faces = selectLinkedFaces(mesh, seeds);
    const edges = edgesForFaces(mesh, faces);
    const vertices = selectedVertsForFaces(mesh, faces);
    set({ selection: { ...st.selection, faces, edges, vertices } });
    return true;
  },

  hideSelected: () => {
    const st = get();
    const project = st.project;
    if (!project) return false;
    if (st.mode !== 'edit') {
      const ids = new Set(st.selection.objectIds);
      if (!ids.size) return false;
      st.mutate('Ocultar selecionados', (p) => {
        for (const o of p.objects) if (ids.has(o.id)) o.visible = false;
      });
      set({ selection: emptySelection() });
      notify(`${ids.size} parte(s) ocultada(s). Use Alt+H para revelar.`, { title: 'Ocultado', variant: 'info' });
      return true;
    }
    const obj = project.objects.find((o) => o.id === st.selection.objectIds[0] && o.kind === 'mesh');
    if (!obj?.mesh) return false;
    const mesh = obj.mesh;
    const hidden = new Set(mesh.hiddenFaces ?? []);
    let targetFaces = st.selection.faces.filter((fi) => !hidden.has(fi));
    if (!targetFaces.length && st.selection.edges.length) targetFaces = facesTouchingEdges(mesh, st.selection.edges);
    if (!targetFaces.length && st.selection.vertices.length) targetFaces = facesTouchingVertices(mesh, st.selection.vertices);
    if (!targetFaces.length) {
      notify('Selecione faces, arestas ou vértices para ocultar.', { title: 'Nada selecionado', variant: 'info' });
      return false;
    }
    const nextMesh = hideFaces(mesh, targetFaces);
    st.replaceMesh(obj.id, nextMesh, true);
    set({ selection: { ...st.selection, vertices: [], edges: [], faces: [] } });
    notify(`${targetFaces.length} face(s) ocultada(s). Pressione Alt+H para revelar.`, { title: 'Faces ocultadas', variant: 'info' });
    return true;
  },

  hideUnselected: () => {
    const st = get();
    const project = st.project;
    if (!project) return false;
    if (st.mode !== 'edit') {
      const ids = new Set(st.selection.objectIds);
      if (!ids.size) return false;
      const keep = new Set(ids);
      const byId = new Map(project.objects.map((o) => [o.id, o]));
      for (const id of ids) {
        let cur = byId.get(id)?.parentId ?? null;
        while (cur) {
          keep.add(cur);
          cur = byId.get(cur)?.parentId ?? null;
        }
      }
      let hiddenCount = 0;
      st.mutate('Ocultar não selecionados', (p) => {
        for (const o of p.objects) {
          if (!keep.has(o.id) && o.visible) {
            o.visible = false;
            hiddenCount++;
          }
        }
      });
      notify(`${hiddenCount} objeto(s) não selecionado(s) ocultado(s).`, { title: 'Isolamento aplicado', variant: 'info' });
      return hiddenCount > 0;
    }
    const obj = project.objects.find((o) => o.id === st.selection.objectIds[0] && o.kind === 'mesh');
    if (!obj?.mesh) return false;
    const mesh = obj.mesh;
    const hidden = new Set(mesh.hiddenFaces ?? []);
    let keepFaces = st.selection.faces.filter((fi) => !hidden.has(fi));
    if (!keepFaces.length && st.selection.edges.length) keepFaces = facesTouchingEdges(mesh, st.selection.edges);
    if (!keepFaces.length && st.selection.vertices.length) keepFaces = facesTouchingVertices(mesh, st.selection.vertices);
    if (!keepFaces.length) return false;
    const nextMesh = hideUnselectedFaces(mesh, keepFaces);
    st.replaceMesh(obj.id, nextMesh, true);
    return true;
  },

  revealHidden: () => {
    const st = get();
    const project = st.project;
    if (!project) return false;
    if (st.mode === 'edit') {
      const obj = project.objects.find((o) => o.id === st.selection.objectIds[0] && o.kind === 'mesh');
      if (obj?.mesh?.hiddenFaces?.length) {
        const { mesh: nextMesh, revealedFaces } = revealAllFaces(obj.mesh);
        st.replaceMesh(obj.id, nextMesh, true);
        set({
          selection: {
            ...st.selection,
            faces: st.selectMode === 'face' ? revealedFaces : [],
            edges: st.selectMode === 'edge' ? edgesForFaces(nextMesh, revealedFaces) : [],
            vertices: st.selectMode === 'vertex' ? selectedVertsForFaces(nextMesh, revealedFaces) : [],
          },
        });
        notify(`${revealedFaces.length} face(s) revelada(s).`, { title: 'Geometria revelada', variant: 'success' });
        return true;
      }
    }
    let revealedCount = 0;
    st.mutate('Mostrar ocultos', (p) => {
      for (const o of p.objects) {
        if (!o.visible) {
          o.visible = true;
          revealedCount++;
        }
        if (o.mesh?.hiddenFaces?.length) {
          o.mesh = {
            ...revealAllFaces(o.mesh).mesh,
            primitive: o.mesh.primitive,
            materialId: o.mesh.materialId,
          };
          o.meshRev = (o.meshRev ?? 0) + 1;
          revealedCount++;
        }
      }
    });
    if (revealedCount > 0) {
      notify('Todos os elementos ocultos foram exibidos novamente.', { title: 'Objetos revelados', variant: 'success' });
    }
    return revealedCount > 0;
  },

  deleteGeometrySelection: () => {
    const st = get();
    const project = st.project;
    if (!project) return false;
    const obj = project.objects.find((o) => o.id === st.selection.objectIds[0] && o.kind === 'mesh');
    if (!obj?.mesh) return false;
    const mesh = obj.mesh;
    const sel = st.selection;
    let res: { mesh: MeshData } | null = null;
    if (st.selectMode === 'face' && sel.faces.length) {
      res = deleteFaces(mesh, sel.faces);
    } else if (st.selectMode === 'edge' && sel.edges.length) {
      res = deleteEdges(mesh, sel.edges);
    } else if (st.selectMode === 'vertex' && sel.vertices.length) {
      res = deleteVertices(mesh, sel.vertices);
    } else if (sel.faces.length) {
      res = deleteFaces(mesh, sel.faces);
    } else if (sel.edges.length) {
      res = deleteEdges(mesh, sel.edges);
    } else if (sel.vertices.length) {
      res = deleteVertices(mesh, sel.vertices);
    }
    if (!res) {
      notify('Selecione vértices, arestas ou faces para apagar.', { title: 'Nada selecionado', variant: 'info' });
      return false;
    }
    const nextMesh = res.mesh;
    if (nextMesh.faces.length === 0) {
      st.mutate('Remover geometria vazia', (proj) => {
        const idx = proj.objects.findIndex((o) => o.id === obj.id);
        if (idx < 0) return;
        const removed = proj.objects[idx];
        proj.objects.splice(idx, 1);
        for (const o of proj.objects) {
          if (o.parentId === removed.id) o.parentId = removed.parentId;
        }
        for (const action of proj.actions) {
          action.tracks = action.tracks.filter((t) => t.targetId !== removed.id);
        }
      });
      set({ selection: emptySelection(), mode: 'object' });
      notify(`"${obj.name}" removido sem afetar o restante do modelo.`, { title: 'Parte removida', variant: 'warning' });
      return true;
    }
    st.replaceMesh(obj.id, nextMesh, true);
    set({ selection: { ...sel, vertices: [], edges: [], faces: [] } });
    st.log(`Geometria removida de "${obj.name}" · ${nextMesh.faces.length} faces restantes.`);
    return true;
  },

  separateSelectedGeometry: (kind = 'selection') => {
    const st = get();
    const project = st.project;
    if (!project) return false;
    const obj = project.objects.find((o) => o.id === st.selection.objectIds[0] && o.kind === 'mesh');
    if (!obj?.mesh) {
      notify('Selecione uma malha para separar.', { title: 'Separação', variant: 'info' });
      return false;
    }
    const mesh = obj.mesh;

    if (kind === 'loose') {
      const islands = splitLooseIslands(mesh);
      if (islands.length <= 1) {
        notify('Esta malha possui apenas uma parte conectada.', { title: 'Partes soltas', variant: 'info' });
        return false;
      }
      let createdIds: string[] = [];
      st.mutate('Separar partes soltas', (proj) => {
        const idx = proj.objects.findIndex((o) => o.id === obj.id);
        const src = proj.objects[idx];
        if (!src?.mesh) return;
        const matId = src.mesh.materialId;
        src.mesh = { ...islands[0], primitive: src.mesh.primitive, materialId: matId };
        src.meshRev = (src.meshRev ?? 0) + 1;

        const srcMat = matId ? proj.materials.find((m) => m.id === matId) : undefined;
        const siblings: SceneObject[] = islands.slice(1).map((islandMesh) => {
          const sib = structuredClone(src);
          sib.id = uid('obj_');
          sib.name = nextName(proj, `${src.name}_parte`);
          const sibMat = cloneMaterialForObject(proj, srcMat, sib.name);
          sib.mesh = { ...islandMesh, primitive: src.mesh!.primitive, materialId: sibMat.id };
          sib.meshRev = 1;
          sib.modifiers = [];
          proj.objects.push(sib);
          createdIds.push(sib.id);
          return sib;
        });
        // Re-insert siblings adjacent to source in outliner
        const addedSet = new Set(siblings.map((s) => s.id));
        const rest = proj.objects.filter((o) => !addedSet.has(o.id));
        const srcPos = rest.findIndex((o) => o.id === src.id);
        rest.splice(srcPos + 1, 0, ...siblings);
        proj.objects = rest;
      });
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
      notify(`${islands.length} partes separadas preservando rig e materiais.`, { title: 'Partes separadas', variant: 'success' });
      return true;
    }

    const hidden = new Set(mesh.hiddenFaces ?? []);
    let targetFaces = st.selection.faces.filter((fi) => !hidden.has(fi));
    if (!targetFaces.length && st.selection.edges.length) targetFaces = facesTouchingEdges(mesh, st.selection.edges);
    if (!targetFaces.length && st.selection.vertices.length) targetFaces = facesTouchingVertices(mesh, st.selection.vertices);
    if (!targetFaces.length) {
      notify('Selecione faces, arestas, vértices ou use L para selecionar uma parte antes de separar.', { title: 'Nada selecionado', variant: 'info' });
      return false;
    }
    const visibleCount = mesh.faces.filter((_, fi) => !hidden.has(fi)).length;
    if (targetFaces.length >= visibleCount && hidden.size === 0) {
      notify('Selecione apenas a parte que deseja separar do restante da malha.', { title: 'Seleção completa', variant: 'info' });
      return false;
    }

    const { remaining, separated } = separateFaces(mesh, targetFaces);
    if (!separated.faces.length) return false;

    let newObjId = '';
    st.mutate('Separar parte selecionada', (proj) => {
      const idx = proj.objects.findIndex((o) => o.id === obj.id);
      const src = proj.objects[idx];
      if (!src?.mesh) return;
      const matId = src.mesh.materialId;
      const srcMat = matId ? proj.materials.find((m) => m.id === matId) : undefined;
      const sib = structuredClone(src);
      sib.id = uid('obj_');
      sib.name = nextName(proj, `${src.name}_parte`);
      const sibMat = cloneMaterialForObject(proj, srcMat, sib.name);
      sib.mesh = { ...separated, primitive: src.mesh.primitive, materialId: sibMat.id };
      sib.meshRev = 1;
      sib.modifiers = [];
      newObjId = sib.id;

      if (remaining.faces.length > 0) {
        src.mesh = { ...remaining, primitive: src.mesh.primitive, materialId: matId };
        src.meshRev = (src.meshRev ?? 0) + 1;
        proj.objects.splice(idx + 1, 0, sib);
      } else {
        // Remaining was completely hidden? Replace cleanly without losing hierarchy
        for (const o of proj.objects) {
          if (o.parentId === src.id) o.parentId = src.parentId;
        }
        proj.objects.splice(idx, 1, sib);
      }
    });
    if (newObjId) {
      set({
        selection: {
          ...emptySelection(),
          objectIds: [newObjId],
          faces: st.mode === 'edit' && st.selectMode === 'face' ? separated.faces.map((_, i) => i) : [],
          edges: st.mode === 'edit' && st.selectMode === 'edge' ? edgesForFaces(separated, separated.faces.map((_, i) => i)) : [],
          vertices: st.mode === 'edit' && st.selectMode === 'vertex' ? Array.from({ length: Math.floor(separated.positions.length / 3) }, (_, i) => i) : [],
        },
      });
      notify('Parte separada como objeto independente preservando rig, materiais e animação.', { title: 'Parte separada', variant: 'success' });
      return true;
    }
    return false;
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
  setActionRange: (id, start, end) => {
    const s = Math.max(0, Math.round(start));
    const e = Math.max(s + 1, Math.round(end));
    get().mutate('Intervalo da ação', (p) => {
      const a = p.actions.find((x) => x.id === id);
      if (a) { a.frameStart = s; a.frameEnd = e; }
    }, true);
    if (get().project?.activeActionId === id) clock.setRange(s, e);
  },
  extractAnimationToEditor: (sourceActionId, targetObjectId) => {
    const cur = get().project;
    if (!cur) return null;
    const source = cur.actions.find((a) => a.id === sourceActionId);
    if (!source) return null;

    let resultId: ID | null = null;
    let rangeStart = source.frameStart;
    let rangeEnd = source.frameEnd;

    get().mutate('Extrair animação para editor', (p) => {
      const orig = p.actions.find((a) => a.id === sourceActionId);
      if (!orig) return;
      const existing = orig.extractedFromActionId
        ? orig
        : p.actions.find((a) => a.extractedFromActionId === orig.id);
      const chosen = existing ?? (() => {
        const clone: ActionData = {
          id: uid('act_'),
          name: orig.name,
          frameStart: orig.frameStart,
          frameEnd: orig.frameEnd,
          loop: orig.loop,
          sourceObjectId: orig.sourceObjectId ?? targetObjectId ?? null,
          extractedFromActionId: orig.id,
          tracks: orig.tracks.map((t) => ({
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
        p.actions.push(clone);
        return clone;
      })();

      p.activeActionId = chosen.id;
      p.render.frameEnd = Math.max(p.render.frameEnd, chosen.frameEnd);
      resultId = chosen.id;
      rangeStart = chosen.frameStart;
      rangeEnd = chosen.frameEnd;

      if (targetObjectId && p.objects.some((o) => o.id === targetObjectId)) {
        set({
          selection: { ...emptySelection(), objectIds: [targetObjectId] },
          bottomTab: 'anim',
        });
      } else {
        set({ bottomTab: 'anim' });
      }
    });

    if (resultId) {
      clock.setRange(rangeStart, rangeEnd);
      clock.setFrame(rangeStart);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('prism:open-dock', { detail: { tab: 'anim' } }));
      }
    }
    return resultId;
  },
  extractAllModelAnimations: (objectId) => {
    const cur = get().project;
    if (!cur) return 0;
    const target = cur.objects.find((o) => o.id === objectId);
    if (!target) return 0;
    const root = getModelHierarchyRoot(cur.objects, target.id) ?? target;
    const subtree = getModelSubtree(cur.objects, root.id);
    const subtreeIds = new Set<ID>(subtree.map((o) => o.id));
    subtreeIds.add(root.id);
    for (const o of subtree) {
      if (o.skin?.armatureId) subtreeIds.add(o.skin.armatureId);
      if (o.boneAttachment?.armatureId) subtreeIds.add(o.boneAttachment.armatureId);
    }
    const primaryTargetId = subtree.find((o) => o.kind === 'armature')?.id ?? root.id;
    const originals = cur.actions.filter(
      (a) => !a.extractedFromActionId && (
        (a.sourceObjectId && subtreeIds.has(a.sourceObjectId))
        || a.tracks.some((t) => subtreeIds.has(t.targetId))
      ),
    );
    if (!originals.length) return 0;

    let added = 0;
    let firstId: ID | null = null;
    let rangeStart = 0;
    let rangeEnd = cur.render.frameEnd;

    get().mutate('Extrair todas as animações do modelo', (p) => {
      for (const orig of originals) {
        const existing = p.actions.find((a) => a.extractedFromActionId === orig.id);
        const chosen = existing ?? (() => {
          added += 1;
          const clone: ActionData = {
            id: uid('act_'),
            name: orig.name,
            frameStart: orig.frameStart,
            frameEnd: orig.frameEnd,
            loop: orig.loop,
            sourceObjectId: orig.sourceObjectId ?? primaryTargetId,
            extractedFromActionId: orig.id,
            tracks: orig.tracks.map((t) => ({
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
          p.actions.push(clone);
          return clone;
        })();
        if (!firstId) {
          firstId = chosen.id;
          rangeStart = chosen.frameStart;
          rangeEnd = chosen.frameEnd;
        }
        p.render.frameEnd = Math.max(p.render.frameEnd, chosen.frameEnd);
      }
      if (firstId) {
        p.activeActionId = firstId;
        set({
          selection: { ...emptySelection(), objectIds: [primaryTargetId] },
          bottomTab: 'anim',
        });
      }
    });

    if (firstId) {
      clock.setRange(rangeStart, rangeEnd);
      clock.setFrame(rangeStart);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('prism:open-dock', { detail: { tab: 'anim' } }));
      }
    }
    return added || originals.length;
  },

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

  keyframeAllBones: (id) => {
    const project = get().project;
    if (!project) return;
    get().mutate('Keyframe de todo o esqueleto', (p) => {
      const action = activeActionOf(p);
      const obj = p.objects.find((o) => o.id === id);
      if (!action || !obj?.armature) return;
      for (const b of obj.armature.bones) {
        const pose = obj.armature.pose[b.id] ?? [0, 0, 0];
        setKeyframe(action, id, `bone.${b.id}.rotation`, clock.frame, pose);
      }
    });
    get().log(`Pose completa gravada no frame ${Math.round(clock.frame)}.`);
  },

  setBonePose: (id, boneId, pose, coalesce = true) => {
    get().mutate('Posar osso', (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj?.armature) return;
      obj.armature.pose[boneId] = pose;
      const action = activeActionOf(p);
      if (action && (get().autoKey || action.tracks.some((t) => t.targetId === id && t.path === `bone.${boneId}.rotation`))) {
        setKeyframe(action, id, `bone.${boneId}.rotation`, clock.frame, pose);
      }
    }, coalesce);
  },

  setBonePosePos: (id, boneId, pos, coalesce = true) => {
    get().mutate('Mover osso', (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj?.armature) return;
      if (!obj.armature.posePos) obj.armature.posePos = {};
      obj.armature.posePos[boneId] = pos;
      const action = activeActionOf(p);
      if (action && (get().autoKey || action.tracks.some((t) => t.targetId === id && t.path === `bone.${boneId}.position`))) {
        setKeyframe(action, id, `bone.${boneId}.position`, clock.frame, pos);
      }
    }, coalesce);
  },

  setBonePoseScale: (id, boneId, scale, coalesce = true) => {
    get().mutate('Escalar osso', (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj?.armature) return;
      if (!obj.armature.poseScale) obj.armature.poseScale = {};
      obj.armature.poseScale[boneId] = [
        Math.max(0.05, scale[0]),
        Math.max(0.05, scale[1]),
        Math.max(0.05, scale[2]),
      ];
      const action = activeActionOf(p);
      if (action && (get().autoKey || action.tracks.some((t) => t.targetId === id && t.path === `bone.${boneId}.scale`))) {
        setKeyframe(action, id, `bone.${boneId}.scale`, clock.frame, obj.armature.poseScale[boneId]);
      }
    }, coalesce);
  },

  applyFullBonePose: (id, poseMap, label = 'Aplicar pose') => {
    get().mutate(label, (p) => {
      const obj = p.objects.find((o) => o.id === id);
      if (!obj?.armature) return;
      obj.armature.pose = structuredClone(poseMap);
      const action = activeActionOf(p);
      if (action && get().autoKey) {
        for (const b of obj.armature.bones) {
          const val = obj.armature.pose[b.id] ?? [0, 0, 0];
          setKeyframe(action, id, `bone.${b.id}.rotation`, clock.frame, val);
        }
      }
    });
  },

  resetPose: (id) => get().mutate('Redefinir pose', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj?.armature) return;
    obj.armature.pose = {};
    obj.armature.posePos = {};
    obj.armature.poseScale = {};
    if (get().autoKey) {
      const action = activeActionOf(p);
      if (action) {
        for (const b of obj.armature.bones) {
          setKeyframe(action, id, `bone.${b.id}.rotation`, clock.frame, [0, 0, 0]);
        }
      }
    }
  }),

  setArmatureAvatar: (id, patch) => get().mutate('Editar Avatar Humanoid', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj?.armature) return;
    const base = ensureHumanoidAvatar(obj.armature);
    const mergedBoneMap = { ...base.boneMap, ...(patch.boneMap ?? {}) };
    const val = validateHumanoidAvatar(obj.armature.bones, mergedBoneMap);
    obj.armature.avatar = {
      ...base,
      ...patch,
      boneMap: mergedBoneMap,
      ...val,
    };
  }),

  autoBuildArmatureAvatar: (id) => get().mutate('Auto-Mapear Avatar Humanoid', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj?.armature) return;
    const av = autoBuildHumanoidAvatar(obj.armature);
    obj.armature.avatar = av;
    if (!obj.armature.rigging) {
      obj.armature.rigging = createDefaultAnimationRigging(obj.armature);
    }
    if (!obj.armature.animator) {
      obj.armature.animator = createDefaultAnimatorController(p.actions[0]?.id ?? null);
    }
  }),

  setArmatureRigging: (id, rigging, coalesce = true) => get().mutate('Atualizar Animation Rigging', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj?.armature) return;
    obj.armature.rigging = structuredClone(rigging);
  }, coalesce),

  setArmatureAnimator: (id, animator, coalesce = true) => get().mutate('Atualizar Animator Controller', (p) => {
    const obj = p.objects.find((o) => o.id === id);
    if (!obj?.armature) return;
    obj.armature.animator = structuredClone(animator);
  }, coalesce),

  retargetClipToArmature: (sourceActionId, targetArmatureId, sourceArmatureId = null, mirror = false, name) => {
    let createdId: ID | null = null;
    get().mutate('Retargeting Humanoid', (p) => {
      const srcAct = p.actions.find((a) => a.id === sourceActionId);
      const tgtArmObj = p.objects.find((o) => o.id === targetArmatureId && o.armature);
      if (!srcAct || !tgtArmObj?.armature) return;
      const inferredSourceId =
        sourceArmatureId ??
        srcAct.tracks.find((t) => t.path.startsWith('bone.'))?.targetId ??
        null;
      const srcArmObj = inferredSourceId
        ? p.objects.find((o) => o.id === inferredSourceId && o.armature)
        : null;
      const effSrc = srcArmObj?.armature ? srcArmObj : tgtArmObj;
      const fps = Math.max(1, p.render.fps || 30);
      const baked = retargetActionToArmature(
        srcAct,
        effSrc.id,
        effSrc.armature!,
        tgtArmObj.id,
        tgtArmObj.armature,
        name,
        fps,
        mirror,
      );
      p.actions.push(baked);
      p.activeActionId = baked.id;
      createdId = baked.id;
    });
    if (createdId) get().log('Clipe retargetado com sucesso via Humanoid Avatar.');
    return createdId;
  },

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
  importObjects: (objects, materials, textures = [], actions = []) => {
    get().importIntoTarget({ objects, materials, textures, actions }, { mode: 'root' });
  },

  importIntoTarget: (payload, options) => {
    const cur = get().project;
    if (!cur) return;
    if (resolveEngineMode(cur) === '2d' && payload.objects.some((o) => (o.kind === 'mesh' && !o.isSprite2d) || o.kind === 'armature' || o.kind === 'terrain')) {
      notify('Modelos 3D não podem ser importados em uma cena 2D. Alterne ou crie uma cena 3D.', {
        title: 'Contexto 2D ativo',
        variant: 'warning',
      });
      return;
    }
    get().mutate('Importar / anexar modelo 3D', (p) => {
      const { objects, materials, textures = [], actions = [] } = payload;
      const mode = options?.mode ?? 'root';
      const targetId = options?.targetObjectId ?? null;
      const colId = options?.collectionId && p.collections.some((c) => c.id === options.collectionId)
        ? options.collectionId
        : (get().activeCollectionId && p.collections.some((c) => c.id === get().activeCollectionId)
          ? get().activeCollectionId!
          : p.collections[0]?.id ?? '');

    if (mode === 'replace' && targetId) {
      const target = p.objects.find((o) => o.id === targetId);
      const sourceMeshObj = objects.find((o) => o.kind === 'mesh' && o.mesh);
      if (target && sourceMeshObj?.mesh) {
        p.textures.push(...textures);
        if (!options?.keepTargetMaterial && materials.length) {
          p.materials.push(...materials);
        }
        const keepMatId = options?.keepTargetMaterial
          ? (target.mesh?.materialId ?? createCleanObjectMaterial(p, `${target.name} Mat`).id)
          : (sourceMeshObj.mesh.materialId ?? createCleanObjectMaterial(p, `${target.name} Mat`).id);
        const nextMesh: MeshData = {
          positions: [...sourceMeshObj.mesh.positions],
          faces: sourceMeshObj.mesh.faces.map((f) => [...f]),
          ...(sourceMeshObj.mesh.uvs ? { uvs: [...sourceMeshObj.mesh.uvs] } : {}),
          ...(sourceMeshObj.mesh.normals ? { normals: [...sourceMeshObj.mesh.normals] } : {}),
          ...(sourceMeshObj.mesh.colors ? { colors: [...sourceMeshObj.mesh.colors] } : {}),
        };
        // Preserve target's skin binding if present (runtime auto-computes nearest bone weights cleanly)
        target.mesh = {
          ...nextMesh,
          primitive: 'custom',
          materialId: keepMatId,
        };
        target.meshRev = (target.meshRev ?? 0) + 1;
        set({
          selection: { ...emptySelection(), objectIds: [target.id] },
          activeMaterialId: keepMatId ?? get().activeMaterialId,
        });
        return;
      }
    }

    const importedIds = new Set(objects.map((o) => o.id));
    const roots: SceneObject[] = [];
    const targetObj = targetId ? p.objects.find((o) => o.id === targetId) : undefined;
    const effectiveCol = targetObj?.collectionId ?? colId;

    for (const o of objects) {
      o.collectionId = effectiveCol;
      const isRoot = !o.parentId || !importedIds.has(o.parentId);
      if (isRoot) {
        roots.push(o);
        if (mode === 'child' && targetObj) {
          o.parentId = targetObj.id;
        } else if (mode === 'bone' && targetObj && targetObj.armature && options?.boneId) {
          o.parentId = targetObj.id;
          o.boneAttachment = { armatureId: targetObj.id, boneId: options.boneId };
        }
      }
    }
    p.materials.push(...materials);
    p.textures.push(...textures);
    p.objects.push(...objects);
    const armRoot = roots.find((r) => r.kind === 'armature') ?? objects.find((o) => o.kind === 'armature');
    const primarySourceId = armRoot?.id ?? roots[0]?.id ?? objects[0]?.id ?? null;
    if (actions.length) {
      for (const act of actions) {
        if (!act.sourceObjectId && primarySourceId) act.sourceObjectId = primarySourceId;
      }
      p.actions.push(...actions);
      p.activeActionId = actions[0].id;
      p.render.frameEnd = Math.max(p.render.frameEnd, actions[0].frameEnd);
      clock.setRange(actions[0].frameStart, actions[0].frameEnd);
    }
    const stSettings = useSettings.getState();
    const autoBind = stSettings.importDefaults.autoBindCharacterStates !== false;
    if (armRoot && !armRoot.character) {
      const pickAction = (re: RegExp) => actions.find((a) => re.test(a.name))?.id ?? null;
      const armBounds = computeLocalBoundsForObject(armRoot, objects);
      const maxDim = Math.max(
        armBounds.size[0] * Math.abs(armRoot.transform.scale[0] || 1),
        armBounds.size[1] * Math.abs(armRoot.transform.scale[1] || 1),
        armBounds.size[2] * Math.abs(armRoot.transform.scale[2] || 1),
      );
      const speedPatch: Partial<CharacterMovementConfig> = {};
      if (maxDim > 0 && maxDim < 0.5) {
        speedPatch.moveSpeed = Math.round(Math.max(0.8, maxDim * 4.0) * 100) / 100;
        speedPatch.jumpForce = Math.round(Math.max(1.8, maxDim * 7.5) * 100) / 100;
      } else if (maxDim > 4.0) {
        speedPatch.moveSpeed = Math.round(Math.min(12.0, Math.max(4.4, maxDim * 0.85)) * 100) / 100;
        speedPatch.jumpForce = Math.round(Math.min(10.0, Math.max(5.8, Math.sqrt(maxDim) * 2.8)) * 100) / 100;
      }
      armRoot.character = resolveCharacterConfig({
        enabled: true,
        autoAnimate: autoBind,
        ...speedPatch,
        idleActionId: autoBind ? (pickAction(/(idle|stand|breath|rest|parado|espera|t-?pose|sit|hover)/i) ?? actions[0]?.id ?? null) : null,
        walkActionId: autoBind ? pickAction(/(walk|andar|caminhar|stroll|passo|trot|crawl|slither|swim|fly|prowl)/i) : null,
        runActionId: autoBind ? pickAction(/(run|sprint|correr|jog|dash|gallop|canter|glide|charge|chase)/i) : null,
        jumpActionId: autoBind ? pickAction(/(jump|leap|pular|salto|hop|pounce)/i) : null,
      });
    }
    const primaryId = armRoot?.id ?? roots[0]?.id ?? objects[0]?.id;
    const primaryObj = primaryId ? objects.find((o) => o.id === primaryId) : undefined;
    const nextActiveMatId = primaryObj?.kind === 'mesh' && primaryObj.mesh?.materialId
      ? primaryObj.mesh.materialId
      : (materials[0]?.id ?? get().activeMaterialId);
      set({
        selection: { ...emptySelection(), objectIds: primaryId ? [primaryId] : [] },
        activeMaterialId: nextActiveMatId,
        ...(get().shading === 'wireframe' ? { shading: 'material' } : {}),
        ...(actions.length ? { bottomTab: 'anim' } : {}),
      });
    });
  },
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
  updatePostProcessing: (patch, coalesce = true) => get().mutate('Pós-processamento', (p) => {
    const prev = p.postProcessing ?? {
      bloomEnabled: true,
      bloomStrength: 0.22,
      bloomRadius: 0.35,
      bloomThreshold: 1.05,
      toneMapping: 'aces',
      exposureBoost: 1,
      fxaaEnabled: true,
      contrastBoost: 1.04,
      saturationBoost: 1.06,
    };
    p.postProcessing = { ...prev, ...patch };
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

  setEngineMode: (engineMode) => {
    const p = get().project;
    if (!p) return;
    const is2d = engineMode === '2d';
    get().mutate(is2d ? 'Alternar para 2D' : 'Alternar para 3D', (proj) => {
      proj.engineMode = engineMode;
      proj.environment.groundVisible = false;
      proj.environment.gridVisible = true;
      const activeSc = proj.scenes?.find((sc) => sc.id === proj.activeSceneId);
      if (activeSc) activeSc.engineMode = engineMode;
    });
    const curWs = get().workspace;
    const nextWs: Workspace = is2d && (curWs === 'model' || curWs === 'rig' || curWs === 'sculpt') ? 'layout' : curWs;
    set({
      orthographic: is2d,
      cameraView: false,
      mode: 'object',
      tool: 'select',
      workspace: nextWs,
      selection: emptySelection(),
    });
    getViewportRenderer()?.setView(is2d ? 'front' : 'perspective');
    get().log(`Contexto da cena alterado para ${is2d ? '2D (Canvas / Sprites)' : '3D (Espaço XYZ)'}.`);
  },

  addImageSprite: (name, dataUrl, width, height, atPosition) => {
    const p = get().project;
    if (!p) return;
    if (resolveEngineMode(p) === '3d') {
      const cleanName = name.replace(/\.[^/.]+$/, '').trim() || 'Imagem 2D';
      const createdId = get().addUi2D('texture_rect');
      if (createdId) {
        get().mutate(`Imagem 2D ${cleanName}`, (proj) => {
          const texId = uid('tex_');
          proj.textures.push({
            id: texId,
            name,
            dataUrl,
            width: width || 512,
            height: height || 512,
            flipY: true,
          });
          const found = findObjectContainer(proj, createdId);
          if (found?.obj.ui2d) {
            found.obj.name = cleanName;
            found.obj.ui2d.textureId = texId;
            found.obj.ui2d.bgColor = 'transparent';
            found.obj.ui2d.borderColor = 'transparent';
            found.obj.ui2d.borderWidth = 0;
            found.obj.ui2d.borderRadius = 0;
            if (width > 0 && height > 0) {
              const aspect = width / height;
              const baseH = 140;
              found.obj.ui2d.width = Math.max(40, Math.round(baseH * aspect));
              found.obj.ui2d.height = baseH;
            }
          }
        });
        notify(`Imagem "${cleanName}" adicionada à cena.`, { title: 'Elemento 2D adicionado', variant: 'success' });
        void uploadDiskImage(p.id, name, dataUrl, p.emptyRoot ? '' : 'Textures').catch(() => {});
      }
      return;
    }
    const colId = get().activeCollectionId && p.collections.some((c) => c.id === get().activeCollectionId)
      ? get().activeCollectionId!
      : p.collections[0]?.id ?? '';
    const cleanName = name.replace(/\.[^/.]+$/, '').trim() || 'Imagem';
    const maxDim = 2.2;
    const aspect = width > 0 && height > 0 ? width / height : 1;
    const w = aspect >= 1 ? maxDim : maxDim * aspect;
    const h = aspect >= 1 ? maxDim / aspect : maxDim;
    const hw = w / 2;
    const hh = h / 2;
    get().mutate(`Adicionar sprite ${cleanName}`, (proj) => {
      const texId = uid('tex_');
      proj.textures.push({
        id: texId,
        name,
        dataUrl,
        width: width || 512,
        height: height || 512,
        flipY: true,
      });
      const mat: MaterialData = {
        ...defaultMaterial(`Sprite · ${cleanName}`),
        color: '#ffffff',
        roughness: 0.9,
        metallic: 0,
        textureId: texId,
        textureWrap: 'clamp',
        alphaTest: 0.02,
        transparent: true,
        doubleSided: true,
        flatShading: false,
      };
      proj.materials.push(mat);
      const mesh: MeshData = {
        positions: [
          -hw, -hh, 0,
          hw, -hh, 0,
          hw, hh, 0,
          -hw, hh, 0,
        ],
        faces: [[0, 1, 2, 3]],
        uvs: [0, 0, 1, 0, 1, 1, 0, 1],
      };
      const obj = createMeshObject(
        { ...mesh, primitive: 'plane' },
        nextName(proj, cleanName),
        colId,
        mat.id,
      );
      obj.isSprite2d = true;
      obj.transform.position = atPosition
        ? [atPosition[0], atPosition[1], atPosition[2] ?? 0]
        : [0, 0, 0];
      obj.physics = { enabled: false, mass: 1, gravity: false, isStatic: false };
      proj.objects.push(obj);
      set({ selection: { ...emptySelection(), objectIds: [obj.id] }, activeMaterialId: mat.id });
    });
    get().log(`Imagem/Sprite 2D adicionado: ${cleanName}`);
    notify(`Imagem “${cleanName}” adicionada à cena.`, { title: 'Sprite 2D', variant: 'success' });
    void uploadDiskImage(p.id, name, dataUrl, p.emptyRoot ? '' : 'Sprites').catch(() => {});
  },

  addImageTexture: (name, dataUrl, width, height) => {
    const p = get().project;
    if (!p) return;
    const cleanName = name.trim() || 'Textura';
    get().mutate(`Importar textura ${cleanName}`, (proj) => {
      const texId = uid('tex_');
      proj.textures.push({
        id: texId,
        name: cleanName,
        dataUrl,
        width: width || 512,
        height: height || 512,
        flipY: true,
      });
    });
    get().log(`Textura importada: ${cleanName} (${width}×${height})`);
    notify(`Imagem “${cleanName}” salva no projeto.`, { title: 'Textura importada', variant: 'success' });
    void uploadDiskImage(p.id, cleanName, dataUrl, p.emptyRoot ? '' : 'Textures').catch(() => {});
  },

  addUi2D: (kind, parentId = null, collectionId = null) => {
    const p = get().project;
    if (!p) return null;
    if (isMobileOnlyUiKind(kind)) return null;
    const defaults: Record<Ui2DKind, { label: string; data: Ui2DData }> = {
      label: {
        label: 'Label',
        data: { kind: 'label', anchor: 'top_left', offsetX: 32, offsetY: 32, width: 220, height: 36, zIndex: 10, opacity: 1, text: 'Texto', fontSize: 18, fontWeight: 600, textColor: '#f3f5ff', textAlign: 'left', bgColor: 'transparent', borderColor: 'transparent', borderWidth: 0, borderRadius: 0 },
      },
      button: {
        label: 'Button',
        data: { kind: 'button', anchor: 'top_left', offsetX: 32, offsetY: 84, width: 168, height: 42, zIndex: 10, opacity: 1, text: 'Botão', fontSize: 14, fontWeight: 600, textColor: '#ffffff', textAlign: 'center', bgColor: '#4f46e5', borderColor: '#818cf8', borderWidth: 1, borderRadius: 8 },
      },
      progress_bar: {
        label: 'ProgressBar',
        data: { kind: 'progress_bar', anchor: 'top_left', offsetX: 32, offsetY: 144, width: 240, height: 24, zIndex: 10, opacity: 1, value: 65, min: 0, max: 100, showPercentage: true, fillColor: '#22c55e', bgColor: '#1e2433', borderColor: '#374151', borderWidth: 1, borderRadius: 6, textColor: '#f8fafc', fontSize: 12 },
      },
      texture_rect: {
        label: 'TextureRect',
        data: { kind: 'texture_rect', anchor: 'top_left', offsetX: 32, offsetY: 188, width: 160, height: 120, zIndex: 5, opacity: 1, textureId: p.textures[0]?.id ?? null, objectFit: 'contain', bgColor: 'transparent', borderColor: 'transparent', borderWidth: 0, borderRadius: 0 },
      },
      color_rect: {
        label: 'ColorRect',
        data: { kind: 'color_rect', anchor: 'top_left', offsetX: 32, offsetY: 32, width: 180, height: 100, zIndex: 1, opacity: 0.9, bgColor: '#2563eb', borderColor: 'transparent', borderWidth: 0, borderRadius: 0 },
      },
      panel: {
        label: 'Panel',
        data: { kind: 'panel', anchor: 'center', offsetX: 0, offsetY: 0, width: 320, height: 200, zIndex: 2, opacity: 0.96, bgColor: 'rgba(15, 20, 32, 0.88)', borderColor: 'rgba(148, 163, 184, 0.35)', borderWidth: 1, borderRadius: 12, padding: 14 },
      },
      vbox: {
        label: 'VBoxContainer',
        data: { kind: 'vbox', anchor: 'top_left', offsetX: 32, offsetY: 32, width: 240, height: 220, zIndex: 5, opacity: 1, separation: 8, padding: 8, alignItems: 'stretch', justifyContent: 'start', bgColor: 'rgba(99,102,241,0.06)', borderColor: 'rgba(129,140,248,0.35)', borderWidth: 1, borderRadius: 8 },
      },
      hbox: {
        label: 'HBoxContainer',
        data: { kind: 'hbox', anchor: 'top_left', offsetX: 32, offsetY: 32, width: 340, height: 72, zIndex: 5, opacity: 1, separation: 8, padding: 8, alignItems: 'center', justifyContent: 'start', bgColor: 'rgba(14,165,233,0.06)', borderColor: 'rgba(56,189,248,0.35)', borderWidth: 1, borderRadius: 8 },
      },
      grid: {
        label: 'GridContainer',
        data: { kind: 'grid', anchor: 'top_left', offsetX: 32, offsetY: 32, width: 300, height: 200, zIndex: 5, opacity: 1, columns: 2, separation: 8, padding: 8, bgColor: 'rgba(16,185,129,0.06)', borderColor: 'rgba(52,211,153,0.35)', borderWidth: 1, borderRadius: 8 },
      },
      center: {
        label: 'CenterContainer',
        data: { kind: 'center', anchor: 'full_rect', offsetX: 0, offsetY: 0, width: 320, height: 220, zIndex: 4, opacity: 1, padding: 12, bgColor: 'transparent', borderColor: 'rgba(148,163,184,0.28)', borderWidth: 1, borderRadius: 6 },
      },
      margin: {
        label: 'MarginContainer',
        data: { kind: 'margin', anchor: 'full_rect', offsetX: 0, offsetY: 0, width: 320, height: 220, zIndex: 4, opacity: 1, padding: 20, bgColor: 'transparent', borderColor: 'rgba(251,191,36,0.35)', borderWidth: 1, borderRadius: 6 },
      },
      line_edit: {
        label: 'LineEdit',
        data: { kind: 'line_edit', anchor: 'top_left', offsetX: 32, offsetY: 200, width: 220, height: 38, zIndex: 10, opacity: 1, text: '', placeholder: 'Digite aqui...', fontSize: 13, textColor: '#f1f5f9', bgColor: '#0f172a', borderColor: '#475569', borderWidth: 1, borderRadius: 6, padding: 10 },
      },
      check_box: {
        label: 'CheckBox',
        data: { kind: 'check_box', anchor: 'top_left', offsetX: 32, offsetY: 252, width: 180, height: 32, zIndex: 10, opacity: 1, text: 'Ativado', checked: false, fontSize: 13, textColor: '#e2e8f0', fillColor: '#6366f1', bgColor: 'transparent', borderColor: 'transparent', borderWidth: 0, borderRadius: 4 },
      },
      slider: {
        label: 'HSlider',
        data: { kind: 'slider', anchor: 'top_left', offsetX: 32, offsetY: 296, width: 220, height: 32, zIndex: 10, opacity: 1, value: 50, min: 0, max: 100, fillColor: '#6366f1', bgColor: '#1e293b', borderWidth: 0, borderRadius: 999 },
      },
    };
    const preset = defaults[kind];
    const colId = collectionId && p.collections.some((c) => c.id === collectionId)
      ? collectionId
      : get().activeCollectionId && p.collections.some((c) => c.id === get().activeCollectionId)
        ? get().activeCollectionId!
        : p.collections[0]?.id ?? '';
    let createdId = '';
    get().mutate(`Adicionar ${preset.label}`, (proj) => {
      const obj = baseObject('empty', nextName(proj, preset.label), colId);
      obj.parentId = parentId && proj.objects.some((o) => o.id === parentId) ? parentId : null;
      obj.ui2d = { ...preset.data };
      obj.physics = { enabled: false, mass: 1, gravity: false, isStatic: false };
      proj.objects.push(obj);
      syncUi2DToTransform(obj, proj.objects, getLiveUi2DViewportSize(), false);
      createdId = obj.id;
      set({ selection: { ...emptySelection(), objectIds: [obj.id] } });
    });
    get().log(`Elemento 2D adicionado: ${preset.label}`);
    return createdId || null;
  },

  addHudElement: (kind, parentId = null, collectionId = null) => {
    return get().addUi2D(kind, parentId, collectionId);
  },

  updateUi2D: (id, patch, coalesce = false) => {
    get().mutate('Editar controle UI 2D', (proj) => {
      const found = findObjectContainer(proj, id);
      if (!found || !found.obj.ui2d) return;
      found.obj.ui2d = { ...found.obj.ui2d, ...patch };
      const layoutChanged =
        patch.anchor !== undefined ||
        patch.offsetX !== undefined ||
        patch.offsetY !== undefined ||
        patch.width !== undefined ||
        patch.height !== undefined ||
        patch.zIndex !== undefined ||
        patch.padding !== undefined ||
        patch.separation !== undefined ||
        patch.columns !== undefined ||
        patch.alignItems !== undefined ||
        patch.justifyContent !== undefined;
      if (layoutChanged) {
        syncUi2DToTransform(found.obj, found.objects, getLiveUi2DViewportSize(), true);
      }
    }, coalesce);
  },

  openBlueprintEditor: (blueprintTarget) => set((state) => ({
    blueprintTarget,
    blueprintWorkspaceOpen: blueprintTarget ? true : state.blueprintWorkspaceOpen,
  })),
  closeBlueprintWorkspace: () => set({ blueprintWorkspaceOpen: false }),

  openBlueprintWorkspace: () => {
    const st = get();
    const p = st.project;
    if (!p) return;
    const selObj = st.selection.objectIds.length
      ? p.objects.find((o) => o.id === st.selection.objectIds[0] && o.blueprint)
      : undefined;
    if (selObj) {
      set({ blueprintTarget: { kind: 'object', objectId: selObj.id }, blueprintWorkspaceOpen: true });
      return;
    }
    const curTarget = st.blueprintTarget;
    if (curTarget) {
      const exists =
        curTarget.kind === 'project'
          ? Boolean(p.blueprints?.some((b) => b.id === curTarget.blueprintId))
          : Boolean(p.objects.some((o) => o.id === curTarget.objectId && Boolean(o.blueprint)));
      if (exists) {
        set({ blueprintWorkspaceOpen: true });
        return;
      }
    }
    const firstProj = p.blueprints?.[0];
    if (firstProj) {
      set({ blueprintTarget: { kind: 'project', blueprintId: firstProj.id }, blueprintWorkspaceOpen: true });
      return;
    }
    const firstObjWithBp = p.objects.find((o) => Boolean(o.blueprint));
    if (firstObjWithBp) {
      set({ blueprintTarget: { kind: 'object', objectId: firstObjWithBp.id }, blueprintWorkspaceOpen: true });
      return;
    }
    set({ blueprintTarget: null, blueprintWorkspaceOpen: true });
  },

  addProjectBlueprint: (name) => {
    const base = (name ?? 'Blueprint').replace(/\.bp$/i, '').trim() || 'Blueprint';
    const p = get().project;
    const existing = new Set((p?.blueprints ?? []).map((b) => b.name.toLowerCase()));
    let finalName = base;
    let i = 1;
    while (existing.has(finalName.toLowerCase())) {
      finalName = `${base}_${i++}`;
    }
    const defaultTargetId = get().selection.objectIds[0] ?? null;
    const created = createEmptyBlueprint(finalName, defaultTargetId);
    get().mutate('Novo Blueprint', (proj) => {
      if (!proj.blueprints) proj.blueprints = [];
      proj.blueprints.push(created);
    });
    set({ blueprintTarget: { kind: 'project', blueprintId: created.id }, blueprintWorkspaceOpen: true });
    get().log(`Blueprint vazio criado: ${finalName}`);
    return created.id;
  },

  updateProjectBlueprint: (id, updater, coalesce = true) => get().mutate('Editar Blueprint', (p) => {
    const bp = p.blueprints?.find((x) => x.id === id);
    if (bp) updater(bp);
  }, coalesce),

  deleteProjectBlueprint: (id) => {
    get().mutate('Excluir Blueprint', (p) => {
      p.blueprints = (p.blueprints ?? []).filter((b) => b.id !== id);
    });
    const st = get();
    const cur = st.blueprintTarget;
    if (cur?.kind === 'project' && cur.blueprintId === id) {
      const next = st.project?.blueprints?.[0];
      set({ blueprintTarget: next ? { kind: 'project', blueprintId: next.id } : null });
    }
  },

  attachBlueprintToObject: (objectId) => {
    const pNow = get().project;
    if (!pNow) return;
    const foundNow = findObjectContainer(pNow, objectId);
    if (!foundNow) return;
    const obj = foundNow.obj;
    if (!obj.blueprint) {
      const bpName = `BP_${obj.name.replace(/[^\p{L}\p{N}_]+/gu, '_')}`;
      const created = createEmptyBlueprint(bpName, obj.id);
      get().mutate('Adicionar Blueprint ao objeto', (p) => {
        const target = findObjectContainer(p, objectId)?.obj;
        if (target) target.blueprint = created;
      });
    }
    set({ blueprintTarget: { kind: 'object', objectId }, blueprintWorkspaceOpen: true });
    get().log(`Blueprint aberto para “${obj.name}”.`);
  },

  updateObjectBlueprint: (objectId, updater, coalesce = true) => get().mutate('Editar Blueprint do objeto', (p) => {
    const target = findObjectContainer(p, objectId)?.obj;
    if (target?.blueprint) updater(target.blueprint);
  }, coalesce),

  removeObjectBlueprint: (objectId) => {
    get().mutate('Remover Blueprint do objeto', (p) => {
      const target = findObjectContainer(p, objectId)?.obj;
      if (target) delete target.blueprint;
    });
    const st = get();
    const cur = st.blueprintTarget;
    if (cur?.kind === 'object' && cur.objectId === objectId) {
      const nextProj = st.project?.blueprints?.[0];
      set({ blueprintTarget: nextProj ? { kind: 'project', blueprintId: nextProj.id } : null });
    }
  },

  openPsEditor: (target) => set((state) => {
    const resolved = target !== undefined ? target : state.psEditorTarget;
    return {
      psEditorOpen: true,
      psEditorTarget: resolved ?? { kind: 'project' },
    };
  }),

  closePsEditor: () => set({ psEditorOpen: false }),

  addPsScript: (target, opts) => {
    const project = get().project;
    if (!project) return null;
    const normalizePsRel = (raw: string) => raw.replace(/\\/g, '/').replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '');
    const usedPaths = new Set<string>();
    for (const sc of project.prismScripts ?? []) {
      usedPaths.add(normalizePsRel(sc.filePath || sc.name).toLowerCase());
    }
    for (const obj of project.objects) {
      for (const sc of obj.prismScripts ?? []) {
        usedPaths.add(normalizePsRel(sc.filePath || sc.name).toLowerCase());
      }
    }
    const cleanFolder = normalizePsRel(opts?.folder ?? '');
    let scriptName: string;
    let filePath: string;
    if (opts?.filePath) {
      filePath = normalizePsRel(opts.filePath);
      if (!filePath.toLowerCase().endsWith('.ps')) filePath = `${filePath}.ps`;
      scriptName = filePath.split('/').pop() || 'Script.ps';
    } else if (opts?.name && opts.name.trim()) {
      const rawName = opts.name.trim().replace(/[\\:*?"<>|\u0000-\u001f]+/g, '_');
      scriptName = rawName.toLowerCase().endsWith('.ps') ? rawName : `${rawName}.ps`;
      filePath = cleanFolder ? `${cleanFolder}/${scriptName}` : scriptName;
    } else {
      let idx = 1;
      while (true) {
        const candidateName = `Script_${idx}.ps`;
        const candidatePath = cleanFolder ? `${cleanFolder}/${candidateName}` : candidateName;
        if (!usedPaths.has(candidatePath.toLowerCase())) {
          scriptName = candidateName;
          filePath = candidatePath;
          break;
        }
        idx++;
      }
    }

    const initialSource = opts?.source ?? `// PRISM Script (PS) — ${scriptName.replace(/\.ps$/i, '')}\n\nfn Start() {\n  \n}\n\nfn Update(dt: number) {\n  \n}\n`;
    const asset: PrismScriptAsset = {
      id: uid('ps_'),
      name: scriptName,
      filePath,
      source: initialSource,
      enabled: true,
      runContext: opts?.runContext ?? 'shared',
      targetObjectId: target.kind === 'object' ? target.objectId : null,
      compileValid: undefined,
      compileError: null,
    };
    get().mutate('Adicionar script PRISM Script', (p) => {
      if (target.kind === 'project') {
        if (!p.prismScripts) p.prismScripts = [];
        p.prismScripts.push(asset);
      } else {
        const obj = findObjectContainer(p, target.objectId)?.obj;
        if (!obj) return;
        if (!obj.prismScripts) obj.prismScripts = [];
        obj.prismScripts.push(asset);
      }
    });
    if (opts?.openEditor !== false) {
      set({
        psEditorOpen: true,
        psEditorTarget: target.kind === 'object'
          ? { kind: 'object', objectId: target.objectId, scriptId: asset.id }
          : { kind: 'project', scriptId: asset.id },
      });
    }
    void writeDiskFile(project.id, filePath, initialSource).catch(() => {});
    get().log(`Script criado: res://${filePath} (${asset.runContext.toUpperCase()})`);
    return asset.id;
  },

  updatePsScript: (target, scriptId, patch, coalesce = true) => {
    let syncedPath: string | null = null;
    let syncedSource: string | null = null;
    let syncedProjectId: string | null = null;
    get().mutate('Editar script PRISM Script', (p) => {
      syncedProjectId = p.id;
      const list = target.kind === 'project'
        ? p.prismScripts
        : findObjectContainer(p, target.objectId)?.obj.prismScripts;
      const sc = list?.find((s) => s.id === scriptId);
      if (!sc) return;
      const targetFilePath = (sc.filePath || sc.name || '').trim();
      Object.assign(sc, patch);
      const nextFilePath = (patch.filePath ?? sc.filePath ?? sc.name ?? '').trim();
      if (patch.source !== undefined && nextFilePath) {
        syncedPath = nextFilePath;
        syncedSource = patch.source;
        // Propagate source edits to any other scene objects attached to the same .ps file
        for (const gs of p.prismScripts ?? []) {
          if (gs.id !== sc.id && (gs.filePath || gs.name) === targetFilePath) {
            gs.source = patch.source;
            if (patch.compileValid !== undefined) gs.compileValid = patch.compileValid;
            if (patch.compileError !== undefined) gs.compileError = patch.compileError;
          }
        }
        for (const obj of p.objects) {
          for (const os of obj.prismScripts ?? []) {
            if (os.id !== sc.id && (os.filePath || os.name) === targetFilePath) {
              os.source = patch.source;
              if (patch.compileValid !== undefined) os.compileValid = patch.compileValid;
              if (patch.compileError !== undefined) os.compileError = patch.compileError;
            }
          }
        }
      }
    }, coalesce);
    if (syncedProjectId && syncedPath && syncedSource !== null) {
      void writeDiskFile(syncedProjectId, syncedPath, syncedSource).catch(() => {});
    }
  },

  deletePsScript: (target, scriptId, removeDiskFile = true) => {
    const projectBefore = get().project;
    let removedFilePath: string | null = null;
    let stillReferenced = false;
    get().mutate('Remover script PRISM Script', (p) => {
      if (target.kind === 'project') {
        const hit = (p.prismScripts ?? []).find((s) => s.id === scriptId);
        if (hit) removedFilePath = hit.filePath || hit.name;
        p.prismScripts = (p.prismScripts ?? []).filter((s) => s.id !== scriptId);
      } else {
        const obj = findObjectContainer(p, target.objectId)?.obj;
        if (obj?.prismScripts) {
          const hit = obj.prismScripts.find((s) => s.id === scriptId);
          if (hit) removedFilePath = hit.filePath || hit.name;
          obj.prismScripts = obj.prismScripts.filter((s) => s.id !== scriptId);
        }
      }
      if (removedFilePath) {
        stillReferenced = Boolean(
          (p.prismScripts ?? []).some((s) => (s.filePath || s.name) === removedFilePath)
          || p.objects.some((o) => (o.prismScripts ?? []).some((s) => (s.filePath || s.name) === removedFilePath)),
        );
      }
    });
    if (removeDiskFile && projectBefore && removedFilePath && !stillReferenced) {
      void deleteDiskEntry(projectBefore.id, removedFilePath).catch(() => {});
    }
    const cur = get().psEditorTarget;
    if (cur?.scriptId === scriptId) {
      set({
        psEditorTarget: target.kind === 'object'
          ? { kind: 'object', objectId: target.objectId }
          : { kind: 'project' },
      });
    }
  },

  reassignPsScript: (from, scriptId, to) => {
    if (from.kind === to.kind && (from.kind === 'project' || from.objectId === (to as { kind: 'object'; objectId: ID }).objectId)) {
      return;
    }
    let moved: PrismScriptAsset | null = null;
    get().mutate('Mover script PRISM Script', (p) => {
      if (from.kind === 'project') {
        const idx = (p.prismScripts ?? []).findIndex((s) => s.id === scriptId);
        if (idx === -1) return;
        moved = p.prismScripts!.splice(idx, 1)[0];
      } else {
        const obj = findObjectContainer(p, from.objectId)?.obj;
        const idx = (obj?.prismScripts ?? []).findIndex((s) => s.id === scriptId);
        if (!obj || idx === -1) return;
        moved = obj.prismScripts!.splice(idx, 1)[0];
      }
      if (!moved) return;
      moved.targetObjectId = to.kind === 'object' ? to.objectId : null;
      if (to.kind === 'project') {
        if (!p.prismScripts) p.prismScripts = [];
        p.prismScripts.push(moved);
      } else {
        const dest = findObjectContainer(p, to.objectId)?.obj;
        if (!dest) return;
        if (!dest.prismScripts) dest.prismScripts = [];
        dest.prismScripts.push(moved);
      }
    });
    if (moved) {
      set({
        psEditorTarget: to.kind === 'object'
          ? { kind: 'object', objectId: to.objectId, scriptId }
          : { kind: 'project', scriptId },
      });
    }
  },

  renamePsScript: async (target, scriptId, rawNewName) => {
    const project = get().project;
    if (!project) return false;
    const list = target.kind === 'project'
      ? project.prismScripts
      : findObjectContainer(project, target.objectId)?.obj.prismScripts;
    const sc = list?.find((s) => s.id === scriptId);
    if (!sc) return false;
    const cleaned = rawNewName.trim().replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_');
    if (!cleaned) return false;
    const nextName = cleaned.toLowerCase().endsWith('.ps') ? cleaned : `${cleaned}.ps`;
    const oldPath = (sc.filePath || sc.name || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const slash = oldPath.lastIndexOf('/');
    const parent = slash === -1 ? '' : oldPath.slice(0, slash);
    const nextPath = parent ? `${parent}/${nextName}` : nextName;
    if (oldPath === nextPath && sc.name === nextName) return true;
    try {
      if (oldPath) {
        await renameDiskEntry(project.id, oldPath, nextName).catch(async () => {
          await writeDiskFile(project.id, nextPath, sc.source);
        });
      } else {
        await writeDiskFile(project.id, nextPath, sc.source);
      }
    } catch {
      return false;
    }
    get().mutate('Renomear script PRISM Script', (p) => {
      const updateList = (arr?: PrismScriptAsset[]) => {
        for (const item of arr ?? []) {
          const itemPath = (item.filePath || item.name || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
          if (item.id === scriptId || (oldPath && itemPath === oldPath)) {
            item.name = nextName;
            item.filePath = nextPath;
          }
        }
      };
      updateList(p.prismScripts);
      for (const obj of p.objects) updateList(obj.prismScripts);
    });
    return true;
  },

  movePsScriptToFolder: async (target, scriptId, targetFolder) => {
    const project = get().project;
    if (!project) return false;
    const list = target.kind === 'project'
      ? project.prismScripts
      : findObjectContainer(project, target.objectId)?.obj.prismScripts;
    const sc = list?.find((s) => s.id === scriptId);
    if (!sc) return false;
    const oldPath = (sc.filePath || sc.name || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const baseName = (oldPath.split('/').pop() || sc.name || 'Script.ps').trim();
    const cleanDest = targetFolder.replace(/\\/g, '/').replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '');
    const nextPath = cleanDest ? `${cleanDest}/${baseName}` : baseName;
    if (oldPath === nextPath) return true;
    try {
      if (oldPath) {
        await moveDiskEntry(project.id, oldPath, cleanDest).catch(async () => {
          await writeDiskFile(project.id, nextPath, sc.source);
        });
      } else {
        await writeDiskFile(project.id, nextPath, sc.source);
      }
    } catch {
      return false;
    }
    get().mutate('Mover script para pasta', (p) => {
      const updateList = (arr?: PrismScriptAsset[]) => {
        for (const item of arr ?? []) {
          const itemPath = (item.filePath || item.name || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
          if (item.id === scriptId || (oldPath && itemPath === oldPath)) {
            item.name = baseName;
            item.filePath = nextPath;
          }
        }
      };
      updateList(p.prismScripts);
      for (const obj of p.objects) updateList(obj.prismScripts);
    });
    return true;
  },

  detachPsScript: (objectId, scriptId) => {
    get().reassignPsScript({ kind: 'object', objectId }, scriptId, { kind: 'project' });
  },

  openDiskPsInEditor: async (rawFilePath) => {
    const project = get().project;
    if (!project) return;
    const cleanPath = rawFilePath.replace(/\\/g, '/').replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '');
    if (!cleanPath) return;

    const findMatch = () => {
      for (const sc of project.prismScripts ?? []) {
        const p = (sc.filePath || sc.name || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
        if (p.toLowerCase() === cleanPath.toLowerCase()) {
          return { target: { kind: 'project' as const }, script: sc };
        }
      }
      for (const obj of project.objects) {
        for (const sc of obj.prismScripts ?? []) {
          const p = (sc.filePath || sc.name || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
          if (p.toLowerCase() === cleanPath.toLowerCase()) {
            return { target: { kind: 'object' as const, objectId: obj.id }, script: sc };
          }
        }
      }
      return null;
    };

    const existing = findMatch();
    if (existing) {
      get().openPsEditor(
        existing.target.kind === 'object'
          ? { kind: 'object', objectId: existing.target.objectId, scriptId: existing.script.id }
          : { kind: 'project', scriptId: existing.script.id },
      );
      return;
    }

    let content = '';
    try {
      const file = await readDiskFile(project.id, cleanPath);
      content = file.content;
    } catch {
      return;
    }
    const baseName = cleanPath.split('/').pop() || cleanPath;
    const asset: PrismScriptAsset = {
      id: uid('ps_'),
      name: baseName,
      filePath: cleanPath,
      source: content,
      enabled: true,
      runContext: 'shared',
      targetObjectId: null,
      compileValid: undefined,
      compileError: null,
    };
    get().mutate('Abrir script .ps do disco', (p) => {
      if (!p.prismScripts) p.prismScripts = [];
      p.prismScripts.push(asset);
    });
    set({ psEditorOpen: true, psEditorTarget: { kind: 'project', scriptId: asset.id } });
  },

  attachDiskPsToObject: async (rawFilePath, objectId) => {
    const project = get().project;
    if (!project) return;
    const cleanPath = rawFilePath.replace(/\\/g, '/').replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '');
    if (!cleanPath || !cleanPath.toLowerCase().endsWith('.ps')) return;
    const destObj = findObjectContainer(project, objectId)?.obj;
    if (!destObj) return;

    // Already attached to this exact object? Focus/open it cleanly.
    const alreadyOnTarget = (destObj.prismScripts ?? []).find(
      (s) => (s.filePath || s.name || '').replace(/\\/g, '/').toLowerCase() === cleanPath.toLowerCase(),
    );
    if (alreadyOnTarget) {
      get().openPsEditor({ kind: 'object', objectId, scriptId: alreadyOnTarget.id });
      return;
    }

    // Check if an unattached project script exists for this path -> move it onto this object
    const globalMatch = (project.prismScripts ?? []).find(
      (s) => (s.filePath || s.name || '').replace(/\\/g, '/').toLowerCase() === cleanPath.toLowerCase(),
    );
    if (globalMatch) {
      get().reassignPsScript({ kind: 'project' }, globalMatch.id, { kind: 'object', objectId });
      get().log(`Script res://${cleanPath} anexado a ${destObj.name}`);
      return;
    }

    // Otherwise read from disk (or copy source from sibling script) and attach to target object
    let source = '';
    const sibling = project.objects
      .flatMap((o) => o.prismScripts ?? [])
      .find((s) => (s.filePath || s.name || '').replace(/\\/g, '/').toLowerCase() === cleanPath.toLowerCase());
    if (sibling) {
      source = sibling.source;
    } else {
      try {
        const file = await readDiskFile(project.id, cleanPath);
        source = file.content;
      } catch {
        return;
      }
    }
    const baseName = cleanPath.split('/').pop() || cleanPath;
    const asset: PrismScriptAsset = {
      id: uid('ps_'),
      name: baseName,
      filePath: cleanPath,
      source,
      enabled: true,
      runContext: sibling?.runContext ?? 'shared',
      targetObjectId: objectId,
      compileValid: undefined,
      compileError: null,
    };
    get().mutate('Anexar script .ps ao objeto', (p) => {
      const obj = findObjectContainer(p, objectId)?.obj;
      if (!obj) return;
      if (!obj.prismScripts) obj.prismScripts = [];
      obj.prismScripts.push(asset);
    });
    get().log(`Script res://${cleanPath} anexado a ${destObj.name}`);
  },

  syncPsFileCreated: (rawPath, content) => {
    const cleanPath = rawPath.replace(/\\/g, '/').replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '');
    if (!cleanPath.toLowerCase().endsWith('.ps')) return;
    get().mutate('Registrar script .ps no projeto', (p) => {
      const exists =
        (p.prismScripts ?? []).some((s) => (s.filePath || s.name || '').toLowerCase() === cleanPath.toLowerCase())
        || p.objects.some((o) => (o.prismScripts ?? []).some((s) => (s.filePath || s.name || '').toLowerCase() === cleanPath.toLowerCase()));
      if (exists) return;
      const baseName = cleanPath.split('/').pop() || cleanPath;
      if (!p.prismScripts) p.prismScripts = [];
      p.prismScripts.push({
        id: uid('ps_'),
        name: baseName,
        filePath: cleanPath,
        source: content,
        enabled: true,
        runContext: 'shared',
        targetObjectId: null,
        compileValid: undefined,
        compileError: null,
      });
    }, true);
  },

  syncPsPathRenamed: (rawOldPath, rawNewPath, isFolder) => {
    const oldClean = rawOldPath.replace(/\\/g, '/').replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '');
    const newClean = rawNewPath.replace(/\\/g, '/').replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '');
    if (!oldClean || !newClean) return;
    get().mutate('Sincronizar script .ps renomeado', (p) => {
      const patchList = (arr?: PrismScriptAsset[]) => {
        for (const s of arr ?? []) {
          const cur = (s.filePath || s.name || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
          if (!isFolder && cur.toLowerCase() === oldClean.toLowerCase()) {
            s.filePath = newClean;
            s.name = newClean.split('/').pop() || newClean;
          } else if (isFolder && cur.toLowerCase().startsWith(`${oldClean.toLowerCase()}/`)) {
            const next = `${newClean}${cur.slice(oldClean.length)}`;
            s.filePath = next;
            s.name = next.split('/').pop() || next;
          }
        }
      };
      patchList(p.prismScripts);
      for (const o of p.objects) patchList(o.prismScripts);
    }, true);
  },

  syncPsPathMoved: (rawFromPath, rawToPath, isFolder) => {
    get().syncPsPathRenamed(rawFromPath, rawToPath, isFolder);
  },

  syncPsPathDeleted: (rawPath, isFolder) => {
    const target = rawPath.replace(/\\/g, '/').replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '').toLowerCase();
    if (!target) return;
    const removedIds = new Set<string>();
    get().mutate('Sincronizar exclusão de script .ps', (p) => {
      const keep = (s: PrismScriptAsset) => {
        const cur = (s.filePath || s.name || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
        const match = isFolder ? cur.startsWith(`${target}/`) : cur === target;
        if (match) removedIds.add(s.id);
        return !match;
      };
      if (p.prismScripts) p.prismScripts = p.prismScripts.filter(keep);
      for (const o of p.objects) {
        if (o.prismScripts) o.prismScripts = o.prismScripts.filter(keep);
      }
    });
    const curTarget = get().psEditorTarget;
    if (curTarget?.scriptId && removedIds.has(curTarget.scriptId)) {
      set({ psEditorTarget: { kind: 'project' } });
    }
  },

  syncPsFileContentUpdated: (rawPath, content) => {
    const clean = rawPath.replace(/\\/g, '/').replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '').toLowerCase();
    if (!clean.endsWith('.ps')) return;
    get().mutate('Atualizar conteúdo do script .ps', (p) => {
      const patch = (arr?: PrismScriptAsset[]) => {
        for (const s of arr ?? []) {
          const cur = (s.filePath || s.name || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
          if (cur === clean) s.source = content;
        }
      };
      patch(p.prismScripts);
      for (const o of p.objects) patch(o.prismScripts);
    }, true);
  },

  addProjectFolder: (path) => {
    const clean = path.trim().replace(/^\/+|\/+$/g, '').replace(/[^\p{L}\p{N}\-_ /]/gu, '');
    if (!clean) return;
    get().mutate('Nova pasta do projeto', (p) => {
      if (!p.projectFolders) p.projectFolders = [];
      if (!p.projectFolders.includes(clean)) p.projectFolders.push(clean);
    });
    get().log(`Pasta criada: res://${clean}/`);
  },

  removeProjectFolder: (path) => get().mutate('Remover pasta do projeto', (p) => {
    p.projectFolders = (p.projectFolders ?? []).filter((f) => f !== path && !f.startsWith(`${path}/`));
  }),

  addObjectTag: (objectId, tag) => {
    const clean = tag.trim();
    if (!clean) return;
    get().mutate('Adicionar tag', (p) => {
      const obj = findObjectContainer(p, objectId)?.obj;
      if (!obj) return;
      if (!obj.tags) obj.tags = [];
      if (!obj.tags.includes(clean)) obj.tags.push(clean);
    });
  },

  removeObjectTag: (objectId, tag) => get().mutate('Remover tag', (p) => {
    const obj = findObjectContainer(p, objectId)?.obj;
    if (!obj || !obj.tags) return;
    obj.tags = obj.tags.filter((t) => t !== tag);
  }),

  setObjectCharacter: (id, patch, coalesce = true) => get().mutate('Configurar movimento de personagem', (p) => {
    const obj = findObjectContainer(p, id)?.obj;
    if (!obj) return;
    obj.character = resolveCharacterConfig({ ...(obj.character ?? {}), ...patch });
  }, coalesce),

  updateInputMap: (actions, coalesce = false) => get().mutate('Atualizar Input Map', (p) => {
    p.inputMap = actions.map((a) => ({
      ...a,
      bindings: a.bindings.map((b) => ({ ...b })),
    }));
  }, coalesce),

  updateProjectAudioConfig: (patch, coalesce = true) => get().mutate('Configurações de áudio do projeto', (p) => {
    const prev = p.audioConfig ?? {
      masterVolume: 1,
      musicVolume: 0.85,
      sfxVolume: 1,
      dialogueVolume: 1,
      muted: false,
    };
    p.audioConfig = { ...prev, ...patch };
  }, coalesce),

  updateDebugConfig: (patch, coalesce = false) => get().mutate('Configurações de depuração', (p) => {
    const prev = p.debugConfig ?? {
      showStats: false,
      showPhysicsColliders: false,
      showPlaySkeleton: false,
      verboseLogs: false,
    };
    p.debugConfig = { ...prev, ...patch };
  }, coalesce),

  pruneUnusedResources: () => {
    let removedMaterials = 0;
    let removedTextures = 0;
    get().mutate('Limpar recursos não utilizados', (p) => {
      const usedMatIds = new Set<string>();
      const usedTexIds = new Set<string>();
      const scanObjects = (objs: SceneObject[]) => {
        for (const o of objs) {
          if (o.mesh?.materialId) usedMatIds.add(o.mesh.materialId);
          if (o.ui2d?.textureId) usedTexIds.add(o.ui2d.textureId);
        }
      };
      scanObjects(p.objects);
      for (const sc of p.scenes ?? []) scanObjects(sc.objects);

      const beforeMats = p.materials.length;
      p.materials = p.materials.filter((m) => usedMatIds.has(m.id));
      removedMaterials = beforeMats - p.materials.length;

      for (const m of p.materials) {
        if (m.textureId) usedTexIds.add(m.textureId);
        if (m.normalTextureId) usedTexIds.add(m.normalTextureId);
        if (m.roughnessTextureId) usedTexIds.add(m.roughnessTextureId);
        if (m.metalnessTextureId) usedTexIds.add(m.metalnessTextureId);
        if (m.emissiveTextureId) usedTexIds.add(m.emissiveTextureId);
        if (m.alphaTextureId) usedTexIds.add(m.alphaTextureId);
        if (m.aoTextureId) usedTexIds.add(m.aoTextureId);
        if (m.bumpTextureId) usedTexIds.add(m.bumpTextureId);
      }

      const beforeTex = p.textures.length;
      p.textures = p.textures.filter((t) => usedTexIds.has(t.id));
      removedTextures = beforeTex - p.textures.length;
    });
    return { removedMaterials, removedTextures };
  },
}));

export const activeAction = (p: Project | null) => (p ? activeActionOf(p) : null);
export { ensureTrack, keyframeLabel };
