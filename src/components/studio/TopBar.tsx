import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { usePlayMode } from '../../store/playMode';
import { getViewportRenderer } from '../../engine/render/bridge';
import { filterObjectsForMode } from '../../engine/scene/modeIsolation';
import { useSettings } from '../../settings/settingsStore';
import { useT } from '../../i18n/useT';
import type { TKey } from '../../i18n';
import { Brand } from '../ui/Brand';
import { Modal } from '../ui/controls';
import { openAboutLegal } from '../../data/aboutLegalDocs';
import { useCollab } from '../../store/collabStore';
import { CollabAvatar } from './CollabPanel';
import { usePlatformInput } from '../../lib/uiMode';
import type { ToolId, Workspace } from '../../types';

const WORKSPACES: Array<{ id: Workspace; labelKey: TKey; icon: any }> = [
  { id: 'layout', labelKey: 'wsLayout', icon: PrismIcons.LayoutCells },
  { id: 'model', labelKey: 'wsModel', icon: PrismIcons.Cube },
  { id: 'rig', labelKey: 'wsRig', icon: PrismIcons.PersonRig },
  { id: 'shading', labelKey: 'wsShading', icon: PrismIcons.Palette },
  { id: 'nodes', labelKey: 'wsNodes', icon: PrismIcons.NodesRight },
  { id: 'fx', labelKey: 'wsFx', icon: PrismIcons.Cloud },
  { id: 'store', labelKey: 'wsStore', icon: PrismIcons.Boxes3 },
];

const MENU_CATEGORIES = [
  { id: 'file', labelKey: 'menuFile' },
  { id: 'edit', labelKey: 'menuEdit' },
  { id: 'create', labelKey: 'menuCreate' },
  { id: 'object', labelKey: 'menuObject' },
  { id: 'animation', labelKey: 'menuGame' },
  { id: 'rigging', labelKey: 'menuRigging' },
  { id: 'rendering', labelKey: 'menuView' },
  { id: 'window', labelKey: 'menuWindow' },
  { id: 'help', labelKey: 'menuHelp' },
] as const;

type MenuCategoryId = typeof MENU_CATEGORIES[number]['id'];

const SHORTCUTS: Array<{ keys: string; desc: string }> = [
  { keys: 'Ctrl+S', desc: 'Salvar projeto' },
  { keys: 'Ctrl+Shift+S', desc: 'Salvar tudo (projeto, arquivos e configurações)' },
  { keys: 'Ctrl+B', desc: 'Abrir Visual Scripting (Blueprints)' },
  { keys: 'Ctrl+Z', desc: 'Desfazer' },
  { keys: 'Ctrl+Shift+Z / Y', desc: 'Refazer' },
  { keys: 'Tab', desc: 'Alternar modo Objeto / Edição' },
  { keys: 'G / R / S', desc: 'Mover / Girar / Escalar' },
  { keys: 'E / I', desc: 'Extrudar / Inserir face (modo Edição)' },
  { keys: '1 / 2 / 3', desc: 'Selecionar vértice / aresta / face' },
  { keys: 'L', desc: 'Selecionar parte conectada / ilha (modo Edição)' },
  { keys: 'H / Shift+H / Alt+H', desc: 'Ocultar / Isolar / Revelar ocultos' },
  { keys: 'P', desc: 'Separar parte selecionada (modo Edição)' },
  { keys: 'A / Alt+A', desc: 'Selecionar tudo / Limpar seleção' },
  { keys: 'Shift+D', desc: 'Duplicar seleção' },
  { keys: 'Delete', desc: 'Excluir seleção (objeto ou geometria)' },
  { keys: 'F', desc: 'Focar câmera na seleção' },
  { keys: 'K', desc: 'Inserir keyframe (posição, rotação, escala)' },
  { keys: 'Espaço', desc: 'Reproduzir / pausar animação' },
  { keys: 'Numpad 1 / 3 / 7', desc: 'Vistas frontal / direita / topo' },
  { keys: '5 / Numpad 5', desc: 'Alternar projeção ortográfica' },
];

interface Props {
  onSave: () => void;
  onSaveAll?: () => void;
  onBack: () => void;
  onImportModel: () => void;
  onImportSkybox: () => void;
  onRenderImage: () => void;
  onOpenExportDialog?: () => void;
  onAddImage2D?: () => void;
  onOpenExtensions?: (tab: 'extensions' | 'collab') => void;
  isEditorFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

export function TopBar({
  onSave, onSaveAll, onBack, onImportModel, onImportSkybox, onRenderImage,
  onOpenExportDialog, onAddImage2D, onOpenExtensions,
  isEditorFullscreen, onToggleFullscreen,
}: Props) {
  const t = useT();
  const { showKeyboardCommands: showKbd } = usePlatformInput();
  const setSettingsOpen = useSettings((s) => s.setOpen);
  const collabTeam = useCollab((s) => s.team);
  const collabStatus = useCollab((s) => s.status);
  const collabMemberId = useCollab((s) => s.memberId);
  const isCollabOwner = Boolean(collabTeam && collabTeam.ownerId === collabMemberId);
  const pendingReqCount = isCollabOwner ? (collabTeam?.pendingCount ?? collabTeam?.pendingRequests.length ?? 0) : 0;
  const project = useStudio((s) => s.project);
  const workspace = useStudio((s) => s.workspace);
  const setWorkspace = useStudio((s) => s.setWorkspace);
  const setEngineMode = useStudio((s) => s.setEngineMode);
  const openBlueprintWorkspace = useStudio((s) => s.openBlueprintWorkspace);
  const openPsEditor = useStudio((s) => s.openPsEditor);
  const engineMode = project?.engineMode === '2d' ? '2d' : '3d';
  const is2d = engineMode === '2d';
  const modeObjects = filterObjectsForMode(project?.objects ?? [], engineMode);
  const visibleWorkspaces = is2d
    ? WORKSPACES.filter((w) => w.id !== 'model' && w.id !== 'rig')
    : WORKSPACES;
  const visibleMenuCategories = is2d
    ? MENU_CATEGORIES.filter((c) => c.id !== 'rigging')
    : MENU_CATEGORIES;
  const undo = useStudio((s) => s.undo);
  const redo = useStudio((s) => s.redo);
  const past = useStudio((s) => s.past.length);
  const future = useStudio((s) => s.future.length);
  const autoKey = useStudio((s) => s.autoKey);
  const setAutoKey = useStudio((s) => s.setAutoKey);
  const snap = useStudio((s) => s.snap);
  const setSnap = useStudio((s) => s.setSnap);
  const transformSpace = useStudio((s) => s.transformSpace);
  const setTransformSpace = useStudio((s) => s.setTransformSpace);
  const shading = useStudio((s) => s.shading);
  const setShading = useStudio((s) => s.setShading);
  const cameraView = useStudio((s) => s.cameraView);
  const setCameraView = useStudio((s) => s.setCameraView);
  const orthographic = useStudio((s) => s.orthographic);
  const setOrthographic = useStudio((s) => s.setOrthographic);
  const showOverlays = useStudio((s) => s.showOverlays);
  const setShowOverlays = useStudio((s) => s.setShowOverlays);
  const showGrid = useStudio((s) => s.showGrid);
  const setShowGrid = useStudio((s) => s.setShowGrid);
  const showColliders = useStudio((s) => s.showColliders);
  const setShowColliders = useStudio((s) => s.setShowColliders);
  const addPrimitive = useStudio((s) => s.addPrimitive);
  const addLight = useStudio((s) => s.addLight);
  const addCamera = useStudio((s) => s.addCamera);
  const addArmature = useStudio((s) => s.addArmature);
  const addCharacter = useStudio((s) => s.addCharacter);
  const addParticles = useStudio((s) => s.addParticles);
  const addVfx = useStudio((s) => s.addVfx);
  const addCloth = useStudio((s) => s.addCloth);
  const addHair = useStudio((s) => s.addHair);
  const addEmpty = useStudio((s) => s.addEmpty);
  const addUi2D = useStudio((s) => s.addUi2D);
  const addGodotNode = useStudio((s) => s.addGodotNode);
  const duplicateSelected = useStudio((s) => s.duplicateSelected);
  const duplicateHierarchy = useStudio((s) => s.duplicateHierarchy);
  const openAssetStore = useStudio((s) => s.openAssetStore);
  const closeAssetStore = useStudio((s) => s.closeAssetStore);
  const deleteSelected = useStudio((s) => s.deleteSelected);
  const selectedCollider = useStudio((s) => s.selectedCollider);
  const removeObjectCollider = useStudio((s) => s.removeObjectCollider);
  const setSelectedCollider = useStudio((s) => s.setSelectedCollider);
  const setSelection = useStudio((s) => s.setSelection);
  const setTransform = useStudio((s) => s.setTransform);
  const toggleVisible = useStudio((s) => s.toggleVisible);
  const toggleLock = useStudio((s) => s.toggleLock);
  const keyframeBone = useStudio((s) => s.keyframeBone);
  const resetPose = useStudio((s) => s.resetPose);
  const selection = useStudio((s) => s.selection);
  const setMode = useStudio((s) => s.setMode);
  const enterTerrainMode = useStudio((s) => s.enterTerrainMode);
  const mode = useStudio((s) => s.mode);
  const setTool = useStudio((s) => s.setTool);
  const applyMeshTool = useStudio((s) => s.applyMeshTool);
  const selectLinkedGeometry = useStudio((s) => s.selectLinkedGeometry);
  const hideSelected = useStudio((s) => s.hideSelected);
  const hideUnselected = useStudio((s) => s.hideUnselected);
  const revealHidden = useStudio((s) => s.revealHidden);
  const separateSelectedGeometry = useStudio((s) => s.separateSelectedGeometry);
  const deleteGeometrySelection = useStudio((s) => s.deleteGeometrySelection);
  const selectAllGeometry = useStudio((s) => s.selectAllGeometry);
  const bottomTab = useStudio((s) => s.bottomTab);
  const setBottomTab = useStudio((s) => s.setBottomTab);
  const screenMode = useStudio((s) => s.screenMode);
  const toggleScreenMode = useStudio((s) => s.toggleScreenMode);
  const playStatus = usePlayMode((s) => s.status);
  const startPlay = usePlayMode((s) => s.play);
  const pausePlay = usePlayMode((s) => s.pause);
  const stopPlay = usePlayMode((s) => s.stop);
  const restartPlay = usePlayMode((s) => s.restart);
  const isPlaying = playStatus === 'playing';
  const isPaused = playStatus === 'paused';

  const [openMenu, setOpenMenu] = useState<MenuCategoryId | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [helpModal, setHelpModal] = useState<'shortcuts' | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(document.fullscreenElement));

  const barRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const close = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.menu-pop-portal')) return;
      if (target?.closest('.menu-trigger')) return;
      setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    const onResize = () => setOpenMenu(null);
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, []);

  const positionMenu = (cat: MenuCategoryId) => {
    const btn = triggerRefs.current[cat];
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const width = 264;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setMenuPos({ top: r.bottom + 4, left });
  };

  const toggleMenu = (cat: MenuCategoryId) => {
    if (openMenu === cat) {
      setOpenMenu(null);
      return;
    }
    positionMenu(cat);
    setOpenMenu(cat);
  };

  const hoverMenu = (cat: MenuCategoryId) => {
    if (!openMenu || openMenu === cat) return;
    positionMenu(cat);
    setOpenMenu(cat);
  };

  const selectedObjects = (project?.objects ?? []).filter((o) => selection.objectIds.includes(o.id));
  const activeCameraId =
    (project?.activeCameraId && project.objects.some((o) => o.id === project.activeCameraId && o.kind === 'camera')
      ? project.activeCameraId
      : null)
    ?? (selectedObjects[0]?.kind === 'camera' ? selectedObjects[0].id : null)
    ?? project?.objects.find((o) => o.kind === 'camera')?.id
    ?? null;
  const selectedArmature =
    selectedObjects.find((o) => o.kind === 'armature') ??
    (() => {
      const skinned = selectedObjects.find((o) => o.skin?.armatureId);
      if (!skinned?.skin?.armatureId) return null;
      return project?.objects.find((o) => o.id === skinned.skin!.armatureId) ?? null;
    })();
  const firstArmature = selectedArmature ?? project?.objects.find((o) => o.kind === 'armature') ?? null;

  const run = (fn: () => void) => {
    setOpenMenu(null);
    fn();
  };

  const runMesh = (toolId: ToolId) => {
    const st = useStudio.getState();
    if (!st.project) return;
    if (!st.selection.objectIds.length) {
      const first = st.project.objects.find((o) => o.kind === 'mesh');
      if (first) st.setSelection([first.id]);
    }
    if (mode !== 'edit') setMode('edit');
    applyMeshTool(toolId);
  };

  const resetSelectedTransforms = () => {
    for (const id of selection.objectIds) {
      setTransform(id, { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, false);
    }
  };

  const effectiveFullscreen = isEditorFullscreen ?? isFullscreen;
  const toggleFullscreen = () => {
    if (onToggleFullscreen) {
      onToggleFullscreen();
      return;
    }
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    } else {
      void document.documentElement.requestFullscreen?.();
    }
  };

  const Row = ({ label, onClick, kbd, icon: Icon, danger, disabled }: {
    label: string;
    onClick: () => void;
    kbd?: string;
    icon?: any;
    danger?: boolean;
    disabled?: boolean;
  }) => (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      className="menu-row"
      onClick={onClick}
      style={danger ? { color: 'var(--danger)' } : undefined}
    >
      {Icon ? <Icon size={13} /> : <span style={{ width: 13 }} />}
      <span>{label}</span>
      {kbd && showKbd && <span className="kbd">{kbd}</span>}
    </button>
  );

  const renderMenuContent = (cat: MenuCategoryId) => {
    switch (cat) {
      case 'file':
        return (
          <>
            <Row label="Salvar projeto" kbd="Ctrl+S" icon={PrismIcons.Save} onClick={() => run(onSave)} />
            <Row label="Salvar tudo" kbd="Ctrl+Shift+S" icon={PrismIcons.Save} onClick={() => run(() => (onSaveAll ?? onSave)())} />
            <div className="menu-sep" />
            <Row label="PRISM Asset Store (Fab)" icon={PrismIcons.Boxes3} onClick={() => run(() => openAssetStore())} />
            {!is2d && (
              <>
                <Row label="Importar modelo 3D" icon={PrismIcons.Upload} onClick={() => run(onImportModel)} />
                <Row label="Importar skybox" icon={PrismIcons.Sun} onClick={() => run(onImportSkybox)} />
              </>
            )}
            <div className="menu-sep" />
            <Row label="Exportar projeto" icon={PrismIcons.Box} onClick={() => run(() => onOpenExportDialog?.())} />
            <Row label={t('settings')} icon={PrismIcons.Settings} onClick={() => run(() => setSettingsOpen(true))} />
            <div className="menu-sep" />
            <Row label={t('supportBack')} icon={PrismIcons.FolderOpen} onClick={() => run(onBack)} />
          </>
        );
      case 'edit':
        return (
          <>
            <Row label="Undo" kbd="Ctrl+Z" icon={PrismIcons.Undo} disabled={!past} onClick={() => run(undo)} />
            <Row label="Redo" kbd="Ctrl+Shift+Z" icon={PrismIcons.Redo} disabled={!future} onClick={() => run(redo)} />
            <div className="menu-sep" />
            <Row label="Duplicate selection" kbd="Shift+D" icon={PrismIcons.Copy} disabled={!selection.objectIds.length} onClick={() => run(duplicateSelected)} />
            <Row label="Duplicate hierarchy" icon={PrismIcons.CopyPlus} disabled={!selection.objectIds.length} onClick={() => run(() => duplicateHierarchy())} />
            <Row
              label={mode === 'edit' ? 'Delete selected geometry' : 'Delete selection'}
              kbd="Del"
              icon={PrismIcons.Trash}
              disabled={!selection.objectIds.length}
              onClick={() => run(mode === 'edit' ? deleteGeometrySelection : deleteSelected)}
              danger
            />
            <div className="menu-sep" />
            <Row label="Select all" kbd="A" icon={PrismIcons.Compass} onClick={() => run(mode === 'edit' ? selectAllGeometry : () => setSelection(modeObjects.map((o) => o.id)))} />
            {!is2d && <Row label="Select linked (Island)" kbd="L" icon={PrismIcons.Cube} disabled={mode !== 'edit'} onClick={() => run(() => selectLinkedGeometry())} />}
            <Row label="Hide selected" kbd="H" icon={PrismIcons.EyeSlash} disabled={!selection.objectIds.length} onClick={() => run(hideSelected)} />
            <Row label="Isolate selected" kbd="Shift+H" icon={PrismIcons.Eye} disabled={!selection.objectIds.length} onClick={() => run(hideUnselected)} />
            <Row label="Reveal hidden" kbd="Alt+H" icon={PrismIcons.Eye} onClick={() => run(revealHidden)} />
            <Row label="Clear selection" kbd="Alt+A" icon={PrismIcons.Circle} disabled={!selection.objectIds.length} onClick={() => run(() => setSelection([]))} />
            <div className="menu-sep" />
            <Row label={`Auto-key: ${autoKey ? 'on' : 'off'}`} icon={autoKey ? PrismIcons.Check : PrismIcons.Circle} onClick={() => run(() => setAutoKey(!autoKey))} />
            <Row label={`Snap: ${snap ? 'on' : 'off'}`} icon={snap ? PrismIcons.Check : PrismIcons.Circle} onClick={() => run(() => setSnap(!snap))} />
            <div className="menu-sep" />
            <div className="menu-title">Modo da Cena</div>
            <Row label="Modo 2D (Ortográfico XY)" icon={engineMode === '2d' ? PrismIcons.Check : PrismIcons.Square} onClick={() => run(() => setEngineMode('2d'))} />
            <Row label="Modo 3D (Perspectiva XYZ)" icon={engineMode === '3d' ? PrismIcons.Check : PrismIcons.Cube} onClick={() => run(() => setEngineMode('3d'))} />
            <div className="menu-sep" />
            <Row label={t('settings')} icon={PrismIcons.Settings} onClick={() => run(() => setSettingsOpen(true))} />
          </>
        );
      case 'create':
        return (
          <>
            {is2d ? (
              <>
                <div className="menu-title">Interface 2D</div>
                <Row label="Label (Texto)" icon={PrismIcons.Plus} onClick={() => run(() => addUi2D('label', selection.objectIds[0] ?? null))} />
                <Row label="Button (Botão)" icon={PrismIcons.Square} onClick={() => run(() => addUi2D('button', selection.objectIds[0] ?? null))} />
                <Row label="ProgressBar" icon={PrismIcons.Sliders} onClick={() => run(() => addUi2D('progress_bar', selection.objectIds[0] ?? null))} />
                <Row label="TextureRect (Imagem UI)" icon={PrismIcons.Picture} onClick={() => run(() => addUi2D('texture_rect', selection.objectIds[0] ?? null))} />
                <Row label="ColorRect" icon={PrismIcons.Square} onClick={() => run(() => addUi2D('color_rect', selection.objectIds[0] ?? null))} />
                <Row label="LineEdit (Campo)" icon={PrismIcons.Square} onClick={() => run(() => addUi2D('line_edit', selection.objectIds[0] ?? null))} />
                <Row label="CheckBox" icon={PrismIcons.Check} onClick={() => run(() => addUi2D('check_box', selection.objectIds[0] ?? null))} />
                <Row label="HSlider" icon={PrismIcons.Sliders} onClick={() => run(() => addUi2D('slider', selection.objectIds[0] ?? null))} />
                <div className="menu-sep" />
                <div className="menu-title">Containers 2D</div>
                <Row label="Panel" icon={PrismIcons.LayoutCells} onClick={() => run(() => addUi2D('panel', selection.objectIds[0] ?? null))} />
                <Row label="VBoxContainer" icon={PrismIcons.Layers} onClick={() => run(() => addUi2D('vbox', selection.objectIds[0] ?? null))} />
                <Row label="HBoxContainer" icon={PrismIcons.Layers} onClick={() => run(() => addUi2D('hbox', selection.objectIds[0] ?? null))} />
                <Row label="GridContainer" icon={PrismIcons.LayoutCells} onClick={() => run(() => addUi2D('grid', selection.objectIds[0] ?? null))} />
                <Row label="CenterContainer" icon={PrismIcons.LayoutCells} onClick={() => run(() => addUi2D('center', selection.objectIds[0] ?? null))} />
                <Row label="MarginContainer" icon={PrismIcons.SquareDashed} onClick={() => run(() => addUi2D('margin', selection.objectIds[0] ?? null))} />
                <div className="menu-sep" />
                <div className="menu-title">Elementos 2D</div>
                <Row label="Imagem / Sprite 2D" icon={PrismIcons.Picture} onClick={() => run(() => onAddImage2D?.())} />
                <Row label="Camera 2D" icon={PrismIcons.Camera} onClick={() => run(addCamera)} />
                <Row label="Outline2D (Contorno)" icon={PrismIcons.Frame} onClick={() => run(() => addGodotNode('2d:Outline2D'))} />
                <Row label="Efeito VFX (Cena Separada)" icon={PrismIcons.Flame} onClick={() => run(() => addVfx({ openEditor: true }))} />
                <Row label="Empty 2D" icon={PrismIcons.Plus} onClick={() => run(addEmpty)} />
                <div className="menu-sep" />
                <div className="menu-title">Iluminação</div>
                <Row label="Ambient light" icon={PrismIcons.Sun} onClick={() => run(() => addLight('ambient'))} />
                <Row label="Point light" icon={PrismIcons.Sun} onClick={() => run(() => addLight('point'))} />
                <Row label="Directional light" icon={PrismIcons.Sun} onClick={() => run(() => addLight('directional'))} />
              </>
            ) : (
              <>
                <div className="menu-title">Meshes</div>
                <Row label="Cube" icon={PrismIcons.Cube} onClick={() => run(() => addPrimitive('cube'))} />
                <Row label="Plane" icon={PrismIcons.LayoutCells} onClick={() => run(() => addPrimitive('plane'))} />
                <Row label="Chão Quadriculado" icon={PrismIcons.LayoutCells} onClick={() => run(() => addPrimitive('checker_ground'))} />
                <Row label="Grid" icon={PrismIcons.LayoutCells} onClick={() => run(() => addPrimitive('grid'))} />
                <Row label="Circle" icon={PrismIcons.Circle} onClick={() => run(() => addPrimitive('circle'))} />
                <Row label="Sphere" icon={PrismIcons.Circle} onClick={() => run(() => addPrimitive('sphere'))} />
                <Row label="Icosphere" icon={PrismIcons.Circle} onClick={() => run(() => addPrimitive('icosphere'))} />
                <Row label="Cylinder" icon={PrismIcons.Circle} onClick={() => run(() => addPrimitive('cylinder'))} />
                <Row label="Cone" icon={PrismIcons.Circle} onClick={() => run(() => addPrimitive('cone'))} />
                <Row label="Torus" icon={PrismIcons.Circle} onClick={() => run(() => addPrimitive('torus'))} />
                <Row label="Capsule" icon={PrismIcons.Circle} onClick={() => run(() => addPrimitive('capsule'))} />
                <div className="menu-sep" />
                <div className="menu-title">Scene</div>
                <Row label="Point light" icon={PrismIcons.Sun} onClick={() => run(() => addLight('point'))} />
                <Row label="Directional light" icon={PrismIcons.Sun} onClick={() => run(() => addLight('directional'))} />
                <Row label="Spot light" icon={PrismIcons.Sun} onClick={() => run(() => addLight('spot'))} />
                <Row label="Area light" icon={PrismIcons.Sun} onClick={() => run(() => addLight('area'))} />
                <Row label="Ambient light" icon={PrismIcons.Sun} onClick={() => run(() => addLight('ambient'))} />
                <Row label="Camera3D" icon={PrismIcons.Camera} onClick={() => run(() => addCamera('camera3d'))} />
                <Row label="XRCamera3D" icon={PrismIcons.Camera} onClick={() => run(() => addCamera('xrcamera3d'))} />
                <Row label="Empty" icon={PrismIcons.Plus} onClick={() => run(addEmpty)} />
                <div className="menu-sep" />
                <div className="menu-title">Effects</div>
                <Row label="Efeito VFX (Cena Separada)" icon={PrismIcons.Flame} onClick={() => run(() => addVfx({ openEditor: true }))} />
                <Row label="Particles" icon={PrismIcons.Cloud} onClick={() => run(addParticles)} />
                <Row label="Cloth" icon={PrismIcons.Layers} onClick={() => run(addCloth)} />
                <Row label="Hair" icon={PrismIcons.Brush} onClick={() => run(addHair)} />
                <Row label="Outline3D (Contorno)" icon={PrismIcons.Frame} onClick={() => run(() => addGodotNode('3d:Outline3D'))} />
                <div className="menu-sep" />
                <div className="menu-title">Controles 2D</div>
                <Row label="Label (Texto)" icon={PrismIcons.Plus} onClick={() => run(() => addUi2D('label', selection.objectIds[0] ?? null))} />
                <Row label="Button (Botão)" icon={PrismIcons.Square} onClick={() => run(() => addUi2D('button', selection.objectIds[0] ?? null))} />
                <Row label="ProgressBar (Barra)" icon={PrismIcons.Sliders} onClick={() => run(() => addUi2D('progress_bar', selection.objectIds[0] ?? null))} />
                <Row label="TextureRect (Imagem)" icon={PrismIcons.Picture} onClick={() => run(() => addUi2D('texture_rect', selection.objectIds[0] ?? null))} />
                <Row label="ColorRect" icon={PrismIcons.Square} onClick={() => run(() => addUi2D('color_rect', selection.objectIds[0] ?? null))} />
                <Row label="LineEdit (Campo)" icon={PrismIcons.Square} onClick={() => run(() => addUi2D('line_edit', selection.objectIds[0] ?? null))} />
                <Row label="CheckBox" icon={PrismIcons.Check} onClick={() => run(() => addUi2D('check_box', selection.objectIds[0] ?? null))} />
                <Row label="HSlider" icon={PrismIcons.Sliders} onClick={() => run(() => addUi2D('slider', selection.objectIds[0] ?? null))} />
                <Row label="Panel (Painel)" icon={PrismIcons.LayoutCells} onClick={() => run(() => addUi2D('panel', selection.objectIds[0] ?? null))} />
                <Row label="VBoxContainer" icon={PrismIcons.Layers} onClick={() => run(() => addUi2D('vbox', selection.objectIds[0] ?? null))} />
                <Row label="HBoxContainer" icon={PrismIcons.Layers} onClick={() => run(() => addUi2D('hbox', selection.objectIds[0] ?? null))} />
                <Row label="GridContainer" icon={PrismIcons.LayoutCells} onClick={() => run(() => addUi2D('grid', selection.objectIds[0] ?? null))} />
              </>
            )}
          </>
        );
      case 'object':
        return (
          <>
            <Row label="Object mode" kbd="Tab" icon={mode === 'object' ? PrismIcons.Check : PrismIcons.Cube} onClick={() => run(() => setMode('object'))} />
            {!is2d && (
              <>
                <Row label="Edit mode" kbd="Tab" icon={mode === 'edit' ? PrismIcons.Check : PrismIcons.SquareDashed} onClick={() => run(() => setMode('edit'))} />
                <Row label="Sculpt mode" icon={PrismIcons.Brush} onClick={() => run(() => setWorkspace('sculpt'))} />
                <Row label="Editor de Terreno" icon={mode === 'terrain' ? PrismIcons.Check : PrismIcons.Terrain} onClick={() => run(enterTerrainMode)} />
              </>
            )}
            <div className="menu-sep" />
            <div className="menu-title">Transform</div>
            <Row label="Move" kbd="G" icon={PrismIcons.Move} onClick={() => run(() => setTool('move'))} />
            <Row label="Rotate" kbd="R" icon={PrismIcons.Redo} onClick={() => run(() => setTool('rotate'))} />
            <Row label="Scale" kbd="S" icon={PrismIcons.Expand} onClick={() => run(() => setTool('scale'))} />
            <Row label={`Space: ${transformSpace === 'world' ? 'World' : 'Local'}`} icon={PrismIcons.Undo} onClick={() => run(() => setTransformSpace(transformSpace === 'world' ? 'local' : 'world'))} />
            <Row label="Reset transform" icon={PrismIcons.Undo} disabled={!selection.objectIds.length} onClick={() => run(resetSelectedTransforms)} />
            <Row label="Focus selection" kbd="F" icon={PrismIcons.Target} onClick={() => run(() => getViewportRenderer()?.focusSelection())} />
            <div className="menu-sep" />
            <div className="menu-title">State</div>
            <Row label="Toggle visibility" icon={selectedObjects[0]?.visible === false ? PrismIcons.Eye : PrismIcons.EyeSlash} disabled={!selection.objectIds.length} onClick={() => run(() => selection.objectIds.forEach(toggleVisible))} />
            <Row label="Toggle lock" icon={selectedObjects[0]?.locked ? PrismIcons.LockOpen : PrismIcons.Lock} disabled={!selection.objectIds.length} onClick={() => run(() => selection.objectIds.forEach(toggleLock))} />
            {!is2d && (
              <>
                <div className="menu-sep" />
                <div className="menu-title">Mesh &amp; Parts</div>
                <Row label="Extrude" kbd="E" icon={PrismIcons.Upload} onClick={() => run(() => runMesh('extrude'))} />
                <Row label="Inset face" kbd="I" icon={PrismIcons.SquareDashed} onClick={() => run(() => runMesh('inset'))} />
                <Row label="Subdivide" icon={PrismIcons.LayoutCells} onClick={() => run(() => runMesh('subdivide'))} />
                <Row label="Loop cut" icon={PrismIcons.Scissors} onClick={() => run(() => runMesh('loopcut'))} />
                <Row label="Merge" icon={PrismIcons.Shapes3} onClick={() => run(() => runMesh('merge'))} />
                <Row label="Flip normals" icon={PrismIcons.FlipHorizontal} onClick={() => run(() => runMesh('flip'))} />
                <Row label="Fill hole" icon={PrismIcons.BucketPaint} onClick={() => run(() => runMesh('fill'))} />
                <div className="menu-sep" />
                <Row label="Separate selection" kbd="P" icon={PrismIcons.Layers} disabled={mode !== 'edit'} onClick={() => run(() => separateSelectedGeometry('selection'))} />
                <Row label="Separate loose parts" icon={PrismIcons.Layers} disabled={!selection.objectIds.length} onClick={() => run(() => separateSelectedGeometry('loose'))} />
              </>
            )}
          </>
        );
      case 'animation':
        return (
          <>
            <Row label="Play Game" kbd="Space" icon={PrismIcons.Play} onClick={() => run(startPlay)} />
            <Row label="Pause" kbd="Space" icon={PrismIcons.Pause} disabled={!isPlaying} onClick={() => run(pausePlay)} />
            <Row label="Stop & restore" kbd="Esc" icon={PrismIcons.Square} disabled={playStatus === 'stopped'} onClick={() => run(stopPlay)} />
            <Row label="Restart" icon={PrismIcons.Undo} onClick={() => run(restartPlay)} />
            <div className="menu-sep" />
            <Row label="Saída" icon={PrismIcons.Terminal} onClick={() => run(() => { setBottomTab('console'); window.dispatchEvent(new CustomEvent('prism:open-dock')); })} />
            <Row label="Depurador" icon={PrismIcons.Bug} onClick={() => run(() => { setBottomTab('profiler'); window.dispatchEvent(new CustomEvent('prism:open-dock')); })} />
            <Row label="Áudio" icon={PrismIcons.Volume} onClick={() => run(() => { setBottomTab('audio'); window.dispatchEvent(new CustomEvent('prism:open-dock')); })} />
            <Row label="Animação" icon={PrismIcons.Filmstrip} onClick={() => run(() => { setBottomTab('anim'); window.dispatchEvent(new CustomEvent('prism:open-dock')); })} />
            <Row label="Editor de Shader" icon={PrismIcons.Droplet} onClick={() => run(() => { setBottomTab('shader'); window.dispatchEvent(new CustomEvent('prism:open-dock')); })} />
            <div className="menu-sep" />
            <Row label="Exportar projeto" icon={PrismIcons.Box} onClick={() => run(() => onOpenExportDialog?.())} />
          </>
        );
      case 'rigging':
        return (
          <>
            <Row label="Rigging Workspace" icon={PrismIcons.PersonRig} onClick={() => run(() => setWorkspace('rig'))} />
            <div className="menu-sep" />
            <Row label="Add humanoid armature" icon={PrismIcons.PersonRig} onClick={() => run(addArmature)} />
            <Row label="Add base character" icon={PrismIcons.Person} onClick={() => run(addCharacter)} />
            <div className="menu-sep" />
            <Row
              label="Select armature"
              icon={PrismIcons.Compass}
              disabled={!firstArmature}
              onClick={() => run(() => { if (firstArmature) setSelection([firstArmature.id]); })}
            />
            <Row
              label="Reset pose"
              icon={PrismIcons.Undo}
              disabled={!selectedArmature}
              onClick={() => run(() => { if (selectedArmature) resetPose(selectedArmature.id); })}
            />
            <Row
              label="Keyframe selected bone"
              icon={PrismIcons.Key}
              disabled={!selectedArmature || !selection.boneId}
              onClick={() => run(() => {
                if (selectedArmature && selection.boneId) keyframeBone(selectedArmature.id, selection.boneId);
              })}
            />
          </>
        );
      case 'rendering':
        return (
          <>
            <Row label="Snapshot PNG" icon={PrismIcons.Picture} onClick={() => run(onRenderImage)} />
            <div className="menu-sep" />
            <div className="menu-title">Shading</div>
            <Row label="Material" icon={shading === 'material' ? PrismIcons.Check : PrismIcons.Palette} onClick={() => run(() => setShading('material'))} />
            <Row label="Solid" icon={shading === 'solid' ? PrismIcons.Check : PrismIcons.Cube} onClick={() => run(() => setShading('solid'))} />
            <Row label="Wireframe" icon={shading === 'wireframe' ? PrismIcons.Check : PrismIcons.LayoutCells} onClick={() => run(() => setShading('wireframe'))} />
            <Row label="Rendered" icon={shading === 'rendered' ? PrismIcons.Check : PrismIcons.Sun} onClick={() => run(() => setShading('rendered'))} />
            <div className="menu-sep" />
            {activeCameraId && (
              <Row label="Pré-visualizar câmera" icon={cameraView ? PrismIcons.Check : PrismIcons.Camera} onClick={() => run(() => setCameraView(!cameraView))} />
            )}
            {!is2d && (
              <Row label="Orthographic view" kbd="5" icon={orthographic ? PrismIcons.Check : PrismIcons.Square} onClick={() => run(() => setOrthographic(!orthographic))} />
            )}
            <Row label="Overlays" icon={showOverlays ? PrismIcons.Check : PrismIcons.Eye} onClick={() => run(() => setShowOverlays(!showOverlays))} />
            <Row label="Floor grid" icon={showGrid ? PrismIcons.Check : PrismIcons.LayoutCells} onClick={() => run(() => setShowGrid(!showGrid))} />
            <Row label="Visible collision shapes" icon={showColliders ? PrismIcons.Check : PrismIcons.Cube} onClick={() => run(() => setShowColliders(!showColliders))} />
          </>
        );
      case 'window':
        return (
          <>
            <div className="menu-title">Workspaces</div>
            {visibleWorkspaces.map((w) => (
              <Row
                key={w.id}
                label={t(w.labelKey)}
                icon={workspace === w.id ? PrismIcons.Check : w.icon}
                onClick={() => run(() => setWorkspace(w.id))}
              />
            ))}
            <Row label="Visual Scripting (Blueprints)" kbd="Ctrl+B" icon={PrismIcons.NodesRight} onClick={() => run(openBlueprintWorkspace)} />
            <Row label="PRISM Script (PS)" icon={PrismIcons.Code} onClick={() => run(() => openPsEditor())} />
            <div className="menu-sep" />
            <div className="menu-title">Painéis Inferiores</div>
            <Row label="Saída" icon={bottomTab === 'console' ? PrismIcons.Check : PrismIcons.Terminal} onClick={() => run(() => { setBottomTab('console'); window.dispatchEvent(new CustomEvent('prism:open-dock')); })} />
            <Row label="Depurador" icon={bottomTab === 'profiler' ? PrismIcons.Check : PrismIcons.Bug} onClick={() => run(() => { setBottomTab('profiler'); window.dispatchEvent(new CustomEvent('prism:open-dock')); })} />
            <Row label="Áudio" icon={bottomTab === 'audio' ? PrismIcons.Check : PrismIcons.Volume} onClick={() => run(() => { setBottomTab('audio'); window.dispatchEvent(new CustomEvent('prism:open-dock')); })} />
            <Row label="Animação" icon={bottomTab === 'anim' ? PrismIcons.Check : PrismIcons.Filmstrip} onClick={() => run(() => { setBottomTab('anim'); window.dispatchEvent(new CustomEvent('prism:open-dock')); })} />
            <Row label="Editor de Shader" icon={bottomTab === 'shader' ? PrismIcons.Check : PrismIcons.Droplet} onClick={() => run(() => { setBottomTab('shader'); window.dispatchEvent(new CustomEvent('prism:open-dock')); })} />
            <div className="menu-sep" />
            <div className="menu-title">Integrações</div>
            <Row label="Plugins" icon={PrismIcons.Puzzle} onClick={() => run(() => onOpenExtensions?.('extensions'))} />
            <Row label="Colaboração Online" icon={PrismIcons.Persons} onClick={() => run(() => onOpenExtensions?.('collab'))} />
          </>
        );
      case 'help':
        return (
          <>
            {showKbd && (
              <>
                <Row label="Atalhos de teclado" icon={PrismIcons.Keyboard} onClick={() => run(() => setHelpModal('shortcuts'))} />
                <div className="menu-sep" />
              </>
            )}
            <Row label="Sobre a PRISM ENGINE" icon={PrismIcons.Info} onClick={() => run(() => openAboutLegal('about'))} />
            <Row label="Créditos e Licenças" icon={PrismIcons.Medal} onClick={() => run(() => openAboutLegal('credits'))} />
            <div className="menu-sep" />
            <Row label="Termos de Uso" icon={PrismIcons.FileText} onClick={() => run(() => openAboutLegal('terms'))} />
            <Row label="Política de Privacidade" icon={PrismIcons.Shield} onClick={() => run(() => openAboutLegal('privacy'))} />
          </>
        );
    }
  };

  return (
    <header className="topbar topbar-two-row" ref={barRef}>
      {/* Row 1: PRISM Brand + Menu Categories | Models + Settings */}
      <div className="topbar-strip">
        <Brand compact />

        <div className="menubar" role="menubar" aria-label="Menus do Prism Engine">
          {visibleMenuCategories.map((c) => (
            <div className="menu-item" key={c.id}>
              <button
                ref={(el) => { triggerRefs.current[c.id] = el; }}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={openMenu === c.id}
                className={`menu-trigger${openMenu === c.id ? ' open' : ''}`}
                onClick={() => toggleMenu(c.id)}
                onMouseEnter={() => hoverMenu(c.id)}
              >
                {t(c.labelKey)}
              </button>
            </div>
          ))}
        </div>

        <span className="topbar-strip-spacer" aria-hidden="true" />

        <div className="topbar-strip-actions">
          <div className="topbar-collab-group" role="group" aria-label="Plugins e Colaboração">
            <button
              type="button"
              className="topbar-tool-btn"
              title="Plugins"
              onClick={() => onOpenExtensions?.('extensions')}
            >
              <PrismIcons.Puzzle size={12} />
              <span className="tb-hide-md">Plugins</span>
            </button>
            <button
              type="button"
              className={`topbar-tool-btn${collabStatus === 'connected' ? ' is-online' : collabStatus === 'reconnecting' || collabStatus === 'waiting_approval' ? ' is-warn' : ''}`}
              title={
                collabTeam
                  ? `Colaboração Online · ${collabTeam.onlineCount}/${collabTeam.maxMembers} online · Código ${collabTeam.inviteCode}`
                  : 'Colaboração Online'
              }
              onClick={() => onOpenExtensions?.('collab')}
            >
              <span className={`collab-dot is-${collabStatus}`} aria-hidden="true" />
              <PrismIcons.Persons size={12} />
              <span className="tb-hide-md">Colaboração</span>
              {pendingReqCount > 0 && (
                <span className="collab-req-badge" title={`${pendingReqCount} solicitação(ões) pendente(s)`}>
                  {pendingReqCount}
                </span>
              )}
            </button>
            {collabTeam && collabTeam.members.length > 0 && (
              <button
                type="button"
                className="collab-avatar-stack"
                title={collabTeam.members.map((m) => `${m.nick}${m.online ? '' : ' (offline)'}`).join(', ')}
                onClick={() => onOpenExtensions?.('collab')}
              >
                {collabTeam.members.slice(0, 10).map((m) => (
                  <CollabAvatar
                    key={m.id}
                    name={m.nick}
                    color={m.color}
                    offline={!m.online}
                    title={`${m.nick}${m.role === 'owner' ? ' (Owner)' : ''}${m.online ? ' · Online' : ' · Offline'}`}
                  />
                ))}
              </button>
            )}
          </div>
          <button
            type="button"
            className={`topbar-lib-btn${workspace === 'store' ? ' active' : ''}`}
            title="PRISM Asset Store (Epic Games Fab)"
            onClick={() => (workspace === 'store' ? closeAssetStore() : openAssetStore())}
          >
            <PrismIcons.Boxes3 size={12} />
            <span className="tb-hide-md">{t('topModels')}</span>
          </button>
          <button
            type="button"
            className="iconbtn tb-btn"
            title={t('settings')}
            onClick={() => setSettingsOpen(true)}
          >
            <PrismIcons.Settings size={13} />
          </button>
        </div>
      </div>

      {/* Row 2: Quick Tools & Workspaces | Play Cluster | Projects & Save Actions */}
      <div className="topbar-main">
        <div className="topbar-left">
          <div className="tb-group" role="group" aria-label="Histórico">
            <button type="button" className="iconbtn tb-btn" title={showKbd ? 'Desfazer (Ctrl+Z)' : 'Desfazer'} disabled={!past} onClick={undo}>
              <PrismIcons.Undo size={13} />
            </button>
            <button type="button" className="iconbtn tb-btn" title={showKbd ? 'Refazer (Ctrl+Shift+Z)' : 'Refazer'} disabled={!future} onClick={redo}>
              <PrismIcons.Redo size={13} />
            </button>
          </div>

          <span className="tb-sep" aria-hidden="true" />

          {(() => {
            const hasGeoSel = mode === 'edit' && (selection.faces.length > 0 || selection.edges.length > 0 || selection.vertices.length > 0);
            const canDelete = Boolean(selectedCollider) || selection.objectIds.length > 0;
            const deleteTitle = selectedCollider
              ? 'Excluir colisor selecionado'
              : hasGeoSel
                ? (showKbd ? 'Excluir geometria selecionada (Del)' : 'Excluir geometria selecionada')
                : selection.objectIds.length > 1
                  ? (showKbd ? `Excluir ${selection.objectIds.length} objetos selecionados (Del)` : `Excluir ${selection.objectIds.length} objetos selecionados`)
                  : selection.objectIds.length === 1
                    ? (showKbd ? 'Excluir objeto selecionado (Del)' : 'Excluir objeto selecionado')
                    : 'Excluir selecionado';
            const handleTopDelete = () => {
              if (selectedCollider) {
                removeObjectCollider(selectedCollider.objectId, selectedCollider.colliderId);
                setSelectedCollider(null);
                return;
              }
              if (hasGeoSel) {
                deleteGeometrySelection();
                return;
              }
              if (selection.objectIds.length > 0) {
                deleteSelected();
              }
            };
            return (
              <div className="tb-group" role="group" aria-label="Ações de seleção">
                <button
                  type="button"
                  className="iconbtn tb-btn tb-danger-btn"
                  title={deleteTitle}
                  aria-label={deleteTitle}
                  disabled={!canDelete}
                  onClick={handleTopDelete}
                >
                  <PrismIcons.Trash size={13} />
                </button>
              </div>
            );
          })()}

          <span className="tb-sep" aria-hidden="true" />

          <div className="tb-group tb-dim-switch" role="group" aria-label="Modo 2D ou 3D">
            <button
              type="button"
              className={engineMode === '2d' ? 'active dim-2d' : ''}
              title="Alternar para cena 2D (Ortográfico XY)"
              onClick={() => setEngineMode('2d')}
            >
              <PrismIcons.Square size={10} />
              <span>2D</span>
            </button>
            <button
              type="button"
              className={engineMode === '3d' ? 'active dim-3d' : ''}
              title="Alternar para cena 3D (Perspectiva XYZ)"
              onClick={() => setEngineMode('3d')}
            >
              <PrismIcons.Cube size={10} />
              <span>3D</span>
            </button>
          </div>
        </div>

        <div className="topbar-right">
          <div className="topbar-play-cluster" role="group" aria-label="Execução do jogo">
            <button
              type="button"
              className={`topbar-play-btn${isPlaying ? ' is-active' : ''}`}
              title={showKbd ? `${t('topPlay')} (Espaço)` : t('topPlay')}
              aria-pressed={isPlaying}
              onClick={startPlay}
            >
              <PrismIcons.Play size={11} />
              <span>{t('topPlay')}</span>
            </button>
            <button
              type="button"
              className={`topbar-pause-btn${isPaused ? ' is-active' : ''}`}
              title={showKbd ? `${t('topPause')} (Espaço)` : t('topPause')}
              aria-pressed={isPaused}
              disabled={!isPlaying}
              onClick={pausePlay}
            >
              <PrismIcons.Pause size={11} />
              <span>{t('topPause')}</span>
            </button>
            <button
              type="button"
              className={`topbar-stop-btn${playStatus !== 'stopped' ? ' is-ready' : ''}`}
              title={showKbd ? `${t('topStop')} (Esc)` : t('topStop')}
              disabled={playStatus === 'stopped'}
              onClick={stopPlay}
            >
              <PrismIcons.Stop size={10} />
              <span>{t('topStop')}</span>
            </button>
            <button
              type="button"
              className="topbar-restart-btn"
              title="Restart"
              onClick={restartPlay}
            >
              <PrismIcons.Refresh size={11} />
            </button>
          </div>

          <button type="button" className="btn primary tb-save-btn" onClick={onSave} title={showKbd ? `${t('topSave')} (Ctrl+S)` : t('topSave')}>
            <PrismIcons.FileArrowDown size={12} />
            <span>{t('topSave')}</span>
          </button>
        </div>
      </div>

      {/* Individual Dropdown Menu Portal */}
      {openMenu && menuPos && createPortal(
        <div
          className="menu-pop menu-pop-portal"
          role="menu"
          aria-label={openMenu}
          style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, width: 264, maxHeight: 'min(76vh, 560px)' }}
        >
          {renderMenuContent(openMenu)}
        </div>,
        document.body,
      )}

      {helpModal === 'shortcuts' && showKbd && (
        <Modal
          title="Atalhos de teclado"
          onClose={() => setHelpModal(null)}
          footer={<button className="btn primary" onClick={() => setHelpModal(null)}>Fechar</button>}
        >
          <div className="shortcuts-list">
            {SHORTCUTS.map((s) => (
              <div className="shortcut-row" key={s.keys}>
                <span>{s.desc}</span>
                <span className="kbd">{s.keys}</span>
              </div>
            ))}
          </div>
        </Modal>
      )}

    </header>
  );
}
