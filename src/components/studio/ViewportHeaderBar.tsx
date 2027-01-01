import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { PrismIcons } from '../ui/PrismIcons';
import { EditorToolIcon } from '../ui/EditorIcon';
import { useStudio } from '../../store/studioStore';
import { getViewportRenderer, openViewportContextMenu } from '../../engine/render/bridge';
import { usePlatformInput } from '../../lib/uiMode';
import type { PivotMode } from '../../types';

const VIEW_OPTIONS = [
  { value: 'perspective', label: 'Perspectiva' },
  { value: 'front', label: 'Frontal' },
  { value: 'back', label: 'Traseira' },
  { value: 'left', label: 'Esquerda' },
  { value: 'right', label: 'Direita' },
  { value: 'top', label: 'Superior' },
  { value: 'bottom', label: 'Inferior' },
] as const;

const PIVOT_OPTIONS: Array<{ value: PivotMode; label: string }> = [
  { value: 'median', label: 'Pivô Médio' },
  { value: 'active', label: 'Ativo' },
  { value: 'cursor', label: 'Cursor 3D' },
  { value: 'origin', label: 'Origem' },
];

const SHADING_OPTIONS = [
  { value: 'material', label: 'Material', icon: PrismIcons.Palette },
  { value: 'solid', label: 'Sólido', icon: PrismIcons.Cube },
  { value: 'wireframe', label: 'Arame', icon: PrismIcons.LayoutCells },
  { value: 'rendered', label: 'Renderizado', icon: PrismIcons.Sun },
] as const;

interface Props {
  onCloseScene: () => void;
  onAddClick: () => void;
  screenMode?: boolean;
  onToggleScreenMode?: () => void;
  leftCollapsed?: boolean;
  rightCollapsed?: boolean;
  onToggleLeft?: () => void;
  onToggleRight?: () => void;
  hideInlineToolbar?: boolean;
}

export function ViewportHeaderBar({
  onCloseScene,
  onAddClick,
  screenMode: screenModeProp,
  onToggleScreenMode,
  leftCollapsed = false,
  rightCollapsed = false,
  onToggleLeft,
  onToggleRight,
  hideInlineToolbar = false,
}: Props) {
  const { showKeyboardCommands: showKbd } = usePlatformInput();
  const storeScreenMode = useStudio((s) => s.screenMode);
  const storeToggleScreenMode = useStudio((s) => s.toggleScreenMode);
  const screenMode = screenModeProp ?? storeScreenMode;
  const handleToggleScreenMode = onToggleScreenMode ?? storeToggleScreenMode;
  const project = useStudio((s) => s.project);
  const workspace = useStudio((s) => s.workspace);
  const setWorkspace = useStudio((s) => s.setWorkspace);
  const setEngineMode = useStudio((s) => s.setEngineMode);
  const mode = useStudio((s) => s.mode);
  const setMode = useStudio((s) => s.setMode);
  const enterTerrainMode = useStudio((s) => s.enterTerrainMode);
  const tool = useStudio((s) => s.tool);
  const setTool = useStudio((s) => s.setTool);
  const transformSpace = useStudio((s) => s.transformSpace);
  const setTransformSpace = useStudio((s) => s.setTransformSpace);
  const pivotMode = useStudio((s) => s.pivotMode);
  const setPivotMode = useStudio((s) => s.setPivotMode);
  const snap = useStudio((s) => s.snap);
  const setSnap = useStudio((s) => s.setSnap);
  const boxSelectMode = useStudio((s) => s.boxSelectMode);
  const setBoxSelectMode = useStudio((s) => s.setBoxSelectMode);
  const snapCursorToSelection = useStudio((s) => s.snapCursorToSelection);
  const shading = useStudio((s) => s.shading);
  const setShading = useStudio((s) => s.setShading);
  const showOverlays = useStudio((s) => s.showOverlays);
  const setShowOverlays = useStudio((s) => s.setShowOverlays);
  const showGrid = useStudio((s) => s.showGrid);
  const setShowGrid = useStudio((s) => s.setShowGrid);
  const showColliders = useStudio((s) => s.showColliders);
  const setShowColliders = useStudio((s) => s.setShowColliders);
  const cameraView = useStudio((s) => s.cameraView);
  const setCameraView = useStudio((s) => s.setCameraView);
  const orthographic = useStudio((s) => s.orthographic);
  const setOrthographic = useStudio((s) => s.setOrthographic);
  const orbitLocked = useStudio((s) => s.orbitLocked);
  const setOrbitLocked = useStudio((s) => s.setOrbitLocked);
  const selection = useStudio((s) => s.selection);
  const createNewScene = useStudio((s) => s.createNewScene);
  const switchScene = useStudio((s) => s.switchScene);
  const closeSceneTab = useStudio((s) => s.closeSceneTab);
  const sceneTabs = project?.scenes?.length
    ? project.scenes
    : [{ id: 'default', name: project?.name || '(vazio)', engineMode: project?.engineMode === '2d' ? '2d' : '3d' }];
  const activeSceneId = project?.activeSceneId ?? sceneTabs[0]?.id;

  const engineMode = project?.engineMode === '2d' ? '2d' : '3d';
  const is2d = engineMode === '2d';

  const selectedObjects = (project?.objects ?? []).filter((o) => selection.objectIds.includes(o.id));
  const activeCameraId =
    (project?.activeCameraId && project.objects.some((o) => o.id === project.activeCameraId && o.kind === 'camera')
      ? project.activeCameraId
      : null)
    ?? (selectedObjects[0]?.kind === 'camera' ? selectedObjects[0].id : null)
    ?? project?.objects.find((o) => o.kind === 'camera')?.id
    ?? null;

  const [popOpen, setPopOpen] = useState<'transform' | 'view' | 'newScene' | null>(null);
  const [popPos, setPopPos] = useState<{ top: number; left: number } | null>(null);
  const transformBtnRef = useRef<HTMLButtonElement>(null);
  const viewBtnRef = useRef<HTMLButtonElement>(null);
  const addSceneBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.menu-pop-portal')) return;
      if (
        transformBtnRef.current?.contains(target)
        || viewBtnRef.current?.contains(target)
        || addSceneBtnRef.current?.contains(target)
      ) return;
      setPopOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopOpen(null);
    };
    const onResize = () => setPopOpen(null);
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const togglePop = (which: 'transform' | 'view' | 'newScene') => {
    if (popOpen === which) {
      setPopOpen(null);
      return;
    }
    const el = which === 'transform' ? transformBtnRef.current : which === 'view' ? viewBtnRef.current : addSceneBtnRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      const width = 236;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      setPopPos({ top: r.bottom + 4, left });
    }
    setPopOpen(which);
  };

  const selectModeTarget = (m: 'object' | 'edit' | 'sculpt' | 'pose' | 'terrain') => {
    if (m === 'sculpt') setWorkspace('sculpt');
    else if (m === 'pose') setWorkspace('rig');
    else if (m === 'terrain') enterTerrainMode();
    else setMode(m);
    setPopOpen(null);
  };

  const modeDisplayLabel =
    mode === 'edit' ? 'Edição'
      : mode === 'sculpt' ? 'Escultura'
        : mode === 'pose' ? 'Pose'
          : mode === 'terrain' ? 'Terreno'
            : 'Transformar';

  return (
    <div className="vp-header-chrome">
      {/* Scene Tab Bar */}
      <div className="vp-scene-tabs">
        <div className="vp-scene-tabs-scroll" role="tablist" aria-label="Cenas abertas">
          {sceneTabs.map((sc) => {
            const isActiveTab = sc.id === activeSceneId;
            const tabMode = sc.engineMode === '2d' ? '2d' : '3d';
            const isLinkedHud = !is2d && project?.hudSceneId === sc.id;
            return (
              <div
                key={sc.id}
                role="tab"
                aria-selected={isActiveTab}
                className={`vp-scene-tab${isActiveTab ? ' active' : ''}`}
                title={`${sc.name} (${tabMode.toUpperCase()})${isLinkedHud ? ' · HUD ativo nesta cena 3D' : ''}`}
                onClick={() => {
                  if (!isActiveTab && project?.scenes?.length) switchScene(sc.id);
                }}
              >
                <span className={`vp-scene-tab-badge is-${tabMode}`}>{tabMode.toUpperCase()}</span>
                <span className="vp-scene-tab-name">{sc.name}</span>
                {isLinkedHud && <span className="vp-scene-tab-hud">HUD</span>}
                <button
                  type="button"
                  className="vp-scene-tab-close"
                  title={sceneTabs.length > 1 ? `Fechar cena ${sc.name}` : 'Fechar cena / Voltar aos projetos'}
                  onClick={(e) => {
                    e.stopPropagation();
                    const closed = project?.scenes?.length ? closeSceneTab(sc.id) : false;
                    if (!closed) onCloseScene();
                  }}
                >
                  <PrismIcons.Xmark size={11} />
                </button>
              </div>
            );
          })}
          <button
            ref={addSceneBtnRef}
            type="button"
            className="vp-scene-tab-add"
            title="Nova cena (3D ou 2D)"
            aria-label="Criar nova cena"
            onClick={() => togglePop('newScene')}
          >
            <PrismIcons.Plus size={12} />
          </button>
        </div>
        {(onToggleLeft || onToggleRight) && (
          <div className="vp-scene-panel-toggles" role="group" aria-label="Painéis laterais">
            {onToggleLeft && (
              <button
                type="button"
                className={`vp-scene-tab-right${!leftCollapsed ? ' active' : ''}`}
                title={leftCollapsed ? 'Mostrar Hierarquia e Arquivos' : 'Ocultar Hierarquia e Arquivos'}
                aria-label={leftCollapsed ? 'Mostrar painel esquerdo' : 'Ocultar painel esquerdo'}
                aria-pressed={!leftCollapsed}
                onClick={onToggleLeft}
              >
                <PrismIcons.PanelLeft size={12} />
              </button>
            )}
            {onToggleRight && (
              <button
                type="button"
                className={`vp-scene-tab-right${!rightCollapsed ? ' active' : ''}`}
                title={rightCollapsed ? 'Mostrar Inspector' : 'Ocultar Inspector'}
                aria-label={rightCollapsed ? 'Mostrar Inspector' : 'Ocultar Inspector'}
                aria-pressed={!rightCollapsed}
                onClick={onToggleRight}
              >
                <PrismIcons.PanelRight size={12} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Viewport Inline Tool Strip (hidden when Roblox Studio ribbon hosts the tools) */}
      {!hideInlineToolbar && workspace !== 'nodes' && (
        <div className="vp-inline-toolbar" role="toolbar" aria-label="Ferramentas da viewport">
          <div className="vp-it-scroll">
            <div className="vp-it-group" role="group" aria-label="Ferramenta de transformação">
            <button
              type="button"
              className={`vp-it-btn${tool === 'select' ? ' active' : ''}`}
              title="Selecionar"
              onClick={() => setTool('select')}
            >
              <EditorToolIcon name="ToolSelect" size={14} />
            </button>
            {selection.objectIds.length > 0 && (
              <>
                <button
                  type="button"
                  className={`vp-it-btn${tool === 'move' ? ' active' : ''}`}
                  title={showKbd ? 'Mover (G)' : 'Mover'}
                  onClick={() => setTool('move')}
                >
                  <EditorToolIcon name="ToolMove" size={14} />
                </button>
                <button
                  type="button"
                  className={`vp-it-btn${tool === 'rotate' ? ' active' : ''}`}
                  title={showKbd ? 'Girar (R)' : 'Girar'}
                  onClick={() => setTool('rotate')}
                >
                  <EditorToolIcon name="ToolRotate" size={14} />
                </button>
                <button
                  type="button"
                  className={`vp-it-btn${tool === 'scale' ? ' active' : ''}`}
                  title={showKbd ? 'Escalar (S)' : 'Escalar'}
                  onClick={() => setTool('scale')}
                >
                  <EditorToolIcon name="ToolScale" size={14} />
                </button>
              </>
            )}
          </div>

          <span className="vp-it-sep" aria-hidden="true" />

          <div className="vp-it-group" role="group" aria-label="Espaço, encaixe e seleção">
            {selection.objectIds.length > 0 && (
              <button
                type="button"
                className={`vp-it-btn${transformSpace === 'local' ? ' active' : ''}`}
                title={`Espaço: ${transformSpace === 'world' ? 'Global' : 'Local'}`}
                onClick={() => setTransformSpace(transformSpace === 'world' ? 'local' : 'world')}
              >
                <PrismIcons.Globe size={12} />
              </button>
            )}
            <button
              type="button"
              className={`vp-it-btn${snap ? ' active' : ''}`}
              title="Encaixe (Snap)"
              onClick={() => setSnap(!snap)}
            >
              <EditorToolIcon name={snap ? 'Snap' : 'SnapDisable'} size={13} />
            </button>
            <button
              type="button"
              className={`vp-it-btn${boxSelectMode ? ' active' : ''}`}
              title="Seleção por caixa"
              onClick={() => setBoxSelectMode(!boxSelectMode)}
            >
              <PrismIcons.SquareDashedCircle size={12} />
            </button>
          </div>

          <span className="vp-it-sep" aria-hidden="true" />

          <div className="vp-it-group">
            <button
              ref={transformBtnRef}
              type="button"
              className={`vp-it-drop${popOpen === 'transform' || mode !== 'object' ? ' active' : ''}`}
              title="Modo de edição, pivô e 2D/3D"
              aria-expanded={popOpen === 'transform'}
              onClick={() => togglePop('transform')}
            >
              <span>{modeDisplayLabel}</span>
            </button>

            <button
              ref={viewBtnRef}
              type="button"
              className={`vp-it-drop${popOpen === 'view' ? ' active' : ''}`}
              title="Visualizar, sombreamento e vistas"
              aria-expanded={popOpen === 'view'}
              onClick={() => togglePop('view')}
            >
              <span>Visualizar</span>
              <PrismIcons.ChevronDown size={11} />
            </button>
          </div>
          </div>

          <div className="vp-it-group vp-it-pinned" role="group" aria-label="Colisores, foco, câmera e menu rápido">
            <button
              type="button"
              className={`vp-it-btn${showColliders ? ' active' : ''}`}
              title={showColliders ? 'Ocultar colisores' : 'Mostrar colisores'}
              onClick={() => setShowColliders(!showColliders)}
            >
              <EditorToolIcon name="CollisionShape3D" size={14} />
            </button>
            <button
              type="button"
              className="vp-it-btn"
              title={showKbd ? 'Focar seleção (F)' : 'Focar seleção'}
              onClick={() => getViewportRenderer()?.focusSelection()}
            >
              <PrismIcons.Target size={12} />
            </button>
            <button
              type="button"
              className={`vp-it-btn${orbitLocked ? ' active' : ''}`}
              title={orbitLocked ? 'Destravar câmera' : 'Travar câmera'}
              onClick={() => setOrbitLocked(!orbitLocked)}
            >
              {orbitLocked ? <EditorToolIcon name="LockViewport" size={13} /> : <PrismIcons.LockOpen size={12} />}
            </button>
            <button
              type="button"
              className="vp-it-btn"
              title={showKbd ? 'Menu rápido da cena (Shift+A)' : 'Menu rápido da cena'}
              onClick={(e) => {
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                openViewportContextMenu(rect.left - 120, rect.bottom + 4);
              }}
            >
              <PrismIcons.Sliders size={12} />
            </button>
          </div>
        </div>
      )}

      {/* Transformar Popover */}
      {popOpen === 'transform' && popPos && createPortal(
        <div
          className="menu-pop menu-pop-portal"
          role="menu"
          style={{ position: 'fixed', top: popPos.top, left: popPos.left, width: 224 }}
        >
          <div className="menu-title">Modo de edição</div>
          <button type="button" className="menu-row" onClick={() => selectModeTarget('object')}>
            {mode === 'object' ? <PrismIcons.Check size={13} /> : <PrismIcons.Compass size={13} />}
            <span>Modo Objeto</span>
            {showKbd && <span className="kbd">Tab</span>}
          </button>
          {!is2d && (
            <>
              <button type="button" className="menu-row" onClick={() => selectModeTarget('edit')}>
                {mode === 'edit' ? <PrismIcons.Check size={13} /> : <PrismIcons.Frame size={13} />}
                <span>Modo Edição</span>
              </button>
              <button type="button" className="menu-row" onClick={() => selectModeTarget('sculpt')}>
                {mode === 'sculpt' ? <PrismIcons.Check size={13} /> : <PrismIcons.Brush size={13} />}
                <span>Modo Escultura</span>
              </button>
              <button type="button" className="menu-row" onClick={() => selectModeTarget('pose')}>
                {mode === 'pose' ? <PrismIcons.Check size={13} /> : <PrismIcons.PersonRig size={13} />}
                <span>Modo Pose (Rigging)</span>
              </button>
              <button type="button" className="menu-row" onClick={() => selectModeTarget('terrain')}>
                {mode === 'terrain' ? <PrismIcons.Check size={13} /> : <PrismIcons.Terrain size={13} />}
                <span>Editor de Terreno</span>
              </button>
            </>
          )}
          <div className="menu-sep" />
          <div className="menu-title">Ponto de pivô</div>
          {PIVOT_OPTIONS.map((p) => (
            <button
              key={p.value}
              type="button"
              className="menu-row"
              onClick={() => { setPivotMode(p.value); setPopOpen(null); }}
            >
              {pivotMode === p.value ? <PrismIcons.Check size={13} /> : <span style={{ width: 13 }} />}
              <span>{is2d && p.value === 'cursor' ? 'Cursor 2D' : p.label}</span>
            </button>
          ))}
          <button
            type="button"
            className="menu-row"
            onClick={() => { snapCursorToSelection(); setPopOpen(null); }}
          >
            <PrismIcons.Target size={13} />
            <span>{is2d ? 'Levar Cursor 2D à seleção' : 'Levar Cursor 3D à seleção'}</span>
          </button>
          <div className="menu-sep" />
          <div className="menu-title">Dimensão da Cena</div>
          <button type="button" className="menu-row" onClick={() => { setEngineMode('3d'); setPopOpen(null); }}>
            {engineMode === '3d' ? <PrismIcons.Check size={13} /> : <PrismIcons.Cube size={13} />}
            <span>Cena 3D (XYZ)</span>
          </button>
          <button type="button" className="menu-row" onClick={() => { setEngineMode('2d'); setPopOpen(null); }}>
            {engineMode === '2d' ? <PrismIcons.Check size={13} /> : <PrismIcons.Square size={13} />}
            <span>Cena 2D (XY)</span>
          </button>
        </div>,
        document.body,
      )}

      {/* Visualizar Popover */}
      {popOpen === 'view' && popPos && createPortal(
        <div
          className="menu-pop menu-pop-portal"
          role="menu"
          style={{ position: 'fixed', top: popPos.top, left: popPos.left, width: 236, maxHeight: '72vh' }}
        >
          <div className="menu-title">Sombreamento</div>
          {SHADING_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            return (
              <button
                key={opt.value}
                type="button"
                className="menu-row"
                onClick={() => { setShading(opt.value); setPopOpen(null); }}
              >
                {shading === opt.value ? <PrismIcons.Check size={13} /> : <Icon size={13} />}
                <span>{opt.label}</span>
              </button>
            );
          })}
          {!is2d && (
            <>
              <div className="menu-sep" />
              <div className="menu-title">Vistas da câmera</div>
              {VIEW_OPTIONS.map((v) => (
                <button
                  key={v.value}
                  type="button"
                  className="menu-row"
                  onClick={() => { getViewportRenderer()?.setView(v.value as any); setPopOpen(null); }}
                >
                  <span style={{ width: 13 }} />
                  <span>{v.label}</span>
                </button>
              ))}
            </>
          )}
          <div className="menu-sep" />
          <div className="menu-title">Exibição</div>
          <button type="button" className="menu-row" onClick={() => setShowOverlays(!showOverlays)}>
            {showOverlays ? <PrismIcons.Check size={13} /> : <PrismIcons.Eye size={13} />}
            <span>Sobreposições</span>
          </button>
          <button type="button" className="menu-row" onClick={() => setShowGrid(!showGrid)}>
            {showGrid ? <PrismIcons.Check size={13} /> : <PrismIcons.LayoutCells size={13} />}
            <span>Grade do piso</span>
          </button>
          <button type="button" className="menu-row" onClick={() => setShowColliders(!showColliders)}>
            {showColliders ? <PrismIcons.Check size={13} /> : <PrismIcons.ShieldCheck size={13} />}
            <span>Colisões visíveis</span>
          </button>
          {activeCameraId && (
            <button
              type="button"
              className="menu-row"
              onClick={() => { setCameraView(!cameraView); setPopOpen(null); }}
            >
              {cameraView ? <PrismIcons.Check size={13} /> : <PrismIcons.Camera size={13} />}
              <span>Pré-visualizar câmera</span>
            </button>
          )}
          {!is2d && (
            <button type="button" className="menu-row" onClick={() => { setOrthographic(!orthographic); setPopOpen(null); }}>
              {orthographic ? <PrismIcons.Check size={13} /> : <PrismIcons.Square size={13} />}
              <span>Projeção ortográfica</span>
              {showKbd && <span className="kbd">5</span>}
            </button>
          )}
        </div>,
        document.body,
      )}

      {/* Nova Cena Popover */}
      {popOpen === 'newScene' && popPos && createPortal(
        <div
          className="menu-pop menu-pop-portal"
          role="menu"
          style={{ position: 'fixed', top: popPos.top, left: popPos.left, width: 224 }}
        >
          <div className="menu-title">Nova Cena</div>
          <button
            type="button"
            className="menu-row"
            onClick={() => { createNewScene('3d'); setPopOpen(null); }}
          >
            <PrismIcons.Cube size={13} />
            <span>Cena 3D</span>
          </button>
          <button
            type="button"
            className="menu-row"
            onClick={() => { createNewScene('2d'); setPopOpen(null); }}
          >
            <PrismIcons.Square size={13} />
            <span>Cena 2D</span>
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
