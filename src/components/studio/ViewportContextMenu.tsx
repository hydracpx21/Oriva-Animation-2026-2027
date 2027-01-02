import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import type { EditMode, LightData, SceneObject, SelectMode, ToolId, Vec3 } from '../../types';
import { useStudio } from '../../store/studioStore';
import { filterObjectsForMode, isObjectCompatibleWithMode, resolveEngineMode } from '../../engine/scene/modeIsolation';
import { formatClipDuration, resolveModelAnimationInfo } from '../../engine/anim/modelAnimations';
import { usePlatformInput } from '../../lib/uiMode';

export const PRISM_DRAG_PRIMITIVE_MIME = 'application/x-prism-primitive';

interface Props {
  x: number;
  y: number;
  worldPoint: Vec3;
  hitObject: SceneObject | null;
  mode: EditMode;
  selectMode: SelectMode;
  orbitLocked: boolean;
  boxSelectMode: boolean;
  onClose: () => void;
  onFocusSelection: () => void;
  onImportModelFile: () => void;
  onAddImage2D?: () => void;
  onToggleOrbitLock: () => void;
  onToggleBoxSelect: () => void;
  onApplyEditOp: (op: ToolId) => void;
  onDragPrimitiveStart?: () => void;
}

const PRIMITIVE_ITEMS: Array<{ id: string; label: string; icon: any }> = [
  { id: 'cube', label: 'Cubo', icon: PrismIcons.Cube },
  { id: 'sphere', label: 'Esfera', icon: PrismIcons.Sphere },
  { id: 'cylinder', label: 'Cilindro', icon: PrismIcons.Shapes3 },
  { id: 'cone', label: 'Cone', icon: PrismIcons.Terrain },
  { id: 'plane', label: 'Plano', icon: PrismIcons.LayoutCells },
  { id: 'checker_ground', label: 'Chão Quadriculado', icon: PrismIcons.LayoutCells },
  { id: 'torus', label: 'Toro', icon: PrismIcons.Refresh },
  { id: 'grid', label: 'Grade', icon: PrismIcons.LayoutCells },
];

const LIGHT_ITEMS: Array<{ id: LightData['type']; label: string }> = [
  { id: 'point', label: 'Luz Ponto' },
  { id: 'directional', label: 'Luz Sol' },
  { id: 'spot', label: 'Luz Spot' },
  { id: 'area', label: 'Luz Área' },
  { id: 'ambient', label: 'Luz Ambiente' },
];

export function ViewportContextMenu({
  x,
  y,
  worldPoint,
  hitObject,
  mode,
  selectMode,
  orbitLocked,
  boxSelectMode,
  onClose,
  onFocusSelection,
  onImportModelFile,
  onAddImage2D,
  onToggleOrbitLock,
  onToggleBoxSelect,
  onApplyEditOp,
  onDragPrimitiveStart,
}: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  const { showKeyboardCommands: showKbd } = usePlatformInput();
  const [pos, setPos] = useState({ left: x, top: y });
  const [section, setSection] = useState<'main' | 'mesh' | 'light' | 'sim' | 'anim'>('main');

  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const cursor3d = useStudio((s) => s.cursor3d);
  const addPrimitive = useStudio((s) => s.addPrimitive);
  const addLight = useStudio((s) => s.addLight);
  const addCamera = useStudio((s) => s.addCamera);
  const addArmature = useStudio((s) => s.addArmature);
  const addEmpty = useStudio((s) => s.addEmpty);
  const addParticles = useStudio((s) => s.addParticles);
  const addVfx = useStudio((s) => s.addVfx);
  const addCloth = useStudio((s) => s.addCloth);
  const addHair = useStudio((s) => s.addHair);
  const addGodotNode = useStudio((s) => s.addGodotNode);
  const addUi2D = useStudio((s) => s.addUi2D);
  const setSelection = useStudio((s) => s.setSelection);
  const setMode = useStudio((s) => s.setMode);
  const setSelectMode = useStudio((s) => s.setSelectMode);
  const setTool = useStudio((s) => s.setTool);
  const setCursor3d = useStudio((s) => s.setCursor3d);
  const setTransform = useStudio((s) => s.setTransform);
  const updateObject = useStudio((s) => s.updateObject);
  const duplicateSelected = useStudio((s) => s.duplicateSelected);
  const deleteSelected = useStudio((s) => s.deleteSelected);
  const snapCursorToSelection = useStudio((s) => s.snapCursorToSelection);
  const selectLinkedGeometry = useStudio((s) => s.selectLinkedGeometry);
  const selectAllGeometry = useStudio((s) => s.selectAllGeometry);
  const separateSelectedGeometry = useStudio((s) => s.separateSelectedGeometry);
  const deleteGeometrySelection = useStudio((s) => s.deleteGeometrySelection);
  const attachBlueprintToObject = useStudio((s) => s.attachBlueprintToObject);
  const extractAnimationToEditor = useStudio((s) => s.extractAnimationToEditor);
  const extractAllModelAnimations = useStudio((s) => s.extractAllModelAnimations);
  const setBottomTab = useStudio((s) => s.setBottomTab);

  const engineMode = resolveEngineMode(project);
  const is2d = engineMode === '2d';
  const modeObjects = filterObjectsForMode(project?.objects ?? [], engineMode);
  const selectedObjs = modeObjects.filter((o) => selection.objectIds.includes(o.id));
  const safeHit = hitObject && isObjectCompatibleWithMode(hitObject, engineMode, project?.objects) ? hitObject : null;
  const primary = selectedObjs[0] ?? safeHit ?? null;
  const hasSelection = selectedObjs.length > 0;
  const animTargets = useMemo(
    () => (safeHit ? [safeHit.id] : selection.objectIds),
    [safeHit, selection.objectIds],
  );
  const animInfo = useMemo(
    () => resolveModelAnimationInfo(project, animTargets),
    [project, animTargets],
  );
  const fps = project?.render?.fps ?? 30;

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 10;
    const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
    setPos({
      left: Math.min(Math.max(pad, x), maxLeft),
      top: Math.min(Math.max(pad, y), maxTop),
    });
  }, [x, y, section]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [onClose]);

  const run = (fn: () => void) => {
    fn();
    onClose();
  };

  const selectAllObjects = () => {
    const ids = modeObjects.filter((o) => !o.locked && o.visible).map((o) => o.id);
    setSelection(ids, false);
  };

  const invertSelection = () => {
    const cur = new Set(selection.objectIds);
    const ids = modeObjects
      .filter((o) => !o.locked && o.visible && !cur.has(o.id))
      .map((o) => o.id);
    setSelection(ids, false);
  };

  const moveSelectionToCursor = () => {
    if (!selectedObjs.length) return;
    for (const o of selectedObjs) {
      if (o.locked) continue;
      setTransform(o.id, { ...o.transform, position: [...cursor3d] as Vec3 }, false);
    }
  };

  const selectHierarchyRoot = () => {
    if (!project || !primary) return;
    let cur = primary;
    while (cur.parentId) {
      const parent = project.objects.find((o) => o.id === cur.parentId);
      if (!parent) break;
      cur = parent;
    }
    const ids = new Set<string>([cur.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const o of project.objects) {
        if (o.parentId && ids.has(o.parentId) && !ids.has(o.id)) {
          ids.add(o.id);
          grew = true;
        }
      }
    }
    setSelection([...ids], false);
  };

  return (
    <div
      ref={menuRef}
      className="vp-ctx-menu"
      style={{ left: pos.left, top: pos.top }}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="vp-ctx-header">
        <span className="vp-ctx-title">
          {section === 'mesh' ? 'Adicionar Malha'
            : section === 'light' ? 'Adicionar Luz'
              : section === 'sim' ? 'Adicionar Simulação'
                : section === 'anim' ? 'Extrair Animações'
                  : mode === 'edit' ? 'Edição de Malha'
                    : primary ? primary.name : 'Menu da Cena'}
        </span>
        {section !== 'main' && (
          <button type="button" className="vp-ctx-back" onClick={() => setSection('main')}>
            Voltar
          </button>
        )}
      </div>

      {section === 'mesh' && (
        <div className="vp-ctx-group">
          <div className="vp-ctx-hint">Clique para criar aqui ou arraste para a cena</div>
          {PRIMITIVE_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className="vp-ctx-item"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(PRISM_DRAG_PRIMITIVE_MIME, item.id);
                  e.dataTransfer.effectAllowed = 'copy';
                  onDragPrimitiveStart?.();
                  setTimeout(onClose, 10);
                }}
                onClick={() => run(() => addPrimitive(item.id, worldPoint))}
              >
                <Icon size={13} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {section === 'light' && (
        <div className="vp-ctx-group">
          {LIGHT_ITEMS.map((l) => (
            <button
              key={l.id}
              type="button"
              className="vp-ctx-item"
              onClick={() => run(() => addLight(l.id))}
            >
              <PrismIcons.Sun size={13} />
              <span>{l.label}</span>
            </button>
          ))}
        </div>
      )}

      {section === 'sim' && (
        <div className="vp-ctx-group">
          <button type="button" className="vp-ctx-item" onClick={() => run(() => addVfx({ openEditor: true }))}>
            <PrismIcons.Flame size={13} /> <span>Efeito VFX (Cena Separada)</span>
          </button>
          <button type="button" className="vp-ctx-item" onClick={() => run(() => addParticles())}>
            <PrismIcons.Flame size={13} /> <span>Partículas</span>
          </button>
          <button type="button" className="vp-ctx-item" onClick={() => run(() => addCloth())}>
            <PrismIcons.Layers3D size={13} /> <span>Tecido</span>
          </button>
          <button type="button" className="vp-ctx-item" onClick={() => run(() => addHair())}>
            <PrismIcons.Brush size={13} /> <span>Cabelo</span>
          </button>
        </div>
      )}

      {section === 'anim' && animInfo.targetObj && (
        <div className="vp-ctx-group">
          <div className="vp-ctx-hint">Toque para extrair e abrir em Animação</div>
          {animInfo.originalClips.map((clip) => {
            const { seconds } = formatClipDuration(clip, fps);
            const alreadyExtracted = Boolean(animInfo.extractedBySourceId[clip.id]);
            return (
              <button
                key={clip.id}
                type="button"
                className="vp-ctx-item"
                onClick={() => run(() => extractAnimationToEditor(clip.id, animInfo.targetObj!.id))}
              >
                <PrismIcons.Filmstrip size={13} />
                <span className="flex-1 truncate">{clip.name}</span>
                <span className="text-[10px] opacity-65">{alreadyExtracted ? 'Aberta' : seconds}</span>
              </button>
            );
          })}
          {animInfo.originalClips.length > 1 && (
            <button
              type="button"
              className="vp-ctx-item"
              onClick={() => run(() => extractAllModelAnimations(animInfo.targetObj!.id))}
            >
              <PrismIcons.Layers size={13} />
              <span>Extrair todas ({animInfo.originalClips.length})</span>
            </button>
          )}
        </div>
      )}

      {section === 'main' && (
        <>
          {animInfo.targetObj && (animInfo.originalClips.length > 0 || animInfo.clips.length > 0) && (
            <>
              <div className="vp-ctx-group">
                <div className="vp-ctx-label">Animações do modelo</div>
                {animInfo.originalClips.length > 0 ? (
                  <>
                    <button
                      type="button"
                      className="vp-ctx-item"
                      onClick={() => run(() => {
                        if (animInfo.originalClips.length === 1) {
                          extractAnimationToEditor(animInfo.originalClips[0].id, animInfo.targetObj!.id);
                        } else {
                          extractAllModelAnimations(animInfo.targetObj!.id);
                        }
                      })}
                    >
                      <PrismIcons.Filmstrip size={13} />
                      <span>
                        {animInfo.originalClips.length === 1
                          ? 'Extrair animação'
                          : `Extrair animações (${animInfo.originalClips.length})`}
                      </span>
                    </button>
                    {animInfo.originalClips.length > 1 && (
                      <button
                        type="button"
                        className="vp-ctx-item"
                        onClick={() => setSection('anim')}
                      >
                        <PrismIcons.Layers size={13} />
                        <span>Escolher animação…</span>
                        <PrismIcons.ChevronRight size={12} className="vp-ctx-arrow" />
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    className="vp-ctx-item"
                    onClick={() => run(() => {
                      setSelection([animInfo.targetObj!.id], false);
                      setBottomTab('anim');
                      window.dispatchEvent(new CustomEvent('prism:open-dock', { detail: { tab: 'anim' } }));
                    })}
                  >
                    <PrismIcons.Filmstrip size={13} />
                    <span>Abrir em Animação</span>
                  </button>
                )}
              </div>
              <div className="vp-ctx-sep" />
            </>
          )}

          {/* Add / Create Section (Mode-isolated) */}
          <div className="vp-ctx-group">
            <div className="vp-ctx-label">{is2d ? 'Adicionar na cena 2D' : 'Adicionar no ponto'}</div>
            {is2d ? (
              <>
                {onAddImage2D && (
                  <button type="button" className="vp-ctx-item" onClick={() => run(onAddImage2D)}>
                    <PrismIcons.Picture size={13} /> <span>Imagem / Sprite 2D…</span>
                  </button>
                )}
                <button type="button" className="vp-ctx-item" onClick={() => setSection('light')}>
                  <PrismIcons.Sun size={13} /> <span>Luz</span> <PrismIcons.ChevronRight size={12} className="vp-ctx-arrow" />
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addCamera())}>
                  <PrismIcons.Camera size={13} /> <span>Câmera 2D</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addGodotNode('2d:Outline2D'))}>
                  <PrismIcons.Frame size={13} /> <span>Outline2D</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addVfx({ openEditor: true }))}>
                  <PrismIcons.Flame size={13} /> <span>Efeito VFX</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addEmpty())}>
                  <PrismIcons.Layers size={13} /> <span>Nó Vazio 2D</span>
                </button>
              </>
            ) : (
              <>
                <button type="button" className="vp-ctx-item" onClick={() => setSection('mesh')}>
                  <PrismIcons.Cube size={13} /> <span>Malha / Primitiva</span> <PrismIcons.ChevronRight size={12} className="vp-ctx-arrow" />
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => setSection('light')}>
                  <PrismIcons.Sun size={13} /> <span>Luz</span> <PrismIcons.ChevronRight size={12} className="vp-ctx-arrow" />
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addCamera('camera3d'))}>
                  <PrismIcons.Camera size={13} /> <span>Camera3D</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addCamera('xrcamera3d'))}>
                  <PrismIcons.Camera size={13} /> <span>XRCamera3D</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addGodotNode('3d:Outline3D'))}>
                  <PrismIcons.Frame size={13} /> <span>Outline3D</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addArmature())}>
                  <PrismIcons.PersonRig size={13} /> <span>Armadura / Rig</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addEmpty())}>
                  <PrismIcons.Layers size={13} /> <span>Objeto Vazio</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => setSection('sim')}>
                  <PrismIcons.Boxes3 size={13} /> <span>Simulação</span> <PrismIcons.ChevronRight size={12} className="vp-ctx-arrow" />
                </button>
                <div className="vp-ctx-sep" />
                <div className="vp-ctx-label">Controles 2D</div>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addUi2D('label', selection.objectIds[0] ?? null))}>
                  <PrismIcons.Font size={13} /> <span>Texto (Label)</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addUi2D('button', selection.objectIds[0] ?? null))}>
                  <PrismIcons.Square size={13} /> <span>Botão (Button)</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addUi2D('progress_bar', selection.objectIds[0] ?? null))}>
                  <PrismIcons.SquareBars size={13} /> <span>Barra (ProgressBar)</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addUi2D('texture_rect', selection.objectIds[0] ?? null))}>
                  <PrismIcons.Picture size={13} /> <span>Imagem (TextureRect)</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addUi2D('panel', selection.objectIds[0] ?? null))}>
                  <PrismIcons.SquareDashed size={13} /> <span>Painel (Panel)</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addUi2D('color_rect', selection.objectIds[0] ?? null))}>
                  <PrismIcons.Palette size={13} /> <span>Retângulo (ColorRect)</span>
                </button>
              </>
            )}
          </div>

          {!is2d && (
            <>
              <div className="vp-ctx-sep" />
              <div className="vp-ctx-group">
                <button type="button" className="vp-ctx-item" onClick={() => run(onImportModelFile)}>
                  <PrismIcons.Upload size={13} /> <span>Importar arquivo 3D…</span>
                </button>
              </div>
            </>
          )}

          <div className="vp-ctx-sep" />

          {/* Transform & Selection Tools */}
          {mode === 'edit' ? (
            <div className="vp-ctx-group">
              <div className="vp-ctx-label">Por partes</div>
              <div className="vp-ctx-seg">
                <button type="button" className={selectMode === 'vertex' ? 'active' : ''} onClick={() => setSelectMode('vertex')}>Vértice</button>
                <button type="button" className={selectMode === 'edge' ? 'active' : ''} onClick={() => setSelectMode('edge')}>Aresta</button>
                <button type="button" className={selectMode === 'face' ? 'active' : ''} onClick={() => setSelectMode('face')}>Face</button>
              </div>
              <button type="button" className="vp-ctx-item" onClick={() => run(() => selectLinkedGeometry())}>
                <PrismIcons.SquareDashed size={13} /> <span>Selecionar parte conectada</span> {showKbd && <kbd>L</kbd>}
              </button>
              <button type="button" className="vp-ctx-item" onClick={() => run(() => selectAllGeometry())}>
                <PrismIcons.Boxes3 size={13} /> <span>Selecionar toda malha</span> {showKbd && <kbd>A</kbd>}
              </button>
              <button type="button" className="vp-ctx-item" onClick={() => run(() => onApplyEditOp('extrude'))}>
                <PrismIcons.Plus size={13} /> <span>Extrudar seleção</span>
              </button>
              <button type="button" className="vp-ctx-item" onClick={() => run(() => separateSelectedGeometry('selection'))}>
                <PrismIcons.Scissors size={13} /> <span>Separar seleção</span> {showKbd && <kbd>P</kbd>}
              </button>
              <button type="button" className="vp-ctx-item" onClick={() => run(() => separateSelectedGeometry('loose'))}>
                <PrismIcons.Layers size={13} /> <span>Separar todas as partes</span>
              </button>
              <button type="button" className="vp-ctx-item danger" onClick={() => run(() => deleteGeometrySelection())}>
                <PrismIcons.Trash size={13} /> <span>Excluir geometria</span>
              </button>
            </div>
          ) : (
            <div className="vp-ctx-group">
              <div className="vp-ctx-label">{hasSelection ? 'Transformar & Selecionar' : 'Selecionar'}</div>
              {hasSelection && (
                <div className="vp-ctx-seg">
                  <button type="button" onClick={() => run(() => setTool('move'))}><PrismIcons.Move size={11} /> Mover</button>
                  <button type="button" onClick={() => run(() => setTool('rotate'))}><PrismIcons.Refresh size={11} /> Girar</button>
                  <button type="button" onClick={() => run(() => setTool('scale'))}><PrismIcons.Expand size={11} /> Escala</button>
                </div>
              )}
              <button type="button" className={`vp-ctx-item${boxSelectMode ? ' active' : ''}`} onClick={() => run(onToggleBoxSelect)}>
                <PrismIcons.SquareDashed size={13} /> <span>{boxSelectMode ? 'Desativar seleção por caixa' : 'Seleção por caixa'}</span>
              </button>
              {primary && !is2d && (
                <>
                  <button type="button" className="vp-ctx-item" onClick={() => run(() => { setSelection([primary.id], false); setMode('edit'); })}>
                    <PrismIcons.SquareDashed size={13} /> <span>Editar malha por partes</span> {showKbd && <kbd>Tab</kbd>}
                  </button>
                  <button type="button" className="vp-ctx-item" onClick={() => run(selectHierarchyRoot)}>
                    <PrismIcons.Layers size={13} /> <span>Selecionar conjunto completo</span>
                  </button>
                </>
              )}
              <button type="button" className="vp-ctx-item" onClick={() => run(selectAllObjects)}>
                <PrismIcons.Boxes3 size={13} /> <span>Selecionar tudo</span>
              </button>
              {hasSelection && (
                <button type="button" className="vp-ctx-item" onClick={() => run(invertSelection)}>
                  <PrismIcons.Refresh size={13} /> <span>Inverter seleção</span>
                </button>
              )}
              {hasSelection && (
                <>
                  <button type="button" className="vp-ctx-item" onClick={() => run(duplicateSelected)}>
                    <PrismIcons.Copy size={13} /> <span>Duplicar</span>
                  </button>
                  <button type="button" className="vp-ctx-item" onClick={() => run(onFocusSelection)}>
                    <PrismIcons.Target size={13} /> <span>Focar na câmera</span> {showKbd && <kbd>F</kbd>}
                  </button>
                  <button type="button" className="vp-ctx-item" onClick={() => run(moveSelectionToCursor)}>
                    <PrismIcons.Target size={13} /> <span>{is2d ? 'Mover para o Cursor 2D' : 'Mover para o Cursor 3D'}</span>
                  </button>
                </>
              )}
            </div>
          )}

          <div className="vp-ctx-sep" />

          {/* Safety & Protection */}
          <div className="vp-ctx-group">
            <button type="button" className="vp-ctx-item" onClick={() => run(() => setCursor3d(worldPoint))}>
              <PrismIcons.Target size={13} /> <span>{is2d ? 'Posicionar Cursor 2D aqui' : 'Posicionar Cursor 3D aqui'}</span>
            </button>
            {hasSelection && (
              <button type="button" className="vp-ctx-item" onClick={() => run(() => snapCursorToSelection())}>
                <PrismIcons.Target size={13} /> <span>{is2d ? 'Cursor 2D na seleção' : 'Cursor 3D na seleção'}</span>
              </button>
            )}
            <button type="button" className="vp-ctx-item" onClick={() => run(onToggleOrbitLock)}>
              {orbitLocked ? <PrismIcons.LockOpen size={13} /> : <PrismIcons.Lock size={13} />}
              <span>{orbitLocked ? 'Destravar câmera' : 'Travar câmera (evitar giro)'}</span>
            </button>
            {primary && (
              <>
                <button
                  type="button"
                  className="vp-ctx-item"
                  onClick={() => run(() => attachBlueprintToObject(primary.id))}
                >
                  <PrismIcons.NodesRight size={13} />
                  <span>{primary.blueprint ? 'Abrir Blueprint…' : 'Adicionar Blueprint…'}</span>
                </button>
                <button
                  type="button"
                  className="vp-ctx-item"
                  onClick={() => run(() => updateObject(primary.id, { locked: !primary.locked }))}
                >
                  {primary.locked ? <PrismIcons.LockOpen size={13} /> : <PrismIcons.Lock size={13} />}
                  <span>{primary.locked ? 'Destravar objeto' : 'Travar objeto'}</span>
                </button>
                <button
                  type="button"
                  className="vp-ctx-item"
                  onClick={() => run(() => updateObject(primary.id, { visible: !primary.visible }))}
                >
                  {primary.visible ? <PrismIcons.EyeSlash size={13} /> : <PrismIcons.Eye size={13} />}
                  <span>{primary.visible ? 'Ocultar objeto' : 'Mostrar objeto'}</span>
                </button>
              </>
            )}
            {hasSelection && mode === 'object' && (
              <button type="button" className="vp-ctx-item danger" onClick={() => run(deleteSelected)}>
                <PrismIcons.Trash size={13} /> <span>Excluir seleção</span> {showKbd && <kbd>Del</kbd>}
              </button>
            )}
          </div>
        </>
      )}

      <div className="vp-ctx-coords">
        {is2d
          ? `X ${worldPoint[0].toFixed(2)} · Y ${worldPoint[1].toFixed(2)}`
          : `X ${worldPoint[0].toFixed(2)} · Y ${worldPoint[1].toFixed(2)} · Z ${worldPoint[2].toFixed(2)}`}
      </div>
    </div>
  );
}
