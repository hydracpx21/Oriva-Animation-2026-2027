import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Bone, BookmarkPlus, Box, Check, ChevronLeft, ChevronRight,
  DownloadCloud, ExternalLink, Eye, Globe, Grid3x3, Loader2, Pause, Play,
  RefreshCw, Search, ShieldAlert, ShieldCheck, ShieldQuestion,
} from 'lucide-react';
import type { SceneObject } from '../../types';
import { useStudio } from '../../store/studioStore';
import {
  OBJAVERSE_CATEGORIES,
  SOURCE_LABELS,
  fetchAndParseObjaverseModel,
  fetchObjaverseStats,
  fetchSketchfabItemMeta,
  searchObjaverse,
  type DownloadedObjaversePayload,
  type ObjaverseCatalogItem,
  type ObjaverseSearchParams,
  type ObjaverseStats,
} from '../../engine/io/objaverseClient';
import { importParsedModel, type ModelImportOptions } from '../../engine/io/modelIO';
import { buildLibraryItemFromSelection } from '../../engine/assets/assetLibrary';
import { renderAssetThumbnail, saveCustomAsset } from '../../storage/assetLibraryStorage';
import { boneLabel } from '../../engine/rig/humanoid';
import { SelectField } from '../ui/controls';
import { ObjaversePreview3D } from './ObjaversePreview3D';

const PAGE_SIZE = 12;

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace('.', ',')}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function ObjaverseCatalogPanel({
  onImported,
  onLibraryUpdated,
  onNotify,
}: {
  onImported: () => void;
  onLibraryUpdated: () => Promise<void>;
  onNotify: (msg: string, opts?: { title?: string; variant?: 'success' | 'error' | 'info' }) => void;
}) {
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const activeCollectionId = useStudio((s) => s.activeCollectionId);
  const importIntoTarget = useStudio((s) => s.importIntoTarget);

  const [stats, setStats] = useState<ObjaverseStats | null>(null);
  const [categoryId, setCategoryId] = useState<string>('featured');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<NonNullable<ObjaverseSearchParams['source']>>('sketchfab');
  const [licenseFilter, setLicenseFilter] = useState<NonNullable<ObjaverseSearchParams['license']>>('all');
  const [offset, setOffset] = useState(0);

  const [items, setItems] = useState<ObjaverseCatalogItem[]>([]);
  const [totalResults, setTotalResults] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedItem, setSelectedItem] = useState<ObjaverseCatalogItem | null>(null);
  const [checkingMeta, setCheckingMeta] = useState(false);
  const [previewPayload, setPreviewPayload] = useState<DownloadedObjaversePayload | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [showEmbed, setShowEmbed] = useState(false);
  const [playAnim, setPlayAnim] = useState(true);
  const [wireframe, setWireframe] = useState(false);

  const [licenseConfirmed, setLicenseConfirmed] = useState(false);
  const [targetMode, setTargetMode] = useState<'root' | 'child' | 'bone' | 'replace'>('root');
  const [targetBoneId, setTargetBoneId] = useState('');
  const [unitScale, setUnitScale] = useState('auto');
  const [placeOnFloor, setPlaceOnFloor] = useState(true);
  const [centerOrigin, setCenterOrigin] = useState(true);
  const [keepTargetMaterial, setKeepTargetMaterial] = useState(false);
  const [importing, setImporting] = useState(false);
  const [brokenThumbs, setBrokenThumbs] = useState<Set<string>>(() => new Set());

  const markThumbBroken = useCallback((url: string) => {
    setBrokenThumbs((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);

  const listAbortRef = useRef<AbortController | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);

  const armatures = useMemo(
    () => (project?.objects ?? []).filter((o) => o.kind === 'armature' && o.armature),
    [project?.objects],
  );

  const selectedSceneObj: SceneObject | null = useMemo(() => {
    if (!project || !selection.objectIds.length) return null;
    return project.objects.find((o) => o.id === selection.objectIds[0]) ?? null;
  }, [project, selection.objectIds]);

  const selectedArmature = useMemo(() => {
    if (!armatures.length) return null;
    return (
      (selectedSceneObj?.kind === 'armature' ? selectedSceneObj : null)
      ?? (selectedSceneObj?.skin ? armatures.find((a) => a.id === selectedSceneObj.skin!.armatureId) : null)
      ?? armatures[0]
      ?? null
    );
  }, [armatures, selectedSceneObj]);

  useEffect(() => {
    const bones = selectedArmature?.armature?.bones ?? [];
    if (!bones.length) {
      setTargetBoneId('');
      return;
    }
    if (!bones.some((b) => b.id === targetBoneId)) {
      const preferred = bones.find((b) => /head|hand\.r|chest/i.test(b.name)) ?? bones[0];
      setTargetBoneId(preferred.id);
    }
  }, [selectedArmature, targetBoneId]);

  // Fetch live repository totals once
  useEffect(() => {
    const controller = new AbortController();
    fetchObjaverseStats(controller.signal)
      .then((s) => setStats(s))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const loadCatalog = useCallback(async (opts?: {
    q?: string;
    source?: NonNullable<ObjaverseSearchParams['source']>;
    license?: NonNullable<ObjaverseSearchParams['license']>;
    nextOffset?: number;
  }) => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    const q = opts?.q !== undefined ? opts.q : activeQuery;
    const src = opts?.source !== undefined ? opts.source : sourceFilter;
    const lic = opts?.license !== undefined ? opts.license : licenseFilter;
    const off = opts?.nextOffset !== undefined ? opts.nextOffset : offset;

    setLoadingList(true);
    setListError(null);
    try {
      const res = await searchObjaverse(
        { q, source: src, license: lic, offset: off, length: PAGE_SIZE },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const seenIds = new Set<string>();
      const seenTitles = new Set<string>();
      const uniqueItems = res.items.filter((item) => {
        const t = item.title.trim().toLowerCase();
        if (seenIds.has(item.id) || (t.length >= 2 && seenTitles.has(t))) return false;
        seenIds.add(item.id);
        if (t.length >= 2) seenTitles.add(t);
        return true;
      });
      setItems(uniqueItems);
      setTotalResults(res.total);
      setSelectedItem((prev) => {
        if (prev && uniqueItems.some((i) => i.id === prev.id)) return prev;
        return uniqueItems[0] ?? null;
      });
    } catch (e: unknown) {
      if (controller.signal.aborted) return;
      const msg = e instanceof Error ? e.message : 'Erro ao carregar o catálogo online.';
      setListError(msg);
      setItems([]);
    } finally {
      if (!controller.signal.aborted) setLoadingList(false);
    }
  }, [activeQuery, sourceFilter, licenseFilter, offset]);

  useEffect(() => {
    void loadCatalog();
    return () => listAbortRef.current?.abort();
  }, [loadCatalog]);

  // Reset per-item preview & license confirmation when changing selection
  useEffect(() => {
    downloadAbortRef.current?.abort();
    setPreviewPayload(null);
    setDownloadError(null);
    setDownloadProgress(null);
    setDownloading(false);
    setShowEmbed(false);
    setLicenseConfirmed(selectedItem ? !selectedItem.license.requiresReview : false);

    if (selectedItem?.source === 'sketchfab' && selectedItem.sketchfabUid && !selectedItem.downloadable) {
      let cancelled = false;
      setCheckingMeta(true);
      fetchSketchfabItemMeta(selectedItem.sketchfabUid)
        .then((res) => {
          if (cancelled) return;
          setSelectedItem((prev) => {
            if (!prev || prev.id !== selectedItem.id) return prev;
            const nextLic = res.license ?? prev.license;
            if (!nextLic.requiresReview) setLicenseConfirmed(true);
            return {
              ...prev,
              downloadable: res.downloadable,
              downloadKind: res.downloadKind,
              license: nextLic,
            };
          });
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setCheckingMeta(false);
        });
      return () => { cancelled = true; };
    }
    setCheckingMeta(false);
  }, [selectedItem?.id]);

  const handleSelectCategory = (id: string) => {
    const preset = OBJAVERSE_CATEGORIES.find((c) => c.id === id);
    if (!preset) return;
    setCategoryId(id);
    setSearchInput(preset.query);
    setActiveQuery(preset.query);
    setSourceFilter(preset.source ?? 'all');
    setOffset(0);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    setCategoryId('custom');
    if (q && sourceFilter === 'sketchfab') {
      setSourceFilter('all');
    }
    setActiveQuery(q);
    setOffset(0);
  };

  const handleDownloadAndPreview = async () => {
    if (!selectedItem || !selectedItem.downloadable) return;
    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;

    setDownloading(true);
    setDownloadError(null);
    setDownloadProgress({ loaded: 0, total: 0 });
    setShowEmbed(false);
    try {
      const payload = await fetchAndParseObjaverseModel(selectedItem, {
        signal: controller.signal,
        onProgress: (loaded, total) => setDownloadProgress({ loaded, total }),
      });
      if (controller.signal.aborted) return;
      setPreviewPayload(payload);
    } catch (e: unknown) {
      if (controller.signal.aborted) return;
      const msg = e instanceof Error ? e.message : 'Falha ao baixar e analisar este modelo.';
      setDownloadError(msg);
    } finally {
      if (!controller.signal.aborted) {
        setDownloading(false);
        setDownloadProgress(null);
      }
    }
  };

  const handleImport = async (saveToLibrary: boolean) => {
    if (!selectedItem || !project) return;
    if (selectedItem.license.requiresReview && !licenseConfirmed) {
      onNotify('Confirme a leitura da licença individual antes de importar este modelo.', {
        title: 'Verificação de licença',
        variant: 'info',
      });
      return;
    }

    setImporting(true);
    setDownloadError(null);
    try {
      let payload = previewPayload;
      if (!payload) {
        setDownloading(true);
        setDownloadProgress({ loaded: 0, total: 0 });
        payload = await fetchAndParseObjaverseModel(selectedItem, {
          onProgress: (loaded, total) => setDownloadProgress({ loaded, total }),
        });
        setPreviewPayload(payload);
        setDownloading(false);
        setDownloadProgress(null);
      }

      const colId = activeCollectionId ?? project.collections[0]?.id ?? 'col_default';
      const isAuto = unitScale === 'auto';
      const importOptions: ModelImportOptions = {
        unitScale: isAuto ? 1 : Math.max(0.0001, Number(unitScale) || 1),
        autoNormalizeScale: isAuto,
        centerOrigin,
        placeOnFloor,
      };

      const imported = await importParsedModel(
        payload.scene,
        payload.primaryName,
        colId,
        payload.animations,
        importOptions,
      );

      const effectiveTargetId =
        targetMode === 'bone'
          ? (selectedArmature?.id ?? null)
          : targetMode === 'child' || targetMode === 'replace'
            ? (selectedSceneObj?.id ?? null)
            : null;
      const effectiveMode = effectiveTargetId ? targetMode : 'root';

      importIntoTarget(imported, {
        mode: effectiveMode,
        targetObjectId: effectiveTargetId,
        boneId: effectiveMode === 'bone' ? targetBoneId : null,
        collectionId: colId,
        keepTargetMaterial,
      });

      if (saveToLibrary) {
        try {
          const thumb = selectedItem.thumbnail ?? renderAssetThumbnail(imported.objects, imported.materials);
          const item = buildLibraryItemFromSelection(
            {
              ...project,
              objects: imported.objects,
              materials: imported.materials,
              textures: imported.textures,
              actions: imported.actions,
            },
            imported.objects.map((o) => o.id),
            selectedItem.title,
            'imported',
            thumb,
          );
          item.description = `Orvia Model (${SOURCE_LABELS[selectedItem.source]}) · Licença: ${selectedItem.license.label}`;
          item.tags = ['orvia-model', selectedItem.source, selectedItem.license.code.toLowerCase()];
          await saveCustomAsset(item);
          await onLibraryUpdated();
        } catch {
          onNotify('Modelo inserido na cena, mas o armazenamento local não tinha espaço para salvar uma cópia na biblioteca.', {
            title: 'Aviso da biblioteca',
            variant: 'info',
          });
        }
      }

      onNotify(
        `“${selectedItem.title}” importado do Orvia Model preservando geometria, materiais e hierarquia.`,
        { title: 'Modelo importado', variant: 'success' },
      );
      onImported();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Erro ao importar modelo do Orvia Model.';
      setDownloadError(msg);
      onNotify(msg, { title: 'Falha na importação', variant: 'error' });
    } finally {
      setImporting(false);
      setDownloading(false);
      setDownloadProgress(null);
    }
  };

  const pageNumber = Math.floor(offset / PAGE_SIZE) + 1;
  const maxOffset = Math.max(0, totalResults - PAGE_SIZE);
  const canImport = Boolean(
    selectedItem
    && selectedItem.downloadable
    && (!selectedItem.license.requiresReview || licenseConfirmed)
    && !importing
    && !downloading,
  );

  const renderLicenseIcon = (item: ObjaverseCatalogItem) => {
    if (item.license.commercialUse === 'allowed' && !item.license.requiresReview) {
      return <ShieldCheck size={12} />;
    }
    if (item.license.commercialUse === 'restricted') {
      return <ShieldAlert size={12} />;
    }
    return <ShieldQuestion size={12} />;
  };

  const licenseTone = (item: ObjaverseCatalogItem): string => {
    if (item.license.commercialUse === 'allowed' && !item.license.requiresReview) return 'ok';
    if (item.license.commercialUse === 'restricted') return 'warn';
    return 'review';
  };

  return (
    <div className="mb-shell obx-shell">
      {/* Left Sidebar: Categories & Live Repository Totals */}
      <div className="mb-sidebar obx-sidebar">
        <div className="obx-repo-card">
          <div className="row" style={{ gap: 6, marginBottom: 3 }}>
            <Globe size={13} color="var(--accent-2)" />
            <strong>Orvia Model</strong>
          </div>
          <div className="obx-repo-sub">
            Acervo Online ·{' '}
            <b>{stats ? stats.total.toLocaleString('pt-BR') : '10.850.997'}</b> modelos
          </div>
          {stats && (
            <div className="obx-repo-sources">
              <span>GitHub: {formatCompactCount(stats.sources.github ?? 0)}</span>
              <span>Sketchfab: {formatCompactCount(stats.sources.sketchfab ?? 0)}</span>
              <span>Thingiverse: {formatCompactCount(stats.sources.thingiverse ?? 0)}</span>
              <span>Smithsonian: {(stats.sources.smithsonian ?? 0).toLocaleString('pt-BR')}</span>
            </div>
          )}
        </div>

        <div className="mb-side-label" style={{ marginTop: 8 }}>Categorias</div>
        {OBJAVERSE_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            className={`mb-cat-btn${categoryId === cat.id ? ' active' : ''}`}
            onClick={() => handleSelectCategory(cat.id)}
          >
            <span>{cat.label}</span>
          </button>
        ))}

        <div className="obx-on-demand-note">
          Download sob demanda: apenas o modelo selecionado é transferido para a sua cena.
        </div>
      </div>

      {/* Main Content: Search, Filters, Grid & Preview/License Inspector */}
      <div className="mb-main obx-main">
        <form className="mb-toolbar obx-toolbar" onSubmit={handleSearchSubmit}>
          <div className="mb-search-wrap">
            <Search size={13} className="mb-search-icon" />
            <input
              className="input mb-search-input"
              placeholder="Pesquisar em mais de 10 milhões de modelos 3D…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <button type="submit" className="btn primary" disabled={loadingList}>
            {loadingList ? <Loader2 size={13} className="net-spin" /> : <Search size={13} />} Buscar
          </button>
        </form>

        <div className="obx-filters-bar">
          <div className="obx-filter-group">
            <span>Fonte</span>
            <SelectField
              size="sm"
              style={{ minWidth: 132 }}
              value={sourceFilter}
              onChange={(v) => {
                setSourceFilter(v as NonNullable<ObjaverseSearchParams['source']>);
                setOffset(0);
              }}
              options={[
                { value: 'all', label: 'Todas as fontes' },
                { value: 'smithsonian', label: 'Smithsonian (CC0)' },
                { value: 'sketchfab', label: 'Sketchfab' },
                { value: 'github', label: 'GitHub' },
                { value: 'thingiverse', label: 'Thingiverse' },
              ]}
            />
          </div>

          <div className="obx-filter-group">
            <span>Licença</span>
            <SelectField
              size="sm"
              style={{ minWidth: 150 }}
              value={licenseFilter}
              onChange={(v) => {
                setLicenseFilter(v as NonNullable<ObjaverseSearchParams['license']>);
                setOffset(0);
              }}
              options={[
                { value: 'all', label: 'Todas as licenças' },
                { value: 'commercial', label: 'Uso comercial / Aberta' },
                { value: 'cc0', label: 'CC0 / Domínio Público' },
                { value: 'cc-by', label: 'CC BY (Atribuição)' },
                { value: 'mit', label: 'MIT License' },
                { value: 'apache', label: 'Apache 2.0' },
                { value: 'specified', label: 'Apenas com licença' },
              ]}
            />
          </div>

          <div className="obx-results-meta">
            {totalResults > 0 ? (
              <span><b>{totalResults.toLocaleString('pt-BR')}</b> resultado(s)</span>
            ) : !loadingList && !listError ? (
              <span>0 resultados</span>
            ) : null}
          </div>
        </div>

        <div className="obx-split">
          {/* Left: Paginated Catalog Grid */}
          <div className="obx-grid-pane">
            {loadingList ? (
              <div className="obx-state-box">
                <Loader2 size={20} className="net-spin" />
                <span>Consultando catálogo Orvia Model…</span>
              </div>
            ) : listError ? (
              <div className="obx-state-box">
                <AlertTriangle size={20} color="var(--warn)" />
                <span>{listError}</span>
                <button type="button" className="btn small" onClick={() => void loadCatalog()}>
                  <RefreshCw size={12} /> Tentar novamente
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="obx-state-box">
                <Box size={22} style={{ opacity: 0.45 }} />
                <span>Nenhum modelo encontrado para esta busca ou filtro.</span>
              </div>
            ) : (
              <div className="mb-grid obx-grid">
                {items.map((item) => {
                  const isActive = selectedItem?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`mb-card obx-card${isActive ? ' active' : ''}`}
                      onClick={() => setSelectedItem(item)}
                    >
                      <div className="mb-card-thumb">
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
                          <div className="obx-thumb-placeholder">
                            <Box size={24} />
                            <span>{SOURCE_LABELS[item.source]}</span>
                          </div>
                        )}
                        <span className="mb-card-badge">{SOURCE_LABELS[item.source]}</span>
                        <span className={`obx-lic-pill ${licenseTone(item)}`} title={item.license.label}>
                          {item.license.code === 'UNKNOWN' ? 'Verificar' : item.license.code}
                        </span>
                      </div>
                      <div className="mb-card-body">
                        <div className="mb-card-title" title={item.title}>{item.title}</div>
                        <div className="mb-card-meta">
                          <span className="obx-card-author">{item.author ?? SOURCE_LABELS[item.source]}</span>
                          {item.downloadable && (
                            <span className="obx-ready-dot" title="Disponível para importação direta">
                              <DownloadCloud size={10} />
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="obx-pagination">
              <button
                type="button"
                className="btn small"
                disabled={loadingList || offset <= 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                <ChevronLeft size={13} /> Anterior
              </button>
              <span className="obx-page-label">Página {pageNumber.toLocaleString('pt-BR')}</span>
              <button
                type="button"
                className="btn small"
                disabled={loadingList || offset >= maxOffset || items.length < PAGE_SIZE}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                Próxima <ChevronRight size={13} />
              </button>
            </div>
          </div>

          {/* Right: Preview, Metadata & Individual License Verifier */}
          <div className="obx-detail-pane">
            {!selectedItem ? (
              <div className="obx-state-box">
                <Eye size={20} style={{ opacity: 0.4 }} />
                <span>Selecione um modelo para ver detalhes, licença e pré-visualização.</span>
              </div>
            ) : (
              <>
                {/* Preview Box */}
                <div className="obx-preview-box">
                  {previewPayload ? (
                    <>
                      <ObjaversePreview3D
                        sceneObject={previewPayload.scene}
                        animations={previewPayload.animations}
                        playAnimation={playAnim}
                        wireframe={wireframe}
                      />
                      <div className="obx-preview-controls">
                        <button
                          type="button"
                          className={`btn tiny${wireframe ? ' primary' : ''}`}
                          title="Alternar malha aramada"
                          onClick={() => setWireframe((v) => !v)}
                        >
                          <Grid3x3 size={11} /> Arame
                        </button>
                        {previewPayload.animations.length > 0 && (
                          <button
                            type="button"
                            className="btn tiny"
                            onClick={() => setPlayAnim((v) => !v)}
                          >
                            {playAnim ? <Pause size={11} /> : <Play size={11} />}
                            {playAnim ? 'Pausar' : 'Animar'}
                          </button>
                        )}
                      </div>
                    </>
                  ) : showEmbed && selectedItem.embedUrl ? (
                    <iframe
                      title={selectedItem.title}
                      src={`${selectedItem.embedUrl}?autostart=1&ui_theme=dark`}
                      className="obx-embed-frame"
                      allow="autoplay; fullscreen; xr-spatial-tracking"
                      sandbox="allow-scripts allow-same-origin allow-popups"
                    />
                  ) : (
                    <div className="obx-preview-poster">
                      {selectedItem.thumbnail && !brokenThumbs.has(selectedItem.thumbnail) ? (
                        <img
                          src={selectedItem.thumbnail}
                          alt={selectedItem.title}
                          loading="eager"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={() => {
                            if (selectedItem.thumbnail) markThumbBroken(selectedItem.thumbnail);
                          }}
                        />
                      ) : (
                        <div className="obx-thumb-placeholder lg">
                          <Box size={34} />
                          <span>{SOURCE_LABELS[selectedItem.source]}</span>
                        </div>
                      )}
                      {downloading && (
                        <div className="obx-download-overlay">
                          <Loader2 size={20} className="net-spin" />
                          <span>
                            Baixando sob demanda…{' '}
                            {downloadProgress
                              ? downloadProgress.total > 0
                                ? `${Math.round((downloadProgress.loaded / downloadProgress.total) * 100)}%`
                                : formatBytes(downloadProgress.loaded)
                              : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Title & Source Actions */}
                <div className="obx-detail-header">
                  <div style={{ minWidth: 0 }}>
                    <h3 className="obx-detail-title">{selectedItem.title}</h3>
                    <div className="obx-detail-sub">
                      <span>{SOURCE_LABELS[selectedItem.source]}</span>
                      {selectedItem.author && <span>· {selectedItem.author}</span>}
                      {selectedItem.repo && <span>· {selectedItem.repo}</span>}
                    </div>
                  </div>
                  <a
                    href={selectedItem.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn tiny"
                    title="Abrir página original do asset"
                  >
                    <ExternalLink size={11} /> Fonte
                  </a>
                </div>

                {/* Preview trigger buttons */}
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {selectedItem.downloadable && !previewPayload && (
                    <button
                      type="button"
                      className="btn small"
                      disabled={downloading}
                      onClick={() => void handleDownloadAndPreview()}
                    >
                      {downloading ? <Loader2 size={12} className="net-spin" /> : <Eye size={12} />}
                      Carregar pré-visualização 3D
                    </button>
                  )}
                  {!selectedItem.downloadable && selectedItem.embedUrl && !showEmbed && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setShowEmbed(true)}
                    >
                      <Eye size={12} /> Abrir visualizador 3D
                    </button>
                  )}
                  {checkingMeta && (
                    <span className="muted" style={{ fontSize: 10.5 }}>
                      <Loader2 size={10} className="net-spin" /> Verificando disponibilidade…
                    </span>
                  )}
                </div>

                {downloadError && (
                  <div className="obx-error-box">
                    <AlertTriangle size={13} />
                    <span>{downloadError}</span>
                  </div>
                )}

                {/* Geometry & Hierarchy Specs */}
                {(previewPayload || selectedItem.faceCount !== null || selectedItem.vertexCount !== null) && (
                  <div className="obx-specs">
                    {previewPayload ? (
                      <>
                        <span><b>{previewPayload.meshCount}</b> malhas</span>
                        <span><b>{previewPayload.verts.toLocaleString('pt-BR')}</b> vért.</span>
                        <span><b>{previewPayload.faces.toLocaleString('pt-BR')}</b> tri.</span>
                        <span><b>{previewPayload.materials}</b> mat.</span>
                        <span><b>{previewPayload.bones}</b> ossos</span>
                        <span><b>{previewPayload.animations.length}</b> anim.</span>
                        <span><b>{formatBytes(previewPayload.sizeBytes)}</b></span>
                      </>
                    ) : (
                      <>
                        {selectedItem.vertexCount !== null && (
                          <span><b>{selectedItem.vertexCount.toLocaleString('pt-BR')}</b> vértices</span>
                        )}
                        {selectedItem.faceCount !== null && (
                          <span><b>{selectedItem.faceCount.toLocaleString('pt-BR')}</b> faces</span>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Individual License Verification Card */}
                <div className={`obx-license-card ${licenseTone(selectedItem)}`}>
                  <div className="row between" style={{ gap: 8 }}>
                    <div className="row" style={{ gap: 6 }}>
                      {renderLicenseIcon(selectedItem)}
                      <strong>Licença: {selectedItem.license.label}</strong>
                    </div>
                    {selectedItem.license.url && (
                      <a
                        href={selectedItem.license.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="obx-lic-link"
                      >
                        Ver termos <ExternalLink size={10} />
                      </a>
                    )}
                  </div>
                  <p className="obx-license-summary">{selectedItem.license.summary}</p>
                  <div className="obx-license-flags">
                    <span>
                      Comercial:{' '}
                      <b>
                        {selectedItem.license.commercialUse === 'allowed'
                          ? 'Permitido'
                          : selectedItem.license.commercialUse === 'restricted'
                            ? 'Restrito'
                            : 'Verificar'}
                      </b>
                    </span>
                    <span>
                      Crédito:{' '}
                      <b>
                        {selectedItem.license.attributionRequired === false
                          ? 'Opcional'
                          : selectedItem.license.attributionRequired === true
                            ? 'Obrigatório'
                            : 'Verificar'}
                      </b>
                    </span>
                    {selectedItem.license.shareAlike && <span><b>Share-Alike</b></span>}
                  </div>
                  {selectedItem.license.requiresReview && (
                    <label className="obx-lic-confirm">
                      <input
                        type="checkbox"
                        checked={licenseConfirmed}
                        onChange={(e) => setLicenseConfirmed(e.target.checked)}
                      />
                      <span>Verifiquei a licença individual deste asset e concordo com os termos.</span>
                    </label>
                  )}
                </div>

                {/* Scene Import Options */}
                {selectedItem.downloadable ? (
                  <div className="obx-import-box">
                    <div className="obx-import-grid">
                      <label className="mb-opt-col">
                        <span>Escala</span>
                        <SelectField
                          size="sm"
                          value={unitScale}
                          onChange={setUnitScale}
                          options={[
                            { value: 'auto', label: 'Automática' },
                            { value: '1', label: '1.0x (Metros)' },
                            { value: '0.01', label: '0.01x (cm → m)' },
                            { value: '0.1', label: '0.1x' },
                            { value: '10', label: '10x' },
                          ]}
                        />
                      </label>
                      <label className="mb-opt-col">
                        <span>Destino</span>
                        <SelectField
                          size="sm"
                          value={targetMode}
                          onChange={(v) => setTargetMode(v as 'root' | 'child' | 'bone' | 'replace')}
                          options={[
                            { value: 'root', label: 'Raiz da cena' },
                            ...(selectedSceneObj ? [{ value: 'child', label: `Filho de “${selectedSceneObj.name}”` }] : []),
                            ...(selectedArmature ? [{ value: 'bone', label: `Osso (${selectedArmature.name})` }] : []),
                            ...(selectedSceneObj?.kind === 'mesh' ? [{ value: 'replace', label: `Substituir “${selectedSceneObj.name}”` }] : []),
                          ]}
                        />
                      </label>
                      {targetMode === 'bone' && selectedArmature?.armature && (
                        <label className="mb-opt-col">
                          <span>Osso</span>
                          <SelectField
                            size="sm"
                            value={targetBoneId}
                            onChange={setTargetBoneId}
                            options={selectedArmature.armature.bones.map((b) => ({
                              value: b.id,
                              label: boneLabel(b.name),
                            }))}
                          />
                        </label>
                      )}
                    </div>
                    <div className="row" style={{ gap: 12, flexWrap: 'wrap', fontSize: 11 }}>
                      <label className="row" style={{ gap: 4 }}>
                        <input type="checkbox" checked={centerOrigin} onChange={(e) => setCenterOrigin(e.target.checked)} />
                        Centralizar XZ
                      </label>
                      <label className="row" style={{ gap: 4 }}>
                        <input type="checkbox" checked={placeOnFloor} onChange={(e) => setPlaceOnFloor(e.target.checked)} />
                        Apoiar no chão
                      </label>
                      {targetMode === 'replace' && (
                        <label className="row" style={{ gap: 4 }}>
                          <input type="checkbox" checked={keepTargetMaterial} onChange={(e) => setKeepTargetMaterial(e.target.checked)} />
                          Manter material
                        </label>
                      )}
                    </div>

                    <div className="obx-actions-row">
                      <button
                        type="button"
                        className="btn primary"
                        disabled={!canImport}
                        onClick={() => void handleImport(false)}
                      >
                        {importing ? (
                          <Loader2 size={13} className="net-spin" />
                        ) : (
                          <Check size={13} />
                        )}
                        {importing ? 'Importando…' : 'Importar para a Cena'}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={!canImport}
                        onClick={() => void handleImport(true)}
                      >
                        <BookmarkPlus size={13} /> Salvar na Biblioteca
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="obx-external-note">
                    <Bone size={13} style={{ flexShrink: 0 }} />
                    <div>
                      Este registro exige acesso direto na página oficial ({SOURCE_LABELS[selectedItem.source]}) para baixar o arquivo original.
                    </div>
                    <a
                      href={selectedItem.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn small"
                    >
                      <ExternalLink size={12} /> Abrir
                    </a>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
