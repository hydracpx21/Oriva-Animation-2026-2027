import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PrismFileIcon, PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { notify } from '../../store/toastStore';
import { resolveEngineMode } from '../../engine/scene/modeIsolation';
import { clock } from '../../store/clock';
import { importModelFiles, importSkyboxFile } from '../../engine/io/modelIO';
import { audioEngine } from '../../engine/audio/audioEngine';
import {
  type OrviaFsEntry,
  collectFolders,
  countFsEntries,
  createDiskFile,
  createDiskFolder,
  defaultTemplateForExtension,
  deleteDiskEntry,
  fetchProjectTree,
  formatFsSize,
  moveDiskEntry,
  readDiskFile,
  renameDiskEntry,
  subscribeProjectFs,
  syncProjectToDisk,
  uploadDiskBinary,
  writeDiskFile,
} from '../../storage/orviaFsClient';
import {
  renderDiskModelFileThumbnail,
  renderImageThumbnail,
  renderMaterialThumbnail,
  renderVfxThumbnail,
  resolveDiskImageThumbnail,
  useAssetThumbnail,
} from '../../storage/assetThumbnails';
import { registerSaveParticipant } from '../../storage/saveCoordinator';
import type { Project } from '../../types';

interface Props {
  compact?: boolean;
  onImportModel?: () => void;
  onAddImage2D?: () => void;
}

interface CtxMenuState {
  x: number;
  y: number;
  entry: OrviaFsEntry;
}

interface EditorState {
  path: string;
  name: string;
  ext: string;
  size: number;
  binary: boolean;
  previewUrl?: string;
  content: string;
  original: string;
  saving: boolean;
  error: string | null;
}

const DEFAULT_EXPANDED = new Set([
  'Scenes',
  'Models',
  'Sprites',
  'VFX',
  'Materials',
  'Blueprints',
]);

const ROOT_FS_ENTRY: OrviaFsEntry = {
  name: 'res://',
  path: '',
  kind: 'folder',
  size: 0,
  mtimeMs: 0,
  ext: '',
  protected: false,
};

const FAVS_KEY_PREFIX = 'prism_fs_favs_';
const LONG_PRESS_MS = 450;
const LONG_PRESS_MOVE_PX = 8;

function readFavorites(projectId: string): string[] {
  try {
    const raw = localStorage.getItem(`${FAVS_KEY_PREFIX}${projectId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
  } catch {
    return [];
  }
}

function writeFavorites(projectId: string, favs: string[]) {
  try {
    localStorage.setItem(`${FAVS_KEY_PREFIX}${projectId}`, JSON.stringify(favs));
  } catch { /* ignore storage errors */ }
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Falha ao ler "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function findEntryByPath(list: OrviaFsEntry[], target: string): OrviaFsEntry | null {
  for (const e of list) {
    if (e.path === target) return e;
    if (e.children?.length) {
      const hit = findEntryByPath(e.children, target);
      if (hit) return hit;
    }
  }
  return null;
}

const FILE_TEMPLATES = [
  { label: '.oscene', suffix: '.oscene', sample: 'NovaCena.oscene' },
  { label: '.ovfx', suffix: '.ovfx', sample: 'NovoEfeito.ovfx' },
  { label: '.omat', suffix: '.omat', sample: 'NovoMaterial.omat' },
  { label: '.obp', suffix: '.obp', sample: 'NovoBlueprint.obp' },
  { label: '.json', suffix: '.json', sample: 'dados.json' },
  { label: '.txt', suffix: '.txt', sample: 'notas.txt' },
];

function entryIcon(entry: OrviaFsEntry, _isOpen: boolean) {
  if (entry.kind === 'folder') {
    return (
      <span className="ofs-folder-emoji" aria-hidden="true">
        📁
      </span>
    );
  }
  const e = entry.ext.toLowerCase();
  const cls =
    entry.name === 'Projeto.orvia' ? 'manifest'
      : e === '.oscene' || e === '.tscn' || e === '.escn' || e === '.scn' ? 'scene'
        : e === '.omodel' || e === '.glb' || e === '.gltf' || e === '.obj' || e === '.fbx' || e === '.stl' || e === '.dae' ? 'model'
          : e === '.osprite' ? 'sprite'
            : e === '.omat' || e === '.tres' || e === '.res' ? 'material'
              : e === '.ovfx' ? 'vfx'
                : e === '.obp' ? 'blueprint'
                  : e === '.otex' || e === '.png' || e === '.jpg' || e === '.jpeg' || e === '.webp' || e === '.gif' || e === '.svg' || e === '.hdr' || e === '.exr' ? 'texture'
                    : e === '.oaudio' || e === '.mp3' || e === '.wav' || e === '.ogg' || e === '.flac' ? 'audio'
                      : e === '.json' || e === '.cfg' || e === '.toml' ? 'config'
                        : 'file';
  return (
    <span className={`ofs-ico ${cls}`}>
      <PrismFileIcon ext={entry.ext} name={entry.name} size={13} />
    </span>
  );
}

function parentFolderOf(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx === -1 ? '' : p.slice(0, idx);
}

function FsEntryIconOrThumb({
  entry,
  isOpen,
  project,
}: {
  entry: OrviaFsEntry;
  isOpen: boolean;
  project: Project;
}) {
  const ext = entry.ext.toLowerCase();
  const isImg = entry.kind === 'file' && /\.(png|jpe?g|webp|gif|svg)$/i.test(ext);
  const isModel = entry.kind === 'file' && /\.(glb|gltf|obj|fbx|stl|dae|ply)$/i.test(ext);
  const isMat = entry.kind === 'file' && ext === '.omat';
  const isVfx = entry.kind === 'file' && ext === '.ovfx';

  const matMatch = isMat ? project.materials.find((m) => slugMatches(entry.name, m.name)) : undefined;
  const vfxMatch = isVfx ? project.objects.find((o) => o.kind === 'vfx' && o.vfx && slugMatches(entry.name, o.name)) : undefined;
  const texMatch = isImg ? project.textures.find((t) => slugMatches(entry.name, t.name)) : undefined;

  const cacheKey = useMemo(() => {
    if (isImg) return texMatch ? `tex:${texMatch.id}` : `dimg:${project.id}:${entry.path}:${entry.size ?? 0}`;
    if (isModel) return `dmod:${project.id}:${entry.path}:${entry.size ?? 0}`;
    if (matMatch) return `mat:${matMatch.id}:${matMatch.color}:${matMatch.roughness}:${matMatch.metallic}:${matMatch.textureId ?? ''}`;
    if (vfxMatch?.vfx) return `vfx:${project.id}:${vfxMatch.id}:${vfxMatch.vfx.layers.length}:${vfxMatch.vfx.layers[0]?.colorStops?.[0]?.color ?? ''}`;
    return null;
  }, [isImg, isModel, texMatch, matMatch, vfxMatch, project.id, entry.path, entry.size]);

  const loader = useMemo<(() => Promise<string | null> | string | null) | null>(() => {
    if (!cacheKey) return null;
    if (isImg) {
      return texMatch
        ? () => renderImageThumbnail(cacheKey, texMatch.dataUrl)
        : () => resolveDiskImageThumbnail(cacheKey, project.id, entry.path);
    }
    if (isModel) {
      return () => renderDiskModelFileThumbnail(cacheKey, project.id, entry.path);
    }
    if (matMatch) {
      return () => renderMaterialThumbnail(cacheKey, matMatch, project.textures);
    }
    if (vfxMatch?.vfx) {
      const data = vfxMatch.vfx;
      return () => renderVfxThumbnail(cacheKey, data);
    }
    return null;
  }, [cacheKey, isImg, isModel, texMatch, matMatch, vfxMatch, project.id, entry.path, project.textures]);

  const thumb = useAssetThumbnail(cacheKey, loader);

  if (thumb) {
    return (
      <img
        src={thumb}
        alt=""
        className="ofs-thumb-img"
      />
    );
  }
  return entryIcon(entry, isOpen);
}

function slugMatches(fileName: string, name: string): boolean {
  const clean = (s: string) => s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  const base = fileName.replace(/\.[^.]+$/, '').toLowerCase();
  return base === clean(name);
}

function dedupeEntries(entries: OrviaFsEntry[]): OrviaFsEntry[] {
  const folderMap = new Map<string, OrviaFsEntry>();
  const fileSet = new Set<string>();
  const out: OrviaFsEntry[] = [];
  for (const raw of entries) {
    if (raw.kind === 'folder') {
      const key = raw.name.toLowerCase();
      const children = dedupeEntries(raw.children ?? []);
      const existing = folderMap.get(key);
      if (existing) {
        const merged = dedupeEntries([...(existing.children ?? []), ...children]);
        existing.children = merged;
      } else {
        const copy: OrviaFsEntry = { ...raw, children };
        folderMap.set(key, copy);
        out.push(copy);
      }
    } else {
      const key = raw.name.toLowerCase();
      if (fileSet.has(key)) continue;
      fileSet.add(key);
      out.push(raw);
    }
  }
  return out;
}

function filterTree(entries: OrviaFsEntry[], query: string): OrviaFsEntry[] {
  if (!query) return entries;
  const q = query.toLowerCase();
  const out: OrviaFsEntry[] = [];
  for (const e of entries) {
    if (e.kind === 'folder') {
      const children = filterTree(e.children ?? [], query);
      if (e.name.toLowerCase().includes(q) || children.length > 0) {
        out.push({ ...e, children });
      }
    } else if (e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q)) {
      out.push(e);
    }
  }
  return out;
}

function sortTree(entries: OrviaFsEntry[], asc: boolean): OrviaFsEntry[] {
  const dir = asc ? 1 : -1;
  return [...entries]
    .map((e) => (e.kind === 'folder' && e.children ? { ...e, children: sortTree(e.children, asc) } : e))
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      if (a.name === 'Projeto.orvia') return -1;
      if (b.name === 'Projeto.orvia') return 1;
      return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }) * dir;
    });
}

export function ProjectFilesPanel({ compact = false, onImportModel, onAddImage2D }: Props) {
  const project = useStudio((s) => s.project);
  const setSelection = useStudio((s) => s.setSelection);
  const setActiveCollection = useStudio((s) => s.setActiveCollection);
  const setActiveMaterial = useStudio((s) => s.setActiveMaterial);
  const openBlueprintEditor = useStudio((s) => s.openBlueprintEditor);
  const openVfxEditor = useStudio((s) => s.openVfxEditor);
  const openVfxFileFromDisk = useStudio((s) => s.openVfxFileFromDisk);
  const addImageSprite = useStudio((s) => s.addImageSprite);
  const addImageTexture = useStudio((s) => s.addImageTexture);
  const addAudioClip = useStudio((s) => s.addAudioClip);
  const importIntoTarget = useStudio((s) => s.importIntoTarget);

  const [entries, setEntries] = useState<OrviaFsEntry[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(DEFAULT_EXPANDED));
  const [rootExpanded, setRootExpanded] = useState(true);
  const [favsExpanded, setFavsExpanded] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(() => (project?.id ? readFavorites(project.id) : []));
  const [sortAsc, setSortAsc] = useState(true);
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [navHistory, setNavHistory] = useState<string[]>(['']);
  const [navIndex, setNavIndex] = useState(0);
  const [pathDraft, setPathDraft] = useState('res://');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Inline creation state (folder or file)
  const [createMode, setCreateMode] = useState<'folder' | 'file' | null>(null);
  const [createTargetDir, setCreateTargetDir] = useState<string>('');
  const [createName, setCreateName] = useState('');

  // Inline rename state
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Drag & drop state
  const [draggingPath, setDraggingPath] = useState<string | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);

  // Context menu & modals
  const [ctxMenu, setCtxMenu] = useState<CtxMenuState | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [moveEntry, setMoveEntry] = useState<OrviaFsEntry | null>(null);
  const [moveDest, setMoveDest] = useState<string>('');
  const [deleteEntry, setDeleteEntry] = useState<OrviaFsEntry | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const nativeImportRef = useRef<HTMLInputElement>(null);
  const importTargetFolderRef = useRef<string>('');
  const reqSeqRef = useRef(0);
  const projectRef = useRef(project);
  projectRef.current = project;

  // Long-press (mobile hold) refs
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);
  const ctxOpenedAtRef = useRef(0);

  const engineMode = resolveEngineMode(project);
  const is2d = engineMode === '2d';

  const loadTree = useCallback(async (projectId: string, allowAutoScaffold = true) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchProjectTree(projectId);
      if (seq !== reqSeqRef.current) return;
      if ((!res.exists || res.entries.length === 0) && allowAutoScaffold && projectRef.current && projectRef.current.id === projectId) {
        const synced = await syncProjectToDisk(projectRef.current);
        if (seq !== reqSeqRef.current) return;
        setEntries(dedupeEntries(synced.entries));
      } else {
        setEntries(dedupeEntries(res.entries));
      }
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      if (allowAutoScaffold && projectRef.current && projectRef.current.id === projectId) {
        try {
          const synced = await syncProjectToDisk(projectRef.current);
          if (seq !== reqSeqRef.current) return;
          setEntries(dedupeEntries(synced.entries));
          return;
        } catch { /* fall through to error */ }
      }
      setError(err instanceof Error ? err.message : 'Erro ao ler arquivos do projeto.');
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, []);

  const syncSignature = useMemo(() => {
    if (!project) return '';
    const cols = project.collections.map((c) => `${c.id}:${c.name}`).join(',');
    const objs = project.objects.map((o) => `${o.id}:${o.name}:${o.kind}:${o.isSprite2d ? 1 : 0}:${o.blueprint?.id ?? ''}`).join(',');
    const mats = project.materials.map((m) => `${m.id}:${m.name}`).join(',');
    const texs = project.textures.map((t) => `${t.id}:${t.name}`).join(',');
    const bps = (project.blueprints ?? []).map((b) => `${b.id}:${b.name}`).join(',');
    const clips = (project.audioClips ?? []).map((a) => `${a.id}:${a.name}`).join(',');
    return `${project.id}|${project.engineMode ?? '3d'}|${project.name}|${cols}|${objs}|${mats}|${texs}|${bps}|${clips}`;
  }, [project]);

  const lastSyncedSigRef = useRef<string>('');

  useEffect(() => {
    if (!project?.id) {
      setEntries([]);
      lastSyncedSigRef.current = '';
      return;
    }
    setSelectedPath('');
    setNavHistory(['']);
    setNavIndex(0);
    setPathDraft('res://');
    setFavorites(readFavorites(project.id));
    setCtxMenu(null);
    setRenamingPath(null);
    setCreateMode(null);
    lastSyncedSigRef.current = syncSignature;
    void loadTree(project.id, true);
    return subscribeProjectFs((id, nextEntries) => {
      if (id === project.id) setEntries(dedupeEntries(nextEntries));
    });
  }, [project?.id, loadTree]);

  useEffect(() => {
    setPathDraft(selectedPath ? `res://${selectedPath}` : 'res://');
  }, [selectedPath]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!project?.id || !syncSignature) return;
    if (syncSignature === lastSyncedSigRef.current) return;
    const timer = window.setTimeout(() => {
      const current = projectRef.current;
      if (!current || current.id !== project.id) return;
      lastSyncedSigRef.current = syncSignature;
      void syncProjectToDisk(current)
        .then((synced) => {
          setEntries(dedupeEntries(synced.entries));
        })
        .catch(() => { /* ignore background sync error */ });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [project?.id, syncSignature]);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => {
      if (Date.now() - ctxOpenedAtRef.current < 350) return;
      setCtxMenu(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCtxMenu(null); };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  const applyDiskEditToActiveProject = useCallback((relPath: string, content: string) => {
    const norm = relPath.replace(/\\/g, '/');
    const lower = norm.toLowerCase();
    if (!lower.endsWith('.omat') && !lower.endsWith('.obp') && lower !== 'config/engine.cfg.json') return;
    let parsed: Record<string, unknown>;
    try {
      const val = JSON.parse(content);
      if (!val || typeof val !== 'object') return;
      parsed = val as Record<string, unknown>;
    } catch {
      return;
    }
    const st = useStudio.getState();
    const cur = st.project;
    if (!cur) return;

    if (lower === 'config/engine.cfg.json') {
      st.mutate('Aplicar Engine.cfg.json', (p) => {
        if (parsed.mode === '2d' || parsed.mode === '3d') p.engineMode = parsed.mode;
        if (parsed.render && typeof parsed.render === 'object') {
          p.render = { ...p.render, ...(parsed.render as Record<string, unknown>) };
        }
        if (parsed.environment && typeof parsed.environment === 'object') {
          p.environment = { ...p.environment, ...(parsed.environment as Record<string, unknown>) };
        }
        if (parsed.physics && typeof parsed.physics === 'object') {
          p.physics = { ...p.physics, ...(parsed.physics as Record<string, unknown>) };
        }
      });
      return;
    }
    if (lower.endsWith('.omat') && typeof parsed.id === 'string') {
      st.mutate('Aplicar material salvo', (p) => {
        const idx = p.materials.findIndex((m) => m.id === parsed.id);
        if (idx >= 0) {
          p.materials[idx] = { ...p.materials[idx], ...parsed, id: p.materials[idx].id };
        }
      });
      return;
    }
    if (lower.endsWith('.obp') && typeof parsed.id === 'string') {
      st.mutate('Aplicar blueprint salvo', (p) => {
        if (parsed.scope === 'object' && typeof parsed.objectId === 'string') {
          const obj = p.objects.find((o) => o.id === parsed.objectId);
          if (obj && obj.blueprint) {
            obj.blueprint = { ...obj.blueprint, ...parsed, id: obj.blueprint.id };
          }
        } else if (Array.isArray(p.blueprints)) {
          const idx = p.blueprints.findIndex((b) => b.id === parsed.id);
          if (idx >= 0) {
            p.blueprints[idx] = { ...p.blueprints[idx], ...parsed, id: p.blueprints[idx].id };
          }
        }
      });
    }
  }, []);

  const editorRef = useRef<EditorState | null>(null);
  editorRef.current = editor;

  const saveEditorFile = useCallback(async (throwOnError = false) => {
    const current = editorRef.current;
    const activeProjectId = projectRef.current?.id;
    if (!current || current.binary || !activeProjectId) return;
    setEditor((prev) => (prev ? { ...prev, saving: true, error: null } : null));
    try {
      await writeDiskFile(activeProjectId, current.path, current.content);
      applyDiskEditToActiveProject(current.path, current.content);
      setEditor((prev) => (prev && prev.path === current.path
        ? { ...prev, saving: false, original: current.content, size: current.content.length }
        : prev));
      notify?.(`Salvo no disco: ${current.name}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao salvar arquivo.';
      setEditor((prev) => (prev ? { ...prev, saving: false, error: msg } : null));
      if (throwOnError) throw new Error(msg);
    }
  }, [applyDiskEditToActiveProject]);

  useEffect(() => {
    return registerSaveParticipant('project-files-editor', {
      label: editor?.name || 'Arquivo aberto',
      hasDirty: () => {
        const cur = editorRef.current;
        return Boolean(cur && !cur.binary && cur.content !== cur.original);
      },
      save: () => saveEditorFile(true),
    });
  }, [editor?.name, saveEditorFile]);

  const allFolders = useMemo(() => collectFolders(entries), [entries]);
  const totalCount = useMemo(() => countFsEntries(entries), [entries]);
  const visibleEntries = useMemo(
    () => sortTree(filterTree(entries, search.trim()), sortAsc),
    [entries, search, sortAsc],
  );
  const favoriteEntries = useMemo(
    () => favorites
      .map((p) => findEntryByPath(entries, p))
      .filter((e): e is OrviaFsEntry => Boolean(e)),
    [favorites, entries],
  );

  if (!project) return null;

  const isFavorite = (path: string) => Boolean(path) && favorites.includes(path);

  const toggleFavorite = (path: string) => {
    if (!path) return;
    const next = favorites.includes(path)
      ? favorites.filter((p) => p !== path)
      : [...favorites, path];
    setFavorites(next);
    writeFavorites(project.id, next);
    if (!favorites.includes(path)) setFavsExpanded(true);
  };

  const navigateSelect = (path: string) => {
    setSelectedPath(path);
    setNavHistory((prev) => {
      if (prev[navIndex] === path) return prev;
      const sliced = prev.slice(0, navIndex + 1);
      sliced.push(path);
      setNavIndex(sliced.length - 1);
      return sliced;
    });
  };

  const goBack = () => {
    if (navIndex <= 0) return;
    const nextIdx = navIndex - 1;
    setNavIndex(nextIdx);
    const target = navHistory[nextIdx] ?? '';
    setSelectedPath(target);
    if (target) {
      setRootExpanded(true);
      const parts = target.split('/');
      setExpanded((prev) => {
        const next = new Set(prev);
        for (let i = 1; i <= parts.length; i++) next.add(parts.slice(0, i).join('/'));
        return next;
      });
    }
  };

  const goForward = () => {
    if (navIndex >= navHistory.length - 1) return;
    const nextIdx = navIndex + 1;
    setNavIndex(nextIdx);
    const target = navHistory[nextIdx] ?? '';
    setSelectedPath(target);
  };

  const openContextMenuAt = (x: number, y: number, entry: OrviaFsEntry) => {
    ctxOpenedAtRef.current = Date.now();
    navigateSelect(entry.path);
    const clampedX = Math.min(x, window.innerWidth - 216);
    const clampedY = Math.min(y, window.innerHeight - 280);
    setCtxMenu({ x: Math.max(8, clampedX), y: Math.max(8, clampedY), entry });
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  const startLongPress = (e: ReactPointerEvent, entry: OrviaFsEntry) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    clearLongPress();
    const { clientX, clientY } = e;
    longPressOriginRef.current = { x: clientX, y: clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressOriginRef.current = null;
      suppressNextClickRef.current = true;
      try { navigator.vibrate?.(12); } catch { /* ignore */ }
      openContextMenuAt(clientX, clientY, entry);
      window.setTimeout(() => { suppressNextClickRef.current = false; }, 450);
    }, LONG_PRESS_MS);
  };

  const moveLongPress = (e: ReactPointerEvent) => {
    const origin = longPressOriginRef.current;
    if (!origin) return;
    const dx = e.clientX - origin.x;
    const dy = e.clientY - origin.y;
    if (dx * dx + dy * dy > LONG_PRESS_MOVE_PX * LONG_PRESS_MOVE_PX) {
      clearLongPress();
    }
  };

  const selectedDir = (): string => {
    if (!selectedPath) return '';
    const found = findEntryByPath(entries, selectedPath);
    if (!found) return '';
    return found.kind === 'folder' ? found.path : parentFolderOf(found.path);
  };

  const toggleFolder = (folderPath: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const expandAll = () => {
    setRootExpanded(true);
    setExpanded(new Set(allFolders));
  };
  const collapseAll = () => setExpanded(new Set());
  const allExpanded = allFolders.length > 0 && allFolders.every((f) => expanded.has(f));

  const handleSyncNow = async () => {
    setSyncing(true);
    setError(null);
    try {
      const synced = await syncProjectToDisk(project);
      setEntries(synced.entries);
      notify?.('Projeto sincronizado em disco');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao sincronizar.');
    } finally {
      setSyncing(false);
    }
  };

  const openEditorModal = async (entry: OrviaFsEntry) => {
    if (entry.protected || entry.name === 'Projeto.orvia') {
      notify('Projeto.orvia é um arquivo principal bloqueado e não pode ser aberto ou editado.');
      return;
    }
    setError(null);
    try {
      const file = await readDiskFile(project.id, entry.path);
      if (file.ext.toLowerCase() === '.ovfx') {
        openVfxFileFromDisk(file.path, file.content);
        return;
      }
      const isImg = /\.(png|jpe?g|webp|gif|svg)$/i.test(file.ext);
      const texMatch = isImg
        ? project.textures.find((t) => slugMatches(file.name, t.name))
        : undefined;
      setEditor({
        path: file.path,
        name: file.name,
        ext: file.ext,
        size: file.size,
        binary: file.binary,
        previewUrl: texMatch?.dataUrl,
        content: file.content,
        original: file.content,
        saving: false,
        error: null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível abrir o arquivo.');
    }
  };

  const handleOpenEntry = (entry: OrviaFsEntry) => {
    navigateSelect(entry.path);
    if (entry.kind === 'folder') {
      if (!entry.path) {
        setRootExpanded((v) => !v);
      } else {
        toggleFolder(entry.path);
      }
      return;
    }
    if (entry.protected || entry.name === 'Projeto.orvia') {
      notify('Projeto.orvia está bloqueado pelo sistema e não pode ser aberto, editado ou executado.');
      return;
    }

    if (entry.ext === '.obp') {
      const pbp = (project.blueprints ?? []).find((b) => slugMatches(entry.name, b.name));
      if (pbp) {
        openBlueprintEditor({ kind: 'project', blueprintId: pbp.id });
        return;
      }
      const obj = project.objects.find((o) => o.blueprint && slugMatches(entry.name, o.blueprint.name));
      if (obj) {
        openBlueprintEditor({ kind: 'object', objectId: obj.id });
        return;
      }
    }

    if (entry.ext === '.ovfx') {
      const vfxObj = project.objects.find((o) => o.kind === 'vfx' && slugMatches(entry.name, o.name));
      if (vfxObj) {
        openVfxEditor({ kind: 'object', objectId: vfxObj.id });
        return;
      }
      void readDiskFile(project.id, entry.path)
        .then((file) => openVfxFileFromDisk(file.path, file.content))
        .catch(() => setError('Não foi possível abrir o arquivo VFX.'));
      return;
    }

    if (entry.ext === '.oscene') {
      const col = project.collections.find((c) => slugMatches(entry.name, c.name));
      if (col) {
        setActiveCollection(col.id);
        notify?.(`Cena ativada: ${col.name}`);
        return;
      }
    }

    if (entry.ext === '.omat') {
      const mat = project.materials.find((m) => slugMatches(entry.name, m.name));
      if (mat) {
        setActiveMaterial(mat.id);
        notify?.(`Material selecionado: ${mat.name}`);
        return;
      }
    }

    if (entry.ext === '.omodel' || /\.(glb|gltf|obj|fbx|stl|dae|ply)$/i.test(entry.ext)) {
      if (is2d) {
        notify('Modelos 3D pertencem a cenas 3D. Alterne ou crie uma cena 3D para abrir este recurso.');
        return;
      }
      const obj = project.objects.find((o) => slugMatches(entry.name, o.name));
      if (obj) {
        setSelection([obj.id]);
        return;
      }
    }

    if (entry.ext === '.osprite') {
      const obj = project.objects.find((o) => slugMatches(entry.name, o.name));
      if (obj) {
        setSelection([obj.id]);
        return;
      }
    }

    void openEditorModal(entry);
  };

  const startCreate = (mode: 'folder' | 'file', targetDir?: string) => {
    const dir = targetDir !== undefined ? targetDir : selectedDir();
    setCreateMode(mode);
    setCreateTargetDir(dir);
    setCreateName(mode === 'folder' ? '' : 'NovoArquivo.json');
    setRootExpanded(true);
    if (dir) {
      setExpanded((prev) => new Set(prev).add(dir));
    }
  };

  const submitCreate = async () => {
    if (!createMode) return;
    const raw = createName.trim().replace(/^\/+|\/+$/g, '');
    if (!raw) return;
    const fullPath = createTargetDir ? `${createTargetDir}/${raw}` : raw;
    setBusyAction(true);
    setError(null);
    try {
      if (createMode === 'folder') {
        await createDiskFolder(project.id, fullPath);
        setRootExpanded(true);
        setExpanded((prev) => new Set(prev).add(fullPath));
      } else {
        await createDiskFile(project.id, fullPath, defaultTemplateForExtension(raw));
      }
      navigateSelect(fullPath);
      setCreateMode(null);
      setCreateName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar item.');
    } finally {
      setBusyAction(false);
    }
  };

  const startRename = (entry: OrviaFsEntry) => {
    if (entry.protected) return;
    setRenamingPath(entry.path);
    setRenameValue(entry.name);
  };

  const submitRename = async () => {
    if (!renamingPath) return;
    const nextName = renameValue.trim();
    const currentBase = renamingPath.split('/').pop() ?? '';
    setRenamingPath(null);
    if (!nextName || nextName === currentBase) return;
    setBusyAction(true);
    setError(null);
    try {
      await renameDiskEntry(project.id, renamingPath, nextName);
      const parent = parentFolderOf(renamingPath);
      const renamedTo = parent ? `${parent}/${nextName}` : nextName;
      navigateSelect(renamedTo);
      if (favorites.some((f) => f === renamingPath || f.startsWith(`${renamingPath}/`))) {
        const nextFavs = favorites.map((f) => (
          f === renamingPath
            ? renamedTo
            : f.startsWith(`${renamingPath}/`)
              ? `${renamedTo}${f.slice(renamingPath.length)}`
              : f
        ));
        setFavorites(nextFavs);
        writeFavorites(project.id, nextFavs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao renomear.');
    } finally {
      setBusyAction(false);
    }
  };

  const performMove = async (fromPath: string, targetFolder: string) => {
    if (!fromPath) return;
    const fromParent = parentFolderOf(fromPath);
    if (fromParent === targetFolder) return;
    setBusyAction(true);
    setError(null);
    try {
      await moveDiskEntry(project.id, fromPath, targetFolder);
      setRootExpanded(true);
      if (targetFolder) {
        setExpanded((prev) => new Set(prev).add(targetFolder));
      }
      const baseName = fromPath.split('/').pop() ?? fromPath;
      const movedTo = targetFolder ? `${targetFolder}/${baseName}` : baseName;
      navigateSelect(movedTo);
      if (favorites.some((f) => f === fromPath || f.startsWith(`${fromPath}/`))) {
        const nextFavs = favorites.map((f) => (
          f === fromPath
            ? movedTo
            : f.startsWith(`${fromPath}/`)
              ? `${movedTo}${f.slice(fromPath.length)}`
              : f
        ));
        setFavorites(nextFavs);
        writeFavorites(project.id, nextFavs);
      }
      setMoveEntry(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao mover item.');
    } finally {
      setBusyAction(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteEntry) return;
    setBusyAction(true);
    setError(null);
    try {
      await deleteDiskEntry(project.id, deleteEntry.path);
      if (selectedPath === deleteEntry.path || selectedPath.startsWith(`${deleteEntry.path}/`)) {
        navigateSelect('');
      }
      if (favorites.some((f) => f === deleteEntry.path || f.startsWith(`${deleteEntry.path}/`))) {
        const nextFavs = favorites.filter((f) => f !== deleteEntry.path && !f.startsWith(`${deleteEntry.path}/`));
        setFavorites(nextFavs);
        writeFavorites(project.id, nextFavs);
      }
      setDeleteEntry(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir item.');
    } finally {
      setBusyAction(false);
    }
  };


  const handleNativeImport = async (files: FileList | File[], targetFolder?: string) => {
    const allFiles = Array.from(files);
    if (!allFiles.length) return;
    const destFolder = (targetFolder ?? '').replace(/^\/+|\/+$/g, '');
    const isModelFile = (f: File) => /\.(glb|gltf|obj|fbx|stl|dae|ply|3mf|3ds|mtl|bin)$/i.test(f.name);
    const isSkyboxHdr = (f: File) => /\.(hdr|exr)$/i.test(f.name);
    const isImageFile = (f: File) => (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name)) && !isSkyboxHdr(f);
    const isAudioFile = (f: File) => f.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac)$/i.test(f.name);
    const isTextAsset = (f: File) => /\.(oscene|ovfx|omat|obp|omodel|osprite|otex|oaudio|luau|lua|json|cfg|txt|md|glsl|wgsl|srt|csv|xml|yaml|yml|ini|toml|js|ts|css|html)$/i.test(f.name);

    const modelFiles = allFiles.filter(isModelFile);
    const hdrFiles = allFiles.filter(isSkyboxHdr);
    const imageFiles = allFiles.filter(isImageFile);
    const audioFiles = allFiles.filter(isAudioFile);
    const textFiles = allFiles.filter((f) => !isModelFile(f) && !isSkyboxHdr(f) && !isImageFile(f) && !isAudioFile(f) && isTextAsset(f));
    const otherFiles = allFiles.filter((f) => !isModelFile(f) && !isSkyboxHdr(f) && !isImageFile(f) && !isAudioFile(f) && !isTextAsset(f));

    const summary: string[] = [];
    setBusyAction(true);
    setError(null);
    setRootExpanded(true);
    if (destFolder) setExpanded((prev) => new Set(prev).add(destFolder));
    try {
      // 1. Native 3D model pipeline (or raw file save if user is in a 2D scene)
      if (modelFiles.length > 0 && is2d) {
        for (const file of modelFiles) {
          const dataUrl = await fileToDataUrl(file);
          const relPath = destFolder ? `${destFolder}/${file.name}` : file.name;
          await uploadDiskBinary(project.id, relPath, dataUrl);
        }
        summary.push(`${modelFiles.length} arquivo(s) salvo(s) na pasta`);
      } else if (modelFiles.length > 0) {
        const st = useStudio.getState();
        const colId = st.activeCollectionId ?? project.collections[0]?.id ?? 'col_default';
        const companions = allFiles.filter((f) => isImageFile(f) && modelFiles.some((m) => /\.(gltf|obj|dae|fbx)$/i.test(m.name)));
        const payload = await importModelFiles([...modelFiles, ...companions], colId, {
          unitScale: 1,
          autoNormalizeScale: true,
          centerOrigin: true,
          placeOnFloor: false,
        });
        importIntoTarget(payload, { mode: 'root', collectionId: colId });
        if (destFolder) {
          for (const file of modelFiles) {
            const dataUrl = await fileToDataUrl(file);
            await uploadDiskBinary(project.id, `${destFolder}/${file.name}`, dataUrl);
          }
        }
        setExpanded((prev) => new Set(prev).add(destFolder || 'Models'));
        summary.push(`${payload.objects.length} objeto(s) 3D`);
      }

      // 2. Native HDR / EXR Skybox pipeline (plus exact folder copy if targeted)
      for (const hdr of hdrFiles) {
        const skybox = await importSkyboxFile(hdr);
        useStudio.getState().mutate('Definir skybox oficial', (p) => {
          p.environment.background = 'skybox';
          p.environment.skybox = skybox;
        });
        if (destFolder) {
          const dataUrl = await fileToDataUrl(hdr);
          await uploadDiskBinary(project.id, `${destFolder}/${hdr.name}`, dataUrl);
        }
        summary.push(`skybox ${skybox.name}`);
      }

      // 3. Images saved to the exact target folder (root res:// or chosen subfolder)
      const standaloneImages = modelFiles.length > 0 && !is2d && modelFiles.some((m) => /\.(gltf|obj|dae|fbx)$/i.test(m.name))
        ? []
        : imageFiles;
      if (standaloneImages.length > 0) {
        for (const file of standaloneImages) {
          const dataUrl = await fileToDataUrl(file);
          const relPath = destFolder ? `${destFolder}/${file.name}` : file.name;
          await uploadDiskBinary(project.id, relPath, dataUrl);
          const dims = await new Promise<{ w: number; h: number }>((resolve) => {
            const img = new Image();
            img.onload = () => resolve({ w: img.naturalWidth || img.width || 512, h: img.naturalHeight || img.height || 512 });
            img.onerror = () => resolve({ w: 512, h: 512 });
            img.src = dataUrl;
          });
          if (is2d && destFolder.toLowerCase().startsWith('sprite')) {
            addImageSprite(file.name, dataUrl, dims.w, dims.h);
          } else {
            addImageTexture(file.name, dataUrl, dims.w, dims.h);
          }
        }
        summary.push(`${standaloneImages.length} imagem(ns)`);
      }

      // 4. Native Audio pipeline (plus exact target folder save)
      if (audioFiles.length > 0) {
        const st = useStudio.getState();
        const startFrame = Math.round(clock.frame);
        const existingCount = st.project?.audioClips?.length ?? 0;
        for (let i = 0; i < audioFiles.length; i++) {
          const file = audioFiles[i];
          const clip = await audioEngine.createClipFromFile(
            file,
            file.name.replace(/\.[^.]+$/, ''),
            startFrame,
            'sfx',
            existingCount + i,
          );
          addAudioClip(clip);
          if (destFolder) {
            const dataUrl = await fileToDataUrl(file);
            await uploadDiskBinary(project.id, `${destFolder}/${file.name}`, dataUrl);
          }
        }
        setExpanded((prev) => new Set(prev).add(destFolder || 'Audio'));
        summary.push(`${audioFiles.length} áudio(s)`);
      }

      // 5. Text / script / engine files directly into target folder
      if (textFiles.length > 0) {
        for (const file of textFiles) {
          const text = await file.text();
          const relPath = destFolder ? `${destFolder}/${file.name}` : file.name;
          try {
            await createDiskFile(project.id, relPath, text);
          } catch {
            await writeDiskFile(project.id, relPath, text);
          }
        }
        summary.push(`${textFiles.length} arquivo(s)`);
      }

      // 6. Any other file type — saved verbatim as binary into the exact target folder
      if (otherFiles.length > 0) {
        for (const file of otherFiles) {
          const dataUrl = await fileToDataUrl(file);
          const relPath = destFolder ? `${destFolder}/${file.name}` : file.name;
          await uploadDiskBinary(project.id, relPath, dataUrl);
        }
        summary.push(`${otherFiles.length} arquivo(s)`);
      }

      if (summary.length > 0) {
        notify(`Salvo em res://${destFolder ? `${destFolder}/` : ''}: ${summary.join(' · ')}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao importar recurso.');
    } finally {
      setBusyAction(false);
    }
  };

  const openNativeImport = (folder?: string) => {
    importTargetFolderRef.current = folder ?? selectedDir();
    nativeImportRef.current?.click();
  };

  // Preserve parent callback compatibility when invoked explicitly from context menu
  void onImportModel;
  void onAddImage2D;

  const renderNode = (entry: OrviaFsEntry, depth: number, keyPrefix = '') => {
    const isFolder = entry.kind === 'folder';
    const isOpen = isFolder && (Boolean(search.trim()) || expanded.has(entry.path));
    const isSelected = selectedPath === entry.path;
    const isDropTarget = isFolder && dropTargetPath === entry.path;
    const isDragging = draggingPath === entry.path;
    const isRenaming = !keyPrefix && renamingPath === entry.path;
    const isManifest = entry.name === 'Projeto.orvia';
    const childCount = isFolder ? (entry.children?.length ?? 0) : 0;

    return (
      <div key={`${keyPrefix}${entry.path}`}>
        <div
          className={[
            'ofs-row',
            isSelected ? 'is-selected' : '',
            isDropTarget ? 'is-drop-target' : '',
            isDragging ? 'is-dragging' : '',
            isManifest ? 'is-manifest' : '',
          ].filter(Boolean).join(' ')}
          style={{ paddingLeft: 6 + depth * 14 }}
          draggable={!entry.protected && !isRenaming}
          onDragStart={(e) => {
            if (entry.protected) {
              e.preventDefault();
              return;
            }
            setDraggingPath(entry.path);
            e.dataTransfer.setData('text/orvia-path', entry.path);
            e.dataTransfer.effectAllowed = 'move';
          }}
          onDragEnd={() => {
            setDraggingPath(null);
            setDropTargetPath(null);
          }}
          onDragOver={(e) => {
            if (!isFolder) return;
            const hasFiles = e.dataTransfer.types.includes('Files');
            if (hasFiles) {
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'copy';
              if (dropTargetPath !== entry.path) setDropTargetPath(entry.path);
              return;
            }
            if (!draggingPath) return;
            if (draggingPath === entry.path || entry.path.startsWith(`${draggingPath}/`)) return;
            if (parentFolderOf(draggingPath) === entry.path) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (dropTargetPath !== entry.path) setDropTargetPath(entry.path);
          }}
          onDragLeave={() => {
            if (dropTargetPath === entry.path) setDropTargetPath(null);
          }}
          onDrop={(e) => {
            if (!isFolder) return;
            e.preventDefault();
            e.stopPropagation();
            setDropTargetPath(null);
            setDraggingPath(null);
            if (e.dataTransfer.files?.length) {
              void handleNativeImport(e.dataTransfer.files, entry.path);
              return;
            }
            const from = e.dataTransfer.getData('text/orvia-path') || draggingPath;
            if (from) void performMove(from, entry.path);
          }}
          onPointerDown={(e) => { if (!isRenaming) startLongPress(e, entry); }}
          onPointerMove={moveLongPress}
          onPointerUp={clearLongPress}
          onPointerCancel={clearLongPress}
          onPointerLeave={clearLongPress}
          onClick={() => {
            if (suppressNextClickRef.current) {
              suppressNextClickRef.current = false;
              return;
            }
            if (!isRenaming) handleOpenEntry(entry);
          }}
          onDoubleClick={() => {
            if (!isFolder && !isRenaming && !entry.protected && entry.name !== 'Projeto.orvia') {
              void openEditorModal(entry);
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            openContextMenuAt(e.clientX, e.clientY, entry);
          }}
          title={
            entry.protected
              ? `res://${entry.path} — arquivo principal bloqueado`
              : `res://${entry.path}${isFolder ? '/' : ` (${formatFsSize(entry.size)})`}`
          }
        >
          <span
            className={`ofs-chevron${isFolder ? (isOpen ? ' open' : '') : ' placeholder'}`}
            onClick={(e) => {
              if (!isFolder) return;
              e.stopPropagation();
              toggleFolder(entry.path);
            }}
          >
            <PrismIcons.ChevronRight size={11} />
          </span>

          <FsEntryIconOrThumb entry={entry} isOpen={isOpen} project={project} />

          {isRenaming ? (
            <input
              autoFocus
              className="ofs-rename-input"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onBlur={() => void submitRename()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void submitRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setRenamingPath(null);
                }
              }}
            />
          ) : (
            <span className="ofs-name">{entry.name}</span>
          )}

          {entry.protected && <PrismIcons.Lock size={10} style={{ color: 'var(--accent-2)', flex: 'none' }} />}

          {!isRenaming && (
            <>
              <span className="ofs-meta">
                {isFolder ? childCount : formatFsSize(entry.size)}
              </span>
              {!entry.protected && (
                <span className="ofs-row-actions" onClick={(e) => e.stopPropagation()}>
                  {isFolder && (
                    <button
                      type="button"
                      className="ofs-mini-btn"
                      title="Novo arquivo nesta pasta"
                      onClick={() => startCreate('file', entry.path)}
                    >
                      <PrismIcons.FilePlus size={11} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="ofs-mini-btn"
                    title="Renomear"
                    onClick={() => startRename(entry)}
                  >
                    <PrismIcons.Pencil size={10} />
                  </button>
                  <button
                    type="button"
                    className="ofs-mini-btn danger"
                    title="Excluir"
                    onClick={() => setDeleteEntry(entry)}
                  >
                    <PrismIcons.Trash size={10} />
                  </button>
                </span>
              )}
            </>
          )}
        </div>
        {isFolder && isOpen && !keyPrefix && (entry.children ?? []).map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <div className={`ofs-root${compact ? ' compact' : ''}`}>
      <input
        ref={nativeImportRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = e.target.files;
          if (files?.length) void handleNativeImport(files, importTargetFolderRef.current);
          if (nativeImportRef.current) nativeImportRef.current.value = '';
        }}
      />

      {/* Top Navigation Bar (back / forward / res:// path / expand-collapse) */}
      <div className="ofs-nav-bar">
        <button
          type="button"
          className="ofs-nav-btn"
          title="Voltar"
          disabled={navIndex <= 0}
          onClick={goBack}
        >
          <PrismIcons.ArrowLeft size={13} />
        </button>
        <button
          type="button"
          className="ofs-nav-btn"
          title="Avançar"
          disabled={navIndex >= navHistory.length - 1}
          onClick={goForward}
        >
          <PrismIcons.ArrowRight size={13} />
        </button>
        <div
          className={`ofs-path-input-wrap${dropTargetPath === '__path__' ? ' is-drop-target' : ''}`}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              if (dropTargetPath !== '__path__') setDropTargetPath('__path__');
            }
          }}
          onDragLeave={() => {
            if (dropTargetPath === '__path__') setDropTargetPath(null);
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files?.length) return;
            e.preventDefault();
            e.stopPropagation();
            setDropTargetPath(null);
            void handleNativeImport(e.dataTransfer.files, selectedDir());
          }}
        >
          <input
            className="ofs-path-input"
            value={pathDraft}
            aria-label="Caminho do sistema de arquivos"
            onChange={(e) => setPathDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const clean = pathDraft.trim().replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '');
                if (!clean) {
                  navigateSelect('');
                  setRootExpanded(true);
                } else if (findEntryByPath(entries, clean)) {
                  navigateSelect(clean);
                  setRootExpanded(true);
                  setExpanded((prev) => new Set(prev).add(clean));
                } else {
                  setPathDraft(selectedPath ? `res://${selectedPath}` : 'res://');
                  notify('Pasta ou arquivo não encontrado.');
                }
              } else if (e.key === 'Escape') {
                setPathDraft(selectedPath ? `res://${selectedPath}` : 'res://');
              }
            }}
            onBlur={() => setPathDraft(selectedPath ? `res://${selectedPath}` : 'res://')}
          />
        </div>
        <button
          type="button"
          className="ofs-nav-btn"
          title={allExpanded ? 'Recolher pastas' : 'Expandir pastas'}
          onClick={allExpanded ? collapseAll : expandAll}
        >
          {allExpanded ? <PrismIcons.Collapse size={13} /> : <PrismIcons.FolderTree size={13} />}
        </button>
      </div>

      {/* Filter & Sort Row */}
      <div className="ofs-search-row">
        <div className="ofs-search-box">
          <input
            className="ofs-search-input"
            placeholder="Filtrar Arquivos"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search ? (
            <button type="button" className="ofs-search-clear" onClick={() => setSearch('')} aria-label="Limpar busca">
              <PrismIcons.Xmark size={11} />
            </button>
          ) : (
            <span className="ofs-search-ico" aria-hidden="true">
              <PrismIcons.Search size={12} />
            </span>
          )}
        </div>
        <button
          type="button"
          className="ofs-sort-btn"
          title={sortAsc ? 'Ordenar Z → A' : 'Ordenar A → Z'}
          onClick={() => setSortAsc((v) => !v)}
        >
          {sortAsc ? <PrismIcons.ArrowDown size={12} /> : <PrismIcons.ArrowUp size={12} />}
        </button>
      </div>

      {createMode && (
        <div>
          <div className="ofs-inline-target">
            {createMode === 'folder' ? 'Nova pasta em' : 'Novo arquivo em'} res://{createTargetDir ? `${createTargetDir}/` : ''}
          </div>
          <form
            className="ofs-inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              void submitCreate();
            }}
          >
            {createMode === 'folder' ? <PrismIcons.FolderPlus size={12} /> : <PrismIcons.FilePlus size={12} />}
            <input
              autoFocus
              value={createName}
              placeholder={createMode === 'folder' ? 'NomeDaPasta' : 'Arquivo.oscene'}
              onChange={(e) => setCreateName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setCreateMode(null);
              }}
            />
            <button type="submit" className="btn tiny primary" disabled={busyAction}>Criar</button>
            <button type="button" className="ofs-mini-btn" onClick={() => setCreateMode(null)} aria-label="Cancelar">
              <PrismIcons.Xmark size={11} />
            </button>
          </form>
          {createMode === 'file' && (
            <div className="ofs-inline-target" style={{ paddingBottom: 6 }}>
              <div className="ofs-tpl-row">
                {FILE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    className="ofs-tpl-btn"
                    onClick={() => setCreateName(tpl.sample)}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="ofs-error">
          <span>{error}</span>
          <button type="button" className="ofs-mini-btn" onClick={() => setError(null)} aria-label="Fechar erro">
            <PrismIcons.Xmark size={11} />
          </button>
        </div>
      )}

      <div
        className="ofs-tree"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            return;
          }
          if (!draggingPath || !parentFolderOf(draggingPath)) return;
          if (e.target === e.currentTarget) {
            e.preventDefault();
            if (dropTargetPath !== '') setDropTargetPath('');
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDropTargetPath(null);
          setDraggingPath(null);
          if (e.dataTransfer.files?.length) {
            void handleNativeImport(e.dataTransfer.files, '');
            return;
          }
          if (e.target !== e.currentTarget) return;
          const from = e.dataTransfer.getData('text/orvia-path') || draggingPath;
          if (from) void performMove(from, '');
        }}
        onContextMenu={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            openContextMenuAt(e.clientX, e.clientY, ROOT_FS_ENTRY);
          }
        }}
      >
        {/* Favoritos Section */}
        <div
          className="ofs-row is-fav-section"
          style={{ paddingLeft: 6 }}
          onClick={() => setFavsExpanded((v) => !v)}
        >
          <span className={`ofs-chevron${favsExpanded ? ' open' : favoriteEntries.length === 0 ? ' placeholder' : ''}`}>
            <PrismIcons.ChevronRight size={11} />
          </span>
          <span className="ofs-fav-star" aria-hidden="true">
            <PrismIcons.Star size={12} />
          </span>
          <span className="ofs-name">Favoritos</span>
          {favoriteEntries.length > 0 && <span className="ofs-meta">{favoriteEntries.length}</span>}
        </div>
        {favsExpanded && (
          favoriteEntries.length > 0
            ? favoriteEntries.map((fav) => renderNode(fav, 1, 'fav:'))
            : <div className="ofs-fav-empty">Segure ou clique com o botão direito em um item para favoritar.</div>
        )}

        {/* Always-visible res:// Root Folder */}
        <div
          className={[
            'ofs-row is-root',
            selectedPath === '' ? 'is-selected' : '',
            dropTargetPath === '' ? 'is-drop-target' : '',
          ].filter(Boolean).join(' ')}
          style={{ paddingLeft: 6 }}
          onDragOver={(e) => {
            const hasFiles = e.dataTransfer.types.includes('Files');
            if (hasFiles) {
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'copy';
              if (dropTargetPath !== '') setDropTargetPath('');
              return;
            }
            if (!draggingPath || !parentFolderOf(draggingPath)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (dropTargetPath !== '') setDropTargetPath('');
          }}
          onDragLeave={() => {
            if (dropTargetPath === '') setDropTargetPath(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDropTargetPath(null);
            setDraggingPath(null);
            if (e.dataTransfer.files?.length) {
              void handleNativeImport(e.dataTransfer.files, '');
              return;
            }
            const from = e.dataTransfer.getData('text/orvia-path') || draggingPath;
            if (from) void performMove(from, '');
          }}
          onPointerDown={(e) => startLongPress(e, ROOT_FS_ENTRY)}
          onPointerMove={moveLongPress}
          onPointerUp={clearLongPress}
          onPointerCancel={clearLongPress}
          onPointerLeave={clearLongPress}
          onClick={() => {
            if (suppressNextClickRef.current) {
              suppressNextClickRef.current = false;
              return;
            }
            navigateSelect('');
            setRootExpanded((v) => !v);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            openContextMenuAt(e.clientX, e.clientY, ROOT_FS_ENTRY);
          }}
          title="res:// — segure ou clique com o botão direito para criar pastas, arquivos ou importar"
        >
          <span
            className={`ofs-chevron${rootExpanded || Boolean(search.trim()) ? ' open' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              setRootExpanded((v) => !v);
            }}
          >
            <PrismIcons.ChevronRight size={11} />
          </span>
          <span className="ofs-folder-emoji" aria-hidden="true">📁</span>
          <span className="ofs-name">res://</span>
          <span className="ofs-meta">{totalCount}</span>
          <span className="ofs-row-actions" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="ofs-mini-btn"
              title="Nova pasta em res://"
              onClick={() => startCreate('folder', '')}
            >
              <PrismIcons.FolderPlus size={11} />
            </button>
            <button
              type="button"
              className="ofs-mini-btn"
              title="Novo arquivo em res://"
              onClick={() => startCreate('file', '')}
            >
              <PrismIcons.FilePlus size={11} />
            </button>
            <button
              type="button"
              className="ofs-mini-btn"
              title="Importar qualquer arquivo para res://"
              onClick={() => openNativeImport('')}
            >
              <PrismIcons.Upload size={11} />
            </button>
          </span>
        </div>

        {(rootExpanded || Boolean(search.trim())) && (
          <>
            {visibleEntries.map((entry) => renderNode(entry, 1))}
            {!loading && visibleEntries.length === 0 && (
              <div className="ofs-root-empty">
                {search
                  ? 'Nenhum item corresponde à busca.'
                  : 'Pasta vazia. Segure ou clique com o botão direito em res:// para criar ou importar.'}
              </div>
            )}
          </>
        )}
      </div>

      <div className="ofs-footer">
        <span className="ofs-footer-path" title={`data/projects/${project.id}/`}>
          {project.name} · Projeto.orvia
        </span>
        <span className="ofs-footer-right">
          <span>{totalCount}</span>
          <span className={`ofs-sync-dot${loading || syncing ? ' busy' : ''}`} title="Armazenado em disco" />
        </span>
      </div>

      {/* Context Menu */}
      {ctxMenu && (
        <div
          className="ofs-ctx"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="ofs-ctx-head">res://{ctxMenu.entry.path}</div>
          {ctxMenu.entry.kind === 'folder' ? (
            <>
              <button type="button" className="ofs-ctx-item" onClick={() => { startCreate('folder', ctxMenu.entry.path); setCtxMenu(null); }}>
                <PrismIcons.FolderPlus size={13} /> Nova pasta aqui
              </button>
              <button type="button" className="ofs-ctx-item" onClick={() => { startCreate('file', ctxMenu.entry.path); setCtxMenu(null); }}>
                <PrismIcons.FilePlus size={13} /> Novo arquivo aqui
              </button>
              <button type="button" className="ofs-ctx-item" onClick={() => { openNativeImport(ctxMenu.entry.path); setCtxMenu(null); }}>
                <PrismIcons.Upload size={13} /> Importar qualquer arquivo…
              </button>
              {ctxMenu.entry.path === '' && (
                <>
                  <div className="ofs-ctx-sep" />
                  <button type="button" className="ofs-ctx-item" onClick={() => { expandAll(); setCtxMenu(null); }}>
                    <PrismIcons.Expand size={13} /> Expandir tudo
                  </button>
                  <button type="button" className="ofs-ctx-item" onClick={() => { collapseAll(); setCtxMenu(null); }}>
                    <PrismIcons.Collapse size={13} /> Recolher tudo
                  </button>
                  <button type="button" className="ofs-ctx-item" onClick={() => { void handleSyncNow(); setCtxMenu(null); }}>
                    <PrismIcons.Refresh size={13} /> Atualizar estrutura
                  </button>
                </>
              )}
              {ctxMenu.entry.path !== '' && (
                <button type="button" className="ofs-ctx-item" onClick={() => { toggleFavorite(ctxMenu.entry.path); setCtxMenu(null); }}>
                  <PrismIcons.Star size={13} /> {isFavorite(ctxMenu.entry.path) ? 'Remover dos Favoritos' : 'Adicionar aos Favoritos'}
                </button>
              )}
            </>
          ) : ctxMenu.entry.protected || ctxMenu.entry.name === 'Projeto.orvia' ? (
            <div className="ofs-ctx-locked">
              <PrismIcons.Lock size={12} /> Arquivo principal bloqueado — não pode ser aberto, editado ou executado.
            </div>
          ) : (
            <>
              <button type="button" className="ofs-ctx-item" onClick={() => { handleOpenEntry(ctxMenu.entry); setCtxMenu(null); }}>
                <PrismIcons.FileCode size={13} /> Abrir recurso
              </button>
              <button type="button" className="ofs-ctx-item" onClick={() => { void openEditorModal(ctxMenu.entry); setCtxMenu(null); }}>
                <PrismIcons.Pencil size={13} /> Editar conteúdo
              </button>
              <button type="button" className="ofs-ctx-item" onClick={() => { toggleFavorite(ctxMenu.entry.path); setCtxMenu(null); }}>
                <PrismIcons.Star size={13} /> {isFavorite(ctxMenu.entry.path) ? 'Remover dos Favoritos' : 'Adicionar aos Favoritos'}
              </button>
            </>
          )}
          {!ctxMenu.entry.protected && ctxMenu.entry.path !== '' && (
            <>
              <div className="ofs-ctx-sep" />
              <button type="button" className="ofs-ctx-item" onClick={() => { startRename(ctxMenu.entry); setCtxMenu(null); }}>
                <PrismIcons.Pencil size={13} /> Renomear
              </button>
              <button
                type="button"
                className="ofs-ctx-item"
                onClick={() => {
                  setMoveEntry(ctxMenu.entry);
                  setMoveDest(parentFolderOf(ctxMenu.entry.path));
                  setCtxMenu(null);
                }}
              >
                <PrismIcons.FolderFlows size={13} /> Mover para…
              </button>
              <div className="ofs-ctx-sep" />
              <button type="button" className="ofs-ctx-item danger" onClick={() => { setDeleteEntry(ctxMenu.entry); setCtxMenu(null); }}>
                <PrismIcons.Trash size={13} /> Excluir
              </button>
            </>
          )}
        </div>
      )}

      {/* Real File Preview / Editor Modal */}
      {editor && (
        <div className="ofs-modal-backdrop" onClick={() => setEditor(null)}>
          <div className="ofs-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ofs-modal-head">
              <div className="ofs-modal-title">
                <PrismFileIcon ext={editor.ext} name={editor.name} size={15} />
                <span>{editor.name}</span>
                <span className="ofs-modal-sub">res://{editor.path} · {formatFsSize(editor.size)}</span>
              </div>
              <button type="button" className="ofs-mini-btn" onClick={() => setEditor(null)} aria-label="Fechar editor">
                <PrismIcons.Xmark size={14} />
              </button>
            </div>
            <div className="ofs-modal-body">
              {editor.error && (
                <div className="ofs-error" style={{ borderRadius: 6 }}>{editor.error}</div>
              )}
              {editor.binary ? (
                editor.previewUrl ? (
                  <div className="ofs-binary-note">
                    <img
                      src={editor.previewUrl}
                      alt={editor.name}
                      style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 6, marginBottom: 10 }}
                    />
                    <div>res://{editor.path} · {formatFsSize(editor.size)}</div>
                  </div>
                ) : (
                  <div className="ofs-binary-note">
                    Arquivo binário armazenado no disco ({formatFsSize(editor.size)}).<br />
                    res://{editor.path}
                  </div>
                )
              ) : (
                <textarea
                  className="ofs-editor-area"
                  spellCheck={false}
                  value={editor.content}
                  onChange={(e) => setEditor((prev) => (prev ? { ...prev, content: e.target.value } : null))}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !e.shiftKey) {
                      e.preventDefault();
                      e.stopPropagation();
                      void saveEditorFile(false);
                    }
                  }}
                />
              )}
            </div>
            <div className="ofs-modal-foot">
              <button type="button" className="btn small" onClick={() => setEditor(null)}>Fechar</button>
              {!editor.binary && (
                <button
                  type="button"
                  className="btn small primary"
                  disabled={editor.saving || editor.content === editor.original}
                  onClick={() => void saveEditorFile(false)}
                >
                  <PrismIcons.Check size={12} /> {editor.saving ? 'Salvando…' : 'Salvar no disco'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Move Modal */}
      {moveEntry && (
        <div className="ofs-modal-backdrop" onClick={() => setMoveEntry(null)}>
          <div className="ofs-modal narrow" onClick={(e) => e.stopPropagation()}>
            <div className="ofs-modal-head">
              <div className="ofs-modal-title">
                <PrismIcons.FolderFlows size={15} style={{ color: 'var(--accent-2)' }} />
                <span>Mover “{moveEntry.name}”</span>
              </div>
              <button type="button" className="ofs-mini-btn" onClick={() => setMoveEntry(null)} aria-label="Fechar">
                <PrismIcons.Xmark size={14} />
              </button>
            </div>
            <div className="ofs-modal-body">
              <div className="ofs-field-label">Escolha a pasta de destino:</div>
              <div className="ofs-folder-list">
                <button
                  type="button"
                  className={`ofs-folder-opt${moveDest === '' ? ' active' : ''}`}
                  onClick={() => setMoveDest('')}
                >
                  <span className="ofs-folder-emoji" aria-hidden="true">📁</span> res:// (raiz)
                </button>
                {allFolders
                  .filter((f) => f !== moveEntry.path && !f.startsWith(`${moveEntry.path}/`))
                  .map((folder) => (
                    <button
                      key={folder}
                      type="button"
                      className={`ofs-folder-opt${moveDest === folder ? ' active' : ''}`}
                      onClick={() => setMoveDest(folder)}
                    >
                      <span className="ofs-folder-emoji" aria-hidden="true">📁</span> res://{folder}/
                    </button>
                  ))}
              </div>
            </div>
            <div className="ofs-modal-foot">
              <button type="button" className="btn small" onClick={() => setMoveEntry(null)}>Cancelar</button>
              <button
                type="button"
                className="btn small primary"
                disabled={busyAction || moveDest === parentFolderOf(moveEntry.path)}
                onClick={() => void performMove(moveEntry.path, moveDest)}
              >
                Mover
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteEntry && (
        <div className="ofs-modal-backdrop" onClick={() => setDeleteEntry(null)}>
          <div className="ofs-modal narrow" onClick={(e) => e.stopPropagation()}>
            <div className="ofs-modal-head">
              <div className="ofs-modal-title">
                <PrismIcons.Trash size={15} style={{ color: 'var(--danger)' }} />
                <span>Excluir item do projeto</span>
              </div>
              <button type="button" className="ofs-mini-btn" onClick={() => setDeleteEntry(null)} aria-label="Fechar">
                <PrismIcons.Xmark size={14} />
              </button>
            </div>
            <div className="ofs-modal-body">
              <p style={{ margin: 0, color: 'var(--text-2)', lineHeight: 1.5 }}>
                Remover fisicamente <strong>res://{deleteEntry.path}</strong>
                {deleteEntry.kind === 'folder' ? ' e todo o seu conteúdo' : ''} do armazenamento do projeto?
                Esta ação não pode ser desfeita.
              </p>
            </div>
            <div className="ofs-modal-foot">
              <button type="button" className="btn small" onClick={() => setDeleteEntry(null)}>Cancelar</button>
              <button type="button" className="btn small danger" disabled={busyAction} onClick={() => void confirmDelete()}>
                <PrismIcons.Trash size={12} /> {busyAction ? 'Excluindo…' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
