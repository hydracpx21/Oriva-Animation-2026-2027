import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity, ArrowUpFromLine, AudioLines, Bone, Box, Brush, Camera, Check,
  ChevronLeft, ChevronRight, Circle, Clapperboard, Component, Copy, CopyPlus, Crosshair,
  Eye, EyeOff, Film, FlipHorizontal2, Focus, FolderOpen, Gamepad2, Grid2x2, HelpCircle,
  Image as ImageIcon, Info, KeyRound, Keyboard, Layers, LayoutDashboard, Lock, Magnet,
  Maximize2, Minimize2, MoreVertical, Mountain, MousePointer2, Move3d, Package, PaintBucket, Palette,
  Pause, Play, Plug, Plus, Puzzle, Redo2, Rotate3d, RotateCcw, Save, Scaling, Scan, Scissors,
  Settings, SlidersHorizontal, Square, SquareDashed,
  SquareDashedMousePointer, Sun, Terminal, Trash2, Undo2, Unlock, Upload, UserRound,
  Wind, Workflow,
} from 'lucide-react';
import { useStudio, activeAction } from '../../store/studioStore';
import { useClock } from '../../store/useClock';
import { clock } from '../../store/clock';
import { usePlayMode } from '../../store/playMode';
import { getViewportRenderer, openViewportContextMenu } from '../../engine/render/bridge';
import { filterObjectsForMode } from '../../engine/scene/modeIsolation';
import { useIsMobileDevice } from '../../lib/uiMode';
import { useSettings } from '../../settings/settingsStore';
import { useT } from '../../i18n/useT';
import type { TKey } from '../../i18n';
import { Brand } from '../ui/Brand';
import { Modal, SelectField } from '../ui/controls';
import type { PivotMode, ToolId, Workspace } from '../../types';

const WORKSPACES: Array<{ id: Workspace; labelKey: TKey; icon: any }> = [
  { id: 'layout', labelKey: 'wsLayout', icon: LayoutDashboard },
  { id: 'model', labelKey: 'wsModel', icon: Box },
  { id: 'rig', labelKey: 'wsRig', icon: Bone },
  { id: 'shading', labelKey: 'wsShading', icon: Palette },
  { id: 'nodes', labelKey: 'wsNodes', icon: Workflow },
  { id: 'fx', labelKey: 'wsFx', icon: Wind },
];

const VIEW_OPTIONS = [
  { value: 'perspective', label: 'Perspectiva' },
  { value: 'front', label: 'Frontal' },
  { value: 'back', label: 'Traseira' },
  { value: 'left', label: 'Esquerda' },
  { value: 'right', label: 'Direita' },
  { value: 'top', label: 'Superior' },
  { value: 'bottom', label: 'Inferior' },
];

const PIVOT_OPTIONS = [
  { value: 'median', label: 'Pivô Médio' },
  { value: 'active', label: 'Ativo' },
  { value: 'cursor', label: 'Cursor 3D' },
  { value: 'origin', label: 'Origem' },
];

const SHADING_OPTIONS = [
  { value: 'material', label: 'Material' },
  { value: 'solid', label: 'Sólido' },
  { value: 'wireframe', label: 'Arame' },
  { value: 'rendered', label: 'Renderizado' },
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
  onBack: () => void;
  onImportModel: () => void;
  onImportSkybox: () => void;
  onRenderImage: () => void;
  onOpenExportDialog?: () => void;
  onAddImage2D?: () => void;
  onOpenExtensions?: (tab: 'extensions' | 'mcp') => void;
}

export function TopBar({
  onSave, onBack, onImportModel, onImportSkybox, onRenderImage,
  onOpenExportDialog, onAddImage2D, onOpenExtensions,
}: Props) {
  const t = useT();
  const setSettingsOpen = useSettings((s) => s.setOpen);
  const project = useStudio((s) => s.project);
  const workspace = useStudio((s) => s.workspace);
  const setWorkspace = useStudio((s) => s.setWorkspace);
  const setEngineMode = useStudio((s) => s.setEngineMode);
  const openBlueprintWorkspace = useStudio((s) => s.openBlueprintWorkspace);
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
  const pivotMode = useStudio((s) => s.pivotMode);
  const setPivotMode = useStudio((s) => s.setPivotMode);
  const snapCursorToSelection = useStudio((s) => s.snapCursorToSelection);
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
  const boxSelectMode = useStudio((s) => s.boxSelectMode);
  const setBoxSelectMode = useStudio((s) => s.setBoxSelectMode);
  const orbitLocked = useStudio((s) => s.orbitLocked);
  const setOrbitLocked = useStudio((s) => s.setOrbitLocked);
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
  const isMobileDev = useIsMobileDevice();
  const duplicateSelected = useStudio((s) => s.duplicateSelected);
  const duplicateHierarchy = useStudio((s) => s.duplicateHierarchy);
  const setModelBrowserOpen = useStudio((s) => s.setModelBrowserOpen);
  const deleteSelected = useStudio((s) => s.deleteSelected);
  const setSelection = useStudio((s) => s.setSelection);
  const setTransform = useStudio((s) => s.setTransform);
  const toggleVisible = useStudio((s) => s.toggleVisible);
  const toggleLock = useStudio((s) => s.toggleLock);
  const keyframeObject = useStudio((s) => s.keyframeObject);
  const keyframeBone = useStudio((s) => s.keyframeBone);
  const resetPose = useStudio((s) => s.resetPose);
  const deleteKeysAtFrame = useStudio((s) => s.deleteKeysAtFrame);
  const addAction = useStudio((s) => s.addAction);
  const duplicateAction = useStudio((s) => s.duplicateAction);
  const selection = useStudio((s) => s.selection);
  const setMode = useStudio((s) => s.setMode);
  const enterTerrainMode = useStudio((s) => s.enterTerrainMode);
  const mode = useStudio((s) => s.mode);
  const tool = useStudio((s) => s.tool);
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
  const { fps } = useClock();
  const playStatus = usePlayMode((s) => s.status);
  const startPlay = usePlayMode((s) => s.play);
  const pausePlay = usePlayMode((s) => s.pause);
  const stopPlay = usePlayMode((s) => s.stop);
  const restartPlay = usePlayMode((s) => s.restart);
  const isPlaying = playStatus === 'playing';
  const isPaused = playStatus === 'paused';

  const [openMenu, setOpenMenu] = useState<MenuCategoryId | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [displayPos, setDisplayPos] = useState<{ top: number; left: number } | null>(null);
  const [helpModal, setHelpModal] = useState<'shortcuts' | 'about' | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(document.fullscreenElement));

  const barRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const displayBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const close = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.menu-pop-portal')) return;
      if (target?.closest('.menu-trigger')) return;
      if (displayBtnRef.current?.contains(target)) return;
      setOpenMenu(null);
      setDisplayOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
        setDisplayOpen(false);
      }
    };
    const onResize = () => {
      setOpenMenu(null);
      setDisplayOpen(false);
    };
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
    setDisplayOpen(false);
    positionMenu(cat);
    setOpenMenu(cat);
  };

  const hoverMenu = (cat: MenuCategoryId) => {
    if (!openMenu || openMenu === cat) return;
    positionMenu(cat);
    setOpenMenu(cat);
  };

  const toggleDisplay = () => {
    if (displayOpen) {
      setDisplayOpen(false);
      return;
    }
    setOpenMenu(null);
    const btn = displayBtnRef.current;
    if (btn) {
      const r = btn.getBoundingClientRect();
      const width = 232;
      const left = Math.max(8, Math.min(r.left - 80, window.innerWidth - width - 8));
      setDisplayPos({ top: r.bottom + 5, left });
    }
    setDisplayOpen(true);
  };

  const action = activeAction(project);
  const frameStart = action?.frameStart ?? 0;
  const frameEnd = action?.frameEnd ?? 120;
  const allFrames = (action?.tracks ?? []).flatMap((t) => t.keys.map((k) => k.frame));
  const unique = [...new Set(allFrames)].sort((a, b) => a - b);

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

  const stepKey = (dir: 1 | -1) => {
    const cur = Math.round(clock.frame);
    const candidates = dir > 0 ? unique.filter((f) => f > cur) : unique.filter((f) => f < cur).reverse();
    if (candidates.length) clock.setFrame(candidates[0]);
    else clock.setFrame(dir > 0 ? frameEnd : frameStart);
  };

  const run = (fn: () => void) => {
    setOpenMenu(null);
    setDisplayOpen(false);
    fn();
  };

  const runMesh = (t: ToolId) => {
    const st = useStudio.getState();
    if (!st.project) return;
    if (!st.selection.objectIds.length) {
      const first = st.project.objects.find((o) => o.kind === 'mesh');
      if (first) st.setSelection([first.id]);
    }
    if (mode !== 'edit') setMode('edit');
    applyMeshTool(t);
  };

  const keySelected = (paths: string[]) => {
    for (const id of selection.objectIds) keyframeObject(id, paths);
  };

  const resetSelectedTransforms = () => {
    for (const id of selection.objectIds) {
      setTransform(id, { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, false);
    }
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    } else {
      void document.documentElement.requestFullscreen?.();
    }
  };

  const selectModeTarget = (m: 'object' | 'edit' | 'sculpt' | 'pose' | 'terrain') => {
    if (m === 'sculpt') setWorkspace('sculpt');
    else if (m === 'pose') setWorkspace('rig');
    else if (m === 'terrain') enterTerrainMode();
    else setMode(m);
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
            <Row label="Save project" kbd="Ctrl+S" icon={Save} onClick={() => run(onSave)} />
            <div className="menu-sep" />
            {!is2d && (
              <>
                <Row label="Model & Asset Browser" icon={Package} onClick={() => run(() => setModelBrowserOpen(true))} />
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
                <div className="menu-title">Interface 2D (Godot 4)</div>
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
                {isMobileDev && (
                  <>
                    <div className="menu-sep" />
                    <div className="menu-title">Controles Mobile (Touch)</div>
                    <Row label="Joystick Direcional (Mobile)" icon={Gamepad2} onClick={() => run(() => addUi2D('mobile_joystick', selection.objectIds[0] ?? null))} />
                    <Row label="Controle Eixos XYZ (Mobile)" icon={Move3d} onClick={() => run(() => addUi2D('mobile_axis_pad', selection.objectIds[0] ?? null))} />
                    <Row label="Botões Subir / Descer (Mobile)" icon={ArrowUpFromLine} onClick={() => run(() => addUi2D('mobile_vertical', selection.objectIds[0] ?? null))} />
                  </>
                )}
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
                <Row label="Camera" icon={Camera} onClick={() => run(addCamera)} />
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
                {isMobileDev && (
                  <>
                    <div className="menu-sep" />
                    <div className="menu-title">Controles Mobile (Touch)</div>
                    <Row label="Joystick Direcional (Mobile)" icon={Gamepad2} onClick={() => run(() => addUi2D('mobile_joystick', selection.objectIds[0] ?? null))} />
                    <Row label="Controle Eixos XYZ (Mobile)" icon={Move3d} onClick={() => run(() => addUi2D('mobile_axis_pad', selection.objectIds[0] ?? null))} />
                    <Row label="Botões Subir / Descer (Mobile)" icon={ArrowUpFromLine} onClick={() => run(() => addUi2D('mobile_vertical', selection.objectIds[0] ?? null))} />
                  </>
                )}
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
            <div className="menu-sep" />
            <div className="menu-title">Painéis Inferiores</div>
            <Row label="Editor de Animação" icon={bottomTab === 'anim' ? Check : Clapperboard} onClick={() => run(() => setBottomTab('anim'))} />
            <Row label="Dope Sheet" icon={bottomTab === 'dope' ? Check : Film} onClick={() => run(() => setBottomTab('dope'))} />
            <Row label="Graph Editor" icon={bottomTab === 'graph' ? Check : Activity} onClick={() => run(() => setBottomTab('graph'))} />
            <Row label="Áudio & Lip Sync" icon={bottomTab === 'audio' ? Check : AudioLines} onClick={() => run(() => setBottomTab('audio'))} />
            <Row label="Console" icon={bottomTab === 'console' ? Check : Terminal} onClick={() => run(() => setBottomTab('console'))} />
            <div className="menu-sep" />
            <div className="menu-title">Integrations</div>
            <Row label="Extensions & Plugins" icon={Puzzle} onClick={() => run(() => onOpenExtensions?.('extensions'))} />
            <Row label="MCP (External Tools)" icon={Plug} onClick={() => run(() => onOpenExtensions?.('mcp'))} />
            <div className="menu-sep" />
            <Row label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'} icon={isFullscreen ? Minimize2 : Maximize2} onClick={() => run(toggleFullscreen)} />
          </>
        );
      case 'help':
        return (
          <>
            <Row label="Keyboard shortcuts" icon={Keyboard} onClick={() => run(() => setHelpModal('shortcuts'))} />
            <div className="menu-sep" />
            <Row label="About Orvia Engine" icon={Info} onClick={() => run(() => setHelpModal('about'))} />
          </>
        );
    }
  };

  const displayActiveCount = Number(showOverlays) + Number(showGrid) + Number(cameraView) + Number(orthographic);

  return (
    <header className="topbar topbar-classic" ref={barRef}>
      {/* Row 1: Original Classic Menu Strip */}
      <div className="topbar-strip">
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
          <button
            type="button"
            className="topbar-chip-btn"
            title="Abrir Visual Scripting em Blueprints (Ctrl+B)"
            onClick={openBlueprintWorkspace}
          >
            <Workflow size={12} />
            <span>{t('topVisualScripting')}</span>
          </button>
          {!is2d && (
            <button
              type="button"
              className="topbar-lib-btn"
              title="Model & Asset Browser"
              onClick={() => setModelBrowserOpen(true)}
            >
              <Package size={12} />
              <span className="tb-hide-md">{t('topModels')}</span>
            </button>
          )}
          <span className="tb-strip-sep" aria-hidden="true" />
          <button
            type="button"
            className="topbar-chip-btn tb-hide-md"
            title="Extensions & Plugins"
            onClick={() => onOpenExtensions?.('extensions')}
          >
            <Puzzle size={11} />
            <span>{t('topExtensions')}</span>
          </button>
          <button
            type="button"
            className="topbar-chip-btn tb-hide-md"
            title="MCP (External Tools)"
            onClick={() => onOpenExtensions?.('mcp')}
          >
            <Plug size={11} />
            <span>MCP</span>
          </button>
        </div>
      </div>

      {/* Row 2: Brand, Workspaces | Dedicated Play Cluster | History, Timeline, Back & Save */}
      <div className="topbar-main">
        <div className="topbar-left">
          <Brand compact />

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
                  <Icon size={13} />
                  <span>{wsLabel}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="topbar-right">
          <button type="button" className="iconbtn tb-btn tb-hide-sm" title="Desfazer (Ctrl+Z)" disabled={!past} onClick={undo}>
            <Undo2 size={14} />
          </button>
          <button type="button" className="iconbtn tb-btn tb-hide-sm" title="Refazer (Ctrl+Shift+Z)" disabled={!future} onClick={redo}>
            <Redo2 size={14} />
          </button>

          <div className="topbar-play-cluster" role="group" aria-label="Execução do jogo">
            <button
              type="button"
              className={`topbar-play-btn${isPlaying ? ' is-active' : ''}`}
              title={`${t('topPlay')} (Espaço)`}
              aria-pressed={isPlaying}
              onClick={startPlay}
            >
              <Play size={11} fill="currentColor" />
              <span className="tb-hide-sm">{t('topPlay')}</span>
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
              <span className="tb-hide-sm">{t('topPause')}</span>
            </button>
            <button
              type="button"
              className={`topbar-stop-btn${playStatus !== 'stopped' ? ' is-ready' : ''}`}
              title={`${t('topStop')} (Esc)`}
              disabled={playStatus === 'stopped'}
              onClick={stopPlay}
            >
              <Square size={10} fill="currentColor" />
              <span className="tb-hide-sm">{t('topStop')}</span>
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

          <button type="button" className="iconbtn tb-btn" title={t('supportBack')} onClick={onBack}>
            <FolderOpen size={14} />
          </button>
          <button type="button" className="btn primary tb-save-btn" onClick={onSave} title={`${t('topSave')} (Ctrl+S)`}>
            <Save size={13} />
            <span className="tb-hide-xs">{t('topSave')}</span>
          </button>
        </div>
      </div>

      {/* Row 3: Viewport Modes, Transform, Pivot, Snap & Camera Tools */}
      <div className="topbar-tools" role="toolbar" aria-label="Ferramentas da viewport">
        <div className="tb-group tb-modes" role="group" aria-label="Modo de edição">
          <button
            type="button"
            className={mode === 'object' ? 'active' : ''}
            title="Modo Objeto (Tab)"
            onClick={() => selectModeTarget('object')}
          >
            <MousePointer2 size={12} />
            <span>Objeto</span>
          </button>
          {!is2d && (
            <>
              <button
                type="button"
                className={mode === 'edit' ? 'active' : ''}
                title="Modo Edição (Tab)"
                onClick={() => selectModeTarget('edit')}
              >
                <Scan size={12} />
                <span>Edição</span>
              </button>
              <button
                type="button"
                className={mode === 'sculpt' ? 'active' : ''}
                title="Modo Escultura"
                onClick={() => selectModeTarget('sculpt')}
              >
                <Brush size={12} />
                <span>Escultura</span>
              </button>
              <button
                type="button"
                className={mode === 'pose' ? 'active' : ''}
                title="Modo Pose (Rigging)"
                onClick={() => selectModeTarget('pose')}
              >
                <Bone size={12} />
                <span>Pose</span>
              </button>
              <button
                type="button"
                className={mode === 'terrain' ? 'active' : ''}
                title="Editor de Terreno (Escultura e Pintura)"
                onClick={() => selectModeTarget('terrain')}
              >
                <Mountain size={12} />
                <span>Terreno</span>
              </button>
            </>
          )}
        </div>

        <span className="tb-sep" aria-hidden="true" />

        <div className="tb-group tb-dim-switch" role="group" aria-label="Modo 2D ou 3D">
          <button
            type="button"
            className={engineMode === '2d' ? 'active dim-2d' : ''}
            title="Alternar para cena 2D (Ortográfico XY)"
            onClick={() => setEngineMode('2d')}
          >
            <Square size={11} />
            <span>2D</span>
          </button>
          <button
            type="button"
            className={engineMode === '3d' ? 'active dim-3d' : ''}
            title="Alternar para cena 3D (Perspectiva XYZ)"
            onClick={() => setEngineMode('3d')}
          >
            <Box size={11} />
            <span>3D</span>
          </button>
        </div>

        <span className="tb-sep" aria-hidden="true" />

        <div className="tb-group" role="group" aria-label="Transformação e seleção">
          <button
            type="button"
            className={`iconbtn tb-btn${tool === 'select' ? ' active' : ''}`}
            title="Selecionar"
            onClick={() => setTool('select')}
          >
            <MousePointer2 size={13} />
          </button>
          <button
            type="button"
            className={`iconbtn tb-btn${tool === 'move' ? ' active' : ''}`}
            title="Mover (G)"
            onClick={() => setTool('move')}
          >
            <Move3d size={13} />
          </button>
          <button
            type="button"
            className={`iconbtn tb-btn${tool === 'rotate' ? ' active' : ''}`}
            title="Girar (R)"
            onClick={() => setTool('rotate')}
          >
            <Rotate3d size={13} />
          </button>
          <button
            type="button"
            className={`iconbtn tb-btn${tool === 'scale' ? ' active' : ''}`}
            title="Escalar (S)"
            onClick={() => setTool('scale')}
          >
            <Scaling size={13} />
          </button>
          <button
            type="button"
            className="iconbtn tb-btn tb-space-btn"
            title={`Espaço de transformação: ${transformSpace === 'world' ? 'Global' : 'Local'}`}
            onClick={() => setTransformSpace(transformSpace === 'world' ? 'local' : 'world')}
          >
            <span>{transformSpace === 'world' ? 'W' : 'L'}</span>
          </button>
          <button
            type="button"
            className={`iconbtn tb-btn${boxSelectMode ? ' active' : ''}`}
            title="Seleção por caixa (arraste para selecionar múltiplos)"
            onClick={() => setBoxSelectMode(!boxSelectMode)}
          >
            <SquareDashedMousePointer size={13} />
          </button>
        </div>

        <span className="tb-sep" aria-hidden="true" />

        <div className="tb-group" role="group" aria-label="Pivô e encaixe">
          <SelectField
            size="sm"
            style={{ width: 92 }}
            value={pivotMode}
            title="Ponto de pivô de edição"
            onChange={(v) => setPivotMode(v as PivotMode)}
            options={PIVOT_OPTIONS}
          />
          <button
            type="button"
            className="iconbtn tb-btn"
            title="Levar Cursor 3D para seleção (ou origem [0,0,0])"
            onClick={() => snapCursorToSelection()}
          >
            <Crosshair size={13} />
          </button>
          <button
            type="button"
            className={`iconbtn tb-btn${snap ? ' active' : ''}`}
            title="Encaixe (Snap)"
            onClick={() => setSnap(!snap)}
          >
            <Magnet size={13} />
          </button>
        </div>

        <span className="tb-sep" aria-hidden="true" />

        <div className="tb-group" role="group" aria-label="Visualização e câmera">
          <SelectField
            size="sm"
            style={{ width: 92 }}
            value={shading}
            title="Sombreamento"
            onChange={(v) => setShading(v as any)}
            options={SHADING_OPTIONS}
          />
          {!is2d && (
            <SelectField
              size="sm"
              style={{ width: 82 }}
              value=""
              placeholder="Vistas"
              title="Vistas da câmera"
              onChange={(v) => { if (v) getViewportRenderer()?.setView(v as any); }}
              options={VIEW_OPTIONS}
            />
          )}
          <button
            ref={displayBtnRef}
            type="button"
            className={`iconbtn tb-btn${displayOpen || cameraView || orthographic ? ' active' : ''}`}
            title={`Exibição da viewport (${displayActiveCount} ativos)`}
            aria-expanded={displayOpen}
            aria-haspopup="menu"
            onClick={toggleDisplay}
          >
            <SlidersHorizontal size={13} />
          </button>
          <button
            type="button"
            className="iconbtn tb-btn"
            title="Focar seleção (F)"
            onClick={() => getViewportRenderer()?.focusSelection()}
          >
            <Focus size={13} />
          </button>
          <button
            type="button"
            className={`iconbtn tb-btn${orbitLocked ? ' active' : ''}`}
            title={orbitLocked ? 'Destravar câmera' : 'Travar câmera (evita movimento acidental)'}
            onClick={() => setOrbitLocked(!orbitLocked)}
          >
            {orbitLocked ? <Lock size={13} /> : <Unlock size={13} />}
          </button>
          <button
            type="button"
            className="iconbtn tb-btn"
            title="Menu rápido da cena (Shift+A ou botão direito)"
            onClick={(e) => {
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              openViewportContextMenu(rect.left, rect.bottom + 6);
            }}
          >
            <MoreVertical size={13} />
          </button>
        </div>

        <span className="topbar-strip-spacer" aria-hidden="true" />

        <button
          type="button"
          className="tb-help-quick"
          title="Keyboard shortcuts"
          onClick={() => setHelpModal('shortcuts')}
        >
          <Keyboard size={12} />
          <span className="tb-hide-md">Atalhos</span>
        </button>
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

      {/* Viewport Display Options Portal */}
      {displayOpen && displayPos && createPortal(
        <div
          className="menu-pop menu-pop-portal"
          role="menu"
          style={{ position: 'fixed', top: displayPos.top, left: displayPos.left, minWidth: 224 }}
        >
          <div className="menu-title">Exibição da viewport</div>
          <Row
            label="Sobreposições"
            icon={showOverlays ? Check : Eye}
            onClick={() => setShowOverlays(!showOverlays)}
          />
          <Row
            label="Grade do piso"
            icon={showGrid ? Check : Grid2x2}
            onClick={() => setShowGrid(!showGrid)}
          />
          <Row
            label="Ver pela câmera ativa"
            icon={cameraView ? Check : Camera}
            disabled={!activeCameraId}
            onClick={() => setCameraView(!cameraView)}
          />
          {!is2d && (
            <Row
              label="Projeção ortográfica"
              kbd="5"
              icon={orthographic ? Check : Square}
              onClick={() => setOrthographic(!orthographic)}
            />
          )}
          <div className="menu-sep" />
          <Row
            label="Keyframe anterior"
            icon={ChevronLeft}
            onClick={() => run(() => stepKey(-1))}
          />
          <Row
            label="Próximo keyframe"
            icon={ChevronRight}
            onClick={() => run(() => stepKey(1))}
          />
          <div className="menu-sep" />
          <Row
            label={`Quadros por segundo: ${fps} fps`}
            icon={Film}
            disabled
            onClick={() => {}}
          />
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

      {helpModal === 'about' && (
        <Modal
          title="Sobre o Orvia Engine"
          onClose={() => setHelpModal(null)}
          footer={<button className="btn primary" onClick={() => setHelpModal(null)}>Fechar</button>}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <HelpCircle size={18} color="var(--accent-fg)" />
              <div>
                <b style={{ fontSize: 13.5 }}>ORVIA ENGINE</b>
                <div className="muted">Engine profissional para desenvolvimento de jogos 2D e 3D com Visual Scripting em Blueprints e animação por keyframes.</div>
              </div>
            </div>
            {project && (
              <div className="inspector-stat-pair" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                <div className="inspector-stat"><span>Objetos ({engineMode.toUpperCase()})</span><b>{modeObjects.length}</b></div>
                <div className="inspector-stat"><span>Materiais</span><b>{project.materials.length}</b></div>
                <div className="inspector-stat"><span>Animações</span><b>{project.actions.length}</b></div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </header>
  );
}
