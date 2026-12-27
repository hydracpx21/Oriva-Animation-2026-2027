import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ArrowLeft, ArrowUp, Box, ChevronRight, Copy, Download, FileCode, FileImage,
  FileJson, FileText, Folder, FolderOpen, FolderPlus, Grid2x2, HardDrive, Layers,
  List, Package, Search, Trash2, Upload, X,
} from 'lucide-react';
import type { AssetLibraryItem, Project, ProjectMeta } from '../../types';
import { formatTime } from '../../lib/utils';
import {
  chooseStorageFolder, deleteProject, duplicateProject, exportProjectFile,
  getStorageFolder, importProjectFile, listProjects, loadProject,
  placeholderThumbnail, supportsFolderPicker, syncFolderProjects,
} from '../../storage/projectStorage';
import { deleteCustomAsset, listCustomAssets } from '../../storage/assetLibraryStorage';

export type BrowserSection = 'projects' | 'folder' | 'library' | 'import';

interface FolderEntry {
  name: string;
  kind: 'directory' | 'file';
  size?: number;
  lastModified?: number;
  handle: FileSystemDirectoryHandle | FileSystemFileHandle;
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
  const lower = name.toLowerCase();
  if (lower.endsWith('.over.json') || lower.endsWith('.json')) return FileJson;
  if (/\.(png|jpg|jpeg|webp|svg)$/.test(lower)) return FileImage;
  if (/\.(glb|gltf|obj|fbx|stl)$/.test(lower)) return Box;
  if (/\.(ts|tsx|js|jsx|glsl|wgsl|md|txt)$/.test(lower)) return FileCode;
  return FileText;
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
  const [entries, setEntries] = useState<FolderEntry[]>([]);
  const [dirError, setDirError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const osFileRef = useRef<HTMLInputElement>(null);
  const osFolderRef = useRef<HTMLInputElement>(null);

  const activeDir = dirStack.length ? dirStack[dirStack.length - 1] : null;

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
    void (async () => {
      setLoading(true);
      try {
        await Promise.all([loadProjectsData(), loadLibraryData()]);
        const handle = await getStorageFolder();
        setRootDir(handle);
        if (handle) {
          setDirStack([{ name: handle.name, handle }]);
          if (initialSection === 'folder') {
            await readDirectory(handle);
          }
        } else {
          setDirStack([]);
          setEntries([]);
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
    if (next === 'folder' && activeDir) {
      void readDirectory(activeDir.handle);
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
    const dirHandle = entry.handle as FileSystemDirectoryHandle;
    setDirStack((prev) => {
      const top = prev[prev.length - 1];
      if (top && top.name === entry.name && top.handle === dirHandle) return prev;
      return [...prev, { name: entry.name, handle: dirHandle }];
    });
    setSelectedId(null);
    void readDirectory(dirHandle);
  };

  const goUpDirectory = () => {
    if (dirStack.length <= 1) return;
    const next = dirStack.slice(0, -1);
    setDirStack(next);
    setSelectedId(null);
    void readDirectory(next[next.length - 1].handle);
  };

  const jumpBreadcrumb = (index: number) => {
    const next = dirStack.slice(0, index + 1);
    setDirStack(next);
    setSelectedId(null);
    void readDirectory(next[next.length - 1].handle);
  };

  const importFilesList = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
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
      if (list.length === 1 && lastOpened && mode === 'browse') {
        onOpenProject(lastOpened);
        onClose();
      } else {
        setSection('projects');
      }
    } else {
      onNotify?.('Nenhum arquivo de projeto (.over.json ou .json) válido encontrado.');
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) {
      void importFilesList(e.dataTransfer.files);
    }
  };

  const openFileEntry = async (entry: FolderEntry) => {
    if (entry.kind === 'directory') {
      enterDirectory(entry);
      return;
    }
    if (!entry.name.toLowerCase().endsWith('.json')) {
      onNotify?.(`Formato visualizado: ${entry.name}`);
      return;
    }
    try {
      const file = await (entry.handle as FileSystemFileHandle).getFile();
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
    if (mode === 'pickFolder' && section === 'folder' && activeDir) {
      onFolderSelected?.(activeDir.name);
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

  const handleOsFolderFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const first = files[0] as File & { webkitRelativePath?: string };
    const rel = first.webkitRelativePath || '';
    const pickedFolder = rel.includes('/') ? rel.split('/')[0] : '';
    if (pickedFolder) {
      onFolderSelected?.(pickedFolder);
    }
    await importFilesList(files);
    if (osFolderRef.current) osFolderRef.current.value = '';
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

  const selectedLabel = useMemo(() => {
    if (!selectedId) {
      if (mode === 'pickFolder' && activeDir) return `Pasta atual: ${activeDir.name}`;
      if (section === 'projects') return `${visibleProjects.length} projeto(s)`;
      if (section === 'folder') return activeDir ? `${visibleEntries.length} item(ns) em ${activeDir.name}` : 'Nenhuma pasta conectada';
      if (section === 'library') return `${visibleAssets.length} modelo(s) salvo(s)`;
      return 'Arraste um arquivo .over.json para importar';
    }
    if (section === 'projects') return projects.find((p) => p.id === selectedId)?.name ?? '';
    if (section === 'folder') return selectedId;
    if (section === 'library') return assets.find((a) => a.id === selectedId)?.name ?? '';
    return '';
  }, [selectedId, mode, activeDir, section, visibleProjects.length, visibleEntries.length, visibleAssets.length, projects, assets]);

  if (!open) return null;

  const canConfirm =
    (mode === 'pickFolder' && section === 'folder' && Boolean(activeDir))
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
      aria-label="Navegador de Arquivos Orvia"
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
          accept=".json,.over.json,application/json"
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

        {/* Top Chrome */}
        <header className="ov-fb-head">
          <div className="ov-fb-title">
            <FolderOpen size={16} />
            <span>Navegador Orvia</span>
          </div>

          <div className="ov-fb-nav-actions">
            <button
              type="button"
              className="ov-fb-icon-btn"
              disabled={section !== 'folder' || dirStack.length <= 1}
              onClick={goUpDirectory}
              title="Subir pasta"
              aria-label="Subir pasta"
            >
              <ArrowUp size={14} />
            </button>
            <button
              type="button"
              className="ov-fb-icon-btn"
              disabled={section !== 'folder' || dirStack.length <= 1}
              onClick={goUpDirectory}
              title="Voltar"
              aria-label="Voltar"
            >
              <ArrowLeft size={14} />
            </button>
          </div>

          <div className="ov-fb-breadcrumb" aria-label="Caminho atual">
            <span className="ov-fb-crumb-root">Orvia</span>
            <ChevronRight size={12} />
            {section === 'projects' && <span className="ov-fb-crumb active">Projetos Salvos</span>}
            {section === 'library' && <span className="ov-fb-crumb active">Biblioteca 3D</span>}
            {section === 'import' && <span className="ov-fb-crumb active">Importar</span>}
            {section === 'folder' && (
              dirStack.length > 0 ? (
                dirStack.map((item, idx) => (
                  <span key={`${item.name}-${idx}`} className="ov-fb-crumb-pair">
                    <button
                      type="button"
                      className={`ov-fb-crumb${idx === dirStack.length - 1 ? ' active' : ''}`}
                      onClick={() => jumpBreadcrumb(idx)}
                    >
                      {item.name}
                    </button>
                    {idx < dirStack.length - 1 && <ChevronRight size={12} />}
                  </span>
                ))
              ) : (
                <span className="ov-fb-crumb active">Pasta Local</span>
              )
            )}
          </div>

          <div className="ov-fb-search">
            <Search size={13} />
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
              <Grid2x2 size={13} />
            </button>
            <button
              type="button"
              className={viewMode === 'list' ? 'active' : ''}
              onClick={() => setViewMode('list')}
              title="Visualização em lista"
              aria-label="Visualização em lista"
            >
              <List size={13} />
            </button>
          </div>

          <button type="button" className="ov-fb-icon-btn" onClick={onClose} aria-label="Fechar navegador">
            <X size={16} />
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
                <Layers size={14} />
                <span>Projetos Salvos</span>
                <em className="ov-fb-count">{projects.length}</em>
              </button>
              <button
                type="button"
                className={section === 'folder' ? 'active' : ''}
                onClick={() => switchSection('folder')}
              >
                <HardDrive size={14} />
                <span>{rootDir ? rootDir.name : 'Pasta Local'}</span>
              </button>
              <button
                type="button"
                className={section === 'library' ? 'active' : ''}
                onClick={() => switchSection('library')}
              >
                <Package size={14} />
                <span>Biblioteca 3D</span>
                <em className="ov-fb-count">{assets.length}</em>
              </button>
              <button
                type="button"
                className={section === 'import' ? 'active' : ''}
                onClick={() => switchSection('import')}
              >
                <Upload size={14} />
                <span>Importar Arquivo</span>
              </button>
            </div>

            <div className="ov-fb-side-foot">
              <button type="button" className="btn small" onClick={() => void connectFolder()}>
                <FolderPlus size={13} />
                <span>{rootDir ? 'Trocar pasta' : 'Conectar pasta'}</span>
              </button>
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
                  <Folder size={28} strokeWidth={1.4} />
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
                            <Copy size={12} />
                          </button>
                          <button
                            type="button"
                            title="Exportar"
                            onClick={async () => {
                              const full = await loadProject(p.id);
                              if (full) exportProjectFile(full);
                            }}
                          >
                            <Download size={12} />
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
                            <Trash2 size={12} />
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
                      <span className="ov-fb-row-name"><Layers size={13} /> {p.name}</span>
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
                          <Download size={12} />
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
                          <Trash2 size={12} />
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              )
            ) : section === 'folder' ? (
              !rootDir ? (
                <div className="ov-fb-empty">
                  <HardDrive size={30} strokeWidth={1.4} />
                  <b>Nenhuma pasta local conectada</b>
                  <span>Conecte uma pasta do seu computador para navegar, sincronizar e abrir projetos diretamente no Orvia.</span>
                  <div className="ov-fb-empty-actions">
                    <button type="button" className="btn primary small" onClick={() => void connectFolder()}>
                      <FolderPlus size={13} /> Conectar pasta
                    </button>
                    <button type="button" className="btn small" onClick={() => osFileRef.current?.click()}>
                      <Upload size={13} /> Selecionar arquivo
                    </button>
                  </div>
                </div>
              ) : dirError ? (
                <div className="ov-fb-empty">
                  <HardDrive size={28} strokeWidth={1.4} />
                  <b>Acesso pendente</b>
                  <span>{dirError}</span>
                  <button type="button" className="btn primary small" onClick={() => activeDir && void readDirectory(activeDir.handle)}>
                    Autorizar leitura
                  </button>
                </div>
              ) : visibleEntries.length === 0 ? (
                <div className="ov-fb-empty">
                  <Folder size={28} strokeWidth={1.4} />
                  <b>Pasta vazia</b>
                  <span>Salve um projeto aqui ou arraste arquivos .over.json para esta janela.</span>
                </div>
              ) : viewMode === 'grid' ? (
                <div className="ov-fb-grid">
                  {visibleEntries.map((entry) => {
                    const Icon = entry.kind === 'directory' ? Folder : fileIcon(entry.name);
                    return (
                      <div
                        key={entry.name}
                        className={`ov-fb-card is-entry${selectedId === entry.name ? ' selected' : ''}`}
                        onClick={() => setSelectedId(entry.name)}
                        onDoubleClick={() => void openFileEntry(entry)}
                      >
                        <div className="ov-fb-entry-icon">
                          <Icon size={28} strokeWidth={1.5} />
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
                    const Icon = entry.kind === 'directory' ? Folder : fileIcon(entry.name);
                    return (
                      <div
                        key={entry.name}
                        className={`ov-fb-row is-folder${selectedId === entry.name ? ' selected' : ''}`}
                        onClick={() => setSelectedId(entry.name)}
                        onDoubleClick={() => void openFileEntry(entry)}
                      >
                        <span className="ov-fb-row-name"><Icon size={14} /> {entry.name}</span>
                        <span className="ov-fb-mono">{entry.kind === 'directory' ? 'Pasta' : 'Arquivo'}</span>
                        <span className="ov-fb-mono">{entry.kind === 'directory' ? '—' : formatBytes(entry.size)}</span>
                        <span className="ov-fb-mono">{entry.lastModified ? formatTime(entry.lastModified) : '—'}</span>
                      </div>
                    );
                  })}
                </div>
              )
            ) : section === 'library' ? (
              visibleAssets.length === 0 ? (
                <div className="ov-fb-empty">
                  <Package size={28} strokeWidth={1.4} />
                  <b>Biblioteca 3D vazia</b>
                  <span>Salve modelos e conjuntos a partir do editor para reutilizá-los em qualquer projeto.</span>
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
                          <div className="ov-fb-entry-icon"><Box size={26} /></div>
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
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="ov-fb-dropzone">
                <Upload size={30} strokeWidth={1.4} />
                <b>Arraste arquivos de projeto aqui</b>
                <span>Suporta arquivos .over.json e .json exportados pelo Orvia Animation.</span>
                <div className="ov-fb-empty-actions">
                  <button type="button" className="btn primary small" onClick={() => osFileRef.current?.click()}>
                    <Upload size={13} /> Selecionar arquivo do dispositivo
                  </button>
                  <button type="button" className="btn small" onClick={() => osFolderRef.current?.click()}>
                    <FolderOpen size={13} /> Ler pasta do dispositivo
                  </button>
                </div>
              </div>
            )}

            {dragging && (
              <div className="ov-fb-drag-overlay">
                <Upload size={26} />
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
