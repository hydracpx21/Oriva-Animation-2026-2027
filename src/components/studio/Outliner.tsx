import { useEffect, useMemo, useRef, useState } from 'react';
import type { ObjectKind, SceneObject, Ui2DKind } from '../../types';
import { PrismIcons, PrismObjectIcon } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { useCollab } from '../../store/collabStore';
import { CollabAvatar } from './CollabPanel';
import { usePlayMode } from '../../store/playMode';
import { boneLabel } from '../../engine/rig/humanoid';
import {
  isObjectCompatibleWithMode,
  resolveEngineMode,
} from '../../engine/scene/modeIsolation';
import { fetchProjectTree, subscribeProjectFs, type PrismFsEntry } from '../../storage/orviaFsClient';
import {
  renderDiskModelFileThumbnail,
  renderImageThumbnail,
  renderSceneObjectsModelThumbnail,
  renderVfxThumbnail,
  resolveDiskImageThumbnail,
  useAssetThumbnail,
} from '../../storage/assetThumbnails';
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
  vfx: 'Efeito VFX',
  cloth: 'Tecido',
  hair: 'Cabelo',
  terrain: 'Terreno',
  group: 'Pasta',
  empty: 'Vazio',
};

function KindIcon({
  kind,
  godotClassName,
  godotIconName,
  isSprite2d,
  isUi2d,
  ui2dKind,
  lightType,
  size = 13,
}: {
  kind: ObjectKind;
  godotClassName?: string;
  godotIconName?: string;
  isSprite2d?: boolean;
  isUi2d?: boolean;
  ui2dKind?: Ui2DKind;
  lightType?: string;
  size?: number;
}) {
  return (
    <PrismObjectIcon
      kind={kind}
      godotClassName={godotClassName}
      godotIconName={godotIconName}
      isSprite2d={isSprite2d}
      isUi2d={isUi2d}
      ui2dKind={ui2dKind}
      lightType={lightType}
      size={size}
    />
  );
}

function ImportedItemThumb({
  cacheKey,
  loader,
  kind,
}: {
  cacheKey: string | null;
  loader: (() => Promise<string | null> | string | null) | null;
  kind: 'model' | 'texture' | 'audio' | 'script' | 'vfx' | 'file';
}) {
  const thumb = useAssetThumbnail(cacheKey, loader);
  if (thumb) {
    return (
      <img
        src={thumb}
        alt=""
        className="h-5 w-5 shrink-0 rounded object-cover border border-white/10 bg-black/40"
      />
    );
  }
  if (kind === 'model') return <PrismIcons.Cube size={12} className="imp-ico is-model" />;
  if (kind === 'texture') return <PrismIcons.Picture size={12} className="imp-ico is-tex" />;
  if (kind === 'audio') return <PrismIcons.Music size={12} className="imp-ico is-audio" />;
  if (kind === 'script') return <PrismIcons.FileCode size={12} className="imp-ico is-script" />;
  if (kind === 'vfx') return <PrismIcons.Flame size={12} className="imp-ico text-sky-400" />;
  return <PrismIcons.File size={12} className="imp-ico" />;
}

export function Outliner({
  onImportModel,
  onClose,
  filesSlot,
}: {
  onImportModel?: () => void;
  onClose?: () => void;
  filesSlot?: React.ReactNode;
} = {}) {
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
  const openAssetStore = useStudio((s) => s.openAssetStore);
  const openPsEditor = useStudio((s) => s.openPsEditor);
  const openDiskPsInEditor = useStudio((s) => s.openDiskPsInEditor);
  const attachDiskPsToObject = useStudio((s) => s.attachDiskPsToObject);
  const openVfxEditor = useStudio((s) => s.openVfxEditor);
  const addImageSprite = useStudio((s) => s.addImageSprite);
  const addGodotNode = useStudio((s) => s.addGodotNode);
  const addFolder = useStudio((s) => s.addFolder);
  const playTargetId = usePlayMode((s) => s.targetId);
  const collabTeam = useCollab((s) => s.team);
  const collabMemberId = useCollab((s) => s.memberId);
  const collabPresences = useCollab((s) => s.presences);
  const remoteSelectorsByObj = useMemo(() => {
    const map = new Map<string, Array<{ memberId: string; nick: string; color: string }>>();
    if (!collabTeam) return map;
    for (const p of Object.values(collabPresences)) {
      if (!p.online || p.memberId === collabMemberId) continue;
      for (const objId of p.selectedObjectIds ?? []) {
        const list = map.get(objId);
        const item = { memberId: p.memberId, nick: p.nick, color: p.color };
        if (list) list.push(item);
        else map.set(objId, [item]);
      }
    }
    return map;
  }, [collabTeam, collabMemberId, collabPresences]);

  const [leftTab, setLeftTab] = useState<'scene' | 'files' | 'import'>('scene');
  const [search, setSearch] = useState('');
  const [importSearch, setImportSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [diskFiles, setDiskFiles] = useState<PrismFsEntry[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [editingCol, setEditingCol] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [collapsedCols, setCollapsedCols] = useState<Set<string>>(() => new Set());
  const [collapsedObjs, setCollapsedObjs] = useState<Set<string>>(() => new Set());
  const [expandedBonesArm, setExpandedBonesArm] = useState<Set<string>>(() => new Set());
  const img2dRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const flatten = (entries: PrismFsEntry[], out: PrismFsEntry[] = []): PrismFsEntry[] => {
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
    window.addEventListener('prism:open-add-modal', onOpenAdd);
    return () => window.removeEventListener('prism:open-add-modal', onOpenAdd);
  }, []);

  const engineMode = resolveEngineMode(project);

  const is2d = engineMode === '2d';
  const objects = useMemo(() => {
    const all = project?.objects ?? [];
    return all.filter((o) => {
      if (isMobileOnlyUiKind(o.ui2d?.kind)) return false;
      // Show 2D UI controls manually placed in the active scene right in the normal hierarchy
      if (o.ui2d) return true;
      return isObjectCompatibleWithMode(o, engineMode, all);
    });
  }, [project?.objects, engineMode]);
  const objectIdSet = useMemo(() => new Set(objects.map((o) => o.id)), [objects]);
  const isFiltering = Boolean(search.trim());

  const importedItems = useMemo(() => {
    if (!project) return [];
    const list: Array<{
      id: string;
      name: string;
      kind: 'model' | 'texture' | 'audio' | 'script' | 'vfx' | 'file';
      thumbKey: string | null;
      thumbLoader: (() => Promise<string | null> | string | null) | null;
      onClick: () => void;
    }> = [];
    for (const o of objects) {
      if (o.kind === 'vfx' && o.vfx) {
        const vfxData = o.vfx;
        list.push({
          id: `vfx:${o.id}`,
          name: o.name,
          kind: 'vfx',
          thumbKey: `vfx:${project.id}:${o.id}:${vfxData.layers.length}:${vfxData.layers[0]?.colorStops?.[0]?.color ?? ''}`,
          thumbLoader: () => renderVfxThumbnail(`vfx:${project.id}:${o.id}:${vfxData.layers.length}:${vfxData.layers[0]?.colorStops?.[0]?.color ?? ''}`, vfxData),
          onClick: () => {
            setSelection([o.id]);
            openVfxEditor({ kind: 'object', objectId: o.id });
          },
        });
      } else if (is2d) {
        if (o.isSprite2d) {
          const mat = o.mesh?.materialId ? project.materials.find((m) => m.id === o.mesh?.materialId) : undefined;
          const tex = mat?.textureId ? project.textures.find((t) => t.id === mat.textureId) : undefined;
          const key = tex ? `tex:${tex.id}` : null;
          list.push({
            id: `obj:${o.id}`,
            name: o.name,
            kind: 'texture',
            thumbKey: key,
            thumbLoader: tex && key ? () => renderImageThumbnail(key, tex.dataUrl) : null,
            onClick: () => {
              setSelection([o.id]);
              setLeftTab('scene');
            },
          });
        }
      } else if (!o.parentId && (o.kind === 'mesh' || o.kind === 'group' || o.kind === 'armature')) {
        const key = `obj3d:${project.id}:${o.id}:${o.meshRev ?? 0}`;
        const subtree = project.objects.filter((x) => x.id === o.id || x.parentId === o.id);
        list.push({
          id: `obj:${o.id}`,
          name: o.name,
          kind: 'model',
          thumbKey: key,
          thumbLoader: () => renderSceneObjectsModelThumbnail(key, subtree, project.materials),
          onClick: () => {
            setSelection([o.id]);
            setLeftTab('scene');
          },
        });
      }
    }
    for (const tx of project.textures) {
      const key = `tex:${tx.id}`;
      list.push({
        id: `tex:${tx.id}`,
        name: tx.name,
        kind: 'texture',
        thumbKey: key,
        thumbLoader: () => renderImageThumbnail(key, tx.dataUrl),
        onClick: () => {
          if (is2d) addImageSprite(tx.name, tx.dataUrl, tx.width || 512, tx.height || 512);
          else openAssetStore({ category: 'textures' });
        },
      });
    }
    for (const au of project.audioClips ?? []) {
      list.push({
        id: `aud:${au.id}`,
        name: au.name,
        kind: 'audio',
        thumbKey: null,
        thumbLoader: null,
        onClick: () => {
          useStudio.getState().setBottomTab('audio');
          window.dispatchEvent(new CustomEvent('prism:open-dock'));
        },
      });
    }
    const knownPsPaths = new Set<string>();
    for (const sc of project.prismScripts ?? []) {
      const p = (sc.filePath || sc.name || '').replace(/\\/g, '/').toLowerCase();
      if (p) knownPsPaths.add(p);
      list.push({
        id: `ps:${sc.id}`,
        name: sc.filePath || sc.name,
        kind: 'script',
        thumbKey: null,
        thumbLoader: null,
        onClick: () => openPsEditor({ kind: 'project', scriptId: sc.id }),
      });
    }
    for (const f of diskFiles) {
      const ext = f.ext.toLowerCase();
      if (ext === '.ps' && knownPsPaths.has(f.path.replace(/\\/g, '/').toLowerCase())) {
        continue;
      }
      const kind = /\.(glb|gltf|obj|fbx|dae|stl|ply)$/.test(ext) ? 'model'
        : /\.(png|jpe?g|webp|gif|svg)$/.test(ext) ? 'texture'
          : /\.(mp3|wav|ogg|m4a|flac)$/.test(ext) ? 'audio'
            : ext === '.pvfx' || ext === '.ovfx' ? 'vfx'
              : /\.(ps|ts|js|json|pscript|oscript)$/.test(ext) ? 'script'
                : 'file';
      if (is2d && kind === 'model') continue;
      const diskKey = kind === 'texture'
        ? `dimg:${project.id}:${f.path}:${f.size ?? 0}`
        : kind === 'model'
          ? `dmod:${project.id}:${f.path}:${f.size ?? 0}`
          : null;
      list.push({
        id: `disk:${f.path}`,
        name: f.path,
        kind,
        thumbKey: diskKey,
        thumbLoader: kind === 'texture' && diskKey
          ? () => resolveDiskImageThumbnail(diskKey, project.id, f.path)
          : kind === 'model' && diskKey
            ? () => renderDiskModelFileThumbnail(diskKey, project.id, f.path)
            : null,
        onClick: () => {
          if (ext === '.ps') {
            void openDiskPsInEditor(f.path);
          } else if (!is2d && kind === 'model' && onImportModel) {
            openAssetStore({ category: 'imported' });
          }
        },
      });
    }
    return list;
  }, [project, objects, diskFiles, is2d, addImageSprite, openAssetStore, setSelection, openPsEditor, openDiskPsInEditor, openVfxEditor, onImportModel]);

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
      if (q && !o.name.toLowerCase().includes(q) && !KIND_LABELS[o.kind].toLowerCase().includes(q) && !(o.ui2d?.kind ?? '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [objects, search]);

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
    const draggedObj = objects.find((o) => o.id === id);
    if (boneDrop && boneDrop.armatureId !== id) {
      attachToBone(id, boneDrop.armatureId, boneDrop.boneId);
    } else if (collectionId) {
      if (draggedObj?.parentId) setParent(id, null);
      setCollection(id, collectionId);
    } else if (target && target.id !== id) {
      if (draggedObj && draggedObj.collectionId !== target.collectionId) {
        setCollection(id, target.collectionId);
      }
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
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(obj.id);
          }}
          onDragLeave={() => setDragOver(null)}
          onDrop={(e) => {
            e.preventDefault();
            const psPath = e.dataTransfer.getData('text/prism-ps-path');
            if (psPath) {
              setDragOver(null);
              void attachDiskPsToObject(psPath, obj.id);
              return;
            }
            onDrop(obj);
          }}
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
            {hasChildren && (isCollapsed ? <PrismIcons.ChevronRight size={11} /> : <PrismIcons.ChevronDown size={11} />)}
          </button>

          <span className={`kind-glyph kind-${obj.kind}${obj.isSprite2d ? ' kind-sprite' : ''}${obj.ui2d ? ' kind-ui2d' : ''}`} title={obj.godotNode ? `${obj.godotNode.className} · ${obj.godotNode.category}` : obj.ui2d ? `UI 2D · ${obj.ui2d.kind}` : obj.isSprite2d ? 'Imagem / Sprite 2D' : KIND_LABELS[obj.kind]}>
            {obj.kind === 'group' ? (
              !isCollapsed && children.length > 0
                ? <PrismIcons.FolderOpen size={13} className="folder-node-ico" />
                : <PrismIcons.Folder size={13} className="folder-node-ico" />
            ) : (
              <KindIcon
                kind={obj.kind}
                godotClassName={obj.godotNode?.className}
                godotIconName={obj.godotNode?.iconName}
                isSprite2d={obj.isSprite2d}
                isUi2d={Boolean(obj.ui2d)}
                ui2dKind={obj.ui2d?.kind}
                lightType={obj.light?.type}
                size={13}
              />
            )}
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
              <PrismIcons.Target size={11} />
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

          {obj.kind === 'vfx' && editing !== obj.id && (
            <button
              type="button"
              className="mini"
              title="Abrir Cena VFX Separada"
              onClick={(e) => { e.stopPropagation(); openVfxEditor({ kind: 'object', objectId: obj.id }); }}
              style={{ color: '#38bdf8' }}
            >
              <PrismIcons.Flame size={11} />
            </button>
          )}

          {(obj.prismScripts?.length ?? 0) > 0 && editing !== obj.id && (
            <button
              type="button"
              className="mini outliner-ps-btn"
              title={`PRISM Script anexado:\n${obj.prismScripts!.map((s) => `res://${s.filePath || s.name}`).join('\n')}`}
              onClick={(e) => {
                e.stopPropagation();
                openPsEditor({ kind: 'object', objectId: obj.id, scriptId: obj.prismScripts![0].id });
              }}
            >
              <PrismIcons.FileCode size={11} />
            </button>
          )}

          {(() => {
            const selectors = remoteSelectorsByObj.get(obj.id);
            if (!selectors?.length || editing === obj.id) return null;
            return (
              <span className="outliner-collab-tags" title={`Selecionado por: ${selectors.map((s) => s.nick).join(', ')}`}>
                {selectors.slice(0, 3).map((s) => (
                  <CollabAvatar key={s.memberId} name={s.nick} color={s.color} size="xs" title={s.nick} />
                ))}
              </span>
            );
          })()}

          <div
            className={`row-actions${!obj.visible || obj.locked ? ' pinned' : ''}`}
            onClick={(e) => e.stopPropagation()}
          >
            {obj.parentId && (
              <button
                type="button"
                className="mini"
                title="Remover da pasta (mover para raiz da cena)"
                onClick={() => setParent(obj.id, null)}
              >
                <PrismIcons.FolderArrowUpIn size={11} />
              </button>
            )}
            <button
              type="button"
              className={`mini${!obj.visible ? ' is-off' : ''}`}
              title={obj.visible ? 'Ocultar' : 'Mostrar'}
              onClick={() => toggleVisible(obj.id)}
            >
              {obj.visible ? <PrismIcons.Eye size={12} /> : <PrismIcons.EyeSlash size={12} />}
            </button>
            <button
              type="button"
              className={`mini${obj.locked ? ' is-locked' : ''}`}
              title={obj.locked ? 'Desbloquear' : 'Bloquear'}
              onClick={() => toggleLock(obj.id)}
            >
              {obj.locked ? <PrismIcons.Lock size={11} /> : <PrismIcons.LockOpen size={11} />}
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
                <PrismIcons.PersonRig size={11} style={{ color: 'var(--accent)', flex: 'none' }} />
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
        <div className="outliner-header-tabs" role="tablist" aria-label="Explorer e arquivos">
          <button
            type="button"
            role="tab"
            aria-selected={leftTab === 'scene'}
            className={`outliner-tab${leftTab === 'scene' ? ' active' : ''}`}
            onClick={() => setLeftTab('scene')}
          >
            Explorer
          </button>
          {filesSlot && (
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === 'files'}
              className={`outliner-tab${leftTab === 'files' ? ' active' : ''}`}
              onClick={() => setLeftTab('files')}
            >
              Arquivos
            </button>
          )}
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
        {leftTab !== 'files' && (
          <span className="panel-head-meta" title={leftTab === 'import' ? 'Recursos importados' : t('outlinerTitle')}>
            {leftTab === 'import' ? importedItems.length : (isFiltering ? `${filtered.length}/${objects.length}` : `${objects.length}`)}
          </span>
        )}
        {onClose && (
          <button
            type="button"
            className="panel-head-close"
            title="Ocultar Explorer"
            aria-label="Ocultar Explorer"
            onClick={onClose}
          >
            <PrismIcons.Xmark size={12} />
          </button>
        )}
      </div>

      {leftTab === 'files' && filesSlot ? (
        <div className="outliner-files-slot">{filesSlot}</div>
      ) : leftTab === 'import' ? (
        <div className="outliner-import-pane">
          <div className="outliner-import-actions">
            <button
              type="button"
              className="btn small primary"
              style={{ flex: 1 }}
              onClick={() => {
                if (is2d) img2dRef.current?.click();
                else if (onImportModel) onImportModel();
                else openAssetStore();
              }}
            >
              <PrismIcons.Upload size={11} /> Importar
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => openAssetStore()}
              title="Abrir PRISM Asset Store (Epic Games Fab)"
            >
              <PrismIcons.Boxes3 size={11} /> Asset Store
            </button>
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
                <PrismIcons.Xmark size={11} />
              </button>
            ) : (
              <PrismIcons.Search size={12} className="outliner-search-icon" />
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
                  <ImportedItemThumb cacheKey={it.thumbKey} loader={it.thumbLoader} kind={it.kind} />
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
                <PrismIcons.Plus size={14} />
              </button>
              <button
                type="button"
                className="outliner-folder-btn"
                title="Nova pasta na hierarquia (arraste objetos para organizar)"
                aria-label="Nova pasta na hierarquia"
                onClick={() => {
                  const selObj = objects.find((o) => o.id === selection.objectIds[0]);
                  const parentId = selObj?.kind === 'group' ? selObj.id : (selObj?.parentId ?? null);
                  const colId = selObj?.collectionId ?? activeCollectionId ?? project.collections[0]?.id ?? null;
                  const id = addFolder({ parentId, collectionId: colId });
                  if (id) {
                    setEditing(id);
                    setEditText('Pasta');
                  }
                }}
              >
                <PrismIcons.FolderPlus size={13} />
              </button>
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
                    <PrismIcons.Xmark size={11} />
                  </button>
                ) : (
                  <PrismIcons.Search size={12} className="outliner-search-icon" />
                )}
              </div>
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
                          {isCollapsed ? <PrismIcons.ChevronRight size={11} /> : <PrismIcons.ChevronDown size={11} />}
                        </button>
                        <button
                          type="button"
                          className="col-world-btn"
                          title="Clique para alternar cor da coleção"
                          onClick={(e) => {
                            e.stopPropagation();
                            const next = COL_PALETTE[(COL_PALETTE.indexOf(col.color) + 1) % COL_PALETTE.length];
                            setCollectionColor(col.id, next);
                          }}
                        >
                          <PrismIcons.Globe size={13} className="col-world-icon" aria-hidden="true" style={{ color: col.color || '#35d6c8', flex: 'none' }} />
                        </button>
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
                          {col.visible ? <PrismIcons.Eye size={11} /> : <PrismIcons.EyeSlash size={11} />}
                        </button>
                        {project.collections.length > 1 && (
                          <button
                            type="button"
                            className="mini col-eye"
                            onClick={(e) => { e.stopPropagation(); deleteCollection(col.id); }}
                            title="Excluir coleção (objetos movidos para outra)"
                          >
                            <PrismIcons.Trash size={10} />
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
                      <PrismIcons.Cube size={12} className="col-folder-icon" />
                      <span className="col-name">{is2d ? 'Elementos 2D' : 'Objetos'}</span>
                      <span className="col-count">{orphanedByCollection.length}</span>
                    </div>
                    <div className="collection-items">
                      {orphanedByCollection.map((o) => renderTree(o, 1))}
                    </div>
                  </div>
                )}
              </>
            )}

            {!objects.length && !isFiltering && (
              <div className="empty-note outliner-empty">
                Cena {is2d ? '2D' : '3D'} vazia.
                <br />
                {is2d ? 'Use + para adicionar nós, sprites ou controles 2D.' : 'Use + para adicionar objetos 3D ou controles 2D.'}
              </div>
            )}
          </div>
        </div>
      )}

      {showAdd && (
        <GodotNodePickerModal
          mode={is2d ? '2d' : '3d'}
          collections={project.collections.map((c) => ({ id: c.id, name: c.name }))}
          parentOptions={objects.map((o) => ({ id: o.id, name: o.name }))}
          initialCollectionId={activeCollectionId ?? project.collections[0]?.id ?? null}
          initialParentId={selection.objectIds[0] ?? null}
          onPick={(def, target) => {
            addGodotNode(def.id, {
              parentId: target ? target.parentId : null,
              collectionId: target ? target.collectionId : null,
            });
            setShowAdd(false);
          }}
          onClose={() => setShowAdd(false)}
        />
      )}
    </div>
  );
}
