import { useEffect, useMemo, useRef, useState } from 'react';

import type {
  AIState, ColliderComponentKind, ColliderData, ColliderShape, ExpressionWeights,
  ModifierData, ObjectKind, PhysicsBodyType, SceneObject, Ui2DKind, Vec3,
} from '../../types';
import { useStudio } from '../../store/studioStore';
import { useSettings } from '../../settings/settingsStore';
import { resolveCharacterConfig } from '../../engine/input/inputMap';
import { usePlayMode } from '../../store/playMode';
import { notify } from '../../store/toastStore';
import { clock } from '../../store/clock';
import { deg, rad } from '../../lib/utils';
import { applyHandPose, boneLabel, HAND_POSES } from '../../engine/rig/humanoid';
import {
  createDefaultAnimationRigging,
  createDefaultAnimatorController,
  ensureHumanoidAvatar,
  validateHumanoidAvatar,
} from '../../engine/rig/humanoidAvatar';
import { MODIFIER_LABELS } from '../../engine/modifiers/modifiers';
import { computeMeshBounds } from '../../engine/edit/meshOps';
import {
  findObjectInProjectOrHud,
  filterObjectsForMode,
  getAvailable2DScenes,
  resolveEngineMode,
  resolveHudScene,
} from '../../engine/scene/modeIsolation';
import { createBlankTerrainData } from '../../engine/terrain/TerrainSystem';
import { DEFAULT_CUSTOM_FRAGMENT_SHADER, DEFAULT_CUSTOM_VERTEX_SHADER } from '../../engine/materials/nodegraph';
import { SUPPORTED_SKYBOX_ACCEPT, computeObjectsWorldBounds, importSkyboxFiles } from '../../engine/io/modelIO';
import { ModelAnimationsInspectorSection } from './ModelAnimDragStrip';
import {
  collectObjectSubtree,
  formatDimensionsMeters,
} from '../../engine/scene/worldUnits';
import {
  DEFAULT_DYNAMIC_WEATHER,
  WEATHER_FREQUENCY_LABELS,
  WEATHER_LABELS,
  formatHour,
  normalizeWeatherData,
  phaseLabelForHour,
  type WeatherLiveSnapshot,
} from '../../engine/render/dynamicWeather';
import type { DynamicWeatherData, WeatherFrequency, WeatherType } from '../../types';
import {
  LIGHT_PRESETS,
  TEMPERATURE_PRESETS,
  kelvinToHex,
  normalizeLightData,
} from '../../engine/render/lightingUtils';
import {
  normalizeMaterialStyle,
  normalizeObjectMotionStyle,
  normalizeProjectStyle,
} from '../../engine/style/animationStyle';
import { CameraInspector } from './CameraInspector';
import { StyleInspector } from './StyleInspector';
import { Ui2DInspectorSection } from './Ui2DInspectorSection';
import { UI2D_KIND_LABELS } from './Ui2DOverlay';
import { GodotNodeInspectorSection } from './GodotNodeInspectorSection';
import { useT } from '../../i18n/useT';
import {
  ColorField, Field, NumberField, Section, SelectField, SliderField, TextField,
  Toggle, ToggleRow, Vec3Field,
} from '../ui/controls';
import { PrismIcons, PrismObjectIcon } from '../ui/PrismIcons';
import { usePlatformInput } from '../../lib/uiMode';
import {
  collectFolders,
  fetchProjectTree,
  subscribeProjectFs,
  type OrviaFsEntry,
} from '../../storage/orviaFsClient';

type Tab = 'object' | 'camera' | 'material' | 'style' | 'scene' | 'render';

const KIND_LABELS: Record<ObjectKind, string> = {
  mesh: 'Malha',
  light: 'Luz',
  camera: 'Câmera',
  armature: 'Armadura',
  particles: 'Partículas',
  vfx: 'Efeito VFX',
  cloth: 'Tecido',
  hair: 'Cabelo',
  terrain: 'Terreno',
  group: 'Pasta',
  empty: 'Vazio',
};

const EXPRESSION_LABELS: Array<{ key: keyof ExpressionWeights; label: string }> = [
  { key: 'smile', label: 'Sorriso' },
  { key: 'frown', label: 'Tristeza' },
  { key: 'blink', label: 'Piscar' },
  { key: 'jawOpen', label: 'Abrir boca' },
  { key: 'browRaise', label: 'Sobrancelhas' },
  { key: 'squint', label: 'Semicerrar olhos' },
];

function ObjectGlyph({
  kind,
  godotClassName,
  isSprite2d,
  isUi2d,
  ui2dKind,
  lightType,
  size = 15,
}: {
  kind: ObjectKind;
  godotClassName?: string;
  isSprite2d?: boolean;
  isUi2d?: boolean;
  ui2dKind?: Ui2DKind;
  lightType?: string;
  size?: number;
}) {
  return (
    <PrismObjectIcon
      kind={kind}
      godotClassName={godotClassName}
      isSprite2d={isSprite2d}
      isUi2d={isUi2d}
      ui2dKind={ui2dKind}
      lightType={lightType}
      size={size}
    />
  );
}

export function Inspector({
  onRenderImage,
  onRenderVideo,
  onClose,
}: {
  onRenderImage: () => void;
  onRenderVideo: () => void;
  onClose?: () => void;
}) {
  const t = useT();
  const { showKeyboardCommands: showKbd } = usePlatformInput();
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const workspace = useStudio((s) => s.workspace);
  const setWorkspace = useStudio((s) => s.setWorkspace);
  const updateObject = useStudio((s) => s.updateObject);
  const setTransform = useStudio((s) => s.setTransform);
  const aimLightAt = useStudio((s) => s.aimLightAt);
  const keyframeObject = useStudio((s) => s.keyframeObject);
  const keyframeBone = useStudio((s) => s.keyframeBone);
  const setBonePose = useStudio((s) => s.setBonePose);
  const resetPose = useStudio((s) => s.resetPose);
  const setBone = useStudio((s) => s.setBone);
  const setBottomTab = useStudio((s) => s.setBottomTab);
  const autoBuildArmatureAvatar = useStudio((s) => s.autoBuildArmatureAvatar);
  const setArmatureRigging = useStudio((s) => s.setArmatureRigging);
  const setArmatureAnimator = useStudio((s) => s.setArmatureAnimator);
  const setExpression = useStudio((s) => s.setExpression);
  const toggleVisible = useStudio((s) => s.toggleVisible);
  const toggleLock = useStudio((s) => s.toggleLock);
  const updateObjectVfx = useStudio((s) => s.updateObjectVfx);
  const openVfxEditor = useStudio((s) => s.openVfxEditor);
  const setObjectPhysics = useStudio((s) => s.setObjectPhysics);
  const setObjectCollider = useStudio((s) => s.setObjectCollider);
  const addObjectCollider = useStudio((s) => s.addObjectCollider);
  const updateObjectCollider = useStudio((s) => s.updateObjectCollider);
  const removeObjectCollider = useStudio((s) => s.removeObjectCollider);
  const showColliders = useStudio((s) => s.showColliders);
  const setShowColliders = useStudio((s) => s.setShowColliders);
  const selectedCollider = useStudio((s) => s.selectedCollider);
  const setSelectedCollider = useStudio((s) => s.setSelectedCollider);
  const setObjectAI = useStudio((s) => s.setObjectAI);
  const updateTerrain = useStudio((s) => s.updateTerrain);
  const flattenTerrain = useStudio((s) => s.flattenTerrain);
  const sculptTerrain = useStudio((s) => s.sculptTerrain);
  const addModifier = useStudio((s) => s.addModifier);
  const updateModifier = useStudio((s) => s.updateModifier);
  const removeModifier = useStudio((s) => s.removeModifier);
  const moveModifier = useStudio((s) => s.moveModifier);
  const addMaterial = useStudio((s) => s.addMaterial);
  const updateMaterial = useStudio((s) => s.updateMaterial);
  const deleteMaterial = useStudio((s) => s.deleteMaterial);
  const assignMaterial = useStudio((s) => s.assignMaterial);
  const isolateObjectMaterial = useStudio((s) => s.isolateObjectMaterial);
  const setObjectPartMaterial = useStudio((s) => s.setObjectPartMaterial);
  const applyTextureToObjectPart = useStudio((s) => s.applyTextureToObjectPart);
  const setActiveMaterial = useStudio((s) => s.setActiveMaterial);
  const activeMaterialId = useStudio((s) => s.activeMaterialId);
  const addCollection = useStudio((s) => s.addCollection);
  const renameCollection = useStudio((s) => s.renameCollection);
  const toggleCollection = useStudio((s) => s.toggleCollection);
  const deleteCollection = useStudio((s) => s.deleteCollection);
  const updateRender = useStudio((s) => s.updateRender);
  const updateEnvironment = useStudio((s) => s.updateEnvironment);
  const updatePhysics = useStudio((s) => s.updatePhysics);
  const updatePostProcessing = useStudio((s) => s.updatePostProcessing);
  const updateMaterialStyle = useStudio((s) => s.updateMaterialStyle);
  const updateObjectMotionStyle = useStudio((s) => s.updateObjectMotionStyle);
  const cameraView = useStudio((s) => s.cameraView);
  const setCameraView = useStudio((s) => s.setCameraView);
  const setMode = useStudio((s) => s.setMode);
  const enterTerrainMode = useStudio((s) => s.enterTerrainMode);
  const setSelection = useStudio((s) => s.setSelection);
  const cursor3d = useStudio((s) => s.cursor3d);
  const setCursor3d = useStudio((s) => s.setCursor3d);
  const snapCursorToSelection = useStudio((s) => s.snapCursorToSelection);
  const attachToBone = useStudio((s) => s.attachToBone);
  const detachFromBone = useStudio((s) => s.detachFromBone);
  const deleteObjectKeepChildren = useStudio((s) => s.deleteObjectKeepChildren);
  const duplicateHierarchy = useStudio((s) => s.duplicateHierarchy);
  const setObjectOrigin = useStudio((s) => s.setObjectOrigin);
  const applyObjectTransform = useStudio((s) => s.applyObjectTransform);
  const recalculateObjectNormals = useStudio((s) => s.recalculateObjectNormals);
  const generateObjectUvs = useStudio((s) => s.generateObjectUvs);
  const separateSelectedGeometry = useStudio((s) => s.separateSelectedGeometry);
  const applyModifier = useStudio((s) => s.applyModifier);
  const applyAllModifiers = useStudio((s) => s.applyAllModifiers);
  const openAssetStore = useStudio((s) => s.openAssetStore);
  const attachBlueprintToObject = useStudio((s) => s.attachBlueprintToObject);
  const removeObjectBlueprint = useStudio((s) => s.removeObjectBlueprint);
  const openBlueprintEditor = useStudio((s) => s.openBlueprintEditor);
  const updateObjectBlueprint = useStudio((s) => s.updateObjectBlueprint);
  const openPsEditor = useStudio((s) => s.openPsEditor);
  const addPsScript = useStudio((s) => s.addPsScript);
  const updatePsScript = useStudio((s) => s.updatePsScript);
  const deletePsScript = useStudio((s) => s.deletePsScript);
  const detachPsScript = useStudio((s) => s.detachPsScript);
  const attachDiskPsToObject = useStudio((s) => s.attachDiskPsToObject);
  const addTexture = useStudio((s) => s.addTexture);
  const setObjectCharacter = useStudio((s) => s.setObjectCharacter);
  const playTargetId = usePlayMode((s) => s.targetId);
  const setPlayTargetId = usePlayMode((s) => s.setTargetId);
  const playerMovementEnabled = usePlayMode((s) => s.playerMovementEnabled);
  const setPlayerMovementEnabled = usePlayMode((s) => s.setPlayerMovementEnabled);
  const [tab, setTab] = useState<Tab>('object');
  const [handSide, setHandSide] = useState<'L' | 'R'>('L');
  const [propFilter, setPropFilter] = useState('');
  const [scaleLocked, setScaleLocked] = useState(false);
  const [skyboxBusy, setSkyboxBusy] = useState(false);
  const [weatherLive, setWeatherLive] = useState<WeatherLiveSnapshot | null>(null);
  const [fsEntries, setFsEntries] = useState<OrviaFsEntry[]>([]);
  const [selectedDiskPsPath, setSelectedDiskPsPath] = useState('');
  const [newPsFolder, setNewPsFolder] = useState('');

  useEffect(() => {
    const pid = project?.id;
    if (!pid) {
      setFsEntries([]);
      return;
    }
    let cancelled = false;
    void fetchProjectTree(pid)
      .then((res) => {
        if (!cancelled) setFsEntries(res.entries ?? []);
      })
      .catch(() => {});
    const unsub = subscribeProjectFs((changedId, entries) => {
      if (changedId === pid) setFsEntries(entries);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [project?.id]);

  const fsFolders = useMemo(() => collectFolders(fsEntries), [fsEntries]);
  const fsPsFiles = useMemo(() => {
    const out: string[] = [];
    const walk = (list: OrviaFsEntry[]) => {
      for (const e of list) {
        if (e.kind === 'folder' && e.children) walk(e.children);
        else if (e.kind === 'file' && e.name.toLowerCase().endsWith('.ps')) out.push(e.path);
      }
    };
    walk(fsEntries);
    return out.sort((a, b) => a.localeCompare(b));
  }, [fsEntries]);

  useEffect(() => {
    const onLive = (ev: Event) => {
      const snap = (ev as CustomEvent<WeatherLiveSnapshot>).detail;
      if (snap) setWeatherLive(snap);
    };
    window.addEventListener('prism:weather-live', onLive);
    return () => window.removeEventListener('prism:weather-live', onLive);
  }, []);
  const bodyRef = useRef<HTMLDivElement>(null);
  const texFileRef = useRef<HTMLInputElement>(null);
  const texSlotRef = useRef<'textureId' | 'normalTextureId' | 'roughnessTextureId' | 'metalnessTextureId' | 'aoTextureId' | 'bumpTextureId' | 'emissiveTextureId'>('textureId');
  const partTexFileRef = useRef<HTMLInputElement>(null);
  const partTexSlotRef = useRef<'textureId' | 'normalTextureId' | 'roughnessTextureId' | 'metalnessTextureId' | 'aoTextureId' | 'bumpTextureId' | 'emissiveTextureId'>('textureId');

  const engineMode = resolveEngineMode(project);
  const is2d = engineMode === '2d';
  const modeObjects = useMemo(
    () => filterObjectsForMode(project?.objects ?? [], engineMode),
    [project?.objects, engineMode],
  );
  const foundObj = useMemo(
    () => findObjectInProjectOrHud(project, selection.objectIds[0]),
    [project, selection.objectIds],
  );
  const obj = foundObj?.obj ?? null;
  const rawFoundObj = useMemo(
    () => (foundObj ? (foundObj.allObjects.find((x) => x.id === foundObj.obj.id) ?? foundObj.obj) : null),
    [foundObj],
  );
  const isHudTarget = Boolean(
    obj && (obj.ui2d || (foundObj?.sceneId && foundObj.sceneId !== project?.activeSceneId)),
  );
  const hasNativeUi2d = Boolean(rawFoundObj?.ui2d);
  const hudCollections = useMemo(
    () => (foundObj?.sceneId
      ? (project?.scenes?.find((sc) => sc.id === foundObj.sceneId)?.collections ?? project?.collections ?? [])
      : (project?.collections ?? [])),
    [project, foundObj?.sceneId],
  );
  const material = useMemo(() => {
    if (!project) return null;
    if (activeMaterialId) {
      const fromActive = project.materials.find((m) => m.id === activeMaterialId);
      if (fromActive) return fromActive;
    }
    if (obj?.kind === 'mesh' && obj.mesh) {
      return obj.mesh.materialId
        ? (project.materials.find((m) => m.id === obj.mesh!.materialId) ?? null)
        : null;
    }
    return project.materials[0] ?? null;
  }, [project, activeMaterialId, obj]);

  useEffect(() => {
    if (workspace === 'shading' || workspace === 'nodes') setTab('material');
    else if (workspace === 'render') setTab('render');
    else if (workspace === 'fx' || workspace === 'rig' || workspace === 'model' || workspace === 'sculpt' || workspace === 'animate') setTab('object');
  }, [workspace]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const q = propFilter.trim().toLowerCase();
    const sections = el.querySelectorAll<HTMLElement>('.section');
    sections.forEach((sec) => {
      if (!q) {
        sec.style.display = '';
        return;
      }
      const txt = (sec.textContent ?? '').toLowerCase();
      sec.style.display = txt.includes(q) ? '' : 'none';
    });
  }, [propFilter, tab, obj?.id]);

  if (!project) return null;

  const KeyBtn = ({ path, title }: { path: string; title?: string }) => (
    <button
      type="button"
      className="key-diamond-btn"
      title={title ?? `Inserir keyframe · ${path}`}
      onClick={() => obj && keyframeObject(obj.id, [path])}
    >
      <PrismIcons.Diamond size={10} />
    </button>
  );

  const setT = (patch: Partial<SceneObject['transform']>) => {
    if (!obj) return;
    setTransform(obj.id, { ...obj.transform, ...patch }, true);
  };

  const addMod = (type: ModifierData['type']) => { if (obj) addModifier(obj.id, type); };

  const modifierOptions = Object.entries(MODIFIER_LABELS)
    .map(([value, label]) => ({ value, label }));

  const modifierParams = (mod: ModifierData) => {
    const p = mod.params;
    const set = (patch: Record<string, any>) => obj && updateModifier(obj.id, mod.id, { params: { ...p, ...patch } }, true);
    switch (mod.type) {
      case 'subdivision':
        return (<>
          <Field label="Níveis"><NumberField value={Number(p.levels)} step={1} min={1} max={3} precision={0} onChange={(v) => set({ levels: v })} /></Field>
          <ToggleRow label="Suavizar" on={Boolean(p.smooth)} onChange={(v) => set({ smooth: v })} />
        </>);
      case 'mirror':
        return (<>
          <Field label="Eixo"><SelectField value={String(p.axis)} onChange={(v) => set({ axis: v })} options={[{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }]} /></Field>
          <ToggleRow label="Fundir na emenda" on={Boolean(p.merge)} onChange={(v) => set({ merge: v })} />
        </>);
      case 'array':
        return (<>
          <Field label="Quantidade"><NumberField value={Number(p.count)} step={1} min={1} max={200} precision={0} onChange={(v) => set({ count: v })} /></Field>
          <Field label="Deslocamento"><Vec3Field value={[Number(p.offsetX), Number(p.offsetY), Number(p.offsetZ)]} step={0.1} onChange={(v) => set({ offsetX: v[0], offsetY: v[1], offsetZ: v[2] })} /></Field>
        </>);
      case 'solidify':
        return (<>
          <Field label="Espessura"><NumberField value={Number(p.thickness)} step={0.01} onChange={(v) => set({ thickness: v })} /></Field>
          <Field label="Deslocamento"><NumberField value={Number(p.offset)} step={0.05} onChange={(v) => set({ offset: v })} /></Field>
        </>);
      case 'displace':
        return (<>
          <Field label="Força"><NumberField value={Number(p.strength)} step={0.01} onChange={(v) => set({ strength: v })} /></Field>
          <Field label="Escala"><NumberField value={Number(p.scale)} step={0.05} onChange={(v) => set({ scale: v })} /></Field>
          <Field label="Semente"><NumberField value={Number(p.seed)} step={1} precision={0} onChange={(v) => set({ seed: v })} /></Field>
          <Field label="Oitavas"><NumberField value={Number(p.octaves)} step={1} min={1} max={6} precision={0} onChange={(v) => set({ octaves: v })} /></Field>
        </>);
      case 'smooth':
        return (<>
          <Field label="Fator"><NumberField value={Number(p.factor)} step={0.05} min={0} max={1} onChange={(v) => set({ factor: v })} /></Field>
          <Field label="Iterações"><NumberField value={Number(p.iterations)} step={1} min={1} max={10} precision={0} onChange={(v) => set({ iterations: v })} /></Field>
        </>);
      case 'bevel':
        return (<>
          <Field label="Largura"><NumberField value={Number(p.width ?? 0.04)} step={0.005} min={0.001} max={0.45} onChange={(v) => set({ width: v })} /></Field>
          <Field label="Segmentos"><NumberField value={Number(p.segments ?? 1)} step={1} min={1} max={3} precision={0} onChange={(v) => set({ segments: v })} /></Field>
        </>);
      default: return null;
    }
  };

  const armature = obj?.kind === 'armature' ? obj.armature : null;
  const bones = armature?.bones ?? [];
  const boneDepth = (parentId: string | null): number => {
    let d = 0, cur = parentId;
    while (cur) { d++; cur = bones.find((b) => b.id === cur)?.parentId ?? null; }
    return d;
  };
  const selectedBone = selection.boneId ? bones.find((b) => b.id === selection.boneId) : null;

  const applyPreset = (preset: string) => {
    if (!obj?.armature) return;
    const arm = structuredClone(obj.armature);
    const p = HAND_POSES[preset] ?? HAND_POSES.relaxado;
    const curls: Record<string, number> = {};
    for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
      curls[f] = p.curl !== undefined ? (f === 'thumb' ? (p.thumb ?? p.curl) : p.curl) : (p[f] ?? 0);
    }
    applyHandPose(arm, handSide, curls, p.spread ?? 0.1);
    updateObject(obj.id, { armature: arm }, false);
  };

  return (
    <div className="panel inspector">
      <div className="panel-head inspector-head">
        <span className="panel-head-title">{t('inspectorTitle')}</span>
        <span className="spacer" />
        {obj && (
          <span className={`inspector-kind-label kind-${obj.kind}`}>
            {obj.ui2d
              ? `2D · ${UI2D_KIND_LABELS[obj.ui2d.kind]}`
              : obj.isSprite2d
                ? 'Sprite 2D'
                : is2d && obj.kind === 'camera'
                  ? 'Câmera 2D'
                  : KIND_LABELS[obj.kind]}
          </span>
        )}
        {onClose && (
          <button
            type="button"
            className="panel-head-close"
            title="Ocultar Inspetor"
            aria-label="Ocultar Inspetor"
            onClick={onClose}
          >
            <PrismIcons.Xmark size={12} />
          </button>
        )}
      </div>

      <div className="inspector-filter-box">
        <input
          className="inspector-filter-input"
          placeholder="Filtrar propriedades"
          aria-label="Filtrar propriedades"
          value={propFilter}
          onChange={(e) => setPropFilter(e.target.value)}
        />
        {propFilter ? (
          <button
            type="button"
            className="inspector-filter-clear"
            aria-label="Limpar filtro"
            onClick={() => setPropFilter('')}
          >
            <PrismIcons.Xmark size={11} />
          </button>
        ) : (
          <PrismIcons.Search size={12} className="inspector-filter-icon" />
        )}
      </div>

      <div className="inspector-body" ref={bodyRef}>
        {tab === 'style' && <StyleInspector />}

        {tab === 'camera' && (obj?.kind === 'camera' && obj.camera ? (
          <CameraInspector obj={obj} project={project} onRenderImage={onRenderImage} onRenderVideo={onRenderVideo} />
        ) : (
          <div className="empty-note inspector-empty">
            <PrismIcons.Camera size={22} className="empty-icon" />
            <p>Selecione uma câmera na cena para editar lente, foco, exposição, enquadramento e movimento.</p>
          </div>
        ))}

        {tab === 'object' && (!obj ? (
          <div className="empty-note inspector-empty">
            <PrismIcons.Cube size={22} className="empty-icon" />
            <p>
              Nenhum objeto selecionado.<br />
              {is2d
                ? <>Selecione na hierarquia ou no editor 2D. Use <b>Adicionar</b> para criar controles 2D, sprites, câmeras e luzes.</>
                : <>Selecione na hierarquia ou no viewport. Use <b>Adicionar</b> para criar malhas, luzes, câmeras, esqueletos ou controles 2D.</>}
            </p>
          </div>
        ) : (
          <>
            <div className="inspector-hero">
              <div className={`inspector-hero-icon kind-${obj.kind}`}>
                <ObjectGlyph
                  kind={obj.kind}
                  godotClassName={obj.godotNode?.className}
                  isSprite2d={obj.isSprite2d}
                  isUi2d={Boolean(obj.ui2d)}
                  ui2dKind={obj.ui2d?.kind}
                  lightType={obj.light?.type}
                  size={16}
                />
              </div>
              <div className="inspector-hero-info">
                <input
                  className="inspector-hero-name"
                  value={obj.name}
                  aria-label="Nome do objeto"
                  onChange={(e) => updateObject(obj.id, { name: e.target.value }, true)}
                />
                <span className="inspector-hero-sub">
                  {obj.ui2d
                    ? `Controle 2D · ${UI2D_KIND_LABELS[obj.ui2d.kind]}`
                    : obj.isSprite2d
                      ? 'Sprite 2D'
                      : is2d && obj.kind === 'camera'
                        ? 'Câmera 2D'
                        : KIND_LABELS[obj.kind]}
                  {!obj.isSprite2d && obj.kind === 'mesh' && obj.mesh && (
                    <>
                      <span aria-hidden="true"> · </span>
                      {Math.round(obj.mesh.positions.length / 3).toLocaleString('pt-BR')} verts
                    </>
                  )}
                </span>
              </div>
              <div className="inspector-hero-actions">
                <button
                  type="button"
                  className={`inspector-action-btn${!obj.visible ? ' is-off' : ''}`}
                  title={obj.visible ? 'Ocultar objeto' : 'Mostrar objeto'}
                  onClick={() => toggleVisible(obj.id)}
                >
                  {obj.visible ? <PrismIcons.Eye size={13} /> : <PrismIcons.EyeSlash size={13} />}
                </button>
                <button
                  type="button"
                  className={`inspector-action-btn${obj.locked ? ' is-locked' : ''}`}
                  title={obj.locked ? 'Desbloquear objeto' : 'Bloquear objeto'}
                  onClick={() => toggleLock(obj.id)}
                >
                  {obj.locked ? <PrismIcons.Lock size={13} /> : <PrismIcons.LockOpen size={13} />}
                </button>
                <button
                  type="button"
                  className="inspector-action-btn"
                  title="Redefinir transformação"
                  onClick={() => setTransform(obj.id, { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, false)}
                >
                  <PrismIcons.Undo size={13} />
                </button>
              </div>
            </div>

            {!is2d && foundObj?.sceneId && foundObj.sceneId !== project?.activeSceneId && (
              <div className="inspector-hud-banner">
                <div>
                  <div style={{ fontWeight: 650 }}>Origem: Cena 2D vinculada</div>
                  <div className="inspector-hud-banner-sub">
                    {foundObj.sceneName || 'Cena 2D externa'}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn tiny"
                  onClick={() => useStudio.getState().switchScene(foundObj.sceneId!)}
                >
                  Abrir Cena 2D
                </button>
              </div>
            )}

            {hasNativeUi2d && <Ui2DInspectorSection obj={obj} />}
            {!hasNativeUi2d && !is2d && foundObj?.sceneId && foundObj.sceneId !== project?.activeSceneId && obj.isSprite2d && (
              <Section title="Sprite 2D vinculado">
                <div className="inspector-subtle-note">
                  Este Sprite 2D pertence à cena 2D vinculada ({foundObj.sceneName ?? 'Cena 2D'}) e é exibido como overlay sobre a cena 3D.
                </div>
                <button
                  type="button"
                  className="btn small"
                  style={{ width: '100%' }}
                  onClick={() => useStudio.getState().switchScene(foundObj.sceneId!)}
                >
                  Editar Sprite na Cena 2D
                </button>
              </Section>
            )}
            {obj.godotNode && <GodotNodeInspectorSection obj={obj} />}

            <Section title="Relação & Hierarquia">
              <Field label="Coleção">
                <SelectField
                  value={obj.collectionId}
                  onChange={(v) => updateObject(obj.id, { collectionId: v })}
                  options={hudCollections.map((c) => ({ value: c.id, label: c.name, swatch: c.color }))}
                />
              </Field>
              <Field label="Pai">
                <SelectField
                  value={obj.parentId ?? ''}
                  onChange={(v) => useStudio.getState().setParent(obj.id, v || null)}
                  options={[
                    { value: '', label: 'Nenhum' },
                    ...(isHudTarget
                      ? (foundObj?.allObjects ?? []).filter((o) => o.id !== obj.id && Boolean(o.ui2d || o.isSprite2d))
                      : modeObjects.filter((o) => o.id !== obj.id)
                    ).map((o) => ({
                      value: o.id,
                      label: o.name,
                      hint: o.ui2d ? UI2D_KIND_LABELS[o.ui2d.kind] : o.isSprite2d ? 'Sprite 2D' : KIND_LABELS[o.kind],
                    })),
                  ]}
                />
              </Field>
              {!is2d && !isHudTarget && obj.kind !== 'armature' && (() => {
                const armList = project.objects.filter((o) => o.kind === 'armature' && o.armature?.bones.length);
                if (!armList.length) return null;
                const boundArm = armList.find((a) => a.id === obj.boneAttachment?.armatureId) ?? armList[0];
                const armBones = boundArm?.armature?.bones ?? [];
                return (
                  <>
                    <Field label="Osso (Socket)">
                      <SelectField
                        value={obj.boneAttachment ? `${obj.boneAttachment.armatureId}:${obj.boneAttachment.boneId}` : ''}
                        onChange={(v) => {
                          if (!v) {
                            detachFromBone(obj.id);
                          } else {
                            const [aId, bId] = v.split(':');
                            attachToBone(obj.id, aId, bId);
                          }
                        }}
                        options={[
                          { value: '', label: 'Desacoplado' },
                          ...armList.flatMap((arm) =>
                            (arm.armature?.bones ?? []).map((b) => ({
                              value: `${arm.id}:${b.id}`,
                              label: armList.length > 1 ? `${arm.name} › ${boneLabel(b.name)}` : boneLabel(b.name),
                            })),
                          ),
                        ]}
                      />
                    </Field>
                    {obj.boneAttachment && (
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn small"
                          style={{ flex: 1 }}
                          onClick={() => detachFromBone(obj.id)}
                        >
                          <PrismIcons.LinkSlash size={11} /> Desacoplar do osso
                        </button>
                      </div>
                    )}
                    {!obj.boneAttachment && armBones.length > 0 && (
                      <div className="inspector-subtle-note">
                        Vincule este item a um osso para que acompanhe animações e poses sem desmontar o modelo.
                      </div>
                    )}
                  </>
                );
              })()}
              {!isHudTarget && (
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn small"
                    style={{ flex: 1 }}
                    title="Duplica este objeto e toda a hierarquia filha/acessórios"
                    onClick={() => duplicateHierarchy([obj.id])}
                  >
                    <PrismIcons.CopyPlus size={11} /> Duplicar Hierarquia
                  </button>
                  <button
                    type="button"
                    className="btn small danger"
                    title="Remove apenas este nó e promove os filhos"
                    onClick={() => deleteObjectKeepChildren(obj.id)}
                  >
                    <PrismIcons.Trash size={11} /> Só este
                  </button>
                </div>
              )}
            </Section>

            {isHudTarget && hasNativeUi2d ? (
              <Section title="Transformação 2D (HUD)">
                <Field label="Rotação Z (°)">
                  <NumberField
                    value={deg(obj.transform.rotation[2])}
                    step={1}
                    precision={1}
                    onChange={(v) => setT({ rotation: [0, 0, rad(v)] })}
                  />
                </Field>
                <div className="pro-two-col">
                  <Field label="Escala X">
                    <NumberField
                      value={obj.transform.scale[0]}
                      step={0.05}
                      min={0.05}
                      onChange={(v) => setT({ scale: [Math.max(0.05, v), obj.transform.scale[1], 1] })}
                    />
                  </Field>
                  <Field label="Escala Y">
                    <NumberField
                      value={obj.transform.scale[1]}
                      step={0.05}
                      min={0.05}
                      onChange={(v) => setT({ scale: [obj.transform.scale[0], Math.max(0.05, v), 1] })}
                    />
                  </Field>
                </div>
              </Section>
            ) : is2d || isHudTarget ? (
              <Section title="Transformação 2D" right={<KeyBtn path="position" />}>
                <div className="pro-two-col">
                  <Field label="Posição X">
                    <NumberField
                      value={obj.transform.position[0]}
                      step={0.05}
                      onChange={(v) => setT({ position: [v, obj.transform.position[1], obj.transform.position[2]] })}
                    />
                  </Field>
                  <Field label="Posição Y">
                    <NumberField
                      value={obj.transform.position[1]}
                      step={0.05}
                      onChange={(v) => setT({ position: [obj.transform.position[0], v, obj.transform.position[2]] })}
                    />
                  </Field>
                </div>
                <Field label="Rotação Z (°)">
                  <NumberField
                    value={deg(obj.transform.rotation[2])}
                    step={1}
                    precision={1}
                    onChange={(v) => setT({ rotation: [0, 0, rad(v)] })}
                  />
                </Field>
                <div className="pro-two-col">
                  <Field label="Escala X">
                    <NumberField
                      value={obj.transform.scale[0]}
                      step={0.05}
                      onChange={(v) => setT({ scale: [v, obj.transform.scale[1], obj.transform.scale[2]] })}
                    />
                  </Field>
                  <Field label="Escala Y">
                    <NumberField
                      value={obj.transform.scale[1]}
                      step={0.05}
                      onChange={(v) => setT({ scale: [obj.transform.scale[0], v, obj.transform.scale[2]] })}
                    />
                  </Field>
                </div>
              </Section>
            ) : (
              <Section title="Transform" right={<KeyBtn path="position" />}>
                <Field label="Posição"><Vec3Field value={obj.transform.position} step={0.05} onChange={(v) => setT({ position: v })} /></Field>
                <Field label="Rotação"><Vec3Field value={[deg(obj.transform.rotation[0]), deg(obj.transform.rotation[1]), deg(obj.transform.rotation[2])]} step={1} precision={1} onChange={(v) => setT({ rotation: [rad(v[0]), rad(v[1]), rad(v[2])] })} /></Field>
                <Field label="Escala">
                  <div className="inspector-scale-row">
                    <Vec3Field
                      value={obj.transform.scale}
                      step={0.01}
                      minDecimals={1}
                      onChange={(v) => {
                        if (!scaleLocked) {
                          setT({ scale: v });
                          return;
                        }
                        const prev = obj.transform.scale;
                        const changedIdx = [0, 1, 2].find((i) => Math.abs(v[i] - prev[i]) > 1e-6);
                        if (changedIdx === undefined) {
                          setT({ scale: v });
                          return;
                        }
                        const ratio = prev[changedIdx] !== 0 ? v[changedIdx] / prev[changedIdx] : 1;
                        const next: Vec3 = [
                          changedIdx === 0 ? v[0] : (prev[0] !== 0 ? prev[0] * ratio : v[changedIdx]),
                          changedIdx === 1 ? v[1] : (prev[1] !== 0 ? prev[1] * ratio : v[changedIdx]),
                          changedIdx === 2 ? v[2] : (prev[2] !== 0 ? prev[2] * ratio : v[changedIdx]),
                        ];
                        setT({ scale: next });
                      }}
                    />
                    <button
                      type="button"
                      className={`inspector-scale-lock${scaleLocked ? ' active' : ''}`}
                      title={scaleLocked ? 'Escala proporcional ativada' : 'Escala livre por eixo'}
                      aria-pressed={scaleLocked}
                      onClick={() => setScaleLocked((l) => !l)}
                    >
                      {scaleLocked ? <PrismIcons.Link size={11} /> : <PrismIcons.LinkSlash size={11} />}
                    </button>
                  </div>
                </Field>
                {obj.kind !== 'light' && obj.kind !== 'camera' && (() => {
                  let dims: Vec3 | null = null;
                  if (obj.kind === 'terrain' && obj.terrain) {
                    dims = [
                      Math.abs(obj.terrain.width * obj.transform.scale[0]),
                      Math.abs(obj.terrain.maxHeight * obj.transform.scale[1]),
                      Math.abs(obj.terrain.depth * obj.transform.scale[2]),
                    ];
                  } else {
                    const sub = collectObjectSubtree(project.objects, obj.id);
                    const wb = computeObjectsWorldBounds(sub);
                    if (wb.hasGeometry) dims = wb.size;
                  }
                  if (!dims) return null;
                  return (
                    <div className="row between" style={{ fontSize: 10.5, color: 'var(--muted)', paddingTop: 2 }}>
                      <span>Dimensões (m)</span>
                      <b style={{ color: 'var(--text)' }}>{formatDimensionsMeters(dims)}</b>
                    </div>
                  );
                })()}
              </Section>
            )}

            <Section title="Visibility">
              <div className="inspector-vis-row">
                <span className="inspector-vis-label">Visible</span>
                <div className="inspector-vis-control">
                  <Toggle on={obj.visible} onChange={() => toggleVisible(obj.id)} label="Visible" />
                  <span className="inspector-vis-state">{obj.visible ? 'Ativado' : 'Oculto'}</span>
                </div>
              </div>
            </Section>

            {!is2d && !isHudTarget && (
              <Section title="Pivô, Origem &amp; Cursor 3D" defaultOpen={false}>
                <Field label="Cursor 3D">
                  <Vec3Field value={cursor3d} step={0.05} onChange={(v) => setCursor3d(v)} />
                </Field>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="btn tiny" style={{ flex: 1 }} onClick={() => snapCursorToSelection()}>
                    <PrismIcons.Target size={11} /> Trazer p/ Seleção
                  </button>
                  <button type="button" className="btn tiny" style={{ flex: 1 }} onClick={() => setCursor3d([0, 0, 0])}>
                    Zerar Cursor
                  </button>
                </div>
                {obj.kind === 'mesh' && obj.mesh && (
                  <>
                    <div className="inspector-subtle-note">Definir origem da malha (preserva posição no mundo):</div>
                    <div className="inspector-origin-grid">
                      <button type="button" className="btn tiny" onClick={() => setObjectOrigin(obj.id, 'geometryCenter')}>Centro Geom.</button>
                      <button type="button" className="btn tiny" onClick={() => setObjectOrigin(obj.id, 'boundsCenter')}>Centro Caixa</button>
                      <button type="button" className="btn tiny" onClick={() => setObjectOrigin(obj.id, 'bottom')}>Base / Chão</button>
                      <button type="button" className="btn tiny" onClick={() => setObjectOrigin(obj.id, 'cursor')}>Cursor 3D</button>
                      <button type="button" className="btn tiny" onClick={() => setObjectOrigin(obj.id, 'world')}>Origem Mundo</button>
                    </div>
                    <div className="inspector-subtle-note">Aplicar transformações à geometria:</div>
                    <div className="row" style={{ gap: 5 }}>
                      <button type="button" className="btn tiny" style={{ flex: 1 }} onClick={() => applyObjectTransform(obj.id, { rotation: true })}>Aplicar Rot.</button>
                      <button type="button" className="btn tiny" style={{ flex: 1 }} onClick={() => applyObjectTransform(obj.id, { scale: true })}>Aplicar Escala</button>
                      <button type="button" className="btn tiny" style={{ flex: 1 }} onClick={() => applyObjectTransform(obj.id, { rotation: true, scale: true })}>Tudo</button>
                    </div>
                  </>
                )}
              </Section>
            )}

            {!is2d && !isHudTarget && (() => {
              const armId = obj.kind === 'armature' ? obj.id : obj.skin?.armatureId ?? obj.boneAttachment?.armatureId ?? null;
              const rootOwner = armId ? project.objects.find((o) => o.id === armId) ?? obj : obj;
              const related = project.objects.filter(
                (o) =>
                  o.id !== rootOwner.id
                  && (o.parentId === rootOwner.id || o.skin?.armatureId === rootOwner.id || o.boneAttachment?.armatureId === rootOwner.id),
              );
              if (obj.kind !== 'armature' && !obj.skin && !obj.boneAttachment && related.length === 0) return null;
              const rootArm = rootOwner.kind === 'armature' ? rootOwner.armature : null;
              return (
                <Section
                  title="Componentes do Personagem"
                  right={
                    <button
                      type="button"
                      className="btn tiny"
                      title="Adicionar acessório ou roupa pela PRISM Asset Store"
                      onClick={() => {
                        setSelection([rootOwner.id]);
                        openAssetStore({ category: 'models', targetMode: 'bone' });
                      }}
                    >
                      <PrismIcons.Plus size={10} /> Acessório
                    </button>
                  }
                >
                  <div className="inspector-comp-list">
                    <div
                      className={`inspector-comp-row${obj.id === rootOwner.id ? ' active' : ''}`}
                      onClick={() => setSelection([rootOwner.id])}
                    >
                      <ObjectGlyph
                        kind={rootOwner.kind}
                        godotClassName={rootOwner.godotNode?.className}
                        isSprite2d={rootOwner.isSprite2d}
                        isUi2d={Boolean(rootOwner.ui2d)}
                        ui2dKind={rootOwner.ui2d?.kind}
                        lightType={rootOwner.light?.type}
                        size={14}
                      />
                      <span className="comp-name">{rootOwner.name}</span>
                      <span className="comp-tag">Raiz</span>
                    </div>
                    {related.map((part) => {
                      const boneName = part.boneAttachment
                        ? rootArm?.bones.find((b) => b.id === part.boneAttachment!.boneId)?.name
                        : null;
                      return (
                        <div
                          key={part.id}
                          className={`inspector-comp-row${obj.id === part.id ? ' active' : ''}`}
                          onClick={() => setSelection([part.id])}
                        >
                          <ObjectGlyph
                            kind={part.kind}
                            godotClassName={part.godotNode?.className}
                            isSprite2d={part.isSprite2d}
                            isUi2d={Boolean(part.ui2d)}
                            ui2dKind={part.ui2d?.kind}
                            lightType={part.light?.type}
                            size={14}
                          />
                          <span className="comp-name" title={part.name}>{part.name}</span>
                          <span className="comp-tag">
                            {boneName ? boneLabel(boneName) : part.skin ? 'Skinned' : KIND_LABELS[part.kind]}
                          </span>
                          <button
                            type="button"
                            className={`mini${!part.visible ? ' is-off' : ''}`}
                            title={part.visible ? 'Ocultar componente' : 'Mostrar componente'}
                            onClick={(e) => { e.stopPropagation(); toggleVisible(part.id); }}
                          >
                            {part.visible ? <PrismIcons.Eye size={11} /> : <PrismIcons.EyeSlash size={11} />}
                          </button>
                          {part.kind === 'mesh' && (
                            <button
                              type="button"
                              className="mini"
                              title="Substituir este componente preservando rig/posição"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelection([part.id]);
                                openAssetStore({ category: 'models', targetMode: 'replace' });
                              }}
                            >
                              <PrismIcons.Refresh size={11} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="mini danger-hover"
                            title="Remover componente sem desmontar o modelo"
                            onClick={(e) => { e.stopPropagation(); deleteObjectKeepChildren(part.id); }}
                          >
                            <PrismIcons.Trash size={11} />
                          </button>
                        </div>
                      );
                    })}
                    {related.length === 0 && (
                      <div className="inspector-subtle-note">
                        Nenhum componente acoplado ainda. Use “+ Acessório” ou arraste objetos sobre um osso na Hierarquia.
                      </div>
                    )}
                  </div>
                </Section>
              );
            })()}

            {!is2d && !isHudTarget && obj.kind === 'terrain' && (() => {
              const t = obj.terrain ?? createBlankTerrainData();
              return (
                <Section
                  title="Terreno (Heightmap)"
                  right={
                    <button type="button" className="btn tiny" onClick={() => flattenTerrain(obj.id)}>
                      <PrismIcons.Undo size={10} /> Aplainar
                    </button>
                  }
                >
                  <div className="pro-two-col">
                    <Field label="Largura (m)"><NumberField value={t.width} min={8} max={240} step={2} onChange={(v) => updateTerrain(obj.id, { width: Math.max(8, v) }, false)} /></Field>
                    <Field label="Comp. (m)"><NumberField value={t.depth} min={8} max={240} step={2} onChange={(v) => updateTerrain(obj.id, { depth: Math.max(8, v) }, false)} /></Field>
                  </div>
                  <div className="pro-two-col">
                    <Field label="Segmentos X"><NumberField value={t.segmentsX} min={8} max={128} step={8} precision={0} onChange={(v) => updateTerrain(obj.id, { segmentsX: Math.max(8, Math.min(128, Math.round(v))) }, false)} /></Field>
                    <Field label="Segmentos Z"><NumberField value={t.segmentsZ} min={8} max={128} step={8} precision={0} onChange={(v) => updateTerrain(obj.id, { segmentsZ: Math.max(8, Math.min(128, Math.round(v))) }, false)} /></Field>
                  </div>
                  <SliderField label="Altura Ref. PBR" value={t.maxHeight} min={1} max={32} step={0.5} onChange={(v) => updateTerrain(obj.id, { maxHeight: v })} />
                  <SliderField label="Nível Água" value={t.waterLevel} min={-4} max={8} step={0.1} onChange={(v) => updateTerrain(obj.id, { waterLevel: v })} />
                  <div className="inspector-subtle-note">Pincéis rápidos no centro do terreno:</div>
                  <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                    <button type="button" className="btn tiny" onClick={() => sculptTerrain(obj.id, obj.transform.position[0], obj.transform.position[2], 'raise', 5, 0.8)}>Elevar</button>
                    <button type="button" className="btn tiny" onClick={() => sculptTerrain(obj.id, obj.transform.position[0], obj.transform.position[2], 'lower', 5, 0.8)}>Rebaixar</button>
                    <button type="button" className="btn tiny" onClick={() => sculptTerrain(obj.id, obj.transform.position[0], obj.transform.position[2], 'smooth', 6, 0.7)}>Suavizar</button>
                    <button type="button" className="btn tiny" onClick={() => sculptTerrain(obj.id, obj.transform.position[0], obj.transform.position[2], 'flatten', 6, 0.8)}>Aplainar</button>
                  </div>
                  <button type="button" className="btn small primary" style={{ width: '100%' }} onClick={enterTerrainMode}>
                    <PrismIcons.Terrain size={12} /> Abrir Editor de Terreno (Escultura & Pintura)
                  </button>
                </Section>
              );
            })()}

            {!isHudTarget && !obj.parentId && ['mesh', 'armature', 'empty', 'group', 'terrain'].includes(obj.kind) && (() => {
              const isFloor = obj.kind === 'terrain' || (obj.kind === 'mesh' && (obj.mesh?.primitive === 'plane' || obj.mesh?.primitive === 'grid'));
              const bodyType: PhysicsBodyType = obj.physics?.bodyType ?? (obj.physics?.isStatic ?? isFloor ? 'static' : 'dynamic');
              const isStatic = bodyType === 'static' || Boolean(obj.physics?.isStatic);
              const gravityOn = Boolean(obj.physics?.gravity && !isStatic);
              const rigidOn = Boolean(obj.physics?.enabled && !isStatic);
              const massVal = obj.physics?.mass ?? (isStatic ? 0 : 1);
              const gravityScaleVal = obj.physics?.gravityScale ?? 1;
              const restitutionVal = obj.physics?.restitution ?? 0.35;
              const frictionVal = obj.physics?.friction ?? 0.6;
              const lockRot = obj.physics?.lockRotation ?? (obj.kind === 'armature' || Boolean(obj.aiAgent?.enabled) || is2d);
              const cols: ColliderData[] = obj.physics?.colliders?.length
                ? obj.physics.colliders
                : (obj.physics?.collider ? [obj.physics.collider] : []);

              const polyPresets: Array<{ label: string; points: Array<[number, number]> }> = [
                { label: 'Retângulo', points: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] },
                { label: 'Triângulo', points: [[-0.5, -0.5], [0.5, -0.5], [0, 0.5]] },
                { label: 'Rampa Esq', points: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]] },
                { label: 'Rampa Dir', points: [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5]] },
                { label: 'Losango', points: [[0, -0.6], [0.55, 0], [0, 0.6], [-0.55, 0]] },
                {
                  label: 'Hexágono',
                  points: Array.from({ length: 6 }, (_, k) => {
                    const a = (k / 6) * Math.PI * 2;
                    return [Number((Math.cos(a) * 0.55).toFixed(2)), Number((Math.sin(a) * 0.55).toFixed(2))] as [number, number];
                  }),
                },
              ];

              const layerMaskGrid = (label: string, maskVal: number, onChangeMask: (next: number) => void) => (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>{label}</span>
                  <div style={{ display: 'flex', gap: 3 }}>
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((bitNum) => {
                      const bit = 1 << (bitNum - 1);
                      const active = (maskVal & bit) !== 0;
                      return (
                        <button
                          key={bitNum}
                          type="button"
                          onClick={() => onChangeMask(active ? (maskVal & ~bit) : (maskVal | bit))}
                          style={{
                            width: 19,
                            height: 19,
                            fontSize: 10,
                            borderRadius: 4,
                            border: '1px solid rgba(255,255,255,0.12)',
                            background: active ? 'rgba(56, 189, 248, 0.28)' : 'rgba(255,255,255,0.04)',
                            color: active ? '#e0f2fe' : 'var(--muted)',
                            cursor: 'pointer',
                            padding: 0,
                          }}
                          title={`${label} ${bitNum}`}
                        >
                          {bitNum}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );

              return (
                <Section title={is2d ? 'Física 2D & Colisores' : 'Física & Colisores'}>
                  <Field label="Tipo de Corpo">
                    <SelectField
                      value={bodyType}
                      onChange={(v) => {
                        const bt = v as PhysicsBodyType;
                        setObjectPhysics(obj.id, {
                          bodyType: bt,
                          isStatic: bt === 'static',
                          enabled: true,
                          gravity: bt === 'static' ? false : obj.physics?.gravity ?? (bt === 'dynamic'),
                        });
                      }}
                      options={[
                        { value: 'dynamic', label: 'Dynamic (RigidBody)' },
                        { value: 'kinematic', label: 'Kinematic (CharacterBody)' },
                        { value: 'static', label: 'Static (StaticBody)' },
                      ]}
                    />
                  </Field>
                  <ToggleRow
                    label="Física ativa"
                    hint="Colisões, impulsos e resposta física"
                    on={rigidOn}
                    onChange={(v) => setObjectPhysics(obj.id, { enabled: v })}
                  />
                  <ToggleRow
                    label={is2d ? 'Mostrar colisores na View 2D' : 'Mostrar colisores na View 3D'}
                    hint="Contornos de colisão no Editor e Runtime"
                    on={showColliders}
                    onChange={setShowColliders}
                  />
                  {!isStatic && (
                    <>
                      <ToggleRow
                        label="Gravidade"
                        hint="Cai até colidir com plataformas, chão ou terreno"
                        on={gravityOn}
                        onChange={(v) => setObjectPhysics(obj.id, { gravity: v, enabled: v ? true : obj.physics?.enabled })}
                      />
                      {gravityOn && (
                        <SliderField
                          label="Escala Gravidade"
                          value={gravityScaleVal}
                          min={0}
                          max={4}
                          step={0.05}
                          onChange={(v) => setObjectPhysics(obj.id, { gravityScale: v }, true)}
                        />
                      )}
                      <ToggleRow
                        label="Travar rotação"
                        hint="Ideal para Player, NPCs e plataformas 2D"
                        on={lockRot}
                        onChange={(v) => setObjectPhysics(obj.id, { lockRotation: v })}
                      />
                      <SliderField
                        label="Massa"
                        value={Math.max(0.1, massVal)}
                        min={0.1}
                        max={50}
                        step={0.1}
                        onChange={(v) => setObjectPhysics(obj.id, { mass: v }, true)}
                      />
                      <SliderField
                        label="Restituição (Quique)"
                        value={restitutionVal}
                        min={0}
                        max={1}
                        step={0.02}
                        onChange={(v) => setObjectPhysics(obj.id, { restitution: v }, true)}
                      />
                      <SliderField
                        label="Atrito"
                        value={frictionVal}
                        min={0}
                        max={1}
                        step={0.02}
                        onChange={(v) => setObjectPhysics(obj.id, { friction: v }, true)}
                      />
                    </>
                  )}

                  {obj.kind !== 'terrain' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        <button
                          type="button"
                          className="btn tiny"
                          onClick={() => addObjectCollider(obj.id, is2d ? 'CollisionShape2D' : 'CollisionShape3D', 'box')}
                        >
                          <PrismIcons.Plus size={10} /> {is2d ? 'Box2D' : 'Box3D'}
                        </button>
                        <button
                          type="button"
                          className="btn tiny"
                          onClick={() => addObjectCollider(obj.id, is2d ? 'CollisionShape2D' : 'CollisionShape3D', 'sphere')}
                        >
                          <PrismIcons.Plus size={10} /> {is2d ? 'Circle2D' : 'Sphere3D'}
                        </button>
                        <button
                          type="button"
                          className="btn tiny"
                          onClick={() => addObjectCollider(obj.id, is2d ? 'CollisionShape2D' : 'CollisionShape3D', 'capsule')}
                        >
                          <PrismIcons.Plus size={10} /> Capsule
                        </button>
                        {!is2d && (
                          <button
                            type="button"
                            className="btn tiny"
                            onClick={() => addObjectCollider(obj.id, 'CollisionShape3D', 'cylinder')}
                          >
                            <PrismIcons.Plus size={10} /> Cylinder3D
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn tiny"
                          onClick={() => addObjectCollider(obj.id, is2d ? 'CollisionPolygon2D' : 'CollisionPolygon', 'polygon')}
                        >
                          <PrismIcons.Plus size={10} /> Polygon
                        </button>
                        <button
                          type="button"
                          className="btn tiny"
                          onClick={() => addObjectCollider(obj.id, is2d ? 'CollisionShape2D' : 'CollisionShape3D', 'segment')}
                        >
                          <PrismIcons.Plus size={10} /> {is2d ? 'Segment2D' : 'Ray3D'}
                        </button>
                        {!is2d && obj.kind === 'mesh' && (
                          <button
                            type="button"
                            className="btn tiny"
                            onClick={() => addObjectCollider(obj.id, 'CollisionShape3D', 'trimesh')}
                          >
                            <PrismIcons.Plus size={10} /> Trimesh
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn tiny"
                          onClick={() => addObjectCollider(obj.id, is2d ? 'CollisionShape2D' : 'CollisionShape3D', 'plane')}
                        >
                          <PrismIcons.Plus size={10} /> Boundary
                        </button>
                      </div>

                      {cols.length === 0 && (
                        <div className="inspector-subtle-note">
                          Nenhum colisor configurado. Adicione um colisor manualmente acima.
                        </div>
                      )}

                      {(() => {
                        const childColliders = collectObjectSubtree(project.objects, obj.id).filter((sub) => {
                          if (sub.id === obj.id) return false;
                          const subCols = sub.physics?.colliders?.length
                            ? sub.physics.colliders
                            : (sub.physics?.collider ? [sub.physics.collider] : []);
                          return subCols.length > 0 || sub.kind === 'terrain';
                        });
                        if (childColliders.length === 0) return null;
                        return (
                          <div
                            style={{
                              border: '1px solid rgba(20, 216, 180, 0.25)',
                              borderRadius: 8,
                              padding: 6,
                              background: 'rgba(20, 216, 180, 0.04)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 4,
                              maxHeight: 156,
                              overflowY: 'auto',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 2 }}>
                              <span style={{ fontSize: 10, fontWeight: 600, color: '#14d8b4' }}>
                                Colisores das partes ({childColliders.length})
                              </span>
                            </div>
                            {childColliders.map((sub) => {
                              const subCol = sub.physics?.colliders?.[0] ?? sub.physics?.collider;
                              const subColId = subCol?.id ?? (sub.kind === 'terrain' ? 'terrain_col' : 'col_0');
                              const subStatic = sub.kind === 'terrain' || sub.physics?.isStatic || sub.physics?.bodyType === 'static';
                              const dotColor = subCol?.isTrigger ? '#f59e0b' : subStatic ? '#14d8b4' : '#00b4ff';
                              return (
                                <button
                                  key={sub.id}
                                  type="button"
                                  onClick={() => {
                                    setSelection([sub.id]);
                                    setSelectedCollider({ objectId: sub.id, colliderId: subColId });
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 6,
                                    padding: '4px 6px',
                                    borderRadius: 5,
                                    border: '1px solid rgba(255,255,255,0.08)',
                                    background: 'rgba(255,255,255,0.03)',
                                    color: 'inherit',
                                    fontSize: 10.5,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                  }}
                                  title={`Selecionar e editar colisor de "${sub.name}"`}
                                >
                                  <span style={{ width: 7, height: 7, borderRadius: 2, background: dotColor, flexShrink: 0 }} />
                                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {sub.name}
                                  </span>
                                  <span style={{ fontSize: 9.5, color: 'var(--muted)', textTransform: 'uppercase' }}>
                                    {subCol?.shape ?? (sub.kind === 'terrain' ? 'terrain' : 'box')}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        );
                      })()}

                      {cols.map((col, idx) => {
                        const colKey = col.id ?? idx;
                        const colIdStr = String(col.id ?? `col_${idx}`);
                        const isColSelected = selectedCollider?.objectId === obj.id && selectedCollider?.colliderId === colIdStr;
                        const compKind: ColliderComponentKind = col.componentKind ?? (col.shape === 'polygon' ? 'CollisionPolygon' : 'CollisionShape');
                        const isPoly = col.shape === 'polygon';
                        const colEnabled = col.enabled !== false;
                        const colCenter: Vec3 = col.center ?? [0, obj.kind === 'armature' ? 0.85 : 0, 0];
                        const colRotDeg: Vec3 = [
                          deg(col.rotation?.[0] ?? 0),
                          deg(col.rotation?.[1] ?? 0),
                          deg(col.rotation?.[2] ?? 0),
                        ];
                        const colSize: Vec3 = col.size ?? [1, 1, 1];
                        const pts: Array<[number, number]> = col.points?.length
                          ? col.points
                          : [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];

                        return (
                          <div
                            key={String(colKey)}
                            onClick={() => setSelectedCollider({ objectId: obj.id, colliderId: colIdStr })}
                            style={{
                              border: isColSelected
                                ? '1px solid rgba(250, 204, 21, 0.78)'
                                : '1px solid rgba(255,255,255,0.09)',
                              borderRadius: 8,
                              padding: 8,
                              background: isColSelected
                                ? 'rgba(250, 204, 21, 0.08)'
                                : 'rgba(255,255,255,0.025)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 6,
                              cursor: 'pointer',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: 600,
                                  color: isColSelected ? '#facc15' : col.isTrigger ? '#f59e0b' : (isPoly || isStatic) ? '#14d8b4' : '#00b4ff',
                                  flex: 1,
                                }}
                              >
                                {col.name || `${compKind} #${idx + 1}`}
                              </span>
                              <button
                                type="button"
                                className={`mini${!colEnabled ? ' is-off' : ''}`}
                                title={colEnabled ? 'Desativar colisor' : 'Ativar colisor'}
                                onClick={() => updateObjectCollider(obj.id, colKey, { enabled: !colEnabled })}
                              >
                                {colEnabled ? <PrismIcons.Eye size={11} /> : <PrismIcons.EyeSlash size={11} />}
                              </button>
                              <button
                                type="button"
                                className="mini danger-hover"
                                title="Remover colisor"
                                onClick={() => removeObjectCollider(obj.id, colKey)}
                              >
                                <PrismIcons.Trash size={11} />
                              </button>
                            </div>

                            <Field label="Formato">
                              <SelectField
                                value={col.shape ?? 'box'}
                                onChange={(v) => {
                                  const nextShape = v as ColliderShape;
                                  const patch: Partial<ColliderData> = {
                                    shape: nextShape,
                                    componentKind: nextShape === 'polygon' ? 'CollisionPolygon' : 'CollisionShape',
                                  };
                                  if (nextShape === 'polygon' && !col.points?.length) {
                                    patch.points = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
                                    patch.extrudeDepth = 1;
                                  }
                                  if (nextShape === 'segment' && !col.segmentEnd) {
                                    patch.segmentEnd = [0, -1, 0];
                                  }
                                  updateObjectCollider(obj.id, colKey, patch);
                                }}
                                options={[
                                  { value: 'box', label: is2d ? 'RectangleShape2D (Box)' : 'BoxShape3D (Caixa)' },
                                  { value: 'sphere', label: is2d ? 'CircleShape2D (Círculo)' : 'SphereShape3D (Esfera)' },
                                  { value: 'capsule', label: is2d ? 'CapsuleShape2D (Cápsula)' : 'CapsuleShape3D (Cápsula)' },
                                  { value: 'cylinder', label: 'CylinderShape3D (Cilindro)' },
                                  { value: 'segment', label: is2d ? 'SegmentShape2D (Segmento)' : 'SeparationRayShape3D (Raio)' },
                                  { value: 'convex', label: 'ConvexPolygonShape3D (Convexo)' },
                                  { value: 'trimesh', label: 'ConcavePolygonShape3D (Trimesh)' },
                                  { value: 'polygon', label: is2d ? 'CollisionPolygon2D' : 'CollisionPolygon (Extrudado)' },
                                  { value: 'plane', label: is2d ? 'WorldBoundaryShape2D' : 'WorldBoundaryShape3D (Plano)' },
                                  { value: 'auto', label: 'Automático (Bounds)' },
                                ]}
                              />
                            </Field>

                            <ToggleRow
                              label="Sensor (Trigger)"
                              hint="Dispara eventos Enter/Exit sem bloquear"
                              on={Boolean(col.isTrigger)}
                              onChange={(v) => updateObjectCollider(obj.id, colKey, { isTrigger: v })}
                            />

                            <ToggleRow
                              label="Plataforma One-Way"
                              hint="Permite atravessar por baixo e pousar por cima"
                              on={Boolean(col.oneWay)}
                              onChange={(v) => updateObjectCollider(obj.id, colKey, { oneWay: v })}
                            />

                            <Field label="Offset" col>
                              <Vec3Field
                                value={colCenter}
                                step={0.05}
                                onChange={(v) => updateObjectCollider(obj.id, colKey, { center: v }, true)}
                              />
                            </Field>

                            <Field label="Rotação (°)" col>
                              <Vec3Field
                                value={colRotDeg}
                                step={1}
                                precision={1}
                                onChange={(v) => updateObjectCollider(obj.id, colKey, { rotation: [rad(v[0]), rad(v[1]), rad(v[2])] }, true)}
                              />
                            </Field>

                            {(col.shape === 'box' || col.shape === 'auto' || col.shape === 'plane' || col.shape === 'convex') && (
                              <Field label="Tamanho" col>
                                <Vec3Field
                                  value={colSize}
                                  step={0.05}
                                  onChange={(v) => updateObjectCollider(obj.id, colKey, {
                                    size: [Math.max(0.001, v[0]), Math.max(0.001, v[1]), Math.max(0.001, v[2])],
                                  }, true)}
                                />
                              </Field>
                            )}

                            {col.shape === 'segment' && (
                              <Field label="Fim do segmento" col>
                                <Vec3Field
                                  value={col.segmentEnd ?? [0, -1, 0]}
                                  step={0.05}
                                  onChange={(v) => updateObjectCollider(obj.id, colKey, { segmentEnd: v }, true)}
                                />
                              </Field>
                            )}

                            {col.shape === 'trimesh' && (
                              <div className="inspector-subtle-note">
                                Colisão real gerada diretamente dos triângulos da malha ({obj.kind === 'mesh' ? 'ativa' : 'selecione uma malha'}).
                              </div>
                            )}

                            {col.shape === 'sphere' && (
                              <Field label="Raio">
                                <NumberField
                                  value={col.radius ?? 0.5}
                                  min={0.001}
                                  step={0.05}
                                  onChange={(v) => updateObjectCollider(obj.id, colKey, { radius: Math.max(0.001, v) }, true)}
                                />
                              </Field>
                            )}

                            {(col.shape === 'capsule' || col.shape === 'cylinder') && (
                              <>
                                <Field label="Raio">
                                  <NumberField
                                    value={col.radius ?? 0.35}
                                    min={0.001}
                                    step={0.05}
                                    onChange={(v) => updateObjectCollider(obj.id, colKey, { radius: Math.max(0.001, v) }, true)}
                                  />
                                </Field>
                                <Field label="Altura">
                                  <NumberField
                                    value={col.height ?? 1.7}
                                    min={0.002}
                                    step={0.05}
                                    onChange={(v) => updateObjectCollider(obj.id, colKey, { height: Math.max(0.002, v) }, true)}
                                  />
                                </Field>
                              </>
                            )}

                            {isPoly && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                  {polyPresets.map((pr) => (
                                    <button
                                      key={pr.label}
                                      type="button"
                                      className="btn tiny"
                                      onClick={() => updateObjectCollider(obj.id, colKey, { points: pr.points.map(([x, y]) => [x, y]) })}
                                    >
                                      {pr.label}
                                    </button>
                                  ))}
                                </div>
                                {!is2d && (
                                  <Field label="Profundidade Z">
                                    <NumberField
                                      value={col.extrudeDepth ?? 1}
                                      min={0.001}
                                      step={0.05}
                                      onChange={(v) => updateObjectCollider(obj.id, colKey, { extrudeDepth: Math.max(0.001, v) }, true)}
                                    />
                                  </Field>
                                )}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                  <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>Vértices ({pts.length})</span>
                                  <button
                                    type="button"
                                    className="btn tiny"
                                    onClick={() => {
                                      const last = pts[pts.length - 1] ?? [0, 0];
                                      const first = pts[0] ?? [0, 0];
                                      const mid: [number, number] = [
                                        Number(((last[0] + first[0]) * 0.5).toFixed(2)),
                                        Number(((last[1] + first[1]) * 0.5 + 0.2).toFixed(2)),
                                      ];
                                      updateObjectCollider(obj.id, colKey, { points: [...pts, mid] });
                                    }}
                                  >
                                    <PrismIcons.Plus size={10} /> Vértice
                                  </button>
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 160, overflowY: 'auto' }}>
                                  {pts.map((pt, pIdx) => (
                                    <div key={pIdx} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                      <span style={{ fontSize: 10, color: 'var(--muted)', width: 16 }}>#{pIdx + 1}</span>
                                      <NumberField
                                        value={pt[0]}
                                        step={0.05}
                                        precision={2}
                                        onChange={(vx) => {
                                          const next = pts.map((p, k) => (k === pIdx ? [vx, p[1]] as [number, number] : p));
                                          updateObjectCollider(obj.id, colKey, { points: next }, true);
                                        }}
                                      />
                                      <NumberField
                                        value={pt[1]}
                                        step={0.05}
                                        precision={2}
                                        onChange={(vy) => {
                                          const next = pts.map((p, k) => (k === pIdx ? [p[0], vy] as [number, number] : p));
                                          updateObjectCollider(obj.id, colKey, { points: next }, true);
                                        }}
                                      />
                                      <button
                                        type="button"
                                        className="mini danger-hover"
                                        disabled={pts.length <= 3}
                                        title="Remover vértice"
                                        onClick={() => {
                                          if (pts.length <= 3) return;
                                          updateObjectCollider(obj.id, colKey, { points: pts.filter((_, k) => k !== pIdx) });
                                        }}
                                      >
                                        <PrismIcons.Trash size={10} />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {layerMaskGrid('Layer', col.collisionLayer ?? 1, (v) => updateObjectCollider(obj.id, colKey, { collisionLayer: v }))}
                            {layerMaskGrid('Mask', col.collisionMask ?? 1, (v) => updateObjectCollider(obj.id, colKey, { collisionMask: v }))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Section>
              );
            })()}

            {obj.kind === 'mesh' && obj.mesh && obj.isSprite2d && (
              <Section title="Sprite 2D">
                <Field label="Material">
                  <SelectField
                    value={obj.mesh.materialId ?? ''}
                    onChange={(v) => assignMaterial(obj.id, v)}
                    options={project.materials.map((m) => ({ value: m.id, label: m.name, swatch: m.color }))}
                  />
                </Field>
                <div className="inspector-subtle-note">
                  Sprite 2D ativo no plano XY. Edite cor e transparência na aba Material.
                </div>
              </Section>
            )}

            {!is2d && !isHudTarget && obj.kind === 'mesh' && obj.mesh && !obj.isSprite2d && (() => {
              const meshBounds = computeMeshBounds(obj.mesh);
              const triCount = obj.mesh.faces.reduce((acc, f) => acc + Math.max(0, f.length - 2), 0);
              const partMat = obj.mesh!.materialId
                ? (project.materials.find((m) => m.id === obj.mesh!.materialId) ?? null)
                : null;
              const sharedUsers = partMat
                ? project.objects.filter((o) => o.kind === 'mesh' && o.mesh?.materialId === partMat.id).length
                : 0;
              const isShared = sharedUsers > 1;
              return (
              <>
                <Section title="Malha & Geometria">
                  <div className="inspector-stat-pair">
                    <div className="inspector-stat">
                      <span>Vértices</span>
                      <b>{Math.round(obj.mesh.positions.length / 3).toLocaleString('pt-BR')}</b>
                    </div>
                    <div className="inspector-stat">
                      <span>Faces / Triâng.</span>
                      <b>{obj.mesh.faces.length} / {triCount}</b>
                    </div>
                  </div>
                  <div className="row between" style={{ fontSize: 10.5, color: 'var(--muted)' }}>
                    <span>Dimensões: {meshBounds.size.map((n) => n.toFixed(2)).join(' × ')} m</span>
                    <span>{obj.mesh.uvs?.length ? 'UV OK' : 'Sem UV'}{obj.skin ? ' · Skinned' : ''}</span>
                  </div>
                  <Field label="Material">
                    <SelectField
                      value={obj.mesh.materialId ?? ''}
                      onChange={(v) => { if (v) assignMaterial(obj.id, v); }}
                      options={[
                        ...(!obj.mesh.materialId ? [{ value: '', label: 'Padrão (sem vínculo)' }] : []),
                        ...project.materials.map((m) => ({ value: m.id, label: m.name, swatch: m.color })),
                      ]}
                    />
                  </Field>
                  <div className="row" style={{ gap: 6 }}>
                    <button className="btn small" style={{ flex: 1 }} onClick={() => { setMode('edit'); setWorkspace('model'); }}>Editar malha</button>
                    <button className="btn small" style={{ flex: 1 }} title="Substituir geometria pela PRISM Asset Store" onClick={() => openAssetStore({ category: 'models', targetMode: 'replace' })}>
                      <PrismIcons.Refresh size={11} /> Trocar
                    </button>
                  </div>
                  <div className="inspector-origin-grid">
                    <button type="button" className="btn tiny" onClick={() => recalculateObjectNormals(obj.id, false)}>Recalc. Normais</button>
                    <button type="button" className="btn tiny" onClick={() => recalculateObjectNormals(obj.id, true)}><PrismIcons.FlipHorizontal size={10} /> Inverter</button>
                    <button type="button" className="btn tiny" onClick={() => generateObjectUvs(obj.id, 'box')}><PrismIcons.LayoutGrid3 size={10} /> UV Caixa</button>
                    <button type="button" className="btn tiny" onClick={() => generateObjectUvs(obj.id, 'normalize')}>Normalizar UV</button>
                    <button type="button" className="btn tiny" onClick={() => separateSelectedGeometry('loose')}><PrismIcons.Scissors size={10} /> Separar Partes</button>
                  </div>
                </Section>

                {partMat && (
                  <Section
                    title="Texturização da Parte (Isolada)"
                    right={
                      isShared ? (
                        <button
                          type="button"
                          className="btn tiny"
                          title={`Clonar material exclusivamente para "${obj.name}"`}
                          onClick={() => {
                            isolateObjectMaterial(obj.id);
                            notify(`Material isolado para "${obj.name}".`, { variant: 'success' });
                          }}
                        >
                          Isolar ({sharedUsers})
                        </button>
                      ) : (
                        <span className="badge mono">Exclusivo</span>
                      )
                    }
                  >
                    <input
                      ref={partTexFileRef}
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file || !obj) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          const dataUrl = String(reader.result);
                          const img = new Image();
                          img.onload = () => {
                            applyTextureToObjectPart(obj.id, partTexSlotRef.current, file.name, dataUrl, img.naturalWidth || 512, img.naturalHeight || 512);
                            notify(`Textura aplicada exclusivamente em "${obj.name}".`, { variant: 'success' });
                          };
                          img.src = dataUrl;
                        };
                        reader.readAsDataURL(file);
                        e.target.value = '';
                      }}
                    />
                    <div className="inspector-subtle-note">
                      Qualquer edição abaixo isola automaticamente o material de “{obj.name}”, sem alterar outras partes do modelo.
                    </div>
                    <Field label="Cor base">
                      <ColorField value={partMat.color} onChange={(v) => setObjectPartMaterial(obj.id, { color: v }, true)} />
                    </Field>
                    <SliderField label="Rugosidade" value={partMat.roughness} min={0} max={1} step={0.01} onChange={(v) => setObjectPartMaterial(obj.id, { roughness: v }, true)} />
                    <SliderField label="Metalicidade" value={partMat.metallic} min={0} max={1} step={0.01} onChange={(v) => setObjectPartMaterial(obj.id, { metallic: v }, true)} />
                    {([
                      { key: 'textureId', label: 'Cor Base' },
                      { key: 'normalTextureId', label: 'Normal' },
                      { key: 'roughnessTextureId', label: 'Rugosidade' },
                      { key: 'metalnessTextureId', label: 'Metalicidade' },
                      { key: 'aoTextureId', label: 'AO' },
                      { key: 'bumpTextureId', label: 'Bump' },
                      { key: 'emissiveTextureId', label: 'Emissivo' },
                    ] as const).map((slot) => (
                      <Field key={slot.key} label={slot.label}>
                        <div className="row" style={{ gap: 4 }}>
                          <SelectField
                            style={{ flex: 1, minWidth: 0 }}
                            value={partMat[slot.key] ?? ''}
                            onChange={(v) => setObjectPartMaterial(obj.id, { [slot.key]: v || null })}
                            options={[{ value: '', label: 'Nenhuma' }, ...project.textures.map((t) => ({ value: t.id, label: t.name }))]}
                          />
                          <button
                            type="button"
                            className="btn tiny icon"
                            title={`Aplicar imagem em ${slot.label} apenas nesta parte`}
                            onClick={() => {
                              partTexSlotRef.current = slot.key;
                              partTexFileRef.current?.click();
                            }}
                          >
                            <PrismIcons.Upload size={11} />
                          </button>
                        </div>
                      </Field>
                    ))}
                  </Section>
                )}

                {!partMat && (
                  <Section title="Material da Parte">
                    <div className="inspector-subtle-note">
                      Esta malha ainda não possui material próprio vinculado.
                    </div>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        isolateObjectMaterial(obj.id);
                        notify(`Material próprio criado para "${obj.name}".`, { variant: 'success' });
                      }}
                    >
                      Criar material próprio
                    </button>
                  </Section>
                )}

                <Section
                  title="Modificadores"
                  right={
                    <div className="row" style={{ gap: 4 }}>
                      {(obj.modifiers ?? []).length > 0 && (
                        <button
                          type="button"
                          className="btn tiny"
                          title="Aplicar todos os modificadores ativos à malha base"
                          onClick={() => applyAllModifiers(obj.id)}
                        >
                          <PrismIcons.Check size={10} /> Aplicar Tudo
                        </button>
                      )}
                      <SelectField
                        size="xs"
                        align="right"
                        style={{ width: 102 }}
                        value=""
                        placeholder="Adicionar…"
                        onChange={(v) => { if (v) addMod(v as ModifierData['type']); }}
                        options={modifierOptions}
                      />
                    </div>
                  }
                >
                  {(obj.modifiers ?? []).length === 0 ? (
                    <div className="inspector-subtle-note">
                      Nenhum modificador ativo. A pilha é avaliada de cima para baixo.
                    </div>
                  ) : (
                    <div className="mod-stack">
                      {(obj.modifiers ?? []).map((mod) => (
                        <div className={`mod-card${!mod.enabled ? ' disabled' : ''}`} key={mod.id}>
                          <div className="mod-head">
                            <Toggle
                              on={mod.enabled}
                              label={`Ativar ${MODIFIER_LABELS[mod.type]}`}
                              onChange={(v) => updateModifier(obj.id, mod.id, { enabled: v })}
                            />
                            <span className="mod-title">{MODIFIER_LABELS[mod.type]}</span>
                            <button type="button" className="mini" title="Aplicar modificador na malha" onClick={() => applyModifier(obj.id, mod.id)}><PrismIcons.Check size={12} /></button>
                            <button type="button" className="mini" title="Subir" onClick={() => moveModifier(obj.id, mod.id, -1)}><PrismIcons.ChevronUp size={12} /></button>
                            <button type="button" className="mini" title="Descer" onClick={() => moveModifier(obj.id, mod.id, 1)}><PrismIcons.ChevronDown size={12} /></button>
                            <button type="button" className="mini danger-hover" title="Remover" onClick={() => removeModifier(obj.id, mod.id)}><PrismIcons.Trash size={12} /></button>
                          </div>
                          <div className="mod-body">{modifierParams(mod)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </Section>

                {obj.skin && (
                  <Section title="Armadura vinculada">
                    <div className="row between">
                      <span className="muted">Esqueleto</span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-2)' }}>
                        {project.objects.find((o) => o.id === obj.skin!.armatureId)?.name ?? '—'}
                      </span>
                    </div>
                    <button className="btn small" onClick={() => {
                      const arm = project.objects.find((o) => o.id === obj.skin!.armatureId);
                      if (arm) { useStudio.getState().setSelection([arm.id]); setWorkspace('rig'); }
                    }}>Selecionar armadura e posar</button>
                  </Section>
                )}
                {obj.skin && (
                  <Section title="Animação facial" defaultOpen={false}>
                    <div className="inspector-subtle-note">
                      Pesos de expressão aplicados à malha. Podem ser animados.
                    </div>
                    {EXPRESSION_LABELS.map((e) => (
                      <div className="inspector-expr-row" key={e.key}>
                        <div className="row between">
                          <span style={{ fontSize: 11, color: 'var(--text-2)' }}>{e.label}</span>
                          <button type="button" className="key-diamond-btn" title="Keyframe de expressão" onClick={() => keyframeObject(obj.id, [`expression.${e.key}`])}><PrismIcons.Diamond size={9} /></button>
                        </div>
                        <SliderField value={obj.expressions?.[e.key] ?? 0} min={0} max={1} step={0.01}
                          onChange={(v) => setExpression(obj.id, e.key, v)} />
                      </div>
                    ))}
                  </Section>
                )}

                {(() => {
                  const ms = normalizeObjectMotionStyle(obj.motionStyle);
                  return (
                    <Section title="Movimento & 2D/3D" defaultOpen={false}>
                      <Field label="Passo de frames">
                        <NumberField
                          value={ms.frameStep}
                          min={0}
                          max={12}
                          step={1}
                          precision={0}
                          onChange={(v) => updateObjectMotionStyle(obj.id, { frameStep: Math.max(0, Math.min(12, Math.round(v))) }, false)}
                        />
                      </Field>
                      <div className="inspector-subtle-note">0 = herda o passo global do projeto.</div>
                      <SliderField
                        label="Achatamento 2D (Z)"
                        value={ms.flattenZ}
                        min={0}
                        max={1}
                        step={0.01}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { flattenZ: v })}
                      />
                      <SliderField
                        label="Squash / Stretch"
                        value={ms.squash}
                        min={-0.8}
                        max={0.8}
                        step={0.01}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { squash: v })}
                      />
                      <SliderField
                        label="Arrasto (Smear)"
                        value={ms.smearAmount}
                        min={0}
                        max={1.5}
                        step={0.01}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { smearAmount: v })}
                      />
                      <SliderField
                        label="Ângulo do arrasto"
                        value={ms.smearAngle}
                        min={-180}
                        max={180}
                        step={1}
                        format={(v) => `${Math.round(v)}°`}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { smearAngle: v })}
                      />
                      <SliderField
                        label="Tremor (Boil)"
                        value={ms.boilAmount}
                        min={0}
                        max={0.06}
                        step={0.001}
                        format={(v) => v.toFixed(3)}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { boilAmount: v })}
                      />
                      <SliderField
                        label="Taxa de tremor (FPS)"
                        value={ms.boilRate}
                        min={1}
                        max={24}
                        step={1}
                        format={(v) => `${Math.round(v)} fps`}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { boilRate: Math.round(v) })}
                      />
                    </Section>
                  );
                })()}
              </>
              );
            })()}

            {obj.kind === 'light' && obj.light && (() => {
              const ld = normalizeLightData(obj.light);
              const patchLight = (patch: Partial<typeof ld>, coalesce = false) => {
                const merged = normalizeLightData({ ...ld, ...patch });
                if (patch.useTemperature === true && patch.color === undefined) {
                  merged.color = kelvinToHex(merged.temperature ?? 5600);
                }
                if (patch.temperature !== undefined && merged.useTemperature && patch.color === undefined) {
                  merged.color = kelvinToHex(patch.temperature);
                }
                updateObject(obj.id, { light: merged }, coalesce);
              };
              const isAimed = ld.type === 'directional' || ld.type === 'spot' || ld.type === 'area';
              const activeCam = project.objects.find((o) => o.id === project.activeCameraId && o.kind === 'camera');
              return (
                <>
                  <Section title="Iluminação" right={<KeyBtn path="light.intensity" title="Keyframe intensidade" />}>
                    <Field label="Tipo">
                      <SelectField
                        value={ld.type}
                        onChange={(v) => {
                          const nextType = v as typeof ld.type;
                          patchLight({
                            type: nextType,
                            castShadow: nextType !== 'ambient' && nextType !== 'area',
                            distance: nextType === 'point' || nextType === 'spot' ? Math.max(8, ld.distance || 18) : 0,
                          });
                        }}
                        options={[
                          { value: 'point', label: 'Pontual (Point)' },
                          { value: 'directional', label: 'Direcional (Sol)' },
                          { value: 'spot', label: 'Spot (Foco)' },
                          { value: 'area', label: 'Área (Softbox)' },
                          { value: 'ambient', label: 'Ambiente / Rebote' },
                        ]}
                      />
                    </Field>

                    <div className="row between" style={{ gap: 6, flexWrap: 'wrap' }}>
                      {LIGHT_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className="btn tiny"
                          onClick={() => patchLight(preset.patch)}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="row between" style={{ alignItems: 'center' }}>
                      <span className="muted" style={{ fontSize: 11 }}>Intensidade</span>
                      <KeyBtn path="light.intensity" title="Keyframe intensidade" />
                    </div>
                    <SliderField
                      value={ld.intensity}
                      min={0}
                      max={ld.type === 'directional' ? 15 : ld.type === 'ambient' ? 5 : 60}
                      step={0.1}
                      onChange={(v) => patchLight({ intensity: v }, true)}
                    />

                    <ToggleRow
                      label="Usar temperatura (Kelvin)"
                      on={Boolean(ld.useTemperature)}
                      onChange={(v) => patchLight({ useTemperature: v })}
                    />

                    {ld.useTemperature ? (
                      <>
                        <div className="row between" style={{ alignItems: 'center' }}>
                          <span className="muted" style={{ fontSize: 11 }}>Temperatura de cor</span>
                          <KeyBtn path="light.temperature" title="Keyframe temperatura" />
                        </div>
                        <SliderField
                          value={ld.temperature ?? 5600}
                          min={1800}
                          max={12000}
                          step={50}
                          format={(v) => `${Math.round(v)} K`}
                          onChange={(v) => patchLight({ temperature: Math.round(v) }, true)}
                        />
                        <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                          {TEMPERATURE_PRESETS.map((tp) => (
                            <button
                              key={tp.kelvin}
                              type="button"
                              className={`btn tiny${Math.abs((ld.temperature ?? 5600) - tp.kelvin) < 150 ? ' active' : ''}`}
                              onClick={() => patchLight({ temperature: tp.kelvin, useTemperature: true })}
                            >
                              {tp.kelvin}K
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <Field label="Cor">
                        <div className="row between" style={{ gap: 6, alignItems: 'center' }}>
                          <ColorField value={ld.color} onChange={(v) => patchLight({ color: v }, true)} />
                          <KeyBtn path="light.color" title="Keyframe cor" />
                        </div>
                      </Field>
                    )}

                    {ld.type === 'ambient' && (
                      <Field label="Cor de rebote (solo)">
                        <ColorField value={ld.groundColor ?? ld.color} onChange={(v) => patchLight({ groundColor: v }, true)} />
                      </Field>
                    )}

                    {(ld.type === 'point' || ld.type === 'spot') && (
                      <>
                        <div className="row between" style={{ alignItems: 'center' }}>
                          <span className="muted" style={{ fontSize: 11 }}>Alcance (0 = infinito)</span>
                          <KeyBtn path="light.distance" title="Keyframe alcance" />
                        </div>
                        <SliderField
                          value={ld.distance}
                          min={0}
                          max={60}
                          step={0.5}
                          format={(v) => (v <= 0 ? 'Infinito' : `${v.toFixed(1)} m`)}
                          onChange={(v) => patchLight({ distance: v }, true)}
                        />
                        <SliderField
                          label="Decaimento"
                          value={ld.decay}
                          min={0}
                          max={3}
                          step={0.1}
                          onChange={(v) => patchLight({ decay: v }, true)}
                        />
                      </>
                    )}

                    {ld.type === 'spot' && (
                      <>
                        <div className="row between" style={{ alignItems: 'center' }}>
                          <span className="muted" style={{ fontSize: 11 }}>Ângulo do cone</span>
                          <KeyBtn path="light.angle" title="Keyframe ângulo" />
                        </div>
                        <SliderField
                          value={deg(ld.angle)}
                          min={5}
                          max={88}
                          step={1}
                          format={(v) => `${Math.round(v)}°`}
                          onChange={(v) => patchLight({ angle: rad(v) }, true)}
                        />
                        <div className="row between" style={{ alignItems: 'center' }}>
                          <span className="muted" style={{ fontSize: 11 }}>Suavidade (Penumbra)</span>
                          <KeyBtn path="light.penumbra" title="Keyframe penumbra" />
                        </div>
                        <SliderField
                          value={ld.penumbra}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(v) => patchLight({ penumbra: v }, true)}
                        />
                      </>
                    )}

                    {ld.type === 'area' && (
                      <>
                        <SliderField
                          label="Largura"
                          value={ld.width}
                          min={0.2}
                          max={16}
                          step={0.1}
                          format={(v) => `${v.toFixed(1)} m`}
                          onChange={(v) => patchLight({ width: v }, true)}
                        />
                        <SliderField
                          label="Altura"
                          value={ld.height}
                          min={0.2}
                          max={16}
                          step={0.1}
                          format={(v) => `${v.toFixed(1)} m`}
                          onChange={(v) => patchLight({ height: v }, true)}
                        />
                      </>
                    )}

                    {isAimed && (
                      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <button type="button" className="btn small" style={{ flex: 1 }} onClick={() => aimLightAt(obj.id, [0, 0.8, 0])}>
                          Apontar p/ centro
                        </button>
                        <button type="button" className="btn small" style={{ flex: 1 }} onClick={() => aimLightAt(obj.id, [obj.transform.position[0], obj.transform.position[1] - 5, obj.transform.position[2]])}>
                          Apontar p/ baixo
                        </button>
                        {activeCam && (
                          <button type="button" className="btn small" style={{ width: '100%' }} onClick={() => aimLightAt(obj.id, activeCam.transform.position)}>
                            Apontar p/ câmera ativa
                          </button>
                        )}
                      </div>
                    )}

                    <ToggleRow
                      label="Gizmo de alcance e direção"
                      on={ld.showGizmo !== false}
                      onChange={(v) => patchLight({ showGizmo: v })}
                    />
                  </Section>

                  {ld.type !== 'ambient' && ld.type !== 'area' && (
                    <Section title="Sombras em tempo real">
                      <ToggleRow
                        label="Projetar sombras"
                        on={ld.castShadow}
                        onChange={(v) => patchLight({ castShadow: v })}
                      />
                      {ld.castShadow && (
                        <>
                          <SliderField
                            label="Suavidade da sombra"
                            value={ld.shadowRadius ?? 2.5}
                            min={0}
                            max={12}
                            step={0.25}
                            onChange={(v) => patchLight({ shadowRadius: v }, true)}
                          />
                          <Field label="Resolução do mapa">
                            <SelectField
                              value={String(ld.shadowMapSize ?? (ld.type === 'directional' ? 4096 : 2048))}
                              onChange={(v) => patchLight({ shadowMapSize: Number(v) as 512 | 1024 | 2048 | 4096 })}
                              options={[
                                { value: '512', label: '512 px (rápido)' },
                                { value: '1024', label: '1024 px (padrão)' },
                                { value: '2048', label: '2048 px (alta precisão)' },
                                { value: '4096', label: '4096 px (4K ultra)' },
                              ]}
                            />
                          </Field>
                          {ld.type === 'directional' && (
                            <SliderField
                              label="Área de cobertura"
                              value={ld.shadowRange ?? 16}
                              min={4}
                              max={60}
                              step={1}
                              format={(v) => `${Math.round(v)} m`}
                              onChange={(v) => patchLight({ shadowRange: v }, true)}
                            />
                          )}
                          <SliderField
                            label="Bias anti-artefato"
                            value={(ld.shadowBias ?? -0.0004) * 10000}
                            min={-25}
                            max={0}
                            step={0.5}
                            format={(v) => (v / 10000).toFixed(5)}
                            onChange={(v) => patchLight({ shadowBias: v / 10000 }, true)}
                          />
                        </>
                      )}
                    </Section>
                  )}
                </>
              );
            })()}

            {obj.kind === 'camera' && obj.camera && (() => {
              const c = obj.camera!;
              const patchCam = (patch: Partial<typeof c>) =>
                updateObject(obj.id, { camera: { ...c, ...patch } }, true);
              const available2D = !is2d ? getAvailable2DScenes(project) : [];
              const linkedHud = !is2d ? resolveHudScene(project) : null;
              return (
                <>
                  <Section title={is2d ? 'Câmera 2D' : 'Câmera 3D'} defaultOpen>
                    {!is2d && (
                      <Field label="Projeção">
                        <SelectField
                          value={c.projection}
                          onChange={(v) => patchCam({ projection: v as 'perspective' | 'orthographic' })}
                          options={[
                            { value: 'perspective', label: 'Perspective (Perspectiva)' },
                            { value: 'orthographic', label: 'Orthogonal (Ortográfica)' },
                          ]}
                        />
                      </Field>
                    )}
                    {!is2d && c.projection === 'perspective' ? (
                      <SliderField
                        label="FOV"
                        value={c.fov}
                        min={5}
                        max={120}
                        step={0.5}
                        format={(v) => `${v.toFixed(1)}°`}
                        onChange={(v) => patchCam({ fov: v })}
                      />
                    ) : (
                      <SliderField
                        label={is2d ? 'Zoom / Área Ortográfica' : 'Tamanho ortográfico'}
                        value={c.orthoSize}
                        min={0.2}
                        max={120}
                        step={0.1}
                        onChange={(v) => patchCam({ orthoSize: v })}
                      />
                    )}
                    <Field label="Near Clipping">
                      <NumberField
                        value={c.near}
                        step={0.01}
                        min={0.001}
                        precision={3}
                        onChange={(v) => patchCam({ near: Math.max(0.001, v) })}
                      />
                    </Field>
                    <Field label="Far Clipping">
                      <NumberField
                        value={c.far}
                        step={10}
                        min={1}
                        precision={0}
                        onChange={(v) => patchCam({ far: Math.max(1, v) })}
                      />
                    </Field>
                    <div className="row" style={{ gap: 6, marginTop: 4 }}>
                      <button
                        type="button"
                        className="btn small"
                        style={{ flex: 1 }}
                        onClick={() => useStudio.getState().setActiveCamera(obj.id)}
                      >
                        {project.activeCameraId === obj.id ? 'Câmera Ativa' : 'Ativar'}
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        style={{ flex: 1 }}
                        onClick={() => setTab('camera')}
                      >
                        <PrismIcons.Camera size={12} /> Avançado
                      </button>
                    </div>
                  </Section>

                  {!is2d && (
                    <Section title="Overlay 2D sobre Câmera" defaultOpen={false}>
                      <ToggleRow
                        label="Exibir elementos 2D sobre esta câmera"
                        on={project.hudEnabled !== false}
                        onChange={(v) => useStudio.getState().setHudEnabled(v)}
                      />
                      <Field label="Cena 2D vinculada">
                        <SelectField
                          value={linkedHud?.id ?? ''}
                          onChange={(v) => useStudio.getState().setHudScene(v || null)}
                          options={[
                            { value: '', label: 'Nenhuma cena 2D vinculada' },
                            ...available2D.map((sc) => ({ value: sc.id, label: sc.name })),
                          ]}
                        />
                      </Field>
                      <button
                        type="button"
                        className="btn small primary"
                        style={{ width: '100%' }}
                        onClick={() => {
                          useStudio.getState().setActiveCamera(obj.id);
                          setCameraView(true);
                          useStudio.getState().setHudEnabled(true);
                        }}
                      >
                        Ver pela Câmera
                      </button>
                    </Section>
                  )}
                </>
              );
            })()}

            {obj.kind === 'armature' && armature && (
              <>
                <Section title="Esqueleto" right={<button className="btn tiny" onClick={() => resetPose(obj.id)}>Redefinir</button>}>
                  <div className="bone-tree">
                    {bones.map((b) => (
                      <div key={b.id} className={`bone-row${selection.boneId === b.id ? ' selected' : ''}`}
                        style={{ paddingLeft: 6 + boneDepth(b.parentId) * 10 }}
                        onClick={() => setBone(b.id)}>
                        <span className="dot" />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{boneLabel(b.name)}</span>
                      </div>
                    ))}
                  </div>
                  {selectedBone && (
                    <div className="bone-inspector-box">
                      <div className="row between" style={{ marginBottom: 6 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text)' }}>{boneLabel(selectedBone.name)}</span>
                        <button className="btn tiny" onClick={() => keyframeBone(obj.id, selectedBone.id)}><PrismIcons.Diamond size={9} /> Keyframe</button>
                      </div>
                      <Vec3Field
                        value={[deg(armature.pose[selectedBone.id]?.[0] ?? 0), deg(armature.pose[selectedBone.id]?.[1] ?? 0), deg(armature.pose[selectedBone.id]?.[2] ?? 0)]}
                        step={1} precision={1}
                        onChange={(v) => setBonePose(obj.id, selectedBone.id, [rad(v[0]), rad(v[1]), rad(v[2])], true)} />
                      <div className="row" style={{ marginTop: 7 }}>
                        <button className="btn small" style={{ flex: 1 }} onClick={() => setBonePose(obj.id, selectedBone.id, [0, 0, 0], false)}>Zerar osso</button>
                      </div>
                    </div>
                  )}
                </Section>

                <Section title="Mãos e dedos" defaultOpen>
                  <div className="vp-modes" style={{ marginBottom: 6 }}>
                    <button className={handSide === 'L' ? 'active' : ''} style={{ flex: 1 }} onClick={() => setHandSide('L')}>Esquerda</button>
                    <button className={handSide === 'R' ? 'active' : ''} style={{ flex: 1 }} onClick={() => setHandSide('R')}>Direita</button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                    {Object.keys(HAND_POSES).map((p) => (
                      <button key={p} className="btn small" onClick={() => applyPreset(p)} style={{ textTransform: 'capitalize' }}>{p}</button>
                    ))}
                  </div>
                  <div className="inspector-subtle-note" style={{ marginTop: 4 }}>
                    As poses escrevem rotações nos 15 ossos de cada mão e podem ser keyframadas por osso.
                  </div>
                </Section>

                {(() => {
                  const avatar = ensureHumanoidAvatar(armature);
                  const rig = armature.rigging ?? createDefaultAnimationRigging(armature);
                  const ctrl = armature.animator ?? createDefaultAnimatorController(project.actions[0]?.id ?? null);
                  return (
                    <Section
                      title="Mecanim (Avatar · IK · Animator)"
                      defaultOpen
                      right={
                        <span className={`mecanim-badge ${avatar.validated ? 'ok' : 'warn'}`}>
                          {avatar.validated ? 'Humanoid OK' : 'Mapear'}
                        </span>
                      }
                    >
                      <div className="mecanim-meta-row" style={{ marginBottom: 4 }}>
                        <span>Perfil: <b>{avatar.profileName}</b></span>
                        <span>IK: <b>{rig.twoBoneIK.length} cadeias</b></span>
                      </div>
                      <ToggleRow
                        label="Animation Rigging & IK"
                        on={rig.enabled}
                        onChange={(v) => setArmatureRigging(obj.id, { ...rig, enabled: v }, false)}
                      />
                      <ToggleRow
                        label="Foot Grounding IK (Solo)"
                        on={rig.footGrounding.enabled}
                        onChange={(v) => setArmatureRigging(obj.id, { ...rig, enabled: true, footGrounding: { ...rig.footGrounding, enabled: v } }, false)}
                      />
                      <ToggleRow
                        label="LookAt IK (Cabeça & Torso)"
                        on={rig.lookAt.enabled}
                        onChange={(v) => setArmatureRigging(obj.id, { ...rig, enabled: true, lookAt: { ...rig.lookAt, enabled: v } }, false)}
                      />
                      <ToggleRow
                        label="Root Motion"
                        on={rig.rootMotion.enabled}
                        onChange={(v) => setArmatureRigging(obj.id, { ...rig, rootMotion: { ...rig.rootMotion, enabled: v } }, false)}
                      />
                      <ToggleRow
                        label="Animator Controller (FSM/Blend)"
                        on={ctrl.enabled}
                        onChange={(v) => setArmatureAnimator(obj.id, { ...ctrl, enabled: v }, false)}
                      />
                      <div className="row" style={{ gap: 6, marginTop: 6 }}>
                        <button type="button" className="btn small" style={{ flex: 1 }} onClick={() => autoBuildArmatureAvatar(obj.id)}>
                          Auto-Mapear
                        </button>
                        <button type="button" className="btn primary small" style={{ flex: 1 }} onClick={() => setBottomTab('anim')}>
                          Abrir no Mecanim
                        </button>
                      </div>
                    </Section>
                  );
                })()}

                <Section
                  title="Acessórios Acoplados"
                  right={
                    <button type="button" className="btn tiny" onClick={() => openAssetStore({ category: 'models', targetMode: 'bone' })}>
                      <PrismIcons.Boxes3 size={10} /> Asset Store
                    </button>
                  }
                >
                  {(() => {
                    const attached = project.objects.filter((o) => o.boneAttachment?.armatureId === obj.id);
                    if (!attached.length) {
                      return (
                        <div className="inspector-subtle-note">
                          Nenhum acessório acoplado aos ossos. Abra a PRISM Asset Store para acoplar acessórios ou modelos ao esqueleto.
                        </div>
                      );
                    }
                    return (
                      <div className="inspector-comp-list">
                        {attached.map((acc) => {
                          const bone = bones.find((b) => b.id === acc.boneAttachment?.boneId);
                          return (
                            <div key={acc.id} className="inspector-comp-row" onClick={() => setSelection([acc.id])}>
                              <ObjectGlyph kind={acc.kind} size={12} />
                              <span className="comp-name">{acc.name}</span>
                              <span className="comp-tag">{bone ? boneLabel(bone.name) : 'Osso'}</span>
                              <button
                                type="button"
                                className="mini"
                                title="Desacoplar do osso"
                                onClick={(e) => { e.stopPropagation(); detachFromBone(acc.id); }}
                              >
                                <PrismIcons.LinkSlash size={11} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </Section>
              </>
            )}

            {obj.kind === 'particles' && obj.particles && (
              <Section title="Sistema de partículas">
                <SliderField label="Quantidade" value={obj.particles.count} min={10} max={8000} step={10} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, count: Math.round(v) } }, true)} />
                <SliderField label="Vida" value={obj.particles.lifetime} min={0.2} max={12} step={0.1} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, lifetime: v } }, true)} />
                <SliderField label="Emissão /s" value={obj.particles.rate} min={0} max={2000} step={10} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, rate: v } }, true)} />
                <SliderField label="Velocidade" value={obj.particles.speed} min={0} max={10} step={0.05} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, speed: v } }, true)} />
                <SliderField label="Dispersão" value={obj.particles.spread} min={0} max={2} step={0.01} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, spread: v } }, true)} />
                <SliderField label="Gravidade" value={obj.particles.gravity} min={-5} max={20} step={0.1} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, gravity: v } }, true)} />
                <SliderField label="Tamanho" value={obj.particles.size} min={0.005} max={0.4} step={0.005} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, size: v } }, true)} />
                <SliderField label="Tamanho final" value={obj.particles.sizeEnd} min={0} max={0.4} step={0.005} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, sizeEnd: v } }, true)} />
                <Field label="Emissor">
                  <SelectField
                    value={obj.particles.emitter}
                    onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, emitter: v as any } })}
                    options={[
                      { value: 'point', label: 'Ponto' },
                      { value: 'sphere', label: 'Esfera' },
                      { value: 'box', label: 'Caixa' },
                      { value: 'disc', label: 'Disco' },
                    ]}
                  />
                </Field>
                <Field label="Raio"><NumberField value={obj.particles.radius} step={0.05} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, radius: v } }, true)} /></Field>
                <Field label="Cor inicial"><ColorField value={obj.particles.color} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, color: v } }, true)} /></Field>
                <Field label="Cor final"><ColorField value={obj.particles.colorEnd} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, colorEnd: v } }, true)} /></Field>
              </Section>
            )}

            {obj.kind === 'vfx' && obj.vfx && (
              <Section title="Efeito VFX (Cena Separada)">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="muted" style={{ fontSize: 11, lineHeight: 1.45 }}>
                    {obj.vfx.layers.length} camada(s) · {obj.vfx.bursts?.length ?? 0} burst(s) · {obj.vfx.tracks?.length ?? 0} trilha(s) de animação
                  </div>
                  <button
                    type="button"
                    className="btn primary small"
                    onClick={() => openVfxEditor({ kind: 'object', objectId: obj.id })}
                  >
                    <PrismIcons.Flame size={13} /> Abrir Cena VFX para Editar
                  </button>
                  <ToggleRow label="Reproduzindo" on={obj.vfx.playing !== false} onChange={(v) => updateObjectVfx(obj.id, { playing: v })} />
                  <ToggleRow label="Loop contínuo" on={obj.vfx.loop !== false} onChange={(v) => updateObjectVfx(obj.id, { loop: v })} />
                  <SliderField
                    label="Duração (s)"
                    value={obj.vfx.duration || 3}
                    min={0.2}
                    max={30}
                    step={0.1}
                    onChange={(v) => updateObjectVfx(obj.id, { duration: v }, true)}
                  />
                  <SliderField
                    label="Velocidade"
                    value={obj.vfx.playbackSpeed || 1}
                    min={0.1}
                    max={4}
                    step={0.1}
                    onChange={(v) => updateObjectVfx(obj.id, { playbackSpeed: v }, true)}
                  />
                </div>
              </Section>
            )}

            {obj.kind === 'cloth' && obj.cloth && (
              <Section title="Tecido">
                <SliderField label="Colunas" value={obj.cloth.cols} min={4} max={64} step={1} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, cols: Math.round(v) } })} />
                <SliderField label="Linhas" value={obj.cloth.rows} min={4} max={64} step={1} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, rows: Math.round(v) } })} />
                <Field label="Dimensões"><Vec3Field value={[obj.cloth.width, obj.cloth.height, 0]} step={0.05} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, width: Math.max(0.1, v[0]), height: Math.max(0.1, v[1]) } }, true)} /></Field>
                <SliderField label="Rigidez" value={obj.cloth.stiffness} min={0.1} max={1} step={0.01} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, stiffness: v } }, true)} />
                <SliderField label="Amortecimento" value={obj.cloth.damping} min={0} max={2} step={0.01} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, damping: v } }, true)} />
                <SliderField label="Gravidade" value={obj.cloth.gravity} min={0} max={25} step={0.1} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, gravity: v } }, true)} />
                <SliderField label="Vento" value={obj.cloth.wind} min={0} max={4} step={0.01} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, wind: v } }, true)} />
                <ToggleRow label="Fixar topo" on={obj.cloth.pinTop} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, pinTop: v } })} />
                <ToggleRow label="Fixar cantos" on={obj.cloth.pinCorners} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, pinCorners: v } })} />
                <Field label="Cor"><ColorField value={obj.cloth.color} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, color: v } })} /></Field>
              </Section>
            )}

            {obj.kind === 'hair' && obj.hair && (
              <Section title="Cabelo">
                <SliderField label="Fios" value={obj.hair.strands} min={20} max={2000} step={10} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, strands: Math.round(v) } })} />
                <SliderField label="Segmentos" value={obj.hair.segments} min={3} max={24} step={1} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, segments: Math.round(v) } })} />
                <SliderField label="Comprimento" value={obj.hair.length} min={0.05} max={1.5} step={0.01} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, length: v } }, true)} />
                <SliderField label="Raio do couro" value={obj.hair.radius} min={0.02} max={0.4} step={0.005} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, radius: v } }, true)} />
                <SliderField label="Rigidez" value={obj.hair.stiffness} min={0.05} max={1} step={0.01} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, stiffness: v } }, true)} />
                <SliderField label="Gravidade" value={obj.hair.gravity} min={0} max={5} step={0.05} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, gravity: v } }, true)} />
                <SliderField label="Vento" value={obj.hair.wind} min={0} max={5} step={0.05} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, wind: v } }, true)} />
                <Field label="Cor"><ColorField value={obj.hair.color} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, color: v } })} /></Field>
              </Section>
            )}

            {obj.kind === 'empty' && (
              <Section title="Vazio">
                <div className="inspector-subtle-note">
                  Use vazios como controles de hierarquia. Objetos filhos herdam a transformação.
                </div>
              </Section>
            )}

            {!isHudTarget && !is2d && (obj.kind === 'armature' || obj.kind === 'mesh' || obj.kind === 'group' || obj.kind === 'empty') && (
              <ModelAnimationsInspectorSection objectId={obj.id} />
            )}

            {!isHudTarget && (obj.kind === 'armature' || obj.kind === 'mesh' || obj.kind === 'group' || obj.kind === 'empty' || Boolean(obj.character)) && (() => {
              const hasChar = Boolean(obj.character);
              const cfg = resolveCharacterConfig(obj.character);
              const actionOptions = [
                { value: '', label: '— Nenhuma —' },
                ...project.actions.map((a) => ({ value: a.id, label: a.name })),
              ];
              return (
                <Section title="Movimento do Personagem (Godot)" defaultOpen={hasChar || obj.kind === 'armature'}>
                  <div className="row between" style={{ marginBottom: 6 }}>
                    <span className="muted" style={{ fontSize: 11 }}>Controlador ativo (WASD / Controle)</span>
                    <button
                      type="button"
                      className={`switch${hasChar && cfg.enabled ? ' on' : ''}`}
                      aria-pressed={hasChar && cfg.enabled}
                      onClick={() => setObjectCharacter(obj.id, hasChar ? { enabled: !cfg.enabled } : { ...cfg, enabled: true }, false)}
                    />
                  </div>
                  {hasChar && cfg.enabled && (
                    <>
                      <Field label="Modo de controle">
                        <SelectField
                          size="sm"
                          value={cfg.controlMode}
                          onChange={(v) => setObjectCharacter(obj.id, { controlMode: v as 'camera_relative' | 'strafe_locked' | 'tank' }, false)}
                          options={[
                            { value: 'camera_relative', label: 'Relativo à Câmera (3ª Pessoa)' },
                            { value: 'strafe_locked', label: 'Strafe / Mira (Shooter)' },
                            { value: 'tank', label: 'Tanque (Gira com A/D)' },
                          ]}
                        />
                      </Field>
                      <SliderField label="Velocidade" value={cfg.moveSpeed} min={0.5} max={20} step={0.1} onChange={(v) => setObjectCharacter(obj.id, { moveSpeed: v })} />
                      <SliderField label="Mult. Corrida (Sprint)" value={cfg.sprintMultiplier} min={1} max={4} step={0.05} onChange={(v) => setObjectCharacter(obj.id, { sprintMultiplier: v })} />
                      <SliderField label="Mult. Agachar" value={cfg.crouchMultiplier} min={0.2} max={1} step={0.05} onChange={(v) => setObjectCharacter(obj.id, { crouchMultiplier: v })} />
                      <SliderField label="Força do Pulo" value={cfg.jumpForce} min={1} max={20} step={0.1} onChange={(v) => setObjectCharacter(obj.id, { jumpForce: v })} />
                      <SliderField label="Escala de Gravidade" value={cfg.gravityScale} min={0} max={4} step={0.05} onChange={(v) => setObjectCharacter(obj.id, { gravityScale: v })} />
                      <SliderField label="Aceleração" value={cfg.acceleration} min={1} max={40} step={0.5} onChange={(v) => setObjectCharacter(obj.id, { acceleration: v })} />
                      <SliderField label="Desaceleração" value={cfg.deceleration} min={1} max={40} step={0.5} onChange={(v) => setObjectCharacter(obj.id, { deceleration: v })} />
                      <SliderField label="Controle no ar" value={cfg.airControl} min={0} max={1} step={0.05} onChange={(v) => setObjectCharacter(obj.id, { airControl: v })} />
                      <SliderField label="Velocidade de rotação" value={cfg.rotationSpeed} min={1} max={30} step={0.5} onChange={(v) => setObjectCharacter(obj.id, { rotationSpeed: v })} />
                      <SliderField label="Sensib. Mouse / Câmera" value={cfg.mouseSensitivity} min={0.1} max={4} step={0.05} onChange={(v) => setObjectCharacter(obj.id, { mouseSensitivity: v })} />
                      <div className="row between">
                        <span style={{ fontSize: 11, color: 'var(--text-2)' }}>Inverter eixo Y (câmera)</span>
                        <button type="button" className={`switch${cfg.invertY ? ' on' : ''}`} onClick={() => setObjectCharacter(obj.id, { invertY: !cfg.invertY }, false)} />
                      </div>
                      <div className="row between">
                        <span style={{ fontSize: 11, color: 'var(--text-2)' }}>Rotacionar para movimento</span>
                        <button type="button" className={`switch${cfg.rotateToMovement ? ' on' : ''}`} onClick={() => setObjectCharacter(obj.id, { rotateToMovement: !cfg.rotateToMovement }, false)} />
                      </div>
                      <div className="row between">
                        <span style={{ fontSize: 11, color: 'var(--text-2)' }}>Aceitar controle (Gamepad)</span>
                        <button type="button" className={`switch${cfg.gamepadEnabled ? ' on' : ''}`} onClick={() => setObjectCharacter(obj.id, { gamepadEnabled: !cfg.gamepadEnabled }, false)} />
                      </div>
                      <div className="row between">
                        <span style={{ fontSize: 11, color: 'var(--text-2)' }}>Auto-animar estados</span>
                        <button type="button" className={`switch${cfg.autoAnimate ? ' on' : ''}`} onClick={() => setObjectCharacter(obj.id, { autoAnimate: !cfg.autoAnimate }, false)} />
                      </div>
                      {cfg.autoAnimate && (
                        <>
                          <Field label="Idle (Parado)">
                            <SelectField size="sm" value={cfg.idleActionId ?? ''} options={actionOptions} onChange={(v) => setObjectCharacter(obj.id, { idleActionId: v || null }, false)} />
                          </Field>
                          <Field label="Walk (Andar)">
                            <SelectField size="sm" value={cfg.walkActionId ?? ''} options={actionOptions} onChange={(v) => setObjectCharacter(obj.id, { walkActionId: v || null }, false)} />
                          </Field>
                          <Field label="Run (Correr)">
                            <SelectField size="sm" value={cfg.runActionId ?? ''} options={actionOptions} onChange={(v) => setObjectCharacter(obj.id, { runActionId: v || null }, false)} />
                          </Field>
                          <Field label="Jump (Pular)">
                            <SelectField size="sm" value={cfg.jumpActionId ?? ''} options={actionOptions} onChange={(v) => setObjectCharacter(obj.id, { jumpActionId: v || null }, false)} />
                          </Field>
                        </>
                      )}
                      <div className="row" style={{ gap: 6, marginTop: 4 }}>
                        <button type="button" className="btn small" style={{ flex: 1 }} onClick={() => { setPlayTargetId(obj.id); setPlayerMovementEnabled(true); }}>
                          Definir como Jogador
                        </button>
                        <button type="button" className="btn small ghost" onClick={() => useSettings.getState().openToTab('inputMap')}>
                          Input Map
                        </button>
                      </div>
                    </>
                  )}
                </Section>
              );
            })()}

            {!isHudTarget && (obj.kind === 'armature' || obj.kind === 'mesh' || obj.kind === 'group' || obj.kind === 'empty') && (
              <Section title="Jogador (Play Mode)" defaultOpen={playTargetId === obj.id || obj.kind === 'armature'}>
                <ToggleRow
                  label="Definir como Jogador Principal"
                  hint={playTargetId === obj.id ? 'Objeto alvo para câmera, pulo e controles' : 'Marque para usar como personagem jogável'}
                  on={playTargetId === obj.id}
                  onChange={(v) => setPlayTargetId(v ? obj.id : null)}
                />
                {playTargetId === obj.id && (
                  <ToggleRow
                    label={showKbd ? 'Controle integrado (WASD + Espaço)' : 'Controle integrado (Joystick + Toque)'}
                    hint="Move na cena sem precisar programar"
                    on={playerMovementEnabled}
                    onChange={(v) => setPlayerMovementEnabled(v)}
                  />
                )}
              </Section>
            )}

            {!is2d && !isHudTarget && ['mesh', 'armature', 'empty', 'group'].includes(obj.kind) && (() => {
              const ai = obj.aiAgent;
              return (
                <Section title="Agente IA (NavGrid &amp; FSM)" defaultOpen={Boolean(ai?.enabled)}>
                  <ToggleRow
                    label="Ativar Agente IA"
                    hint="Pathfinding A*, evasão de obstáculos e FSM"
                    on={Boolean(ai?.enabled)}
                    onChange={(v) => setObjectAI(obj.id, { enabled: v })}
                  />
                  {ai?.enabled && (
                    <>
                      <Field label="Estado Inicial">
                        <SelectField
                          value={ai.state}
                          onChange={(v) => setObjectAI(obj.id, { state: v as AIState })}
                          options={[
                            { value: 'idle', label: 'Ocioso (Idle)' },
                            { value: 'patrol', label: 'Patrulha (Waypoints)' },
                            { value: 'chase', label: 'Perseguir Alvo' },
                            { value: 'attack', label: 'Atacar Alvo' },
                            { value: 'flee', label: 'Fugir do Alvo' },
                          ]}
                        />
                      </Field>
                      <Field label="Alvo (Target)">
                        <SelectField
                          value={ai.targetObjectId ?? ''}
                          onChange={(v) => setObjectAI(obj.id, { targetObjectId: v || null })}
                          options={[
                            { value: '', label: 'Jogador / Nenhum' },
                            ...modeObjects.filter((o) => o.id !== obj.id).map((o) => ({ value: o.id, label: o.name })),
                          ]}
                        />
                      </Field>
                      <SliderField label="Velocidade" value={ai.speed} min={0.5} max={18} step={0.2} onChange={(v) => setObjectAI(obj.id, { speed: v }, true)} />
                      <SliderField label="Raio Detecção" value={ai.detectionRadius} min={1} max={40} step={0.5} onChange={(v) => setObjectAI(obj.id, { detectionRadius: v }, true)} />
                      <SliderField label="Raio Ataque" value={ai.attackRadius} min={0.5} max={10} step={0.2} onChange={(v) => setObjectAI(obj.id, { attackRadius: v }, true)} />
                      <ToggleRow label="Desviar obstáculos" on={ai.avoidObstacles} onChange={(v) => setObjectAI(obj.id, { avoidObstacles: v })} />
                      <ToggleRow label="Patrulha em loop" on={ai.patrolLoop} onChange={(v) => setObjectAI(obj.id, { patrolLoop: v })} />
                      <div className="row between" style={{ gap: 6, marginTop: 4 }}>
                        <span className="muted" style={{ fontSize: 10.5 }}>{ai.waypoints.length} ponto(s) de patrulha</span>
                        <div className="row" style={{ gap: 4 }}>
                          <button
                            type="button"
                            className="btn tiny"
                            onClick={() => setObjectAI(obj.id, { waypoints: [...ai.waypoints, [...obj.transform.position]] })}
                          >
                            <PrismIcons.FaceRobot size={10} /> + Ponto Atual
                          </button>
                          {ai.waypoints.length > 0 && (
                            <button
                              type="button"
                              className="btn tiny danger"
                              onClick={() => setObjectAI(obj.id, { waypoints: [] })}
                            >
                              Limpar
                            </button>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </Section>
              );
            })()}

            <Section title="Visual Scripting (Blueprint)" defaultOpen={Boolean(obj.blueprint)}>
              {obj.blueprint ? (
                <>
                  <div className="row between" style={{ gap: 6 }}>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {obj.blueprint.name}
                    </span>
                    <Toggle
                      on={obj.blueprint.enabled}
                      label="Ativar Blueprint"
                      onChange={(v) => updateObjectBlueprint(obj.id, (bp) => { bp.enabled = v; }, false)}
                    />
                  </div>
                  <div className="muted mono" style={{ fontSize: 10 }}>
                    {obj.blueprint.nodes.length} bloco(s) · {obj.blueprint.links.length} conexão(ões) · {obj.blueprint.variables.length} variável(eis)
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn small primary"
                      style={{ flex: 1 }}
                      onClick={() => openBlueprintEditor({ kind: 'object', objectId: obj.id })}
                    >
                      <PrismIcons.NodesRight size={12} /> Abrir Blueprint
                    </button>
                    <button
                      type="button"
                      className="btn small danger"
                      title="Remover Blueprint deste objeto"
                      onClick={() => removeObjectBlueprint(obj.id)}
                    >
                      <PrismIcons.Trash size={12} />
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="inspector-subtle-note">
                    Anexe um Blueprint visual com eventos, condições, variáveis e funções para controlar este objeto no Play Mode.
                  </div>
                  <button
                    type="button"
                    className="btn small primary"
                    style={{ width: '100%' }}
                    onClick={() => attachBlueprintToObject(obj.id)}
                  >
                    <PrismIcons.Plus size={12} /> Adicionar Blueprint
                  </button>
                </>
              )}
            </Section>

            <Section title="PRISM Script (PS)" defaultOpen={Boolean(obj.prismScripts?.length)}>
              {(() => {
                const attachedPaths = new Set(
                  (obj.prismScripts ?? []).map((s) =>
                    (s.filePath || s.name || '').replace(/\\/g, '/').toLowerCase(),
                  ),
                );
                const attachablePs = fsPsFiles.filter((p) => !attachedPaths.has(p.toLowerCase()));
                const activeDiskPick = attachablePs.includes(selectedDiskPsPath)
                  ? selectedDiskPsPath
                  : (attachablePs[0] ?? '');
                const validNewFolder = newPsFolder && fsFolders.includes(newPsFolder) ? newPsFolder : '';

                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {obj.prismScripts && obj.prismScripts.length > 0 ? (
                      obj.prismScripts.map((sc) => (
                        <div key={sc.id} className="ps-inspector-card">
                          <div className="row between" style={{ gap: 6 }}>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div
                                className="mono"
                                style={{
                                  fontSize: 11,
                                  color: 'var(--text)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {sc.name}
                              </div>
                              <div
                                className="mono"
                                style={{
                                  fontSize: 9.5,
                                  color: 'var(--dim)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title={`res://${sc.filePath || sc.name}`}
                              >
                                res://{sc.filePath || sc.name}
                              </div>
                            </div>
                            <Toggle
                              on={sc.enabled}
                              label="Ativar script PRISM Script"
                              onChange={(v) => updatePsScript({ kind: 'object', objectId: obj.id }, sc.id, { enabled: v }, false)}
                            />
                          </div>
                          <div className="row between" style={{ gap: 6, marginTop: 6 }}>
                            <SelectField
                              size="xs"
                              value={sc.runContext}
                              options={[
                                { value: 'client', label: 'CLIENT' },
                                { value: 'server', label: 'SERVER' },
                                { value: 'shared', label: 'SHARED' },
                              ]}
                              onChange={(v) =>
                                updatePsScript(
                                  { kind: 'object', objectId: obj.id },
                                  sc.id,
                                  { runContext: v as 'client' | 'server' | 'shared' },
                                  false,
                                )
                              }
                              title="Contexto de execução"
                            />
                            {sc.compileValid === false && (
                              <span
                                className="mono"
                                style={{ fontSize: 9.5, color: 'var(--danger)' }}
                                title={sc.compileError ?? 'Erro de compilação'}
                              >
                                Erro
                              </span>
                            )}
                            <div className="row" style={{ gap: 4, marginLeft: 'auto' }}>
                              <button
                                type="button"
                                className="btn tiny primary"
                                onClick={() => openPsEditor({ kind: 'object', objectId: obj.id, scriptId: sc.id })}
                              >
                                <PrismIcons.Code size={11} /> Editar
                              </button>
                              <button
                                type="button"
                                className="btn tiny"
                                title="Desanexar script deste objeto (mantém o arquivo .ps no disco)"
                                onClick={() => detachPsScript(obj.id, sc.id)}
                              >
                                <PrismIcons.LinkSlash size={11} />
                              </button>
                              <button
                                type="button"
                                className="btn tiny danger"
                                title="Excluir script PRISM Script do projeto e do disco"
                                onClick={() => deletePsScript({ kind: 'object', objectId: obj.id }, sc.id, true)}
                              >
                                <PrismIcons.Trash size={11} />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="inspector-subtle-note">
                        Anexe um arquivo .ps do sistema de arquivos ou crie um novo script diretamente para este objeto.
                      </div>
                    )}

                    {attachablePs.length > 0 && (
                      <div className="row" style={{ gap: 4, alignItems: 'center' }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <SelectField
                            size="xs"
                            searchable={attachablePs.length > 5}
                            value={activeDiskPick}
                            options={attachablePs.map((p) => ({ value: p, label: `res://${p}` }))}
                            onChange={setSelectedDiskPsPath}
                            placeholder="Selecionar .ps existente..."
                          />
                        </div>
                        <button
                          type="button"
                          className="btn tiny"
                          disabled={!activeDiskPick}
                          onClick={() => {
                            if (activeDiskPick) void attachDiskPsToObject(activeDiskPick, obj.id);
                          }}
                        >
                          <PrismIcons.Link size={11} /> Anexar
                        </button>
                      </div>
                    )}

                    <div className="row" style={{ gap: 4, alignItems: 'center' }}>
                      {fsFolders.length > 0 && (
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <SelectField
                            size="xs"
                            value={validNewFolder}
                            options={[
                              { value: '', label: 'res:// (Raiz)' },
                              ...fsFolders.map((f) => ({ value: f, label: `res://${f}` })),
                            ]}
                            onChange={setNewPsFolder}
                            title="Pasta de destino do novo script .ps"
                          />
                        </div>
                      )}
                      <button
                        type="button"
                        className="btn small primary"
                        style={{ flex: fsFolders.length > 0 ? undefined : 1 }}
                        onClick={() => addPsScript({ kind: 'object', objectId: obj.id }, { folder: validNewFolder })}
                      >
                        <PrismIcons.Plus size={12} /> Novo Script (.ps)
                      </button>
                    </div>
                  </div>
                );
              })()}
            </Section>
          </>
        ))}

        {tab === 'material' && (
          <>
            <Section title="Materiais" right={<button className="btn tiny" onClick={addMaterial}><PrismIcons.Plus size={10} /> Novo</button>}>
              <div className="material-list">
                {project.materials.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`material-row${material?.id === m.id ? ' active' : ''}`}
                    onClick={() => setActiveMaterial(m.id)}
                  >
                    <span className="material-row-swatch" style={{ background: m.color }} />
                    <span className="material-row-name">{m.name}</span>
                    {project.materials.length > 1 && (
                      <span
                        className="material-row-del"
                        role="button"
                        tabIndex={0}
                        title="Excluir material"
                        onClick={(e) => { e.stopPropagation(); deleteMaterial(m.id); }}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); deleteMaterial(m.id); } }}
                      >
                        <PrismIcons.Trash size={11} />
                      </span>
                    )}
                  </button>
                ))}
                {project.materials.length === 0 && <div className="inspector-subtle-note">Nenhum material.</div>}
              </div>
            </Section>

            {material && (
              <>
                <Section title="Propriedades PBR">
                  <Field label="Nome"><TextField value={material.name} onChange={(v) => updateMaterial(material.id, { name: v }, true)} /></Field>
                  <Field label="Cor base"><ColorField value={material.color} onChange={(v) => updateMaterial(material.id, { color: v }, true)} /></Field>
                  <SliderField label="Rugosidade" value={material.roughness} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { roughness: v }, true)} />
                  <SliderField label="Metalicidade" value={material.metallic} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { metallic: v }, true)} />
                  <Field label="Emissão"><ColorField value={material.emissive} onChange={(v) => updateMaterial(material.id, { emissive: v }, true)} /></Field>
                  <SliderField label="Força emissiva" value={material.emissiveIntensity} min={0} max={5} step={0.05} onChange={(v) => updateMaterial(material.id, { emissiveIntensity: v }, true)} />
                  <SliderField label="Opacidade" value={material.opacity} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { opacity: v, transparent: v < 1 }, true)} />
                  <ToggleRow label="Faces duplas" on={material.doubleSided} onChange={(v) => updateMaterial(material.id, { doubleSided: v })} />
                  <ToggleRow label="Sombreamento plano" on={material.flatShading} onChange={(v) => updateMaterial(material.id, { flatShading: v })} />
                  <ToggleRow label="Arame" on={material.wireframe} onChange={(v) => updateMaterial(material.id, { wireframe: v })} />
                </Section>
                <Section title="PBR Físico Avançado" defaultOpen={false}>
                  <SliderField label="Verniz (Clearcoat)" value={material.clearcoat ?? 0} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { clearcoat: v }, true)} />
                  {(material.clearcoat ?? 0) > 0 && (
                    <SliderField label="Rugosidade Verniz" value={material.clearcoatRoughness ?? 0.08} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { clearcoatRoughness: v }, true)} />
                  )}
                  <SliderField label="Transmissão (Vidro)" value={material.transmission ?? 0} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { transmission: v }, true)} />
                  <SliderField label="Índice Refração (IOR)" value={material.ior ?? 1.5} min={1} max={2.5} step={0.01} onChange={(v) => updateMaterial(material.id, { ior: v }, true)} />
                  {(material.transmission ?? 0) > 0 && (
                    <SliderField label="Espessura (Thickness)" value={material.thickness ?? 0.15} min={0} max={2} step={0.02} onChange={(v) => updateMaterial(material.id, { thickness: v }, true)} />
                  )}
                  <SliderField label="Brilho Tecido (Sheen)" value={material.sheen ?? 0} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { sheen: v }, true)} />
                  {(material.sheen ?? 0) > 0 && (
                    <Field label="Cor do Sheen"><ColorField value={material.sheenColor ?? '#ffffff'} onChange={(v) => updateMaterial(material.id, { sheenColor: v }, true)} /></Field>
                  )}
                  <SliderField label="Anisotropia" value={material.anisotropy ?? 0} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { anisotropy: v }, true)} />
                  <SliderField label="Iridescência" value={material.iridescence ?? 0} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { iridescence: v }, true)} />
                  <SliderField label="Reflexo IBL (Env)" value={material.envMapIntensity ?? 1} min={0} max={3} step={0.05} onChange={(v) => updateMaterial(material.id, { envMapIntensity: v }, true)} />
                </Section>
                {(() => {
                  const matStyle = normalizeMaterialStyle(material.style);
                  const projStyle = normalizeProjectStyle(project.style);
                  const showStylized = matStyle.shaderModel !== 'pbr' || projStyle.shadingOverride !== 'material';
                  return (
                    <>
                      <Section title="Estilo & Sombreamento">
                        <Field label="Modelo de shader">
                          <SelectField
                            value={matStyle.shaderModel}
                            onChange={(v) => updateMaterialStyle(material.id, { shaderModel: v as 'pbr' | 'cel' | 'flat2d' }, false)}
                            options={[
                              { value: 'pbr', label: 'PBR (Físico)' },
                              { value: 'cel', label: 'Cel / Toon' },
                              { value: 'flat2d', label: '2D Plano' },
                            ]}
                          />
                        </Field>
                        {showStylized && (
                          <>
                            <SliderField
                              label="Bandas toon"
                              value={matStyle.toonBands}
                              min={1}
                              max={8}
                              step={1}
                              format={(v) => String(Math.round(v))}
                              onChange={(v) => updateMaterialStyle(material.id, { toonBands: Math.round(v) })}
                            />
                            <SliderField
                              label="Limiar cel"
                              value={matStyle.toonThreshold}
                              min={0}
                              max={1}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { toonThreshold: v })}
                            />
                            <SliderField
                              label="Suavidade cel"
                              value={matStyle.toonSoftness}
                              min={0.001}
                              max={0.4}
                              step={0.005}
                              format={(v) => v.toFixed(3)}
                              onChange={(v) => updateMaterialStyle(material.id, { toonSoftness: v })}
                            />
                            <SliderField
                              label="Wrap de luz"
                              value={matStyle.lightWrap}
                              min={0}
                              max={1}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { lightWrap: v })}
                            />
                            <Field label="Cor da sombra">
                              <ColorField value={matStyle.shadowColor} onChange={(v) => updateMaterialStyle(material.id, { shadowColor: v })} />
                            </Field>
                            <SliderField
                              label="Força da sombra"
                              value={matStyle.shadowStrength}
                              min={0}
                              max={1}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { shadowStrength: v })}
                            />
                            <Field label="Cor do meio-tom">
                              <ColorField value={matStyle.midtoneColor} onChange={(v) => updateMaterialStyle(material.id, { midtoneColor: v })} />
                            </Field>
                            <SliderField
                              label="Força do meio-tom"
                              value={matStyle.midtoneStrength}
                              min={0}
                              max={1}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { midtoneStrength: v })}
                            />
                            <Field label="Tinta da luz">
                              <ColorField value={matStyle.lightTint} onChange={(v) => updateMaterialStyle(material.id, { lightTint: v })} />
                            </Field>
                            <SliderField
                              label="Brilho especular"
                              value={matStyle.specularStrength}
                              min={0}
                              max={2}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { specularStrength: v })}
                            />
                            <SliderField
                              label="Limiar especular"
                              value={matStyle.specularThreshold}
                              min={0.1}
                              max={0.99}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { specularThreshold: v })}
                            />
                            <SliderField
                              label="Suavidade especular"
                              value={matStyle.specularSoftness}
                              min={0.001}
                              max={0.3}
                              step={0.005}
                              format={(v) => v.toFixed(3)}
                              onChange={(v) => updateMaterialStyle(material.id, { specularSoftness: v })}
                            />
                            <Field label="Cor especular">
                              <ColorField value={matStyle.specularColor} onChange={(v) => updateMaterialStyle(material.id, { specularColor: v })} />
                            </Field>
                            <SliderField
                              label="Contraluz (Rim)"
                              value={matStyle.rimStrength}
                              min={0}
                              max={2}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { rimStrength: v })}
                            />
                            <SliderField
                              label="Limiar rim"
                              value={matStyle.rimThreshold}
                              min={0.1}
                              max={0.99}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { rimThreshold: v })}
                            />
                            <SliderField
                              label="Suavidade rim"
                              value={matStyle.rimSoftness}
                              min={0.001}
                              max={0.4}
                              step={0.005}
                              format={(v) => v.toFixed(3)}
                              onChange={(v) => updateMaterialStyle(material.id, { rimSoftness: v })}
                            />
                            <Field label="Cor rim">
                              <ColorField value={matStyle.rimColor} onChange={(v) => updateMaterialStyle(material.id, { rimColor: v })} />
                            </Field>
                            <SliderField
                              label="Posterização (material)"
                              value={matStyle.colorSteps}
                              min={0}
                              max={24}
                              step={1}
                              format={(v) => (v < 2 ? 'Contínuo' : `${Math.round(v)} níveis`)}
                              onChange={(v) => updateMaterialStyle(material.id, { colorSteps: Math.round(v) })}
                            />
                          </>
                        )}
                      </Section>

                      {showStylized && (
                        <Section title="Halftone, Hachura & Grão" defaultOpen={false}>
                          <SliderField
                            label="Retícula halftone"
                            value={matStyle.halftoneStrength}
                            min={0}
                            max={1}
                            step={0.01}
                            onChange={(v) => updateMaterialStyle(material.id, { halftoneStrength: v })}
                          />
                          <SliderField
                            label="Escala halftone"
                            value={matStyle.halftoneScale}
                            min={6}
                            max={96}
                            step={1}
                            format={(v) => String(Math.round(v))}
                            onChange={(v) => updateMaterialStyle(material.id, { halftoneScale: Math.round(v) })}
                          />
                          <SliderField
                            label="Ângulo halftone"
                            value={matStyle.halftoneAngle}
                            min={-90}
                            max={90}
                            step={1}
                            format={(v) => `${Math.round(v)}°`}
                            onChange={(v) => updateMaterialStyle(material.id, { halftoneAngle: v })}
                          />
                          <SliderField
                            label="Limiar halftone"
                            value={matStyle.halftoneThreshold}
                            min={0}
                            max={1}
                            step={0.01}
                            onChange={(v) => updateMaterialStyle(material.id, { halftoneThreshold: v })}
                          />
                          <Field label="Cor halftone">
                            <ColorField value={matStyle.halftoneColor} onChange={(v) => updateMaterialStyle(material.id, { halftoneColor: v })} />
                          </Field>
                          <SliderField
                            label="Hachura (Ink hatch)"
                            value={matStyle.hatchStrength}
                            min={0}
                            max={1}
                            step={0.01}
                            onChange={(v) => updateMaterialStyle(material.id, { hatchStrength: v })}
                          />
                          <SliderField
                            label="Escala hachura"
                            value={matStyle.hatchScale}
                            min={6}
                            max={96}
                            step={1}
                            format={(v) => String(Math.round(v))}
                            onChange={(v) => updateMaterialStyle(material.id, { hatchScale: Math.round(v) })}
                          />
                          <SliderField
                            label="Ângulo hachura"
                            value={matStyle.hatchAngle}
                            min={-90}
                            max={90}
                            step={1}
                            format={(v) => `${Math.round(v)}°`}
                            onChange={(v) => updateMaterialStyle(material.id, { hatchAngle: v })}
                          />
                          <ToggleRow
                            label="Hachura cruzada"
                            on={matStyle.hatchCross}
                            onChange={(v) => updateMaterialStyle(material.id, { hatchCross: v }, false)}
                          />
                          <Field label="Cor hachura">
                            <ColorField value={matStyle.hatchColor} onChange={(v) => updateMaterialStyle(material.id, { hatchColor: v })} />
                          </Field>
                          <SliderField
                            label="Granulação (material)"
                            value={matStyle.grainStrength}
                            min={0}
                            max={0.5}
                            step={0.01}
                            onChange={(v) => updateMaterialStyle(material.id, { grainStrength: v })}
                          />
                          <SliderField
                            label="Escala do grão"
                            value={matStyle.grainScale}
                            min={4}
                            max={64}
                            step={1}
                            format={(v) => String(Math.round(v))}
                            onChange={(v) => updateMaterialStyle(material.id, { grainScale: Math.round(v) })}
                          />
                        </Section>
                      )}

                      <Section title="Contorno Próprio (Outline)" defaultOpen>
                        <ToggleRow
                          label="Ativar contorno"
                          on={matStyle.outlineEnabled}
                          onChange={(v) => updateMaterialStyle(material.id, { outlineEnabled: v }, false)}
                        />
                        <Field label="Cor">
                          <ColorField value={matStyle.outlineColor} onChange={(v) => updateMaterialStyle(material.id, { outlineColor: v })} />
                        </Field>
                        <SliderField
                          label="Espessura"
                          value={matStyle.outlineWidth}
                          min={0}
                          max={0.12}
                          step={0.001}
                          format={(v) => v.toFixed(3)}
                          onChange={(v) => updateMaterialStyle(material.id, { outlineWidth: v })}
                        />
                        <SliderField
                          label="Opacidade"
                          value={matStyle.outlineOpacity}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(v) => updateMaterialStyle(material.id, { outlineOpacity: v })}
                        />
                        <SliderField
                          label="Tremor (Jitter)"
                          value={matStyle.outlineJitter}
                          min={0}
                          max={0.04}
                          step={0.001}
                          format={(v) => v.toFixed(3)}
                          onChange={(v) => updateMaterialStyle(material.id, { outlineJitter: v })}
                        />
                      </Section>
                    </>
                  );
                })()}
                <Section title="Texturas PBR & Mapeamento UV">
                  <input
                    ref={texFileRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file || !material) return;
                      const reader = new FileReader();
                      reader.onload = () => {
                        const dataUrl = String(reader.result);
                        const img = new Image();
                        img.onload = () => {
                          const texId = addTexture(file.name, dataUrl, img.naturalWidth || 512, img.naturalHeight || 512);
                          updateMaterial(material.id, { [texSlotRef.current]: texId });
                          notify(`Textura “${file.name}” carregada no slot.`, { variant: 'success' });
                        };
                        img.src = dataUrl;
                      };
                      reader.readAsDataURL(file);
                      e.target.value = '';
                    }}
                  />
                  {([
                    { key: 'textureId', label: 'Cor Base (Albedo)' },
                    { key: 'normalTextureId', label: 'Mapa Normal' },
                    { key: 'roughnessTextureId', label: 'Mapa Rugosidade' },
                    { key: 'metalnessTextureId', label: 'Mapa Metalicidade' },
                    { key: 'aoTextureId', label: 'Oclusão Ambiente (AO)' },
                    { key: 'bumpTextureId', label: 'Mapa Bump / Altura' },
                    { key: 'emissiveTextureId', label: 'Mapa Emissivo' },
                  ] as const).map((slot) => (
                    <Field key={slot.key} label={slot.label}>
                      <div className="row" style={{ gap: 4 }}>
                        <SelectField
                          style={{ flex: 1, minWidth: 0 }}
                          value={material[slot.key] ?? ''}
                          onChange={(v) => updateMaterial(material.id, { [slot.key]: v || null })}
                          options={[{ value: '', label: 'Nenhuma' }, ...project.textures.map((t) => ({ value: t.id, label: t.name }))]}
                        />
                        <button
                          type="button"
                          className="btn tiny icon"
                          title={`Enviar imagem para ${slot.label}`}
                          onClick={() => {
                            texSlotRef.current = slot.key;
                            texFileRef.current?.click();
                          }}
                        >
                          <PrismIcons.Upload size={11} />
                        </button>
                      </div>
                    </Field>
                  ))}
                  {material.normalTextureId && (
                    <SliderField
                      label="Intensidade Normal"
                      value={material.normalScale ?? 1}
                      min={0}
                      max={2.5}
                      step={0.05}
                      onChange={(v) => updateMaterial(material.id, { normalScale: v }, true)}
                    />
                  )}
                  {material.bumpTextureId && (
                    <SliderField
                      label="Intensidade Bump"
                      value={material.bumpScale ?? 0.05}
                      min={0}
                      max={0.5}
                      step={0.01}
                      onChange={(v) => updateMaterial(material.id, { bumpScale: v }, true)}
                    />
                  )}
                  <Field label="Repetição UV">
                    <Vec3Field
                      value={[material.textureRepeat?.[0] ?? material.textureScale, material.textureRepeat?.[1] ?? material.textureScale, 1]}
                      step={0.1}
                      suffix={['U', 'V', 'W']}
                      onChange={(v) => updateMaterial(material.id, { textureRepeat: [Math.max(0.05, v[0]), Math.max(0.05, v[1])], textureScale: Math.max(0.05, v[0]) }, true)}
                    />
                  </Field>
                  <Field label="Deslocamento UV">
                    <Vec3Field
                      value={[material.textureOffset?.[0] ?? 0, material.textureOffset?.[1] ?? 0, 0]}
                      step={0.02}
                      suffix={['U', 'V', 'W']}
                      onChange={(v) => updateMaterial(material.id, { textureOffset: [v[0], v[1]] }, true)}
                    />
                  </Field>
                  <SliderField
                    label="Rotação UV"
                    value={deg(material.textureRotation ?? 0)}
                    min={-180}
                    max={180}
                    step={1}
                    format={(v) => `${Math.round(v)}°`}
                    onChange={(v) => updateMaterial(material.id, { textureRotation: rad(v) }, true)}
                  />
                  <Field label="Modo Wrap">
                    <SelectField
                      value={material.textureWrap ?? 'repeat'}
                      onChange={(v) => updateMaterial(material.id, { textureWrap: v as 'repeat' | 'clamp' })}
                      options={[
                        { value: 'repeat', label: 'Repetir (Tile)' },
                        { value: 'clamp', label: 'Limitar bordas (Clamp)' },
                      ]}
                    />
                  </Field>
                  {material.textureId && (
                    <img src={project.textures.find((t) => t.id === material.textureId)?.dataUrl} alt="" style={{ width: '100%', maxHeight: 110, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--line)' }} />
                  )}
                </Section>
                <Section title="Shader">
                  <div className="row between">
                    <span className="muted">Grafo de nós</span>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-2)' }}>
                      {material.nodes ? `${material.nodes.nodes.length} nós` : 'PBR direto'}
                    </span>
                  </div>
                  <button className="btn small" style={{ width: '100%' }} onClick={() => setWorkspace('nodes')}>
                    <PrismIcons.Palette size={13} /> Abrir editor de nós
                  </button>
                  {material.nodes && (
                    <button className="btn small" onClick={() => updateMaterial(material.id, { nodes: null })}>Remover grafo e usar PBR</button>
                  )}
                </Section>
                <Section title="Shader GLSL Customizado" defaultOpen={Boolean(material.customShader?.enabled)}>
                  <ToggleRow
                    label="Ativar GLSL customizado"
                    hint="Compila ShaderMaterial nativo na GPU (uTime, uColor, uIntensity)"
                    on={Boolean(material.customShader?.enabled)}
                    onChange={(v) =>
                      updateMaterial(material.id, {
                        customShader: {
                          vertexCode: material.customShader?.vertexCode ?? DEFAULT_CUSTOM_VERTEX_SHADER,
                          fragmentCode: material.customShader?.fragmentCode ?? DEFAULT_CUSTOM_FRAGMENT_SHADER,
                          intensity: material.customShader?.intensity ?? 1,
                          enabled: v,
                        },
                      })
                    }
                  />
                  {material.customShader?.enabled && (
                    <>
                      <SliderField
                        label="Intensidade (uIntensity)"
                        value={material.customShader.intensity ?? 1}
                        min={0}
                        max={3}
                        step={0.05}
                        onChange={(v) =>
                          updateMaterial(material.id, {
                            customShader: { ...material.customShader!, intensity: v },
                          }, true)
                        }
                      />
                      <div className="inspector-subtle-note">Vertex Shader (GLSL):</div>
                      <textarea
                        className="input mono"
                        rows={4}
                        style={{ width: '100%', fontSize: 10, lineHeight: 1.35, resize: 'vertical' }}
                        value={material.customShader.vertexCode}
                        onChange={(e) =>
                          updateMaterial(material.id, {
                            customShader: { ...material.customShader!, vertexCode: e.target.value },
                          }, true)
                        }
                      />
                      <div className="inspector-subtle-note">Fragment Shader (GLSL):</div>
                      <textarea
                        className="input mono"
                        rows={5}
                        style={{ width: '100%', fontSize: 10, lineHeight: 1.35, resize: 'vertical' }}
                        value={material.customShader.fragmentCode}
                        onChange={(e) =>
                          updateMaterial(material.id, {
                            customShader: { ...material.customShader!, fragmentCode: e.target.value },
                          }, true)
                        }
                      />
                      <button
                        type="button"
                        className="btn tiny"
                        onClick={() =>
                          updateMaterial(material.id, {
                            customShader: {
                              enabled: true,
                              intensity: 1,
                              vertexCode: DEFAULT_CUSTOM_VERTEX_SHADER,
                              fragmentCode: DEFAULT_CUSTOM_FRAGMENT_SHADER,
                            },
                          })
                        }
                      >
                        <PrismIcons.Undo size={10} /> Restaurar GLSL Padrão
                      </button>
                    </>
                  )}
                </Section>
                {obj?.kind === 'mesh' && obj.mesh && (
                  <Section title="Atribuição">
                    <button className="btn small" style={{ width: '100%' }} onClick={() => assignMaterial(obj.id, material.id)}>
                      Aplicar ao objeto selecionado
                    </button>
                  </Section>
                )}
              </>
            )}
          </>
        )}

        {tab === 'scene' && (
          <>
            <Section title="Ambiente">
              <Field label="Fundo">
                <SelectField
                  value={is2d && project.environment.background === 'skybox' ? 'solid' : project.environment.background}
                  onChange={(v) => updateEnvironment({ background: v as any })}
                  options={
                    is2d
                      ? [
                          { value: 'gradient', label: 'Gradiente' },
                          { value: 'solid', label: 'Sólido' },
                          { value: 'sky', label: 'Céu' },
                        ]
                      : [
                          { value: 'gradient', label: 'Gradiente' },
                          { value: 'solid', label: 'Sólido' },
                          { value: 'sky', label: 'Céu' },
                          { value: 'skybox', label: 'Skybox oficial' },
                        ]
                  }
                />
              </Field>
              {!is2d && (
                <label
                  className="btn small"
                  style={{ width: '100%', cursor: skyboxBusy ? 'wait' : 'pointer', opacity: skyboxBusy ? 0.72 : 1 }}
                >
                  <PrismIcons.Upload size={12} />{' '}
                  {skyboxBusy
                    ? 'Convertendo ambiente 3D para 360°...'
                    : project.environment.skybox
                      ? 'Trocar skybox (imagem / HDR / 3D)'
                      : 'Importar skybox (imagem / HDR / 3D)'}
                  <input
                    type="file"
                    multiple
                    accept={`${SUPPORTED_SKYBOX_ACCEPT},.mtl,.bin`}
                    disabled={skyboxBusy}
                    hidden
                    onChange={async (e) => {
                      const input = e.currentTarget;
                      const files = input.files ? Array.from(input.files) : [];
                      if (!files.length) return;
                      setSkyboxBusy(true);
                      try {
                        const skybox = await importSkyboxFiles(files, {
                          skyTopColor: project.environment.colorA,
                          skyBottomColor: project.environment.colorB,
                        });
                        updateEnvironment({ background: 'skybox', skybox }, false);
                        const suffix = skybox.kind === 'model'
                          ? 'convertido para Skybox 360° oficial.'
                          : 'definido como skybox oficial.';
                        notify(`“${skybox.name}” ${suffix}`, { title: 'Skybox oficial', variant: 'success' });
                      } catch (err: any) {
                        notify(err?.message ?? 'Falha ao importar skybox.', { title: 'Erro no skybox', variant: 'error' });
                      } finally {
                        setSkyboxBusy(false);
                        input.value = '';
                      }
                    }}
                  />
                </label>
              )}
              {!is2d && project.environment.skybox && (
                <div className="inspector-subtle-note" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="row between">
                    <b style={{ fontSize: 11 }}>{project.environment.skybox.name}</b>
                    <span className="badge mono">
                      {project.environment.skybox.kind === 'model'
                        ? `${project.environment.skybox.format.toUpperCase()} · 360°`
                        : project.environment.skybox.format.toUpperCase()}
                    </span>
                  </div>
                  <SliderField
                    label="Rotação (°)"
                    value={project.environment.skybox.rotation}
                    min={0}
                    max={360}
                    step={1}
                    onChange={(v) => updateEnvironment({ skybox: { ...project.environment.skybox!, rotation: v } }, true)}
                  />
                  <SliderField
                    label="Intensidade"
                    value={project.environment.skybox.intensity}
                    min={0.05}
                    max={3}
                    step={0.05}
                    onChange={(v) => updateEnvironment({ skybox: { ...project.environment.skybox!, intensity: v } }, true)}
                  />
                  {(project.environment.skybox.kind !== 'model' || Boolean(project.environment.skybox.bakedDataUrl)) ? (
                    <SliderField
                      label="Desfoque"
                      value={project.environment.skybox.blur || 0}
                      min={0}
                      max={1}
                      step={0.02}
                      onChange={(v) => updateEnvironment({ skybox: { ...project.environment.skybox!, blur: v } }, true)}
                    />
                  ) : (
                    <SliderField
                      label="Escala do skybox 3D"
                      value={project.environment.skybox.scale || 1}
                      min={0.2}
                      max={5}
                      step={0.05}
                      onChange={(v) => updateEnvironment({ skybox: { ...project.environment.skybox!, scale: v } }, true)}
                    />
                  )}
                  <button
                    type="button"
                    className="btn small danger"
                    onClick={() => updateEnvironment({ background: 'gradient', skybox: null }, false)}
                  >
                    Remover skybox
                  </button>
                </div>
              )}
              <Field label="Cor superior"><ColorField value={project.environment.colorA} onChange={(v) => updateEnvironment({ colorA: v }, true)} /></Field>
              <Field label="Cor inferior"><ColorField value={project.environment.colorB} onChange={(v) => updateEnvironment({ colorB: v }, true)} /></Field>
              <ToggleRow label="Grade" on={project.environment.gridVisible} onChange={(v) => updateEnvironment({ gridVisible: v })} />
              {!is2d && (
                <>
                  <ToggleRow label="Névoa" on={project.environment.fogEnabled} onChange={(v) => updateEnvironment({ fogEnabled: v })} />
                  {project.environment.fogEnabled && (<>
                    <Field label="Cor da névoa"><ColorField value={project.environment.fogColor} onChange={(v) => updateEnvironment({ fogColor: v }, true)} /></Field>
                    <SliderField label="Início" value={project.environment.fogNear} min={0} max={100} step={0.5} onChange={(v) => updateEnvironment({ fogNear: v }, true)} />
                    <SliderField label="Fim" value={project.environment.fogFar} min={1} max={300} step={1} onChange={(v) => updateEnvironment({ fogFar: v }, true)} />
                  </>)}
                </>
              )}
            </Section>

            {!is2d && (() => {
              const w = normalizeWeatherData(project.environment.weather);
              const updateWeather = (patch: Partial<DynamicWeatherData>, live = false) =>
                updateEnvironment({ weather: { ...w, ...patch } }, live);
              const liveTime = weatherLive && weatherLive.enabled ? weatherLive.formattedTime : formatHour(w.timeOfDay);
              const livePhase = weatherLive && weatherLive.enabled ? weatherLive.phaseLabel : phaseLabelForHour(w.timeOfDay);
              const liveCond = weatherLive && weatherLive.enabled ? weatherLive.weatherLabel : WEATHER_LABELS[w.currentWeather];
              return (
                <Section title="Clima Dinâmico &amp; Dia/Noite" defaultOpen>
                  <ToggleRow
                    label="Ativar clima dinâmico"
                    hint="Funciona em uma única Skybox no Editor e no Runtime"
                    on={w.enabled}
                    onChange={(enabled) => updateWeather({ enabled })}
                  />
                  {w.enabled && (
                    <>
                      <div className="inspector-subtle-note" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div className="row between" style={{ fontSize: 11 }}>
                          <span style={{ opacity: 0.82 }}>{livePhase} · <b>{liveCond}</b></span>
                          <span className="badge mono">{liveTime}</span>
                        </div>
                        {w.autoWeather && weatherLive?.enabled && (
                          <div style={{ fontSize: 10, opacity: 0.68 }}>
                            Próxima mudança aleatória em ~{weatherLive.nextChangeSec}s
                          </div>
                        )}
                      </div>

                      <ToggleRow
                        label="Ciclo automático dia / noite"
                        on={w.dayNightEnabled}
                        onChange={(dayNightEnabled) => updateWeather({ dayNightEnabled })}
                      />
                      <SliderField
                        label="Hora do dia (0–24h)"
                        value={w.timeOfDay}
                        min={0}
                        max={23.95}
                        step={0.1}
                        onChange={(timeOfDay) => updateWeather({ timeOfDay }, true)}
                      />
                      <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                        {[
                          { label: 'Amanhecer', h: 6.2 },
                          { label: 'Dia', h: 12.5 },
                          { label: 'Entardecer', h: 18.2 },
                          { label: 'Noite', h: 23.0 },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            className="btn tiny"
                            style={{ flex: '1 1 auto' }}
                            onClick={() => updateWeather({ timeOfDay: preset.h }, false)}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      {w.dayNightEnabled && (
                        <SliderField
                          label="Velocidade do ciclo"
                          value={w.cycleSpeed}
                          min={0}
                          max={6}
                          step={0.1}
                          onChange={(cycleSpeed) => updateWeather({ cycleSpeed }, true)}
                        />
                      )}
                      <SliderField
                        label="Escuridão da noite"
                        value={w.nightDarkness}
                        min={0.4}
                        max={1}
                        step={0.02}
                        onChange={(nightDarkness) => updateWeather({ nightDarkness }, true)}
                      />

                      <ToggleRow
                        label="Clima aleatório automático"
                        hint="Alterna eventos com transições naturais"
                        on={w.autoWeather}
                        onChange={(autoWeather) => updateWeather({ autoWeather })}
                      />
                      <Field label="Frequência dos eventos">
                        <SelectField
                          value={w.frequency}
                          onChange={(v) => updateWeather({ frequency: v as WeatherFrequency })}
                          options={(Object.keys(WEATHER_FREQUENCY_LABELS) as WeatherFrequency[]).map((key) => ({
                            value: key,
                            label: WEATHER_FREQUENCY_LABELS[key],
                          }))}
                        />
                      </Field>
                      {w.frequency === 'custom' && (
                        <SliderField
                          label="Intervalo médio (s)"
                          value={w.customIntervalSec ?? 40}
                          min={5}
                          max={240}
                          step={5}
                          onChange={(customIntervalSec) => updateWeather({ customIntervalSec }, true)}
                        />
                      )}
                      <Field label="Clima inicial / testar">
                        <SelectField
                          value={w.currentWeather}
                          onChange={(v) => {
                            const next = v as WeatherType;
                            updateWeather({ currentWeather: next });
                            window.dispatchEvent(new CustomEvent('prism:weather-trigger', { detail: { type: next } }));
                          }}
                          options={(Object.keys(WEATHER_LABELS) as WeatherType[]).map((key) => ({
                            value: key,
                            label: WEATHER_LABELS[key],
                          }))}
                        />
                      </Field>
                      <SliderField
                        label="Velocidade de transição"
                        value={w.transitionSpeed}
                        min={0.2}
                        max={3}
                        step={0.05}
                        onChange={(transitionSpeed) => updateWeather({ transitionSpeed }, true)}
                      />
                      <SliderField
                        label="Força do vento"
                        value={w.windStrength}
                        min={0}
                        max={2.2}
                        step={0.05}
                        onChange={(windStrength) => updateWeather({ windStrength }, true)}
                      />

                      <ToggleRow label="Nuvens dinâmicas" on={w.cloudsEnabled} onChange={(cloudsEnabled) => updateWeather({ cloudsEnabled })} />
                      <ToggleRow label="Estrelas, lua e aurora" on={w.starsEnabled} onChange={(starsEnabled) => updateWeather({ starsEnabled })} />
                      <ToggleRow label="Chuva, neve, poeira e névoa 3D" on={w.particlesEnabled} onChange={(particlesEnabled) => updateWeather({ particlesEnabled })} />
                      <ToggleRow label="Raios e relâmpagos" on={w.lightningEnabled} onChange={(lightningEnabled) => updateWeather({ lightningEnabled })} />

                      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn small"
                          style={{ flex: '1 1 auto' }}
                          onClick={() => window.dispatchEvent(new CustomEvent('prism:weather-randomize'))}
                        >
                          Sortear clima
                        </button>
                        <button
                          type="button"
                          className="btn small"
                          style={{ flex: '1 1 auto' }}
                          onClick={() => window.dispatchEvent(new CustomEvent('prism:weather-lightning'))}
                        >
                          Testar raio
                        </button>
                        <button
                          type="button"
                          className="btn small ghost"
                          onClick={() => updateEnvironment({ weather: { ...DEFAULT_DYNAMIC_WEATHER, enabled: true } }, false)}
                        >
                          Restaurar
                        </button>
                      </div>
                    </>
                  )}
                </Section>
              );
            })()}

            {!is2d && (
              <Section title="Iluminação Global &amp; Reflexos">
                <Field label="Luz de estúdio padrão">
                  <SelectField
                    value={project.environment.studioLightMode ?? 'auto'}
                    onChange={(v) => updateEnvironment({ studioLightMode: v as 'auto' | 'on' | 'off' })}
                    options={[
                      { value: 'auto', label: 'Automática (desliga c/ luzes na cena)' },
                      { value: 'on', label: 'Sempre ligada' },
                      { value: 'off', label: 'Desligada (somente luzes reais)' },
                    ]}
                  />
                </Field>
                <Field label="Cor ambiente / céu"><ColorField value={project.environment.ambientColor} onChange={(v) => updateEnvironment({ ambientColor: v }, true)} /></Field>
                <SliderField label="Intensidade ambiente" value={project.environment.ambientIntensity} min={0} max={2} step={0.02} onChange={(v) => updateEnvironment({ ambientIntensity: v }, true)} />
                <ToggleRow label="Iluminação Global (GI)" hint="Rebote de céu e solo em tempo real" on={project.environment.giEnabled ?? true} onChange={(v) => updateEnvironment({ giEnabled: v })} />
                {(project.environment.giEnabled ?? true) && (
                  <>
                    <SliderField label="Intensidade GI" value={project.environment.giIntensity ?? 0.65} min={0} max={2.5} step={0.02} onChange={(v) => updateEnvironment({ giIntensity: v }, true)} />
                    <Field label="Cor rebote do solo"><ColorField value={project.environment.giGroundColor ?? '#3d414a'} onChange={(v) => updateEnvironment({ giGroundColor: v }, true)} /></Field>
                  </>
                )}
                <ToggleRow label="Reflexos dinâmicos em tempo real" hint="Captura cubemap PBR da cena e luzes" on={project.environment.realtimeReflections ?? true} onChange={(v) => updateEnvironment({ realtimeReflections: v })} />
                <SliderField label="Força dos reflexos" value={project.environment.reflectionIntensity ?? 0.75} min={0} max={2.5} step={0.02} onChange={(v) => updateEnvironment({ reflectionIntensity: v }, true)} />
                <ToggleRow label="Sombras em tempo real" on={project.environment.shadowsEnabled ?? true} onChange={(v) => updateEnvironment({ shadowsEnabled: v })} />
                <SliderField label="Exposição global" value={project.environment.exposure ?? 1.05} min={0.2} max={3} step={0.02} onChange={(v) => updateEnvironment({ exposure: v }, true)} />
              </Section>
            )}

            {!is2d && (
              <Section title="Pós-Processamento GPU" defaultOpen={Boolean(project.postProcessing?.bloomEnabled)}>
                <ToggleRow
                  label="Bloom (HDR Glow)"
                  hint="Pipeline HDR em tempo real (brilho físico e reflexos)"
                  on={Boolean(project.postProcessing?.bloomEnabled)}
                  onChange={(v) => updatePostProcessing({ bloomEnabled: v })}
                />
                {project.postProcessing?.bloomEnabled && (
                  <>
                    <SliderField
                      label="Força Bloom"
                      value={project.postProcessing.bloomStrength}
                      min={0}
                      max={2.5}
                      step={0.05}
                      onChange={(v) => updatePostProcessing({ bloomStrength: v }, true)}
                    />
                    <SliderField
                      label="Raio Bloom"
                      value={project.postProcessing.bloomRadius}
                      min={0}
                      max={1.2}
                      step={0.02}
                      onChange={(v) => updatePostProcessing({ bloomRadius: v }, true)}
                    />
                    <SliderField
                      label="Limiar (Threshold)"
                      value={project.postProcessing.bloomThreshold}
                      min={0}
                      max={1.5}
                      step={0.02}
                      onChange={(v) => updatePostProcessing({ bloomThreshold: v }, true)}
                    />
                  </>
                )}
                <Field label="Tone Mapping">
                  <SelectField
                    value={project.postProcessing?.toneMapping ?? 'aces'}
                    onChange={(v) => updatePostProcessing({ toneMapping: v as 'aces' | 'agx' | 'linear' | 'reinhard' })}
                    options={[
                      { value: 'aces', label: 'ACES Filmic (Comercial)' },
                      { value: 'agx', label: 'AgX Cinematográfico' },
                      { value: 'reinhard', label: 'Reinhard' },
                      { value: 'linear', label: 'Linear' },
                    ]}
                  />
                </Field>
                <SliderField
                  label="Boost Exposição"
                  value={project.postProcessing?.exposureBoost ?? 1}
                  min={0.4}
                  max={2.2}
                  step={0.05}
                  onChange={(v) => updatePostProcessing({ exposureBoost: v }, true)}
                />
                <Field label="Antialiasing">
                  <SelectField
                    value={project.postProcessing?.aaMode ?? (project.postProcessing?.fxaaEnabled === false ? 'off' : 'fxaa')}
                    onChange={(v) => updatePostProcessing({
                      aaMode: v as 'off' | 'fxaa' | 'smaa',
                      fxaaEnabled: v !== 'off',
                    })}
                    options={[
                      { value: 'off', label: 'Desativado' },
                      { value: 'fxaa', label: 'FXAA (Rápido)' },
                      { value: 'smaa', label: 'SMAA (Alta Qualidade)' },
                    ]}
                  />
                </Field>
                <ToggleRow
                  label="Oclusão Ambiental (SSAO)"
                  hint="Sombreamento realista em cantos e contatos"
                  on={Boolean(project.postProcessing?.ssaoEnabled)}
                  onChange={(v) => updatePostProcessing({ ssaoEnabled: v })}
                />
                {project.postProcessing?.ssaoEnabled && (
                  <SliderField
                    label="Intensidade SSAO"
                    value={project.postProcessing.ssaoIntensity ?? 1}
                    min={0.1}
                    max={2}
                    step={0.05}
                    onChange={(v) => updatePostProcessing({ ssaoIntensity: v }, true)}
                  />
                )}
                <SliderField
                  label="Contraste"
                  value={project.postProcessing?.contrastBoost ?? 1}
                  min={0.7}
                  max={1.5}
                  step={0.02}
                  onChange={(v) => updatePostProcessing({ contrastBoost: v }, true)}
                />
                <SliderField
                  label="Saturação"
                  value={project.postProcessing?.saturationBoost ?? 1}
                  min={0}
                  max={1.8}
                  step={0.02}
                  onChange={(v) => updatePostProcessing({ saturationBoost: v }, true)}
                />
                <SliderField
                  label="Vinheta"
                  value={project.postProcessing?.vignetteStrength ?? 0}
                  min={0}
                  max={0.85}
                  step={0.02}
                  onChange={(v) => updatePostProcessing({ vignetteStrength: v }, true)}
                />
                <SliderField
                  label="Aberração Cromática"
                  value={project.postProcessing?.chromaticAberration ?? 0}
                  min={0}
                  max={1}
                  step={0.02}
                  onChange={(v) => updatePostProcessing({ chromaticAberration: v }, true)}
                />
              </Section>
            )}

            <Section title={is2d ? 'Física 2D' : 'Física'}>
              <ToggleRow label="Simulação ativa" on={project.physics.enabled} onChange={(v) => updatePhysics({ enabled: v })} />
              <SliderField label="Gravidade" value={project.physics.gravity} min={0} max={30} step={0.1} onChange={(v) => updatePhysics({ gravity: v }, true)} />
              <SliderField label="Restituição" value={project.physics.restitution} min={0} max={1} step={0.01} onChange={(v) => updatePhysics({ restitution: v }, true)} />
              <SliderField label="Atrito" value={project.physics.friction} min={0} max={1} step={0.01} onChange={(v) => updatePhysics({ friction: v }, true)} />
              <ToggleRow
                label="Mostrar colisores na View 3D"
                hint="Contornos de colisão no Editor e Runtime"
                on={showColliders}
                onChange={setShowColliders}
              />
              <div className="inspector-subtle-note">Objetos com gravidade caem até colidir com plataformas, colisores ou terreno da cena.</div>
            </Section>

            <Section title="Coleções" right={<button className="btn tiny" onClick={() => addCollection()}><PrismIcons.Plus size={10} /></button>}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {project.collections.map((c) => (
                  <div className="inspector-col-row" key={c.id}>
                    <button
                      type="button"
                      className={`mini${!c.visible ? ' is-off' : ''}`}
                      title={c.visible ? 'Ocultar coleção' : 'Mostrar coleção'}
                      onClick={() => toggleCollection(c.id)}
                    >
                      {c.visible ? <PrismIcons.Eye size={12} /> : <PrismIcons.EyeSlash size={12} />}
                    </button>
                    <span className="col-swatch" style={{ background: c.color }} />
                    <input
                      className="input"
                      style={{ height: 26, flex: 1 }}
                      value={c.name}
                      onChange={(e) => renameCollection(c.id, e.target.value)}
                    />
                    <button
                      type="button"
                      className="mini danger-hover"
                      title="Excluir coleção"
                      onClick={() => deleteCollection(c.id)}
                      disabled={project.collections.length <= 1}
                    >
                      <PrismIcons.Trash size={11} />
                    </button>
                  </div>
                ))}
              </div>
            </Section>
          </>
        )}

        {tab === 'render' && (
          <>
            <Section title="Saída">
              <Field label="Resolução">
                <SelectField
                  value={`${project.render.width}x${project.render.height}`}
                  onChange={(v) => { const [w, h] = v.split('x').map(Number); updateRender({ width: w, height: h }); }}
                  options={[
                    { value: '1920x1080', label: '1920 × 1080', hint: '16:9' },
                    { value: '1280x720', label: '1280 × 720', hint: 'HD' },
                    { value: '3840x2160', label: '3840 × 2160', hint: '4K' },
                    { value: '1080x1920', label: '1080 × 1920', hint: '9:16' },
                    { value: '1080x1080', label: '1080 × 1080', hint: '1:1' },
                  ]}
                />
              </Field>
              <Field label="Taxa de quadros"><NumberField value={project.render.fps} step={1} min={1} max={120} precision={0} onChange={(v) => updateRender({ fps: v })} /></Field>
              <Field label="Intervalo"><Vec3Field value={[project.render.frameStart, project.render.frameEnd, 0]} step={1} precision={0}
                onChange={(v) => updateRender({ frameStart: Math.max(0, v[0]), frameEnd: Math.max(1, v[1]) })} /></Field>
              <ToggleRow label="Fundo transparente" on={project.render.transparent} onChange={(v) => updateRender({ transparent: v })} />
              <Field label="Qualidade">
                <SelectField
                  value={project.render.quality}
                  onChange={(v) => updateRender({ quality: v as any })}
                  options={[
                    { value: 'rascunho', label: 'Rascunho' },
                    { value: 'boa', label: 'Boa' },
                    { value: 'final', label: 'Final' },
                  ]}
                />
              </Field>
            </Section>
            <Section title="Renderizar">
              <button className="btn primary" style={{ width: '100%' }} onClick={onRenderImage}><PrismIcons.Picture size={13} /> Imagem PNG</button>
              <button className="btn" style={{ width: '100%' }} onClick={onRenderVideo}><PrismIcons.Video size={13} /> Animação WebM</button>
              <div className="inspector-subtle-note">
                A renderização usa a câmera ativa do projeto ou a vista atual, com iluminação,
                materiais, sombras e simulações avaliados no frame.
              </div>
            </Section>
            <Section title="Câmeras">
              {modeObjects.filter((o) => o.kind === 'camera').map((c) => (
                <div className="row between" key={c.id}>
                  <span style={{ fontSize: 11.5, color: 'var(--text-2)' }}>{c.name}</span>
                  <button className={`btn tiny${cameraView && selection.objectIds[0] === c.id ? ' active' : ''}`}
                    onClick={() => { useStudio.getState().setSelection([c.id]); setCameraView(true); }}>Ativar</button>
                </div>
              ))}
              {!modeObjects.some((o) => o.kind === 'camera') && <div className="inspector-subtle-note">Nenhuma câmera. Adicione em Hierarquia › Câmera.</div>}
            </Section>
            <Section title="Informações">
              <div className="inspector-stat-pair">
                <div className="inspector-stat"><span>Objetos</span><b>{modeObjects.length}</b></div>
                <div className="inspector-stat"><span>Materiais</span><b>{project.materials.length}</b></div>
                <div className="inspector-stat"><span>Ações</span><b>{project.actions.length}</b></div>
                <div className="inspector-stat"><span>Frame atual</span><b>{Math.round(clock.frame)}</b></div>
              </div>
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
