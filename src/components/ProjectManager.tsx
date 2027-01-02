import { useEffect, useRef, useState } from 'react';

import { PrismIcons } from './ui/PrismIcons';
import type { Project, ProjectMeta, RenderSettings } from '../types';
import { createEmptyProject, formatTime, safeFileName } from '../lib/utils';
import { createCheckerGroundObject } from '../engine/geometry/checkerGround';
import {
  deleteProject, duplicateProject, exportProjectFile, getStorageFolderName,
  listProjects, loadProject, placeholderThumbnail, processHdProjectImage, saveProject,
  syncAllProjectsNow, syncFolderProjects, updateProjectAppearance,
} from '../storage/projectStorage';
import { recoverDiskProjects } from '../storage/orviaFsClient';
import { useSyncStore } from '../storage/syncStore';
import { useAuthStore } from '../store/authStore';
import { Brand } from './ui/Brand';
import { SupportOrviaPage } from './SupportOrviaPage';
import { OrviaFileBrowser, type BrowserSection } from './ui/OrviaFileBrowser';
import { PrismAssetStore } from './studio/PrismAssetStore';
import { QuickSettingsPanel } from './QuickSettingsPanel';
import { useT } from '../i18n/useT';
import { Modal, SelectField, TextField, Toast, useToast } from './ui/controls';

const KAIROS_PROJECT_ID = 'prj_kairos_eclipse_24m';
const KAIROS_SEED_KEY = 'prism:seeded_kairos_v1';

interface ProjectManagerProps {
  onOpenProject: (project: Project, origin?: DOMRect | null) => void;
  onCloseApp: () => void;
  onLogout?: () => void;
}

function cardRect(element?: HTMLElement | null): DOMRect | null {
  return element?.closest('.pm-card')?.getBoundingClientRect() ?? null;
}

export function ProjectManager({ onOpenProject, onCloseApp, onLogout }: ProjectManagerProps) {
  const t = useT();
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'recent' | 'name'>('recent');
  const [modeFilter, setModeFilter] = useState<'all' | '3d' | '2d'>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem('prism:pm_view') === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const [showNew, setShowNew] = useState(false);
  const [showStore, setShowStore] = useState(false);
  const [showSupport, setShowSupport] = useState(false);
  const [confirmDel, setConfirmDel] = useState<ProjectMeta | null>(null);
  const [renaming, setRenaming] = useState<ProjectMeta | null>(null);
  const [renameText, setRenameText] = useState('');
  const [editCover, setEditCover] = useState<string | null>(null);
  const [editIcon, setEditIcon] = useState<string | null>(null);
  const [editCoverDirty, setEditCoverDirty] = useState(false);
  const [editIconDirty, setEditIconDirty] = useState(false);
  const [editMediaBusy, setEditMediaBusy] = useState<'cover' | 'icon' | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const iconInputRef = useRef<HTMLInputElement>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [rendererQuality, setRendererQuality] = useState<RenderSettings['quality']>('boa');
  const [projectMode, setProjectMode] = useState<'3d' | '2d'>('3d');
  const [createFolderToggle, setCreateFolderToggle] = useState(true);
  const [vcs, setVcs] = useState<'git' | 'none'>('git');
  const [creating, setCreating] = useState(false);
  const [folderMsg, setFolderMsg] = useState<string | null>(null);
  const [localFallbackLabel, setLocalFallbackLabel] = useState<string | null>(null);
  const [browserState, setBrowserState] = useState<{ open: boolean; section: BrowserSection; mode: 'browse' | 'pickFolder' }>({
    open: false, section: 'projects', mode: 'browse',
  });
  const { message, show } = useToast();

  const openBrowser = (section: BrowserSection, mode: 'browse' | 'pickFolder' = 'browse') => {
    setBrowserState({ open: true, section, mode });
  };

  const user = useAuthStore((s) => s.user);
  const syncStatus = useSyncStore((s) => s.status);
  const pendingCount = useSyncStore((s) => s.pendingIds.length);
  const autoSync = useSyncStore((s) => s.autoSync);
  const [rescanning, setRescanning] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const refresh = async () => {
    const list = await listProjects();
    setProjects(list);
    setLoading(false);
  };

  const handleSyncNow = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await syncAllProjectsNow();
      setProjects(res.projects);
      setLoading(false);
      if (res.ok) {
        if (res.pushed > 0) {
          show(`Sincronizado: ${res.pushed} projeto(s) pendente(s) enviado(s) para a conta.`);
        } else {
          show(`${res.projects.length} projeto(s) sincronizado(s) com sua conta.`);
        }
      } else if (res.error) {
        show(res.error);
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleRescan = async () => {
    if (rescanning) return;
    setRescanning(true);
    try {
      const res = await recoverDiskProjects();
      await refresh();
      if (res.recoveredCount > 0) {
        show(`${res.projects.length} projeto(s) encontrado(s) na conta (${res.recoveredCount} recuperado(s)).`);
      } else {
        show(`${res.projects.length} projeto(s) sincronizado(s) com sua conta.`);
      }
    } catch (err) {
      show(err instanceof Error ? err.message : 'Falha ao reescanear projetos na conta.');
    } finally {
      setRescanning(false);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const existing = await loadProject(KAIROS_PROJECT_ID);
        if (existing) await deleteProject(KAIROS_PROJECT_ID);
        localStorage.removeItem(KAIROS_SEED_KEY);
        localStorage.removeItem('orvia:seeded_kairos_v1');
      } catch { /* ignore storage restrictions */ }
      if (!active) return;
      if (user?.id && autoSync) {
        const res = await syncAllProjectsNow();
        if (active) {
          setProjects(res.projects);
          setLoading(false);
        }
      } else if (active) {
        await refresh();
      }
      const f = await getStorageFolderName();
      if (!active) return;
      setFolder(f);
      if (f) {
        try { await syncFolderProjects(); if (active) await refresh(); } catch { /* ignore */ }
      }
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !autoSync) return;
    const triggerSync = () => {
      void syncAllProjectsNow().then((res) => {
        setProjects(res.projects);
        setLoading(false);
      });
    };
    window.addEventListener('online', triggerSync);
    window.addEventListener('focus', triggerSync);
    return () => {
      window.removeEventListener('online', triggerSync);
      window.removeEventListener('focus', triggerSync);
    };
  }, [user?.id, autoSync]);

  useEffect(() => {
    if (showNew) {
      setName('Novo Projeto');
      setRendererQuality('boa');
      setProjectMode('3d');
      setCreateFolderToggle(true);
      setVcs('git');
      setFolderMsg(null);
    }
  }, [showNew]);

  useEffect(() => {
    if (!showNew) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowNew(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showNew]);

  const open = async (id: string, origin?: HTMLElement | null) => {
    setBusy(id);
    const project = await loadProject(id);
    setBusy(null);
    if (project) onOpenProject(project, cardRect(origin));
    else show('Não foi possível abrir o projeto.');
  };

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      const slug = safeFileName(trimmed);
      const basePath = folder || localFallbackLabel || 'data/projects';
      const resolvedPath = createFolderToggle ? `${basePath}/${slug}` : basePath;
      const project = createEmptyProject(
        trimmed,
        { quality: rendererQuality },
        projectMode,
        { vcs, projectPath: resolvedPath },
      );
      if (projectMode === '3d' && project.collections[0]) {
        project.objects.push(createCheckerGroundObject(project, project.collections[0].id));
      }
      await saveProject(project, placeholderThumbnail(project.name, projectMode));
      setShowNew(false);
      const origin = document.querySelector<HTMLElement>('.pm-top-new')?.getBoundingClientRect() ?? null;
      onOpenProject(project, origin);
    } catch (err) {
      show(err instanceof Error ? err.message : 'Não foi possível criar e salvar o projeto.');
    } finally {
      setCreating(false);
    }
  };

  const chooseFolder = () => {
    openBrowser('folder', 'pickFolder');
  };

  const remove = async () => {
    if (!confirmDel) return;
    await deleteProject(confirmDel.id);
    setConfirmDel(null);
    await refresh();
    show('Projeto excluído.');
  };

  const duplicate = async (meta: ProjectMeta) => {
    setBusy(meta.id);
    await duplicateProject(meta.id);
    await refresh();
    setBusy(null);
    show('Projeto duplicado.');
  };

  const doExport = async (meta: ProjectMeta) => {
    const p = await loadProject(meta.id);
    if (p) exportProjectFile(p);
  };

  const openEditProject = (meta: ProjectMeta) => {
    setRenaming(meta);
    setRenameText(meta.name);
    setEditCover(meta.thumbnail ?? null);
    setEditIcon(meta.icon ?? null);
    setEditCoverDirty(false);
    setEditIconDirty(false);
  };

  const handleEditImagePick = async (file: File | undefined, kind: 'cover' | 'icon') => {
    if (!file) return;
    setEditMediaBusy(kind);
    try {
      const processed = await processHdProjectImage(file, kind);
      if (kind === 'cover') {
        setEditCover(processed);
        setEditCoverDirty(true);
      } else {
        setEditIcon(processed);
        setEditIconDirty(true);
      }
    } catch (err) {
      show(err instanceof Error ? err.message : 'Não foi possível processar a imagem.');
    } finally {
      setEditMediaBusy(null);
    }
  };

  const doRename = async () => {
    if (!renaming) return;
    try {
      const updated = await updateProjectAppearance(renaming.id, {
        name: renameText.trim() || renaming.name,
        thumbnail: editCoverDirty ? editCover : undefined,
        icon: editIconDirty ? editIcon : undefined,
      });
      if (!updated) {
        show('Projeto não encontrado para salvar alterações.');
        return;
      }
      await refresh();
      setRenaming(null);
      show('Projeto atualizado e salvo.');
    } catch (err) {
      show(err instanceof Error ? err.message : 'Não foi possível salvar as alterações do projeto.');
    }
  };

  const changeViewMode = (next: 'grid' | 'list') => {
    setViewMode(next);
    try { localStorage.setItem('prism:pm_view', next); } catch { /* ignore */ }
  };

  const count3d = projects.filter((p) => p.engineMode !== '2d').length;
  const count2d = projects.filter((p) => p.engineMode === '2d').length;

  const visible = projects
    .filter((p) => {
      if (modeFilter === '3d' && p.engineMode === '2d') return false;
      if (modeFilter === '2d' && p.engineMode !== '2d') return false;
      return p.name.toLowerCase().includes(search.toLowerCase());
    })
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : b.updatedAt - a.updatedAt));

  const activeStorageLabel = folder || localFallbackLabel || t('local');
  const sectionTitle = showSupport
    ? t('supportOrvia')
    : modeFilter === '3d'
      ? 'Projetos 3D'
      : modeFilter === '2d'
        ? 'Projetos 2D'
        : t('projects');

  return (
    <div className="pmx">
      {/* Left Professional Engine Sidebar */}
      <aside className="pmx-sidebar" aria-label="Navegação do gerenciador de projetos">
        <div className="pmx-brand-slot">
          <Brand />
        </div>

        <nav className="pmx-nav" aria-label="Seções">
          <button
            type="button"
            className={`pmx-nav-item${!showSupport && modeFilter === 'all' ? ' active' : ''}`}
            onClick={() => { setShowSupport(false); setModeFilter('all'); }}
          >
            <PrismIcons.Boxes3 size={16} />
            <span>{t('projects')}</span>
            <em className="pmx-nav-count tabular-nums">{projects.length}</em>
          </button>
          <button
            type="button"
            className={`pmx-nav-item${!showSupport && modeFilter === '3d' ? ' active' : ''}`}
            onClick={() => { setShowSupport(false); setModeFilter('3d'); }}
          >
            <PrismIcons.Cube size={16} />
            <span>3D</span>
            <em className="pmx-nav-count tabular-nums">{count3d}</em>
          </button>
          <button
            type="button"
            className={`pmx-nav-item${!showSupport && modeFilter === '2d' ? ' active' : ''}`}
            onClick={() => { setShowSupport(false); setModeFilter('2d'); }}
          >
            <PrismIcons.Layers size={16} />
            <span>2D</span>
            <em className="pmx-nav-count tabular-nums">{count2d}</em>
          </button>
          <button
            type="button"
            className={`pmx-nav-item${showStore ? ' active' : ''}`}
            title="PRISM Asset Store (Epic Games Fab)"
            onClick={() => { setShowSupport(false); setShowStore(true); }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
              <line x1="3" y1="6" x2="21" y2="6" />
              <path d="M16 10a4 4 0 0 1-8 0" />
            </svg>
            <span>Asset Store</span>
          </button>
        </nav>

        <div className="pmx-divider" />

        <div className="pmx-nav">
          <button
            type="button"
            className="pmx-nav-item"
            title={t('import')}
            onClick={() => openBrowser('import')}
          >
            <PrismIcons.Upload size={16} />
            <span>{t('import')}</span>
          </button>
          <button
            type="button"
            className="pmx-nav-item"
            disabled={rescanning}
            title="Reescanear pastas locais e recuperar projetos salvos no disco"
            onClick={() => void handleRescan()}
          >
            <PrismIcons.Refresh size={16} />
            <span>{rescanning ? 'Verificando…' : 'Reescanear'}</span>
          </button>
          <button
            type="button"
            className="pmx-nav-item"
            title={`${t('storage')}: ${activeStorageLabel}`}
            onClick={() => openBrowser('folder')}
          >
            <PrismIcons.FolderOpen size={16} />
            <span>Armazenamento</span>
          </button>
        </div>

        <div className="pmx-side-footer">
          {user && (
            <div className="pmx-account-card" title={`${user.name} · ${user.email}`}>
              <span className="pmx-account-avatar" aria-hidden="true">
                {user.name
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((part) => part[0]?.toUpperCase() ?? '')
                  .join('') || <PrismIcons.Person size={12} />}
              </span>
              <span className="pmx-account-meta">
                <b>{user.name}</b>
                <small>{user.email}</small>
              </span>
              <span
                className={`pmx-account-dot${syncStatus === 'offline' ? ' is-off' : syncStatus === 'error' ? ' is-err' : ''}`}
                aria-hidden="true"
              />
            </div>
          )}

          <button
            type="button"
            className="pmx-storage-card"
            onClick={() => openBrowser('folder')}
            title="Alterar pasta de armazenamento"
          >
            <PrismIcons.HardDrive size={14} />
            <span className="pmx-storage-meta">
              <small>{t('storage')}</small>
              <b>{activeStorageLabel}</b>
            </span>
          </button>

          <div className="pmx-side-links">
            <a
              className="pmx-nav-item"
              href="https://discord.gg/XVK5nkrM9"
              target="_blank"
              rel="noopener noreferrer"
              title="Discord oficial"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
              </svg>
              <span>Discord</span>
            </a>
            <button
              type="button"
              className={`pmx-nav-item${showSupport ? ' active' : ''}`}
              title={t('supportOrvia')}
              onClick={() => setShowSupport((v) => !v)}
            >
              <PrismIcons.Heart size={15} />
              <span>{t('supportOrvia')}</span>
            </button>
            {onLogout && (
              <button
                type="button"
                className="pmx-nav-item"
                title="Sair da conta"
                onClick={onLogout}
              >
                <PrismIcons.LogOut size={15} />
                <span>Sair</span>
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Engine Workspace Column */}
      <div className="pmx-main">
        <header className="pmx-topbar">
          <div className="pmx-topbar-title">
            <h1>{sectionTitle}</h1>
            {!showSupport && (
              <span className="pmx-count-label tabular-nums">
                {visible.length} {visible.length === 1 ? 'projeto' : 'projetos'}
              </span>
            )}
          </div>

          <div className="pmx-topbar-controls">
            {!showSupport && (
              <>
                <div className="pmx-search-wrap">
                  <PrismIcons.Search size={14} className="pmx-search-icon" aria-hidden="true" />
                  <input
                    type="search"
                    className="pmx-search-input"
                    placeholder={t('searchProjects')}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {search && (
                    <button
                      type="button"
                      className="pmx-search-clear"
                      aria-label="Limpar busca"
                      onClick={() => setSearch('')}
                    >
                      <PrismIcons.Xmark size={13} />
                    </button>
                  )}
                </div>

                <SelectField
                  size="sm"
                  style={{ width: 128 }}
                  align="right"
                  value={sort}
                  onChange={(v) => setSort(v as 'recent' | 'name')}
                  options={[
                    { value: 'recent', label: t('recent') },
                    { value: 'name', label: t('byName') },
                  ]}
                />

                <div className="pmx-view-switch" role="group" aria-label="Modo de exibição">
                  <button
                    type="button"
                    className={`pmx-view-btn${viewMode === 'grid' ? ' active' : ''}`}
                    title="Grade"
                    aria-label="Exibir em grade"
                    aria-pressed={viewMode === 'grid'}
                    onClick={() => changeViewMode('grid')}
                  >
                    <PrismIcons.LayoutGrid3 size={14} />
                  </button>
                  <button
                    type="button"
                    className={`pmx-view-btn${viewMode === 'list' ? ' active' : ''}`}
                    title="Lista"
                    aria-label="Exibir em lista"
                    aria-pressed={viewMode === 'list'}
                    onClick={() => changeViewMode('list')}
                  >
                    <PrismIcons.LayoutList size={14} />
                  </button>
                </div>
              </>
            )}

            <button
              type="button"
              className={`pmx-sync-btn${syncing || syncStatus === 'syncing' ? ' is-syncing' : syncStatus === 'offline' ? ' is-offline' : syncStatus === 'error' ? ' is-error' : ''}`}
              disabled={syncing || syncStatus === 'syncing'}
              title={
                syncing || syncStatus === 'syncing'
                  ? 'Sincronizando projetos…'
                  : syncStatus === 'offline'
                    ? pendingCount > 0
                      ? `Offline · ${pendingCount} projeto(s) aguardando sincronização`
                      : 'Sem conexão com o servidor (clique para tentar)'
                    : syncStatus === 'error'
                      ? 'Falha na sincronização (clique para tentar novamente)'
                      : 'Sincronizado com sua conta (clique para atualizar)'
              }
              aria-label="Sincronizar projetos"
              onClick={() => void handleSyncNow()}
            >
              <PrismIcons.Refresh size={14} className={syncing || syncStatus === 'syncing' ? 'pmx-spin' : undefined} />
              {pendingCount > 0 && <em className="pmx-sync-badge tabular-nums">{pendingCount}</em>}
            </button>

            <QuickSettingsPanel
              onSyncNow={handleSyncNow}
              syncBusy={syncing}
              onNotify={show}
            />

            <button
              type="button"
              className="pmx-btn-create pm-top-new"
              onClick={() => setShowNew(true)}
            >
              <PrismIcons.Plus size={14} />
              <span>{t('newProject')}</span>
            </button>
          </div>
        </header>

        <main className="pmx-canvas">
          {showSupport ? (
            <SupportOrviaPage onBack={() => setShowSupport(false)} />
          ) : loading ? (
            <div className="pmx-grid">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={`pms-${i}`} className="pmx-skel-card" aria-hidden="true">
                  <div className="pmx-skel-media" />
                  <div className="pmx-skel-line w-70" />
                  <div className="pmx-skel-line w-45" />
                </div>
              ))}
            </div>
          ) : visible.length > 0 ? (
            viewMode === 'grid' ? (
              <div className="pmx-grid">
                {visible.map((p) => {
                  const modeLabel = p.engineMode === '2d' ? '2D' : '3D';
                  const storageLabel = p.pendingSync
                    ? 'Pendente'
                    : p.storage === 'folder'
                      ? t('file')
                      : p.storage === 'disk'
                        ? 'Nuvem'
                        : t('local');
                  const isBusy = busy === p.id;
                  return (
                    <article className="pmx-card pm-card" key={p.id}>
                      <div
                        className="pmx-card-main"
                        role="button"
                        tabIndex={0}
                        aria-label={`${t('open')} ${p.name}`}
                        onClick={(e) => { if (!isBusy) void open(p.id, e.currentTarget); }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            if (!isBusy) void open(p.id, e.currentTarget);
                          }
                        }}
                      >
                        <div className="pmx-card-media">
                          <img
                            src={p.thumbnail || placeholderThumbnail(p.name, p.engineMode === '2d' ? '2d' : '3d')}
                            alt=""
                            draggable={false}
                            referrerPolicy="no-referrer"
                          />
                          <div className="pmx-card-scrim" aria-hidden="true" />
                          <span className="pmx-mode-tag">{modeLabel}</span>
                        </div>
                        <div className="pmx-card-body">
                          <div className="pmx-card-head">
                            <span className={`pmx-card-icon${p.icon ? '' : ' is-fallback'}`} aria-hidden="true">
                              {p.icon ? (
                                <img src={p.icon} alt="" draggable={false} />
                              ) : p.engineMode === '2d' ? (
                                <PrismIcons.Layers size={13} />
                              ) : (
                                <PrismIcons.Cube size={13} />
                              )}
                            </span>
                            <div className="pmx-card-titles">
                              <h3 title={p.name}>{p.name}</h3>
                              <span title={p.path || storageLabel}>
                                {p.path || storageLabel}
                              </span>
                            </div>
                          </div>
                          <div className="pmx-card-meta tabular-nums">
                            <span>{p.objectCount} {t('objects')}</span>
                            <span aria-hidden="true">·</span>
                            <span>{storageLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatTime(p.updatedAt)}</span>
                          </div>
                        </div>
                      </div>
                      <div className="pmx-card-footer">
                        <button
                          type="button"
                          className="pmx-btn-open"
                          disabled={isBusy}
                          onClick={(e) => void open(p.id, e.currentTarget)}
                        >
                          {isBusy ? 'Abrindo…' : t('open')}
                        </button>
                        <div className="pmx-card-actions">
                          <button
                            type="button"
                            className="pmx-icon-btn"
                            title={t('duplicate')}
                            aria-label={`${t('duplicate')} ${p.name}`}
                            disabled={isBusy}
                            onClick={() => void duplicate(p)}
                          >
                            <PrismIcons.Copy size={13} />
                          </button>
                          <button
                            type="button"
                            className="pmx-icon-btn"
                            title="Exportar .over.json"
                            aria-label={`Exportar ${p.name}`}
                            onClick={() => void doExport(p)}
                          >
                            <PrismIcons.Download size={13} />
                          </button>
                          <button
                            type="button"
                            className="pmx-icon-btn"
                            title="Editar nome, capa e ícone"
                            aria-label={`Editar ${p.name}`}
                            onClick={() => openEditProject(p)}
                          >
                            <PrismIcons.Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            className="pmx-icon-btn is-danger"
                            title={t('delete')}
                            aria-label={`${t('delete')} ${p.name}`}
                            onClick={() => setConfirmDel(p)}
                          >
                            <PrismIcons.Trash size={13} />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}

                {!search.trim() && (
                  <button
                    type="button"
                    className="pmx-new-card"
                    onClick={() => setShowNew(true)}
                  >
                    <span className="pmx-new-plus" aria-hidden="true">
                      <PrismIcons.Plus size={20} />
                    </span>
                    <b>{t('newProject')}</b>
                    <span>3D ou 2D limpo</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="pmx-list" role="table" aria-label="Lista de projetos">
                <div className="pmx-list-head" role="row">
                  <span>Projeto</span>
                  <span>Modo</span>
                  <span>Objetos</span>
                  <span>Armazenamento</span>
                  <span>Modificado</span>
                  <span />
                </div>
                {visible.map((p) => {
                  const modeLabel = p.engineMode === '2d' ? '2D' : '3D';
                  const storageLabel = p.pendingSync
                    ? 'Pendente'
                    : p.storage === 'folder'
                      ? t('file')
                      : p.storage === 'disk'
                        ? 'Nuvem'
                        : t('local');
                  const isBusy = busy === p.id;
                  return (
                    <div className="pmx-list-row pm-card" role="row" key={p.id}>
                      <div
                        className="pmx-list-identity"
                        role="button"
                        tabIndex={0}
                        onClick={(e) => { if (!isBusy) void open(p.id, e.currentTarget); }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            if (!isBusy) void open(p.id, e.currentTarget);
                          }
                        }}
                      >
                        <div className="pmx-list-thumb">
                          <img
                            src={p.thumbnail || placeholderThumbnail(p.name, p.engineMode === '2d' ? '2d' : '3d')}
                            alt=""
                            draggable={false}
                            referrerPolicy="no-referrer"
                          />
                        </div>
                        <div className="pmx-list-titles">
                          <b title={p.name}>{p.name}</b>
                          <span title={p.path || storageLabel}>{p.path || storageLabel}</span>
                        </div>
                      </div>
                      <span className="pmx-list-cell">{modeLabel}</span>
                      <span className="pmx-list-cell tabular-nums">{p.objectCount}</span>
                      <span className="pmx-list-cell">{storageLabel}</span>
                      <span className="pmx-list-cell tabular-nums">{formatTime(p.updatedAt)}</span>
                      <div className="pmx-list-actions">
                        <button
                          type="button"
                          className="pmx-btn-open"
                          disabled={isBusy}
                          onClick={(e) => void open(p.id, e.currentTarget)}
                        >
                          {isBusy ? 'Abrindo…' : t('open')}
                        </button>
                        <button
                          type="button"
                          className="pmx-icon-btn"
                          title={t('duplicate')}
                          aria-label={`${t('duplicate')} ${p.name}`}
                          disabled={isBusy}
                          onClick={() => void duplicate(p)}
                        >
                          <PrismIcons.Copy size={13} />
                        </button>
                        <button
                          type="button"
                          className="pmx-icon-btn"
                          title="Exportar .over.json"
                          aria-label={`Exportar ${p.name}`}
                          onClick={() => void doExport(p)}
                        >
                          <PrismIcons.Download size={13} />
                        </button>
                        <button
                          type="button"
                          className="pmx-icon-btn"
                          title="Editar nome, capa e ícone"
                          aria-label={`Editar ${p.name}`}
                          onClick={() => openEditProject(p)}
                        >
                          <PrismIcons.Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="pmx-icon-btn is-danger"
                          title={t('delete')}
                          aria-label={`${t('delete')} ${p.name}`}
                          onClick={() => setConfirmDel(p)}
                        >
                          <PrismIcons.Trash size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <div className="pmx-empty">
              <span className="pmx-empty-icon" aria-hidden="true">
                <PrismIcons.FolderOpen size={26} />
              </span>
              <h3>{projects.length ? t('noResults') : t('noProjects')}</h3>
              <p>
                {projects.length
                  ? 'Tente buscar por outro nome ou ajuste o filtro de modo.'
                  : t('noProjectsHint')}
              </p>
              <div className="pmx-empty-actions">
                {projects.length > 0 ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => { setSearch(''); setModeFilter('all'); }}
                  >
                    Limpar filtros
                  </button>
                ) : (
                  <>
                    <button type="button" className="pmx-btn-create" onClick={() => setShowNew(true)}>
                      <PrismIcons.Plus size={14} />
                      <span>{t('newProject')}</span>
                    </button>
                    <button type="button" className="btn" onClick={() => openBrowser('import')}>
                      <PrismIcons.Upload size={14} />
                      <span>{t('import')}</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {showNew && (() => {
        const trimmedName = name.trim();
        const fileSlug = safeFileName(trimmedName || 'novo-projeto');
        const basePath = folder
          ? `/${folder}`
          : localFallbackLabel
            ? `/${localFallbackLabel}`
            : 'data/projects';
        const resolvedPath = createFolderToggle ? `${basePath}/${fileSlug}` : basePath;
        const rendererMethods = [
          {
            id: 'final' as const,
            title: 'Avançado+',
            target: 'Desktop · Alta fidelidade',
            detail: 'Pipeline PBR completo com sombras em tempo real, reflexos e pós-processamento.',
            Icon: PrismIcons.Cpu,
          },
          {
            id: 'boa' as const,
            title: 'Mobile',
            target: 'Desktop e Mobile · Equilibrado',
            detail: 'Renderizador otimizado para computadores e dispositivos móveis modernos.',
            Icon: PrismIcons.Smartphone,
          },
          {
            id: 'rascunho' as const,
            title: 'Compatibilidade',
            target: 'Web e Hardware Leve · Rápido',
            detail: 'Renderização leve e imediata para navegadores, 2D e dispositivos básicos.',
            Icon: PrismIcons.Globe,
          },
        ];
        return (
          <div
            className="np-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="np-create-title"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setShowNew(false);
            }}
          >
            <div className="np-dialog">
              <div className="np-head">
                <div className="np-head-left">
                  <h2 id="np-create-title">Criar novo projeto</h2>
                  <p className="np-subtitle">Projeto limpo configurado com nome, diretório, modo, renderizador e versionamento.</p>
                </div>
                <button
                  type="button"
                  className="np-close"
                  onClick={() => setShowNew(false)}
                  aria-label="Fechar"
                >
                  <PrismIcons.Xmark size={16} />
                </button>
              </div>

              <form
                className="np-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void create();
                }}
              >
                <div className="np-grid">
                  {/* Left Column: Project Identity, Directory, Mode & Version Control */}
                  <div className="np-col">
                    <div className="np-field">
                      <label htmlFor="np-project-name" className="np-label">Nome do projeto</label>
                      <input
                        id="np-project-name"
                        className="np-input"
                        type="text"
                        autoFocus
                        placeholder="Ex.: MeuProjeto"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </div>

                    <div className="np-field">
                      <div className="np-label-row">
                        <label htmlFor="np-project-path" className="np-label">Diretório do projeto</label>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={createFolderToggle}
                          className="np-switch-row"
                          onClick={() => setCreateFolderToggle((v) => !v)}
                        >
                          <span>Criar pasta</span>
                          <span className={`np-switch${createFolderToggle ? ' on' : ''}`}>
                            <span className="np-switch-thumb" />
                          </span>
                        </button>
                      </div>
                      <div className="np-path-row">
                        <div className="np-path-wrap">
                          <input
                            id="np-project-path"
                            className="np-input np-path-input"
                            type="text"
                            readOnly
                            value={resolvedPath}
                            title={resolvedPath}
                            onClick={chooseFolder}
                          />
                          <PrismIcons.FolderOpen size={14} className="np-path-icon" aria-hidden="true" />
                        </div>
                        <button
                          type="button"
                          className="btn"
                          style={{ height: 38, flex: 'none' }}
                          onClick={chooseFolder}
                          title="Selecionar diretório de destino"
                        >
                          <PrismIcons.FolderOpen size={14} aria-hidden="true" />
                          <span>Procurar</span>
                        </button>
                      </div>
                      <span className={`np-hint${!trimmedName ? ' is-warn' : ''}`}>
                        {!trimmedName
                          ? 'Informe um nome válido para o projeto.'
                          : folderMsg
                            ? folderMsg
                            : folder
                              ? `Armazenamento conectado: ${folder}`
                              : 'Diretório local gerenciado pela PRISM ENGINE.'}
                      </span>
                    </div>

                    <div className="np-split-controls">
                      <div className="np-field">
                        <span className="np-label">Modo</span>
                        <div className="np-segmented" role="radiogroup" aria-label="Modo do projeto">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={projectMode === '3d'}
                            className={`np-seg-btn${projectMode === '3d' ? ' active' : ''}`}
                            onClick={() => setProjectMode('3d')}
                          >
                            <PrismIcons.Cube size={13} />
                            <span>3D</span>
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={projectMode === '2d'}
                            className={`np-seg-btn${projectMode === '2d' ? ' active' : ''}`}
                            onClick={() => setProjectMode('2d')}
                          >
                            <PrismIcons.Layers size={13} />
                            <span>2D</span>
                          </button>
                        </div>
                      </div>

                      <div className="np-field">
                        <span className="np-label">Controle de versão</span>
                        <div className="np-segmented" role="radiogroup" aria-label="Controle de versão">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={vcs === 'git'}
                            className={`np-seg-btn${vcs === 'git' ? ' active' : ''}`}
                            onClick={() => setVcs('git')}
                          >
                            <PrismIcons.BranchesRight size={13} />
                            <span>Git</span>
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={vcs === 'none'}
                            className={`np-seg-btn${vcs === 'none' ? ' active' : ''}`}
                            onClick={() => setVcs('none')}
                          >
                            <span>Nenhum</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Renderer Selection */}
                  <div className="np-col">
                    <div className="np-field">
                      <span className="np-label">Renderizador</span>
                      <div className="np-methods" role="radiogroup" aria-label="Renderizador">
                        {rendererMethods.map(({ id, title, target, detail, Icon }) => {
                          const active = rendererQuality === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              className={`np-method${active ? ' active' : ''}`}
                              onClick={() => setRendererQuality(id)}
                            >
                              <span className="np-method-ico" aria-hidden="true">
                                <Icon size={17} strokeWidth={1.75} />
                              </span>
                              <span className="np-method-body">
                                <span className="np-method-head">
                                  <b>{title}</b>
                                  <span className="np-method-target">{target}</span>
                                </span>
                                <span className="np-method-detail">{detail}</span>
                              </span>
                              <span className={`np-method-check${active ? ' active' : ''}`} aria-hidden="true">
                                {active && <PrismIcons.Check size={12} />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="np-footer">
                  <span className="np-footer-path" title={resolvedPath}>{resolvedPath}</span>
                  <div className="np-footer-actions">
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => setShowNew(false)}
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="btn primary"
                      disabled={!trimmedName || creating}
                    >
                      {creating ? 'Criando…' : 'Criar e editar'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {confirmDel && (
        <Modal
          title={t('deleteTitle')}
          onClose={() => setConfirmDel(null)}
          footer={<>
            <button className="btn ghost" onClick={() => setConfirmDel(null)}>{t('cancel')}</button>
            <button className="btn danger" onClick={remove}><PrismIcons.Trash size={14} /> {t('deleteConfirm')}</button>
          </>}
        >
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <PrismIcons.Warning size={18} color="var(--warn)" style={{ flex: 'none', marginTop: 1 }} />
            <div>
              <b>{confirmDel.name}</b>
              <p className="muted" style={{ lineHeight: 1.6 }}>
                O projeto será removido do armazenamento e o arquivo correspondente na pasta
                selecionada também será apagado. Esta ação não pode ser desfeita.
              </p>
            </div>
          </div>
        </Modal>
      )}

      {renaming && (
        <Modal
          title="Editar projeto"
          onClose={() => setRenaming(null)}
          footer={<>
            <button className="btn ghost" onClick={() => setRenaming(null)}>{t('cancel')}</button>
            <button className="btn primary" disabled={Boolean(editMediaBusy)} onClick={doRename}><PrismIcons.Check size={14} /> {t('save')}</button>
          </>}
        >
          <div className="pm-edit-stack">
            <label className="field"><span>{t('name')}</span>
              <TextField value={renameText} onChange={setRenameText} autoFocus onEnter={doRename} />
            </label>

            <div className="pm-edit-media">
              <div className="pm-edit-cover-col">
                <span className="pm-edit-label">Capa do projeto (HD 16:9)</span>
                <div className="pm-edit-cover">
                  <img
                    src={editCover || placeholderThumbnail(renameText || renaming.name, renaming.engineMode === '2d' ? '2d' : '3d')}
                    alt=""
                    draggable={false}
                  />
                </div>
                <div className="pm-edit-actions">
                  <button
                    type="button"
                    className="btn small"
                    disabled={editMediaBusy !== null}
                    onClick={() => coverInputRef.current?.click()}
                  >
                    <PrismIcons.Picture size={12} /> {editMediaBusy === 'cover' ? 'Processando…' : 'Enviar capa HD'}
                  </button>
                  {editCover && (
                    <button
                      type="button"
                      className="btn small ghost"
                      onClick={() => { setEditCover(null); setEditCoverDirty(true); }}
                    >
                      Remover
                    </button>
                  )}
                </div>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  hidden
                  onChange={(e) => {
                    void handleEditImagePick(e.target.files?.[0], 'cover');
                    e.target.value = '';
                  }}
                />
              </div>

              <div className="pm-edit-icon-col">
                <span className="pm-edit-label">Ícone (512×512)</span>
                <div className="pm-edit-icon-box">
                  {editIcon ? (
                    <img src={editIcon} alt="" draggable={false} />
                  ) : (
                    <PrismIcons.Picture size={22} className="muted" />
                  )}
                </div>
                <div className="pm-edit-actions">
                  <button
                    type="button"
                    className="btn small"
                    disabled={editMediaBusy !== null}
                    onClick={() => iconInputRef.current?.click()}
                  >
                    <PrismIcons.Upload size={12} /> {editMediaBusy === 'icon' ? 'Processando…' : 'Ícone'}
                  </button>
                  {editIcon && (
                    <button
                      type="button"
                      className="btn small ghost"
                      onClick={() => { setEditIcon(null); setEditIconDirty(true); }}
                    >
                      Remover
                    </button>
                  )}
                </div>
                <input
                  ref={iconInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  hidden
                  onChange={(e) => {
                    void handleEditImagePick(e.target.files?.[0], 'icon');
                    e.target.value = '';
                  }}
                />
              </div>
            </div>
          </div>
        </Modal>
      )}
      <OrviaFileBrowser
        open={browserState.open}
        initialSection={browserState.section}
        mode={browserState.mode}
        onClose={() => setBrowserState((prev) => ({ ...prev, open: false }))}
        onOpenProject={(proj) => onOpenProject(proj)}
        onProjectsChanged={() => void refresh()}
        onFolderSelected={(folderName) => {
          setFolder(folderName);
          setLocalFallbackLabel(null);
          setFolderMsg(`Pasta selecionada: ${folderName}.`);
        }}
        onNotify={(msg) => show(msg)}
      />
      {showStore && (
        <PrismAssetStore
          standalone
          onCloseStore={() => setShowStore(false)}
        />
      )}
      <Toast message={message} />
    </div>
  );
}
