import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity, ArrowUpFromLine, AudioLines, Award, Bone, Box, Brush, Camera, Check,
  Circle, Clapperboard, Code2, Component, Copy, CopyPlus, Eye, EyeOff, FileText, Film,
  FlipHorizontal2, Focus, FolderOpen, Grid2x2, Image as ImageIcon,
  Info, KeyRound, Keyboard, Layers, LayoutDashboard, Lock, Maximize2, Minimize2,
  Mountain, MousePointer2, Move3d, Package, PaintBucket, Palette, Pause, Play,
  Plug, Plus, Puzzle, Redo2, Rotate3d, RotateCcw, Save, SaveAll, Scaling, Scan,
  Scissors, Settings, Shield, SlidersHorizontal, Square, SquareDashed, Sun, Terminal,
  Trash2, Undo2, Unlock, Upload, UserRound, Wind, Workflow,
} from 'lucide-react';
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
import type { ToolId, Workspace } from '../../types';

const WORKSPACES: Array<{ id: Workspace; labelKey: TKey; icon: any }> = [
  { id: 'layout', labelKey: 'wsLayout', icon: LayoutDashboard },
  { id: 'model', labelKey: 'wsModel', icon: Box },
  { id: 'rig', labelKey: 'wsRig', icon: Bone },
  { id: 'shading', labelKey: 'wsShading', icon: Palette },
  { id: 'nodes', labelKey: 'wsNodes', icon: Workflow },
  { id: 'fx', labelKey: 'wsFx', icon: Wind },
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
  onOpenExtensions?: (tab: 'extensions' | 'mcp') => void;
  isEditorFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

export function TopBar({
  onSave, onSaveAll, onBack, onImportModel, onImportSkybox, onRenderImage,
  onOpenExportDialog, onAddImage2D, onOpenExtensions,
  isEditorFullscreen, onToggleFullscreen,
}: Props) {
  const t = useT();
  const setSettingsOpen = useSettings((s) => s.setOpen);
  const project = useStudio((s) => s.project);
  const workspace = useStudio((s) => s.workspace);
  const setWorkspace = useStudio((s) => s.setWorkspace);
  const setEngineMode = useStudio((s) => s.setEngineMode);
  const openBlueprintWorkspace = useStudio((s) => s.openBlueprintWorkspace);
  const openLuauEditor = useStudio((s) => s.openLuauEditor);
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
  const addPrimitive = useStudio((s) => s.addPrimitive);
  const addLight = useStudio((s) => s.addLight);
  const addCamera = useStudio((s) => s.addCamera);
  const addArmature = useStudio((s) => s.addArmature);
  const addCharacter = useStudio((s) => s.addCharacter);
  const addParticles = useStudio((s) => s.addParticles);
  const addCloth = useStudio((s) => s.addCloth);
  const addHair = useStudio((s) => s.addHair);
  const addEmpty = useStudio((s) => s.addEmpty);
  const addUi2D = useStudio((s) => s.addUi2D);
  const duplicateSelected = useStudio((s) => s.duplicateSelected);
  const duplicateHierarchy = useStudio((s) => s.duplicateHierarchy);
  const setModelBrowserOpen = useStudio((s) => s.setModelBrowserOpen);
  const deleteSelected = useStudio((s) => s.deleteSelected);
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
      {kbd && <span className="kbd">{kbd}</span>}
    </button>
  );

  const renderMenuContent = (cat: MenuCategoryId) => {
    switch (cat) {
      case 'file':
        return (
          <>
            <Row label="Salvar projeto" kbd="Ctrl+S" icon={Save} onClick={() => run(onSave)} />
            <Row label="Salvar tudo" kbd="Ctrl+Shift+S" icon={SaveAll} onClick={() => run(() => (onSaveAll ?? onSave)())} />
            <div className="menu-sep" />
            {!is2d && (
              <>
                <Row label="Biblioteca de Recursos 3D" icon={Package} onClick={() => run(() => setModelBrowserOpen(true))} />
                <Row label="Import model" icon={Upload} onClick={() => run(onImportModel)} />
                <Row label="Import skybox" icon={Sun} onClick={() => run(onImportSkybox)} />
              </>
            )}
            <Row label="Importar Imagem / Sprite 2D" icon={ImageIcon} onClick={() => run(() => onAddImage2D?.())} />
            <div className="menu-sep" />
            <Row label="Exportar projeto" icon={Package} onClick={() => run(() => onOpenExportDialog?.())} />
            <Row label={t('settings')} icon={Settings} onClick={() => run(() => setSettingsOpen(true))} />
            <div className="menu-sep" />
            <Row label={t('supportBack')} icon={FolderOpen} onClick={() => run(onBack)} />
          </>
        );
      case 'edit':
        return (
          <>
            <Row label="Undo" kbd="Ctrl+Z" icon={Undo2} disabled={!past} onClick={() => run(undo)} />
            <Row label="Redo" kbd="Ctrl+Shift+Z" icon={Redo2} disabled={!future} onClick={() => run(redo)} />
            <div className="menu-sep" />
            <Row label="Duplicate selection" kbd="Shift+D" icon={Copy} disabled={!selection.objectIds.length} onClick={() => run(duplicateSelected)} />
            <Row label="Duplicate hierarchy" icon={CopyPlus} disabled={!selection.objectIds.length} onClick={() => run(() => duplicateHierarchy())} />
            <Row
              label={mode === 'edit' ? 'Delete selected geometry' : 'Delete selection'}
              kbd="Del"
              icon={Trash2}
              disabled={!selection.objectIds.length}
              onClick={() => run(mode === 'edit' ? deleteGeometrySelection : deleteSelected)}
              danger
            />
            <div className="menu-sep" />
            <Row label="Select all" kbd="A" icon={MousePointer2} onClick={() => run(mode === 'edit' ? selectAllGeometry : () => setSelection(modeObjects.map((o) => o.id)))} />
            {!is2d && <Row label="Select linked (Island)" kbd="L" icon={Box} disabled={mode !== 'edit'} onClick={() => run(() => selectLinkedGeometry())} />}
            <Row label="Hide selected" kbd="H" icon={EyeOff} disabled={!selection.objectIds.length} onClick={() => run(hideSelected)} />
            <Row label="Isolate selected" kbd="Shift+H" icon={Eye} disabled={!selection.objectIds.length} onClick={() => run(hideUnselected)} />
            <Row label="Reveal hidden" kbd="Alt+H" icon={Eye} onClick={() => run(revealHidden)} />
            <Row label="Clear selection" kbd="Alt+A" icon={Circle} disabled={!selection.objectIds.length} onClick={() => run(() => setSelection([]))} />
            <div className="menu-sep" />
            <Row label={`Auto-key: ${autoKey ? 'on' : 'off'}`} icon={autoKey ? Check : Circle} onClick={() => run(() => setAutoKey(!autoKey))} />
            <Row label={`Snap: ${snap ? 'on' : 'off'}`} icon={snap ? Check : Circle} onClick={() => run(() => setSnap(!snap))} />
            <div className="menu-sep" />
            <div className="menu-title">Modo da Cena</div>
            <Row label="Modo 2D (Ortográfico XY)" icon={engineMode === '2d' ? Check : Square} onClick={() => run(() => setEngineMode('2d'))} />
            <Row label="Modo 3D (Perspectiva XYZ)" icon={engineMode === '3d' ? Check : Box} onClick={() => run(() => setEngineMode('3d'))} />
            <div className="menu-sep" />
            <Row label={t('settings')} icon={Settings} onClick={() => run(() => setSettingsOpen(true))} />
          </>
        );
      case 'create':
        return (
          <>
            {is2d ? (
              <>
                <div className="menu-title">Interface 2D</div>
                <Row label="Label (Texto)" icon={Plus} onClick={() => run(() => addUi2D('label', selection.objectIds[0] ?? null))} />
                <Row label="Button (Botão)" icon={Square} onClick={() => run(() => addUi2D('button', selection.objectIds[0] ?? null))} />
                <Row label="ProgressBar" icon={SlidersHorizontal} onClick={() => run(() => addUi2D('progress_bar', selection.objectIds[0] ?? null))} />
                <Row label="TextureRect (Imagem UI)" icon={ImageIcon} onClick={() => run(() => addUi2D('texture_rect', selection.objectIds[0] ?? null))} />
                <Row label="ColorRect" icon={Square} onClick={() => run(() => addUi2D('color_rect', selection.objectIds[0] ?? null))} />
                <Row label="LineEdit (Campo)" icon={Square} onClick={() => run(() => addUi2D('line_edit', selection.objectIds[0] ?? null))} />
                <Row label="CheckBox" icon={Check} onClick={() => run(() => addUi2D('check_box', selection.objectIds[0] ?? null))} />
                <Row label="HSlider" icon={SlidersHorizontal} onClick={() => run(() => addUi2D('slider', selection.objectIds[0] ?? null))} />
                <div className="menu-sep" />
                <div className="menu-title">Containers 2D</div>
                <Row label="Panel" icon={LayoutDashboard} onClick={() => run(() => addUi2D('panel', selection.objectIds[0] ?? null))} />
                <Row label="VBoxContainer" icon={Layers} onClick={() => run(() => addUi2D('vbox', selection.objectIds[0] ?? null))} />
                <Row label="HBoxContainer" icon={Layers} onClick={() => run(() => addUi2D('hbox', selection.objectIds[0] ?? null))} />
                <Row label="GridContainer" icon={Grid2x2} onClick={() => run(() => addUi2D('grid', selection.objectIds[0] ?? null))} />
                <Row label="CenterContainer" icon={LayoutDashboard} onClick={() => run(() => addUi2D('center', selection.objectIds[0] ?? null))} />
                <Row label="MarginContainer" icon={SquareDashed} onClick={() => run(() => addUi2D('margin', selection.objectIds[0] ?? null))} />
                <div className="menu-sep" />
                <div className="menu-title">Elementos 2D</div>
                <Row label="Imagem / Sprite 2D" icon={ImageIcon} onClick={() => run(() => onAddImage2D?.())} />
                <Row label="Camera 2D" icon={Camera} onClick={() => run(addCamera)} />
                <Row label="Empty 2D" icon={Plus} onClick={() => run(addEmpty)} />
                <div className="menu-sep" />
                <div className="menu-title">Iluminação</div>
                <Row label="Ambient light" icon={Sun} onClick={() => run(() => addLight('ambient'))} />
                <Row label="Point light" icon={Sun} onClick={() => run(() => addLight('point'))} />
                <Row label="Directional light" icon={Sun} onClick={() => run(() => addLight('directional'))} />
              </>
            ) : (
              <>
                <div className="menu-title">Meshes</div>
                <Row label="Cube" icon={Box} onClick={() => run(() => addPrimitive('cube'))} />
                <Row label="Plane" icon={Grid2x2} onClick={() => run(() => addPrimitive('plane'))} />
                <Row label="Grid" icon={Grid2x2} onClick={() => run(() => addPrimitive('grid'))} />
                <Row label="Circle" icon={Circle} onClick={() => run(() => addPrimitive('circle'))} />
                <Row label="Sphere" icon={Circle} onClick={() => run(() => addPrimitive('sphere'))} />
                <Row label="Icosphere" icon={Circle} onClick={() => run(() => addPrimitive('icosphere'))} />
                <Row label="Cylinder" icon={Circle} onClick={() => run(() => addPrimitive('cylinder'))} />
                <Row label="Cone" icon={Circle} onClick={() => run(() => addPrimitive('cone'))} />
                <Row label="Torus" icon={Circle} onClick={() => run(() => addPrimitive('torus'))} />
                <Row label="Capsule" icon={Circle} onClick={() => run(() => addPrimitive('capsule'))} />
                <div className="menu-sep" />
                <div className="menu-title">Scene</div>
                <Row label="Point light" icon={Sun} onClick={() => run(() => addLight('point'))} />
                <Row label="Directional light" icon={Sun} onClick={() => run(() => addLight('directional'))} />
                <Row label="Spot light" icon={Sun} onClick={() => run(() => addLight('spot'))} />
                <Row label="Area light" icon={Sun} onClick={() => run(() => addLight('area'))} />
                <Row label="Ambient light" icon={Sun} onClick={() => run(() => addLight('ambient'))} />
                <Row label="Camera3D" icon={Camera} onClick={() => run(() => addCamera('camera3d'))} />
                <Row label="XRCamera3D" icon={Camera} onClick={() => run(() => addCamera('xrcamera3d'))} />
                <Row label="Empty" icon={Plus} onClick={() => run(addEmpty)} />
                <div className="menu-sep" />
                <div className="menu-title">Effects</div>
                <Row label="Particles" icon={Wind} onClick={() => run(addParticles)} />
                <Row label="Cloth" icon={Layers} onClick={() => run(addCloth)} />
                <Row label="Hair" icon={Wind} onClick={() => run(addHair)} />
                <div className="menu-sep" />
                <div className="menu-title">2D &amp; Interface UI</div>
                <Row label="Imagem / Sprite 2D" icon={ImageIcon} onClick={() => run(() => onAddImage2D?.())} />
                <Row label="Label (Texto 2D)" icon={Plus} onClick={() => run(() => addUi2D('label', selection.objectIds[0] ?? null))} />
                <Row label="Button (Botão 2D)" icon={Square} onClick={() => run(() => addUi2D('button', selection.objectIds[0] ?? null))} />
                <Row label="ProgressBar (2D)" icon={SlidersHorizontal} onClick={() => run(() => addUi2D('progress_bar', selection.objectIds[0] ?? null))} />
                <Row label="TextureRect (Imagem UI)" icon={ImageIcon} onClick={() => run(() => addUi2D('texture_rect', selection.objectIds[0] ?? null))} />
                <Row label="Panel (Painel 2D)" icon={LayoutDashboard} onClick={() => run(() => addUi2D('panel', selection.objectIds[0] ?? null))} />
              </>
            )}
          </>
        );
      case 'object':
        return (
          <>
            <Row label="Object mode" kbd="Tab" icon={mode === 'object' ? Check : Box} onClick={() => run(() => setMode('object'))} />
            {!is2d && (
              <>
                <Row label="Edit mode" kbd="Tab" icon={mode === 'edit' ? Check : SquareDashed} onClick={() => run(() => setMode('edit'))} />
                <Row label="Sculpt mode" icon={Brush} onClick={() => run(() => setWorkspace('sculpt'))} />
                <Row label="Editor de Terreno" icon={mode === 'terrain' ? Check : Mountain} onClick={() => run(enterTerrainMode)} />
              </>
            )}
            <div className="menu-sep" />
            <div className="menu-title">Transform</div>
            <Row label="Move" kbd="G" icon={Move3d} onClick={() => run(() => setTool('move'))} />
            <Row label="Rotate" kbd="R" icon={Rotate3d} onClick={() => run(() => setTool('rotate'))} />
            <Row label="Scale" kbd="S" icon={Scaling} onClick={() => run(() => setTool('scale'))} />
            <Row label={`Space: ${transformSpace === 'world' ? 'World' : 'Local'}`} icon={RotateCcw} onClick={() => run(() => setTransformSpace(transformSpace === 'world' ? 'local' : 'world'))} />
            <Row label="Reset transform" icon={RotateCcw} disabled={!selection.objectIds.length} onClick={() => run(resetSelectedTransforms)} />
            <Row label="Focus selection" kbd="F" icon={Focus} onClick={() => run(() => getViewportRenderer()?.focusSelection())} />
            <div className="menu-sep" />
            <div className="menu-title">State</div>
            <Row label="Toggle visibility" icon={selectedObjects[0]?.visible === false ? Eye : EyeOff} disabled={!selection.objectIds.length} onClick={() => run(() => selection.objectIds.forEach(toggleVisible))} />
            <Row label="Toggle lock" icon={selectedObjects[0]?.locked ? Unlock : Lock} disabled={!selection.objectIds.length} onClick={() => run(() => selection.objectIds.forEach(toggleLock))} />
            {!is2d && (
              <>
                <div className="menu-sep" />
                <div className="menu-title">Mesh &amp; Parts</div>
                <Row label="Extrude" kbd="E" icon={ArrowUpFromLine} onClick={() => run(() => runMesh('extrude'))} />
                <Row label="Inset face" kbd="I" icon={SquareDashed} onClick={() => run(() => runMesh('inset'))} />
                <Row label="Subdivide" icon={Grid2x2} onClick={() => run(() => runMesh('subdivide'))} />
                <Row label="Loop cut" icon={Scissors} onClick={() => run(() => runMesh('loopcut'))} />
                <Row label="Merge" icon={Component} onClick={() => run(() => runMesh('merge'))} />
                <Row label="Flip normals" icon={FlipHorizontal2} onClick={() => run(() => runMesh('flip'))} />
                <Row label="Fill hole" icon={PaintBucket} onClick={() => run(() => runMesh('fill'))} />
                <div className="menu-sep" />
                <Row label="Separate selection" kbd="P" icon={Layers} disabled={mode !== 'edit'} onClick={() => run(() => separateSelectedGeometry('selection'))} />
                <Row label="Separate loose parts" icon={Layers} disabled={!selection.objectIds.length} onClick={() => run(() => separateSelectedGeometry('loose'))} />
              </>
            )}
          </>
        );
      case 'animation':
        return (
          <>
            <Row label="Play Game" kbd="Space" icon={Play} onClick={() => run(startPlay)} />
            <Row label="Pause" kbd="Space" icon={Pause} disabled={!isPlaying} onClick={() => run(pausePlay)} />
            <Row label="Stop & restore" kbd="Esc" icon={Square} disabled={playStatus === 'stopped'} onClick={() => run(stopPlay)} />
            <Row label="Restart" icon={RotateCcw} onClick={() => run(restartPlay)} />
            <div className="menu-sep" />
            <Row label="Editor de Animação" icon={Clapperboard} onClick={() => run(() => setBottomTab('anim'))} />
            <Row label="Dope Sheet" icon={Film} onClick={() => run(() => setBottomTab('dope'))} />
            <Row label="Graph Editor" icon={Activity} onClick={() => run(() => setBottomTab('graph'))} />
            <Row label="Áudio & Lip Sync" icon={AudioLines} onClick={() => run(() => setBottomTab('audio'))} />
            <div className="menu-sep" />
            <Row label="Exportar projeto" icon={Package} onClick={() => run(() => onOpenExportDialog?.())} />
            <Row label="Console" icon={Terminal} onClick={() => run(() => setBottomTab('console'))} />
          </>
        );
      case 'rigging':
        return (
          <>
            <Row label="Rigging Workspace" icon={Bone} onClick={() => run(() => setWorkspace('rig'))} />
            <div className="menu-sep" />
            <Row label="Add humanoid armature" icon={Bone} onClick={() => run(addArmature)} />
            <Row label="Add base character" icon={UserRound} onClick={() => run(addCharacter)} />
            <div className="menu-sep" />
            <Row
              label="Select armature"
              icon={MousePointer2}
              disabled={!firstArmature}
              onClick={() => run(() => { if (firstArmature) setSelection([firstArmature.id]); })}
            />
            <Row
              label="Reset pose"
              icon={RotateCcw}
              disabled={!selectedArmature}
              onClick={() => run(() => { if (selectedArmature) resetPose(selectedArmature.id); })}
            />
            <Row
              label="Keyframe selected bone"
              icon={KeyRound}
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
            <Row label="Snapshot PNG" icon={ImageIcon} onClick={() => run(onRenderImage)} />
            <div className="menu-sep" />
            <div className="menu-title">Shading</div>
            <Row label="Material" icon={shading === 'material' ? Check : Palette} onClick={() => run(() => setShading('material'))} />
            <Row label="Solid" icon={shading === 'solid' ? Check : Box} onClick={() => run(() => setShading('solid'))} />
            <Row label="Wireframe" icon={shading === 'wireframe' ? Check : Grid2x2} onClick={() => run(() => setShading('wireframe'))} />
            <Row label="Rendered" icon={shading === 'rendered' ? Check : Sun} onClick={() => run(() => setShading('rendered'))} />
            <div className="menu-sep" />
            <Row label="View through camera" icon={cameraView ? Check : Camera} disabled={!activeCameraId} onClick={() => run(() => setCameraView(!cameraView))} />
            <Row label="Orthographic view" kbd="5" icon={orthographic ? Check : Square} onClick={() => run(() => setOrthographic(!orthographic))} />
            <Row label="Overlays" icon={showOverlays ? Check : Eye} onClick={() => run(() => setShowOverlays(!showOverlays))} />
            <Row label="Floor grid" icon={showGrid ? Check : Grid2x2} onClick={() => run(() => setShowGrid(!showGrid))} />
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
                icon={workspace === w.id ? Check : w.icon}
                onClick={() => run(() => setWorkspace(w.id))}
              />
            ))}
            <Row label="Visual Scripting (Blueprints)" kbd="Ctrl+B" icon={Workflow} onClick={() => run(openBlueprintWorkspace)} />
            <Row label="Scripts Luau (Código)" icon={Code2} onClick={() => run(() => openLuauEditor())} />
            <div className="menu-sep" />
            <div className="menu-title">Painéis Inferiores</div>
            <Row label="Editor de Animação" icon={bottomTab === 'anim' ? Check : Clapperboard} onClick={() => run(() => { setBottomTab('anim'); window.dispatchEvent(new CustomEvent('orvia:open-dock')); })} />
            <Row label="Dope Sheet" icon={bottomTab === 'dope' ? Check : Film} onClick={() => run(() => { setBottomTab('dope'); window.dispatchEvent(new CustomEvent('orvia:open-dock')); })} />
            <Row label="Graph Editor" icon={bottomTab === 'graph' ? Check : Activity} onClick={() => run(() => { setBottomTab('graph'); window.dispatchEvent(new CustomEvent('orvia:open-dock')); })} />
            <Row label="Áudio & Lip Sync" icon={bottomTab === 'audio' ? Check : AudioLines} onClick={() => run(() => { setBottomTab('audio'); window.dispatchEvent(new CustomEvent('orvia:open-dock')); })} />
            <Row label="Console" icon={bottomTab === 'console' ? Check : Terminal} onClick={() => run(() => { setBottomTab('console'); window.dispatchEvent(new CustomEvent('orvia:open-dock')); })} />
            <div className="menu-sep" />
            <div className="menu-title">Integrations</div>
            <Row label="Extensions & Plugins" icon={Puzzle} onClick={() => run(() => onOpenExtensions?.('extensions'))} />
            <Row label="MCP (External Tools)" icon={Plug} onClick={() => run(() => onOpenExtensions?.('mcp'))} />
            <div className="menu-sep" />
            <Row label={screenMode ? 'Sair do Modo Tela' : 'Modo Tela (Viewport 3D)'} icon={screenMode ? Check : Maximize2} onClick={() => run(toggleScreenMode)} />
            <Row label={effectiveFullscreen ? 'Sair da tela cheia' : 'Tela cheia do editor'} icon={effectiveFullscreen ? Minimize2 : Maximize2} onClick={() => run(toggleFullscreen)} />
          </>
        );
      case 'help':
        return (
          <>
            <Row label="Atalhos de teclado" icon={Keyboard} onClick={() => run(() => setHelpModal('shortcuts'))} />
            <div className="menu-sep" />
            <Row label="Sobre a ORVIA ENGINE" icon={Info} onClick={() => run(() => openAboutLegal('about'))} />
            <Row label="Créditos e Licenças" icon={Award} onClick={() => run(() => openAboutLegal('credits'))} />
            <div className="menu-sep" />
            <Row label="Termos de Uso" icon={FileText} onClick={() => run(() => openAboutLegal('terms'))} />
            <Row label="Política de Privacidade" icon={Shield} onClick={() => run(() => openAboutLegal('privacy'))} />
          </>
        );
    }
  };

  return (
    <header className="topbar topbar-two-row" ref={barRef}>
      {/* Row 1: ORVIA Brand + Menu Categories | Models + Settings */}
      <div className="topbar-strip">
        <Brand compact />

        <div className="menubar" role="menubar" aria-label="Menus do Orvia Engine">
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
          {!is2d && (
            <button
              type="button"
              className="topbar-lib-btn"
              title="Biblioteca de Recursos 3D"
              onClick={() => setModelBrowserOpen(true)}
            >
              <Package size={12} />
              <span className="tb-hide-md">{t('topModels')}</span>
            </button>
          )}
          <button
            type="button"
            className={`iconbtn tb-btn${effectiveFullscreen ? ' active' : ''}`}
            title={effectiveFullscreen ? 'Sair da tela cheia (Esc)' : 'Tela cheia do editor'}
            aria-label={effectiveFullscreen ? 'Sair da tela cheia' : 'Tela cheia do editor'}
            onClick={toggleFullscreen}
          >
            {effectiveFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button
            type="button"
            className="iconbtn tb-btn"
            title={t('settings')}
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={13} />
          </button>
        </div>
      </div>

      {/* Row 2: Quick Tools & Workspaces | Play Cluster | Projects & Save Actions */}
      <div className="topbar-main">
        <div className="topbar-left">
          <div className="tb-group" role="group" aria-label="Histórico">
            <button type="button" className="iconbtn tb-btn" title="Desfazer (Ctrl+Z)" disabled={!past} onClick={undo}>
              <Undo2 size={13} />
            </button>
            <button type="button" className="iconbtn tb-btn" title="Refazer (Ctrl+Shift+Z)" disabled={!future} onClick={redo}>
              <Redo2 size={13} />
            </button>
          </div>

          <span className="tb-sep" aria-hidden="true" />

          <div className="tb-group tb-dim-switch" role="group" aria-label="Modo 2D ou 3D">
            <button
              type="button"
              className={engineMode === '2d' ? 'active dim-2d' : ''}
              title="Alternar para cena 2D (Ortográfico XY)"
              onClick={() => setEngineMode('2d')}
            >
              <Square size={10} />
              <span>2D</span>
            </button>
            <button
              type="button"
              className={engineMode === '3d' ? 'active dim-3d' : ''}
              title="Alternar para cena 3D (Perspectiva XYZ)"
              onClick={() => setEngineMode('3d')}
            >
              <Box size={10} />
              <span>3D</span>
            </button>
          </div>

          <nav className="workspace-tabs" aria-label="Áreas de trabalho">
            {visibleWorkspaces.map((w) => {
              const Icon = w.icon;
              const wsLabel = t(w.labelKey);
              return (
                <button
                  key={w.id}
                  type="button"
                  className={`ws-tab${workspace === w.id ? ' active' : ''}`}
                  title={wsLabel}
                  onClick={() => setWorkspace(w.id)}
                >
                  <Icon size={12} />
                  <span>{wsLabel}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="topbar-right">
          <div className="topbar-play-cluster" role="group" aria-label="Execução do jogo">
            <button
              type="button"
              className={`topbar-play-btn${isPlaying ? ' is-active' : ''}`}
              title={`${t('topPlay')} (Espaço)`}
              aria-pressed={isPlaying}
              onClick={startPlay}
            >
              <Play size={11} fill="currentColor" />
              <span>{t('topPlay')}</span>
            </button>
            <button
              type="button"
              className={`topbar-pause-btn${isPaused ? ' is-active' : ''}`}
              title={`${t('topPause')} (Espaço)`}
              aria-pressed={isPaused}
              disabled={!isPlaying}
              onClick={pausePlay}
            >
              <Pause size={11} fill="currentColor" />
              <span>{t('topPause')}</span>
            </button>
            <button
              type="button"
              className={`topbar-stop-btn${playStatus !== 'stopped' ? ' is-ready' : ''}`}
              title={`${t('topStop')} (Esc)`}
              disabled={playStatus === 'stopped'}
              onClick={stopPlay}
            >
              <Square size={10} fill="currentColor" />
              <span>{t('topStop')}</span>
            </button>
            <button
              type="button"
              className="topbar-restart-btn"
              title="Restart"
              onClick={restartPlay}
            >
              <RotateCcw size={11} />
            </button>
          </div>

          <button type="button" className="btn primary tb-save-btn" onClick={onSave} title={`${t('topSave')} (Ctrl+S)`}>
            <Save size={12} />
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

      {helpModal === 'shortcuts' && (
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
