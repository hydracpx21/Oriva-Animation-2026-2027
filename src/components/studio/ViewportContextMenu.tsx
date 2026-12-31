import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Bone, Box, Boxes, Camera, ChevronRight, Circle, Copy, Crosshair, Cylinder,
  Eye, EyeOff, Focus, Grid2x2, Image as ImageIcon, Layers, Lock, Move3d, Plus, Rotate3d,
  Scaling, Scan, Scissors, Shirt, Sun, Trash2, Unlock, Upload, Wind, Flame,
  SquareDashedMousePointer, Workflow,
} from 'lucide-react';
import type { EditMode, LightData, SceneObject, SelectMode, ToolId, Vec3 } from '../../types';
import { useStudio } from '../../store/studioStore';
import { filterObjectsForMode, isObjectCompatibleWithMode, resolveEngineMode } from '../../engine/scene/modeIsolation';

export const ORVIA_DRAG_PRIMITIVE_MIME = 'application/x-orvia-primitive';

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
  { id: 'cube', label: 'Cubo', icon: Box },
  { id: 'sphere', label: 'Esfera', icon: Circle },
  { id: 'cylinder', label: 'Cilindro', icon: Cylinder },
  { id: 'cone', label: 'Cone', icon: Plus },
  { id: 'plane', label: 'Plano', icon: Grid2x2 },
  { id: 'torus', label: 'Toro', icon: Rotate3d },
  { id: 'grid', label: 'Grade', icon: Grid2x2 },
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
  const [pos, setPos] = useState({ left: x, top: y });
  const [section, setSection] = useState<'main' | 'mesh' | 'light' | 'sim'>('main');

  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const cursor3d = useStudio((s) => s.cursor3d);
  const addPrimitive = useStudio((s) => s.addPrimitive);
  const addLight = useStudio((s) => s.addLight);
  const addCamera = useStudio((s) => s.addCamera);
  const addArmature = useStudio((s) => s.addArmature);
  const addEmpty = useStudio((s) => s.addEmpty);
  const addParticles = useStudio((s) => s.addParticles);
  const addCloth = useStudio((s) => s.addCloth);
  const addHair = useStudio((s) => s.addHair);
  const addGodotNode = useStudio((s) => s.addGodotNode);
  const addHudElement = useStudio((s) => s.addHudElement);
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

  const engineMode = resolveEngineMode(project);
  const is2d = engineMode === '2d';
  const modeObjects = filterObjectsForMode(project?.objects ?? [], engineMode);
  const selectedObjs = modeObjects.filter((o) => selection.objectIds.includes(o.id));
  const safeHit = hitObject && isObjectCompatibleWithMode(hitObject, engineMode, project?.objects) ? hitObject : null;
  const primary = selectedObjs[0] ?? safeHit ?? null;
  const hasSelection = selectedObjs.length > 0;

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
                  e.dataTransfer.setData(ORVIA_DRAG_PRIMITIVE_MIME, item.id);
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
              <Sun size={13} />
              <span>{l.label}</span>
            </button>
          ))}
        </div>
      )}

      {section === 'sim' && (
        <div className="vp-ctx-group">
          <button type="button" className="vp-ctx-item" onClick={() => run(() => addParticles())}>
            <Flame size={13} /> <span>Partículas</span>
          </button>
          <button type="button" className="vp-ctx-item" onClick={() => run(() => addCloth())}>
            <Shirt size={13} /> <span>Tecido</span>
          </button>
          <button type="button" className="vp-ctx-item" onClick={() => run(() => addHair())}>
            <Wind size={13} /> <span>Cabelo</span>
          </button>
        </div>
      )}

      {section === 'main' && (
        <>
          {/* Add / Create Section (Mode-isolated) */}
          <div className="vp-ctx-group">
            <div className="vp-ctx-label">{is2d ? 'Adicionar na cena 2D' : 'Adicionar no ponto'}</div>
            {is2d ? (
              <>
                {onAddImage2D && (
                  <button type="button" className="vp-ctx-item" onClick={() => run(onAddImage2D)}>
                    <ImageIcon size={13} /> <span>Imagem / Sprite 2D…</span>
                  </button>
                )}
                <button type="button" className="vp-ctx-item" onClick={() => setSection('light')}>
                  <Sun size={13} /> <span>Luz</span> <ChevronRight size={12} className="vp-ctx-arrow" />
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addCamera())}>
                  <Camera size={13} /> <span>Câmera 2D</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addGodotNode('2d:Outline2D'))}>
                  <Scan size={13} /> <span>Outline2D</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addEmpty())}>
                  <Layers size={13} /> <span>Nó Vazio 2D</span>
                </button>
              </>
            ) : (
              <>
                <button type="button" className="vp-ctx-item" onClick={() => setSection('mesh')}>
                  <Box size={13} /> <span>Malha / Primitiva</span> <ChevronRight size={12} className="vp-ctx-arrow" />
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => setSection('light')}>
                  <Sun size={13} /> <span>Luz</span> <ChevronRight size={12} className="vp-ctx-arrow" />
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addCamera('camera3d'))}>
                  <Camera size={13} /> <span>Camera3D</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addCamera('xrcamera3d'))}>
                  <Camera size={13} /> <span>XRCamera3D</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addGodotNode('3d:Outline3D'))}>
                  <Scan size={13} /> <span>Outline3D</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addArmature())}>
                  <Bone size={13} /> <span>Armadura / Rig</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addEmpty())}>
                  <Layers size={13} /> <span>Objeto Vazio</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => setSection('sim')}>
                  <Boxes size={13} /> <span>Simulação</span> <ChevronRight size={12} className="vp-ctx-arrow" />
                </button>
                <div className="vp-ctx-sep" />
                <div className="vp-ctx-label">HUD · Canvas 2D</div>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addHudElement('label'))}>
                  <Plus size={13} /> <span>HUD Texto (Label)</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addHudElement('button'))}>
                  <Plus size={13} /> <span>HUD Botão (Button)</span>
                </button>
                <button type="button" className="vp-ctx-item" onClick={() => run(() => addHudElement('progress_bar'))}>
                  <Plus size={13} /> <span>HUD Barra (ProgressBar)</span>
                </button>
              </>
            )}
          </div>

          {!is2d && (
            <>
              <div className="vp-ctx-sep" />
              <div className="vp-ctx-group">
                <button type="button" className="vp-ctx-item" onClick={() => run(onImportModelFile)}>
                  <Upload size={13} /> <span>Importar arquivo 3D…</span>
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
                <Scan size={13} /> <span>Selecionar parte conectada</span> <kbd>L</kbd>
              </button>
              <button type="button" className="vp-ctx-item" onClick={() => run(() => selectAllGeometry())}>
                <Boxes size={13} /> <span>Selecionar toda malha</span> <kbd>A</kbd>
              </button>
              <button type="button" className="vp-ctx-item" onClick={() => run(() => onApplyEditOp('extrude'))}>
                <Plus size={13} /> <span>Extrudar seleção</span>
              </button>
              <button type="button" className="vp-ctx-item" onClick={() => run(() => separateSelectedGeometry('selection'))}>
                <Scissors size={13} /> <span>Separar seleção</span> <kbd>P</kbd>
              </button>
              <button type="button" className="vp-ctx-item" onClick={() => run(() => separateSelectedGeometry('loose'))}>
                <Layers size={13} /> <span>Separar todas as partes</span>
              </button>
              <button type="button" className="vp-ctx-item danger" onClick={() => run(() => deleteGeometrySelection())}>
                <Trash2 size={13} /> <span>Excluir geometria</span>
              </button>
            </div>
          ) : (
            <div className="vp-ctx-group">
              <div className="vp-ctx-label">Transformar &amp; Selecionar</div>
              <div className="vp-ctx-seg">
                <button type="button" onClick={() => run(() => setTool('move'))}><Move3d size={11} /> Mover</button>
                <button type="button" onClick={() => run(() => setTool('rotate'))}><Rotate3d size={11} /> Girar</button>
                <button type="button" onClick={() => run(() => setTool('scale'))}><Scaling size={11} /> Escala</button>
              </div>
              <button type="button" className={`vp-ctx-item${boxSelectMode ? ' active' : ''}`} onClick={() => run(onToggleBoxSelect)}>
                <SquareDashedMousePointer size={13} /> <span>{boxSelectMode ? 'Desativar seleção por caixa' : 'Seleção por caixa'}</span>
              </button>
              {primary && !is2d && (
                <>
                  <button type="button" className="vp-ctx-item" onClick={() => run(() => { setSelection([primary.id], false); setMode('edit'); })}>
                    <Scan size={13} /> <span>Editar malha por partes</span> <kbd>Tab</kbd>
                  </button>
                  <button type="button" className="vp-ctx-item" onClick={() => run(selectHierarchyRoot)}>
                    <Layers size={13} /> <span>Selecionar conjunto completo</span>
                  </button>
                </>
              )}
              <button type="button" className="vp-ctx-item" onClick={() => run(selectAllObjects)}>
                <Boxes size={13} /> <span>Selecionar tudo</span>
              </button>
              {hasSelection && (
                <button type="button" className="vp-ctx-item" onClick={() => run(invertSelection)}>
                  <Rotate3d size={13} /> <span>Inverter seleção</span>
                </button>
              )}
              {hasSelection && (
                <>
                  <button type="button" className="vp-ctx-item" onClick={() => run(duplicateSelected)}>
                    <Copy size={13} /> <span>Duplicar</span>
                  </button>
                  <button type="button" className="vp-ctx-item" onClick={() => run(onFocusSelection)}>
                    <Focus size={13} /> <span>Focar na câmera</span> <kbd>F</kbd>
                  </button>
                  <button type="button" className="vp-ctx-item" onClick={() => run(moveSelectionToCursor)}>
                    <Crosshair size={13} /> <span>{is2d ? 'Mover para o Cursor 2D' : 'Mover para o Cursor 3D'}</span>
                  </button>
                </>
              )}
            </div>
          )}

          <div className="vp-ctx-sep" />

          {/* Safety & Protection */}
          <div className="vp-ctx-group">
            <button type="button" className="vp-ctx-item" onClick={() => run(() => setCursor3d(worldPoint))}>
              <Crosshair size={13} /> <span>{is2d ? 'Posicionar Cursor 2D aqui' : 'Posicionar Cursor 3D aqui'}</span>
            </button>
            {hasSelection && (
              <button type="button" className="vp-ctx-item" onClick={() => run(() => snapCursorToSelection())}>
                <Crosshair size={13} /> <span>{is2d ? 'Cursor 2D na seleção' : 'Cursor 3D na seleção'}</span>
              </button>
            )}
            <button type="button" className="vp-ctx-item" onClick={() => run(onToggleOrbitLock)}>
              {orbitLocked ? <Unlock size={13} /> : <Lock size={13} />}
              <span>{orbitLocked ? 'Destravar câmera' : 'Travar câmera (evitar giro)'}</span>
            </button>
            {primary && (
              <>
                <button
                  type="button"
                  className="vp-ctx-item"
                  onClick={() => run(() => attachBlueprintToObject(primary.id))}
                >
                  <Workflow size={13} />
                  <span>{primary.blueprint ? 'Abrir Blueprint…' : 'Adicionar Blueprint…'}</span>
                </button>
                <button
                  type="button"
                  className="vp-ctx-item"
                  onClick={() => run(() => updateObject(primary.id, { locked: !primary.locked }))}
                >
                  {primary.locked ? <Unlock size={13} /> : <Lock size={13} />}
                  <span>{primary.locked ? 'Destravar objeto' : 'Travar objeto'}</span>
                </button>
                <button
                  type="button"
                  className="vp-ctx-item"
                  onClick={() => run(() => updateObject(primary.id, { visible: !primary.visible }))}
                >
                  {primary.visible ? <EyeOff size={13} /> : <Eye size={13} />}
                  <span>{primary.visible ? 'Ocultar objeto' : 'Mostrar objeto'}</span>
                </button>
              </>
            )}
            {hasSelection && mode === 'object' && (
              <button type="button" className="vp-ctx-item danger" onClick={() => run(deleteSelected)}>
                <Trash2 size={13} /> <span>Excluir seleção</span> <kbd>Del</kbd>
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
