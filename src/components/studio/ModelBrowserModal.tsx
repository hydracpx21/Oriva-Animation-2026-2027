import { useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import type { AssetCategory, AssetLibraryItem, ID, SceneObject } from '../../types';
import { useStudio } from '../../store/studioStore';
import {
  buildLibraryItemFromSelection,
  getBuiltinAssetLibrary,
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
  importModelFiles,
  inspectModelFiles,
  type ModelImportOptions,
  type ModelInspectInfo,
} from '../../engine/io/modelIO';
import {
  expandPackageFiles,
  organizeImportedFilesInProjectFs,
} from '../../engine/io/packageImport';
import { boneLabel } from '../../engine/rig/humanoid';
import { formatDimensionsMeters } from '../../engine/scene/worldUnits';
import { Modal, SelectField, useToast, Toast } from '../ui/controls';
import { useSettings } from '../../settings/settingsStore';

type BrowserFilter = 'all' | AssetCategory | 'custom';

const CATEGORY_TABS: Array<{ id: BrowserFilter; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'characters', label: 'Personagens' },
  { id: 'accessories', label: 'Acessórios' },
  { id: 'clothing', label: 'Vestuário' },
  { id: 'props', label: 'Cenário & Props' },
  { id: 'primitives', label: 'Primitivas' },
  { id: 'custom', label: 'Minha Biblioteca' },
];

export function ModelBrowserModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const activeCollectionId = useStudio((s) => s.activeCollectionId);
  const importIntoTarget = useStudio((s) => s.importIntoTarget);

  const [category, setCategory] = useState<BrowserFilter>('all');
  const [search, setSearch] = useState('');
  const [customAssets, setCustomAssets] = useState<AssetLibraryItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [saveName, setSaveName] = useState('');
  const [saveCategory, setSaveCategory] = useState<AssetCategory>('imported');

  // Staged external multi-file import state
  const [stagedFiles, setStagedFiles] = useState<File[]>([]);
  const [inspectInfo, setInspectInfo] = useState<ModelInspectInfo | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [unitScale, setUnitScale] = useState<string>('1');
  const [centerOrigin, setCenterOrigin] = useState(false);
  const [placeOnFloor, setPlaceOnFloor] = useState(false);
  const [targetMode, setTargetMode] = useState<'root' | 'child' | 'bone' | 'replace'>('root');
  const [targetArmatureId, setTargetArmatureId] = useState<string>('');
  const [targetBoneId, setTargetBoneId] = useState<string>('');
  const [keepTargetMaterial, setKeepTargetMaterial] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [busyImport, setBusyImport] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const { message, show } = useToast();

  const builtins = useMemo(() => getBuiltinAssetLibrary(), []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    listCustomAssets().then((items) => {
      if (!cancelled) setCustomAssets(items);
    });
    return () => { cancelled = true; };
  }, [open]);

  // Lazily render crisp 3D thumbnails for visible library items without blocking UI
  useEffect(() => {
    if (!open) return;
    const all = [...builtins, ...customAssets];
    const missing = all.filter((item) => !item.thumbnail && !thumbs[item.id]);
    if (!missing.length) return;
    let idx = 0;
    let raf = 0;
    const step = () => {
      if (idx >= missing.length) return;
      const item = missing[idx++];
      const url = renderAssetThumbnail(item.objects, item.materials);
      if (url) {
        setThumbs((prev) => ({ ...prev, [item.id]: url }));
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [open, builtins, customAssets, thumbs]);

  const armatures = useMemo(
    () => (project?.objects ?? []).filter((o) => o.kind === 'armature' && o.armature),
    [project?.objects],
  );

  const selectedObj: SceneObject | null = useMemo(() => {
    if (!project || !selection.objectIds.length) return null;
    return project.objects.find((o) => o.id === selection.objectIds[0]) ?? null;
  }, [project, selection.objectIds]);

  useEffect(() => {
    if (!armatures.length) {
      setTargetArmatureId('');
      setTargetBoneId('');
      return;
    }
    const preferredArm =
      (selectedObj?.kind === 'armature' ? selectedObj : null)
      ?? (selectedObj?.skin ? armatures.find((a) => a.id === selectedObj.skin!.armatureId) : null)
      ?? armatures[0];
    if (preferredArm) {
      setTargetArmatureId(preferredArm.id);
      const bones = preferredArm.armature?.bones ?? [];
      if (!bones.some((b) => b.id === targetBoneId)) {
        const headOrHand = bones.find((b) => /head|hand\.r|chest/i.test(b.name)) ?? bones[0];
        setTargetBoneId(headOrHand?.id ?? '');
      }
    }
  }, [armatures, selectedObj, targetBoneId]);

  const selectedArmature = useMemo(
    () => armatures.find((a) => a.id === targetArmatureId) ?? armatures[0] ?? null,
    [armatures, targetArmatureId],
  );

  const allItems = useMemo(() => [...customAssets, ...builtins], [customAssets, builtins]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((item) => {
      if (category === 'custom' && item.builtin) return false;
      if (category !== 'all' && category !== 'custom' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q)
        || (item.description?.toLowerCase().includes(q) ?? false)
        || item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [allItems, category, search]);

  const activeItem = useMemo(
    () => allItems.find((i) => i.id === selectedAssetId) ?? filteredItems[0] ?? null,
    [allItems, selectedAssetId, filteredItems],
  );

  const stageFiles = async (fileList: FileList | File[]) => {
    const raw = Array.from(fileList);
    if (!raw.length) return;
    setInspecting(true);
    setInspectError(null);
    setInspectInfo(null);
    try {
      const expanded = await expandPackageFiles(raw);
      const arr = expanded.files.length ? expanded.files : raw;
      setStagedFiles(raw);
      const info = await inspectModelFiles(arr);
      setInspectInfo(info);
      setUnitScale(String(info.recommendedScale || 1));
    } catch (e: any) {
      setStagedFiles(raw);
      setInspectError(e?.message ?? 'Não foi possível inspecionar este arquivo 3D.');
    } finally {
      setInspecting(false);
    }
  };

  const resolveImportOptions = (): ModelImportOptions => {
    const def = useSettings.getState().importDefaults;
    const isAutoHumanoid = Boolean(inspectInfo?.isHumanoid);
    const parsedUnit = Number(unitScale);
    const recScale = inspectInfo?.recommendedScale || 1;
    const userOverrodeScale = Boolean(inspectInfo)
      && Number.isFinite(parsedUnit)
      && parsedUnit > 0
      && Math.abs(parsedUnit - recScale) / Math.max(1e-6, recScale) > 1e-4;
    const numeric = isAutoHumanoid
      ? 1
      : (Number.isFinite(parsedUnit) && parsedUnit > 0 ? parsedUnit : (def.unitScale || recScale));
    return {
      unitScale: numeric,
      autoNormalizeScale: isAutoHumanoid ? true : (inspectInfo ? !userOverrodeScale && numeric === 1 : def.autoNormalizeScale),
      centerOrigin,
      placeOnFloor,
      generateColliders: def.generateColliders,
      maxTextureSize: def.maxTextureSize,
      textureFilter: def.textureFilter,
    };
  };

  const commitExternalImport = async (saveToLib: boolean) => {
    if (!stagedFiles.length || !project) return;
    setBusyImport(true);
    try {
      const colId = activeCollectionId ?? project.collections[0]?.id ?? 'col_default';
      const payload = await importModelFiles(stagedFiles, colId, resolveImportOptions());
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
        keepTargetMaterial,
      });

      if (saveToLib) {
        const thumb = renderAssetThumbnail(payload.objects, payload.materials);
        const item = buildLibraryItemFromSelection(
          { ...project, objects: payload.objects, materials: payload.materials, textures: payload.textures, actions: payload.actions },
          payload.objects.map((o) => o.id),
          (inspectInfo?.primaryFileName ?? stagedFiles[0].name).replace(/\.[^.]+$/, ''),
          'imported',
          thumb,
        );
        await saveCustomAsset(item);
        const refreshed = await listCustomAssets();
        setCustomAssets(refreshed);
      }

      let folderInfo = '';
      const expanded = await expandPackageFiles(stagedFiles).catch(() => null);
      if (expanded && (expanded.hasZip || expanded.files.length > 1)) {
        const org = await organizeImportedFilesInProjectFs(project.id, expanded).catch(() => null);
        if (org) folderInfo = ` · pasta res://${org.rootFolder}/ (${org.summaryText})`;
      }

      show(
        targetMode === 'replace'
          ? `Malha do objeto substituída preservando hierarquia e rig${folderInfo}.`
          : `${payload.objects.length} objeto(s) importado(s) com sucesso${folderInfo}.`,
        { title: 'Importação concluída', variant: 'success' },
      );
      setStagedFiles([]);
      setInspectInfo(null);
      onClose();
    } catch (e: any) {
      show(e?.message ?? 'Erro ao importar modelo.', { title: 'Falha na importação', variant: 'error' });
    } finally {
      setBusyImport(false);
    }
  };

  const insertLibraryItem = (item: AssetLibraryItem, mode: 'root' | 'bone' | 'replace') => {
    if (!project) return;
    const colId = activeCollectionId ?? project.collections[0]?.id ?? 'col_default';
    if (mode === 'bone') {
      const arm = selectedArmature;
      if (!arm?.armature) {
        show('Adicione ou selecione um personagem/armadura na cena para acoplar ao osso.', { variant: 'info' });
        return;
      }
      const preferredBone =
        (item.suggestedBone && arm.armature.bones.find((b) => b.id === item.suggestedBone)?.id)
        ?? (targetBoneId && arm.armature.bones.find((b) => b.id === targetBoneId)?.id)
        ?? arm.armature.bones[0]?.id;
      if (!preferredBone) return;
      const payload = instantiateAssetItem(item, colId);
      importIntoTarget(payload, {
        mode: 'bone',
        targetObjectId: arm.id,
        boneId: preferredBone,
        collectionId: arm.collectionId,
      });
      show(`“${item.name}” acoplado ao osso de ${arm.name}.`, { title: 'Acessório acoplado', variant: 'success' });
      onClose();
      return;
    }

    if (mode === 'replace') {
      if (!selectedObj || selectedObj.kind !== 'mesh') {
        show('Selecione uma malha na cena para substituir sua geometria.', { variant: 'info' });
        return;
      }
      const payload = instantiateAssetItem(item, selectedObj.collectionId);
      importIntoTarget(payload, {
        mode: 'replace',
        targetObjectId: selectedObj.id,
        keepTargetMaterial,
      });
      show(`Geometria de “${selectedObj.name}” substituída por “${item.name}”.`, { title: 'Malha substituída', variant: 'success' });
      onClose();
      return;
    }

    const payload = instantiateAssetItem(item, colId);
    importIntoTarget(payload, { mode: 'root', collectionId: colId });
    show(`“${item.name}” adicionado à cena.`, { title: 'Asset inserido', variant: 'success' });
    onClose();
  };

  const saveSelectionToLibrary = async () => {
    if (!project || !selection.objectIds.length) {
      show('Selecione ao menos um objeto ou personagem na cena para salvar na biblioteca.', { variant: 'info' });
      return;
    }
    const selObj = project.objects.find((o) => o.id === selection.objectIds[0]);
    const itemName = saveName.trim() || selObj?.name || 'Meu Modelo';
    const subset = buildLibraryItemFromSelection(project, selection.objectIds, itemName, saveCategory);
    const thumb = renderAssetThumbnail(subset.objects, subset.materials);
    subset.thumbnail = thumb;
    await saveCustomAsset(subset);
    const updated = await listCustomAssets();
    setCustomAssets(updated);
    setSelectedAssetId(subset.id);
    setCategory('custom');
    setSaveName('');
    show(`“${subset.name}” salvo permanentemente na sua Biblioteca.`, { title: 'Asset salvo', variant: 'success' });
  };

  const removeCustom = async (id: ID) => {
    await deleteCustomAsset(id);
    const updated = await listCustomAssets();
    setCustomAssets(updated);
    if (selectedAssetId === id) setSelectedAssetId(null);
    show('Asset removido da biblioteca.', { variant: 'info' });
  };

  if (!open || !project) return null;

  return (
    <Modal onClose={onClose} title="Biblioteca de Recursos 3D" wide maxWidth="min(1160px, 96vw)" className="mb-modal">
      <div className="mb-shell">
        <div className="mb-sidebar">
          <div className="mb-side-label">Categorias</div>
          {CATEGORY_TABS.map((t) => {
            const count = t.id === 'all'
              ? allItems.length
              : t.id === 'custom'
                ? customAssets.length
                : allItems.filter((i) => i.category === t.id).length;
            return (
              <button
                key={t.id}
                type="button"
                className={`mb-cat-btn${category === t.id ? ' active' : ''}`}
                onClick={() => setCategory(t.id)}
              >
                <span>{t.label}</span>
                <span className="mb-cat-count">{count}</span>
              </button>
            );
          })}

          <div className="mb-save-box">
            <div className="mb-side-label" style={{ marginBottom: 6 }}>Salvar seleção</div>
            <input
              className="input"
              placeholder={selectedObj ? selectedObj.name : 'Selecione um objeto…'}
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
            />
            <SelectField
              size="sm"
              value={saveCategory}
              onChange={(v) => setSaveCategory(v as AssetCategory)}
              options={[
                { value: 'imported', label: 'Importado' },
                { value: 'characters', label: 'Personagem' },
                { value: 'accessories', label: 'Acessório' },
                { value: 'clothing', label: 'Vestuário' },
                { value: 'props', label: 'Prop / Cenário' },
              ]}
            />
            <button
              type="button"
              className="btn small primary"
              disabled={!selection.objectIds.length}
              onClick={() => void saveSelectionToLibrary()}
            >
              <PrismIcons.Bookmark size={12} /> Salvar na Biblioteca
            </button>
          </div>
        </div>

        <div className="mb-main">
          {/* Import & Search Bar */}
          <div className="mb-toolbar">
            <div className="mb-search-wrap">
              <PrismIcons.Search size={13} className="mb-search-icon" />
              <input
                className="input mb-search-input"
                placeholder="Buscar personagens, espada, boné, mesa, importados…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn primary"
              onClick={() => fileInputRef.current?.click()}
            >
              <PrismIcons.Upload size={13} /> Importar Arquivo(s) 3D
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={SUPPORTED_MODEL_ACCEPT}
              hidden
              onChange={(e) => {
                if (e.target.files?.length) void stageFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          {/* Drag & Drop + Multi-File Import Staging */}
          <div
            className={`mb-dropzone${dragOver ? ' over' : ''}${stagedFiles.length ? ' staged' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer.files?.length) void stageFiles(e.dataTransfer.files);
            }}
          >
            {!stagedFiles.length ? (
              <div className="mb-drop-idle">
                <PrismIcons.FolderArrowUpIn size={16} />
                <span>
                  Arraste seus arquivos de modelo 3D aqui para inspeção e importação.
                </span>
              </div>
            ) : (
              <div className="mb-stage-panel">
                <div className="row between" style={{ marginBottom: 8 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="pill accent">{inspectInfo?.format ?? 'MODELO'}</span>
                    <strong style={{ fontSize: 12.5 }}>{inspectInfo?.primaryFileName ?? stagedFiles[0].name}</strong>
                    {stagedFiles.length > 1 && (
                      <span className="muted" style={{ fontSize: 11 }}>+ {stagedFiles.length - 1} arquivo(s) auxiliar(es)</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn tiny icon"
                    onClick={() => { setStagedFiles([]); setInspectInfo(null); setInspectError(null); }}
                  >
                    <PrismIcons.Xmark size={12} />
                  </button>
                </div>

                {inspecting && <div className="muted" style={{ fontSize: 11 }}>Analisando geometria, materiais, esqueleto e animações…</div>}
                {inspectError && <div style={{ color: 'var(--danger)', fontSize: 11.5 }}>{inspectError}</div>}

                {inspectInfo && (
                  <>
                    {(() => {
                      const parsedUnit = Number(unitScale);
                      const effFactor = inspectInfo.isHumanoid
                        ? (inspectInfo.recommendedScale || 1)
                        : (Number.isFinite(parsedUnit) && parsedUnit > 0 ? parsedUnit : (inspectInfo.recommendedScale || 1));
                      const finalDims: [number, number, number] = [
                        inspectInfo.boundsSize[0] * effFactor,
                        inspectInfo.boundsSize[1] * effFactor,
                        inspectInfo.boundsSize[2] * effFactor,
                      ];
                      return (
                        <div className="mb-inspect-stats">
                          <span><b>{inspectInfo.meshCount}</b> malha(s)</span>
                          <span><b>{inspectInfo.verts.toLocaleString('pt-BR')}</b> vértices</span>
                          <span><b>{inspectInfo.faces.toLocaleString('pt-BR')}</b> triângulos</span>
                          <span><b>{inspectInfo.materialCount}</b> materiais</span>
                          <span><b>{inspectInfo.bones}</b> ossos</span>
                          <span><b>{inspectInfo.clips}</b> animações</span>
                          <span>
                            Final: <b>{formatDimensionsMeters(finalDims)}</b>
                          </span>
                        </div>
                      );
                    })()}
                    {(inspectInfo.detectedUnitReason || inspectInfo.isHumanoid) && (
                      <div style={{ fontSize: 10.5, color: 'var(--accent)', marginBottom: 6 }}>
                        {inspectInfo.isHumanoid
                          ? `Personagem ${inspectInfo.humanoidGender === 'female' ? 'feminino (1,65 m)' : 'masculino (1,85 m)'}`
                          : 'Escala real ajustada automaticamente'}
                        {inspectInfo.detectedUnitReason ? ` — ${inspectInfo.detectedUnitReason}` : ''}
                      </div>
                    )}

                    <div className="mb-import-opts">
                      {!inspectInfo.isHumanoid && (
                        <label className="mb-opt-col">
                          <span>Unidade</span>
                          <SelectField
                            size="sm"
                            value={unitScale}
                            onChange={(v) => setUnitScale(v)}
                            options={(() => {
                              const presets = [
                                { value: '1', label: '1.0x (Metros — original)' },
                                { value: '0.01', label: '0.01x (Centímetros → m)' },
                                { value: '0.001', label: '0.001x (Milímetros → m)' },
                                { value: '0.0254', label: '0.0254x (Polegadas → m)' },
                                { value: '0.3048', label: '0.3048x (Pés → m)' },
                                { value: '0.1', label: '0.1x (Decímetros → m)' },
                                { value: '10', label: '10x (m → ×10)' },
                                { value: '100', label: '100x (cm invertido → m)' },
                                { value: '1000', label: '1000x (mm invertido → m)' },
                              ];
                              const hasCurrent = presets.some((p) => p.value === unitScale);
                              if (!hasCurrent && Number.isFinite(Number(unitScale)) && Number(unitScale) > 0) {
                                return [
                                  { value: unitScale, label: `${Number(unitScale).toFixed(4)}x (${inspectInfo.suggestedUnitLabel})` },
                                  ...presets,
                                ];
                              }
                              return presets;
                            })()}
                          />
                        </label>
                      )}
                      <label className="mb-opt-col">
                        <span>Destino na Cena</span>
                        <SelectField
                          size="sm"
                          value={targetMode}
                          onChange={(v) => setTargetMode(v as any)}
                          options={[
                            { value: 'root', label: 'Raiz (Coleção ativa)' },
                            ...(selectedObj ? [{ value: 'child', label: `Filho de “${selectedObj.name}”` }] : []),
                            ...(selectedArmature ? [{ value: 'bone', label: `Acoplar a osso (${selectedArmature.name})` }] : []),
                            ...(selectedObj?.kind === 'mesh' ? [{ value: 'replace', label: `Substituir “${selectedObj.name}”` }] : []),
                          ]}
                        />
                      </label>
                      {targetMode === 'bone' && selectedArmature?.armature && (
                        <label className="mb-opt-col">
                          <span>Osso Alvo</span>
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
                      <div className="mb-opt-checks">
                        <label className="row" style={{ gap: 5, fontSize: 11 }}>
                          <input type="checkbox" checked={centerOrigin} onChange={(e) => setCenterOrigin(e.target.checked)} />
                          Centralizar XZ
                        </label>
                        <label className="row" style={{ gap: 5, fontSize: 11 }}>
                          <input type="checkbox" checked={placeOnFloor} onChange={(e) => setPlaceOnFloor(e.target.checked)} />
                          Apoiar no chão (Y=0)
                        </label>
                        {targetMode === 'replace' && (
                          <label className="row" style={{ gap: 5, fontSize: 11 }}>
                            <input type="checkbox" checked={keepTargetMaterial} onChange={(e) => setKeepTargetMaterial(e.target.checked)} />
                            Manter material original
                          </label>
                        )}
                      </div>
                    </div>

                    <div className="row" style={{ gap: 8, marginTop: 10 }}>
                      <button
                        type="button"
                        className="btn primary"
                        disabled={busyImport}
                        onClick={() => void commitExternalImport(false)}
                      >
                        <PrismIcons.Check size={13} /> {busyImport ? 'Importando…' : 'Importar para Cena'}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={busyImport}
                        onClick={() => void commitExternalImport(true)}
                      >
                        <PrismIcons.Bookmark size={13} /> Importar + Salvar na Biblioteca
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Asset Grid */}
          <div className="mb-grid-wrap">
            {filteredItems.length === 0 ? (
              <div className="empty-note" style={{ padding: 36 }}>
                Nenhum asset encontrado para este filtro.
              </div>
            ) : (
              <div className="mb-grid">
                {filteredItems.map((item) => {
                  const thumbUrl = item.thumbnail ?? thumbs[item.id];
                  const isActive = activeItem?.id === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`mb-card${isActive ? ' active' : ''}`}
                      onClick={() => setSelectedAssetId(item.id)}
                      onDoubleClick={() => insertLibraryItem(item, 'root')}
                    >
                      <div className="mb-card-thumb">
                        {thumbUrl ? (
                          <img src={thumbUrl} alt={item.name} />
                        ) : (
                          <PrismIcons.Cube size={26} style={{ opacity: 0.45 }} />
                        )}
                        <span className="mb-card-badge">
                          {item.stats.bones > 0 ? `${item.stats.bones} ossos` : `${item.stats.faces} faces`}
                        </span>
                      </div>
                      <div className="mb-card-body">
                        <div className="mb-card-title" title={item.name}>{item.name}</div>
                        <div className="mb-card-meta">
                          <span>{item.stats.verts.toLocaleString('pt-BR')}v</span>
                          {item.suggestedBone && (
                            <span className="mb-bone-chip">
                              <PrismIcons.PersonRig size={10} /> {item.suggestedBone.replace('bone_', '')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Active Asset Footer Actions */}
          {activeItem && (
            <div className="mb-footer">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="row" style={{ gap: 6 }}>
                  {activeItem.stats.bones > 0 ? <PrismIcons.Person size={13} /> : <PrismIcons.Box size={13} />}
                  <strong style={{ fontSize: 12.5 }}>{activeItem.name}</strong>
                  {activeItem.builtin ? (
                    <span className="pill" style={{ fontSize: 9.5 }}>Oficial</span>
                  ) : (
                    <span className="pill accent" style={{ fontSize: 9.5 }}>Salvo</span>
                  )}
                </div>
                <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                  {activeItem.description} · {activeItem.stats.objects} obj · {activeItem.stats.verts} vértices · {activeItem.stats.faces} faces
                </div>
              </div>

              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {!activeItem.builtin && (
                  <button
                    type="button"
                    className="btn small danger"
                    onClick={() => void removeCustom(activeItem.id)}
                  >
                    <PrismIcons.Trash size={12} /> Excluir
                  </button>
                )}
                {selectedObj?.kind === 'mesh' && activeItem.objects.some((o) => o.kind === 'mesh') && (
                  <button
                    type="button"
                    className="btn small"
                    title={`Substituir geometria de ${selectedObj.name} preservando rig`}
                    onClick={() => insertLibraryItem(activeItem, 'replace')}
                  >
                    <PrismIcons.Refresh size={12} /> Substituir “{selectedObj.name}”
                  </button>
                )}
                {selectedArmature && activeItem.category !== 'characters' && (
                  <button
                    type="button"
                    className="btn small"
                    title={`Acoplar ao esqueleto ${selectedArmature.name}`}
                    onClick={() => insertLibraryItem(activeItem, 'bone')}
                  >
                    <PrismIcons.PersonRig size={12} /> Acoplar a {selectedArmature.name}
                  </button>
                )}
                <button
                  type="button"
                  className="btn small primary"
                  onClick={() => insertLibraryItem(activeItem, 'root')}
                >
                  <PrismIcons.Plus size={12} /> Adicionar na Cena
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      <Toast message={message} />
    </Modal>
  );
}
