import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Bone, Box, DownloadCloud, FolderOpen, Globe, Loader2, Play, Plus, RefreshCw, Search, Trash2, Upload,
} from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { importImageAsSkybox, importParsedModel, importSkyboxFile } from '../../engine/io/modelIO';
import {
  SOURCE_LABELS,
  fetchAndParseObjaverseModel,
  searchObjaverse,
  type ObjaverseCatalogItem,
} from '../../engine/io/objaverseClient';
import { engineEvents } from '../../engine/core/EventBus';
import { getBuiltinAssetLibrary, instantiateAssetItem } from '../../engine/assets/assetLibrary';
import { listCustomAssets, renderAssetThumbnail } from '../../storage/assetLibraryStorage';
import { usePlayMode } from '../../store/playMode';
import { uploadDiskImage } from '../../storage/orviaFsClient';
import type { AssetLibraryItem } from '../../types';
import { Toast, useToast } from '../ui/controls';

export function AssetsPanel({ onImportModel }: {
  onImportModel: () => void; onExportProject: () => void;
}) {
  const project = useStudio((s) => s.project);
  const activeMaterialId = useStudio((s) => s.activeMaterialId);
  const activeCollectionId = useStudio((s) => s.activeCollectionId);
  const selection = useStudio((s) => s.selection);
  const setActiveMaterial = useStudio((s) => s.setActiveMaterial);
  const setWorkspace = useStudio((s) => s.setWorkspace);
  const setModelBrowserOpen = useStudio((s) => s.setModelBrowserOpen);
  const importIntoTarget = useStudio((s) => s.importIntoTarget);
  const addTexture = useStudio((s) => s.addTexture);
  const removeTexture = useStudio((s) => s.removeTexture);
  const updateMaterial = useStudio((s) => s.updateMaterial);
  const fileRef = useRef<HTMLInputElement>(null);
  const { message, show } = useToast();
  const [subTab, setSubTab] = useState<'models' | 'objaverse' | 'textures'>('models');
  const [customAssets, setCustomAssets] = useState<AssetLibraryItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});

  // Live Objaverse-XL state right inside Models panel
  const [obxItems, setObxItems] = useState<ObjaverseCatalogItem[]>([]);
  const [obxTotal, setObxTotal] = useState<number>(0);
  const [obxQuery, setObxQuery] = useState('');
  const [obxLoading, setObxLoading] = useState(false);
  const [obxError, setObxError] = useState<string | null>(null);
  const [obxImportingId, setObxImportingId] = useState<string | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Set<string>>(() => new Set());
  const [texDragOver, setTexDragOver] = useState(false);
  const obxAbortRef = useRef<AbortController | null>(null);

  const markThumbBroken = useCallback((url: string) => {
    setBrokenThumbs((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);

  const builtins = useMemo(() => getBuiltinAssetLibrary(), []);

  useEffect(() => {
    let cancelled = false;
    listCustomAssets().then((items) => {
      if (!cancelled) setCustomAssets(items);
    });
    return () => { cancelled = true; };
  }, [project?.updatedAt]);

  const loadObxPreview = useCallback(async (query = '') => {
    obxAbortRef.current?.abort();
    const controller = new AbortController();
    obxAbortRef.current = controller;
    setObxLoading(true);
    setObxError(null);
    try {
      const trimmed = query.trim();
      const res = await searchObjaverse(
        { q: trimmed, source: trimmed ? 'all' : 'sketchfab', offset: 0, length: 12 },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const seen = new Set<string>();
      const unique = res.items.filter((item) => {
        const key = `${item.id}|${item.title.trim().toLowerCase()}`;
        if (seen.has(item.id) || seen.has(item.title.trim().toLowerCase()) || seen.has(key)) return false;
        seen.add(item.id);
        seen.add(item.title.trim().toLowerCase());
        seen.add(key);
        return true;
      });
      setObxItems(unique);
      setObxTotal(res.total);
    } catch (e: unknown) {
      if (controller.signal.aborted) return;
      setObxError(e instanceof Error ? e.message : 'Falha ao carregar o catálogo Orvia Model.');
    } finally {
      if (!controller.signal.aborted) setObxLoading(false);
    }
  }, []);

  useEffect(() => {
    if ((subTab === 'models' || subTab === 'objaverse') && obxItems.length === 0 && !obxLoading && !obxError) {
      void loadObxPreview('');
    }
  }, [subTab, obxItems.length, obxLoading, obxError, loadObxPreview]);

  useEffect(() => () => obxAbortRef.current?.abort(), []);

  useEffect(() => {
    if (subTab !== 'models') return;
    const all = [...customAssets, ...builtins].slice(0, 14);
    const missing = all.filter((i) => !i.thumbnail && !thumbs[i.id]);
    if (!missing.length) return;
    let idx = 0;
    let raf = 0;
    const step = () => {
      if (idx >= missing.length) return;
      const item = missing[idx++];
      const url = renderAssetThumbnail(item.objects, item.materials);
      if (url) setThumbs((prev) => ({ ...prev, [item.id]: url }));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [subTab, builtins, customAssets, thumbs]);

  if (!project) return null;

  const armatures = project.objects.filter((o) => o.kind === 'armature' && o.armature);
  const selectedObj = project.objects.find((o) => o.id === selection.objectIds[0]) ?? null;
  const targetArm =
    (selectedObj?.kind === 'armature' ? selectedObj : null)
    ?? (selectedObj?.skin ? armatures.find((a) => a.id === selectedObj.skin!.armatureId) : null)
    ?? armatures[0]
    ?? null;

  const insertQuick = (item: AssetLibraryItem, asBone: boolean) => {
    const colId = activeCollectionId ?? project.collections[0]?.id ?? 'col_default';
    const payload = instantiateAssetItem(item, colId);
    if (asBone && targetArm?.armature) {
      const bId =
        (item.suggestedBone && targetArm.armature.bones.find((b) => b.id === item.suggestedBone)?.id)
        ?? targetArm.armature.bones[0]?.id;
      if (bId) {
        importIntoTarget(payload, {
          mode: 'bone',
          targetObjectId: targetArm.id,
          boneId: bId,
          collectionId: targetArm.collectionId,
        });
        show(`“${item.name}” acoplado a ${targetArm.name}.`, { variant: 'success' });
        return;
      }
    }
    importIntoTarget(payload, { mode: 'root', collectionId: colId });
    show(`“${item.name}” adicionado à cena.`, { variant: 'success' });
  };

  const insertObxQuick = async (item: ObjaverseCatalogItem) => {
    if (!item.downloadable || item.license.requiresReview) {
      setModelBrowserOpen(true);
      show('Verifique os detalhes e a licença deste modelo no Navegador Completo.', { title: 'Orvia Model', variant: 'info' });
      return;
    }
    setObxImportingId(item.id);
    try {
      const colId = activeCollectionId ?? project.collections[0]?.id ?? 'col_default';
      const payload = await fetchAndParseObjaverseModel(item);
      const imported = await importParsedModel(
        payload.scene,
        payload.primaryName,
        colId,
        payload.animations,
        {
          autoNormalizeScale: true,
          centerOrigin: true,
          placeOnFloor: true,
        },
      );
      importIntoTarget(imported, { mode: 'root', collectionId: colId });
      show(`“${item.title}” adicionado à cena apoiado no chão.`, { title: 'Orvia Model', variant: 'success' });
    } catch (e: unknown) {
      show(e instanceof Error ? e.message : 'Falha ao importar modelo.', { title: 'Erro na importação', variant: 'error' });
    } finally {
      setObxImportingId(null);
    }
  };

  const importTextureFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (!arr.length || !project) return;
    let importedCount = 0;
    for (const file of arr) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (ext === 'hdr' || ext === 'exr') {
        try {
          const skybox = await importSkyboxFile(file);
          useStudio.getState().mutate('Definir skybox oficial', (p) => {
            p.environment.background = 'skybox';
            p.environment.skybox = skybox;
          });
          show(`“${skybox.name}” definido como skybox oficial.`, { title: 'Skybox oficial', variant: 'success' });
        } catch (e: any) {
          show(e?.message ?? 'Falha ao ler arquivo HDR/EXR.', { variant: 'error' });
        }
        continue;
      }
      if (!file.type.startsWith('image/') && !/^(png|jpe?g|webp|gif|svg)$/i.test(ext)) continue;
      await new Promise<void>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result);
          const img = new Image();
          img.onload = () => {
            addTexture(file.name, dataUrl, img.naturalWidth || img.width || 512, img.naturalHeight || img.height || 512);
            void uploadDiskImage(project.id, file.name, dataUrl, 'Textures').catch(() => {});
            importedCount++;
            resolve();
          };
          img.onerror = () => {
            addTexture(file.name, dataUrl, 512, 512);
            void uploadDiskImage(project.id, file.name, dataUrl, 'Textures').catch(() => {});
            importedCount++;
            resolve();
          };
          img.src = dataUrl;
        };
        reader.onerror = () => resolve();
        reader.readAsDataURL(file);
      });
    }
    if (importedCount > 0) {
      show(`${importedCount} textura(s) importada(s) e salva(s) no projeto.`, { variant: 'success' });
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const applyAsSkybox = (name: string, dataUrl: string) => {
    const ext = name.split('.').pop()?.toLowerCase() ?? 'png';
    const skybox = importImageAsSkybox(name, dataUrl, ext);
    useStudio.getState().mutate('Definir skybox oficial', (p) => {
      p.environment.background = 'skybox';
      p.environment.skybox = skybox;
    });
    show(`“${skybox.name}” definido como skybox oficial da cena.`, { title: 'Skybox oficial', variant: 'success' });
  };

  const modelItems = [...customAssets, ...builtins];

  const renderObxCard = (item: ObjaverseCatalogItem) => {
    const busy = obxImportingId === item.id;
    const needsReview = item.license.requiresReview || !item.downloadable;
    return (
      <div key={item.id} className="mod-card assets-card">
        <div className="assets-card-thumb">
          {item.thumbnail && !brokenThumbs.has(item.thumbnail) ? (
            <img
              src={item.thumbnail}
              alt={item.title}
              loading="eager"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => {
                if (item.thumbnail) markThumbBroken(item.thumbnail);
              }}
            />
          ) : (
            <Box size={22} style={{ opacity: 0.4 }} />
          )}
          <span
            style={{
              position: 'absolute',
              left: 4,
              top: 4,
              fontSize: 8.5,
              fontWeight: 700,
              padding: '1px 4px',
              borderRadius: 3,
              background: 'rgba(7,9,13,0.85)',
              color: needsReview ? 'var(--warn)' : 'var(--ok)',
            }}
          >
            {item.license.code === 'UNKNOWN' ? 'Verificar' : item.license.code}
          </span>
        </div>
        <div style={{ fontSize: 10.5, fontWeight: 600, marginTop: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.title}>
          {item.title}
        </div>
        <div className="dim mono" style={{ fontSize: 8.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {SOURCE_LABELS[item.source]}{item.author ? ` · ${item.author}` : ''}
        </div>
        <div className="row" style={{ marginTop: 5, gap: 4 }}>
          <button
            type="button"
            className="btn tiny"
            style={{ flex: 1 }}
            disabled={busy}
            onClick={() => void insertObxQuick(item)}
          >
            {busy ? <Loader2 size={10} className="net-spin" /> : needsReview ? <FolderOpen size={10} /> : <DownloadCloud size={10} />}
            {busy ? 'Baixando…' : needsReview ? 'Detalhes' : 'Inserir'}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="assets-panel">
      <div className="assets-main">
        <div className="row between" style={{ marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn small${subTab === 'models' ? ' primary' : ''}`}
              onClick={() => setSubTab('models')}
            >
              <Box size={12} /> Biblioteca 3D ({modelItems.length})
            </button>
            <button
              type="button"
              className={`btn small${subTab === 'objaverse' ? ' primary' : ''}`}
              onClick={() => setSubTab('objaverse')}
            >
              <Globe size={12} /> Orvia Model {obxTotal > 0 ? `(${obxTotal.toLocaleString('pt-BR')})` : '(10M+)'}
            </button>
            <button
              type="button"
              className={`btn small${subTab === 'textures' ? ' primary' : ''}`}
              onClick={() => setSubTab('textures')}
            >
              Texturas ({project.textures.length})
            </button>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn small" onClick={() => setModelBrowserOpen(true)}>
              <FolderOpen size={12} /> Abrir Navegador Completo
            </button>
            {subTab === 'textures' ? (
              <>
                <button className="btn small" onClick={() => fileRef.current?.click()}><Plus size={12} /> Importar textura</button>
                <input ref={fileRef} type="file" multiple accept="image/*,.hdr,.exr" hidden onChange={(e) => { if (e.target.files?.length) void importTextureFiles(e.target.files); }} />
              </>
            ) : (
              <button className="btn small" onClick={onImportModel}><Upload size={12} /> Importar 3D</button>
            )}
          </div>
        </div>

        {subTab === 'models' ? (
          <>
            <div className="assets-grid">
              {modelItems.map((item) => {
                const url = item.thumbnail ?? thumbs[item.id];
                return (
                  <div key={item.id} className="mod-card assets-card">
                    <div className="assets-card-thumb">
                      {url && !brokenThumbs.has(url) ? (
                        <img
                          src={url}
                          alt={item.name}
                          loading="eager"
                          decoding="async"
                          onError={() => markThumbBroken(url)}
                        />
                      ) : (
                        <Box size={22} style={{ opacity: 0.4 }} />
                      )}
                    </div>
                    <div style={{ fontSize: 10.5, fontWeight: 600, marginTop: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.name}>
                      {item.name}
                    </div>
                    <div className="dim mono" style={{ fontSize: 8.5 }}>
                      {item.stats.verts}v · {item.stats.bones > 0 ? `${item.stats.bones} ossos` : `${item.stats.faces}f`}
                    </div>
                    <div className="row" style={{ marginTop: 5, gap: 4 }}>
                      <button className="btn tiny" style={{ flex: 1 }} onClick={() => insertQuick(item, false)}>
                        Inserir
                      </button>
                      {targetArm && item.suggestedBone && (
                        <button
                          className="btn tiny"
                          title={`Acoplar ao osso de ${targetArm.name}`}
                          onClick={() => insertQuick(item, true)}
                        >
                          <Bone size={10} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="row between" style={{ margin: '14px 0 7px', gap: 8 }}>
              <div className="row" style={{ gap: 6 }}>
                <Globe size={12} color="var(--accent-2)" />
                <span className="muted" style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                  Orvia Model
                </span>
              </div>
              <button type="button" className="btn tiny" onClick={() => setSubTab('objaverse')}>
                Ver catálogo online
              </button>
            </div>
            {obxLoading && obxItems.length === 0 ? (
              <div className="row" style={{ gap: 6, padding: 12, fontSize: 11, color: 'var(--muted)' }}>
                <Loader2 size={13} className="net-spin" /> Carregando modelos do Orvia Model…
              </div>
            ) : obxError && obxItems.length === 0 ? (
              <div className="row" style={{ gap: 8, padding: 10, fontSize: 11, color: 'var(--warn)' }}>
                <AlertTriangle size={13} />
                <span>{obxError}</span>
                <button type="button" className="btn tiny" onClick={() => void loadObxPreview('')}>
                  <RefreshCw size={10} /> Tentar novamente
                </button>
              </div>
            ) : (
              <div className="assets-grid">
                {obxItems.slice(0, 6).map(renderObxCard)}
              </div>
            )}
          </>
        ) : subTab === 'objaverse' ? (
          <>
            <form
              className="row"
              style={{ gap: 6, marginBottom: 10 }}
              onSubmit={(e) => {
                e.preventDefault();
                void loadObxPreview(obxQuery);
              }}
            >
              <input
                className="input"
                style={{ flex: 1, height: 28, fontSize: 11.5 }}
                placeholder="Buscar no Orvia Model (ex: chair, robot, sword, car)…"
                value={obxQuery}
                onChange={(e) => setObxQuery(e.target.value)}
              />
              <button type="submit" className="btn small primary" disabled={obxLoading}>
                {obxLoading ? <Loader2 size={12} className="net-spin" /> : <Search size={12} />} Buscar
              </button>
              <button type="button" className="btn small" onClick={() => setModelBrowserOpen(true)}>
                <FolderOpen size={12} /> Filtros &amp; Prévia 3D
              </button>
            </form>

            {obxLoading ? (
              <div className="row" style={{ gap: 8, padding: 20, fontSize: 12, color: 'var(--muted)' }}>
                <Loader2 size={15} className="net-spin" /> Consultando modelos do Orvia Model…
              </div>
            ) : obxError ? (
              <div className="row" style={{ gap: 8, padding: 16, fontSize: 12, color: 'var(--warn)' }}>
                <AlertTriangle size={15} />
                <span>{obxError}</span>
                <button type="button" className="btn small" onClick={() => void loadObxPreview(obxQuery)}>
                  <RefreshCw size={12} /> Tentar novamente
                </button>
              </div>
            ) : obxItems.length === 0 ? (
              <div className="empty-note" style={{ padding: 24 }}>
                Nenhum modelo encontrado para esta busca.
              </div>
            ) : (
              <div className="assets-grid">
                {obxItems.map(renderObxCard)}
              </div>
            )}
          </>
        ) : (
          <div
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                if (!texDragOver) setTexDragOver(true);
              }
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setTexDragOver(false);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              setTexDragOver(false);
              if (e.dataTransfer.files?.length) void importTextureFiles(e.dataTransfer.files);
            }}
            style={{
              minHeight: 160,
              borderRadius: 8,
              border: texDragOver ? '1.5px dashed var(--accent-2)' : '1px dashed transparent',
              background: texDragOver ? 'rgba(99, 102, 241, 0.08)' : 'transparent',
              padding: texDragOver ? 8 : 0,
              transition: 'all .14s ease',
            }}
          >
            {project.textures.length === 0 ? (
              <div className="empty-note" style={{ padding: '28px 10px' }}>
                Nenhuma textura importada.<br />
                Arraste e solte imagens aqui (PNG, JPG, WebP, GIF, SVG, HDR ou EXR).
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))', gap: 8 }}>
                {project.textures.map((t) => (
                  <div key={t.id} className="mod-card" style={{ padding: 6 }}>
                    <img src={t.dataUrl} alt={t.name} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 4, background: '#080b10' }} />
                    <div style={{ fontSize: 10, marginTop: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t.name}>{t.name}</div>
                    <div className="dim mono" style={{ fontSize: 8.5 }}>{t.width}×{t.height}</div>
                    <div className="row" style={{ marginTop: 5, gap: 4, flexWrap: 'wrap' }}>
                      <button className="btn tiny" disabled={!activeMaterialId}
                        onClick={() => { if (activeMaterialId) { updateMaterial(activeMaterialId, { textureId: t.id }, false); show('Textura aplicada ao material ativo.'); } }}>
                        Aplicar
                      </button>
                      <button className="btn tiny" title="Definir como skybox oficial da cena"
                        onClick={() => applyAsSkybox(t.name, t.dataUrl)}>
                        Skybox
                      </button>
                      <button className="btn tiny icon" title="Excluir textura" onClick={() => removeTexture(t.id)}><Trash2 size={10} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="assets-side">
        <div className="muted" style={{ fontSize: 9.5, letterSpacing: '0.1em', textTransform: 'uppercase', fontWeight: 700, marginBottom: 7 }}>Materiais</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }}>
          {project.materials.map((m) => (
            <button key={m.id} className={`graph-ch${activeMaterialId === m.id ? ' on' : ''}`}
              onClick={() => { setActiveMaterial(m.id); setWorkspace('shading'); }}>
              <span className="sw" style={{ background: m.color, border: '1px solid rgba(255,255,255,.2)' }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span>
              <span className="dim" style={{ marginLeft: 'auto', fontSize: 9 }}>{m.nodes ? 'nós' : 'PBR'}</span>
            </button>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 9.5, letterSpacing: '0.1em', textTransform: 'uppercase', fontWeight: 700, marginBottom: 7 }}>Modelos 3D</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <button className="btn primary" onClick={() => setModelBrowserOpen(true)}><Globe size={13} /> Catálogo Orvia Model</button>
          <button className="btn" onClick={onImportModel}><Upload size={13} /> Importação rápida</button>
        </div>
        <div className="muted" style={{ fontSize: 9.5, letterSpacing: '0.1em', textTransform: 'uppercase', fontWeight: 700, margin: '14px 0 7px' }}>Estatísticas</div>
        <div className="mono" style={{ fontSize: 10, color: 'var(--muted)', lineHeight: 1.8 }}>
          <div>{project.objects.length} objetos</div>
          <div>{project.materials.length} materiais</div>
          <div>{project.textures.length} texturas</div>
          <div>{project.actions.length} ações</div>
        </div>
      </div>
      <Toast message={message} />
    </div>
  );
}

const CONSOLE_SNIPPETS: Array<{ label: string; cmd: string }> = [
  { label: 'Ajuda', cmd: 'help' },
  { label: 'Objetos', cmd: 'objects' },
  { label: 'Blueprints', cmd: 'blueprints' },
  { label: 'Mover sel.', cmd: 'move 0 1 0' },
  { label: 'Play', cmd: 'play' },
];

export function ConsolePanel() {
  const logs = useStudio((s) => s.console);
  const logToConsole = useStudio((s) => s.log);
  const [cmd, setCmd] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsubLog = engineEvents.on('blueprint:log', (ev) => {
      logToConsole(`[Blueprint · ${ev.source}] ${ev.message}`);
    });
    const unsubErr = engineEvents.on('blueprint:error', (ev) => {
      logToConsole(`[Blueprint Erro · ${ev.source}] ${ev.error}`);
    });
    return () => {
      unsubLog();
      unsubErr();
    };
  }, [logToConsole]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: 'end' });
  }, [logs.length]);

  const executeCommand = (raw: string) => {
    const st = useStudio.getState();
    const parts = raw.trim().split(/\s+/);
    const op = (parts[0] || '').toLowerCase();

    if (op === 'clear') {
      useStudio.setState({ console: [] });
      return;
    }
    if (op === 'help') {
      st.log('Comandos: objects | blueprints | emit <evento> | move <dx> <dy> <dz> | play | stop | clear');
      return;
    }
    if (op === 'objects') {
      const list = st.project?.objects ?? [];
      st.log(`${list.length} objetos: ${list.slice(0, 12).map((o) => o.name).join(', ')}${list.length > 12 ? '…' : ''}`);
      return;
    }
    if (op === 'blueprints') {
      const projBps = st.project?.blueprints ?? [];
      const objBps = (st.project?.objects ?? []).filter((o) => Boolean(o.blueprint)).map((o) => `${o.name} -> ${o.blueprint!.name}`);
      st.log(`Blueprints do projeto (${projBps.length}): ${projBps.map((b) => b.name).join(', ') || 'nenhum'} | Por objeto (${objBps.length}): ${objBps.join(', ') || 'nenhum'}`);
      return;
    }
    if (op === 'emit') {
      const name = parts.slice(1).join(' ');
      if (!name) {
        st.log('Uso: emit <NomeDoEvento>');
        return;
      }
      engineEvents.emit('custom', { name });
      st.log(`Evento customizado disparado: ${name}`);
      return;
    }
    if (op === 'move') {
      const id = st.selection.objectIds[0];
      const obj = st.project?.objects.find((o) => o.id === id);
      if (!obj) {
        st.log('Selecione um objeto primeiro.');
        return;
      }
      const dx = Number(parts[1] ?? 0) || 0;
      const dy = Number(parts[2] ?? 0) || 0;
      const dz = Number(parts[3] ?? 0) || 0;
      const p = obj.transform.position;
      st.setTransform(obj.id, {
        position: [p[0] + dx, p[1] + dy, p[2] + dz],
        rotation: obj.transform.rotation,
        scale: obj.transform.scale,
      });
      st.log(`Movido ${obj.name} para [${(p[0] + dx).toFixed(2)}, ${(p[1] + dy).toFixed(2)}, ${(p[2] + dz).toFixed(2)}]`);
      return;
    }
    if (op === 'play') {
      usePlayMode.getState().play();
      st.log('Play Mode iniciado.');
      return;
    }
    if (op === 'stop') {
      usePlayMode.getState().stop();
      st.log('Play Mode parado.');
      return;
    }
    st.log(`Comando desconhecido: "${raw}". Digite "help".`);
  };

  const run = (text?: string) => {
    const code = (text ?? cmd).trim();
    if (!code) return;
    executeCommand(code);
    setHistory((prev) => (prev[0] === code ? prev : [code, ...prev].slice(0, 40)));
    setHistIdx(-1);
    if (text === undefined) setCmd('');
  };

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div className="row" style={{ gap: 6, padding: '6px 10px', borderBottom: '1px solid var(--line-soft)', flexWrap: 'wrap' }}>
        <span className="muted" style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.06em' }}>CONSOLE · BLUEPRINTS</span>
        {CONSOLE_SNIPPETS.map((s) => (
          <button key={s.label} type="button" className="btn tiny" onClick={() => run(s.cmd)}>
            {s.label}
          </button>
        ))}
        <button type="button" className="btn tiny" style={{ marginLeft: 'auto' }} onClick={() => useStudio.setState({ console: [] })}>
          Limpar
        </button>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '8px 12px', fontFamily: 'var(--mono)', fontSize: 10.5, color: 'var(--text-2)', lineHeight: 1.7 }}>
        {logs.length === 0 && <div className="empty-note">Sem logs. Saídas de Print String e comandos do motor aparecem aqui. Digite <code>help</code>.</div>}
        {logs.map((l, i) => <div key={i}><span style={{ color: 'var(--dim)' }}>›</span> {l}</div>)}
        <div ref={logEndRef} />
      </div>
      <form
        className="row"
        style={{ gap: 6, padding: '6px 10px', borderTop: '1px solid var(--line-soft)', background: 'rgba(10,14,22,.65)' }}
        onSubmit={(e) => { e.preventDefault(); run(); }}
      >
        <span className="mono" style={{ color: 'var(--accent-2)', fontWeight: 700 }}>orvia ›</span>
        <input
          className="input mono"
          style={{ flex: 1, height: 26, fontSize: 11 }}
          value={cmd}
          placeholder="Ex: help, blueprints, emit MeuEvento, move 0 1 0"
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' && history.length) {
              e.preventDefault();
              const next = Math.min(history.length - 1, histIdx + 1);
              setHistIdx(next);
              setCmd(history[next] ?? '');
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              const next = histIdx - 1;
              if (next < 0) {
                setHistIdx(-1);
                setCmd('');
              } else {
                setHistIdx(next);
                setCmd(history[next] ?? '');
              }
            }
          }}
        />
        <button type="submit" className="btn small primary">
          <Play size={11} /> Executar
        </button>
      </form>
    </div>
  );
}
