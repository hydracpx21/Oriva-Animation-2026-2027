import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  File,
  FileAudio,
  FileCode2,
  FileJson,
  FilePlus2,
  FolderInput,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Lock,
  Package,
  Palette,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload,
  Workflow,
  X,
} from 'lucide-react';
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
  uploadDiskImage,
  writeDiskFile,
} from '../../storage/orviaFsClient';
import { registerSaveParticipant } from '../../storage/saveCoordinator';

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
  'Materials',
  'Blueprints',
]);

const FILE_TEMPLATES = [
  { label: '.oscene', suffix: '.oscene', sample: 'NovaCena.oscene' },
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
  if (entry.name === 'Projeto.orvia') {
    return <span className="ofs-ico manifest"><Package size={13} /></span>;
  }
  switch (entry.ext) {
    case '.oscene':
    case '.tscn':
    case '.escn':
      return <span className="ofs-ico scene"><Layers size={13} /></span>;
    case '.omodel':
    case '.glb':
    case '.gltf':
    case '.obj':
    case '.fbx':
    case '.stl':
      return <span className="ofs-ico model"><Box size={13} /></span>;
    case '.osprite':
      return <span className="ofs-ico sprite"><ImageIcon size={13} /></span>;
    case '.omat':
    case '.tres':
      return <span className="ofs-ico material"><Palette size={13} /></span>;
    case '.obp':
      return <span className="ofs-ico blueprint"><Workflow size={13} /></span>;
    case '.otex':
    case '.png':
    case '.jpg':
    case '.jpeg':
    case '.webp':
    case '.gif':
    case '.svg':
      return <span className="ofs-ico texture"><ImageIcon size={13} /></span>;
    case '.oaudio':
    case '.mp3':
    case '.wav':
    case '.ogg':
      return <span className="ofs-ico audio"><FileAudio size={13} /></span>;
    case '.json':
    case '.cfg':
      return <span className="ofs-ico config"><FileJson size={13} /></span>;
    case '.js':
    case '.ts':
    case '.gd':
    case '.cs':
    case '.gdshader':
    case '.shader':
    case '.luau':
    case '.lua':
    case '.txt':
    case '.md':
      return <span className="ofs-ico file"><FileCode2 size={13} /></span>;
    default:
      return <span className="ofs-ico file"><File size={13} /></span>;
  }
}

function parentFolderOf(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx === -1 ? '' : p.slice(0, idx);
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

export function ProjectFilesPanel({ compact = false, onImportModel, onAddImage2D }: Props) {
  const project = useStudio((s) => s.project);
  const setSelection = useStudio((s) => s.setSelection);
  const setActiveCollection = useStudio((s) => s.setActiveCollection);
  const setActiveMaterial = useStudio((s) => s.setActiveMaterial);
  const openBlueprintEditor = useStudio((s) => s.openBlueprintEditor);
  const addImageSprite = useStudio((s) => s.addImageSprite);
  const addImageTexture = useStudio((s) => s.addImageTexture);
  const addAudioClip = useStudio((s) => s.addAudioClip);
  const importIntoTarget = useStudio((s) => s.importIntoTarget);

  const [entries, setEntries] = useState<OrviaFsEntry[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(DEFAULT_EXPANDED));
  const [selectedPath, setSelectedPath] = useState<string>('');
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
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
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
  const visibleEntries = useMemo(() => filterTree(entries, search.trim()), [entries, search]);

  if (!project) return null;

  const selectedDir = (): string => {
    if (!selectedPath) return '';
    const findEntry = (list: OrviaFsEntry[]): OrviaFsEntry | null => {
      for (const e of list) {
        if (e.path === selectedPath) return e;
        if (e.children) {
          const hit = findEntry(e.children);
          if (hit) return hit;
        }
      }
      return null;
    };
    const found = findEntry(entries);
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

  const expandAll = () => setExpanded(new Set(allFolders));
  const collapseAll = () => setExpanded(new Set());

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
    setSelectedPath(entry.path);
    if (entry.kind === 'folder') {
      toggleFolder(entry.path);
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
        setExpanded((prev) => new Set(prev).add(fullPath));
      } else {
        await createDiskFile(project.id, fullPath, defaultTemplateForExtension(raw));
      }
      setSelectedPath(fullPath);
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
      setSelectedPath(parent ? `${parent}/${nextName}` : nextName);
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
      if (targetFolder) {
        setExpanded((prev) => new Set(prev).add(targetFolder));
      }
      const baseName = fromPath.split('/').pop() ?? fromPath;
      setSelectedPath(targetFolder ? `${targetFolder}/${baseName}` : baseName);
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
        setSelectedPath('');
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
    const isModelFile = (f: File) => /\.(glb|gltf|obj|fbx|stl|dae|ply|3mf|3ds|mtl|bin)$/i.test(f.name);
    const isSkyboxHdr = (f: File) => /\.(hdr|exr)$/i.test(f.name);
    const isImageFile = (f: File) => (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name)) && !isSkyboxHdr(f);
    const isAudioFile = (f: File) => f.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac)$/i.test(f.name);
    const isTextAsset = (f: File) => /\.(oscene|omat|obp|omodel|osprite|otex|oaudio|luau|lua|json|cfg|txt|md|glsl|wgsl|srt)$/i.test(f.name);

    const modelFiles = allFiles.filter(isModelFile);
    const hdrFiles = allFiles.filter(isSkyboxHdr);
    const imageFiles = allFiles.filter(isImageFile);
    const audioFiles = allFiles.filter(isAudioFile);
    const textFiles = allFiles.filter((f) => !isModelFile(f) && !isSkyboxHdr(f) && !isImageFile(f) && !isAudioFile(f) && isTextAsset(f));

    const summary: string[] = [];
    setBusyAction(true);
    setError(null);
    try {
      // 1. Native 3D model pipeline (supports multi-file glTF+bin+textures / obj+mtl)
      if (modelFiles.length > 0 && is2d) {
        notify('Modelos 3D não podem ser inseridos em cenas 2D. Alterne para uma cena 3D.');
      }
      if (modelFiles.length > 0 && !is2d) {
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
        setExpanded((prev) => new Set(prev).add('Models'));
        summary.push(`${payload.objects.length} objeto(s) 3D`);
      }

      // 2. Native HDR / EXR Skybox pipeline
      for (const hdr of hdrFiles) {
        const skybox = await importSkyboxFile(hdr);
        useStudio.getState().mutate('Definir skybox oficial', (p) => {
          p.environment.background = 'skybox';
          p.environment.skybox = skybox;
        });
        summary.push(`skybox ${skybox.name}`);
      }

      // 3. Native Image / Texture / Sprite pipeline
      const standaloneImages = modelFiles.length > 0 && !is2d && modelFiles.some((m) => /\.(gltf|obj|dae|fbx)$/i.test(m.name))
        ? []
        : imageFiles;
      if (standaloneImages.length > 0) {
        const folder = targetFolder || (is2d ? 'Sprites' : 'Textures');
        for (const file of standaloneImages) {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(new Error('Falha ao ler imagem.'));
            reader.readAsDataURL(file);
          });
          const dims = await new Promise<{ w: number; h: number }>((resolve) => {
            const img = new Image();
            img.onload = () => resolve({ w: img.naturalWidth || img.width || 512, h: img.naturalHeight || img.height || 512 });
            img.onerror = () => resolve({ w: 512, h: 512 });
            img.src = dataUrl;
          });
          await uploadDiskImage(project.id, file.name, dataUrl, folder);
          if (is2d && folder.toLowerCase().startsWith('sprite')) {
            addImageSprite(file.name, dataUrl, dims.w, dims.h);
          } else {
            addImageTexture(file.name, dataUrl, dims.w, dims.h);
          }
        }
        if (folder) setExpanded((prev) => new Set(prev).add(folder));
        summary.push(`${standaloneImages.length} imagem(ns)`);
      }

      // 4. Native Audio pipeline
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
        }
        setExpanded((prev) => new Set(prev).add('Audio'));
        summary.push(`${audioFiles.length} áudio(s)`);
      }

      // 5. Native Engine / Script / Config files directly into res://
      if (textFiles.length > 0) {
        const folder = targetFolder || 'Config';
        for (const file of textFiles) {
          const text = await file.text();
          const relPath = folder ? `${folder}/${file.name}` : file.name;
          try {
            await createDiskFile(project.id, relPath, text);
          } catch {
            await writeDiskFile(project.id, relPath, text);
          }
        }
        if (folder) setExpanded((prev) => new Set(prev).add(folder));
        summary.push(`${textFiles.length} arquivo(s)`);
      }

      if (summary.length > 0) {
        notify(`Importado no projeto: ${summary.join(' · ')}`);
      } else {
        notify('Formato não suportado pelo importador nativo da PRISM ENGINE.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao importar recurso.');
    } finally {
      setBusyAction(false);
    }
  };

  const openNativeImport = (folder?: string) => {
    importTargetFolderRef.current = folder ?? (selectedDir() || (is2d ? 'Sprites' : 'Textures'));
    nativeImportRef.current?.click();
  };

  // Preserve parent callback compatibility when invoked explicitly from context menu
  void onImportModel;
  void onAddImage2D;

  const renderNode = (entry: OrviaFsEntry, depth: number) => {
    const isFolder = entry.kind === 'folder';
    const isOpen = isFolder && (Boolean(search.trim()) || expanded.has(entry.path));
    const isSelected = selectedPath === entry.path;
    const isDropTarget = isFolder && dropTargetPath === entry.path;
    const isDragging = draggingPath === entry.path;
    const isRenaming = renamingPath === entry.path;
    const isManifest = entry.name === 'Projeto.orvia';
    const childCount = isFolder ? (entry.children?.length ?? 0) : 0;

    return (
      <div key={entry.path}>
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
          onClick={() => { if (!isRenaming) handleOpenEntry(entry); }}
          onDoubleClick={() => {
            if (!isFolder && !isRenaming && !entry.protected && entry.name !== 'Projeto.orvia') {
              void openEditorModal(entry);
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setSelectedPath(entry.path);
            const x = Math.min(e.clientX, window.innerWidth - 208);
            const y = Math.min(e.clientY, window.innerHeight - 240);
            setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), entry });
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
            <ChevronRight size={11} />
          </span>

          {entryIcon(entry, isOpen)}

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

          {entry.protected && <Lock size={10} style={{ color: 'var(--accent-2)', flex: 'none' }} />}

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
                      <FilePlus2 size={11} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="ofs-mini-btn"
                    title="Renomear"
                    onClick={() => startRename(entry)}
                  >
                    <Pencil size={10} />
                  </button>
                  <button
                    type="button"
                    className="ofs-mini-btn danger"
                    title="Excluir"
                    onClick={() => setDeleteEntry(entry)}
                  >
                    <Trash2 size={10} />
                  </button>
                </span>
              )}
            </>
          )}
        </div>
        {isFolder && isOpen && (entry.children ?? []).map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <div className={`ofs-root${compact ? ' compact' : ''}`}>
      <input
        ref={nativeImportRef}
        type="file"
        accept="image/*,audio/*,.hdr,.exr,.glb,.gltf,.obj,.fbx,.stl,.dae,.ply,.3mf,.3ds,.mtl,.bin,.oscene,.omat,.obp,.luau,.lua,.json,.cfg,.txt,.md,.glsl,.wgsl,.srt"
        multiple
        hidden
        onChange={(e) => {
          const files = e.target.files;
          if (files?.length) void handleNativeImport(files, importTargetFolderRef.current || undefined);
          if (nativeImportRef.current) nativeImportRef.current.value = '';
        }}
      />

      <div className="ofs-search-row">
        <Search size={11} />
        <input
          className="ofs-search-input"
          placeholder="Filtrar arquivos e pastas…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <button type="button" className="ofs-search-clear" onClick={() => setSearch('')} aria-label="Limpar busca">
            <X size={11} />
          </button>
        )}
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
            {createMode === 'folder' ? <FolderPlus size={12} /> : <FilePlus2 size={12} />}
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
              <X size={11} />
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
            <X size={11} />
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
            void handleNativeImport(e.dataTransfer.files, is2d ? 'Sprites' : 'Textures');
            return;
          }
          if (e.target !== e.currentTarget) return;
          const from = e.dataTransfer.getData('text/orvia-path') || draggingPath;
          if (from) void performMove(from, '');
        }}
      >
        {draggingPath && parentFolderOf(draggingPath) && (
          <div
            className={`ofs-root-drop${dropTargetPath === '' ? ' is-drop-target' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              if (dropTargetPath !== '') setDropTargetPath('');
            }}
            onDrop={(e) => {
              e.preventDefault();
              const from = e.dataTransfer.getData('text/orvia-path') || draggingPath;
              setDropTargetPath(null);
              setDraggingPath(null);
              if (from) void performMove(from, '');
            }}
          >
            <FolderInput size={12} /> Soltar na raiz res://
          </div>
        )}

        {visibleEntries.map((entry) => renderNode(entry, 0))}

        {!loading && visibleEntries.length === 0 && (
          <div className="ofs-empty">
            <span>{search ? 'Nenhum item corresponde à busca.' : 'Estrutura do projeto ainda não gerada.'}</span>
            {!search && (
              <button type="button" className="btn small primary" onClick={() => void handleSyncNow()}>
                Gerar estrutura .orvia
              </button>
            )}
          </div>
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
                <FolderPlus size={13} /> Nova pasta aqui
              </button>
              <button type="button" className="ofs-ctx-item" onClick={() => { startCreate('file', ctxMenu.entry.path); setCtxMenu(null); }}>
                <FilePlus2 size={13} /> Novo arquivo aqui
              </button>
              <button type="button" className="ofs-ctx-item" onClick={() => { openNativeImport(ctxMenu.entry.path); setCtxMenu(null); }}>
                <Upload size={13} /> Importar para esta pasta…
              </button>
            </>
          ) : ctxMenu.entry.protected || ctxMenu.entry.name === 'Projeto.orvia' ? (
            <div className="ofs-ctx-locked">
              <Lock size={12} /> Arquivo principal bloqueado — não pode ser aberto, editado ou executado.
            </div>
          ) : (
            <>
              <button type="button" className="ofs-ctx-item" onClick={() => { handleOpenEntry(ctxMenu.entry); setCtxMenu(null); }}>
                <FileCode2 size={13} /> Abrir recurso
              </button>
              <button type="button" className="ofs-ctx-item" onClick={() => { void openEditorModal(ctxMenu.entry); setCtxMenu(null); }}>
                <Pencil size={13} /> Editar conteúdo
              </button>
            </>
          )}
          {!ctxMenu.entry.protected && (
            <>
              <div className="ofs-ctx-sep" />
              <button type="button" className="ofs-ctx-item" onClick={() => { startRename(ctxMenu.entry); setCtxMenu(null); }}>
                <Pencil size={13} /> Renomear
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
                <FolderInput size={13} /> Mover para…
              </button>
              <div className="ofs-ctx-sep" />
              <button type="button" className="ofs-ctx-item danger" onClick={() => { setDeleteEntry(ctxMenu.entry); setCtxMenu(null); }}>
                <Trash2 size={13} /> Excluir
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
                <FileJson size={15} style={{ color: 'var(--accent-2)' }} />
                <span>{editor.name}</span>
                <span className="ofs-modal-sub">res://{editor.path} · {formatFsSize(editor.size)}</span>
              </div>
              <button type="button" className="ofs-mini-btn" onClick={() => setEditor(null)} aria-label="Fechar editor">
                <X size={14} />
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
                  <Save size={12} /> {editor.saving ? 'Salvando…' : 'Salvar no disco'}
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
                <FolderInput size={15} style={{ color: 'var(--accent-2)' }} />
                <span>Mover “{moveEntry.name}”</span>
              </div>
              <button type="button" className="ofs-mini-btn" onClick={() => setMoveEntry(null)} aria-label="Fechar">
                <X size={14} />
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
                <Trash2 size={15} style={{ color: 'var(--danger)' }} />
                <span>Excluir item do projeto</span>
              </div>
              <button type="button" className="ofs-mini-btn" onClick={() => setDeleteEntry(null)} aria-label="Fechar">
                <X size={14} />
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
                <Trash2 size={12} /> {busyAction ? 'Excluindo…' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
