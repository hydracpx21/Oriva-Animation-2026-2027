import { useMemo, useState } from 'react';
import {
  Bone, Box, Boxes, Camera, ChevronDown, ChevronRight, Circle, Copy, CopyPlus,
  Eye, EyeOff, Flame, Focus, FolderOpen, FolderPlus, Layers, Lock, Package, Plus, Search, Shirt,
  Sun, Trash2, Unlock, Wind, X,
} from 'lucide-react';
import type { ObjectKind, SceneObject } from '../../types';
import { useStudio, PRIMITIVE_LABELS } from '../../store/studioStore';
import { boneLabel } from '../../engine/rig/humanoid';
import { Modal } from '../ui/controls';

type KindFilter = 'all' | 'mesh' | 'light' | 'camera' | 'rig';

const COL_PALETTE = ['#35d6c8', '#8b7cff', '#f59e0b', '#ec4899', '#10b981', '#60a5fa'];

const KIND_LABELS: Record<ObjectKind, string> = {
  mesh: 'Malha',
  light: 'Luz',
  camera: 'Câmera',
  armature: 'Armadura',
  particles: 'Partículas',
  cloth: 'Tecido',
  hair: 'Cabelo',
  group: 'Grupo',
  empty: 'Vazio',
};

const FILTER_ITEMS: Array<{ id: KindFilter; label: string; title: string }> = [
  { id: 'all', label: 'Tudo', title: 'Mostrar todos os objetos' },
  { id: 'mesh', label: 'Malha', title: 'Filtrar malhas' },
  { id: 'light', label: 'Luz', title: 'Filtrar luzes' },
  { id: 'camera', label: 'Câm', title: 'Filtrar câmeras' },
  { id: 'rig', label: 'Rig', title: 'Filtrar armaduras e simulações' },
];

function matchesFilter(kind: ObjectKind, filter: KindFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'mesh') return kind === 'mesh';
  if (filter === 'light') return kind === 'light';
  if (filter === 'camera') return kind === 'camera';
  return kind === 'armature' || kind === 'particles' || kind === 'cloth' || kind === 'hair' || kind === 'empty' || kind === 'group';
}

function KindIcon({ kind, size = 13 }: { kind: ObjectKind; size?: number }) {
  switch (kind) {
    case 'mesh': return <Box size={size} />;
    case 'light': return <Sun size={size} />;
    case 'camera': return <Camera size={size} />;
    case 'armature': return <Bone size={size} />;
    case 'particles': return <Flame size={size} />;
    case 'cloth': return <Shirt size={size} />;
    case 'hair': return <Wind size={size} />;
    case 'group': return <Layers size={size} />;
    default: return <Circle size={size - 2} />;
  }
}

export function Outliner() {
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const activeCollectionId = useStudio((s) => s.activeCollectionId);
  const setSelection = useStudio((s) => s.setSelection);
  const setBone = useStudio((s) => s.setBone);
  const setMode = useStudio((s) => s.setMode);
  const updateObject = useStudio((s) => s.updateObject);
  const toggleVisible = useStudio((s) => s.toggleVisible);
  const toggleLock = useStudio((s) => s.toggleLock);
  const duplicateSelected = useStudio((s) => s.duplicateSelected);
  const duplicateHierarchy = useStudio((s) => s.duplicateHierarchy);
  const deleteSelected = useStudio((s) => s.deleteSelected);
  const isolateObjects = useStudio((s) => s.isolateObjects);
  const setParent = useStudio((s) => s.setParent);
  const attachToBone = useStudio((s) => s.attachToBone);
  const setCollection = useStudio((s) => s.setCollection);
  const setActiveCollection = useStudio((s) => s.setActiveCollection);
  const renameCollection = useStudio((s) => s.renameCollection);
  const setCollectionColor = useStudio((s) => s.setCollectionColor);
  const toggleCollection = useStudio((s) => s.toggleCollection);
  const deleteCollection = useStudio((s) => s.deleteCollection);
  const addCollection = useStudio((s) => s.addCollection);
  const setModelBrowserOpen = useStudio((s) => s.setModelBrowserOpen);
  const addPrimitive = useStudio((s) => s.addPrimitive);
  const addLight = useStudio((s) => s.addLight);
  const addCamera = useStudio((s) => s.addCamera);
  const addArmature = useStudio((s) => s.addArmature);
  const addCharacter = useStudio((s) => s.addCharacter);
  const addParticles = useStudio((s) => s.addParticles);
  const addCloth = useStudio((s) => s.addCloth);
  const addHair = useStudio((s) => s.addHair);
  const addEmpty = useStudio((s) => s.addEmpty);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<KindFilter>('all');
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editingCol, setEditingCol] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [collapsedCols, setCollapsedCols] = useState<Set<string>>(() => new Set());
  const [collapsedObjs, setCollapsedObjs] = useState<Set<string>>(() => new Set());
  const [expandedBonesArm, setExpandedBonesArm] = useState<Set<string>>(() => new Set());

  const objects = project?.objects ?? [];
  const isFiltering = Boolean(search.trim()) || filter !== 'all';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return objects.filter((o) => {
      if (!matchesFilter(o.kind, filter)) return false;
      if (q && !o.name.toLowerCase().includes(q) && !KIND_LABELS[o.kind].toLowerCase().includes(q)) return false;
      return true;
    });
  }, [objects, search, filter]);

  if (!project) return null;

  const toggleColCollapse = (id: string) => {
    setCollapsedCols((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleObjCollapse = (id: string) => {
    setCollapsedObjs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleArmBones = (id: string) => {
    setExpandedBonesArm((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const commitName = (id: string) => {
    if (editText.trim()) updateObject(id, { name: editText.trim() }, false);
    setEditing(null);
  };

  const commitColName = (id: string) => {
    if (editText.trim()) renameCollection(id, editText.trim());
    setEditingCol(null);
  };

  const onDrop = (target: SceneObject | null, collectionId?: string, boneDrop?: { armatureId: string; boneId: string }) => {
    const id = (window as any).__overDragId as string | undefined;
    if (!id) return;
    if (boneDrop && boneDrop.armatureId !== id) {
      attachToBone(id, boneDrop.armatureId, boneDrop.boneId);
    } else if (collectionId) {
      setCollection(id, collectionId);
    } else if (target && target.id !== id) {
      setParent(id, target.id);
    }
    setDragOver(null);
    (window as any).__overDragId = undefined;
  };

  const renderTree = (obj: SceneObject, depth: number): React.ReactNode => {
    const children = isFiltering ? [] : objects.filter((o) => o.parentId === obj.id);
    const hasBones = !isFiltering && obj.kind === 'armature' && (obj.armature?.bones.length ?? 0) > 0;
    const showBones = hasBones && expandedBonesArm.has(obj.id);
    const hasChildren = children.length > 0 || hasBones;
    const isCollapsed = collapsedObjs.has(obj.id);
    const selected = selection.objectIds.includes(obj.id);
    const colVisible = project.collections.find((c) => c.id === obj.collectionId)?.visible ?? true;
    const visible = obj.visible && colVisible;
    const vertCount = obj.kind === 'mesh' && obj.mesh ? Math.round(obj.mesh.positions.length / 3) : null;
    const attachedBone = obj.boneAttachment
      ? objects.find((a) => a.id === obj.boneAttachment?.armatureId)?.armature?.bones.find((b) => b.id === obj.boneAttachment?.boneId)
      : null;

    return (
      <div className="tree-branch" key={obj.id}>
        <div
          className={`object-row${selected ? ' selected' : ''}${!visible ? ' hidden-obj' : ''}${obj.locked ? ' locked-obj' : ''}${dragOver === obj.id ? ' outliner-drop' : ''}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          draggable={editing !== obj.id}
          onDragStart={(e) => { (window as any).__overDragId = obj.id; e.dataTransfer.effectAllowed = 'move'; }}
          onDragOver={(e) => { e.preventDefault(); setDragOver(obj.id); }}
          onDragLeave={() => setDragOver(null)}
          onDrop={(e) => { e.preventDefault(); onDrop(obj); }}
          onClick={(e) => setSelection([obj.id], e.shiftKey)}
          onDoubleClick={() => { setEditing(obj.id); setEditText(obj.name); }}
        >
          {depth > 0 && (
            <span
              className="tree-guide"
              aria-hidden="true"
              style={{ left: 6 + (depth - 1) * 14 + 7 }}
            />
          )}

          <button
            type="button"
            className={`tree-caret${hasChildren ? '' : ' empty'}`}
            tabIndex={hasChildren ? 0 : -1}
            aria-label={isCollapsed ? 'Expandir filhos' : 'Recolher filhos'}
            onClick={(e) => {
              e.stopPropagation();
              if (hasChildren) toggleObjCollapse(obj.id);
            }}
          >
            {hasChildren && (isCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />)}
          </button>

          <span className={`kind-glyph kind-${obj.kind}`} title={KIND_LABELS[obj.kind]}>
            <KindIcon kind={obj.kind} size={13} />
          </span>

          {editing === obj.id ? (
            <input
              className="outliner-rename"
              autoFocus
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              onBlur={() => commitName(obj.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitName(obj.id);
                if (e.key === 'Escape') setEditing(null);
              }}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <span className="name">
              {obj.name}
              {attachedBone && (
                <span className="outliner-bone-tag" title={`Acoplado ao osso: ${boneLabel(attachedBone.name)}`}>
                  · {boneLabel(attachedBone.name)}
                </span>
              )}
            </span>
          )}

          {hasBones && editing !== obj.id && (
            <button
              type="button"
              className={`mini${showBones ? ' active' : ''}`}
              title="Mostrar/ocultar ossos da armadura (arraste acessórios sobre um osso para acoplar)"
              onClick={(e) => { e.stopPropagation(); toggleArmBones(obj.id); }}
              style={{ fontSize: 9, padding: '0 4px', color: showBones ? 'var(--accent-2)' : 'var(--dim)' }}
            >
              {obj.armature?.bones.length}o
            </button>
          )}

          {vertCount !== null && editing !== obj.id && (
            <span className="kind-meta" title={`${vertCount} vértices`}>{vertCount}v</span>
          )}

          <div
            className={`row-actions${!obj.visible || obj.locked ? ' pinned' : ''}`}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className={`mini${!obj.visible ? ' is-off' : ''}`}
              title={obj.visible ? 'Ocultar' : 'Mostrar'}
              onClick={() => toggleVisible(obj.id)}
            >
              {obj.visible ? <Eye size={12} /> : <EyeOff size={12} />}
            </button>
            <button
              type="button"
              className={`mini${obj.locked ? ' is-locked' : ''}`}
              title={obj.locked ? 'Desbloquear' : 'Bloquear'}
              onClick={() => toggleLock(obj.id)}
            >
              {obj.locked ? <Lock size={11} /> : <Unlock size={11} />}
            </button>
          </div>
        </div>

        {!isCollapsed && (children.length > 0 || showBones) && (
          <div className="tree-children">
            {children.map((c) => renderTree(c, depth + 1))}
            {showBones && obj.armature?.bones.map((bone) => {
              const boneSelected = selected && selection.boneId === bone.id;
              const dropKey = `${obj.id}:${bone.id}`;
              return (
                <div
                  key={bone.id}
                  className={`object-row bone-tree-row${boneSelected ? ' selected' : ''}${dragOver === dropKey ? ' outliner-drop' : ''}`}
                  style={{ paddingLeft: 6 + (depth + 1) * 14 }}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(dropKey); }}
                  onDragLeave={() => setDragOver(null)}
                  onDrop={(e) => { e.preventDefault(); onDrop(null, undefined, { armatureId: obj.id, boneId: bone.id }); }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelection([obj.id]);
                    setBone(bone.id);
                    setMode('pose');
                  }}
                  title="Clique para posar ou solte um acessório aqui para acoplar ao osso"
                >
                  <span className="tree-caret empty" />
                  <Bone size={11} style={{ color: '#f59e0b', flex: 'none' }} />
                  <span className="name" style={{ fontSize: 10.5, color: boneSelected ? 'var(--text)' : 'var(--muted)' }}>
                    {boneLabel(bone.name)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="panel outliner">
      <div className="panel-head outliner-head">
        <span className="panel-head-title">Hierarquia</span>
        <span className="spacer" />
        <button
          type="button"
          className="btn tiny"
          title="Abrir Navegador de Modelos & Biblioteca 3D"
          onClick={() => setModelBrowserOpen(true)}
          style={{ marginRight: 6 }}
        >
          <Package size={11} /> Biblioteca
        </button>
        <span className="panel-head-meta">
          {isFiltering ? `${filtered.length} / ${objects.length}` : `${objects.length}`}
        </span>
      </div>

      <div className="outliner-controls">
        <div className="outliner-search-box">
          <Search size={12} className="outliner-search-icon" />
          <input
            className="outliner-search-input"
            placeholder="Filtrar objetos…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="outliner-search-clear"
              aria-label="Limpar filtro"
              onClick={() => setSearch('')}
            >
              <X size={11} />
            </button>
          )}
        </div>

        <div className="outliner-filter-bar" role="group" aria-label="Filtrar por tipo">
          {FILTER_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              title={item.title}
              className={`outliner-filter-btn${filter === item.id ? ' active' : ''}`}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="panel-body outliner-body">
        {isFiltering ? (
          filtered.length ? (
            <div className="outliner-flat-list">
              {filtered.map((o) => renderTree(o, 0))}
            </div>
          ) : (
            <div className="empty-note outliner-empty">
              Nenhum objeto encontrado.
              <button
                type="button"
                className="btn tiny"
                style={{ marginTop: 10 }}
                onClick={() => { setSearch(''); setFilter('all'); }}
              >
                Limpar filtros
              </button>
            </div>
          )
        ) : (
          project.collections.map((col) => {
            const roots = objects.filter((o) => o.collectionId === col.id && !o.parentId);
            const totalInCol = objects.filter((o) => o.collectionId === col.id).length;
            const isCollapsed = collapsedCols.has(col.id);
            const isActiveCol = (activeCollectionId ?? project.collections[0]?.id) === col.id;
            return (
              <div className="collection-group" key={col.id}>
                <div
                  className={`collection-row${!col.visible ? ' hidden-col' : ''}${isActiveCol ? ' active-col' : ''}${dragOver === col.id ? ' outliner-drop' : ''}`}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(col.id); }}
                  onDragLeave={() => setDragOver(null)}
                  onDrop={(e) => { e.preventDefault(); onDrop(null, col.id); }}
                  onClick={() => setActiveCollection(col.id)}
                  onDoubleClick={() => { setEditingCol(col.id); setEditText(col.name); }}
                  title="Clique para definir como coleção ativa · Duplo clique renomeia · Solte objetos para mover"
                >
                  <button
                    type="button"
                    className="tree-caret"
                    onClick={(e) => { e.stopPropagation(); toggleColCollapse(col.id); }}
                    title={isCollapsed ? 'Expandir coleção' : 'Recolher coleção'}
                  >
                    {isCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
                  </button>
                  <span
                    className="col-swatch"
                    style={{ background: col.color, cursor: 'pointer' }}
                    title="Clique para alternar cor da coleção"
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = COL_PALETTE[(COL_PALETTE.indexOf(col.color) + 1) % COL_PALETTE.length];
                      setCollectionColor(col.id, next);
                    }}
                  />
                  <FolderOpen size={12} className="col-folder-icon" />
                  {editingCol === col.id ? (
                    <input
                      className="outliner-rename"
                      autoFocus
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      onBlur={() => commitColName(col.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitColName(col.id);
                        if (e.key === 'Escape') setEditingCol(null);
                      }}
                      onClick={(e) => e.stopPropagation()}
                    />
                  ) : (
                    <span className="col-name">{col.name}</span>
                  )}
                  <span className="col-count">{totalInCol}</span>
                  <button
                    type="button"
                    className={`mini col-eye${!col.visible ? ' is-off' : ''}`}
                    onClick={(e) => { e.stopPropagation(); toggleCollection(col.id); }}
                    title="Visibilidade da coleção"
                  >
                    {col.visible ? <Eye size={11} /> : <EyeOff size={11} />}
                  </button>
                  {project.collections.length > 1 && (
                    <button
                      type="button"
                      className="mini col-eye"
                      onClick={(e) => { e.stopPropagation(); deleteCollection(col.id); }}
                      title="Excluir coleção (objetos movidos para outra)"
                    >
                      <Trash2 size={10} />
                    </button>
                  )}
                </div>
                {!isCollapsed && (
                  <div className="collection-items">
                    {roots.map((o) => renderTree(o, 1))}
                  </div>
                )}
              </div>
            );
          })
        )}

        {!objects.length && !isFiltering && (
          <div className="empty-note outliner-empty">
            Cena vazia.
            <br />
            Adicione um objeto para começar a modelar.
          </div>
        )}
      </div>

      {selection.objectIds.length > 0 && (
        <div className="outliner-selection-bar">
          <button
            type="button"
            className="btn tiny"
            title="Duplicar objeto com todos os filhos, roupas e acessórios"
            onClick={() => duplicateHierarchy()}
          >
            <CopyPlus size={11} /> Dupl. Hier.
          </button>
          <button
            type="button"
            className="btn tiny"
            title="Isolar seleção (alternar visibilidade dos demais)"
            onClick={() => isolateObjects(selection.objectIds)}
          >
            <Focus size={11} /> Isolar
          </button>
        </div>
      )}

      <div className="outliner-footer">
        <button className="btn small outliner-add-btn" data-add-object onClick={() => setShowAdd(true)}>
          <Plus size={13} /> Adicionar
        </button>
        <div className="outliner-footer-icons">
          <button
            className="btn small icon"
            title="Duplicar seleção"
            onClick={duplicateSelected}
            disabled={!selection.objectIds.length}
          >
            <Copy size={13} />
          </button>
          <button
            className="btn small icon danger-hover"
            title="Excluir seleção"
            onClick={deleteSelected}
            disabled={!selection.objectIds.length}
          >
            <Trash2 size={13} />
          </button>
          <button
            className="btn small icon"
            title="Nova coleção"
            onClick={() => addCollection()}
          >
            <FolderPlus size={13} />
          </button>
        </div>
      </div>

      {showAdd && (
        <Modal title="Adicionar ao projeto" onClose={() => setShowAdd(false)} wide>
          <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Boxes size={14} /> Objetos são adicionados na coleção ativa e começam sem transformações.
          </div>
          <div>
            <div className="muted" style={{ fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: 7 }}>Malhas paramétricas</div>
            <div className="option-cards" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>
              {Object.keys(PRIMITIVE_LABELS).map((kind) => (
                <button key={kind} className="option-card" onClick={() => { addPrimitive(kind); setShowAdd(false); }}>
                  <b>{PRIMITIVE_LABELS[kind]}</b><span>malha</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: 7 }}>Cena e personagem</div>
            <div className="option-cards" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
              <button className="option-card" onClick={() => { addLight('point'); setShowAdd(false); }}><b>Luz pontual</b><span>iluminação</span></button>
              <button className="option-card" onClick={() => { addLight('directional'); setShowAdd(false); }}><b>Luz direcional</b><span>sol</span></button>
              <button className="option-card" onClick={() => { addLight('spot'); setShowAdd(false); }}><b>Luz spot</b><span>foco</span></button>
              <button className="option-card" onClick={() => { addLight('area'); setShowAdd(false); }}><b>Luz de área</b><span>softbox</span></button>
              <button className="option-card" onClick={() => { addLight('ambient'); setShowAdd(false); }}><b>Luz ambiente</b><span>global</span></button>
              <button className="option-card" onClick={() => { addCamera(); setShowAdd(false); }}><b>Câmera</b><span>cinematográfica</span></button>
              <button className="option-card" onClick={() => { addArmature(); setShowAdd(false); }}><b>Esqueleto</b><span>48 ossos</span></button>
              <button className="option-card" onClick={() => { addCharacter(); setShowAdd(false); }}><b>Personagem base</b><span>malha + rig</span></button>
              <button className="option-card" onClick={() => { addEmpty(); setShowAdd(false); }}><b>Vazio</b><span>controle</span></button>
              <button className="option-card" onClick={() => { addParticles(); setShowAdd(false); }}><b>Partículas</b><span>simulação</span></button>
              <button className="option-card" onClick={() => { addCloth(); setShowAdd(false); }}><b>Tecido</b><span>verlet</span></button>
              <button className="option-card" onClick={() => { addHair(); setShowAdd(false); }}><b>Cabelo</b><span>fios</span></button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
