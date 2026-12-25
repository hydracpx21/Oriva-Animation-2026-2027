import { useEffect, useRef, useState } from 'react';
import {
  Copy, Download, FolderOpen, HardDrive, Pencil, Plus, Search, Trash2, Upload, X,
  AlertTriangle, Film, Box, Check, Heart, Layers,
} from 'lucide-react';
import type { Project, ProjectMeta, RenderSettings } from '../types';
import { createEmptyProject, formatTime } from '../lib/utils';
import {
  chooseStorageFolder, deleteProject, duplicateProject, exportProjectFile, getStorageFolderName,
  importProjectFile, listProjects, loadProject, placeholderThumbnail, saveProject, supportsFolderPicker,
  syncFolderProjects,
} from '../storage/projectStorage';
import { Brand } from './ui/Brand';
import { SettingsMenu } from './settings/SettingsMenu';
import { SupportOrviaPage } from './SupportOrviaPage';
import { useT } from '../i18n/useT';
import { Modal, SelectField, TextField, Toast, useToast } from './ui/controls';

const KAIROS_PROJECT_ID = 'prj_kairos_eclipse_24m';
const KAIROS_SEED_KEY = 'orvia:seeded_kairos_v1';

const PRESETS = [
  { label: 'Full HD', width: 1920, height: 1080 },
  { label: 'HD', width: 1280, height: 720 },
  { label: 'Vertical', width: 1080, height: 1920 },
  { label: 'square', width: 1080, height: 1080 },
];

interface ProjectManagerProps {
  onOpenProject: (project: Project, origin?: DOMRect | null) => void;
  onCloseApp: () => void;
}

function cardRect(element?: HTMLElement | null): DOMRect | null {
  return element?.closest('.pm-card')?.getBoundingClientRect() ?? null;
}

export function ProjectManager({ onOpenProject, onCloseApp }: ProjectManagerProps) {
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
  const [folder, setFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [preset, setPreset] = useState(0);
  const [fps, setFps] = useState(30);
  const [frameEnd, setFrameEnd] = useState(120);
  const fileRef = useRef<HTMLInputElement>(null);
  const { message, show } = useToast();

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
      setName(`Projeto ${String(projects.length + 1).padStart(2, '0')}`);
      setPreset(0);
      setFps(30);
      setFrameEnd(120);
    }
  }, [showNew, projects.length]);

  const open = async (id: string, origin?: HTMLElement | null) => {
    setBusy(id);
    const project = await loadProject(id);
    setBusy(null);
    if (project) onOpenProject(project, cardRect(origin));
    else show('Não foi possível abrir o projeto.');
  };

  const create = async () => {
    const settings: Partial<RenderSettings> = {
      width: PRESETS[preset].width,
      height: PRESETS[preset].height,
      fps,
      frameStart: 0,
      frameEnd,
    };
    const project = createEmptyProject(name.trim() || t('untitled'), settings);
    await saveProject(project, placeholderThumbnail(project.name));
    setShowNew(false);
    const origin = document.querySelector<HTMLElement>('.pm-new')?.getBoundingClientRect() ?? null;
    onOpenProject(project, origin);
  };

  const chooseFolder = async () => {
    try {
      const f = await chooseStorageFolder();
      setFolder(f);
      await syncFolderProjects();
      await refresh();
      show(`Pasta de armazenamento: ${f}`);
    } catch (e: any) {
      show(e?.message ?? 'Não foi possível selecionar a pasta.');
    }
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

  const doRename = async () => {
    if (!renaming) return;
    const p = await loadProject(renaming.id);
    if (p) {
      p.name = renameText.trim() || p.name;
      await saveProject(p, renaming.thumbnail);
      await refresh();
    }
    setRenaming(null);
  };

  const onImport = async (file: File | null) => {
    if (!file) return;
    try {
      await importProjectFile(file);
      await refresh();
      show('Projeto importado.');
    } catch {
      show('Arquivo inválido.');
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const visible = projects
    .filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : b.updatedAt - a.updatedAt));

  return (
    <div className="pm">
      <div className="pm-top">
        <Brand />
        <span className="badge" style={{ marginLeft: 4 }}>PROJECT MANAGER</span>
        <span className="spacer" style={{ flex: 1 }} />
        <div className="pm-storage">
          <HardDrive size={13} />
          {folder ? <span>{t('storage')}: <b>{folder}</b></span> : <span>{t('storage')}: <b>{t('local')}</b></span>}
          <button className="btn tiny" onClick={chooseFolder} disabled={!supportsFolderPicker()}>
            {folder ? t('change') : t('chooseFolder')}
          </button>
        </div>
        <input ref={fileRef} type="file" accept=".json,.over.json,application/json" hidden
          onChange={(e) => onImport(e.target.files?.[0] ?? null)} />
        <button className="btn pm-import" title={t('import')} aria-label={t('import')} onClick={() => fileRef.current?.click()}><Upload size={14} /> <span>{t('import')}</span></button>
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
        <SettingsMenu onCloseApp={onCloseApp} />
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
                    <button className="btn small icon" title={t('rename')} onClick={() => { setRenaming(p); setRenameText(p.name); }}><Pencil size={13} /></button>
                    <button className="btn small icon danger" title={t('delete')} onClick={() => setConfirmDel(p)}><Trash2 size={13} /></button>
                  </div>
                </div>
                <div className="pm-info">
                  <div className="name">{p.name}</div>
                  <div className="meta">
                    <span><Box size={10} /> {p.objectCount} {t('objects')}</span>
                    <span>{formatTime(p.updatedAt)}</span>
                  </div>
                  <div style={{ marginTop: 7, display: 'flex', gap: 5 }}>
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

      {showNew && (
        <Modal
          title={t('newProjectTitle')}
          onClose={() => setShowNew(false)}
          footer={<>
            <button className="btn ghost" onClick={() => setShowNew(false)}>{t('cancel')}</button>
            <button className="btn primary" onClick={create} disabled={!name.trim()}>{t('create')}</button>
          </>}
        >
          <label className="field"><span>{t('projectName')}</span>
            <TextField value={name} onChange={setName} autoFocus onEnter={create} />
          </label>
          <div className="field col">
            <span className="muted">{t('renderResolution')}</span>
            <div className="option-cards">
              {PRESETS.map((p, i) => (
                <button key={p.label} className={`option-card${preset === i ? ' active' : ''}`} onClick={() => setPreset(i)}>
                  <b>{p.label === 'square' ? t('square') : p.label}</b><span>{p.width} × {p.height}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="form-grid">
            <label className="field col"><span className="muted">{t('frameRate')}</span>
              <SelectField
                value={String(fps)}
                onChange={(v) => setFps(Number(v))}
                options={[
                  { value: '24', label: '24 fps', hint: 'cinema' },
                  { value: '25', label: '25 fps', hint: 'PAL' },
                  { value: '30', label: '30 fps' },
                  { value: '60', label: '60 fps' },
                ]}
              />
            </label>
            <label className="field col"><span className="muted">{t('animationEnd')}</span>
              <input className="num" type="number" min={1} max={100000} value={frameEnd}
                onChange={(e) => setFrameEnd(Math.max(1, Number(e.target.value)))} />
            </label>
          </div>
          <div className="pm-storage" style={{ background: '#0b0f16' }}>
            <FolderOpen size={13} />
            <span>{t('destination')}: <b>{folder ?? t('browserStorage')}</b></span>
            {!folder && supportsFolderPicker() && (
              <button className="btn tiny" onClick={chooseFolder}>{t('chooseFolder')}</button>
            )}
          </div>
          <div className="muted" style={{ display: 'flex', gap: 7, alignItems: 'flex-start', lineHeight: 1.5 }}>
            <Film size={14} style={{ flex: 'none', marginTop: 1 }} />
            O projeto será criado sem objetos, personagens ou cenários. Todas as ferramentas
            de modelagem, animação, materiais e renderização ficam disponíveis no estúdio.
          </div>
        </Modal>
      )}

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
          title={t('rename')}
          onClose={() => setRenaming(null)}
          footer={<>
            <button className="btn ghost" onClick={() => setRenaming(null)}>{t('cancel')}</button>
            <button className="btn primary" onClick={doRename}><Check size={14} /> {t('save')}</button>
          </>}
        >
          <label className="field"><span>{t('name')}</span>
            <TextField value={renameText} onChange={setRenameText} autoFocus onEnter={doRename} />
          </label>
        </Modal>
      )}
      <Toast message={message} />
    </div>
  );
}
