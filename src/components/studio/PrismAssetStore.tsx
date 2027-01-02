import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { useSettings } from '../../settings/settingsStore';
import { SelectField, Toast, useToast } from '../ui/controls';
import { AssetStorePreview3D } from './AssetStorePreview3D';
import {
  STORE_CATEGORIES,
  checkFabFileAccess,
  downloadAuthorizedFabFile,
  fetchFabFeatured,
  fetchFabListingDetail,
  fetchFabStatus,
  formatCategoryLabel,
  formatDiscountEndDate,
  formatFileSize,
  formatPolyRange,
  loadFabFavorites,
  prismCategoryToAssetCategory,
  searchFabCatalog,
  toggleFabFavoriteItem,
  type FabAccessResponse,
  type FabFormatFileInfo,
  type FabFormatInfo,
  type FabLicenseFilter,
  type FabListingSummary,
  type FabPriceFilter,
  type FabSortOption,
  type FabStatusResponse,
  type StoreCategoryId,
} from '../../engine/store/fabStoreClient';
import {
  formatInstalledDate,
  formatSpeed,
  isJobActive,
  useFabDownloads,
  type FabDownloadJob,
  type FabInstalledAssetRecord,
} from '../../engine/store/fabDownloadManager';
import {
  buildLibraryItemFromSelection,
  instantiateAssetItem,
} from '../../engine/assets/assetLibrary';
import {
  deleteCustomAsset,
  listCustomAssets,
  renderAssetThumbnail,
  saveCustomAsset,
} from '../../storage/assetLibraryStorage';
import {
  SUPPORTED_MODEL_ACCEPT,
  SUPPORTED_SKYBOX_ACCEPT,
  importModelFiles,
  importSkyboxFiles,
} from '../../engine/io/modelIO';
import {
  expandPackageFiles,
  organizeImportedFilesInProjectFs,
  splitModelImportGroups,
} from '../../engine/io/packageImport';
import { audioEngine } from '../../engine/audio/audioEngine';
import { boneLabel } from '../../engine/rig/humanoid';
import { createEmptyProject } from '../../lib/utils';
import type { AssetLibraryItem, SceneObject } from '../../types';

type ImportedPayload = Awaited<ReturnType<typeof importModelFiles>>;
type TopSection = 'explore' | 'free' | 'downloads' | 'favorites' | 'imported';
type DetailMediaTab = 'gallery' | 'video' | '3d';

interface Props {
  onCloseStore?: () => void;
  initialCategory?: StoreCategoryId;
  initialTargetMode?: 'root' | 'bone' | 'replace';
  standalone?: boolean;
}

const IMPORTABLE_3D_EXT_RE = /\.(glb|gltf|fbx|obj|stl|dae|ply|3mf)$/i;
const AUDIO_EXT_RE = /\.(wav|mp3|ogg|flac|m4a)$/i;
const SKY_EXT_RE = /\.(hdr|exr)$/i;
const IMG_EXT_RE = /\.(png|jpe?g|webp)$/i;

export function PrismAssetStore({ onCloseStore, initialCategory, initialTargetMode, standalone = false }: Props) {
  const project = useStudio((s) => s.project);
  const isStandalone = standalone || !project;
  const selection = useStudio((s) => s.selection);
  const activeCollectionId = useStudio((s) => s.activeCollectionId);
  const importIntoTarget = useStudio((s) => s.importIntoTarget);
  const addTexture = useStudio((s) => s.addTexture);
  const addAudioClip = useStudio((s) => s.addAudioClip);
  const addImageSprite = useStudio((s) => s.addImageSprite);
  const mutate = useStudio((s) => s.mutate);

  const { message, show } = useToast();

  // Top navigation + category + search + filters
  const [topSection, setTopSection] = useState<TopSection>(
    initialCategory === 'imported' ? 'imported' : initialCategory === 'favorites' ? 'favorites' : 'explore',
  );
  const [category, setCategory] = useState<StoreCategoryId>(
    initialCategory && initialCategory !== 'imported' && initialCategory !== 'favorites' ? initialCategory : 'all',
  );
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [priceFilter, setPriceFilter] = useState<FabPriceFilter>('all');
  const [formatFilter, setFormatFilter] = useState<string>('all');
  const [licenseFilter, setLicenseFilter] = useState<FabLicenseFilter>('all');
  const [sortBy, setSortBy] = useState<FabSortOption>('relevance');
  const [only3D, setOnly3D] = useState(false);

  // Live Fab state
  const [fabStatus, setFabStatus] = useState<FabStatusResponse>({ ok: false, fabReachable: true });
  const [featured, setFeatured] = useState<FabListingSummary[]>([]);
  const [featuredIdx, setFeaturedIdx] = useState(0);
  const [fabItems, setFabItems] = useState<FabListingSummary[]>([]);
  const [fabNextCursor, setFabNextCursor] = useState<string | null>(null);
  const [fabLoading, setFabLoading] = useState(false);
  const [fabError, setFabError] = useState<string | null>(null);

  // Favorites + Local Imported Assets
  const [favorites, setFavorites] = useState<FabListingSummary[]>(() => loadFabFavorites());
  const [importedAssets, setImportedAssets] = useState<AssetLibraryItem[]>([]);
  const [brokenImages, setBrokenImages] = useState<Set<string>>(() => new Set());

  // Detail View State (Fab item or Imported item)
  const [selectedFab, setSelectedFab] = useState<FabListingSummary | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedImported, setSelectedImported] = useState<AssetLibraryItem | null>(null);
  const [detailTab, setDetailTab] = useState<DetailMediaTab>('gallery');
  const [galleryIdx, setGalleryIdx] = useState(0);
  const [selectedFormatCode, setSelectedFormatCode] = useState('');
  const [selectedFileUid, setSelectedFileUid] = useState('');
  const [accessState, setAccessState] = useState<FabAccessResponse | null>(null);
  const [checkingAccess, setCheckingAccess] = useState(false);

  // Persistent Fab download queue & installed registry
  const downloadJobs = useFabDownloads((s) => s.jobs);
  const installedRecords = useFabDownloads((s) => s.installed);
  const createDownloadJob = useFabDownloads((s) => s.createJob);
  const updateDownloadJob = useFabDownloads((s) => s.updateJob);
  const cancelDownloadJob = useFabDownloads((s) => s.cancelJob);
  const removeDownloadJob = useFabDownloads((s) => s.removeJob);
  const clearFinishedJobs = useFabDownloads((s) => s.clearFinishedJobs);
  const recordInstalled = useFabDownloads((s) => s.recordInstalled);
  const removeInstalledRecord = useFabDownloads((s) => s.removeInstalled);

  // Downloaded & parsed 3D preview cache for the currently open Fab listing
  const [previewPayload, setPreviewPayload] = useState<ImportedPayload | null>(null);
  const [previewSourceUid, setPreviewSourceUid] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [accessCheckNonce, setAccessCheckNonce] = useState(0);

  // Target mode for attaching/replacing in active scene
  const [targetMode, setTargetMode] = useState<'root' | 'bone' | 'replace'>(initialTargetMode ?? 'root');
  const [targetBoneId, setTargetBoneId] = useState('');

  // UI drawer state
  const [showFilters, setShowFilters] = useState(false);

  // Drag & drop
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const favoriteSet = useMemo(() => new Set(favorites.map((f) => f.uid)), [favorites]);
  const installedUidSet = useMemo(() => new Set(installedRecords.map((r) => r.listingUid)), [installedRecords]);
  const activeJobs = useMemo(() => downloadJobs.filter((j) => isJobActive(j.status)), [downloadJobs]);
  const activeDownloadCount = activeJobs.length;
  const hasFinishedJobs = useMemo(() => downloadJobs.some((j) => !isJobActive(j.status)), [downloadJobs]);
  const linkedLibraryIds = useMemo(
    () => new Set(installedRecords.map((r) => r.libraryItemId).filter((x): x is string => Boolean(x))),
    [installedRecords],
  );
  const totalInstalledCount = useMemo(
    () => installedRecords.length + importedAssets.filter((a) => !linkedLibraryIds.has(a.id)).length,
    [installedRecords.length, importedAssets, linkedLibraryIds],
  );

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (priceFilter !== 'all') n++;
    if (formatFilter !== 'all') n++;
    if (licenseFilter !== 'all') n++;
    if (sortBy !== 'relevance') n++;
    if (only3D) n++;
    return n;
  }, [priceFilter, formatFilter, licenseFilter, sortBy, only3D]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedFab) {
        setSelectedFab(null);
      } else if (selectedImported) {
        setSelectedImported(null);
      } else if (showFilters) {
        setShowFilters(false);
      } else if (onCloseStore) {
        onCloseStore();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedFab, selectedImported, showFilters, onCloseStore]);

  const markBrokenImage = useCallback((url: string) => {
    setBrokenImages((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!initialCategory) return;
    if (initialCategory === 'imported') setTopSection('imported');
    else if (initialCategory === 'favorites') setTopSection('favorites');
    else {
      setTopSection('explore');
      setCategory(initialCategory);
    }
  }, [initialCategory]);

  useEffect(() => {
    if (initialTargetMode) setTargetMode(initialTargetMode);
  }, [initialTargetMode]);

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(id);
  }, [search]);

  useEffect(() => {
    void fetchFabStatus().then(setFabStatus);
    void fetchFabFeatured().then((res) => {
      if (res.ok && res.results.length) setFeatured(res.results);
    });
    void listCustomAssets().then(setImportedAssets);
  }, []);

  // Auto-advance hero banner gently
  useEffect(() => {
    if (featured.length <= 1 || selectedFab || selectedImported || topSection !== 'explore' || debouncedSearch) return;
    const id = window.setInterval(() => {
      setFeaturedIdx((i) => (i + 1) % featured.length);
    }, 8000);
    return () => window.clearInterval(id);
  }, [featured.length, selectedFab, selectedImported, topSection, debouncedSearch]);

  // Load real live Fab catalog results
  const loadFabResults = useCallback(async (cursor = '', append = false) => {
    if (topSection === 'imported' || topSection === 'favorites' || topSection === 'downloads') return;
    setFabLoading(true);
    setFabError(null);
    const effectivePrice: FabPriceFilter = topSection === 'free' ? 'free' : priceFilter;
    const res = await searchFabCatalog({
      q: debouncedSearch,
      category,
      format: formatFilter,
      license: licenseFilter,
      priceFilter: effectivePrice,
      has3dPreview: only3D,
      sort: sortBy,
      cursor,
      count: 24,
    });
    setFabLoading(false);
    if (!res.ok) {
      setFabError(res.error ?? 'Falha ao consultar o catálogo oficial da Epic Games Fab.');
      if (!append) setFabItems([]);
      return;
    }
    setFabItems((prev) => {
      if (!append) return res.results;
      const seen = new Set(prev.map((x) => x.uid));
      return [...prev, ...res.results.filter((x) => !seen.has(x.uid))];
    });
    setFabNextCursor(res.nextCursor);
  }, [topSection, category, debouncedSearch, formatFilter, licenseFilter, priceFilter, only3D, sortBy]);

  useEffect(() => {
    void loadFabResults('', false);
  }, [loadFabResults]);

  // Scene armatures / selected mesh helpers
  const armatures = useMemo(
    () => (project?.objects ?? []).filter((o) => o.kind === 'armature' && o.armature),
    [project?.objects],
  );
  const selectedObj: SceneObject | null = useMemo(() => {
    if (!project || !selection.objectIds.length) return null;
    return project.objects.find((o) => o.id === selection.objectIds[0]) ?? null;
  }, [project, selection.objectIds]);
  const selectedArmature = useMemo(() => {
    if (!armatures.length) return null;
    return (
      (selectedObj?.kind === 'armature' ? selectedObj : null)
      ?? (selectedObj?.skin ? armatures.find((a) => a.id === selectedObj.skin!.armatureId) : null)
      ?? armatures[0]
    );
  }, [armatures, selectedObj]);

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

  const openFabDetail = useCallback((item: FabListingSummary, initialTab: DetailMediaTab = 'gallery') => {
    setSelectedImported(null);
    setSelectedFab(item);
    setDetailTab(initialTab);
    setGalleryIdx(0);
    setAccessState(null);
    setPreviewPayload((cur) => (previewSourceUid === item.uid ? cur : null));
    setDetailLoading(true);
    setSelectedFormatCode('');
    setSelectedFileUid('');

    void fetchFabListingDetail(item.uid).then((res) => {
      const full = res.ok && res.listing ? res.listing : item;
      setSelectedFab((cur) => (cur?.uid === item.uid ? full : cur));
      setDetailLoading(false);
      const preferredFmt =
        full.formats.find((f) => f.code === 'glb' && f.files.length > 0)
        ?? full.formats.find((f) => f.prismCompatible && f.files.length > 0)
        ?? full.formats.find((f) => f.files.length > 0)
        ?? full.formats[0];
      setSelectedFormatCode(preferredFmt?.code ?? '');
      setSelectedFileUid(preferredFmt?.files[0]?.uid ?? '');
    });
  }, [previewSourceUid]);

  // Verify real download availability on Fab whenever selected listing/format/file changes
  useEffect(() => {
    if (!selectedFab || !selectedFormatCode || !selectedFileUid) {
      setAccessState(null);
      return;
    }
    let cancelled = false;
    setCheckingAccess(true);
    void checkFabFileAccess(selectedFab.uid, selectedFormatCode, selectedFileUid).then((res) => {
      if (cancelled) return;
      setCheckingAccess(false);
      setAccessState(res);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedFab?.uid, selectedFormatCode, selectedFileUid, accessCheckNonce]);

  const handleToggleFavorite = useCallback((item: FabListingSummary, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setFavorites((prev) => {
      const { next, added } = toggleFabFavoriteItem(prev, item);
      show(added ? `“${item.title}” adicionado aos favoritos.` : `“${item.title}” removido dos favoritos.`, {
        variant: 'info',
      });
      return next;
    });
  }, [show]);

  const refreshImported = useCallback(async () => {
    const updated = await listCustomAssets();
    setImportedAssets(updated);
  }, []);

  const commitPayloadToScene = useCallback(async (
    payload: ImportedPayload,
    label: string,
    cat: StoreCategoryId,
  ): Promise<AssetLibraryItem | null> => {
    if (project) {
      const colId = activeCollectionId ?? project.collections[0]?.id ?? 'col_default';
      const effectiveTargetId =
        targetMode === 'bone'
          ? (selectedArmature?.id ?? null)
          : targetMode === 'replace'
            ? (selectedObj?.id ?? null)
            : null;

      importIntoTarget(payload, {
        mode: targetMode,
        targetObjectId: effectiveTargetId,
        boneId: targetMode === 'bone' ? targetBoneId : null,
        collectionId: colId,
      });
    }

    const hostProject = project ?? createEmptyProject('Biblioteca');
    const thumb = renderAssetThumbnail(payload.objects, payload.materials);
    const saved = buildLibraryItemFromSelection(
      {
        ...hostProject,
        objects: payload.objects,
        materials: payload.materials,
        textures: payload.textures,
        actions: payload.actions,
      },
      payload.objects.map((o) => o.id),
      label.replace(/\.[^.]+$/, ''),
      prismCategoryToAssetCategory(cat),
      thumb,
    );
    await saveCustomAsset(saved);
    await refreshImported();
    return saved;
  }, [project, activeCollectionId, targetMode, selectedArmature, selectedObj, targetBoneId, importIntoTarget, refreshImported]);

  const handleImportFilesUniversal = useCallback(async (rawFiles: File[], sourceLabel?: string, cat: StoreCategoryId = 'imported') => {
    if (!rawFiles.length) return;
    setBusyAction(true);
    try {
      const colId = activeCollectionId ?? project?.collections[0]?.id ?? 'col_default';
      const expanded = await expandPackageFiles(rawFiles);
      const files = expanded.files.length ? expanded.files : rawFiles;
      const modelFiles = files.filter((f) => IMPORTABLE_3D_EXT_RE.test(f.name));
      const audioFiles = files.filter((f) => AUDIO_EXT_RE.test(f.name));
      const skyboxFiles = files.filter((f) => SKY_EXT_RE.test(f.name));
      const imgFiles = files.filter((f) => IMG_EXT_RE.test(f.name));

      let importedCount = 0;

      if (modelFiles.length > 0) {
        const groups = splitModelImportGroups(files);
        for (const grp of groups) {
          const payload = await importModelFiles(grp, colId, useSettings.getState().importDefaults);
          await commitPayloadToScene(payload, sourceLabel ?? grp[0].name, cat);
          if (groups.length === 1) {
            setPreviewPayload(payload);
            setPreviewSourceUid(selectedFab?.uid ?? 'local');
          }
          importedCount += payload.objects.length;
        }
        if (project) {
          await organizeImportedFilesInProjectFs(project.id, expanded).catch(() => {});
        }
      }

      if (project && skyboxFiles.length > 0) {
        const sky = await importSkyboxFiles(skyboxFiles);
        mutate('Importar Ambiente HDRI', (p) => {
          p.environment.background = 'skybox';
          p.environment.skybox = sky;
        });
        importedCount += 1;
      }

      if (project) {
        for (const af of audioFiles) {
          const clip = await audioEngine.createClipFromFile(af, af.name.replace(/\.[^.]+$/, ''), 0, 'sfx', 0);
          addAudioClip(clip);
          importedCount += 1;
        }
      }

      if (project && modelFiles.length === 0 && imgFiles.length > 0) {
        for (const imf of imgFiles) {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const rd = new FileReader();
            rd.onload = () => resolve(String(rd.result));
            rd.onerror = () => reject(new Error('Falha ao ler imagem'));
            rd.readAsDataURL(imf);
          });
          if (project.engineMode === '2d') addImageSprite(imf.name, dataUrl, 512, 512);
          else addTexture(imf.name, dataUrl, 512, 512);
          importedCount += 1;
        }
      }

      if (!project && importedCount === 0 && (skyboxFiles.length > 0 || audioFiles.length > 0 || imgFiles.length > 0)) {
        show('Abra um projeto para importar texturas, áudios ou skyboxes diretamente na cena.', {
          title: 'PRISM Asset Store',
          variant: 'info',
        });
        return;
      }

      show(
        importedCount > 0
          ? project
            ? `${importedCount} recurso(s) importado(s) diretamente para o projeto.`
            : `${importedCount} modelo(s) salvo(s) em Meus Assets.`
          : 'Nenhum arquivo compatível encontrado no pacote.',
        { title: 'PRISM Asset Store', variant: importedCount > 0 ? 'success' : 'warning' },
      );
    } catch (e: any) {
      show(e?.message ?? 'Falha ao importar arquivo.', {
        title: 'Erro de importação',
        variant: 'error',
      });
    } finally {
      setBusyAction(false);
    }
  }, [project, activeCollectionId, commitPayloadToScene, mutate, addAudioClip, addImageSprite, addTexture, selectedFab?.uid, show]);

  const startFabDownloadAndInstall = useCallback(async (
    listing: FabListingSummary,
    fmt: FabFormatInfo,
    fileMeta: FabFormatFileInfo,
    mode: 'preview' | 'import' = 'import',
  ) => {
    const targetProjectId = project?.id ?? 'library';
    const targetProjectName = project?.name ?? 'Biblioteca';
    const licenseLabel = (() => {
      const lic = listing.licenses[0];
      if (!lic) return listing.isFree ? 'Gratuito Fab' : 'Padrão Fab';
      if (lic.isCc0) return 'CC0';
      if (lic.isCc) return 'CC BY 4.0';
      return `Fab ${lic.name || 'Standard'}`;
    })();

    const { jobId, signal } = createDownloadJob({
      listing,
      formatCode: fmt.code,
      formatName: fmt.name,
      fileUid: fileMeta.uid,
      fileName: fileMeta.name,
      totalBytes: fileMeta.fileSize ?? 0,
      projectId: targetProjectId,
      projectName: targetProjectName,
    });

    let lastTick = performance.now();
    let lastBytes = 0;
    let smoothedSpeed = 0;

    try {
      updateDownloadJob(jobId, {
        status: 'downloading',
        phaseLabel: mode === 'preview' ? 'Baixando prévia 3D da Fab…' : 'Baixando da Epic Games Fab…',
      });

      const file = await downloadAuthorizedFabFile(
        listing.uid,
        fmt.code,
        fileMeta.uid,
        fileMeta.name,
        (loaded, total) => {
          const now = performance.now();
          const dt = (now - lastTick) / 1000;
          if (dt >= 0.2) {
            const inst = (loaded - lastBytes) / dt;
            smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.6 + inst * 0.4 : inst;
            lastTick = now;
            lastBytes = loaded;
          }
          updateDownloadJob(jobId, {
            loadedBytes: loaded,
            totalBytes: total || fileMeta.fileSize || 0,
            speedBps: smoothedSpeed,
          });
        },
        signal,
      );

      if (signal.aborted) {
        updateDownloadJob(jobId, {
          status: 'cancelled',
          phaseLabel: 'Download cancelado',
          speedBps: 0,
          finishedAt: Date.now(),
        });
        return;
      }

      updateDownloadJob(jobId, {
        status: 'extracting',
        phaseLabel: 'Extraindo pacote e verificando malhas…',
        speedBps: 0,
        loadedBytes: file.size,
        totalBytes: Math.max(file.size, fileMeta.fileSize ?? 0),
      });

      const expanded = await expandPackageFiles([file]);
      const files = expanded.files.length ? expanded.files : [file];
      const modelFiles = files.filter((f) => IMPORTABLE_3D_EXT_RE.test(f.name));

      if (modelFiles.length > 0) {
        const colId = activeCollectionId ?? project?.collections[0]?.id ?? 'col_default';
        const groups = splitModelImportGroups(files);
        const importDefaults = useSettings.getState().importDefaults;

        if (mode === 'import') {
          updateDownloadJob(jobId, {
            status: 'installing',
            phaseLabel: project ? `Instalando em “${project.name}”…` : 'Salvando em Meus Assets…',
          });
          let totalImportedObjects = 0;
          let firstSavedItem: AssetLibraryItem | null = null;
          let firstPayload: ImportedPayload | null = null;

          for (let gi = 0; gi < groups.length; gi++) {
            if (signal.aborted) {
              updateDownloadJob(jobId, {
                status: 'cancelled',
                phaseLabel: 'Download cancelado',
                speedBps: 0,
                finishedAt: Date.now(),
              });
              return;
            }
            const grp = groups[gi];
            if (groups.length > 1) {
              updateDownloadJob(jobId, {
                status: 'installing',
                phaseLabel: `Importando modelo ${gi + 1} de ${groups.length}…`,
              });
            }
            const payload = await importModelFiles(grp, colId, importDefaults);
            if (gi === 0) firstPayload = payload;
            const grpLabel = groups.length > 1 ? `${listing.title} · ${grp[0].name.replace(/\.[^.]+$/, '')}` : listing.title;
            const savedItem = await commitPayloadToScene(payload, grpLabel, listing.prismCategory);
            if (!firstSavedItem && savedItem) firstSavedItem = savedItem;
            totalImportedObjects += payload.objects.length;
          }

          if (firstPayload) {
            const previewRef = firstPayload;
            setSelectedFab((cur) => {
              if (cur?.uid === listing.uid) {
                setPreviewPayload(previewRef);
                setPreviewSourceUid(listing.uid);
                setDetailTab('3d');
              }
              return cur;
            });
          }

          if (project) {
            await organizeImportedFilesInProjectFs(project.id, expanded).catch(() => {});
          }
          const installedRec = recordInstalled({
            listingUid: listing.uid,
            libraryItemId: firstSavedItem?.id ?? null,
            title: listing.title,
            creator: listing.creator,
            thumbnailUrl: listing.thumbnailSmallUrl ?? listing.thumbnailUrl,
            category: listing.prismCategory,
            formatCode: fmt.code,
            formatName: fmt.name,
            fileUid: fileMeta.uid,
            fileName: fileMeta.name,
            fileSize: file.size || fileMeta.fileSize || 0,
            licenseLabel,
            isFree: listing.isFree,
            projectId: targetProjectId,
            projectName: targetProjectName,
            objectCount: totalImportedObjects,
            fabUrl: listing.fabUrl,
          });
          updateDownloadJob(jobId, {
            status: 'installed',
            phaseLabel: project ? `Instalado em “${project.name}”` : 'Salvo em Meus Assets',
            finishedAt: Date.now(),
            installedRecordId: installedRec.id,
            libraryItemId: firstSavedItem?.id ?? null,
            importedObjectCount: totalImportedObjects,
          });
          show(
            project
              ? `“${listing.title}” baixado e instalado no projeto.`
              : `“${listing.title}” salvo na sua biblioteca (Meus Assets).`,
            {
              title: project ? 'Asset instalado' : 'Salvo na biblioteca',
              variant: 'success',
            },
          );
        } else {
          const payload = await importModelFiles(groups[0], colId, importDefaults);
          setSelectedFab((cur) => {
            if (cur?.uid === listing.uid) {
              setPreviewPayload(payload);
              setPreviewSourceUid(listing.uid);
              setDetailTab('3d');
            }
            return cur;
          });
          updateDownloadJob(jobId, {
            status: 'installed',
            phaseLabel: 'Prévia 3D carregada',
            finishedAt: Date.now(),
          });
          show(`Prévia 3D de “${listing.title}” pronta!`, { variant: 'success' });
        }
      } else if (mode === 'import') {
        updateDownloadJob(jobId, {
          status: 'installing',
          phaseLabel: project ? 'Importando texturas/áudio para o projeto…' : 'Registrando asset na biblioteca…',
        });
        await handleImportFilesUniversal(files, listing.title, listing.prismCategory);
        const installedRec = recordInstalled({
          listingUid: listing.uid,
          libraryItemId: null,
          title: listing.title,
          creator: listing.creator,
          thumbnailUrl: listing.thumbnailSmallUrl ?? listing.thumbnailUrl,
          category: listing.prismCategory,
          formatCode: fmt.code,
          formatName: fmt.name,
          fileUid: fileMeta.uid,
          fileName: fileMeta.name,
          fileSize: file.size || fileMeta.fileSize || 0,
          licenseLabel,
          isFree: listing.isFree,
          projectId: targetProjectId,
          projectName: targetProjectName,
          objectCount: 1,
          fabUrl: listing.fabUrl,
        });
        updateDownloadJob(jobId, {
          status: 'installed',
          phaseLabel: project ? `Instalado em “${project.name}”` : 'Salvo em Meus Assets',
          finishedAt: Date.now(),
          installedRecordId: installedRec.id,
        });
      } else {
        updateDownloadJob(jobId, {
          status: 'installed',
          phaseLabel: 'Pacote sem malha 3D direta',
          finishedAt: Date.now(),
        });
        show('Este pacote contém texturas/arquivos sem malha 3D direta para visualização.', {
          variant: 'info',
        });
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal.aborted) {
        updateDownloadJob(jobId, {
          status: 'cancelled',
          phaseLabel: 'Download cancelado',
          speedBps: 0,
          finishedAt: Date.now(),
        });
        return;
      }
      const msg = err?.message ?? 'Não foi possível transferir este asset da Fab.';
      updateDownloadJob(jobId, {
        status: 'error',
        phaseLabel: 'Falha no download',
        error: msg,
        speedBps: 0,
        finishedAt: Date.now(),
      });
      show(msg, { title: 'Download Fab', variant: 'error' });
    }
  }, [
    project,
    activeCollectionId,
    createDownloadJob,
    updateDownloadJob,
    commitPayloadToScene,
    recordInstalled,
    handleImportFilesUniversal,
    show,
  ]);

  /** Downloads an authorized Fab asset via server proxy, parses it, and either previews in 3D or imports directly */
  const handleAuthorizedFabTransfer = useCallback(async (mode: 'preview' | 'import', forceRedownload = false) => {
    if (!selectedFab || !selectedFormatCode || !selectedFileUid) return;
    const fmt = selectedFab.formats.find((f) => f.code === selectedFormatCode);
    const fileMeta = fmt?.files.find((fl) => fl.uid === selectedFileUid) ?? fmt?.files[0];
    if (!fmt || !fileMeta) return;

    // Reuse already-downloaded parsed payload if available for instant install!
    if (mode === 'import' && !forceRedownload && previewPayload && previewSourceUid === selectedFab.uid) {
      setBusyAction(true);
      try {
        const savedItem = await commitPayloadToScene(previewPayload, selectedFab.title, selectedFab.prismCategory);
        const lic = selectedFab.licenses[0];
        recordInstalled({
          listingUid: selectedFab.uid,
          libraryItemId: savedItem?.id ?? null,
          title: selectedFab.title,
          creator: selectedFab.creator,
          thumbnailUrl: selectedFab.thumbnailSmallUrl ?? selectedFab.thumbnailUrl,
          category: selectedFab.prismCategory,
          formatCode: fmt.code,
          formatName: fmt.name,
          fileUid: fileMeta.uid,
          fileName: fileMeta.name,
          fileSize: fileMeta.fileSize ?? 0,
          licenseLabel: !lic ? (selectedFab.isFree ? 'Gratuito Fab' : 'Padrão Fab') : lic.isCc0 ? 'CC0' : lic.isCc ? 'CC BY 4.0' : `Fab ${lic.name || 'Standard'}`,
          isFree: selectedFab.isFree,
          projectId: project?.id ?? 'library',
          projectName: project?.name ?? 'Biblioteca',
          objectCount: previewPayload.objects.length,
          fabUrl: selectedFab.fabUrl,
        });
        show(
          project
            ? `“${selectedFab.title}” instalado diretamente no projeto.`
            : `“${selectedFab.title}” salvo em Meus Assets.`,
          {
            title: project ? 'Asset instalado' : 'Salvo na biblioteca',
            variant: 'success',
          },
        );
      } finally {
        setBusyAction(false);
      }
      return;
    }

    await startFabDownloadAndInstall(selectedFab, fmt, fileMeta, mode);
  }, [
    project,
    selectedFab,
    selectedFormatCode,
    selectedFileUid,
    previewPayload,
    previewSourceUid,
    commitPayloadToScene,
    recordInstalled,
    startFabDownloadAndInstall,
    show,
  ]);

  /** Card quick action: checks Fab authorization directly and installs without opening external site */
  const quickDownloadFromCard = useCallback(async (item: FabListingSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    show(`Verificando disponibilidade de “${item.title}”…`, { variant: 'info' });
    const detailRes = await fetchFabListingDetail(item.uid);
    const full = detailRes.ok && detailRes.listing ? detailRes.listing : item;
    const preferredFmt =
      full.formats.find((f) => f.code === 'glb' && f.files.length > 0)
      ?? full.formats.find((f) => f.prismCompatible && f.files.length > 0);
    const fileMeta = preferredFmt?.files[0];

    if (!preferredFmt || !fileMeta) {
      openFabDetail(full, 'gallery');
      return;
    }

    const access = await checkFabFileAccess(full.uid, preferredFmt.code, fileMeta.uid);
    if (access.authorized) {
      void startFabDownloadAndInstall(full, preferredFmt, fileMeta, 'import');
    } else {
      openFabDetail(full, 'gallery');
      show(
        access.reason || 'Este asset não permite download direto. Importe um arquivo local se já o possuir.',
        { variant: 'info' },
      );
    }
  }, [openFabDetail, startFabDownloadAndInstall, show]);

  const retryDownloadJob = useCallback(async (job: FabDownloadJob) => {
    const res = await fetchFabListingDetail(job.listingUid);
    if (!res.ok || !res.listing) {
      show(res.error || 'Não foi possível consultar o asset na Fab.', { variant: 'error' });
      return;
    }
    const fmt = res.listing.formats.find((f) => f.code === job.formatCode)
      ?? res.listing.formats.find((f) => f.prismCompatible && f.files.length > 0);
    const fileMeta = fmt?.files.find((fl) => fl.uid === job.fileUid) ?? fmt?.files[0];
    if (!fmt || !fileMeta) {
      show('Formato não está mais disponível na Fab.', { variant: 'error' });
      return;
    }
    removeDownloadJob(job.id);
    await startFabDownloadAndInstall(res.listing, fmt, fileMeta, 'import');
  }, [removeDownloadJob, startFabDownloadAndInstall, show]);

  const reinstallInstalledAsset = useCallback(async (rec: FabInstalledAssetRecord) => {
    show(`Iniciando reinstalação de “${rec.title}”…`, { variant: 'info' });
    const res = await fetchFabListingDetail(rec.listingUid);
    if (!res.ok || !res.listing) {
      show(res.error || 'Não foi possível localizar o asset na Fab.', { variant: 'error' });
      return;
    }
    const fmt = res.listing.formats.find((f) => f.code === rec.formatCode)
      ?? res.listing.formats.find((f) => f.prismCompatible && f.files.length > 0);
    const fileMeta = fmt?.files.find((fl) => fl.uid === rec.fileUid) ?? fmt?.files[0];
    if (!fmt || !fileMeta) {
      show('Formato original indisponível na Fab.', { variant: 'error' });
      return;
    }
    await startFabDownloadAndInstall(res.listing, fmt, fileMeta, 'import');
  }, [startFabDownloadAndInstall, show]);

  const importSavedItem = useCallback((item: AssetLibraryItem, mode: 'root' | 'bone' | 'replace' = 'root') => {
    if (!project) {
      show('Abra um projeto para inserir este asset na cena.', {
        title: 'Meus Assets',
        variant: 'info',
      });
      return;
    }
    const colId = activeCollectionId ?? project.collections[0]?.id ?? 'col_default';
    if (mode === 'bone') {
      if (!selectedArmature?.armature) {
        show('Selecione um personagem com esqueleto na cena para acoplar.', { variant: 'info' });
        return;
      }
      const bone = targetBoneId || selectedArmature.armature.bones[0]?.id;
      if (!bone) return;
      const payload = instantiateAssetItem(item, selectedArmature.collectionId);
      importIntoTarget(payload, { mode: 'bone', targetObjectId: selectedArmature.id, boneId: bone, collectionId: selectedArmature.collectionId });
      show(`“${item.name}” acoplado a ${selectedArmature.name}.`, { variant: 'success' });
      return;
    }
    if (mode === 'replace') {
      if (!selectedObj || selectedObj.kind !== 'mesh') {
        show('Selecione uma malha na cena para substituir.', { variant: 'info' });
        return;
      }
      const payload = instantiateAssetItem(item, selectedObj.collectionId);
      importIntoTarget(payload, { mode: 'replace', targetObjectId: selectedObj.id });
      show(`Geometria de “${selectedObj.name}” substituída.`, { variant: 'success' });
      return;
    }
    const payload = instantiateAssetItem(item, colId);
    importIntoTarget(payload, { mode: 'root', collectionId: colId });
    show(`“${item.name}” inserido na cena.`, { variant: 'success' });
  }, [project, activeCollectionId, selectedArmature, selectedObj, targetBoneId, importIntoTarget, show]);

  const filteredFavorites = useMemo(() => {
    const q = search.trim().toLowerCase();
    return favorites.filter((it) => {
      if (!q) return true;
      return (
        it.title.toLowerCase().includes(q)
        || it.creator.toLowerCase().includes(q)
        || it.categoryName.toLowerCase().includes(q)
      );
    });
  }, [favorites, search]);

  const filteredInstalledFab = useMemo(() => {
    const q = search.trim().toLowerCase();
    return installedRecords.filter((it) => {
      if (!q) return true;
      return (
        it.title.toLowerCase().includes(q)
        || it.creator.toLowerCase().includes(q)
        || it.formatName.toLowerCase().includes(q)
        || (it.projectName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [installedRecords, search]);

  const filteredImportedLocal = useMemo(() => {
    const q = search.trim().toLowerCase();
    return importedAssets.filter((it) => {
      if (linkedLibraryIds.has(it.id)) return false;
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q)
        || (it.description?.toLowerCase().includes(q) ?? false)
        || it.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [importedAssets, linkedLibraryIds, search]);

  const hasActiveFilters =
    debouncedSearch.trim().length > 0
    || category !== 'all'
    || priceFilter !== 'all'
    || formatFilter !== 'all'
    || licenseFilter !== 'all'
    || sortBy !== 'relevance'
    || only3D;

  const showHero =
    !selectedFab
    && !selectedImported
    && topSection === 'explore'
    && !hasActiveFilters
    && featured.length > 0;

  const activeFeatured = featured[featuredIdx % Math.max(1, featured.length)] ?? null;
  const activeFormatObj = selectedFab?.formats.find((f) => f.code === selectedFormatCode) ?? selectedFab?.formats[0];
  const activeJobForSelected = selectedFab
    ? downloadJobs.find((j) => j.listingUid === selectedFab.uid && isJobActive(j.status)) ?? null
    : null;
  const installedForSelected = selectedFab
    ? installedRecords.find((r) => r.listingUid === selectedFab.uid) ?? null
    : null;
  const activeGallery = selectedFab
    ? (selectedFab.previewImages.length
        ? selectedFab.previewImages
        : selectedFab.thumbnailUrl
          ? [selectedFab.thumbnailUrl]
          : []
      ).filter((u) => !brokenImages.has(u))
    : [];

  const renderPrice = (item: FabListingSummary, large = false) => {
    const cls = large ? 'fab-detail-price tabular-nums' : 'fab-card-price tabular-nums';
    if (item.isDiscounted && item.originalPriceFormatted) {
      return (
        <span className={cls}>
          <s className="fab-price-strike">{item.originalPriceFormatted}</s>
          <span className={item.isFree ? 'fab-price-free' : 'fab-price-current'}>
            {item.priceFormatted}
          </span>
        </span>
      );
    }
    return (
      <span className={`${cls} ${item.isFree ? 'fab-price-free' : 'fab-price-current'}`}>
        {item.priceFormatted}
      </span>
    );
  };

  const renderFabCard = (item: FabListingSummary) => {
    const thumb = (item.thumbnailSmallUrl ?? item.thumbnailUrl);
    const validThumb = thumb && !brokenImages.has(thumb) ? thumb : null;
    const isFav = favoriteSet.has(item.uid);
    const isInstalled = installedUidSet.has(item.uid);
    const activeJob = downloadJobs.find((j) => j.listingUid === item.uid && isJobActive(j.status));
    const cornerLabel = isInstalled
      ? 'Instalado'
      : item.isDiscounted && item.discountPercent > 0
        ? `-${item.discountPercent}%`
        : item.has3DPreview
          ? '3D'
          : item.videoPreviewUrl
            ? 'Vídeo'
            : null;

    return (
      <article
        key={item.uid}
        className="fab-card"
        onClick={() => openFabDetail(item, 'gallery')}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openFabDetail(item, 'gallery');
          }
        }}
      >
        <div className="fab-card-media">
          {validThumb ? (
            <img
              src={validThumb}
              alt={item.title}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => markBrokenImage(validThumb)}
            />
          ) : (
            <div className="fab-card-fallback">
              <PrismIcons.Cube size={24} />
              <span>{formatCategoryLabel(item.prismCategory)}</span>
            </div>
          )}
          <div className="fab-card-scrim" aria-hidden="true" />
          {cornerLabel && (
            <span
              className={`fab-card-corner${isInstalled ? ' is-installed' : item.isDiscounted ? ' is-sale' : ''}`}
            >
              {cornerLabel}
            </span>
          )}
          <button
            type="button"
            className={`fab-card-fav${isFav ? ' active' : ''}`}
            aria-label={isFav ? 'Remover dos favoritos' : 'Salvar nos favoritos'}
            title={isFav ? 'Remover dos favoritos' : 'Favoritar'}
            onClick={(e) => handleToggleFavorite(item, e)}
          >
            <PrismIcons.Heart size={13} />
          </button>
        </div>

        <div className="fab-card-body">
          <h3 className="fab-card-title" title={item.title}>{item.title}</h3>
          <div className="fab-card-sub">
            {item.rating !== null ? (
              <span className="fab-card-rating tabular-nums">
                <PrismIcons.Star size={11} />
                <span>{item.rating.toFixed(1)}</span>
                {item.reviewCount > 0 && (
                  <span className="fab-card-reviews">({item.reviewCount})</span>
                )}
              </span>
            ) : (
              <span className="fab-card-format">
                {item.prismImportableFormats.length > 0
                  ? item.prismImportableFormats.slice(0, 2).join(' · ').toUpperCase()
                  : formatCategoryLabel(item.prismCategory)}
              </span>
            )}
            <span className="fab-card-creator" title={item.creator}>{item.creator}</span>
          </div>
          <div className="fab-card-footer">
            {renderPrice(item)}
            <button
              type="button"
              className={`fab-card-action${isInstalled ? ' is-installed' : activeJob ? ' is-busy' : ''}`}
              aria-label={
                activeJob
                  ? `Baixando ${item.title}`
                  : isInstalled
                    ? `Reinstalar ${item.title}`
                    : `Baixar e instalar ${item.title}`
              }
              title={
                activeJob
                  ? `${activeJob.phaseLabel}`
                  : isInstalled
                    ? 'Já instalado — clique para reinstalar'
                    : item.isFree
                      ? (isStandalone ? 'Baixar e salvar na biblioteca' : 'Baixar e instalar no projeto')
                      : 'Verificar licença e instalar'
              }
              onClick={(e) => {
                if (activeJob) {
                  e.stopPropagation();
                  setSelectedFab(null);
                  setSelectedImported(null);
                  setTopSection('downloads');
                  return;
                }
                void quickDownloadFromCard(item, e);
              }}
            >
              {activeJob ? (
                <PrismIcons.Clock size={13} />
              ) : isInstalled ? (
                <PrismIcons.Check size={13} />
              ) : (
                <PrismIcons.Download size={13} />
              )}
            </button>
          </div>
        </div>
      </article>
    );
  };

  const resetAllFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setCategory('all');
    setPriceFilter('all');
    setFormatFilter('all');
    setLicenseFilter('all');
    setSortBy('relevance');
    setOnly3D(false);
  };

  const categoryTiles: Array<{ id: StoreCategoryId; label: string; icon: React.ReactNode }> = [
    { id: 'models', label: 'Modelos 3D', icon: <PrismIcons.Cube size={20} /> },
    { id: 'characters', label: 'Personagens', icon: <PrismIcons.Person size={20} /> },
    { id: 'environments', label: 'Cenários', icon: <PrismIcons.Terrain size={20} /> },
    { id: 'vehicles', label: 'Veículos', icon: <PrismIcons.Rocket size={20} /> },
    { id: 'materials', label: 'Materiais', icon: <PrismIcons.Palette size={20} /> },
    { id: 'animations', label: 'Animações', icon: <PrismIcons.Play size={20} /> },
    { id: 'vfx', label: 'Efeitos (VFX)', icon: <PrismIcons.Sparkles size={20} /> },
    { id: 'audio', label: 'Áudios', icon: <PrismIcons.Music size={20} /> },
  ];

  useEffect(() => {
    if (!onCloseStore) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedFab) setSelectedFab(null);
        else if (selectedImported) setSelectedImported(null);
        else onCloseStore();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCloseStore, selectedFab, selectedImported]);

  return (
    <div
      className="fab-store-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && onCloseStore) onCloseStore();
      }}
    >
    <div
      className={`fab-store${dragOver ? ' drag-over' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Asset Store"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files?.length) {
          void handleImportFilesUniversal(Array.from(e.dataTransfer.files));
        }
      }}
    >
      {/* Left Navigation Sidebar — no app logo, original PRISM dark colors */}
      <aside className="fab-sidebar" aria-label="Navegação da loja">
        <div className="fab-side-group">
          <button
            type="button"
            className={`fab-side-item${topSection === 'explore' && !selectedFab && !selectedImported ? ' active' : ''}`}
            onClick={() => {
              setSelectedFab(null);
              setSelectedImported(null);
              setTopSection('explore');
              setCategory('all');
            }}
          >
            <PrismIcons.Boxes3 size={16} />
            <span>Assets Store</span>
          </button>
          <button
            type="button"
            className={`fab-side-item${topSection === 'free' && !selectedFab && !selectedImported ? ' active' : ''}`}
            onClick={() => {
              setSelectedFab(null);
              setSelectedImported(null);
              setTopSection('free');
            }}
          >
            <PrismIcons.Tag size={16} />
            <span>Gratuitos</span>
          </button>
          <button
            type="button"
            className={`fab-side-item${topSection === 'favorites' && !selectedFab && !selectedImported ? ' active' : ''}`}
            onClick={() => {
              setSelectedFab(null);
              setSelectedImported(null);
              setTopSection('favorites');
            }}
          >
            <PrismIcons.Heart size={16} />
            <span>Favoritos</span>
            {favorites.length > 0 && <em className="fab-side-count tabular-nums">{favorites.length}</em>}
          </button>
          <button
            type="button"
            className={`fab-side-item${topSection === 'downloads' && !selectedFab && !selectedImported ? ' active' : ''}`}
            onClick={() => {
              setSelectedFab(null);
              setSelectedImported(null);
              setTopSection('downloads');
            }}
          >
            <PrismIcons.Download size={16} />
            <span>Downloads</span>
            {activeDownloadCount > 0 ? (
              <em className="fab-side-count is-live tabular-nums">{activeDownloadCount}</em>
            ) : downloadJobs.length > 0 ? (
              <em className="fab-side-count tabular-nums">{downloadJobs.length}</em>
            ) : null}
          </button>
          <button
            type="button"
            className={`fab-side-item${topSection === 'imported' && !selectedFab && !selectedImported ? ' active' : ''}`}
            onClick={() => {
              setSelectedFab(null);
              setSelectedImported(null);
              setTopSection('imported');
            }}
          >
            <PrismIcons.FolderOpen size={16} />
            <span>Meus Assets</span>
            {totalInstalledCount > 0 && <em className="fab-side-count tabular-nums">{totalInstalledCount}</em>}
          </button>
        </div>

        <div className="fab-side-divider" />

        <div className="fab-side-group">
          <button
            type="button"
            className="fab-side-item"
            onClick={() => fileInputRef.current?.click()}
          >
            <PrismIcons.Upload size={16} />
            <span>Importar</span>
          </button>
          {(topSection === 'explore' || topSection === 'free') && !selectedFab && !selectedImported && (
            <button
              type="button"
              className={`fab-side-item${showFilters || activeFilterCount > 0 ? ' is-accent' : ''}`}
              onClick={() => setShowFilters((v) => !v)}
            >
              <PrismIcons.Sliders size={16} />
              <span>Filtros</span>
              {activeFilterCount > 0 && <em className="fab-side-count tabular-nums">{activeFilterCount}</em>}
            </button>
          )}
        </div>

        {onCloseStore && (
          <div className="fab-side-footer">
            <button type="button" className="fab-side-back" onClick={onCloseStore}>
              <PrismIcons.ArrowLeft size={15} />
              <span>{isStandalone ? 'Voltar aos projetos' : 'Voltar à cena'}</span>
            </button>
          </div>
        )}
      </aside>

      {/* Right Main Column: Clean Top Bar + Scrollable Stage */}
      <div className="fab-main">
        <header className="fab-header">
          <nav className="fab-nav" aria-label="Atalhos da loja">
            <button
              type="button"
              className={`fab-nav-link${topSection === 'explore' && category === 'all' && priceFilter === 'all' && !only3D && !selectedFab && !selectedImported ? ' active' : ''}`}
              onClick={() => {
                setSelectedFab(null);
                setSelectedImported(null);
                setTopSection('explore');
                resetAllFilters();
              }}
            >
              <span>Início</span>
            </button>
            <button
              type="button"
              className={`fab-nav-link${topSection === 'explore' && category === 'models' && !selectedFab && !selectedImported ? ' active' : ''}`}
              onClick={() => {
                setSelectedFab(null);
                setSelectedImported(null);
                setTopSection('explore');
                setCategory('models');
              }}
            >
              <span>Modelos 3D</span>
            </button>
            <button
              type="button"
              className={`fab-nav-link${topSection === 'free' && !selectedFab && !selectedImported ? ' active' : ''}`}
              onClick={() => {
                setSelectedFab(null);
                setSelectedImported(null);
                setTopSection('free');
              }}
            >
              <span>Gratuitos</span>
            </button>
            <button
              type="button"
              className={`fab-nav-link${topSection === 'explore' && priceFilter === 'discounted' && !selectedFab && !selectedImported ? ' active' : ''}`}
              onClick={() => {
                setSelectedFab(null);
                setSelectedImported(null);
                setTopSection('explore');
                setCategory('all');
                setPriceFilter('discounted');
              }}
            >
              <span>Promoções</span>
            </button>
            <button
              type="button"
              className={`fab-nav-link${topSection === 'explore' && only3D && !selectedFab && !selectedImported ? ' active' : ''}`}
              onClick={() => {
                setSelectedFab(null);
                setSelectedImported(null);
                setTopSection('explore');
                setOnly3D((v) => !v);
              }}
            >
              <span>Prévia 3D</span>
            </button>
          </nav>

          <div className="fab-header-right">
            <div className="fab-search-wrap">
              <input
                type="search"
                className="fab-search-input"
                placeholder={
                  topSection === 'favorites'
                    ? 'Filtrar favoritos…'
                    : topSection === 'imported'
                      ? 'Filtrar meus assets…'
                      : 'Pesquisar na loja…'
                }
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  if (selectedFab) setSelectedFab(null);
                  if (selectedImported) setSelectedImported(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setDebouncedSearch(search);
                }}
              />
              {search ? (
                <button
                  type="button"
                  className="fab-search-btn"
                  aria-label="Limpar busca"
                  onClick={() => {
                    setSearch('');
                    setDebouncedSearch('');
                  }}
                >
                  <PrismIcons.Xmark size={14} />
                </button>
              ) : (
                <span className="fab-search-icon" aria-hidden="true">
                  <PrismIcons.Search size={14} />
                </span>
              )}
            </div>

            {activeDownloadCount > 0 && topSection !== 'downloads' && (
              <button
                type="button"
                className="fab-header-icon-btn active"
                title="Abrir gerenciador de downloads"
                aria-label="Abrir downloads ativos"
                onClick={() => {
                  setSelectedFab(null);
                  setSelectedImported(null);
                  setTopSection('downloads');
                }}
              >
                <PrismIcons.Download size={15} />
                <span className="fab-dot-count tabular-nums">{activeDownloadCount}</span>
              </button>
            )}

            {(topSection === 'explore' || topSection === 'free') && !selectedFab && !selectedImported && (
              <button
                type="button"
                className={`fab-header-icon-btn${showFilters || activeFilterCount > 0 ? ' active' : ''}`}
                title="Filtros"
                aria-label="Mostrar ou ocultar filtros"
                onClick={() => setShowFilters((v) => !v)}
              >
                <PrismIcons.Sliders size={15} />
                {activeFilterCount > 0 && <span className="fab-dot-count tabular-nums">{activeFilterCount}</span>}
              </button>
            )}

            {onCloseStore && (
              <button
                type="button"
                className="fab-header-icon-btn"
                title={isStandalone ? 'Voltar aos projetos (Esc)' : 'Voltar à cena (Esc)'}
                aria-label={isStandalone ? 'Voltar aos projetos' : 'Voltar à cena'}
                onClick={onCloseStore}
              >
                <PrismIcons.Xmark size={16} />
              </button>
            )}
          </div>
        </header>

        {/* Collapsible Clean Filter Bar */}
        {showFilters && (topSection === 'explore' || topSection === 'free') && !selectedFab && !selectedImported && (
          <div className="fab-filter-drawer" role="region" aria-label="Filtros do catálogo">
            <div className="fab-filter-group">
              {topSection === 'explore' && (
                <SelectField
                  size="sm"
                  value={priceFilter}
                  onChange={(v) => setPriceFilter(v as FabPriceFilter)}
                  options={[
                    { value: 'all', label: 'Preço: Todos' },
                    { value: 'free', label: 'Gratuitos' },
                    { value: 'discounted', label: 'Em promoção' },
                    { value: 'paid', label: 'Pagos' },
                  ]}
                />
              )}
              <SelectField
                size="sm"
                value={formatFilter}
                onChange={setFormatFilter}
                options={[
                  { value: 'all', label: 'Formato: Todos' },
                  { value: 'glb', label: 'GLB (Direto)' },
                  { value: 'fbx', label: 'FBX' },
                  { value: 'obj', label: 'OBJ' },
                  { value: 'blender', label: 'Blender' },
                  { value: 'unreal-engine', label: 'Unreal Engine' },
                  { value: 'unity', label: 'Unity' },
                ]}
              />
              <SelectField
                size="sm"
                value={licenseFilter}
                onChange={(v) => setLicenseFilter(v as FabLicenseFilter)}
                options={[
                  { value: 'all', label: 'Licença: Todas' },
                  { value: 'cc-by', label: 'CC BY 4.0 (Livre)' },
                  { value: 'standard', label: 'Padrão Fab' },
                ]}
              />
              <SelectField
                size="sm"
                value={sortBy}
                onChange={(v) => setSortBy(v as FabSortOption)}
                options={[
                  { value: 'relevance', label: 'Ordenar: Relevância' },
                  { value: 'popular', label: 'Mais populares' },
                  { value: 'newest', label: 'Mais recentes' },
                  { value: 'rating', label: 'Melhor avaliados' },
                  { value: 'price_asc', label: 'Menor preço' },
                  { value: 'price_desc', label: 'Maior preço' },
                ]}
              />
              <button
                type="button"
                className={`fab-toggle-btn${only3D ? ' active' : ''}`}
                onClick={() => setOnly3D((v) => !v)}
              >
                <PrismIcons.Cube size={13} />
                <span>3D</span>
              </button>
              {hasActiveFilters && (
                <button type="button" className="fab-link-reset" onClick={resetAllFilters}>
                  Limpar
                </button>
              )}
            </div>
          </div>
        )}

      {/* Main Scrollable Content */}
      {selectedFab ? (
        /* ---------------- FAB ASSET DETAIL & INTERACTIVE 3D PREVIEW ---------------- */
        <div className="fab-detail-view">
          <div className="fab-detail-crumb">
            <button
              type="button"
              className="fab-back-btn"
              onClick={() => setSelectedFab(null)}
            >
              <PrismIcons.ArrowLeft size={14} />
              <span>Voltar ao catálogo</span>
            </button>
            <span className="fab-crumb-sep" aria-hidden="true">/</span>
            <span className="fab-crumb-text">{formatCategoryLabel(selectedFab.prismCategory)}</span>
            <span className="fab-crumb-sep" aria-hidden="true">/</span>
            <span className="fab-crumb-current">{selectedFab.title}</span>
          </div>

          <div className="fab-detail-layout">
            {/* Left Showcase: Gallery / Video / Live Interactive 3D */}
            <div className="fab-showcase-col">
              <div className="fab-media-tabs" role="tablist" aria-label="Visualização do asset">
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'gallery'}
                  className={`fab-media-tab${detailTab === 'gallery' ? ' active' : ''}`}
                  onClick={() => setDetailTab('gallery')}
                >
                  <PrismIcons.Picture size={13} />
                  <span>Galeria{activeGallery.length ? ` (${activeGallery.length})` : ''}</span>
                </button>
                {selectedFab.videoPreviewUrl && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'video'}
                    className={`fab-media-tab${detailTab === 'video' ? ' active' : ''}`}
                    onClick={() => setDetailTab('video')}
                  >
                    <PrismIcons.Play size={13} />
                    <span>Vídeo</span>
                  </button>
                )}
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === '3d'}
                  className={`fab-media-tab${detailTab === '3d' ? ' active' : ''}`}
                  onClick={() => setDetailTab('3d')}
                >
                  <PrismIcons.Cube size={13} />
                  <span>Prévia 3D</span>
                </button>
              </div>

              <div className="fab-showcase-frame">
                {detailTab === 'gallery' && (
                  activeGallery.length > 0 ? (
                    <div className="fab-gallery-main">
                      <img
                        src={activeGallery[galleryIdx] ?? activeGallery[0]}
                        alt={selectedFab.title}
                        referrerPolicy="no-referrer"
                        onError={() => {
                          const cur = activeGallery[galleryIdx] ?? activeGallery[0];
                          if (cur) markBrokenImage(cur);
                        }}
                      />
                      {activeGallery.length > 1 && (
                        <>
                          <button
                            type="button"
                            className="fab-gallery-arrow left"
                            aria-label="Imagem anterior"
                            onClick={() => setGalleryIdx((i) => (i - 1 + activeGallery.length) % activeGallery.length)}
                          >
                            <PrismIcons.ArrowLeft size={16} />
                          </button>
                          <button
                            type="button"
                            className="fab-gallery-arrow right"
                            aria-label="Próxima imagem"
                            onClick={() => setGalleryIdx((i) => (i + 1) % activeGallery.length)}
                          >
                            <PrismIcons.ArrowRight size={16} />
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="fab-card-fallback">
                      <PrismIcons.Cube size={40} />
                      <span>Sem imagens disponíveis</span>
                    </div>
                  )
                )}

                {detailTab === 'video' && selectedFab.videoPreviewUrl && (
                  <video
                    className="fab-video-player"
                    src={selectedFab.videoPreviewUrl}
                    controls
                    autoPlay
                    playsInline
                    muted
                  />
                )}

                {detailTab === '3d' && (
                  previewPayload && previewSourceUid === selectedFab.uid ? (
                    <AssetStorePreview3D
                      target={{
                        kind: 'mesh',
                        objects: previewPayload.objects,
                        materials: previewPayload.materials,
                        textures: previewPayload.textures,
                        name: selectedFab.title,
                      }}
                    />
                  ) : (
                    <div className="fab-3d-gate">
                      <PrismIcons.Cube size={42} />
                      {activeJobForSelected ? (() => {
                        const pct = activeJobForSelected.totalBytes > 0
                          ? Math.min(100, Math.round((activeJobForSelected.loadedBytes / activeJobForSelected.totalBytes) * 100))
                          : 0;
                        return (
                          <div className="fab-progress-box">
                            <strong>{activeJobForSelected.phaseLabel}</strong>
                            <div className="fab-progress-bar">
                              <div
                                className="fab-progress-fill"
                                style={{ width: pct > 0 ? `${pct}%` : '35%' }}
                              />
                            </div>
                            <div className="fab-dl-meta-row tabular-nums">
                              <span>
                                {activeJobForSelected.totalBytes > 0
                                  ? `${formatFileSize(activeJobForSelected.loadedBytes)} / ${formatFileSize(activeJobForSelected.totalBytes)} (${pct}%)`
                                  : formatFileSize(activeJobForSelected.loadedBytes)}
                                {activeJobForSelected.speedBps > 0 ? ` · ${formatSpeed(activeJobForSelected.speedBps)}` : ''}
                              </span>
                            </div>
                            <button
                              type="button"
                              className="fab-btn-ghost"
                              onClick={() => cancelDownloadJob(activeJobForSelected.id)}
                            >
                              <PrismIcons.Xmark size={13} />
                              <span>Cancelar download</span>
                            </button>
                          </div>
                        );
                      })() : accessState?.authorized && activeFormatObj?.prismCompatible ? (
                        <>
                          <h3>Pré-visualização 3D interativa disponível</h3>
                          <p>
                            Este arquivo ({activeFormatObj.name}) está autorizado pela Fab. Baixe diretamente aqui para inspecionar e instalar no projeto.
                          </p>
                          <div className="fab-3d-gate-actions">
                            <button
                              type="button"
                              className="fab-btn-solid"
                              disabled={busyAction}
                              onClick={() => void handleAuthorizedFabTransfer('preview')}
                            >
                              <PrismIcons.Cube size={14} />
                              <span>Carregar prévia 3D</span>
                            </button>
                            <button
                              type="button"
                              className="fab-btn-ghost"
                              disabled={busyAction}
                              onClick={() => void handleAuthorizedFabTransfer('import')}
                            >
                              <PrismIcons.Download size={14} />
                              <span>Baixar e instalar</span>
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <h3>Prévia 3D indisponível para download direto</h3>
                          <p>
                            {accessState?.reason
                              ?? 'Este asset é pago ou restrito na Fab. Se já possuir o arquivo (.glb, .fbx, .obj ou .zip), importe-o localmente.'}
                          </p>
                          <div className="fab-3d-gate-actions">
                            <button
                              type="button"
                              className="fab-btn-solid"
                              onClick={() => fileInputRef.current?.click()}
                            >
                              <PrismIcons.Upload size={14} />
                              <span>Importar arquivo local</span>
                            </button>
                            <button
                              type="button"
                              className="fab-btn-ghost"
                              onClick={() => setAccessCheckNonce((n) => n + 1)}
                            >
                              <PrismIcons.Refresh size={14} />
                              <span>Verificar novamente</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )
                )}
              </div>

              {detailTab === 'gallery' && activeGallery.length > 1 && (
                <div className="fab-thumb-strip">
                  {activeGallery.map((imgUrl, idx) => (
                    <button
                      key={imgUrl}
                      type="button"
                      className={`fab-thumb-btn${idx === galleryIdx ? ' active' : ''}`}
                      onClick={() => setGalleryIdx(idx)}
                      aria-label={`Ver imagem ${idx + 1}`}
                    >
                      <img src={imgUrl} alt="" referrerPolicy="no-referrer" />
                    </button>
                  ))}
                </div>
              )}

              {selectedFab.description && (
                <div className="fab-detail-description">
                  <h2>Sobre este asset</h2>
                  <p>{selectedFab.description}</p>
                </div>
              )}

              {selectedFab.tags.length > 0 && (
                <div className="fab-detail-tags">
                  {selectedFab.tags.slice(0, 12).map((tag, i) => (
                    <span key={`${tag}-${i}`} className="fab-tag-text">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Right Contiguous Purchase / License / Import Module */}
            <aside className="fab-purchase-col">
              <div className="fab-purchase-card">
                <div className="fab-detail-title-group">
                  <span className="fab-detail-kicker">
                    {formatCategoryLabel(selectedFab.prismCategory)}
                    <span aria-hidden="true"> · </span>
                    {selectedFab.categoryName}
                  </span>
                  <h1>{selectedFab.title}</h1>
                </div>

                <div className="fab-seller-row">
                  {selectedFab.creatorAvatarUrl && !brokenImages.has(selectedFab.creatorAvatarUrl) ? (
                    <img
                      className="fab-seller-avatar"
                      src={selectedFab.creatorAvatarUrl}
                      alt={selectedFab.creator}
                      referrerPolicy="no-referrer"
                      onError={() => markBrokenImage(selectedFab.creatorAvatarUrl!)}
                    />
                  ) : (
                    <div className="fab-seller-avatar fallback">
                      <PrismIcons.Person size={14} />
                    </div>
                  )}
                  <div className="fab-seller-meta">
                    <strong>{selectedFab.creator}</strong>
                    {selectedFab.rating !== null && (
                      <span className="fab-rating-line tabular-nums">
                        <PrismIcons.Star size={12} />
                        {selectedFab.rating.toFixed(1)} ({selectedFab.reviewCount} avaliações)
                      </span>
                    )}
                  </div>
                </div>

                <div className="fab-price-block">
                  {renderPrice(selectedFab, true)}
                  {selectedFab.isDiscounted && selectedFab.discountPercent > 0 && (
                    <div className="fab-discount-note tabular-nums">
                      -{selectedFab.discountPercent}% de desconto
                      {selectedFab.discountEndDate
                        ? ` · até ${formatDiscountEndDate(selectedFab.discountEndDate)}`
                        : ''}
                    </div>
                  )}
                </div>

                {/* Primary Actions */}
                <div className="fab-cta-stack">
                  {activeJobForSelected && (() => {
                    const pct = activeJobForSelected.totalBytes > 0
                      ? Math.min(100, Math.round((activeJobForSelected.loadedBytes / activeJobForSelected.totalBytes) * 100))
                      : 0;
                    return (
                      <div className="fab-progress-inline">
                        <div className="fab-dl-inline-head">
                          <span>{activeJobForSelected.phaseLabel}</span>
                          <span className="tabular-nums">
                            {pct > 0 ? `${pct}%` : ''}
                            {activeJobForSelected.speedBps > 0 ? ` · ${formatSpeed(activeJobForSelected.speedBps)}` : ''}
                          </span>
                        </div>
                        <div className="fab-progress-bar">
                          <div
                            className="fab-progress-fill"
                            style={{ width: pct > 0 ? `${pct}%` : '40%' }}
                          />
                        </div>
                        <div className="fab-dl-inline-foot tabular-nums">
                          <span>
                            {formatFileSize(activeJobForSelected.loadedBytes)}
                            {activeJobForSelected.totalBytes > 0
                              ? ` / ${formatFileSize(activeJobForSelected.totalBytes)}`
                              : ''}
                          </span>
                          <button
                            type="button"
                            className="fab-dl-cancel-link"
                            onClick={() => cancelDownloadJob(activeJobForSelected.id)}
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {activeJobForSelected ? (
                    <button
                      type="button"
                      className="fab-btn-danger"
                      onClick={() => cancelDownloadJob(activeJobForSelected.id)}
                    >
                      <PrismIcons.Xmark size={14} />
                      <span>Cancelar download</span>
                    </button>
                  ) : accessState?.authorized && activeFormatObj?.prismCompatible ? (
                    <button
                      type="button"
                      className="fab-cta-primary"
                      disabled={busyAction}
                      onClick={() => void handleAuthorizedFabTransfer('import', Boolean(installedForSelected))}
                    >
                      {installedForSelected ? <PrismIcons.Refresh size={15} /> : <PrismIcons.Download size={15} />}
                      <span>
                        {busyAction
                          ? (isStandalone ? 'Salvando…' : 'Instalando…')
                          : installedForSelected
                            ? (isStandalone ? 'Baixar novamente' : 'Reinstalar no projeto')
                            : (isStandalone ? 'Baixar e salvar na biblioteca' : 'Baixar e instalar no projeto')}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="fab-cta-primary"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <PrismIcons.Upload size={15} />
                      <span>Importar arquivo local</span>
                    </button>
                  )}

                  {installedForSelected && (
                    <div className="fab-installed-inline-note">
                      <PrismIcons.Check size={13} />
                      <span>
                        Instalado em {formatInstalledDate(installedForSelected.installedAt)}
                        {installedForSelected.projectName ? ` · ${installedForSelected.projectName}` : ''}
                      </span>
                    </div>
                  )}

                  <div className="fab-cta-row">
                    <button
                      type="button"
                      className={`fab-btn-ghost flex-1${favoriteSet.has(selectedFab.uid) ? ' is-fav' : ''}`}
                      onClick={() => handleToggleFavorite(selectedFab)}
                    >
                      <PrismIcons.Heart size={14} />
                      <span>{favoriteSet.has(selectedFab.uid) ? 'Favoritado' : 'Favoritar'}</span>
                    </button>
                    {!accessState?.authorized ? (
                      <button
                        type="button"
                        className="fab-btn-ghost flex-1"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <PrismIcons.Upload size={14} />
                        <span>Arquivo local</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="fab-btn-ghost flex-1"
                        onClick={() => {
                          setSelectedFab(null);
                          setTopSection('downloads');
                        }}
                      >
                        <PrismIcons.Download size={14} />
                        <span>Downloads</span>
                      </button>
                    )}
                  </div>

                  {!accessState?.authorized && (
                    <a
                      href={selectedFab.fabUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="fab-external-subtle"
                    >
                      <PrismIcons.ExternalLink size={12} />
                      <span>Adquirir ou ver licença na Fab</span>
                    </a>
                  )}
                </div>

                {/* Formats & Direct Import Verification */}
                <div className="fab-spec-section">
                  <div className="fab-spec-heading">Formatos e importação</div>
                  {detailLoading ? (
                    <div className="fab-muted-line">Consultando formatos na Fab…</div>
                  ) : selectedFab.formats.length > 0 ? (
                    <div className="fab-format-controls">
                      <SelectField
                        size="sm"
                        value={selectedFormatCode}
                        onChange={(code) => {
                          setSelectedFormatCode(code);
                          const f = selectedFab.formats.find((x) => x.code === code);
                          setSelectedFileUid(f?.files[0]?.uid ?? '');
                        }}
                        options={selectedFab.formats.map((f) => ({
                          value: f.code,
                          label: `${f.name}${f.prismCompatible ? ' · Compatível PRISM' : ''}`,
                        }))}
                      />
                      {activeFormatObj && activeFormatObj.files.length > 0 && (
                        <SelectField
                          size="sm"
                          value={selectedFileUid}
                          onChange={setSelectedFileUid}
                          options={activeFormatObj.files.map((fl) => ({
                            value: fl.uid,
                            label: `${fl.name} (${formatFileSize(fl.fileSize)})`,
                          }))}
                        />
                      )}
                      <div className="fab-access-line">
                        {checkingAccess
                          ? 'Verificando autorização na Fab…'
                          : accessState?.authorized
                            ? 'Download direto autorizado pela Fab'
                            : (accessState?.reason ?? 'Este asset é pago ou restrito na Fab.')}
                      </div>
                    </div>
                  ) : (
                    <div className="fab-muted-line">Formatos exibidos na página oficial da Fab.</div>
                  )}
                </div>

                {/* Licenses */}
                {selectedFab.licenses.length > 0 && (
                  <div className="fab-spec-section">
                    <div className="fab-spec-heading">Licenças</div>
                    {selectedFab.licenses.map((lic) => (
                      <div key={lic.uid || lic.slug} className="fab-spec-row tabular-nums">
                        <span>{lic.isCc0 ? 'CC0 Domínio Público' : lic.isCc ? 'CC BY 4.0' : `Fab ${lic.name}`}</span>
                        <strong>
                          {lic.originalPriceFormatted ? (
                            <>
                              <s className="fab-price-strike">{lic.originalPriceFormatted}</s>{' '}
                              {lic.priceFormatted}
                            </>
                          ) : (
                            lic.priceFormatted
                          )}
                        </strong>
                      </div>
                    ))}
                  </div>
                )}

                {/* Technical Specs */}
                <div className="fab-spec-section">
                  <div className="fab-spec-heading">Especificações</div>
                  {formatPolyRange(selectedFab.polyCount) && (
                    <div className="fab-spec-row tabular-nums">
                      <span>Polígonos</span>
                      <strong>{formatPolyRange(selectedFab.polyCount)}</strong>
                    </div>
                  )}
                  <div className="fab-spec-row">
                    <span>Tipo</span>
                    <strong>{selectedFab.listingType}</strong>
                  </div>
                  {selectedFab.publishedAt && (
                    <div className="fab-spec-row tabular-nums">
                      <span>Publicado</span>
                      <strong>{formatDiscountEndDate(selectedFab.publishedAt) ?? '—'}</strong>
                    </div>
                  )}
                  {selectedFab.isAiGenerated && (
                    <div className="fab-spec-row">
                      <span>Conteúdo IA</span>
                      <strong>Declarado pelo criador</strong>
                    </div>
                  )}
                </div>
              </div>
            </aside>
          </div>
        </div>
      ) : selectedImported ? (
        /* ---------------- LOCAL IMPORTED ASSET DETAIL ---------------- */
        <div className="fab-detail-view">
          <div className="fab-detail-crumb">
            <button
              type="button"
              className="fab-back-btn"
              onClick={() => setSelectedImported(null)}
            >
              <PrismIcons.ArrowLeft size={14} />
              <span>Voltar aos importados</span>
            </button>
            <span className="fab-crumb-sep" aria-hidden="true">/</span>
            <span className="fab-crumb-current">{selectedImported.name}</span>
          </div>

          <div className="fab-detail-layout">
            <div className="fab-showcase-col">
              <div className="fab-showcase-frame">
                <AssetStorePreview3D
                  target={{
                    kind: 'mesh',
                    objects: selectedImported.objects,
                    materials: selectedImported.materials,
                    textures: selectedImported.textures,
                    name: selectedImported.name,
                  }}
                />
              </div>
            </div>
            <aside className="fab-purchase-col">
              <div className="fab-purchase-card">
                <div className="fab-detail-title-group">
                  <span className="fab-detail-kicker">Biblioteca local · Importado</span>
                  <h1>{selectedImported.name}</h1>
                </div>
                <p className="fab-muted-line">
                  {selectedImported.description || 'Asset salvo localmente no seu estúdio PRISM.'}
                </p>

                <div className="fab-spec-section">
                  <div className="fab-spec-heading">Geometria</div>
                  <div className="fab-spec-row tabular-nums">
                    <span>Vértices</span>
                    <strong>{selectedImported.stats.verts.toLocaleString('pt-BR')}</strong>
                  </div>
                  <div className="fab-spec-row tabular-nums">
                    <span>Faces</span>
                    <strong>{selectedImported.stats.faces.toLocaleString('pt-BR')}</strong>
                  </div>
                  {selectedImported.stats.bones > 0 && (
                    <div className="fab-spec-row tabular-nums">
                      <span>Ossos</span>
                      <strong>{selectedImported.stats.bones}</strong>
                    </div>
                  )}
                </div>

                {selectedArmature && (
                  <div className="fab-spec-section">
                    <div className="fab-spec-heading">Osso alvo ({selectedArmature.name})</div>
                    <SelectField
                      size="sm"
                      value={targetBoneId}
                      onChange={setTargetBoneId}
                      options={(selectedArmature.armature?.bones ?? []).map((b) => ({
                        value: b.id,
                        label: boneLabel(b.name),
                      }))}
                    />
                  </div>
                )}

                <div className="fab-cta-stack">
                  <button
                    type="button"
                    className="fab-cta-primary"
                    onClick={() => importSavedItem(selectedImported, 'root')}
                  >
                    <PrismIcons.Plus size={15} />
                    <span>{isStandalone ? 'Usar em um projeto' : 'Inserir na cena'}</span>
                  </button>
                  {selectedArmature && (
                    <button
                      type="button"
                      className="fab-btn-ghost"
                      onClick={() => importSavedItem(selectedImported, 'bone')}
                    >
                      <PrismIcons.PersonRig size={14} />
                      <span>Acoplar em {selectedArmature.name}</span>
                    </button>
                  )}
                  {selectedObj?.kind === 'mesh' && (
                    <button
                      type="button"
                      className="fab-btn-ghost"
                      onClick={() => importSavedItem(selectedImported, 'replace')}
                    >
                      <PrismIcons.Refresh size={14} />
                      <span>Substituir “{selectedObj.name}”</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="fab-btn-danger"
                    onClick={async () => {
                      await deleteCustomAsset(selectedImported.id);
                      await refreshImported();
                      setSelectedImported(null);
                      show('Asset removido dos importados.', { variant: 'info' });
                    }}
                  >
                    <PrismIcons.Trash size={14} />
                    <span>Remover dos importados</span>
                  </button>
                </div>
              </div>
            </aside>
          </div>
        </div>
      ) : (
        /* ---------------- CATALOG BROWSE VIEW ---------------- */
        <div className="fab-browse-scroll">
          {/* Hero Featured Real Fab Showcase (with side arrows & clean white dots) */}
          {showHero && activeFeatured && (
            <section className="fab-hero" aria-label="Destaque Epic Games Fab">
              {activeFeatured.thumbnailUrl && !brokenImages.has(activeFeatured.thumbnailUrl) && (
                <img
                  className="fab-hero-bg"
                  src={activeFeatured.thumbnailUrl}
                  alt={activeFeatured.title}
                  referrerPolicy="no-referrer"
                  onError={() => markBrokenImage(activeFeatured.thumbnailUrl!)}
                />
              )}
              <div className="fab-hero-scrim" aria-hidden="true" />
              {featured.length > 1 && (
                <>
                  <button
                    type="button"
                    className="fab-hero-arrow is-prev"
                    aria-label="Destaque anterior"
                    onClick={() => setFeaturedIdx((i) => (i - 1 + featured.length) % featured.length)}
                  >
                    <PrismIcons.ArrowLeft size={16} />
                  </button>
                  <button
                    type="button"
                    className="fab-hero-arrow is-next"
                    aria-label="Próximo destaque"
                    onClick={() => setFeaturedIdx((i) => (i + 1) % featured.length)}
                  >
                    <PrismIcons.ArrowRight size={16} />
                  </button>
                </>
              )}
              <div className="fab-hero-content">
                <div className="fab-hero-kicker">
                  Destaque · {formatCategoryLabel(activeFeatured.prismCategory)}
                </div>
                <h1 className="fab-hero-title">{activeFeatured.title}</h1>
                <div className="fab-hero-meta">
                  <span>{activeFeatured.creator}</span>
                  <span aria-hidden="true">·</span>
                  {renderPrice(activeFeatured)}
                </div>
                <div className="fab-hero-actions">
                  <button
                    type="button"
                    className="fab-cta-primary"
                    onClick={() => openFabDetail(activeFeatured, 'gallery')}
                  >
                    <span>Explorar Asset</span>
                    <PrismIcons.ChevronRight size={14} />
                  </button>
                  <button
                    type="button"
                    className={`fab-btn-ghost fab-hero-fav${favoriteSet.has(activeFeatured.uid) ? ' is-fav' : ''}`}
                    aria-label={favoriteSet.has(activeFeatured.uid) ? 'Remover dos favoritos' : 'Favoritar'}
                    onClick={(e) => handleToggleFavorite(activeFeatured, e)}
                  >
                    <PrismIcons.Heart size={14} />
                  </button>
                </div>
              </div>

              {featured.length > 1 && (
                <div className="fab-hero-dots" aria-label="Alternar destaque">
                  {featured.map((f, i) => (
                    <button
                      key={f.uid}
                      type="button"
                      className={`fab-hero-dot${i === featuredIdx ? ' active' : ''}`}
                      aria-label={`Destaque ${i + 1}: ${f.title}`}
                      onClick={() => setFeaturedIdx(i)}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Square Icon Category Tiles Row (inspired by reference design) */}
          {(topSection === 'explore' || topSection === 'free') && (
            <div className="fab-cat-tiles" role="tablist" aria-label="Categorias">
              {categoryTiles.map((tile) => (
                <button
                  key={tile.id}
                  type="button"
                  role="tab"
                  aria-selected={category === tile.id}
                  className={`fab-cat-tile${category === tile.id ? ' active' : ''}`}
                  onClick={() => setCategory((cur) => (cur === tile.id ? 'all' : tile.id))}
                >
                  <span className="fab-cat-tile-icon">{tile.icon}</span>
                  <span className="fab-cat-tile-label">{tile.label}</span>
                </button>
              ))}
            </div>
          )}

          {/* Live Catalog Grid */}
          {(topSection === 'explore' || topSection === 'free') && (
            <section className="fab-catalog-section">
              <div className="fab-section-head">
                <h2>
                  {topSection === 'free'
                    ? 'Gratuitos na Fab'
                    : debouncedSearch
                      ? `Resultados para “${debouncedSearch}”`
                      : category === 'all'
                        ? 'Destaques da Loja'
                        : STORE_CATEGORIES.find((c) => c.id === category)?.label}
                </h2>
                {hasActiveFilters ? (
                  <button type="button" className="fab-link-reset" onClick={resetAllFilters}>
                    Limpar filtros
                  </button>
                ) : (
                  <button
                    type="button"
                    className="fab-section-more"
                    onClick={() => setShowFilters((v) => !v)}
                  >
                    <span>Filtrar</span>
                    <PrismIcons.ArrowRight size={13} />
                  </button>
                )}
              </div>

              {fabError && (
                <div className="fab-error-box">
                  <PrismIcons.Warning size={16} />
                  <span>{fabError}</span>
                  <button
                    type="button"
                    className="fab-btn-ghost"
                    onClick={() => void loadFabResults('', false)}
                  >
                    Tentar novamente
                  </button>
                </div>
              )}

              {!fabStatus.fabReachable && !fabLoading && fabItems.length === 0 && !fabError && (
                <div className="fab-error-box">
                  <PrismIcons.Warning size={16} />
                  <span>API da Epic Games Fab indisponível no momento.</span>
                </div>
              )}

              <div className="fab-grid">
                {fabItems.map(renderFabCard)}
                {fabLoading && fabItems.length === 0 && Array.from({ length: 8 }).map((_, i) => (
                  <div key={`skel-${i}`} className="fab-card-skel" aria-hidden="true">
                    <div className="fab-skel-media" />
                    <div className="fab-skel-line w-80" />
                    <div className="fab-skel-line w-50" />
                  </div>
                ))}
              </div>

              {!fabLoading && !fabError && fabItems.length === 0 && (
                <div className="fab-empty">
                  <PrismIcons.Search size={28} />
                  <strong>Nenhum asset encontrado com esses filtros</strong>
                  <span>Tente outra palavra-chave, limpe os filtros ou arraste um arquivo 3D local.</span>
                </div>
              )}

              {fabLoading && fabItems.length > 0 && (
                <div className="fab-loading-more">Carregando mais assets da Fab…</div>
              )}

              {fabNextCursor && !fabLoading && (
                <div className="fab-load-more-wrap">
                  <button
                    type="button"
                    className="fab-btn-ghost"
                    onClick={() => void loadFabResults(fabNextCursor, true)}
                  >
                    Carregar mais
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Downloads Queue & History View */}
          {topSection === 'downloads' && (
            <section className="fab-catalog-section">
              <div className="fab-section-head">
                <h2>Downloads</h2>
                <div className="fab-dl-head-actions">
                  {hasFinishedJobs && (
                    <button
                      type="button"
                      className="fab-btn-ghost"
                      onClick={clearFinishedJobs}
                    >
                      <PrismIcons.Trash size={13} />
                      <span>Limpar concluídos</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="fab-btn-ghost"
                    onClick={() => setTopSection('imported')}
                  >
                    <PrismIcons.FolderOpen size={13} />
                    <span>Ver instalados</span>
                  </button>
                </div>
              </div>

              {downloadJobs.length === 0 ? (
                <div className="fab-empty">
                  <PrismIcons.Download size={28} />
                  <strong>Nenhum download em andamento</strong>
                  <span>Selecione um asset autorizado na loja para baixar e instalar automaticamente no projeto.</span>
                </div>
              ) : (
                <div className="fab-dl-list">
                  {downloadJobs.map((job) => {
                    const active = isJobActive(job.status);
                    const pct = job.totalBytes > 0
                      ? Math.min(100, Math.round((job.loadedBytes / job.totalBytes) * 100))
                      : job.status === 'installed' ? 100 : 0;
                    const validThumb = job.thumbnailUrl && !brokenImages.has(job.thumbnailUrl) ? job.thumbnailUrl : null;
                    return (
                      <article key={job.id} className={`fab-dl-row is-${job.status}`}>
                        <div className="fab-dl-thumb">
                          {validThumb ? (
                            <img
                              src={validThumb}
                              alt={job.title}
                              referrerPolicy="no-referrer"
                              onError={() => markBrokenImage(validThumb)}
                            />
                          ) : (
                            <PrismIcons.Cube size={20} />
                          )}
                        </div>
                        <div className="fab-dl-body">
                          <div className="fab-dl-title-line">
                            <strong>{job.title}</strong>
                            <span className="fab-dl-tag">{job.formatName}</span>
                            <span className="fab-dl-tag muted">{job.licenseLabel}</span>
                          </div>
                          <div className="fab-dl-status-line">
                            <span className={`fab-dl-phase is-${job.status}`}>
                              {job.error || job.phaseLabel}
                            </span>
                            <span className="fab-dl-stats tabular-nums">
                              {active && job.speedBps > 0 ? `${formatSpeed(job.speedBps)} · ` : ''}
                              {job.totalBytes > 0
                                ? `${formatFileSize(job.loadedBytes)} / ${formatFileSize(job.totalBytes)}`
                                : job.loadedBytes > 0
                                  ? formatFileSize(job.loadedBytes)
                                  : ''}
                              {pct > 0 ? ` · ${pct}%` : ''}
                            </span>
                          </div>
                          {(active || job.status === 'installed') && (
                            <div className="fab-progress-bar">
                              <div
                                className={`fab-progress-fill${job.status === 'installed' ? ' is-done' : ''}`}
                                style={{ width: `${active && pct === 0 ? 30 : pct}%` }}
                              />
                            </div>
                          )}
                        </div>
                        <div className="fab-dl-actions">
                          {active && (
                            <button
                              type="button"
                              className="fab-btn-danger"
                              onClick={() => cancelDownloadJob(job.id)}
                            >
                              <PrismIcons.Xmark size={13} />
                              <span>Cancelar</span>
                            </button>
                          )}
                          {(job.status === 'error' || job.status === 'cancelled') && (
                            <button
                              type="button"
                              className="fab-btn-ghost"
                              onClick={() => void retryDownloadJob(job)}
                            >
                              <PrismIcons.Refresh size={13} />
                              <span>Tentar novamente</span>
                            </button>
                          )}
                          {job.status === 'installed' && (
                            <button
                              type="button"
                              className="fab-btn-ghost"
                              onClick={() => setTopSection('imported')}
                            >
                              <PrismIcons.FolderOpen size={13} />
                              <span>Instalados</span>
                            </button>
                          )}
                          {!active && (
                            <button
                              type="button"
                              className="fab-header-icon-btn"
                              title="Remover do histórico"
                              aria-label="Remover do histórico"
                              onClick={() => removeDownloadJob(job.id)}
                            >
                              <PrismIcons.Trash size={14} />
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Favorites Grid */}
          {topSection === 'favorites' && (
            <section className="fab-catalog-section">
              <div className="fab-section-head">
                <h2>Seus favoritos</h2>
              </div>
              {filteredFavorites.length > 0 ? (
                <div className="fab-grid">{filteredFavorites.map(renderFabCard)}</div>
              ) : (
                <div className="fab-empty">
                  <PrismIcons.Heart size={28} />
                  <strong>Nenhum favorito salvo ainda</strong>
                  <span>Toque no ícone de coração nos assets da Fab para salvá-los aqui.</span>
                </div>
              )}
            </section>
          )}

          {/* Unified Installed & Local Assets Manager */}
          {topSection === 'imported' && (
            <section className="fab-catalog-section">
              <div className="fab-section-head">
                <h2>Meus assets instalados</h2>
                <button
                  type="button"
                  className="fab-btn-ghost"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <PrismIcons.Upload size={13} />
                  <span>Importar arquivo local</span>
                </button>
              </div>

              {filteredInstalledFab.length === 0 && filteredImportedLocal.length === 0 ? (
                <div className="fab-empty">
                  <PrismIcons.FolderOpen size={28} />
                  <strong>Nenhum asset instalado ainda</strong>
                  <span>Baixe e instale assets autorizados da Fab ou solte arquivos .glb, .fbx, .obj, .zip, .hdr ou .wav aqui.</span>
                </div>
              ) : (
                <div className="fab-inst-list">
                  {filteredInstalledFab.map((rec) => {
                    const linkedLib = rec.libraryItemId
                      ? importedAssets.find((a) => a.id === rec.libraryItemId) ?? null
                      : null;
                    const validThumb = rec.thumbnailUrl && !brokenImages.has(rec.thumbnailUrl)
                      ? rec.thumbnailUrl
                      : linkedLib?.thumbnail ?? null;
                    return (
                      <article key={rec.id} className="fab-inst-row">
                        <div className="fab-inst-thumb">
                          {validThumb ? (
                            <img
                              src={validThumb}
                              alt={rec.title}
                              referrerPolicy="no-referrer"
                              onError={() => {
                                if (rec.thumbnailUrl) markBrokenImage(rec.thumbnailUrl);
                              }}
                            />
                          ) : (
                            <PrismIcons.Cube size={20} />
                          )}
                        </div>
                        <div className="fab-inst-body">
                          <div className="fab-inst-title-line">
                            <strong>{rec.title}</strong>
                            <span className="fab-inst-source">Fab</span>
                            <span className="fab-dl-tag">{rec.formatName}</span>
                            <span className="fab-dl-tag muted">{rec.licenseLabel}</span>
                          </div>
                          <div className="fab-inst-meta tabular-nums">
                            <span>{rec.creator}</span>
                            <span>·</span>
                            <span>{formatFileSize(rec.fileSize)}</span>
                            <span>·</span>
                            <span>{formatInstalledDate(rec.installedAt)}</span>
                            {rec.projectName && (
                              <>
                                <span>·</span>
                                <span>Projeto: {rec.projectName}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="fab-inst-actions">
                          {linkedLib && (
                            <>
                              <button
                                type="button"
                                className="fab-btn-solid"
                                onClick={() => importSavedItem(linkedLib, 'root')}
                              >
                                <PrismIcons.Plus size={13} />
                                <span>Inserir</span>
                              </button>
                              <button
                                type="button"
                                className="fab-btn-ghost"
                                onClick={() => setSelectedImported(linkedLib)}
                              >
                                <PrismIcons.Cube size={13} />
                                <span>Prévia 3D</span>
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className="fab-btn-ghost"
                            title="Baixar e reinstalar da Fab"
                            onClick={() => void reinstallInstalledAsset(rec)}
                          >
                            <PrismIcons.Refresh size={13} />
                            <span>Reinstalar</span>
                          </button>
                          <button
                            type="button"
                            className="fab-header-icon-btn"
                            title="Remover asset instalado"
                            aria-label={`Remover ${rec.title}`}
                            onClick={async () => {
                              const removed = removeInstalledRecord(rec.id);
                              if (removed?.libraryItemId) {
                                await deleteCustomAsset(removed.libraryItemId).catch(() => {});
                                await refreshImported();
                              }
                              show(`“${rec.title}” removido dos instalados.`, { variant: 'info' });
                            }}
                          >
                            <PrismIcons.Trash size={14} />
                          </button>
                        </div>
                      </article>
                    );
                  })}

                  {filteredImportedLocal.map((imp) => (
                    <article key={imp.id} className="fab-inst-row">
                      <div className="fab-inst-thumb">
                        {imp.thumbnail ? (
                          <img src={imp.thumbnail} alt={imp.name} />
                        ) : (
                          <PrismIcons.Box size={20} />
                        )}
                      </div>
                      <div className="fab-inst-body">
                        <div className="fab-inst-title-line">
                          <strong>{imp.name}</strong>
                          <span className="fab-inst-source is-local">Local</span>
                        </div>
                        <div className="fab-inst-meta tabular-nums">
                          <span>{imp.stats.verts.toLocaleString('pt-BR')} vértices</span>
                          <span>·</span>
                          <span>{imp.stats.faces.toLocaleString('pt-BR')} faces</span>
                          {imp.stats.bones > 0 && (
                            <>
                              <span>·</span>
                              <span>{imp.stats.bones} ossos</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="fab-inst-actions">
                        <button
                          type="button"
                          className="fab-btn-solid"
                          onClick={() => importSavedItem(imp, 'root')}
                        >
                          <PrismIcons.Plus size={13} />
                          <span>Inserir</span>
                        </button>
                        <button
                          type="button"
                          className="fab-btn-ghost"
                          onClick={() => setSelectedImported(imp)}
                        >
                          <PrismIcons.Cube size={13} />
                          <span>Prévia 3D</span>
                        </button>
                        <button
                          type="button"
                          className="fab-header-icon-btn"
                          title="Remover asset local"
                          aria-label={`Remover ${imp.name}`}
                          onClick={async () => {
                            await deleteCustomAsset(imp.id);
                            await refreshImported();
                            show(`“${imp.name}” removido.`, { variant: 'info' });
                          }}
                        >
                          <PrismIcons.Trash size={14} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Compact Background Active-Download Bar */}
      {activeJobs.length > 0 && topSection !== 'downloads' && (() => {
        const primary = activeJobs[0];
        const pct = primary.totalBytes > 0
          ? Math.min(100, Math.round((primary.loadedBytes / primary.totalBytes) * 100))
          : 0;
        return (
          <div className="fab-dl-bar" role="status" aria-live="polite">
            <div className="fab-dl-bar-progress">
              <div className="fab-dl-bar-fill" style={{ width: pct > 0 ? `${pct}%` : '28%' }} />
            </div>
            <div className="fab-dl-bar-info">
              <PrismIcons.Download size={14} />
              <strong>{primary.title}</strong>
              <span className="fab-dl-bar-meta tabular-nums">
                {activeJobs.length > 1 ? `(+${activeJobs.length - 1}) · ` : ''}
                {primary.phaseLabel}
                {pct > 0 ? ` · ${pct}%` : ''}
                {primary.speedBps > 0 ? ` · ${formatSpeed(primary.speedBps)}` : ''}
              </span>
            </div>
            <div className="fab-dl-bar-actions">
              <button
                type="button"
                className="fab-dl-bar-btn"
                onClick={() => cancelDownloadJob(primary.id)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="fab-dl-bar-btn is-primary"
                onClick={() => {
                  setSelectedFab(null);
                  setSelectedImported(null);
                  setTopSection('downloads');
                }}
              >
                Downloads
              </button>
            </div>
          </div>
        );
      })()}
      </div>

      {dragOver && (
        <div className="fab-drop-overlay" aria-hidden="true">
          <PrismIcons.Upload size={36} />
          <strong>Solte para importar no projeto</strong>
          <span>GLB, GLTF, FBX, OBJ, ZIP, HDRI, Áudio ou Texturas</span>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={`${SUPPORTED_MODEL_ACCEPT},${SUPPORTED_SKYBOX_ACCEPT},.wav,.mp3,.ogg,.flac,.m4a`}
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void handleImportFilesUniversal(Array.from(e.target.files));
          e.target.value = '';
        }}
      />
      <Toast message={message} />
    </div>
    </div>
  );
}
