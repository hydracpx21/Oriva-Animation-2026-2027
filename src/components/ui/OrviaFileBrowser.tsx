import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';

import { PrismFileIcon, PrismIcons } from './PrismIcons';
import { EditorIcon } from './EditorIcon';
import type { AssetLibraryItem, Project, ProjectMeta } from '../../types';
import { formatTime } from '../../lib/utils';
import {
  chooseStorageFolder, clearFallbackStorageFolder, deleteProject, duplicateProject, exportProjectFile,
  getFallbackStorageFolder, getStorageFolder, importProjectFile, listProjects, loadProject,
  placeholderThumbnail, saveFallbackStorageFolder, saveProject, supportsFolderPicker, syncFolderProjects,
  type FallbackFolderData, type FallbackFolderFile,
} from '../../storage/projectStorage';
import { preserveImportedProjectFiles } from '../../storage/orviaFsClient';
import { deleteCustomAsset, listCustomAssets } from '../../storage/assetLibraryStorage';
import {
  importExternalProjectFiles,
  isExternalProjectBundle,
  isExternalSceneOrProjectFile,
  isZipFile,
} from '../../engine/io/externalProjectImporter';
import { runWithImportProgress } from '../../store/importProgressStore';

export type BrowserSection = 'projects' | 'folder' | 'library' | 'import';

interface FolderEntry {
  name: string;
  kind: 'directory' | 'file';
  size?: number;
  lastModified?: number;
  handle?: FileSystemDirectoryHandle | FileSystemFileHandle;
  fallbackPath?: string;
  fallbackText?: string;
}

interface OrviaFileBrowserProps {
  open: boolean;
  initialSection?: BrowserSection;
  mode?: 'browse' | 'pickFolder';
  onClose: () => void;
  onOpenProject: (project: Project) => void;
  onProjectsChanged: () => void;
  onFolderSelected?: (name: string) => void;
  onNotify?: (msg: string) => void;
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fileIcon(name: string) {
  return function FileGlyph({ size = 14 }: { size?: number }) {
    return <PrismFileIcon name={name} size={size} />;
  };
}

const FOLDER_META_MARKER = '.prism-folder';
const LEGACY_FOLDER_META_MARKER = '.orvia-folder';

const isBlockedBrowserEntry = (nameOrPath: string): boolean => {
  return nameOrPath
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .some((seg) => {
      const lower = seg.trim().toLowerCase();
      return (
        lower === 'projeto.prism' ||
        lower === 'projeto.orvia' ||
        lower === '.prism-cache' ||
        lower === '.orvia-cache'
      );
    });
};

function readFallbackDirectoryEntries(fb: FallbackFolderData, pathParts: string[]): FolderEntry[] {
  const prefix = pathParts.length ? `${pathParts.join('/')}/` : '';
  const dirNames = new Set<string>();
  const fileEntries: FolderEntry[] = [];

  for (const f of fb.files) {
    const clean = f.path.replace(/^\/+|\/+$/g, '');
    if (!clean || isBlockedBrowserEntry(clean)) continue;
    if (prefix && !clean.startsWith(prefix)) continue;
    const rest = prefix ? clean.slice(prefix.length) : clean;
    if (!rest) continue;
    const slash = rest.indexOf('/');
    if (slash >= 0) {
      const folderName = rest.slice(0, slash);
      if (folderName && !isBlockedBrowserEntry(folderName)) dirNames.add(folderName);
    } else if (rest !== FOLDER_META_MARKER && rest !== LEGACY_FOLDER_META_MARKER) {
      fileEntries.push({
        name: rest,
        kind: 'file',
        size: f.size,
        lastModified: f.lastModified,
        fallbackPath: clean,
        fallbackText: f.text,
      });
    }
  }

  const dirs: FolderEntry[] = Array.from(dirNames).map((name) => ({
    name,
    kind: 'directory',
    fallbackPath: prefix ? `${prefix}${name}` : name,
  }));

  const combined = [...dirs, ...fileEntries];
  combined.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
  });
  return combined;
}

function isReadableTextFile(name: string): boolean {
  return /\.(json|over\.json|txt|md|pscene|pmodel|psprite|pmat|pbp|ptex|pvfx|oscene|omodel|osprite|omat|obp|otex|ovfx|cfg|glsl|wgsl)$/i.test(name);
}

export function OrviaFileBrowser({
  open,
  initialSection = 'projects',
  mode = 'browse',
  onClose,
  onOpenProject,
  onProjectsChanged,
  onFolderSelected,
  onNotify,
}: OrviaFileBrowserProps) {
  const [section, setSection] = useState<BrowserSection>(initialSection);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [search, setSearch] = useState('');
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [assets, setAssets] = useState<AssetLibraryItem[]>([]);
  const [rootDir, setRootDir] = useState<FileSystemDirectoryHandle | null>(null);
  const [dirStack, setDirStack] = useState<Array<{ name: string; handle: FileSystemDirectoryHandle }>>([]);
  const [fallbackRoot, setFallbackRoot] = useState<FallbackFolderData | null>(null);
  const [fallbackPath, setFallbackPath] = useState<string[]>([]);
  const [newLocalFolderName, setNewLocalFolderName] = useState('');
  const [showCreateLocal, setShowCreateLocal] = useState(false);
  const [entries, setEntries] = useState<FolderEntry[]>([]);
  const [dirError, setDirError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const osFileRef = useRef<HTMLInputElement>(null);
  const osFolderRef = useRef<HTMLInputElement>(null);
  const osAnyFilesRef = useRef<HTMLInputElement>(null);
  const sessionFilesRef = useRef<Map<string, File>>(new Map());

  const activeDir = dirStack.length ? dirStack[dirStack.length - 1] : null;
  const hasConnectedFolder = Boolean(rootDir || fallbackRoot);
  const connectedRootName = rootDir?.name ?? fallbackRoot?.name ?? null;
  const activeFolderName = activeDir?.name ?? (fallbackRoot ? (fallbackPath[fallbackPath.length - 1] ?? fallbackRoot.name) : null);

  const loadProjectsData = useCallback(async () => {
    const list = await listProjects();
    setProjects(list);
  }, []);

  const loadLibraryData = useCallback(async () => {
    const items = await listCustomAssets();
    setAssets(items);
  }, []);

  const readDirectory = useCallback(async (handle: FileSystemDirectoryHandle) => {
    setLoading(true);
    setDirError(null);
    try {
      const perm = await (handle as any).queryPermission?.({ mode: 'read' });
      if (perm && perm !== 'granted') {
        const req = await (handle as any).requestPermission?.({ mode: 'read' });
        if (req && req !== 'granted') {
          setEntries([]);
          setDirError('Permissão de leitura necessária para visualizar os arquivos desta pasta.');
          return;
        }
      }
      const next: FolderEntry[] = [];
      for await (const entry of (handle as any).values()) {
        if (isBlockedBrowserEntry(entry.name)) continue;
        if (entry.kind === 'directory') {
          next.push({ name: entry.name, kind: 'directory', handle: entry });
        } else {
          let size: number | undefined;
          let lastModified: number | undefined;
          try {
            const file = await (entry as FileSystemFileHandle).getFile();
            size = file.size;
            lastModified = file.lastModified;
          } catch { /* ignore unreadable metadata */ }
          next.push({ name: entry.name, kind: 'file', size, lastModified, handle: entry });
        }
      }
      next.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      setEntries(next);
    } catch {
      setEntries([]);
      setDirError('Não foi possível ler os arquivos desta pasta. Conecte a pasta novamente.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setSection(initialSection);
    setSearch('');
    setSelectedId(null);
    setShowCreateLocal(false);
    setDirError(null);
    void (async () => {
      setLoading(true);
      try {
        await Promise.all([loadProjectsData(), loadLibraryData()]);
        const handle = await getStorageFolder();
        if (handle) {
          setRootDir(handle);
          setFallbackRoot(null);
          setFallbackPath([]);
          setDirStack([{ name: handle.name, handle }]);
          if (initialSection === 'folder') {
            await readDirectory(handle);
          }
        } else {
          setRootDir(null);
          setDirStack([]);
          const fb = await getFallbackStorageFolder();
          setFallbackRoot(fb);
          setFallbackPath([]);
          if (fb) {
            setEntries(readFallbackDirectoryEntries(fb, []));
          } else {
            setEntries([]);
          }
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [open, initialSection, loadProjectsData, loadLibraryData, readDirectory]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const switchSection = (next: BrowserSection) => {
    setSection(next);
    setSelectedId(null);
    setSearch('');
    if (next === 'folder') {
      if (activeDir) {
        void readDirectory(activeDir.handle);
      } else if (fallbackRoot) {
        setEntries(readFallbackDirectoryEntries(fallbackRoot, fallbackPath));
      }
    }
  };

  const connectFolder = async () => {
    if (!supportsFolderPicker()) {
      osFolderRef.current?.click();
      return;
    }
    try {
      const folderName = await chooseStorageFolder();
      if (!folderName) return;
      const handle = await getStorageFolder();
      setRootDir(handle);
      setFallbackRoot(null);
      setFallbackPath([]);
      if (handle) {
        setDirStack([{ name: handle.name, handle }]);
        setSection('folder');
        await readDirectory(handle);
      }
      await syncFolderProjects();
      await loadProjectsData();
      onProjectsChanged();
      onFolderSelected?.(folderName);
      onNotify?.(`Pasta conectada: ${folderName}`);
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      osFolderRef.current?.click();
    }
  };

  const enterDirectory = (entry: FolderEntry) => {
    if (entry.kind !== 'directory') return;
    if (entry.handle) {
      const dirHandle = entry.handle as FileSystemDirectoryHandle;
      setDirStack((prev) => {
        const top = prev[prev.length - 1];
        if (top && top.name === entry.name && top.handle === dirHandle) return prev;
        return [...prev, { name: entry.name, handle: dirHandle }];
      });
      setSelectedId(null);
      void readDirectory(dirHandle);
      return;
    }
    if (fallbackRoot) {
      const nextPath = [...fallbackPath, entry.name];
      setFallbackPath(nextPath);
      setSelectedId(null);
      setEntries(readFallbackDirectoryEntries(fallbackRoot, nextPath));
    }
  };

  const goUpDirectory = () => {
    if (dirStack.length > 1) {
      const next = dirStack.slice(0, -1);
      setDirStack(next);
      setSelectedId(null);
      void readDirectory(next[next.length - 1].handle);
      return;
    }
    if (fallbackRoot && fallbackPath.length > 0) {
      const next = fallbackPath.slice(0, -1);
      setFallbackPath(next);
      setSelectedId(null);
      setEntries(readFallbackDirectoryEntries(fallbackRoot, next));
    }
  };

  const jumpBreadcrumb = (index: number) => {
    if (dirStack.length > 0) {
      const next = dirStack.slice(0, index + 1);
      setDirStack(next);
      setSelectedId(null);
      void readDirectory(next[next.length - 1].handle);
      return;
    }
    if (fallbackRoot) {
      const next = fallbackPath.slice(0, index);
      setFallbackPath(next);
      setSelectedId(null);
      setEntries(readFallbackDirectoryEntries(fallbackRoot, next));
    }
  };

  const importFilesList = async (files: FileList | File[], keepInFolder = false) => {
    const list = Array.from(files);
    if (!list.length) return 0;

    const hasZip = list.some((f) => isZipFile(f));
    const hasBundle = isExternalProjectBundle(list);
    const hasSceneOrRes = list.some((f) => isExternalSceneOrProjectFile(f));
    const isExternalImport = hasZip || hasBundle || (hasSceneOrRes && !list.some((f) => f.name.toLowerCase().endsWith('.over.json')));

    if (isExternalImport) {
      setImporting(true);
      setImportStatus('Preparando importação do projeto…');
      try {
        const result = await runWithImportProgress('Importando projeto', async (report) => {
          report('Lendo pacote e estrutura de pastas…', 5);
          const res = await importExternalProjectFiles(list, {
            onProgress: (msg) => {
              setImportStatus(msg);
              report(msg, 40);
            },
          });
          setImportStatus('Salvando cenas e recursos no projeto…');
          report('Salvando cenas e recursos no projeto…', 65);
          const thumb = placeholderThumbnail(res.project.name, res.project.engineMode);
          await saveProject(res.project, thumb);
          await preserveImportedProjectFiles(res.project.id, res.project, res.preservedFiles, (done, total) => {
            const pct = total > 0 ? 70 + Math.round((done / total) * 28) : 85;
            const msg = `Gravando arquivos (${done}/${total})…`;
            setImportStatus(msg);
            report(msg, pct);
          });
          report('Importação concluída', 100);
          return res;
        });
        await loadProjectsData();
        onProjectsChanged();

        const { stats } = result;
        const parts = [
          `${stats.scenesParsed} cena(s)`,
          `${stats.objectsImported} objeto(s)`,
        ];
        if (stats.modelsImported > 0) parts.push(`${stats.modelsImported} modelo(s) 3D`);
        if (stats.animationsImported > 0) parts.push(`${stats.animationsImported} animação(ões)`);
        if (stats.texturesImported > 0) parts.push(`${stats.texturesImported} textura(s)`);
        if (stats.filesPreserved > 0) parts.push(`${stats.filesPreserved} arquivo(s) preservado(s)`);
        const originLabel = stats.engineDetected ? ` (${stats.engineDetected})` : '';
        onNotify?.(`Projeto "${stats.projectName}"${originLabel} importado: ${parts.join(', ')}.`);

        if (!keepInFolder) {
          if (mode === 'browse') {
            onOpenProject(result.project);
            onClose();
          } else {
            setSection('projects');
          }
        }
        return 1;
      } catch (err: any) {
        onNotify?.(err?.message || 'Não foi possível importar o pacote ou pasta do projeto.');
        return 0;
      } finally {
        setImporting(false);
        setImportStatus(null);
      }
    }

    let imported = 0;
    let lastOpened: Project | null = null;
    for (const file of list) {
      if (file.name.toLowerCase().endsWith('.json')) {
        try {
          const meta = await importProjectFile(file);
          imported++;
          if (imported === 1) {
            lastOpened = await loadProject(meta.id);
          }
        } catch { /* skip invalid json */ }
      }
    }
    if (imported > 0) {
      await loadProjectsData();
      onProjectsChanged();
      onNotify?.(`${imported} projeto(s) importado(s).`);
      if (!keepInFolder) {
        if (list.length === 1 && lastOpened && mode === 'browse') {
          onOpenProject(lastOpened);
          onClose();
        } else {
          setSection('projects');
        }
      }
    } else if (!keepInFolder) {
      onNotify?.('Nenhum arquivo de projeto (.over.json, .json, .zip ou cena compatível) válido encontrado.');
    }
    return imported;
  };

  const collectDroppedFiles = async (dt: DataTransfer): Promise<File[]> => {
    const items = dt.items ? Array.from(dt.items) : [];
    const entryItems = items
      .map((it) => (typeof (it as any).webkitGetAsEntry === 'function' ? (it as any).webkitGetAsEntry() : null))
      .filter(Boolean);

    if (!entryItems.length) {
      return dt.files ? Array.from(dt.files) : [];
    }

    const out: File[] = [];
    const readDirBatch = (reader: any): Promise<any[]> => new Promise((resolve) => {
      try {
        reader.readEntries((batch: any[]) => resolve(batch || []), () => resolve([]));
      } catch {
        resolve([]);
      }
    });

    const walk = async (entry: any, prefix: string) => {
      if (out.length >= 2500 || !entry) return;
      if (entry.isFile) {
        await new Promise<void>((resolve) => {
          entry.file((file: File) => {
            const rel = prefix ? `${prefix}/${file.name}` : file.name;
            try {
              Object.defineProperty(file, 'webkitRelativePath', { value: rel, configurable: true });
            } catch { /* fallback if non-configurable */ }
            out.push(file);
            resolve();
          }, () => resolve());
        });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        while (out.length < 2500) {
          const batch = await readDirBatch(reader);
          if (!batch.length) break;
          for (const child of batch) {
            await walk(child, nextPrefix);
          }
        }
      }
    };

    for (const entry of entryItems) {
      await walk(entry, '');
    }
    return out.length ? out : (dt.files ? Array.from(dt.files) : []);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void (async () => {
      const collected = await collectDroppedFiles(e.dataTransfer);
      if (collected.length) {
        await importFilesList(collected);
      }
    })();
  };

  const openFileEntry = async (entry: FolderEntry) => {
    if (isBlockedBrowserEntry(entry.name)) {
      onNotify?.('Projeto.prism está bloqueado permanentemente pelo sistema e não pode ser acessado.');
      return;
    }
    if (entry.kind === 'directory') {
      enterDirectory(entry);
      return;
    }
    if (!entry.name.toLowerCase().endsWith('.json')) {
      onNotify?.(`Arquivo selecionado: ${entry.name} (${formatBytes(entry.size)})`);
      return;
    }
    try {
      let file: File | null = null;
      if (entry.handle) {
        file = await (entry.handle as FileSystemFileHandle).getFile();
      } else if (entry.fallbackPath) {
        file = sessionFilesRef.current.get(entry.fallbackPath) ?? null;
        if (!file && entry.fallbackText !== undefined) {
          file = new File([entry.fallbackText], entry.name, { type: 'application/json' });
        }
      }
      if (!file) {
        onNotify?.('Selecione a pasta novamente para ler arquivos maiores que 5 MB.');
        return;
      }
      const meta = await importProjectFile(file);
      await loadProjectsData();
      onProjectsChanged();
      const proj = await loadProject(meta.id);
      if (proj) {
        onOpenProject(proj);
        onClose();
      }
    } catch {
      onNotify?.('Arquivo de projeto inválido.');
    }
  };

  const handleOpenSelected = async () => {
    if (mode === 'pickFolder' && section === 'folder' && activeFolderName) {
      onFolderSelected?.(activeFolderName);
      onClose();
      return;
    }
    if (section === 'projects' && selectedId) {
      const proj = await loadProject(selectedId);
      if (proj) {
        onOpenProject(proj);
        onClose();
      }
      return;
    }
    if (section === 'folder' && selectedId) {
      const entry = entries.find((e) => e.name === selectedId);
      if (entry) await openFileEntry(entry);
    }
  };

  const storeFilesIntoFallbackFolder = async (folderName: string, list: File[], appendToCurrent = false) => {
    const nextMap = appendToCurrent ? new Map(sessionFilesRef.current) : new Map<string, File>();
    const existingFiles = appendToCurrent && fallbackRoot ? [...fallbackRoot.files] : [];
    const byPath = new Map<string, FallbackFolderFile>(existingFiles.map((f) => [f.path, f]));

    for (const file of list) {
      const rawRel = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || '').replace(/\\/g, '/');
      let relPath = file.name;
      if (rawRel.includes('/')) {
        relPath = rawRel.split('/').slice(1).join('/') || file.name;
      } else if (fallbackPath.length && appendToCurrent) {
        relPath = `${fallbackPath.join('/')}/${file.name}`;
      }
      nextMap.set(relPath, file);
      let text: string | undefined;
      if (isReadableTextFile(file.name) && file.size <= 5 * 1024 * 1024) {
        try {
          text = await file.text();
        } catch { /* ignore */ }
      }
      byPath.set(relPath, {
        path: relPath,
        name: file.name,
        size: file.size,
        lastModified: file.lastModified || Date.now(),
        text,
      });
    }

    sessionFilesRef.current = nextMap;
    const saved = await saveFallbackStorageFolder(folderName, Array.from(byPath.values()));
    setRootDir(null);
    setDirStack([]);
    setFallbackRoot(saved);
    const nextSubPath = appendToCurrent ? fallbackPath : [];
    if (!appendToCurrent) setFallbackPath([]);
    setEntries(readFallbackDirectoryEntries(saved, nextSubPath));
    setSection('folder');
    onFolderSelected?.(saved.name);
    return saved;
  };

  const handleOsFolderFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const list = Array.from(files);
    const first = list[0] as File & { webkitRelativePath?: string };
    const rel = (first.webkitRelativePath || '').replace(/\\/g, '/');
    const pickedFolder = rel.includes('/') ? rel.split('/')[0] : 'Pasta Local';

    if (isExternalProjectBundle(list)) {
      await importFilesList(list, false);
      if (osFolderRef.current) osFolderRef.current.value = '';
      return;
    }

    const saved = await storeFilesIntoFallbackFolder(pickedFolder, list, false);
    const imported = await importFilesList(list, true);
    if (imported === 0) {
      onNotify?.(`Pasta conectada: ${saved.name} (${list.length} arquivo(s)).`);
    }
    if (osFolderRef.current) osFolderRef.current.value = '';
  };

  const handleAnyFilesPicked = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const list = Array.from(files);
    const targetName = fallbackRoot?.name || 'Pasta Local';
    const saved = await storeFilesIntoFallbackFolder(targetName, list, Boolean(fallbackRoot));
    const imported = await importFilesList(list, true);
    if (imported === 0) {
      onNotify?.(`${list.length} arquivo(s) adicionado(s) em ${saved.name}.`);
    }
    if (osAnyFilesRef.current) osAnyFilesRef.current.value = '';
  };

  const createVirtualLocalFolder = async () => {
    const clean = newLocalFolderName.trim() || 'ProjetosPrism';
    if (fallbackRoot && section === 'folder') {
      const subPrefix = fallbackPath.length ? `${fallbackPath.join('/')}/` : '';
      const markerPath = `${subPrefix}${clean}/${FOLDER_META_MARKER}`;
      const nextFiles = [
        ...fallbackRoot.files.filter((f) => f.path !== markerPath),
        { path: markerPath, name: FOLDER_META_MARKER, size: 0, lastModified: Date.now() },
      ];
      const saved = await saveFallbackStorageFolder(fallbackRoot.name, nextFiles);
      setFallbackRoot(saved);
      setEntries(readFallbackDirectoryEntries(saved, fallbackPath));
      setNewLocalFolderName('');
      setShowCreateLocal(false);
      onNotify?.(`Subpasta criada: ${clean}`);
      return;
    }

    const saved = await saveFallbackStorageFolder(clean, []);
    sessionFilesRef.current.clear();
    setRootDir(null);
    setDirStack([]);
    setFallbackRoot(saved);
    setFallbackPath([]);
    setEntries([]);
    setNewLocalFolderName('');
    setShowCreateLocal(false);
    setSection('folder');
    onFolderSelected?.(saved.name);
    onNotify?.(`Pasta local conectada: ${saved.name}`);
  };

  const disconnectFolder = async () => {
    await clearFallbackStorageFolder();
    sessionFilesRef.current.clear();
    setFallbackRoot(null);
    setFallbackPath([]);
    setRootDir(null);
    setDirStack([]);
    setEntries([]);
    onNotify?.('Pasta local desconectada.');
  };

  const q = search.trim().toLowerCase();

  const visibleProjects = useMemo(
    () => projects.filter((p) => !q || p.name.toLowerCase().includes(q)),
    [projects, q],
  );

  const visibleEntries = useMemo(
    () => entries.filter((e) => !q || e.name.toLowerCase().includes(q)),
    [entries, q],
  );

  const visibleAssets = useMemo(
    () => assets.filter((a) => !q || a.name.toLowerCase().includes(q)),
    [assets, q],
  );

  const folderCrumbs = useMemo(() => {
    if (dirStack.length > 0) return dirStack.map((d) => d.name);
    if (fallbackRoot) return [fallbackRoot.name, ...fallbackPath];
    return [];
  }, [dirStack, fallbackRoot, fallbackPath]);

  const canGoUp = dirStack.length > 1 || (Boolean(fallbackRoot) && fallbackPath.length > 0);

  const selectedLabel = useMemo(() => {
    if (!selectedId) {
      if (mode === 'pickFolder' && activeFolderName) return `Pasta atual: ${activeFolderName}`;
      if (section === 'projects') return `${visibleProjects.length} projeto(s)`;
      if (section === 'folder') return activeFolderName ? `${visibleEntries.length} item(ns) em ${activeFolderName}` : 'Nenhuma pasta conectada';
      if (section === 'library') return `${visibleAssets.length} modelo(s) salvo(s)`;
      return 'Arraste um projeto (.over.json, .zip ou pasta) para importar';
    }
    if (section === 'projects') return projects.find((p) => p.id === selectedId)?.name ?? '';
    if (section === 'folder') return selectedId;
    if (section === 'library') return assets.find((a) => a.id === selectedId)?.name ?? '';
    return '';
  }, [selectedId, mode, activeFolderName, section, visibleProjects.length, visibleEntries.length, visibleAssets.length, projects, assets]);

  if (!open) return null;

  const canConfirm =
    (mode === 'pickFolder' && section === 'folder' && Boolean(activeFolderName))
    || (section === 'projects' && Boolean(selectedId))
    || (section === 'folder' && Boolean(selectedId));

  const primaryLabel = mode === 'pickFolder' && section === 'folder' && !selectedId
    ? 'Selecionar pasta'
    : 'Abrir';

  return (
    <div
      className="ov-fb-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Armazenamento PRISM ENGINE"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`ov-fb-modal${dragging ? ' is-dragging' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragging(false);
        }}
        onDrop={onDrop}
      >
        <input
          ref={osFileRef}
          type="file"
          accept=".json,.over.json,.zip,.tscn,.tres,.escn,.godot,application/json,application/zip"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void importFilesList(e.target.files);
            if (osFileRef.current) osFileRef.current.value = '';
          }}
        />
        <input
          ref={osFolderRef}
          type="file"
          multiple
          hidden
          {...({ webkitdirectory: '', directory: '' } as any)}
          onChange={(e) => void handleOsFolderFiles(e.target.files)}
        />
        <input
          ref={osAnyFilesRef}
          type="file"
          multiple
          accept=".json,.over.json,.glb,.gltf,.obj,.fbx,.stl,.png,.jpg,.jpeg,.webp,.svg"
          hidden
          onChange={(e) => void handleAnyFilesPicked(e.target.files)}
        />

        {/* Top Chrome */}
        <header className="ov-fb-head">
          <div className="ov-fb-title">
            <PrismIcons.HardDrive size={15} aria-hidden="true" />
            <span>Armazenamento PRISM</span>
          </div>

          <div className="ov-fb-nav-actions">
            <button
              type="button"
              className="ov-fb-icon-btn"
              disabled={section !== 'folder' || !canGoUp}
              onClick={goUpDirectory}
              title="Subir pasta"
              aria-label="Subir pasta"
            >
              <PrismIcons.ArrowUp size={14} />
            </button>
            <button
              type="button"
              className="ov-fb-icon-btn"
              disabled={section !== 'folder' || !canGoUp}
              onClick={goUpDirectory}
              title="Voltar"
              aria-label="Voltar"
            >
              <PrismIcons.ArrowLeft size={14} />
            </button>
          </div>

          <div className="ov-fb-breadcrumb" aria-label="Caminho atual">
            <span className="ov-fb-crumb-root">PRISM</span>
            <PrismIcons.ChevronRight size={12} />
            {section === 'projects' && <span className="ov-fb-crumb active">Projetos Salvos</span>}
            {section === 'library' && <span className="ov-fb-crumb active">Assets Importados</span>}
            {section === 'import' && <span className="ov-fb-crumb active">Importar</span>}
            {section === 'folder' && (
              folderCrumbs.length > 0 ? (
                folderCrumbs.map((crumbName, idx) => (
                  <span key={`${crumbName}-${idx}`} className="ov-fb-crumb-pair">
                    <button
                      type="button"
                      className={`ov-fb-crumb${idx === folderCrumbs.length - 1 ? ' active' : ''}`}
                      onClick={() => jumpBreadcrumb(idx)}
                    >
                      {crumbName}
                    </button>
                    {idx < folderCrumbs.length - 1 && <PrismIcons.ChevronRight size={12} />}
                  </span>
                ))
              ) : (
                <span className="ov-fb-crumb active">Pasta Local</span>
              )
            )}
          </div>

          <div className="ov-fb-search">
            <PrismIcons.Search size={13} />
            <input
              type="text"
              placeholder="Filtrar arquivos..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="ov-fb-view-toggle" role="group" aria-label="Modo de exibição">
            <button
              type="button"
              className={viewMode === 'grid' ? 'active' : ''}
              onClick={() => setViewMode('grid')}
              title="Visualização em grade"
              aria-label="Visualização em grade"
            >
              <PrismIcons.LayoutCells size={13} />
            </button>
            <button
              type="button"
              className={viewMode === 'list' ? 'active' : ''}
              onClick={() => setViewMode('list')}
              title="Visualização em lista"
              aria-label="Visualização em lista"
            >
              <PrismIcons.LayoutList size={13} />
            </button>
          </div>

          <button type="button" className="ov-fb-icon-btn" onClick={onClose} aria-label="Fechar navegador">
            <PrismIcons.Xmark size={16} />
          </button>
        </header>

        {/* Dual-pane Body */}
        <div className="ov-fb-body">
          <aside className="ov-fb-sidebar" aria-label="Locais">
            <div className="ov-fb-side-group">
              <span className="ov-fb-side-label">Locais</span>
              <button
                type="button"
                className={section === 'projects' ? 'active' : ''}
                onClick={() => switchSection('projects')}
              >
                <PrismIcons.Layers size={14} />
                <span>Projetos Salvos</span>
                <em className="ov-fb-count">{projects.length}</em>
              </button>
              <button
                type="button"
                className={section === 'folder' ? 'active' : ''}
                onClick={() => switchSection('folder')}
              >
                <span className="ov-fb-folder-emoji" aria-hidden="true"><EditorIcon name="Folder" size={14} /></span>
                <span>{connectedRootName || 'Pasta Local'}</span>
              </button>
              <button
                type="button"
                className={section === 'library' ? 'active' : ''}
                onClick={() => switchSection('library')}
              >
                <PrismIcons.Box size={14} />
                <span>Assets Importados</span>
                <em className="ov-fb-count">{assets.length}</em>
              </button>
              <button
                type="button"
                className={section === 'import' ? 'active' : ''}
                onClick={() => switchSection('import')}
              >
                <PrismIcons.Upload size={14} />
                <span>Importar Arquivo</span>
              </button>
            </div>

            <div className="ov-fb-side-foot">
              <button type="button" className="btn small" onClick={() => void connectFolder()}>
                <span className="ov-fb-folder-emoji" aria-hidden="true"><EditorIcon name="Folder" size={14} /></span>
                <span>{hasConnectedFolder ? 'Trocar pasta' : 'Conectar pasta'}</span>
              </button>
              {fallbackRoot && (
                <button
                  type="button"
                  className="btn ghost small"
                  style={{ marginTop: 6 }}
                  onClick={() => void disconnectFolder()}
                >
                  <span>Desconectar</span>
                </button>
              )}
            </div>
          </aside>

          <section className="ov-fb-main">
            {loading ? (
              <div className="ov-fb-empty">
                <div className="loading-bar" style={{ maxWidth: 220 }} />
              </div>
            ) : section === 'projects' ? (
              visibleProjects.length === 0 ? (
                <div className="ov-fb-empty">
                  <span className="ov-fb-folder-emoji lg" aria-hidden="true"><EditorIcon name="Folder" size={28} /></span>
                  <b>Nenhum projeto encontrado</b>
                  <span>Crie um novo projeto ou importe um arquivo .over.json.</span>
                </div>
              ) : viewMode === 'grid' ? (
                <div className="ov-fb-grid">
                  {visibleProjects.map((p) => {
                    const selected = selectedId === p.id;
                    return (
                      <div
                        key={p.id}
                        className={`ov-fb-card${selected ? ' selected' : ''}`}
                        onClick={() => setSelectedId(p.id)}
                        onDoubleClick={async () => {
                          const proj = await loadProject(p.id);
                          if (proj) { onOpenProject(proj); onClose(); }
                        }}
                      >
                        <div className="ov-fb-card-thumb">
                          <img src={p.thumbnail || placeholderThumbnail(p.name, p.engineMode)} alt="" />
                        </div>
                        <div className="ov-fb-card-meta">
                          <b>{p.name}</b>
                          <span>{p.engineMode === '2d' ? '2D' : '3D'} · {p.objectCount} obj. · {formatTime(p.updatedAt)}</span>
                        </div>
                        <div className="ov-fb-card-actions" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            title="Duplicar"
                            onClick={async () => {
                              await duplicateProject(p.id);
                              await loadProjectsData();
                              onProjectsChanged();
                              onNotify?.('Projeto duplicado.');
                            }}
                          >
                            <PrismIcons.Copy size={12} />
                          </button>
                          <button
                            type="button"
                            title="Exportar"
                            onClick={async () => {
                              const full = await loadProject(p.id);
                              if (full) exportProjectFile(full);
                            }}
                          >
                            <PrismIcons.Download size={12} />
                          </button>
                          <button
                            type="button"
                            title="Excluir"
                            onClick={async () => {
                              await deleteProject(p.id);
                              if (selectedId === p.id) setSelectedId(null);
                              await loadProjectsData();
                              onProjectsChanged();
                              onNotify?.('Projeto excluído.');
                            }}
                          >
                            <PrismIcons.Trash size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="ov-fb-list">
                  <div className="ov-fb-list-head">
                    <span>Nome</span>
                    <span>Modo</span>
                    <span>Objetos</span>
                    <span>Atualizado</span>
                    <span />
                  </div>
                  {visibleProjects.map((p) => (
                    <div
                      key={p.id}
                      className={`ov-fb-row${selectedId === p.id ? ' selected' : ''}`}
                      onClick={() => setSelectedId(p.id)}
                      onDoubleClick={async () => {
                        const proj = await loadProject(p.id);
                        if (proj) { onOpenProject(proj); onClose(); }
                      }}
                    >
                      <span className="ov-fb-row-name"><PrismIcons.Layers size={13} /> {p.name}</span>
                      <span className="ov-fb-mono">{(p.engineMode ?? '3d').toUpperCase()}</span>
                      <span className="ov-fb-mono">{p.objectCount}</span>
                      <span className="ov-fb-mono">{formatTime(p.updatedAt)}</span>
                      <span className="ov-fb-row-acts" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          title="Exportar"
                          onClick={async () => {
                            const full = await loadProject(p.id);
                            if (full) exportProjectFile(full);
                          }}
                        >
                          <PrismIcons.Download size={12} />
                        </button>
                        <button
                          type="button"
                          title="Excluir"
                          onClick={async () => {
                            await deleteProject(p.id);
                            if (selectedId === p.id) setSelectedId(null);
                            await loadProjectsData();
                            onProjectsChanged();
                          }}
                        >
                          <PrismIcons.Trash size={12} />
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              )
            ) : section === 'folder' ? (
              !hasConnectedFolder ? (
                <div className="ov-fb-empty">
                  <span className="ov-fb-folder-emoji lg" aria-hidden="true"><EditorIcon name="Folder" size={28} /></span>
                  <b>Nenhuma pasta local conectada</b>
                  <span>Conecte uma pasta do seu dispositivo ou crie uma pasta local da PRISM ENGINE para organizar e abrir seus projetos.</span>
                  <div className="ov-fb-empty-actions">
                    <button type="button" className="btn primary small" onClick={() => void connectFolder()}>
                      <span className="ov-fb-folder-emoji" aria-hidden="true"><EditorIcon name="Folder" size={14} /></span> Conectar pasta
                    </button>
                    <button type="button" className="btn small" onClick={() => setShowCreateLocal((v) => !v)}>
                      <PrismIcons.FolderPlus size={13} /> Criar pasta local
                    </button>
                    <button type="button" className="btn small" onClick={() => osAnyFilesRef.current?.click()}>
                      <PrismIcons.Upload size={13} /> Selecionar arquivos
                    </button>
                  </div>
                  {showCreateLocal && (
                    <form
                      className="ov-fb-inline-create"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void createVirtualLocalFolder();
                      }}
                    >
                      <input
                        autoFocus
                        type="text"
                        placeholder="Nome da pasta (ex: ProjetosPrism)"
                        value={newLocalFolderName}
                        onChange={(e) => setNewLocalFolderName(e.target.value)}
                      />
                      <button type="submit" className="btn primary small">Conectar</button>
                    </form>
                  )}
                </div>
              ) : dirError ? (
                <div className="ov-fb-empty">
                  <span className="ov-fb-folder-emoji lg" aria-hidden="true"><EditorIcon name="Folder" size={28} /></span>
                  <b>Acesso pendente</b>
                  <span>{dirError}</span>
                  <div className="ov-fb-empty-actions">
                    <button type="button" className="btn primary small" onClick={() => activeDir && void readDirectory(activeDir.handle)}>
                      Autorizar leitura
                    </button>
                    <button type="button" className="btn small" onClick={() => osFolderRef.current?.click()}>
                      Escolher via dispositivo
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {fallbackRoot && (
                    <div className="ov-fb-folder-bar">
                      <span className="ov-fb-folder-bar-label">
                        <span className="ov-fb-folder-emoji" aria-hidden="true"><EditorIcon name="Folder" size={14} /></span> {activeFolderName}
                      </span>
                      <div className="ov-fb-folder-bar-actions">
                        <button type="button" className="btn tiny" onClick={() => setShowCreateLocal((v) => !v)}>
                          <PrismIcons.FolderPlus size={12} /> Nova subpasta
                        </button>
                        <button type="button" className="btn tiny" onClick={() => osAnyFilesRef.current?.click()}>
                          <PrismIcons.Upload size={12} /> Adicionar arquivos
                        </button>
                      </div>
                    </div>
                  )}
                  {showCreateLocal && fallbackRoot && (
                    <form
                      className="ov-fb-inline-create"
                      style={{ marginBottom: 12 }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        void createVirtualLocalFolder();
                      }}
                    >
                      <input
                        autoFocus
                        type="text"
                        placeholder="Nome da subpasta"
                        value={newLocalFolderName}
                        onChange={(e) => setNewLocalFolderName(e.target.value)}
                      />
                      <button type="submit" className="btn primary small">Criar</button>
                      <button type="button" className="btn ghost small" onClick={() => setShowCreateLocal(false)}>Cancelar</button>
                    </form>
                  )}
                  {visibleEntries.length === 0 ? (
                    <div className="ov-fb-empty">
                      <span className="ov-fb-folder-emoji lg" aria-hidden="true"><EditorIcon name="Folder" size={28} /></span>
                      <b>Pasta vazia</b>
                      <span>Adicione arquivos .over.json, modelos 3D ou imagens nesta pasta local.</span>
                      {fallbackRoot && (
                        <div className="ov-fb-empty-actions">
                          <button type="button" className="btn primary small" onClick={() => osAnyFilesRef.current?.click()}>
                            <PrismIcons.Upload size={13} /> Adicionar arquivos
                          </button>
                        </div>
                      )}
                    </div>
                  ) : viewMode === 'grid' ? (
                    <div className="ov-fb-grid">
                      {visibleEntries.map((entry) => {
                        const Icon = fileIcon(entry.name);
                        return (
                          <div
                            key={entry.name}
                            className={`ov-fb-card is-entry${selectedId === entry.name ? ' selected' : ''}`}
                            onClick={() => setSelectedId(entry.name)}
                            onDoubleClick={() => void openFileEntry(entry)}
                          >
                            <div className="ov-fb-entry-icon">
                              {entry.kind === 'directory' ? (
                                <span className="ov-fb-folder-emoji lg" aria-hidden="true"><EditorIcon name="Folder" size={28} /></span>
                              ) : (
                                <Icon size={28} />
                              )}
                            </div>
                            <div className="ov-fb-card-meta">
                              <b>{entry.name}</b>
                              <span>{entry.kind === 'directory' ? 'Pasta' : formatBytes(entry.size)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="ov-fb-list">
                      <div className="ov-fb-list-head is-folder">
                        <span>Nome</span>
                        <span>Tipo</span>
                        <span>Tamanho</span>
                        <span>Modificado</span>
                      </div>
                      {visibleEntries.map((entry) => {
                        const Icon = fileIcon(entry.name);
                        return (
                          <div
                            key={entry.name}
                            className={`ov-fb-row is-folder${selectedId === entry.name ? ' selected' : ''}`}
                            onClick={() => setSelectedId(entry.name)}
                            onDoubleClick={() => void openFileEntry(entry)}
                          >
                            <span className="ov-fb-row-name">
                              {entry.kind === 'directory' ? (
                                <span className="ov-fb-folder-emoji" aria-hidden="true"><EditorIcon name="Folder" size={14} /></span>
                              ) : (
                                <Icon size={14} />
                              )}
                              {entry.name}
                            </span>
                            <span className="ov-fb-mono">{entry.kind === 'directory' ? 'Pasta' : 'Arquivo'}</span>
                            <span className="ov-fb-mono">{entry.kind === 'directory' ? '—' : formatBytes(entry.size)}</span>
                            <span className="ov-fb-mono">{entry.lastModified ? formatTime(entry.lastModified) : '—'}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )
            ) : section === 'library' ? (
              visibleAssets.length === 0 ? (
                <div className="ov-fb-empty">
                  <PrismIcons.Box size={28} />
                  <b>Nenhum asset importado</b>
                  <span>Salve ou importe assets pela PRISM Asset Store para reutilizá-los em qualquer projeto.</span>
                </div>
              ) : (
                <div className="ov-fb-grid">
                  {visibleAssets.map((item) => (
                    <div
                      key={item.id}
                      className={`ov-fb-card${selectedId === item.id ? ' selected' : ''}`}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <div className="ov-fb-card-thumb">
                        {item.thumbnail ? (
                          <img src={item.thumbnail} alt="" />
                        ) : (
                          <div className="ov-fb-entry-icon"><PrismIcons.Cube size={26} /></div>
                        )}
                      </div>
                      <div className="ov-fb-card-meta">
                        <b>{item.name}</b>
                        <span>{item.objects.length} objeto(s) · {formatTime(item.createdAt)}</span>
                      </div>
                      <div className="ov-fb-card-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          title="Excluir da biblioteca"
                          onClick={async () => {
                            await deleteCustomAsset(item.id);
                            if (selectedId === item.id) setSelectedId(null);
                            await loadLibraryData();
                            onNotify?.('Item removido da biblioteca.');
                          }}
                        >
                          <PrismIcons.Trash size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="ov-fb-dropzone">
                <PrismIcons.Upload size={30} />
                <b>{importing ? 'Importando projeto…' : 'Arraste arquivos ou pacotes de projeto aqui'}</b>
                <span>
                  {importing
                    ? (importStatus || 'Processando cenas, modelos e recursos…')
                    : 'Suporta projetos .over.json, .json, pacotes .zip ou pastas com cenas e recursos compatíveis.'}
                </span>
                {importing ? (
                  <div className="loading-bar" style={{ maxWidth: 260, marginTop: 8 }} />
                ) : (
                  <div className="ov-fb-empty-actions">
                    <button type="button" className="btn primary small" onClick={() => osFileRef.current?.click()}>
                      <PrismIcons.Upload size={13} /> Selecionar arquivo ou .zip
                    </button>
                    <button type="button" className="btn small" onClick={() => osFolderRef.current?.click()}>
                      <span className="ov-fb-folder-emoji" aria-hidden="true"><EditorIcon name="Folder" size={14} /></span> Importar pasta do projeto
                    </button>
                  </div>
                )}
              </div>
            )}

            {dragging && (
              <div className="ov-fb-drag-overlay">
                <PrismIcons.Upload size={26} />
                <span>Solte para importar</span>
              </div>
            )}
          </section>
        </div>

        {/* Footer Status Bar */}
        <footer className="ov-fb-foot">
          <span className="ov-fb-foot-info">{selectedLabel}</span>
          <div className="ov-fb-foot-actions">
            <button type="button" className="btn ghost small" onClick={onClose}>Cancelar</button>
            <button
              type="button"
              className="btn primary small"
              disabled={!canConfirm}
              onClick={() => void handleOpenSelected()}
            >
              {primaryLabel}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
