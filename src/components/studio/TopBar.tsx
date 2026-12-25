import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity, ArrowUpFromLine, AudioLines, Bone, Box, Brush, Camera, Check, ChevronLeft, ChevronRight, Circle,
  Clapperboard, Component, Copy, CopyPlus, Crosshair, Eye, EyeOff, Film, FlipHorizontal2, Focus,
  FolderOpen, Grid2x2, HelpCircle, Image as ImageIcon, Info, KeyRound, Keyboard, Layers,
  LayoutDashboard, Lock, Maximize2, Minimize2, MousePointer2, Move3d, Package, PaintBucket,
  Palette, Pause, Play, Plug, Plus, Puzzle, Redo2, Rotate3d, RotateCcw, Save, Scaling, Scissors, Server,
  SkipBack, SkipForward, Smile, Square, SquareDashed, Sun, Terminal, Trash2, Undo2, Unlock,
  Upload, UserRound, Users, Video, Wind, Workflow,
} from 'lucide-react';
import { useStudio, activeAction } from '../../store/studioStore';
import { useClock } from '../../store/useClock';
import { clock } from '../../store/clock';
import { usePlayMode } from '../../store/playMode';
import { getViewportRenderer } from '../../engine/render/bridge';
import { Brand } from '../ui/Brand';
import { Modal } from '../ui/controls';
import type { ToolId, Workspace } from '../../types';
import type { ProToolTab } from './tools/ProToolsModal';

const WORKSPACES: Array<{ id: Workspace; label: string; icon: any }> = [
  { id: 'layout', label: 'Layout', icon: LayoutDashboard },
  { id: 'model', label: 'Modelagem', icon: Box },
  { id: 'sculpt', label: 'Escultura', icon: Brush },
  { id: 'animate', label: 'Animação', icon: Clapperboard },
  { id: 'rig', label: 'Rigging', icon: Bone },
  { id: 'shading', label: 'Materiais', icon: Palette },
  { id: 'nodes', label: 'Nós', icon: Workflow },
  { id: 'fx', label: 'Física', icon: Wind },
  { id: 'render', label: 'Render', icon: Camera },
];

const SHORTCUTS: Array<{ keys: string; desc: string }> = [
  { keys: 'Ctrl+S', desc: 'Salvar projeto' },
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
  onExport: (fmt: 'glb' | 'obj') => void;
  onRenderImage: () => void;
  onRenderVideo: () => void;
  onRenderSettings: () => void;
  onExportProject: () => void;
  onOpenExtensions?: (tab: 'extensions' | 'mcp') => void;
  onOpenProTool?: (tab: ProToolTab) => void;
}

export function TopBar({ onSave, onBack, onImportModel, onImportSkybox, onRenderImage, onRenderVideo, onRenderSettings, onOpenExtensions, onOpenProTool }: Props) {
  const project = useStudio((s) => s.project);
  const workspace = useStudio((s) => s.workspace);
  const setWorkspace = useStudio((s) => s.setWorkspace);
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
  const addPrimitive = useStudio((s) => s.addPrimitive);
  const addLight = useStudio((s) => s.addLight);
  const addCamera = useStudio((s) => s.addCamera);
  const addArmature = useStudio((s) => s.addArmature);
  const addCharacter = useStudio((s) => s.addCharacter);
  const addParticles = useStudio((s) => s.addParticles);
  const addCloth = useStudio((s) => s.addCloth);
  const addHair = useStudio((s) => s.addHair);
  const addEmpty = useStudio((s) => s.addEmpty);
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
  const { frame, fps } = useClock();
  const playStatus = usePlayMode((s) => s.status);
  const startPlay = usePlayMode((s) => s.play);
  const pausePlay = usePlayMode((s) => s.pause);
  const stopPlay = usePlayMode((s) => s.stop);
  const restartPlay = usePlayMode((s) => s.restart);
  const isPlaying = playStatus === 'playing';
  const isPaused = playStatus === 'paused';

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [helpModal, setHelpModal] = useState<'shortcuts' | 'about' | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(document.fullscreenElement));
  const barRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const close = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (barRef.current?.contains(target)) return;
      if (target?.closest('.menu-pop-portal')) return;
      setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    const onResize = () => setOpenMenu(null);
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, []);

  const openMenuAt = (id: string) => {
    const btn = triggerRefs.current[id];
    if (btn) {
      const r = btn.getBoundingClientRect();
      const left = Math.max(8, Math.min(r.left, window.innerWidth - 256));
      setMenuPos({ top: r.bottom + 4, left });
    }
    setOpenMenu(id);
  };

  const action = activeAction(project);
  const frameStart = action?.frameStart ?? 0;
  const frameEnd = action?.frameEnd ?? 120;
  const allFrames = (action?.tracks ?? []).flatMap((t) => t.keys.map((k) => k.frame));
  const unique = [...new Set(allFrames)].sort((a, b) => a - b);

  const selectedObjects = (project?.objects ?? []).filter((o) => selection.objectIds.includes(o.id));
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

  const run = (fn: () => void) => { setOpenMenu(null); fn(); };

  const runMesh = (tool: ToolId) => {
    const st = useStudio.getState();
    if (!st.project) return;
    if (!st.selection.objectIds.length) {
      const first = st.project.objects.find((o) => o.kind === 'mesh');
      if (first) st.setSelection([first.id]);
    }
    if (mode !== 'edit') setMode('edit');
    applyMeshTool(tool);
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

  const Menu = ({ id, label, children }: { id: string; label: string; children: React.ReactNode }) => (
    <div className="menu-item">
      <button
        ref={(el) => { triggerRefs.current[id] = el; }}
        type="button"
        className={`menu-trigger${openMenu === id ? ' open' : ''}`}
        aria-expanded={openMenu === id}
        aria-haspopup="menu"
        onClick={() => (openMenu === id ? setOpenMenu(null) : openMenuAt(id))}
        onMouseEnter={() => { if (openMenu && openMenu !== id) openMenuAt(id); }}
      >
        {label}
      </button>
      {openMenu === id && menuPos && createPortal(
        <div
          className="menu-pop menu-pop-portal"
          role="menu"
          style={{ position: 'fixed', top: menuPos.top, left: menuPos.left }}
        >
          {children}
        </div>,
        document.body,
      )}
    </div>
  );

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

  return (
    <div className="topbar topbar-two-row" ref={barRef}>
      <div className="topbar-menustrip">
        <Brand compact />
        <div className="menubar" role="menubar" aria-label="Menu principal">
        <Menu id="file" label="File">
          <Row label="Salvar projeto" kbd="Ctrl+S" icon={Save} onClick={() => run(onSave)} />
          <div className="menu-sep" />
          <Row label="Navegador de Modelos & Assets" icon={Package} onClick={() => run(() => setModelBrowserOpen(true))} />
          <Row label="Importar modelos" icon={Upload} onClick={() => run(onImportModel)} />
          <Row label="Importar skybox" icon={Sun} onClick={() => run(onImportSkybox)} />
          <div className="menu-sep" />
          <Row label="Exportar vídeo (MP4)" icon={Video} onClick={() => run(onRenderVideo)} />
          <div className="menu-sep" />
          <Row label="Voltar aos projetos" icon={FolderOpen} onClick={() => run(onBack)} />
        </Menu>

        <Menu id="edit" label="Edit">
          <Row label="Desfazer" kbd="Ctrl+Z" icon={Undo2} disabled={!past} onClick={() => run(undo)} />
          <Row label="Refazer" kbd="Ctrl+Shift+Z" icon={Redo2} disabled={!future} onClick={() => run(redo)} />
          <div className="menu-sep" />
          <Row label="Duplicar seleção" kbd="Shift+D" icon={Copy} disabled={!selection.objectIds.length} onClick={() => run(duplicateSelected)} />
          <Row label="Duplicar hierarquia" icon={CopyPlus} disabled={!selection.objectIds.length} onClick={() => run(() => duplicateHierarchy())} />
          <Row
            label={mode === 'edit' ? 'Excluir geometria selecionada' : 'Excluir seleção'}
            kbd="Del"
            icon={Trash2}
            disabled={!selection.objectIds.length}
            onClick={() => run(mode === 'edit' ? deleteGeometrySelection : deleteSelected)}
            danger
          />
          <div className="menu-sep" />
          <Row label="Selecionar tudo" kbd="A" icon={MousePointer2} onClick={() => run(mode === 'edit' ? selectAllGeometry : () => setSelection(project?.objects.map((o) => o.id) ?? []))} />
          <Row label="Selecionar parte conectada (Ilha)" kbd="L" icon={Box} disabled={mode !== 'edit'} onClick={() => run(() => selectLinkedGeometry())} />
          <Row label="Ocultar selecionado" kbd="H" icon={EyeOff} disabled={!selection.objectIds.length} onClick={() => run(hideSelected)} />
          <Row label="Isolar selecionado" kbd="Shift+H" icon={Eye} disabled={!selection.objectIds.length} onClick={() => run(hideUnselected)} />
          <Row label="Mostrar ocultos" kbd="Alt+H" icon={Eye} onClick={() => run(revealHidden)} />
          <Row label="Limpar seleção" kbd="Alt+A" icon={Circle} disabled={!selection.objectIds.length} onClick={() => run(() => setSelection([]))} />
          <div className="menu-sep" />
          <Row label={`Auto-key: ${autoKey ? 'ligado' : 'desligado'}`} icon={autoKey ? Check : Circle} onClick={() => run(() => setAutoKey(!autoKey))} />
          <Row label={`Encaixe (Snap): ${snap ? 'ligado' : 'desligado'}`} icon={snap ? Check : Circle} onClick={() => run(() => setSnap(!snap))} />
        </Menu>

        <Menu id="create" label="Create">
          <div className="menu-title">Malhas</div>
          <Row label="Cubo" icon={Box} onClick={() => run(() => addPrimitive('cube'))} />
          <Row label="Plano" icon={Grid2x2} onClick={() => run(() => addPrimitive('plane'))} />
          <Row label="Grade" icon={Grid2x2} onClick={() => run(() => addPrimitive('grid'))} />
          <Row label="Círculo" icon={Circle} onClick={() => run(() => addPrimitive('circle'))} />
          <Row label="Esfera" icon={Circle} onClick={() => run(() => addPrimitive('sphere'))} />
          <Row label="Icoesfera" icon={Circle} onClick={() => run(() => addPrimitive('icosphere'))} />
          <Row label="Cilindro" icon={Circle} onClick={() => run(() => addPrimitive('cylinder'))} />
          <Row label="Cone" icon={Circle} onClick={() => run(() => addPrimitive('cone'))} />
          <Row label="Toro" icon={Circle} onClick={() => run(() => addPrimitive('torus'))} />
          <Row label="Cápsula" icon={Circle} onClick={() => run(() => addPrimitive('capsule'))} />
          <div className="menu-sep" />
          <div className="menu-title">Cena</div>
          <Row label="Luz pontual" icon={Sun} onClick={() => run(() => addLight('point'))} />
          <Row label="Luz direcional" icon={Sun} onClick={() => run(() => addLight('directional'))} />
          <Row label="Luz spot" icon={Sun} onClick={() => run(() => addLight('spot'))} />
          <Row label="Luz de área" icon={Sun} onClick={() => run(() => addLight('area'))} />
          <Row label="Luz ambiente" icon={Sun} onClick={() => run(() => addLight('ambient'))} />
          <Row label="Câmera" icon={Camera} onClick={() => run(addCamera)} />
          <Row label="Vazio" icon={Plus} onClick={() => run(addEmpty)} />
          <div className="menu-sep" />
          <div className="menu-title">Efeitos</div>
          <Row label="Partículas" icon={Wind} onClick={() => run(addParticles)} />
          <Row label="Tecido" icon={Layers} onClick={() => run(addCloth)} />
          <Row label="Cabelo" icon={Wind} onClick={() => run(addHair)} />
        </Menu>

        <Menu id="object" label="Object">
          <Row label="Modo objeto" kbd="Tab" icon={mode === 'object' ? Check : Box} onClick={() => run(() => setMode('object'))} />
          <Row label="Modo edição" kbd="Tab" icon={mode === 'edit' ? Check : SquareDashed} onClick={() => run(() => setMode('edit'))} />
          <Row label="Escultura" icon={Brush} onClick={() => run(() => setWorkspace('sculpt'))} />
          <div className="menu-sep" />
          <div className="menu-title">Transformação</div>
          <Row label="Mover" kbd="G" icon={Move3d} onClick={() => run(() => setTool('move'))} />
          <Row label="Girar" kbd="R" icon={Rotate3d} onClick={() => run(() => setTool('rotate'))} />
          <Row label="Escalar" kbd="S" icon={Scaling} onClick={() => run(() => setTool('scale'))} />
          <Row label={`Espaço: ${transformSpace === 'world' ? 'Global' : 'Local'}`} icon={RotateCcw} onClick={() => run(() => setTransformSpace(transformSpace === 'world' ? 'local' : 'world'))} />
          <Row label="Redefinir transformação" icon={RotateCcw} disabled={!selection.objectIds.length} onClick={() => run(resetSelectedTransforms)} />
          <Row label="Focar seleção" kbd="F" icon={Focus} onClick={() => run(() => getViewportRenderer()?.focusSelection())} />
          <div className="menu-sep" />
          <div className="menu-title">Estado</div>
          <Row label="Alternar visibilidade" icon={selectedObjects[0]?.visible === false ? Eye : EyeOff} disabled={!selection.objectIds.length} onClick={() => run(() => selection.objectIds.forEach(toggleVisible))} />
          <Row label="Alternar bloqueio" icon={selectedObjects[0]?.locked ? Unlock : Lock} disabled={!selection.objectIds.length} onClick={() => run(() => selection.objectIds.forEach(toggleLock))} />
          <div className="menu-sep" />
          <div className="menu-title">Malha & Partes</div>
          <Row label="Extrudar" kbd="E" icon={ArrowUpFromLine} onClick={() => run(() => runMesh('extrude'))} />
          <Row label="Inserir face" kbd="I" icon={SquareDashed} onClick={() => run(() => runMesh('inset'))} />
          <Row label="Subdividir" icon={Grid2x2} onClick={() => run(() => runMesh('subdivide'))} />
          <Row label="Cortar laço" icon={Scissors} onClick={() => run(() => runMesh('loopcut'))} />
          <Row label="Mesclar" icon={Component} onClick={() => run(() => runMesh('merge'))} />
          <Row label="Inverter normais" icon={FlipHorizontal2} onClick={() => run(() => runMesh('flip'))} />
          <Row label="Preencher furo" icon={PaintBucket} onClick={() => run(() => runMesh('fill'))} />
          <div className="menu-sep" />
          <Row label="Separar seleção em parte" kbd="P" icon={Layers} disabled={mode !== 'edit'} onClick={() => run(() => separateSelectedGeometry('selection'))} />
          <Row label="Separar todas as partes soltas" icon={Layers} disabled={!selection.objectIds.length} onClick={() => run(() => separateSelectedGeometry('loose'))} />
        </Menu>

        <Menu id="animation" label="Animation">
          <Row label="Play (Executar cena)" kbd="Espaço" icon={Play} onClick={() => run(startPlay)} />
          <Row label="Pause (Pausar cena)" kbd="Espaço" icon={Pause} disabled={!isPlaying} onClick={() => run(pausePlay)} />
          <Row label="Stop (Parar e restaurar)" kbd="Esc" icon={Square} disabled={playStatus === 'stopped'} onClick={() => run(stopPlay)} />
          <Row label="Restart (Reiniciar cena)" icon={RotateCcw} onClick={() => run(restartPlay)} />
          <div className="menu-sep" />
          <Row label="Ir para início" icon={SkipBack} onClick={() => run(() => clock.setFrame(frameStart))} />
          <Row label="Ir para fim" icon={SkipForward} onClick={() => run(() => clock.setFrame(frameEnd))} />
          <Row label="Keyframe anterior" icon={ChevronLeft} onClick={() => run(() => stepKey(-1))} />
          <Row label="Próximo keyframe" icon={ChevronRight} onClick={() => run(() => stepKey(1))} />
          <div className="menu-sep" />
          <Row label="Inserir keyframe" kbd="K" icon={KeyRound} disabled={!selection.objectIds.length} onClick={() => run(() => keySelected(['position', 'rotation', 'scale']))} />
          <Row label="Excluir keyframes no frame" icon={Trash2} disabled={!selection.objectIds.length} onClick={() => run(() => selection.objectIds.forEach(deleteKeysAtFrame))} />
          <Row label={`Auto-key: ${autoKey ? 'ligado' : 'desligado'}`} icon={autoKey ? Check : Circle} onClick={() => run(() => setAutoKey(!autoKey))} />
          <div className="menu-sep" />
          <Row label="Nova ação" icon={Clapperboard} onClick={() => run(addAction)} />
          <Row label="Duplicar ação" icon={Copy} onClick={() => run(duplicateAction)} />
          <div className="menu-sep" />
          <Row label="Linha do tempo" icon={Film} onClick={() => run(() => setBottomTab('timeline'))} />
          <Row label="Dope Sheet" icon={Layers} onClick={() => run(() => setBottomTab('dope'))} />
          <Row label="Graph Editor" icon={Workflow} onClick={() => run(() => setBottomTab('graph'))} />
          <Row label="Áudio & Lip Sync" icon={AudioLines} onClick={() => run(() => setBottomTab('audio'))} />
        </Menu>

        <Menu id="rigging" label="Rigging">
          <Row label="Área de Rigging" icon={Bone} onClick={() => run(() => setWorkspace('rig'))} />
          <div className="menu-sep" />
          <Row label="Adicionar esqueleto humanoide" icon={Bone} onClick={() => run(addArmature)} />
          <Row label="Adicionar personagem base" icon={UserRound} onClick={() => run(addCharacter)} />
          <div className="menu-sep" />
          <Row
            label="Selecionar armadura"
            icon={MousePointer2}
            disabled={!firstArmature}
            onClick={() => run(() => { if (firstArmature) setSelection([firstArmature.id]); })}
          />
          <Row
            label="Redefinir pose"
            icon={RotateCcw}
            disabled={!selectedArmature}
            onClick={() => run(() => { if (selectedArmature) resetPose(selectedArmature.id); })}
          />
          <Row
            label="Keyframe do osso selecionado"
            icon={KeyRound}
            disabled={!selectedArmature || !selection.boneId}
            onClick={() => run(() => {
              if (selectedArmature && selection.boneId) keyframeBone(selectedArmature.id, selection.boneId);
            })}
          />
        </Menu>

        <Menu id="rendering" label="Rendering">
          <Row label="Renderizar imagem (PNG)" icon={ImageIcon} onClick={() => run(onRenderImage)} />
          <Row label="Renderizar vídeo (MP4)" icon={Video} onClick={() => run(onRenderVideo)} />
          <Row label="Configurações de renderização" icon={Camera} onClick={() => run(onRenderSettings)} />
          <div className="menu-sep" />
          <div className="menu-title">Sombreamento</div>
          <Row label="Material" icon={shading === 'material' ? Check : Palette} onClick={() => run(() => setShading('material'))} />
          <Row label="Sólido" icon={shading === 'solid' ? Check : Box} onClick={() => run(() => setShading('solid'))} />
          <Row label="Arame" icon={shading === 'wireframe' ? Check : Grid2x2} onClick={() => run(() => setShading('wireframe'))} />
          <Row label="Renderizado" icon={shading === 'rendered' ? Check : Sun} onClick={() => run(() => setShading('rendered'))} />
          <div className="menu-sep" />
          <Row label="Ver pela câmera ativa" icon={cameraView ? Check : Camera} disabled={!project?.activeCameraId} onClick={() => run(() => setCameraView(!cameraView))} />
          <Row label="Projeção ortográfica" kbd="5" icon={orthographic ? Check : Square} onClick={() => run(() => setOrthographic(!orthographic))} />
          <Row label="Sobreposições" icon={showOverlays ? Check : Eye} onClick={() => run(() => setShowOverlays(!showOverlays))} />
        </Menu>

        <Menu id="window" label="Window">
          <div className="menu-title">Áreas de trabalho</div>
          {WORKSPACES.map((w) => (
            <Row
              key={w.id}
              label={w.label}
              icon={workspace === w.id ? Check : w.icon}
              onClick={() => run(() => setWorkspace(w.id))}
            />
          ))}
          <div className="menu-sep" />
          <div className="menu-title">Painéis inferiores</div>
          <Row label="Linha do tempo" icon={bottomTab === 'timeline' ? Check : Film} onClick={() => run(() => setBottomTab('timeline'))} />
          <Row label="Dope Sheet" icon={bottomTab === 'dope' ? Check : Layers} onClick={() => run(() => setBottomTab('dope'))} />
          <Row label="Graph Editor" icon={bottomTab === 'graph' ? Check : Workflow} onClick={() => run(() => setBottomTab('graph'))} />
          <Row label="Áudio & Lip Sync" icon={bottomTab === 'audio' ? Check : AudioLines} onClick={() => run(() => setBottomTab('audio'))} />
          <Row label="Arquivos" icon={bottomTab === 'assets' ? Check : FolderOpen} onClick={() => run(() => setBottomTab('assets'))} />
          <Row label="Console" icon={bottomTab === 'console' ? Check : Terminal} onClick={() => run(() => setBottomTab('console'))} />
          <div className="menu-sep" />
          <div className="menu-title">Ferramentas Pro</div>
          <Row label="Motion Capture" icon={Camera} onClick={() => run(() => onOpenProTool?.('mocap'))} />
          <Row label="Facial Animation" icon={Smile} onClick={() => run(() => onOpenProTool?.('facial'))} />
          <Row label="Procedural Animation" icon={Activity} onClick={() => run(() => onOpenProTool?.('procedural'))} />
          <Row label="Tecido & Cabelo" icon={Wind} onClick={() => run(() => onOpenProTool?.('clothHair'))} />
          <Row label="Crowd Animation (Multidão)" icon={Users} onClick={() => run(() => onOpenProTool?.('crowd'))} />
          <Row label="Camera Tracking" icon={Crosshair} onClick={() => run(() => onOpenProTool?.('tracking'))} />
          <Row label="Compositor 2D / 3D" icon={Layers} onClick={() => run(() => onOpenProTool?.('compositor'))} />
          <Row label="Node Editor (Sistemas)" icon={Workflow} onClick={() => run(() => setWorkspace('nodes'))} />
          <Row label="Render Farm" icon={Server} onClick={() => run(() => onOpenProTool?.('farm'))} />
          <div className="menu-sep" />
          <div className="menu-title">Integrações</div>
          <Row label="Extensões & Plugins" icon={Puzzle} onClick={() => run(() => onOpenExtensions?.('extensions'))} />
          <Row label="MCP (Ferramentas externas)" icon={Plug} onClick={() => run(() => onOpenExtensions?.('mcp'))} />
          <div className="menu-sep" />
          <Row label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'} icon={isFullscreen ? Minimize2 : Maximize2} onClick={() => run(toggleFullscreen)} />
        </Menu>

        <Menu id="help" label="Help">
          <Row label="Atalhos de teclado" icon={Keyboard} onClick={() => run(() => setHelpModal('shortcuts'))} />
          <div className="menu-sep" />
          <Row label="Sobre o Orvia Animation" icon={Info} onClick={() => run(() => setHelpModal('about'))} />
        </Menu>
      </div>

      <span className="topbar-strip-spacer" />

      <div className="topbar-strip-actions">
        <button
          type="button"
          className="topbar-lib-btn"
          title="Abrir Navegador de Modelos, Importador Avançado & Biblioteca de Assets"
          onClick={() => setModelBrowserOpen(true)}
        >
          <Package size={12} />
          <span>Modelos 3D</span>
        </button>
        <button
          type="button"
          className={`topbar-play-btn${isPlaying ? ' is-active' : ''}`}
          title="Executar cena real no Play Mode (Espaço)"
          aria-pressed={isPlaying}
          onClick={startPlay}
        >
          <Play size={12} fill="currentColor" />
          <span>Play</span>
        </button>
        <button
          type="button"
          className={`topbar-pause-btn${isPaused ? ' is-active' : ''}`}
          title="Pausar execução mantendo física e partículas (Espaço)"
          aria-pressed={isPaused}
          disabled={!isPlaying}
          onClick={pausePlay}
        >
          <Pause size={12} fill="currentColor" />
          <span>Pause</span>
        </button>
        <button
          type="button"
          className={`topbar-stop-btn${playStatus !== 'stopped' ? ' is-ready' : ''}`}
          title="Parar Play Mode e restaurar cena original (Esc)"
          disabled={playStatus === 'stopped'}
          onClick={stopPlay}
        >
          <Square size={10} fill="currentColor" />
          <span>Stop</span>
        </button>
        <button
          type="button"
          className="topbar-restart-btn"
          title="Reiniciar cena do início em tempo real"
          onClick={restartPlay}
        >
          <RotateCcw size={12} />
          <span>Restart</span>
        </button>
      </div>
      </div>

      <div className="topbar-mainrow">
      <div className="workspace-tabs">
        {WORKSPACES.map((w) => (
          <button key={w.id} className={`ws-tab${workspace === w.id ? ' active' : ''}`} onClick={() => setWorkspace(w.id)} title={w.label}>
            <w.icon size={14} />
            <span>{w.label}</span>
          </button>
        ))}
      </div>

      <div className="topbar-right">
        <div className="transport">
          <button className="iconbtn" title="Início" onClick={() => clock.setFrame(frameStart)}><SkipBack size={14} /></button>
          <button className="iconbtn" title="Keyframe anterior" onClick={() => stepKey(-1)}><ChevronLeft size={15} /></button>
          <button
            className={`iconbtn transport-play${isPlaying ? ' active' : ''}`}
            title="Play Mode (Espaço)"
            onClick={startPlay}
            aria-pressed={isPlaying}
          >
            <Play size={14} fill="currentColor" />
          </button>
          <button
            className={`iconbtn transport-pause${isPaused ? ' active' : ''}`}
            title="Pausar Play Mode (Espaço)"
            onClick={pausePlay}
            disabled={!isPlaying}
            aria-pressed={isPaused}
          >
            <Pause size={14} fill="currentColor" />
          </button>
          <button
            className={`iconbtn transport-stop${playStatus !== 'stopped' ? ' ready' : ''}`}
            title="Parar Play Mode e restaurar cena (Esc)"
            onClick={stopPlay}
            disabled={playStatus === 'stopped'}
          >
            <Square size={12} fill="currentColor" />
          </button>
          <button
            className="iconbtn transport-restart"
            title="Reiniciar cena em tempo real"
            onClick={restartPlay}
          >
            <RotateCcw size={13} />
          </button>
          <button className="iconbtn" title="Próximo keyframe" onClick={() => stepKey(1)}><ChevronRight size={15} /></button>
          <button className="iconbtn" title="Fim" onClick={() => clock.setFrame(frameEnd)}><SkipForward size={14} /></button>
          <div className="frame-box">
            <input className="num" value={Math.round(frame)} onFocus={(e) => e.currentTarget.select()} onChange={(e) => clock.setFrame(Number(e.target.value) || 0)} />
            <span className="sep">/</span>
            <span className="end">{frameEnd}</span>
          </div>
          <span className="badge fps-badge" title="Quadros por segundo">{fps} fps</span>
        </div>
        <button className={`iconbtn auto-key-btn${autoKey ? ' active' : ''}`} title="Auto-key: grava keyframes ao transformar" onClick={() => setAutoKey(!autoKey)}>
          <span style={{ fontSize: 8.5, fontWeight: 800, letterSpacing: '0.05em' }}>AUTO</span>
        </button>
        <button className="iconbtn undo-btn" title="Desfazer (Ctrl+Z)" disabled={!past} onClick={undo}><Undo2 size={15} /></button>
        <button className="iconbtn redo-btn" title="Refazer (Ctrl+Shift+Z)" disabled={!future} onClick={redo}><Redo2 size={15} /></button>
        <button className="btn" title="Voltar aos projetos" onClick={onBack}><FolderOpen size={14} /></button>
        <button className="btn primary" onClick={onSave}><Save size={14} /> Salvar</button>
      </div>
      </div>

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
          title="Sobre o Orvia Animation"
          onClose={() => setHelpModal(null)}
          footer={<button className="btn primary" onClick={() => setHelpModal(null)}>Fechar</button>}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <HelpCircle size={18} color="var(--accent)" />
              <div>
                <b style={{ fontSize: 13.5 }}>Orvia Animation</b>
                <div className="muted">Estúdio 3D para modelagem, escultura, rigging, câmera cinematográfica, animação e renderização.</div>
              </div>
            </div>
            {project && (
              <div className="inspector-stat-pair" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
                <div className="inspector-stat"><span>Objetos</span><b>{project.objects.length}</b></div>
                <div className="inspector-stat"><span>Materiais</span><b>{project.materials.length}</b></div>
                <div className="inspector-stat"><span>Ações</span><b>{project.actions.length}</b></div>
                <div className="inspector-stat"><span>Resolução</span><b>{project.render.width}×{project.render.height}</b></div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
