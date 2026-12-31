import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bone, Box, Camera, ChevronDown, ChevronRight, Circle,
  Eye, EyeOff, File, FileAudio, FileCode2, Flame, Gamepad2, Globe, Image as ImageIcon, Layers, LayoutGrid, Lock, Mountain, Package, Plus, Search, Shirt,
  Sun, Trash2, Unlock, Upload, Wind, X,
} from 'lucide-react';
import type { ObjectKind, SceneObject, Ui2DKind } from '../../types';
import { useStudio } from '../../store/studioStore';
import { usePlayMode } from '../../store/playMode';
import { boneLabel } from '../../engine/rig/humanoid';
import {
  filterObjectsForMode,
  getAvailable2DScenes,
  resolveEngineMode,
  resolveHudScene,
  resolveHudSourceObjects,
} from '../../engine/scene/modeIsolation';
import { fetchProjectTree, subscribeProjectFs, type OrviaFsEntry } from '../../storage/orviaFsClient';
import { isMobileOnlyUiKind } from '../../lib/uiMode';
import { GodotNodePickerModal } from './GodotNodePickerModal';
import { useT } from '../../i18n/useT';

const COL_PALETTE = ['#35d6c8', '#8b7cff', '#f59e0b', '#ec4899', '#10b981', '#60a5fa'];

const KIND_LABELS: Record<ObjectKind, string> = {
  mesh: 'Malha',
  light: 'Luz',
  camera: 'Câmera',
  armature: 'Armadura',
  particles: 'Partículas',
  cloth: 'Tecido',
  hair: 'Cabelo',
  terrain: 'Terreno',
  group: 'Grupo',
  empty: 'Vazio',
};

function KindIcon({ kind, isSprite2d, isUi2d, size = 13 }: { kind: ObjectKind; isSprite2d?: boolean; isUi2d?: boolean; size?: number }) {
  if (isUi2d) return <LayoutGrid size={size} />;
  if (isSprite2d) return <ImageIcon size={size} />;
  switch (kind) {
    case 'mesh': return <Box size={size} />;
    case 'terrain': return <Mountain size={size} />;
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

export function Outliner({ onImportModel }: { onImportModel?: () => void } = {}) {
  const t = useT();
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const activeCollectionId = useStudio((s) => s.activeCollectionId);
  const setSelection = useStudio((s) => s.setSelection);
  const setBone = useStudio((s) => s.setBone);
  const setMode = useStudio((s) => s.setMode);
  const updateObject = useStudio((s) => s.updateObject);
  const toggleVisible = useStudio((s) => s.toggleVisible);
  const toggleLock = useStudio((s) => s.toggleLock);
  const setParent = useStudio((s) => s.setParent);
  const attachToBone = useStudio((s) => s.attachToBone);
  const setCollection = useStudio((s) => s.setCollection);
  const setActiveCollection = useStudio((s) => s.setActiveCollection);
  const renameCollection = useStudio((s) => s.renameCollection);
  const setCollectionColor = useStudio((s) => s.setCollectionColor);
  const toggleCollection = useStudio((s) => s.toggleCollection);
  const deleteCollection = useStudio((s) => s.deleteCollection);
  const setModelBrowserOpen = useStudio((s) => s.setModelBrowserOpen);
  const openLuauEditor = useStudio((s) => s.openLuauEditor);
  const addImageSprite = useStudio((s) => s.addImageSprite);
  const addGodotNode = useStudio((s) => s.addGodotNode);
  const setHudScene = useStudio((s) => s.setHudScene);
  const setHudEnabled = useStudio((s) => s.setHudEnabled);
  const addHudElement = useStudio((s) => s.addHudElement);
  const createNewScene = useStudio((s) => s.createNewScene);
  const switchScene = useStudio((s) => s.switchScene);
  const playTargetId = usePlayMode((s) => s.targetId);

  const [leftTab, setLeftTab] = useState<'scene' | 'import'>('scene');
  const [search, setSearch] = useState('');
  const [importSearch, setImportSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [showHudQuickAdd, setShowHudQuickAdd] = useState(false);
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [diskFiles, setDiskFiles] = useState<OrviaFsEntry[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [editingCol, setEditingCol] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [collapsedCols, setCollapsedCols] = useState<Set<string>>(() => new Set());
  const [collapsedObjs, setCollapsedObjs] = useState<Set<string>>(() => new Set());
  const [expandedBonesArm, setExpandedBonesArm] = useState<Set<string>>(() => new Set());
  const img2dRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const flatten = (entries: OrviaFsEntry[], out: OrviaFsEntry[] = []): OrviaFsEntry[] => {
      for (const e of entries) {
        if (e.kind === 'file') out.push(e);
        if (e.children?.length) flatten(e.children, out);
      }
      return out;
    };
    if (!project?.id) {
      setDiskFiles([]);
      return;
    }
    let alive = true;
    void fetchProjectTree(project.id)
      .then((res) => { if (alive) setDiskFiles(flatten(res.entries)); })
      .catch(() => { if (alive) setDiskFiles([]); });
    const unsub = subscribeProjectFs((id, entries) => {
      if (id === project.id) setDiskFiles(flatten(entries));
    });
    return () => { alive = false; unsub(); };
  }, [project?.id]);

  useEffect(() => {
    const onOpenAdd = () => {
      setShowAdd(true);
    };
    window.addEventListener('orvia:open-add-modal', onOpenAdd);
    return () => window.removeEventListener('orvia:open-add-modal', onOpenAdd);
  }, []);

  const engineMode = resolveEngineMode(project);

  const is2d = engineMode === '2d';
  const objects = useMemo(
    () => filterObjectsForMode(project?.objects ?? [], engineMode).filter((o) => !isMobileOnlyUiKind(o.ui2d?.kind)),
    [project?.objects, engineMode],
  );
  const objectIdSet = useMemo(() => new Set(objects.map((o) => o.id)), [objects]);
  const hudData = useMemo(
    () => (is2d ? null : resolveHudSourceObjects(project, { ignoreHudEnabled: true })),
    [is2d, project],
  );
  const hudObjects = useMemo(
    () => (hudData?.objects ?? []).filter((o) => !isMobileOnlyUiKind(o.ui2d?.kind)),
    [hudData],
  );
  const hudIdSet = useMemo(() => new Set(hudObjects.map((o) => o.id)), [hudObjects]);
  const available2DScenes = useMemo(() => getAvailable2DScenes(project), [project]);
  const linkedHudScene = useMemo(() => resolveHudScene(project), [project]);
  const isFiltering = Boolean(search.trim());

  const importedItems = useMemo(() => {
    if (!project) return [];
    const list: Array<{
      id: string;
      name: string;
      kind: 'model' | 'texture' | 'audio' | 'script' | 'file';
      onClick: () => void;
    }> = [];
    for (const o of objects) {
      if (is2d) {
        if (o.isSprite2d) {
          list.push({
            id: `obj:${o.id}`,
            name: o.name,
            kind: 'texture',
            onClick: () => {
              setSelection([o.id]);
              setLeftTab('scene');
            },
          });
        }
      } else if (!o.parentId && (o.kind === 'mesh' || o.kind === 'group' || o.kind === 'armature')) {
        list.push({
          id: `obj:${o.id}`,
          name: o.name,
          kind: 'model',
          onClick: () => {
            setSelection([o.id]);
            setLeftTab('scene');
          },
        });
      }
    }
    for (const tx of project.textures) {
      list.push({
        id: `tex:${tx.id}`,
        name: tx.name,
        kind: 'texture',
        onClick: () => {
          if (is2d) addImageSprite(tx.name, tx.dataUrl, tx.width || 512, tx.height || 512);
          else setModelBrowserOpen(true);
        },
      });
    }
    for (const au of project.audioClips ?? []) {
      list.push({
        id: `aud:${au.id}`,
        name: au.name,
        kind: 'audio',
        onClick: () => {
          useStudio.getState().setBottomTab('audio');
          window.dispatchEvent(new CustomEvent('orvia:open-dock'));
        },
      });
    }
    for (const sc of project.luauScripts ?? []) {
      list.push({
        id: `luau:${sc.id}`,
        name: sc.name,
        kind: 'script',
        onClick: () => openLuauEditor({ kind: 'project', scriptId: sc.id }),
      });
    }
    for (const f of diskFiles) {
      const ext = f.ext.toLowerCase();
      const kind = /\.(glb|gltf|obj|fbx|dae|stl|ply)$/.test(ext) ? 'model'
        : /\.(png|jpe?g|webp|gif|svg|hdr|exr)$/.test(ext) ? 'texture'
          : /\.(mp3|wav|ogg|m4a|flac)$/.test(ext) ? 'audio'
            : /\.(luau|lua|ts|js|json|oscript)$/.test(ext) ? 'script'
              : 'file';
      if (is2d && kind === 'model') continue;
      list.push({
        id: `disk:${f.path}`,
        name: f.name,
        kind,
        onClick: () => {
          if (!is2d && kind === 'model' && onImportModel) setModelBrowserOpen(true);
        },
      });
    }
    return list;
  }, [project, objects, diskFiles, is2d, addImageSprite, setModelBrowserOpen, setSelection, openLuauEditor, onImportModel]);

  const handleSpriteFile = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const img = new Image();
      img.onload = () => addImageSprite(file.name, dataUrl, img.naturalWidth || img.width, img.naturalHeight || img.height);
      img.onerror = () => addImageSprite(file.name, dataUrl, 512, 512);
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
    if (img2dRef.current) img2dRef.current.value = '';
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return objects.filter((o) => {
      if (q && !o.name.toLowerCase().includes(q) && !KIND_LABELS[o.kind].toLowerCase().includes(q)) return false;
      return true;
    });
  }, [objects, search]);

  const filteredHud = useMemo(() => {
    if (is2d) return [];
    const q = search.trim().toLowerCase();
    if (!q) return hudObjects;
    return hudObjects.filter((o) => o.name.toLowerCase().includes(q) || (o.ui2d?.kind ?? '').toLowerCase().includes(q));
  }, [is2d, hudObjects, search]);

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

  const renderTree = (obj: SceneObject, depth: number, list: SceneObject[] = objects): React.ReactNode => {
    const children = isFiltering ? [] : list.filter((o) => o.parentId === obj.id);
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

          <span className={`kind-glyph kind-${obj.kind}${obj.isSprite2d ? ' kind-sprite' : ''}${obj.ui2d ? ' kind-ui2d' : ''}`} title={obj.godotNode ? `${obj.godotNode.className} · ${obj.godotNode.category}` : obj.ui2d ? `UI 2D · ${obj.ui2d.kind}` : obj.isSprite2d ? 'Imagem / Sprite 2D' : KIND_LABELS[obj.kind]}>
            <KindIcon kind={obj.kind} isSprite2d={obj.isSprite2d} isUi2d={Boolean(obj.ui2d)} size={13} />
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

          {playTargetId === obj.id && editing !== obj.id && (
            <span
              className="mini"
              title="Jogador Principal no Play Mode"
              style={{ color: 'var(--ok)', pointerEvents: 'none' }}
            >
              <Gamepad2 size={11} />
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

          {vertCount !== null && !obj.isSprite2d && editing !== obj.id && (
            <span className="kind-meta" title={`${vertCount} vértices`}>{vertCount}v</span>
          )}
          {obj.isSprite2d && editing !== obj.id && (
            <span className="kind-meta" style={{ color: 'var(--accent-2)' }} title="Imagem / Sprite 2D">2D</span>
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
            {children.map((c) => renderTree(c, depth + 1, list))}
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
                <Bone size={11} style={{ color: 'var(--accent)', flex: 'none' }} />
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

  const colIdSet = new Set(project.collections.map((c) => c.id));
  const orphanedByCollection = objects.filter(
    (o) => !colIdSet.has(o.collectionId) && (!o.parentId || !objectIdSet.has(o.parentId)),
  );

  return (
    <div className="panel outliner">
      {is2d && (
        <input
          ref={img2dRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => handleSpriteFile(e.target.files?.[0] ?? null)}
        />
      )}

      <div className="panel-head outliner-head">
        <div className="outliner-header-tabs" role="tablist" aria-label="Cena e importação">
          <button
            type="button"
            role="tab"
            aria-selected={leftTab === 'scene'}
            className={`outliner-tab${leftTab === 'scene' ? ' active' : ''}`}
            onClick={() => setLeftTab('scene')}
          >
            Cena
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={leftTab === 'import'}
            className={`outliner-tab${leftTab === 'import' ? ' active' : ''}`}
            title="Ver recursos e arquivos importados"
            onClick={() => setLeftTab('import')}
          >
            Importar
          </button>
        </div>
        <span className="spacer" />
        <span className="panel-head-meta" title={leftTab === 'import' ? 'Recursos importados' : t('outlinerTitle')}>
          {leftTab === 'import' ? importedItems.length : (isFiltering ? `${filtered.length}/${objects.length}` : `${objects.length}`)}
        </span>
      </div>

      {leftTab === 'import' ? (
        <div className="outliner-import-pane">
          <div className="outliner-import-actions">
            <button
              type="button"
              className="btn small primary"
              style={{ flex: 1 }}
              onClick={() => {
                if (is2d) img2dRef.current?.click();
                else if (onImportModel) onImportModel();
                else setModelBrowserOpen(true);
              }}
            >
              <Upload size={11} /> Importar
            </button>
            {!is2d && (
              <button
                type="button"
                className="btn small"
                onClick={() => setModelBrowserOpen(true)}
                title="Abrir biblioteca de modelos 3D"
              >
                <Package size={11} /> Modelos
              </button>
            )}
          </div>
          <div className="outliner-search-box" style={{ margin: '0 6px 6px' }}>
            <input
              className="outliner-search-input"
              placeholder="Filtrar importados"
              value={importSearch}
              onChange={(e) => setImportSearch(e.target.value)}
            />
            {importSearch ? (
              <button
                type="button"
                className="outliner-search-clear"
                aria-label="Limpar filtro"
                onClick={() => setImportSearch('')}
              >
                <X size={11} />
              </button>
            ) : (
              <Search size={12} className="outliner-search-icon" />
            )}
          </div>
          <div className="outliner-import-list">
            {(() => {
              const q = importSearch.trim().toLowerCase();
              const visible = importedItems.filter((it) => !q || it.name.toLowerCase().includes(q));
              if (!visible.length) {
                return <div className="empty-note outliner-empty">Nenhum recurso importado.</div>;
              }
              return visible.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  className="outliner-import-row"
                  onClick={it.onClick}
                >
                  {it.kind === 'model' ? <Box size={12} className="imp-ico is-model" />
                    : it.kind === 'texture' ? <ImageIcon size={12} className="imp-ico is-tex" />
                      : it.kind === 'audio' ? <FileAudio size={12} className="imp-ico is-audio" />
                        : it.kind === 'script' ? <FileCode2 size={12} className="imp-ico is-script" />
                          : <File size={12} className="imp-ico" />}
                  <span className="outliner-import-name">{it.name}</span>
                </button>
              ));
            })()}
          </div>
        </div>
      ) : (
      <div className="outliner-tree-section">
          <div className="outliner-controls">
            <div className="outliner-search-row">
              <button
                type="button"
                className="outliner-plus-btn"
                data-add-object
                title="Adicionar objeto à cena"
                onClick={() => setShowAdd(true)}
              >
                <Plus size={14} />
              </button>
              {!is2d && (
                <button
                  type="button"
                  className="outliner-plus-btn"
                  title="Abrir biblioteca de modelos 3D"
                  onClick={() => setModelBrowserOpen(true)}
                >
                  <Package size={12} />
                </button>
              )}
              <div className="outliner-search-box">
                <input
                  className="outliner-search-input"
                  placeholder="Pesquisar nós"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search ? (
                  <button
                    type="button"
                    className="outliner-search-clear"
                    aria-label="Limpar filtro"
                    onClick={() => setSearch('')}
                  >
                    <X size={11} />
                  </button>
                ) : (
                  <Search size={12} className="outliner-search-icon" />
                )}
              </div>
            </div>
          </div>

          <div className="panel-body outliner-body">
            {isFiltering ? (
              filtered.length || filteredHud.length ? (
                <div className="outliner-flat-list">
                  {filtered.map((o) => renderTree(o, 0))}
                  {!is2d && filteredHud.length > 0 && (
                    <div className="outliner-hud-section">
                      <div className="outliner-hud-head">
                        <LayoutGrid size={12} />
                        <span className="outliner-hud-title">HUD · Canvas 2D</span>
                        <span className="col-count">{filteredHud.length}</span>
                      </div>
                      {filteredHud.map((o) => renderTree(o, 0, hudObjects))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="empty-note outliner-empty">
                  Nenhum objeto encontrado.
                  <button
                    type="button"
                    className="btn tiny"
                    style={{ marginTop: 10 }}
                    onClick={() => setSearch('')}
                  >
                    Limpar busca
                  </button>
                </div>
              )
            ) : (
              <>
                {project.collections.map((col) => {
                  // Include roots AND any object whose parentId no longer exists so nothing ever hides
                  const roots = objects.filter(
                    (o) => o.collectionId === col.id && (!o.parentId || !objectIdSet.has(o.parentId)),
                  );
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
                        <Globe size={13} className="col-world-icon" aria-hidden="true" style={{ color: col.color || 'var(--accent-2)', flex: 'none' }} />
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
                })}

                {orphanedByCollection.length > 0 && (
                  <div className="collection-group">
                    <div className="collection-row">
                      <span className="tree-caret empty" />
                      <Box size={12} className="col-folder-icon" />
                      <span className="col-name">{is2d ? 'Elementos 2D' : 'Modelos'}</span>
                      <span className="col-count">{orphanedByCollection.length}</span>
                    </div>
                    <div className="collection-items">
                      {orphanedByCollection.map((o) => renderTree(o, 1))}
                    </div>
                  </div>
                )}

                {!is2d && (
                  <div className="outliner-hud-section">
                    <div
                      className="outliner-hud-head"
                      onClick={() => setHudCollapsed((c) => !c)}
                      title="Camada HUD 2D renderizada sobre a câmera 3D"
                    >
                      <button
                        type="button"
                        className="tree-caret"
                        onClick={(e) => { e.stopPropagation(); setHudCollapsed((c) => !c); }}
                      >
                        {hudCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
                      </button>
                      <LayoutGrid size={12} style={{ color: 'var(--accent-2)', flex: 'none' }} />
                      <span className="outliner-hud-title">HUD · Canvas 2D</span>
                      <span className="col-count">{hudObjects.length}</span>
                      <button
                        type="button"
                        className="mini"
                        title="Adicionar controle HUD 2D"
                        onClick={(e) => { e.stopPropagation(); setShowHudQuickAdd((v) => !v); }}
                      >
                        <Plus size={11} />
                      </button>
                      <button
                        type="button"
                        className={`mini col-eye${project.hudEnabled === false ? ' is-off' : ''}`}
                        title={project.hudEnabled === false ? 'Exibir HUD sobre a câmera 3D' : 'Ocultar HUD na viewport 3D'}
                        onClick={(e) => { e.stopPropagation(); setHudEnabled(project.hudEnabled === false); }}
                      >
                        {project.hudEnabled === false ? <EyeOff size={11} /> : <Eye size={11} />}
                      </button>
                    </div>

                    {!hudCollapsed && (
                      <div className="outliner-hud-body">
                        <div className="outliner-hud-link-row">
                          <select
                            className="outliner-hud-select"
                            aria-label="Cena 2D vinculada ao HUD"
                            value={linkedHudScene?.id ?? ''}
                            onChange={(e) => {
                              const v = e.target.value;
                              if (v === '__new__') {
                                createNewScene('2d', { name: 'HUD 2D', linkAsHud: true, stayInCurrent: true });
                              } else {
                                setHudScene(v || null);
                              }
                            }}
                          >
                            <option value="">Sem cena 2D vinculada</option>
                            {available2DScenes.map((sc) => (
                              <option key={sc.id} value={sc.id}>{sc.name}</option>
                            ))}
                            <option value="__new__">+ Nova Cena 2D (HUD)</option>
                          </select>
                          {linkedHudScene && (
                            <button
                              type="button"
                              className="btn tiny"
                              title={`Abrir ${linkedHudScene.name} no editor 2D`}
                              onClick={() => switchScene(linkedHudScene.id)}
                            >
                              2D
                            </button>
                          )}
                        </div>

                        {showHudQuickAdd && (
                          <div className="outliner-hud-quick">
                            {([
                              ['label', 'Texto'],
                              ['button', 'Botão'],
                              ['progress_bar', 'Barra'],
                              ['texture_rect', 'Imagem'],
                              ['panel', 'Painel'],
                              ['vbox', 'Lista'],
                            ] as Array<[Ui2DKind, string]>).map(([kind, label]) => (
                              <button
                                key={kind}
                                type="button"
                                className="btn tiny"
                                onClick={() => {
                                  const selParent = hudIdSet.has(selection.objectIds[0] ?? '') ? selection.objectIds[0] : null;
                                  addHudElement(kind, selParent);
                                  setShowHudQuickAdd(false);
                                }}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        )}

                        {hudObjects.length > 0 ? (
                          <div className="collection-items">
                            {hudObjects
                              .filter((o) => !o.parentId || !hudIdSet.has(o.parentId))
                              .map((o) => renderTree(o, 1, hudObjects))}
                          </div>
                        ) : (
                          <div className="outliner-hud-empty">
                            Vincule uma cena 2D ou clique em + para criar o HUD sobre a câmera.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {!objects.length && !isFiltering && (
              <div className="empty-note outliner-empty">
                Cena {is2d ? '2D' : '3D'} vazia.
                <br />
                {is2d ? 'Adicione controles HUD, sprites 2D, câmera ou luz.' : 'Adicione um objeto, câmera ou personagem 3D.'}
              </div>
            )}
          </div>
        </div>
      )}

      {showAdd && (
        <GodotNodePickerModal
          mode={is2d ? '2d' : '3d'}
          onPick={(def) => {
            addGodotNode(def.id, {
              parentId: def.builder.type === 'ui2d' ? (selection.objectIds[0] ?? null) : null,
            });
            setShowAdd(false);
          }}
          onClose={() => setShowAdd(false)}
        />
      )}
    </div>
  );
}
