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
  const tool = useStudio((s) => s.tool);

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
    void cat;
  };
  void positionMenu;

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

  const [ribbonTab, setRibbonTab] = useState<'home' | 'model' | 'avatar' | 'ui' | 'script' | 'plugins'>('home');
  const [menuDropdownOpen, setMenuDropdownOpen] = useState(false);

  const openDockTab = (tab: 'console' | 'profiler' | 'audio' | 'anim' | 'shader') => {
    setBottomTab(tab);
    window.dispatchEvent(new CustomEvent('prism:open-dock', { detail: { tab } }));
  };

  const handleTopDelete = () => {
    const hasGeoSel = mode === 'edit' && (selection.faces.length > 0 || selection.edges.length > 0 || selection.vertices.length > 0);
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

  const openAddNode = () => {
    const btn = document.querySelector<HTMLElement>('[data-add-object]');
    if (btn) btn.click();
    else window.dispatchEvent(new CustomEvent('prism:open-add-modal'));
  };

  const canDelete = Boolean(selectedCollider) || selection.objectIds.length > 0;
  const openCategoryMenu = (cat: MenuCategoryId, e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const width = 264;
    const left = Math.max(8, Math.min(r.right + 4, window.innerWidth - width - 8));
    setMenuPos({ top: Math.max(8, Math.min(r.top, window.innerHeight - 400)), left });
    setOpenMenu(cat);
  };

  const RibbonBtn = ({
    label,
    icon: Icon,
    onClick,
    active,
    disabled,
    title,
    accent,
  }: {
    label: string;
    icon: any;
    onClick: () => void;
    active?: boolean;
    disabled?: boolean;
    title?: string;
    accent?: 'blue' | 'amber' | 'red' | 'green';
  }) => (
    <button
      type="button"
      className={`rbs-btn${active ? ' active' : ''}${accent ? ` is-${accent}` : ''}`}
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      aria-pressed={active}
    >
      <span className="rbs-btn-icon"><Icon size={18} /></span>
      <span className="rbs-btn-label">{label}</span>
    </button>
  );

  const RIBBON_TABS: Array<{ id: typeof ribbonTab; label: string }> = [
    { id: 'home', label: 'Início' },
    { id: 'model', label: 'Modelo' },
    { id: 'avatar', label: 'Avatar' },
    { id: 'ui', label: 'UI' },
    { id: 'script', label: 'Script' },
    { id: 'plugins', label: 'Plugins' },
  ];

  return (
    <header className="topbar topbar-two-row rbs-topbar" ref={barRef}>
      {/* Row 1: Test/Menu + Play Transport | Centered Ribbon Tabs | Collaborate + Actions */}
      <div className="topbar-strip rbs-strip">
        <div className="rbs-strip-left">
          <div className="rbs-menu-anchor">
            <button
              type="button"
              className={`rbs-test-btn${menuDropdownOpen || openMenu ? ' open' : ''}`}
              title="Menus do PRISM ENGINE"
              onClick={() => {
                if (menuDropdownOpen) {
                  setMenuDropdownOpen(false);
                  setOpenMenu(null);
                } else {
                  setMenuDropdownOpen(true);
                  setOpenMenu(null);
                }
              }}
            >
              <span>Menu</span>
              <PrismIcons.ChevronDown size={11} />
            </button>
            {menuDropdownOpen && (
              <div
                className="menu-pop menu-pop-portal rbs-main-menu"
                role="menu"
                style={{ position: 'fixed', top: 34, left: 8, width: 196 }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="menu-title">PRISM ENGINE</div>
                {visibleMenuCategories.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="menuitem"
                    className={`menu-row${openMenu === c.id ? ' active' : ''}`}
                    onClick={(e) => openCategoryMenu(c.id, e)}
                    onMouseEnter={(e) => openCategoryMenu(c.id, e)}
                  >
                    <span>{t(c.labelKey)}</span>
                    <span className="spacer" />
                    <PrismIcons.ChevronRight size={11} />
                  </button>
                ))}
                <div className="menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="menu-row"
                  onClick={() => { setMenuDropdownOpen(false); setOpenMenu(null); onBack(); }}
                >
                  <PrismIcons.FolderOpen size={13} />
                  <span>{t('supportBack')}</span>
                </button>
              </div>
            )}
          </div>

          <div className="rbs-transport" role="group" aria-label="Execução do jogo">
            <button
              type="button"
              className={`rbs-play-ico${isPlaying ? ' active' : ''}`}
              title={showKbd ? `${t('topPlay')} (Espaço)` : t('topPlay')}
              aria-pressed={isPlaying}
              onClick={startPlay}
            >
              <PrismIcons.Play size={13} />
            </button>
            <button
              type="button"
              className={`rbs-pause-ico${isPaused ? ' active' : ''}`}
              title={showKbd ? `${t('topPause')} (Espaço)` : t('topPause')}
              aria-pressed={isPaused}
              disabled={!isPlaying}
              onClick={pausePlay}
            >
              <PrismIcons.Pause size={13} />
            </button>
            <button
              type="button"
              className={`rbs-stop-ico${playStatus !== 'stopped' ? ' ready' : ''}`}
              title={showKbd ? `${t('topStop')} (Esc)` : t('topStop')}
              disabled={playStatus === 'stopped'}
              onClick={stopPlay}
            >
              <PrismIcons.Stop size={11} />
            </button>
            <button
              type="button"
              className="rbs-restart-ico"
              title="Reiniciar execução"
              onClick={restartPlay}
            >
              <PrismIcons.Refresh size={12} />
            </button>
          </div>
        </div>

        <nav className="rbs-tabs" role="tablist" aria-label="Abas do editor">
          {RIBBON_TABS.map((rt) => (
            <button
              key={rt.id}
              type="button"
              role="tab"
              aria-selected={ribbonTab === rt.id}
              className={`rbs-tab${ribbonTab === rt.id ? ' active' : ''}`}
              onClick={() => setRibbonTab(rt.id)}
            >
              {rt.label}
            </button>
          ))}
          <button
            type="button"
            className="rbs-tab rbs-tab-add"
            title="Adicionar objeto ou nó à cena"
            aria-label="Adicionar objeto ou nó à cena"
            onClick={openAddNode}
          >
            <PrismIcons.Plus size={12} />
          </button>
        </nav>

        <div className="rbs-strip-right">
          <button
            type="button"
            className={`rbs-collab-pill${collabStatus === 'connected' ? ' is-online' : ''}`}
            title={
              collabTeam
                ? `Colaboração Online · ${collabTeam.onlineCount}/${collabTeam.maxMembers} online · Código ${collabTeam.inviteCode}`
                : 'Colaboração Online'
            }
            onClick={() => onOpenExtensions?.('collab')}
          >
            <PrismIcons.Persons size={12} />
            <span className="tb-hide-md">Colaborar</span>
            {pendingReqCount > 0 && (
              <span className="collab-req-badge">{pendingReqCount}</span>
            )}
          </button>
          {collabTeam && collabTeam.members.length > 0 && (
            <button
              type="button"
              className="collab-avatar-stack"
              title={collabTeam.members.map((m) => `${m.nick}${m.online ? '' : ' (offline)'}`).join(', ')}
              onClick={() => onOpenExtensions?.('collab')}
            >
              {collabTeam.members.slice(0, 6).map((m) => (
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
          <button
            type="button"
            className={`rbs-ico-btn${workspace === 'store' ? ' active' : ''}`}
            title="PRISM Asset Store (Epic Games Fab)"
            aria-label="PRISM Asset Store"
            onClick={() => (workspace === 'store' ? closeAssetStore() : openAssetStore())}
          >
            <PrismIcons.Boxes3 size={14} />
          </button>
          <button
            type="button"
            className="rbs-ico-btn"
            title={showKbd ? `${t('topSave')} (Ctrl+S)` : t('topSave')}
            aria-label={t('topSave')}
            onClick={onSave}
          >
            <PrismIcons.Save size={14} />
          </button>
          <button
            type="button"
            className="rbs-ico-btn"
            title={t('settings')}
            aria-label={t('settings')}
            onClick={() => setSettingsOpen(true)}
          >
            <PrismIcons.Settings size={14} />
          </button>
        </div>
      </div>

      {/* Row 2: Roblox Studio Big Icon-Above-Label Ribbon */}
      <div className="topbar-main rbs-ribbon" role="toolbar" aria-label="Ferramentas da aba ativa">
        <div className="rbs-ribbon-scroll">
          {/* Core Transform group matching Roblox Studio left section */}
          <div className="rbs-group">
            <RibbonBtn
              label="Selecionar"
              icon={PrismIcons.Compass}
              active={tool === 'select'}
              onClick={() => setTool('select')}
            />
            <RibbonBtn
              label="Mover"
              icon={PrismIcons.Move}
              active={tool === 'move'}
              title={showKbd ? 'Mover (G)' : 'Mover'}
              onClick={() => setTool('move')}
            />
            <RibbonBtn
              label="Escalar"
              icon={PrismIcons.Expand}
              active={tool === 'scale'}
              title={showKbd ? 'Escalar (S)' : 'Escalar'}
              onClick={() => setTool('scale')}
            />
            <RibbonBtn
              label="Girar"
              icon={PrismIcons.Redo}
              active={tool === 'rotate'}
              title={showKbd ? 'Girar (R)' : 'Girar'}
              onClick={() => setTool('rotate')}
            />
            <RibbonBtn
              label={transformSpace === 'world' ? 'Global' : 'Local'}
              icon={PrismIcons.Globe}
              active={transformSpace === 'local'}
              title={`Espaço de transformação: ${transformSpace === 'world' ? 'Global' : 'Local'}`}
              onClick={() => setTransformSpace(transformSpace === 'world' ? 'local' : 'world')}
            />
          </div>

          <span className="rbs-sep" aria-hidden="true" />

          {/* Stacked Snap & Grid Controls (exact Roblox Studio double-row pills) */}
          <div className="rbs-snap-stack">
            <label className="rbs-snap-row" title="Ativar/desativar encaixe (Snap)">
              <input
                type="checkbox"
                checked={snap}
                onChange={(e) => setSnap(e.target.checked)}
              />
              <span className={`rbs-snap-pill${snap ? ' active' : ''}`}>
                <PrismIcons.Move size={10} />
                <span>{snap ? 'Snap ON' : 'Snap OFF'}</span>
              </span>
            </label>
            <label className="rbs-snap-row" title="Exibir/ocultar grade do piso">
              <input
                type="checkbox"
                checked={showGrid}
                onChange={(e) => setShowGrid(e.target.checked)}
              />
              <span className={`rbs-snap-pill${showGrid ? ' active' : ''}`}>
                <PrismIcons.LayoutCells size={10} />
                <span>{showGrid ? 'Grade ON' : 'Grade OFF'}</span>
              </span>
            </label>
          </div>

          <span className="rbs-sep" aria-hidden="true" />

          {/* Contextual tools per active Ribbon tab */}
          {ribbonTab === 'home' && (
            <div className="rbs-group">
              <RibbonBtn label="Desfazer" icon={PrismIcons.Undo} disabled={!past} onClick={undo} title={showKbd ? 'Desfazer (Ctrl+Z)' : 'Desfazer'} />
              <RibbonBtn label="Refazer" icon={PrismIcons.Redo} disabled={!future} onClick={redo} title={showKbd ? 'Refazer (Ctrl+Shift+Z)' : 'Refazer'} />
              <span className="rbs-sep" aria-hidden="true" />
              <RibbonBtn
                label={is2d ? 'Cena 2D' : 'Cena 3D'}
                icon={is2d ? PrismIcons.Square : PrismIcons.Cube}
                active
                accent="blue"
                title={`Alternar entre 2D e 3D (atual: ${is2d ? '2D' : '3D'})`}
                onClick={() => setEngineMode(is2d ? '3d' : '2d')}
              />
              <RibbonBtn label="Importar" icon={PrismIcons.Upload} onClick={is2d ? () => onAddImage2D?.() : onImportModel} />
              <RibbonBtn label="Duplicar" icon={PrismIcons.Copy} disabled={!selection.objectIds.length} onClick={duplicateSelected} />
              <RibbonBtn label="Excluir" icon={PrismIcons.Trash} disabled={!canDelete} onClick={handleTopDelete} accent={canDelete ? 'red' : undefined} />
              <span className="rbs-sep" aria-hidden="true" />
              <RibbonBtn label="Focar" icon={PrismIcons.Target} onClick={() => getViewportRenderer()?.focusSelection()} title={showKbd ? 'Focar seleção (F)' : 'Focar seleção'} />
              <RibbonBtn label="Colisores" icon={PrismIcons.ShieldCheck} active={showColliders} onClick={() => setShowColliders(!showColliders)} />
              <RibbonBtn label="Tela Cheia" icon={PrismIcons.Expand} active={effectiveFullscreen} onClick={toggleFullscreen} />
              <RibbonBtn label="Projetos" icon={PrismIcons.FolderOpen} onClick={onBack} />
            </div>
          )}

          {ribbonTab === 'model' && (
            <div className="rbs-group">
              <RibbonBtn label="Cubo" icon={PrismIcons.Cube} onClick={() => addPrimitive('cube')} />
              <RibbonBtn label="Esfera" icon={PrismIcons.Circle} onClick={() => addPrimitive('sphere')} />
              <RibbonBtn label="Plano" icon={PrismIcons.LayoutCells} onClick={() => addPrimitive('plane')} />
              <RibbonBtn label="Cilindro" icon={PrismIcons.Circle} onClick={() => addPrimitive('cylinder')} />
              <RibbonBtn label="Luz" icon={PrismIcons.Sun} onClick={() => addLight('directional')} />
              <RibbonBtn label="Câmera" icon={PrismIcons.Camera} onClick={() => addCamera(is2d ? undefined : 'camera3d')} />
              <span className="rbs-sep" aria-hidden="true" />
              {!is2d && (
                <>
                  <RibbonBtn label="Edição" icon={PrismIcons.Frame} active={mode === 'edit'} onClick={() => setMode(mode === 'edit' ? 'object' : 'edit')} />
                  <RibbonBtn label="Escultura" icon={PrismIcons.Brush} active={workspace === 'sculpt'} onClick={() => setWorkspace('sculpt')} />
                  <RibbonBtn label="Terreno" icon={PrismIcons.Terrain} active={mode === 'terrain'} onClick={enterTerrainMode} />
                </>
              )}
              <RibbonBtn label="Material" icon={PrismIcons.Palette} active={shading === 'material'} onClick={() => setShading('material')} />
              <RibbonBtn label="Sólido" icon={PrismIcons.Cube} active={shading === 'solid'} onClick={() => setShading('solid')} />
              <RibbonBtn label="Arame" icon={PrismIcons.LayoutCells} active={shading === 'wireframe'} onClick={() => setShading('wireframe')} />
              <RibbonBtn label="Render" icon={PrismIcons.Sun} active={shading === 'rendered'} onClick={() => setShading('rendered')} />
            </div>
          )}

          {ribbonTab === 'avatar' && (
            <div className="rbs-group">
              <RibbonBtn label="Personagem" icon={PrismIcons.Person} accent="amber" onClick={addCharacter} />
              <RibbonBtn label="Esqueleto" icon={PrismIcons.PersonRig} accent="amber" onClick={addArmature} />
              <RibbonBtn label="Rig / Pose" icon={PrismIcons.Compass} active={workspace === 'rig'} onClick={() => setWorkspace('rig')} />
              <RibbonBtn label="Animação" icon={PrismIcons.Filmstrip} onClick={() => openDockTab('anim')} />
              <span className="rbs-sep" aria-hidden="true" />
              <RibbonBtn label="VFX" icon={PrismIcons.Flame} onClick={() => addVfx({ openEditor: true })} />
              <RibbonBtn label="Partículas" icon={PrismIcons.Cloud} onClick={addParticles} />
              <RibbonBtn label="Tecido" icon={PrismIcons.Layers} onClick={addCloth} />
              <RibbonBtn label="Cabelo" icon={PrismIcons.Brush} onClick={addHair} />
            </div>
          )}

          {ribbonTab === 'ui' && (
            <div className="rbs-group">
              <RibbonBtn label="Texto" icon={PrismIcons.FileText} onClick={() => addUi2D('label', selection.objectIds[0] ?? null)} />
              <RibbonBtn label="Botão" icon={PrismIcons.Square} onClick={() => addUi2D('button', selection.objectIds[0] ?? null)} />
              <RibbonBtn label="Painel" icon={PrismIcons.LayoutCells} onClick={() => addUi2D('panel', selection.objectIds[0] ?? null)} />
              <RibbonBtn label="Barra" icon={PrismIcons.Sliders} onClick={() => addUi2D('progress_bar', selection.objectIds[0] ?? null)} />
              <RibbonBtn label="Imagem" icon={PrismIcons.Picture} onClick={() => addUi2D('texture_rect', selection.objectIds[0] ?? null)} />
              <RibbonBtn label="VBox" icon={PrismIcons.Layers} onClick={() => addUi2D('vbox', selection.objectIds[0] ?? null)} />
              <RibbonBtn label="HBox" icon={PrismIcons.Layers} onClick={() => addUi2D('hbox', selection.objectIds[0] ?? null)} />
              <span className="rbs-sep" aria-hidden="true" />
              <RibbonBtn label="Sprite 2D" icon={PrismIcons.Picture} onClick={() => onAddImage2D?.()} />
              <RibbonBtn label="Overlay" icon={PrismIcons.Eye} active={showOverlays} onClick={() => setShowOverlays(!showOverlays)} />
            </div>
          )}

          {ribbonTab === 'script' && (
            <div className="rbs-group">
              <RibbonBtn label="PRISM Script" icon={PrismIcons.Code} onClick={() => openPsEditor()} />
              <RibbonBtn label="Visual" icon={PrismIcons.NodesRight} onClick={openBlueprintWorkspace} />
              <RibbonBtn label="Editor Nós" icon={PrismIcons.NodesRight} active={workspace === 'nodes'} onClick={() => setWorkspace(workspace === 'nodes' ? 'layout' : 'nodes')} />
              <span className="rbs-sep" aria-hidden="true" />
              <RibbonBtn label="Saída" icon={PrismIcons.Terminal} active={bottomTab === 'console'} onClick={() => openDockTab('console')} />
              <RibbonBtn label="Depurador" icon={PrismIcons.Bug} active={bottomTab === 'profiler'} onClick={() => openDockTab('profiler')} />
              <RibbonBtn label="Áudio" icon={PrismIcons.Volume} active={bottomTab === 'audio'} onClick={() => openDockTab('audio')} />
              <RibbonBtn label="Shader" icon={PrismIcons.Droplet} active={bottomTab === 'shader'} onClick={() => openDockTab('shader')} />
            </div>
          )}

          {ribbonTab === 'plugins' && (
            <div className="rbs-group">
              <RibbonBtn label="Plugins" icon={PrismIcons.Puzzle} onClick={() => onOpenExtensions?.('extensions')} />
              <RibbonBtn label="Exportar" icon={PrismIcons.Box} onClick={() => onOpenExportDialog?.()} />
              <RibbonBtn label="Snapshot" icon={PrismIcons.Picture} onClick={onRenderImage} />
              <RibbonBtn label="Skybox" icon={PrismIcons.Sun} onClick={onImportSkybox} />
              <RibbonBtn label="Projetos" icon={PrismIcons.FolderOpen} onClick={onBack} />
            </div>
          )}
        </div>
      </div>

      {/* Category Submenu Portal (opened from Menu dropdown) */}
      {openMenu && menuPos && createPortal(
        <div
          className="menu-pop menu-pop-portal"
          role="menu"
          aria-label={openMenu}
          style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, width: 264, maxHeight: 'min(76vh, 560px)' }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {renderMenuContent(openMenu)}
        </div>,
        document.body,
      )}

      {menuDropdownOpen && (
        <div
          className="rbs-menu-backdrop"
          onPointerDown={() => { setMenuDropdownOpen(false); setOpenMenu(null); }}
        />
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
