import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { useSettings } from '../../settings/settingsStore';
import { SelectField, Toast, useToast } from '../ui/controls';
import { AssetStorePreview3D, type PreviewTarget } from './AssetStorePreview3D';
import {
  STORE_CATEGORIES,
  buildEquirectangularEnvDataUrl,
  buildPbrMapsFromPack,
  buildSprite2DDataUrl,
  buildTextureAndMaterialFromPbr,
  buildWavBlobFromAudioSpec,
  fetchFabListingDetail,
  fetchFabStatus,
  formatFileSize,
  getPrismNativeStoreCatalog,
  prismCategoryToAssetCategory,
  searchFabCatalog,
  type FabListingSummary,
  type FabStatusResponse,
  type PrismNativeStoreItem,
  type StoreCategoryId,
  type UnifiedStoreEntry,
} from '../../engine/store/fabStoreClient';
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
  inspectModelFiles,
  type ModelInspectInfo,
} from '../../engine/io/modelIO';
import {
  expandPackageFiles,
  organizeImportedFilesInProjectFs,
  splitModelImportGroups,
} from '../../engine/io/packageImport';
import { audioEngine } from '../../engine/audio/audioEngine';
import { boneLabel, createHumanoidArmature } from '../../engine/rig/humanoid';
import { retargetActionToArmature } from '../../engine/anim/retargeting';
import { cloneObjectDeep, uid } from '../../lib/utils';
import type { AssetCategory, AssetLibraryItem, ID, SceneObject } from '../../types';

type StoreSourceTab = 'all' | 'fab' | 'prism' | 'imported';

interface Props {
  onCloseStore?: () => void;
  initialCategory?: StoreCategoryId;
  initialTargetMode?: 'root' | 'bone' | 'replace';
}

export function PrismAssetStore({ onCloseStore, initialCategory, initialTargetMode }: Props) {
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const activeCollectionId = useStudio((s) => s.activeCollectionId);
  const importIntoTarget = useStudio((s) => s.importIntoTarget);
  const addTexture = useStudio((s) => s.addTexture);
  const addAudioClip = useStudio((s) => s.addAudioClip);
  const addImageSprite = useStudio((s) => s.addImageSprite);
  const mutate = useStudio((s) => s.mutate);
  const setSelection = useStudio((s) => s.setSelection);
  const setActiveMaterial = useStudio((s) => s.setActiveMaterial);

  const { message, show } = useToast();

  const [sourceTab, setSourceTab] = useState<StoreSourceTab>('all');
  const [category, setCategory] = useState<StoreCategoryId>(initialCategory ?? 'all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [formatFilter, setFormatFilter] = useState<'all' | 'glb' | 'fbx' | 'obj'>('all');
  const [licenseFilter, setLicenseFilter] = useState<'all' | 'cc0' | 'cc-by' | 'standard'>('all');
  const [freeOnly, setFreeOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'relevance' | 'newest' | 'popular' | 'price_asc'>('relevance');

  const [fabStatus, setFabStatus] = useState<FabStatusResponse>({
    ok: false,
    fabReachable: true,
  });

  const [fabItems, setFabItems] = useState<FabListingSummary[]>([]);
  const [fabNextCursor, setFabNextCursor] = useState<string | null>(null);
  const [fabLoading, setFabLoading] = useState(false);
  const [fabError, setFabError] = useState<string | null>(null);

  const [importedAssets, setImportedAssets] = useState<AssetLibraryItem[]>([]);
  const [prismThumbs, setPrismThumbs] = useState<Record<string, string>>({});
  const [brokenImages, setBrokenImages] = useState<Set<string>>(() => new Set());

  const [selectedEntry, setSelectedEntry] = useState<UnifiedStoreEntry | null>(null);
  const [detailListing, setDetailListing] = useState<FabListingSummary | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedFormatCode, setSelectedFormatCode] = useState<string>('');
  const [selectedFileUid, setSelectedFileUid] = useState<string>('');
  const [busyAction, setBusyAction] = useState(false);

  // Local / Drag-and-drop staged files
  const [stagedFiles, setStagedFiles] = useState<File[]>([]);
  const [inspectInfo, setInspectInfo] = useState<ModelInspectInfo | null>(null);
  const [targetMode, setTargetMode] = useState<'root' | 'child' | 'bone' | 'replace'>(
    initialTargetMode ?? 'root',
  );
  const [targetBoneId, setTargetBoneId] = useState<string>('');
  const [saveName, setSaveName] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const nativeCatalog = useMemo(() => getPrismNativeStoreCatalog(), []);

  useEffect(() => {
    if (initialCategory) setCategory(initialCategory);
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
    void listCustomAssets().then(setImportedAssets);
  }, []);

  // Generate clean 3D/PBR/Env thumbnails for native PRISM items lazily
  useEffect(() => {
    const missing = nativeCatalog.filter((it) => !it.thumbnailDataUrl && !prismThumbs[it.id]);
    if (!missing.length) return;
    let idx = 0;
    let raf = 0;
    const step = () => {
      if (idx >= missing.length) return;
      const item = missing[idx++];
      let thumb: string | undefined;
      if (item.assetItem) {
        thumb = item.assetItem.thumbnail ?? renderAssetThumbnail(item.assetItem.objects, item.assetItem.materials);
      } else if (item.pbrPack) {
        thumb = buildPbrMapsFromPack(item.pbrPack, 160).albedoUrl;
      } else if (item.envSpec) {
        thumb = buildEquirectangularEnvDataUrl(item.envSpec, 240, 120);
      } else if (item.spriteSpec) {
        thumb = buildSprite2DDataUrl(item.spriteSpec);
      }
      if (thumb) {
        setPrismThumbs((prev) => ({ ...prev, [item.id]: thumb! }));
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [nativeCatalog, prismThumbs]);

  // Load live Epic Games Fab catalog whenever query/filters change
  const loadFabResults = useCallback(async (cursor = '', append = false) => {
    if (category === 'imported' || sourceTab === 'prism' || sourceTab === 'imported') return;

    setFabLoading(true);
    setFabError(null);
    const res = await searchFabCatalog({
      q: debouncedSearch,
      category,
      format: formatFilter,
      license: licenseFilter,
      isFree: freeOnly,
      sort: sortBy,
      cursor,
      count: 24,
    });
    setFabLoading(false);
    if (!res.ok) {
      setFabError(res.error ?? 'Falha ao consultar Fab.');
      return;
    }
    setFabItems((prev) => (append ? [...prev, ...res.results] : res.results));
    setFabNextCursor(res.nextCursor);
  }, [category, sourceTab, debouncedSearch, formatFilter, licenseFilter, freeOnly, sortBy]);

  useEffect(() => {
    void loadFabResults('', false);
  }, [loadFabResults]);

  // Load detailed metadata + downloadable files whenever a Fab item is selected
  useEffect(() => {
    if (!selectedEntry || selectedEntry.source !== 'fab') {
      setDetailListing(null);
      setSelectedFormatCode('');
      setSelectedFileUid('');
      return;
    }
    const base = selectedEntry.item;
    setDetailListing(base);
    let cancelled = false;
    setDetailLoading(true);
    void fetchFabListingDetail(base.uid).then((res) => {
      if (cancelled) return;
      setDetailLoading(false);
      const full = res.ok && res.listing ? res.listing : base;
      setDetailListing(full);
      const preferredFmt =
        full.formats.find((f) => f.prismCompatible && f.files.length > 0)
        ?? full.formats.find((f) => f.files.length > 0)
        ?? full.formats[0];
      setSelectedFormatCode(preferredFmt?.code ?? '');
      setSelectedFileUid(preferredFmt?.files[0]?.uid ?? '');
    });
    return () => {
      cancelled = true;
    };
  }, [selectedEntry]);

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

  const filteredNative = useMemo(() => {
    if (category === 'imported' || sourceTab === 'fab' || sourceTab === 'imported') {
      return [];
    }
    const q = search.trim().toLowerCase();
    return nativeCatalog.filter((it) => {
      if (category !== 'all' && it.category !== category) return false;
      if (licenseFilter === 'cc-by') return false;
      if (!q) return true;
      return (
        it.title.toLowerCase().includes(q)
        || it.description.toLowerCase().includes(q)
        || it.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [nativeCatalog, category, sourceTab, search, licenseFilter]);

  const filteredImported = useMemo(() => {
    if (sourceTab !== 'imported' && category !== 'imported' && sourceTab !== 'all') return [];
    const q = search.trim().toLowerCase();
    return importedAssets.filter((it) => {
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q)
        || (it.description?.toLowerCase().includes(q) ?? false)
        || it.tags.some((t) => t.toLowerCase().includes(t))
      );
    });
  }, [importedAssets, sourceTab, category, search]);

  const visibleEntries = useMemo<UnifiedStoreEntry[]>(() => {
    const entries: UnifiedStoreEntry[] = [];
    if (category === 'imported' || sourceTab === 'imported') {
      for (const imp of filteredImported) {
        entries.push({ source: 'imported', id: `imp:${imp.id}`, item: imp });
      }
      return entries;
    }
    if (sourceTab === 'all' || sourceTab === 'prism') {
      for (const pr of filteredNative) {
        entries.push({ source: 'prism', id: pr.id, item: pr });
      }
    }
    if (sourceTab === 'all' || sourceTab === 'fab') {
      for (const fb of fabItems) {
        entries.push({ source: 'fab', id: `fab:${fb.uid}`, item: fb });
      }
    }
    if (sourceTab === 'all' && category === 'all') {
      for (const imp of filteredImported) {
        entries.push({ source: 'imported', id: `imp:${imp.id}`, item: imp });
      }
    }
    return entries;
  }, [category, sourceTab, filteredImported, filteredNative, fabItems]);

  useEffect(() => {
    if (!selectedEntry && visibleEntries.length > 0) {
      setSelectedEntry(visibleEntries[0]);
    }
  }, [visibleEntries, selectedEntry]);

  const previewTarget = useMemo<PreviewTarget | null>(() => {
    if (stagedFiles.length > 0) {
      return { kind: 'staged', files: stagedFiles, name: stagedFiles[0].name };
    }
    if (!selectedEntry) return null;
    if (selectedEntry.source === 'prism') return { kind: 'prism', item: selectedEntry.item };
    if (selectedEntry.source === 'imported') {
      return {
        kind: 'imported',
        objects: selectedEntry.item.objects,
        materials: selectedEntry.item.materials,
        name: selectedEntry.item.name,
      };
    }
    return { kind: 'fab', item: detailListing ?? selectedEntry.item };
  }, [stagedFiles, selectedEntry, detailListing]);

  const refreshImported = async () => {
    const updated = await listCustomAssets();
    setImportedAssets(updated);
  };

  /* ---------------------------------------------------------------- */
  /* Import Handlers (3D, Characters, Animations, PBR, Env, Audio, 2D)*/
  /* ---------------------------------------------------------------- */

  const handleImportFilesUniversal = async (rawFiles: File[], sourceLabel?: string) => {
    if (!project || !rawFiles.length) return;
    setBusyAction(true);
    try {
      const colId = activeCollectionId ?? project.collections[0]?.id ?? 'col_default';
      const expanded = await expandPackageFiles(rawFiles);
      const files = expanded.files.length ? expanded.files : rawFiles;
      const modelFiles = files.filter((f) => /\.(glb|gltf|fbx|obj|stl|dae|ply|3mf)$/i.test(f.name));
      const audioFiles = files.filter((f) => /\.(wav|mp3|ogg|flac|m4a)$/i.test(f.name));
      const skyboxFiles = files.filter((f) => /\.(hdr|exr)$/i.test(f.name));
      const imgFiles = files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name));

      let importedCount = 0;

      if (modelFiles.length > 0) {
        const groups = splitModelImportGroups(files);
        for (const grp of groups.slice(0, 8)) {
          const payload = await importModelFiles(grp, colId, useSettings.getState().importDefaults);
          const effectiveTargetId =
            targetMode === 'bone'
              ? (selectedArmature?.id ?? null)
              : targetMode === 'child' || targetMode === 'replace'
                ? (selectedObj?.id ?? null)
                : null;
          importIntoTarget(payload, {
            mode: targetMode,
            targetObjectId: effectiveTargetId,
            boneId: targetMode === 'bone' ? targetBoneId : null,
            collectionId: colId,
          });

          const thumb = renderAssetThumbnail(payload.objects, payload.materials);
          const savedItem = buildLibraryItemFromSelection(
            { ...project, objects: payload.objects, materials: payload.materials, textures: payload.textures, actions: payload.actions },
            payload.objects.map((o) => o.id),
            (sourceLabel ?? grp[0].name).replace(/\.[^.]+$/, ''),
            'imported',
            thumb,
          );
          await saveCustomAsset(savedItem);
          importedCount += payload.objects.length;
        }
        await organizeImportedFilesInProjectFs(project.id, expanded).catch(() => {});
      }

      if (skyboxFiles.length > 0) {
        const sky = await importSkyboxFiles(skyboxFiles);
        mutate('Importar Ambiente HDRI/Skybox', (p) => {
          p.environment.background = 'skybox';
          p.environment.skybox = sky;
        });
        importedCount += 1;
      }

      for (const af of audioFiles) {
        const clip = await audioEngine.createClipFromFile(af, af.name.replace(/\.[^.]+$/, ''), 0, 'sfx', 0);
        addAudioClip(clip);
        importedCount += 1;
      }

      if (modelFiles.length === 0 && imgFiles.length > 0) {
        for (const imf of imgFiles) {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const rd = new FileReader();
            rd.onload = () => resolve(String(rd.result));
            rd.onerror = () => reject(new Error('Falha ao ler imagem'));
            rd.readAsDataURL(imf);
          });
          if (project.engineMode === '2d') {
            addImageSprite(imf.name, dataUrl, 512, 512);
          } else {
            addTexture(imf.name, dataUrl, 512, 512);
          }
          importedCount += 1;
        }
      }

      await refreshImported();
      setStagedFiles([]);
      setInspectInfo(null);
      show(
        importedCount > 0
          ? `${importedCount} recurso(s) importado(s) para o projeto e salvo(s) em Importados.`
          : 'Nenhum arquivo compatível encontrado no pacote.',
        { title: 'PRISM Asset Store', variant: importedCount > 0 ? 'success' : 'warning' },
      );
    } catch (e: any) {
      show(e?.message ?? 'Falha ao importar arquivos para o projeto.', { title: 'Erro de importação', variant: 'error' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleStageLocalFiles = async (list: FileList | File[]) => {
    const raw = Array.from(list);
    if (!raw.length) return;
    const has3d = raw.some((f) => /\.(glb|gltf|fbx|obj|stl|dae|ply|3mf|zip)$/i.test(f.name));
    if (!has3d) {
      await handleImportFilesUniversal(raw);
      return;
    }
    setStagedFiles(raw);
    try {
      const expanded = await expandPackageFiles(raw);
      const info = await inspectModelFiles(expanded.files.length ? expanded.files : raw);
      setInspectInfo(info);
    } catch {
      setInspectInfo(null);
    }
  };

  const importPrismItem = async (item: PrismNativeStoreItem, mode: 'root' | 'bone' | 'replace' = 'root') => {
    if (!project) return;
    const colId = activeCollectionId ?? project.collections[0]?.id ?? 'col_default';
    setBusyAction(true);
    try {
      if ((item.kind === 'model' || item.kind === 'character') && item.assetItem) {
        if (mode === 'bone') {
          if (!selectedArmature?.armature) {
            show('Adicione ou selecione um personagem com esqueleto para acoplar ao osso.', { variant: 'info' });
            return;
          }
          const prefBone =
            (item.assetItem.suggestedBone && selectedArmature.armature.bones.find((b) => b.id === item.assetItem!.suggestedBone)?.id)
            ?? (targetBoneId && selectedArmature.armature.bones.find((b) => b.id === targetBoneId)?.id)
            ?? selectedArmature.armature.bones[0]?.id;
          if (!prefBone) return;
          const payload = instantiateAssetItem(item.assetItem, selectedArmature.collectionId);
          importIntoTarget(payload, {
            mode: 'bone',
            targetObjectId: selectedArmature.id,
            boneId: prefBone,
            collectionId: selectedArmature.collectionId,
          });
          show(`“${item.title}” acoplado ao osso de ${selectedArmature.name}.`, { title: 'Acessório acoplado', variant: 'success' });
          return;
        }
        if (mode === 'replace') {
          if (!selectedObj || selectedObj.kind !== 'mesh') {
            show('Selecione uma malha na cena para substituir.', { variant: 'info' });
            return;
          }
          const payload = instantiateAssetItem(item.assetItem, selectedObj.collectionId);
          importIntoTarget(payload, { mode: 'replace', targetObjectId: selectedObj.id });
          show(`Malha de “${selectedObj.name}” substituída por “${item.title}”.`, { title: 'Geometria substituída', variant: 'success' });
          return;
        }
        const payload = instantiateAssetItem(item.assetItem, colId);
        importIntoTarget(payload, { mode: 'root', collectionId: colId });
        show(`“${item.title}” adicionado à cena.`, { title: 'Importado', variant: 'success' });
        return;
      }

      if (item.kind === 'animation' && item.actionClip) {
        const cloned = cloneObjectDeep(item.actionClip);
        cloned.id = uid('act_');
        const arm = selectedArmature;
        const sourceHumanoid = createHumanoidArmature();
        const finalAction = arm?.armature
          ? retargetActionToArmature(
              cloned,
              'anim_preview_arm',
              sourceHumanoid,
              arm.id,
              arm.armature,
              item.title,
              project?.render.fps ?? 30,
            )
          : cloned;
        mutate(`Importar animação ${item.title}`, (p) => {
          p.actions.push(finalAction);
          p.activeActionId = finalAction.id;
          p.render.frameEnd = Math.max(p.render.frameEnd, finalAction.frameEnd);
        });
        show(`Animação “${item.title}” adicionada ao projeto${arm ? ` e vinculada a ${arm.name}` : ''}.`, {
          title: 'Animação importada',
          variant: 'success',
        });
        return;
      }

      if ((item.kind === 'pbr_texture' || item.kind === 'material') && item.pbrPack) {
        const { material, textures } = buildTextureAndMaterialFromPbr(item.pbrPack);
        mutate(`Importar PBR ${item.title}`, (p) => {
          p.textures.push(...textures);
          p.materials.push(material);
          if (selectedObj?.kind === 'mesh' && selectedObj.mesh) {
            selectedObj.mesh.materialId = material.id;
          }
        });
        setActiveMaterial(material.id);
        show(
          selectedObj?.kind === 'mesh'
            ? `Material PBR “${item.title}” aplicado em “${selectedObj.name}”.`
            : `Material PBR “${item.title}” (${textures.length} mapas) adicionado ao projeto.`,
          { title: 'Material & Texturas PBR', variant: 'success' },
        );
        return;
      }

      if (item.kind === 'environment' && item.envSpec) {
        const dataUrl = buildEquirectangularEnvDataUrl(item.envSpec, 1024, 512);
        const blob = await (await fetch(dataUrl)).blob();
        const file = new File([blob], `${item.envSpec.name.replace(/\s+/g, '_')}.png`, { type: 'image/png' });
        const sky = await importSkyboxFiles([file]);
        mutate(`Aplicar ambiente ${item.title}`, (p) => {
          p.environment.background = 'skybox';
          p.environment.skybox = sky;
        });
        show(`Ambiente 360° “${item.title}” aplicado à cena.`, { title: 'Ambiente aplicado', variant: 'success' });
        return;
      }

      if (item.kind === 'audio' && item.audioSpec) {
        const wav = buildWavBlobFromAudioSpec(item.audioSpec);
        const clip = await audioEngine.createClipFromFile(wav, item.title, 0, item.audioSpec.audioCategory, 0);
        addAudioClip(clip);
        show(`Áudio “${item.title}” importado para a faixa do estúdio.`, { title: 'Áudio importado', variant: 'success' });
        return;
      }

      if (item.kind === 'sprite2d' && item.spriteSpec) {
        const url = item.thumbnailDataUrl ?? buildSprite2DDataUrl(item.spriteSpec);
        addImageSprite(item.title, url, item.spriteSpec.width, item.spriteSpec.height);
        show(`Recurso 2D “${item.title}” adicionado ao projeto.`, { title: 'Recurso 2D importado', variant: 'success' });
      }
    } finally {
      setBusyAction(false);
    }
  };

  const importSavedItem = (item: AssetLibraryItem, mode: 'root' | 'bone' | 'replace' = 'root') => {
    if (!project) return;
    const colId = activeCollectionId ?? project.collections[0]?.id ?? 'col_default';
    if (mode === 'bone') {
      if (!selectedArmature?.armature) {
        show('Selecione um personagem/armadura na cena para acoplar.', { variant: 'info' });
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
        show('Selecione uma malha para substituir.', { variant: 'info' });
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
  };

  const handleSaveSelectionToImported = async () => {
    if (!project || !selection.objectIds.length) {
      show('Selecione um objeto da cena para salvar em Importados.', { variant: 'info' });
      return;
    }
    const first = project.objects.find((o) => o.id === selection.objectIds[0]);
    const name = saveName.trim() || first?.name || 'Asset Salvo';
    const cat: AssetCategory = prismCategoryToAssetCategory(category);
    const subset = buildLibraryItemFromSelection(project, selection.objectIds, name, cat);
    subset.thumbnail = renderAssetThumbnail(subset.objects, subset.materials);
    await saveCustomAsset(subset);
    await refreshImported();
    setSaveName('');
    setCategory('imported');
    setSelectedEntry({ source: 'imported', id: `imp:${subset.id}`, item: subset });
    show(`“${subset.name}” salvo em Importados.`, { title: 'Salvo', variant: 'success' });
  };

  if (!project) return null;

  const activeFab = selectedEntry?.source === 'fab' ? (detailListing ?? selectedEntry.item) : null;
  const activeFormatObj = activeFab?.formats.find((f) => f.code === selectedFormatCode) ?? activeFab?.formats[0];

  return (
    <div className="pas-root" aria-label="PRISM ASSET STORE">
      {/* Store Top Header */}
      <div className="pas-header">
        <div className="pas-brand-group">
          <PrismIcons.Boxes3 size={16} />
          <div className="pas-brand-titles">
            <strong>PRISM ASSET STORE</strong>
            <span>Integrado à loja oficial Epic Games Fab · {fabStatus.fabReachable ? 'Catálogo Online' : 'Modo Local'}</span>
          </div>
        </div>

        <div className="pas-source-tabs" role="tablist" aria-label="Fonte de Assets">
          {(
            [
              { id: 'all', label: 'Tudo (Fab + PRISM)' },
              { id: 'fab', label: 'Epic Games Fab' },
              { id: 'prism', label: 'PRISM Essentials' },
              { id: 'imported', label: `Importados (${importedAssets.length})` },
            ] as Array<{ id: StoreSourceTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={sourceTab === tab.id}
              className={`pas-tab-btn${sourceTab === tab.id ? ' active' : ''}`}
              onClick={() => {
                setSourceTab(tab.id);
                if (tab.id === 'imported') setCategory('imported');
                else if (category === 'imported') setCategory('all');
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="pas-header-actions">
          <button
            type="button"
            className="btn small primary"
            onClick={() => fileInputRef.current?.click()}
          >
            <PrismIcons.Upload size={12} />
            <span>Importar Arquivo</span>
          </button>
          {onCloseStore && (
            <button type="button" className="btn small" onClick={onCloseStore}>
              <PrismIcons.Cube size={12} />
              <span>Voltar à Cena</span>
            </button>
          )}
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="pas-toolbar">
        <div className="pas-search-box">
          <PrismIcons.Search size={13} className="pas-search-icon" />
          <input
            className="input pas-search-input"
            placeholder="Pesquisar modelos 3D, personagens, animações, PBR, ambientes, sons, 2D…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="pas-search-clear"
              aria-label="Limpar busca"
              onClick={() => setSearch('')}
            >
              <PrismIcons.Xmark size={12} />
            </button>
          )}
        </div>

        <div className="pas-filters">
          <SelectField
            size="sm"
            value={formatFilter}
            onChange={(v) => setFormatFilter(v as any)}
            options={[
              { value: 'all', label: 'Formato: Todos' },
              { value: 'glb', label: 'GLB (Direto)' },
              { value: 'fbx', label: 'FBX' },
              { value: 'obj', label: 'OBJ' },
            ]}
          />
          <SelectField
            size="sm"
            value={licenseFilter}
            onChange={(v) => setLicenseFilter(v as any)}
            options={[
              { value: 'all', label: 'Licença: Todas' },
              { value: 'cc0', label: 'CC0 Domínio Público' },
              { value: 'cc-by', label: 'CC BY 4.0' },
              { value: 'standard', label: 'Padrão Fab' },
            ]}
          />
          <SelectField
            size="sm"
            value={sortBy}
            onChange={(v) => setSortBy(v as any)}
            options={[
              { value: 'relevance', label: 'Relevância' },
              { value: 'popular', label: 'Mais Populares' },
              { value: 'newest', label: 'Mais Recentes' },
              { value: 'price_asc', label: 'Menor Preço' },
            ]}
          />
          <button
            type="button"
            className={`btn small${freeOnly ? ' primary' : ''}`}
            onClick={() => setFreeOnly((v) => !v)}
          >
            Gratuitos
          </button>
        </div>
      </div>

      {/* Main 3-Column Studio Store Shell */}
      <div className="pas-body">
        {/* Category Rail */}
        <aside className="pas-cats" aria-label="Categorias">
          <div className="pas-side-heading">Categorias</div>
          {STORE_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`pas-cat-item${category === cat.id ? ' active' : ''}`}
              onClick={() => {
                setCategory(cat.id);
                if (cat.id === 'imported') setSourceTab('imported');
                else if (sourceTab === 'imported') setSourceTab('all');
              }}
            >
              <span>{cat.label}</span>
              {cat.id === 'imported' && <span className="pas-cat-num">{importedAssets.length}</span>}
            </button>
          ))}

          <div className="pas-save-selection">
            <div className="pas-side-heading">Salvar Seleção da Cena</div>
            <input
              className="input"
              placeholder={selectedObj ? selectedObj.name : 'Selecione um objeto…'}
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
            />
            <button
              type="button"
              className="btn small primary"
              disabled={!selection.objectIds.length}
              onClick={() => void handleSaveSelectionToImported()}
            >
              <PrismIcons.Bookmark size={12} />
              <span>Salvar em Importados</span>
            </button>
          </div>
        </aside>

        {/* Catalog Grid + Dropzone */}
        <section
          className={`pas-catalog-pane${dragOver ? ' drag-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files?.length) void handleStageLocalFiles(e.dataTransfer.files);
          }}
        >
          {stagedFiles.length > 0 && (
            <div className="pas-staged-banner">
              <div>
                <strong>{stagedFiles[0].name}</strong>
                <span className="muted">
                  {' '}
                  {inspectInfo
                    ? `· ${inspectInfo.format} · ${inspectInfo.verts.toLocaleString('pt-BR')} verts · ${inspectInfo.bones} ossos`
                    : `· ${stagedFiles.length} arquivo(s) prontos`}
                </span>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn small primary"
                  disabled={busyAction}
                  onClick={() => void handleImportFilesUniversal(stagedFiles)}
                >
                  {busyAction ? 'Importando…' : 'Importar para Projeto'}
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    setStagedFiles([]);
                    setInspectInfo(null);
                  }}
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {fabError && sourceTab !== 'prism' && category !== 'imported' && (
            <div className="pas-notice">
              <PrismIcons.Warning size={14} />
              <span>{fabError} — exibindo recursos nativos e importados disponíveis.</span>
            </div>
          )}

          <div className="pas-grid">
            {visibleEntries.map((entry) => {
              const isSelected = selectedEntry?.id === entry.id;
              if (entry.source === 'fab') {
                const it = entry.item;
                const thumb = it.thumbnailUrl && !brokenImages.has(it.thumbnailUrl) ? it.thumbnailUrl : null;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className={`pas-card${isSelected ? ' active' : ''}`}
                    onClick={() => {
                      setStagedFiles([]);
                      setSelectedEntry(entry);
                    }}
                  >
                    <div className="pas-card-media">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={it.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={() => {
                            setBrokenImages((prev) => new Set(prev).add(thumb));
                          }}
                        />
                      ) : (
                        <div className="pas-card-fallback">
                          <PrismIcons.Cube size={24} />
                        </div>
                      )}
                      <span className="pas-card-source">FAB</span>
                    </div>
                    <div className="pas-card-body">
                      <div className="pas-card-title" title={it.title}>{it.title}</div>
                      <div className="pas-card-meta">
                        <span>{it.creator}</span>
                        <span className={it.isFree ? 'pas-price-free' : ''}>{it.priceFormatted}</span>
                      </div>
                    </div>
                  </button>
                );
              }

              if (entry.source === 'prism') {
                const it = entry.item;
                const thumb = it.thumbnailDataUrl ?? prismThumbs[it.id] ?? null;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className={`pas-card${isSelected ? ' active' : ''}`}
                    onClick={() => {
                      setStagedFiles([]);
                      setSelectedEntry(entry);
                    }}
                    onDoubleClick={() => void importPrismItem(it, 'root')}
                  >
                    <div className="pas-card-media">
                      {thumb ? (
                        <img src={thumb} alt={it.title} />
                      ) : (
                        <div className="pas-card-fallback">
                          {it.kind === 'audio' ? <PrismIcons.Volume size={24} /> : <PrismIcons.Cube size={24} />}
                        </div>
                      )}
                      <span className="pas-card-source">PRISM</span>
                    </div>
                    <div className="pas-card-body">
                      <div className="pas-card-title" title={it.title}>{it.title}</div>
                      <div className="pas-card-meta">
                        <span>{it.formatLabel}</span>
                        <span className="pas-price-free">{it.priceFormatted}</span>
                      </div>
                    </div>
                  </button>
                );
              }

              const imp = entry.item;
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={`pas-card${isSelected ? ' active' : ''}`}
                  onClick={() => {
                    setStagedFiles([]);
                    setSelectedEntry(entry);
                  }}
                  onDoubleClick={() => importSavedItem(imp, 'root')}
                >
                  <div className="pas-card-media">
                    {imp.thumbnail ? (
                      <img src={imp.thumbnail} alt={imp.name} />
                    ) : (
                      <div className="pas-card-fallback">
                        <PrismIcons.Box size={24} />
                      </div>
                    )}
                    <span className="pas-card-source">IMPORTADO</span>
                  </div>
                  <div className="pas-card-body">
                    <div className="pas-card-title" title={imp.name}>{imp.name}</div>
                    <div className="pas-card-meta">
                      <span>{imp.stats.verts.toLocaleString('pt-BR')} verts</span>
                      <span>{imp.stats.bones > 0 ? `${imp.stats.bones} ossos` : `${imp.stats.faces} faces`}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {!fabLoading && visibleEntries.length === 0 && (
            <div className="pas-empty">
              <PrismIcons.Search size={24} style={{ opacity: 0.4 }} />
              <strong>Nenhum asset encontrado</strong>
              <span>Ajuste os filtros ou arraste arquivos .glb, .fbx, .obj, .hdr, .wav ou .png aqui.</span>
            </div>
          )}

          {fabLoading && (
            <div className="pas-loading-row">Consultando catálogo oficial Epic Games Fab…</div>
          )}

          {fabNextCursor && !fabLoading && (sourceTab === 'all' || sourceTab === 'fab') && category !== 'imported' && (
            <div className="pas-load-more">
              <button type="button" className="btn small" onClick={() => void loadFabResults(fabNextCursor, true)}>
                Carregar mais resultados da Fab
              </button>
            </div>
          )}
        </section>

        {/* Right Detail & 3D Preview Inspector */}
        <aside className="pas-detail-pane" aria-label="Pré-visualização 3D e Detalhes">
          <AssetStorePreview3D target={previewTarget} />

          {selectedEntry?.source === 'fab' && activeFab && (
            <div className="pas-detail-body">
              <div className="pas-detail-head">
                <h4>{activeFab.title}</h4>
                <div className="pas-detail-sub">
                  <span>{activeFab.creator}</span>
                  <span>·</span>
                  <span>{activeFab.categoryName}</span>
                  <span>·</span>
                  <span className={activeFab.isFree ? 'pas-price-free' : ''}>{activeFab.priceFormatted}</span>
                </div>
              </div>

              {activeFab.description && (
                <p className="pas-detail-desc">{activeFab.description.slice(0, 260)}{activeFab.description.length > 260 ? '…' : ''}</p>
              )}

              <div className="pas-specs-block">
                <div className="pas-block-label">Licenças e Permissões (Fab)</div>
                {activeFab.licenses.map((lic) => (
                  <div key={lic.uid || lic.slug} className="pas-spec-row">
                    <span>{lic.isCc0 ? 'CC0 (Domínio Público)' : lic.isCc ? 'CC BY 4.0 (Atribuição)' : `Fab ${lic.name}`}</span>
                    <b>{lic.priceFormatted}</b>
                  </div>
                ))}
                {activeFab.polyCount && (
                  <div className="pas-spec-row">
                    <span>Polígonos</span>
                    <b>{(activeFab.polyCount.min ?? activeFab.polyCount.max ?? 0).toLocaleString('pt-BR')}</b>
                  </div>
                )}
              </div>

              {detailLoading ? (
                <div className="muted" style={{ fontSize: 11 }}>Verificando formatos e permissões na Fab…</div>
              ) : (
                <div className="pas-specs-block">
                  <div className="pas-block-label">Formatos disponíveis</div>
                  {activeFab.formats.length > 0 ? (
                    <>
                      <SelectField
                        size="sm"
                        value={selectedFormatCode}
                        onChange={(code) => {
                          setSelectedFormatCode(code);
                          const f = activeFab.formats.find((x) => x.code === code);
                          setSelectedFileUid(f?.files[0]?.uid ?? '');
                        }}
                        options={activeFab.formats.map((f) => ({
                          value: f.code,
                          label: `${f.name}${f.prismCompatible ? ' (PRISM)' : ''}`,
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
                    </>
                  ) : (
                    <div className="muted" style={{ fontSize: 11 }}>
                      Formatos listados diretamente na página do item na Fab.
                    </div>
                  )}
                </div>
              )}

              <div className="pas-permission-note">
                <span>
                  Baixe o arquivo na página oficial da Fab e arraste-o aqui ou use <b>Importar Arquivo</b> para inserir no projeto.
                </span>
              </div>

              <div className="pas-detail-actions">
                <a
                  href={activeFab.fabUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn primary"
                >
                  <PrismIcons.ExternalLink size={13} />
                  <span>Abrir na Epic Games Fab</span>
                </a>
                <button
                  type="button"
                  className="btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <PrismIcons.Upload size={13} />
                  <span>Importar Arquivo</span>
                </button>
              </div>
            </div>
          )}

          {selectedEntry?.source === 'prism' && (
            <div className="pas-detail-body">
              <div className="pas-detail-head">
                <h4>{selectedEntry.item.title}</h4>
                <div className="pas-detail-sub">
                  <span>{selectedEntry.item.creator}</span>
                  <span>·</span>
                  <span>{selectedEntry.item.licenseLabel}</span>
                </div>
              </div>
              <p className="pas-detail-desc">{selectedEntry.item.description}</p>

              <div className="pas-specs-block">
                <div className="pas-block-label">Especificações</div>
                <div className="pas-spec-row">
                  <span>Formato</span>
                  <b>{selectedEntry.item.formatLabel}</b>
                </div>
                <div className="pas-spec-row">
                  <span>Licença</span>
                  <b>{selectedEntry.item.licenseLabel}</b>
                </div>
              </div>

              {(selectedEntry.item.kind === 'model' || selectedEntry.item.kind === 'character') && selectedArmature && (
                <div className="pas-specs-block">
                  <div className="pas-block-label">Destino / Osso ({selectedArmature.name})</div>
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

              <div className="pas-detail-actions">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busyAction}
                  onClick={() => void importPrismItem(selectedEntry.item, 'root')}
                >
                  <PrismIcons.Plus size={13} />
                  <span>
                    {selectedEntry.item.kind === 'environment'
                      ? 'Aplicar Ambiente na Cena'
                      : selectedEntry.item.kind === 'pbr_texture' || selectedEntry.item.kind === 'material'
                        ? (selectedObj?.kind === 'mesh' ? `Aplicar em ${selectedObj.name}` : 'Criar Material PBR')
                        : selectedEntry.item.kind === 'audio'
                          ? 'Importar Áudio para Cena'
                          : selectedEntry.item.kind === 'animation'
                            ? 'Importar Animação'
                            : 'Importar para Cena'}
                  </span>
                </button>
                {(selectedEntry.item.kind === 'model' || selectedEntry.item.kind === 'character') && selectedArmature && selectedEntry.item.category !== 'characters' && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void importPrismItem(selectedEntry.item, 'bone')}
                  >
                    <PrismIcons.PersonRig size={13} />
                    <span>Acoplar em {selectedArmature.name}</span>
                  </button>
                )}
                {(selectedEntry.item.kind === 'model' || selectedEntry.item.kind === 'character') && selectedObj?.kind === 'mesh' && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void importPrismItem(selectedEntry.item, 'replace')}
                  >
                    <PrismIcons.Refresh size={13} />
                    <span>Substituir “{selectedObj.name}”</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {selectedEntry?.source === 'imported' && (
            <div className="pas-detail-body">
              <div className="pas-detail-head">
                <h4>{selectedEntry.item.name}</h4>
                <div className="pas-detail-sub">
                  <span>Importado Local</span>
                  <span>·</span>
                  <span>{selectedEntry.item.stats.verts.toLocaleString('pt-BR')} vértices</span>
                  <span>·</span>
                  <span>{selectedEntry.item.stats.faces.toLocaleString('pt-BR')} faces</span>
                </div>
              </div>
              <p className="pas-detail-desc">{selectedEntry.item.description || 'Asset salvo na sua biblioteca de importados.'}</p>

              <div className="pas-detail-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => importSavedItem(selectedEntry.item, 'root')}
                >
                  <PrismIcons.Plus size={13} />
                  <span>Inserir na Cena</span>
                </button>
                {selectedArmature && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => importSavedItem(selectedEntry.item, 'bone')}
                  >
                    <PrismIcons.PersonRig size={13} />
                    <span>Acoplar a {selectedArmature.name}</span>
                  </button>
                )}
                {selectedObj?.kind === 'mesh' && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => importSavedItem(selectedEntry.item, 'replace')}
                  >
                    <PrismIcons.Refresh size={13} />
                    <span>Substituir “{selectedObj.name}”</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn danger"
                  onClick={async () => {
                    await deleteCustomAsset(selectedEntry.item.id);
                    await refreshImported();
                    setSelectedEntry(null);
                    show('Asset removido dos Importados.', { variant: 'info' });
                  }}
                >
                  <PrismIcons.Trash size={13} />
                  <span>Remover dos Importados</span>
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={`${SUPPORTED_MODEL_ACCEPT},${SUPPORTED_SKYBOX_ACCEPT},.wav,.mp3,.ogg,.flac,.m4a`}
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void handleStageLocalFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <Toast message={message} />
    </div>
  );
}

