import { useEffect, useRef, useState } from 'react';
import {
  Copy, Cpu, Download, FolderOpen, GitBranch, Globe, HardDrive, Image as ImageIcon, Pencil, Plus, Search, Smartphone, Trash2, Upload, X,
  AlertTriangle, Box, Check, Heart, Layers,
} from 'lucide-react';
import type { GameStyleId, Project, ProjectMeta, RenderSettings } from '../types';
import { formatTime, safeFileName } from '../lib/utils';
import { GAME_STYLE_CATALOG, createGameProject } from '../engine/scene/gameTemplates';
import {
  deleteProject, duplicateProject, exportProjectFile, getStorageFolderName,
  listProjects, loadProject, placeholderThumbnail, processHdProjectImage, saveProject,
  syncFolderProjects, updateProjectAppearance,
} from '../storage/projectStorage';
import { Brand } from './ui/Brand';
import { SettingsMenu } from './settings/SettingsMenu';
import { SupportOrviaPage } from './SupportOrviaPage';
import { OrviaFileBrowser, type BrowserSection } from './ui/OrviaFileBrowser';
import { useT } from '../i18n/useT';
import { Modal, SelectField, TextField, Toast, useToast } from './ui/controls';

const KAIROS_PROJECT_ID = 'prj_kairos_eclipse_24m';
const KAIROS_SEED_KEY = 'orvia:seeded_kairos_v1';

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
  const [showNew, setShowNew] = useState(false);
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
  const [gameStyle, setGameStyle] = useState<GameStyleId>('empty');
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

  const refresh = async () => {
    const list = await listProjects();
    setProjects(list);
    setLoading(false);
  };

  useEffect(() => {
    (async () => {
      try {
        const existing = await loadProject(KAIROS_PROJECT_ID);
        if (existing) await deleteProject(KAIROS_PROJECT_ID);
        localStorage.removeItem(KAIROS_SEED_KEY);
      } catch { /* ignore storage restrictions */ }
      await refresh();
      const f = await getStorageFolderName();
      setFolder(f);
      if (f) {
        try { await syncFolderProjects(); await refresh(); } catch { /* ignore */ }
      }
    })();
  }, []);

  useEffect(() => {
    if (showNew) {
      setName('Novo Projeto');
      setRendererQuality('boa');
      setProjectMode('3d');
      setGameStyle('empty');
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
      const basePath = folder || localFallbackLabel || 'Documentos';
      const resolvedPath = createFolderToggle ? `${basePath}/${slug}` : basePath;
      const project = createGameProject(
        projectMode === '2d' ? 'empty' : gameStyle,
        trimmed,
        { quality: rendererQuality },
        projectMode,
        { vcs, projectPath: resolvedPath },
      );
      await saveProject(project, placeholderThumbnail(project.name, projectMode));
      setShowNew(false);
      const origin = document.querySelector<HTMLElement>('.pm-new')?.getBoundingClientRect() ?? null;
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



  const visible = projects
    .filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : b.updatedAt - a.updatedAt));

  return (
    <div className="pm">
      <div className="pm-top">
        <Brand />
        <span className="spacer" style={{ flex: 1 }} />
        <div className="pm-storage">
          {folder || localFallbackLabel ? <span>{t('storage')}: <b>{folder || localFallbackLabel}</b></span> : <span>{t('storage')}: <b>{t('local')}</b></span>}
          <button className="btn tiny" onClick={() => openBrowser('folder')} title="Abrir armazenamento da PRISM ENGINE">
            {folder || localFallbackLabel ? t('change') : 'Arquivos Locais'}
          </button>
        </div>
        <button className="btn pm-import" title={t('import')} aria-label={t('import')} onClick={() => openBrowser('import')}><Upload size={14} /> <span>{t('import')}</span></button>
        <button
          type="button"
          className={`btn pm-support-btn${showSupport ? ' active' : ''}`}
          title={t('supportOrvia')}
          onClick={() => setShowSupport((v) => !v)}
        >
          <Heart size={13} />
          <span>{t('supportOrvia')}</span>
        </button>
        <button className="btn primary" onClick={() => setShowNew(true)}><Plus size={14} /> {t('newProject')}</button>
        <SettingsMenu onCloseApp={onCloseApp} onLogout={onLogout} />
      </div>

      {showSupport ? (
        <div className="pm-body">
          <SupportOrviaPage onBack={() => setShowSupport(false)} />
        </div>
      ) : (
      <div className="pm-body">
        <div className="pm-hero">
          <div>
            <h1>{t('projects')}</h1>
            <p>{t('pmSubtitle')}</p>
          </div>
          <div className="pm-actions">
            <div className="pm-search" style={{ position: 'relative' }}>
              <Search size={13} style={{ position: 'absolute', left: 9, top: 9, color: 'var(--dim)' }} />
              <input className="input" style={{ paddingLeft: 28 }} placeholder={t('searchProjects')}
                value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <SelectField
              style={{ width: 138 }}
              align="right"
              value={sort}
              onChange={(v) => setSort(v as any)}
              options={[
                { value: 'recent', label: t('recent') },
                { value: 'name', label: t('byName') },
              ]}
            />
          </div>
        </div>

        {loading ? (
          <div className="pm-empty"><div className="loading-bar" style={{ maxWidth: 260, margin: '0 auto' }} /></div>
        ) : (
          <div className="pm-grid">
            {visible.map((p) => (
              <div className="pm-card" key={p.id} onClick={(e) => open(p.id, e.currentTarget)}>
                <div className="pm-thumb">
                  <img src={p.thumbnail || placeholderThumbnail(p.name)} alt="" />
                  <div className="overlay" onClick={(e) => e.stopPropagation()}>
                    <button className="btn small primary" onClick={(e) => { e.stopPropagation(); open(p.id, e.currentTarget); }}>
                      {busy === p.id ? '…' : t('open')}
                    </button>
                    <button className="btn small icon" title={t('duplicate')} onClick={() => duplicate(p)}><Copy size={13} /></button>
                    <button className="btn small icon" title="Exportar .over.json" onClick={() => doExport(p)}><Download size={13} /></button>
                    <button className="btn small icon" title="Editar nome, capa e ícone" onClick={() => openEditProject(p)}><Pencil size={13} /></button>
                    <button className="btn small icon danger" title={t('delete')} onClick={() => setConfirmDel(p)}><Trash2 size={13} /></button>
                  </div>
                </div>
                <div className="pm-info">
                  <div className="pm-card-head">
                    {p.icon && (
                      <span className="pm-card-icon">
                        <img src={p.icon} alt="" draggable={false} />
                      </span>
                    )}
                    <div className="name">{p.name}</div>
                  </div>
                  <div className="meta">
                    <span><Box size={10} /> {p.objectCount} {t('objects')}</span>
                    <span>{formatTime(p.updatedAt)}</span>
                  </div>
                  <div style={{ marginTop: 7, display: 'flex', gap: 5 }}>
                    <span className="badge">{p.engineMode === '2d' ? '2D' : '3D'}</span>
                    <span className={`badge${p.storage === 'folder' ? ' accent' : ''}`}>
                      {p.storage === 'folder' ? <><HardDrive size={9} /> {t('file')}</> : <><Layers size={9} /> {t('local')}</>}
                    </span>
                  </div>
                </div>
              </div>
            ))}
            <button className="pm-new" onClick={() => setShowNew(true)}>
              <div className="plus"><Plus size={18} /></div>
              <b style={{ fontSize: 12, fontWeight: 600 }}>{t('newProject')}</b>
              <span style={{ fontSize: 10.5 }}>{t('emptyScene')}</span>
            </button>
          </div>
        )}

        {!loading && projects.length === 0 && (
          <div className="pm-empty">
            <h3>{projects.length ? t('noResults') : t('noProjects')}</h3>
            <p>{t('noProjectsHint')}</p>
          </div>
        )}
      </div>
      )}

      {showNew && (() => {
        const trimmedName = name.trim();
        const fileSlug = safeFileName(trimmedName || 'novo-projeto');
        const basePath = folder
          ? `/${folder}`
          : localFallbackLabel
            ? `/${localFallbackLabel}`
            : '/Documentos/OrviaProjects';
        const resolvedPath = createFolderToggle ? `${basePath}/${fileSlug}` : basePath;
        const rendererMethods = [
          {
            id: 'final' as const,
            title: 'Avançado+',
            target: 'Desktop e consoles · Alta fidelidade',
            detail: 'Sombras completas, reflexos PBR e pós-processamento para cenas exigentes.',
            Icon: Cpu,
          },
          {
            id: 'boa' as const,
            title: 'Mobile',
            target: 'Desktop e mobile · Equilibrado',
            detail: 'Desempenho consistente em computadores e dispositivos móveis atuais.',
            Icon: Smartphone,
          },
          {
            id: 'rascunho' as const,
            title: 'Compatibilidade',
            target: 'Web e hardware leve · Rápido',
            detail: 'Baixo consumo gráfico, ideal para navegadores, jogos 2D e projetos ágeis.',
            Icon: Globe,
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
                  <h2 id="np-create-title">Novo projeto</h2>
                  <p className="np-subtitle">Configure o destino, o modo e o método de renderização.</p>
                </div>
                <button
                  type="button"
                  className="np-close"
                  onClick={() => setShowNew(false)}
                  aria-label="Fechar"
                >
                  <X size={16} />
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
                  {/* Left Column: Project Identity & Options */}
                  <div className="np-col">
                    <div className="np-field">
                      <label htmlFor="np-project-name" className="np-label">Nome</label>
                      <input
                        id="np-project-name"
                        className="np-input"
                        type="text"
                        autoFocus
                        placeholder="Ex.: Cena Principal"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </div>

                    <div className="np-field">
                      <div className="np-label-row">
                        <label htmlFor="np-project-path" className="np-label">Destino</label>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={createFolderToggle}
                          className="np-switch-row"
                          onClick={() => setCreateFolderToggle((v) => !v)}
                        >
                          <span>Criar subpasta</span>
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
                          <FolderOpen size={14} className="np-path-icon" aria-hidden="true" />
                        </div>
                        <button
                          type="button"
                          className="btn"
                          style={{ height: 38, flex: 'none' }}
                          onClick={chooseFolder}
                          title="Selecionar pasta de destino"
                        >
                          <FolderOpen size={14} aria-hidden="true" />
                          <span>Escolher</span>
                        </button>
                      </div>
                      <span className={`np-hint${!trimmedName ? ' is-warn' : ''}`}>
                        {!trimmedName
                          ? 'Informe um nome válido para continuar.'
                          : folderMsg
                            ? folderMsg
                            : folder
                              ? `Salvo na pasta conectada “${folder}”.`
                              : 'Salvo no armazenamento local de projetos.'}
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
                            <Box size={13} />
                            <span>3D</span>
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={projectMode === '2d'}
                            className={`np-seg-btn${projectMode === '2d' ? ' active' : ''}`}
                            onClick={() => setProjectMode('2d')}
                          >
                            <Layers size={13} />
                            <span>2D</span>
                          </button>
                        </div>
                      </div>

                      <div className="np-field">
                        <span className="np-label">Versionamento</span>
                        <div className="np-segmented" role="radiogroup" aria-label="Controle de versão">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={vcs === 'git'}
                            className={`np-seg-btn${vcs === 'git' ? ' active' : ''}`}
                            onClick={() => setVcs('git')}
                          >
                            <GitBranch size={13} />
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

                  {/* Right Column: Redesigned Method Selection */}
                  <div className="np-col">
                    <div className="np-field">
                      <span className="np-label">Método de renderização</span>
                      <div className="np-methods" role="radiogroup" aria-label="Método de renderização">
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
                                {active && <Check size={12} strokeWidth={2.75} />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {projectMode === '3d' && (
                  <div className="np-styles-wrap">
                    <span className="np-label">Estilo de jogo (modelo real com cena, câmera, física e Luau)</span>
                    <div className="np-styles-grid" role="radiogroup" aria-label="Estilo de jogo">
                      {GAME_STYLE_CATALOG.map((item) => {
                        const active = gameStyle === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={`np-style-card${active ? ' active' : ''}`}
                            onClick={() => setGameStyle(item.id)}
                          >
                            <span className="np-style-head">
                              <span
                                className="np-style-dot"
                                style={{ background: item.accent }}
                                aria-hidden="true"
                              />
                              <b>{item.label}</b>
                              <span className="np-style-tag">{item.tag}</span>
                            </span>
                            <span className="np-style-desc">{item.shortDesc}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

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
                      {creating ? 'Criando…' : 'Criar projeto'}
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
            <button className="btn danger" onClick={remove}><Trash2 size={14} /> {t('deleteConfirm')}</button>
          </>}
        >
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <AlertTriangle size={18} color="var(--warn)" style={{ flex: 'none', marginTop: 1 }} />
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
            <button className="btn primary" disabled={Boolean(editMediaBusy)} onClick={doRename}><Check size={14} /> {t('save')}</button>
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
                    <ImageIcon size={12} /> {editMediaBusy === 'cover' ? 'Processando…' : 'Enviar capa HD'}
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
                    <ImageIcon size={22} className="muted" />
                  )}
                </div>
                <div className="pm-edit-actions">
                  <button
                    type="button"
                    className="btn small"
                    disabled={editMediaBusy !== null}
                    onClick={() => iconInputRef.current?.click()}
                  >
                    <Upload size={12} /> {editMediaBusy === 'icon' ? 'Processando…' : 'Ícone'}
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
      <Toast message={message} />
    </div>
  );
}
