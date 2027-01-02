import { useEffect, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { usePlayMode } from '../../store/playMode';
import { TopBar } from './TopBar';
import { Outliner } from './Outliner';
import { ProjectFilesPanel } from './ProjectFilesPanel';
import { ViewportHeaderBar } from './ViewportHeaderBar';
import { Viewport } from './Viewport';
import { Inspector } from './Inspector';
import { BottomDock, BottomDockPeekBar } from './BottomDock';
import { AnimDragOverlay, ModelAnimDragStrip } from './ModelAnimDragStrip';
import { useAnimDrag } from '../../engine/anim/modelAnimations';
import { NodeEditor } from './NodeEditor';
import { PlayRunnerChrome, type PlayRunnerAspect, type PlayRunnerWindowMode } from './PlayRunnerChrome';
import { RenderDialog } from './RenderDialog';
import { ExportProjectDialog } from './ExportProjectDialog';
import { VisualScriptingEditor } from './VisualScriptingEditor';
import { PrismScriptEditor } from './PrismScriptEditor';
import { VfxEditorWorkspace } from './VfxEditorWorkspace';
import { ExtensionsMcpModal } from './ExtensionsMcpModal';
import { PrismAssetStore } from './PrismAssetStore';
import { SettingsMenu } from '../settings/SettingsMenu';
import { useStudioServices } from './useStudioServices';
import { extensionManager } from '../../engine/extensions/extensionManager';
import { getViewportRenderer } from '../../engine/render/bridge';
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
import { executeSave, hasAnyUnsavedChanges } from '../../storage/saveCoordinator';
import { getImportOptionsFromSettings, useSettings } from '../../settings/settingsStore';
import { Modal, Toast, useToast } from '../ui/controls';
import { useFullscreenEditor } from '../../hooks/useFullscreenEditor';

const STUDIO_LAYOUT_KEY = 'prism:editor:layout:v4';

function defaultStudioLayout() {
  return {
    rightWidth: Math.round(Math.max(284, Math.min(380, window.innerWidth * 0.26))),
    rightSplitPct: 46,
    rightCollapsed: false,
  };
}

function readStudioLayout() {
  const defaults = defaultStudioLayout();
  try {
    const raw = window.localStorage.getItem(STUDIO_LAYOUT_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw) as Partial<typeof defaults>;
    return {
      rightWidth: typeof p.rightWidth === 'number' && Number.isFinite(p.rightWidth)
        ? Math.max(220, Math.min(480, Math.round(p.rightWidth)))
        : defaults.rightWidth,
      rightSplitPct: typeof p.rightSplitPct === 'number' && Number.isFinite(p.rightSplitPct)
        ? Math.max(24, Math.min(76, Math.round(p.rightSplitPct)))
        : defaults.rightSplitPct,
      rightCollapsed: Boolean(p.rightCollapsed),
    };
  } catch {
    return defaults;
  }
}

export function Studio({ onExit, onLogout }: { onExit?: () => void; onLogout?: () => void }) {
  const project = useStudio((s) => s.project);
  const workspace = useStudio((s) => s.workspace);
  const screenMode = useStudio((s) => s.screenMode);
  const toggleScreenMode = useStudio((s) => s.toggleScreenMode);
  const assetStoreOpen = useStudio((s) => s.assetStoreOpen);
  const assetStoreCategory = useStudio((s) => s.assetStoreCategory);
  const assetStoreTargetMode = useStudio((s) => s.assetStoreTargetMode);
  const closeAssetStore = useStudio((s) => s.closeAssetStore);
  const playStatus = usePlayMode((s) => s.status);
  const isPlayingUi = playStatus !== 'stopped';
  const [showRender, setShowRender] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [extModalTab, setExtModalTab] = useState<'extensions' | 'collab' | null>(null);
  const [preview, setPreview] = useState<{ url: string; name: string } | null>(null);
  const [showExit, setShowExit] = useState(false);
  const [dockMode, setDockMode] = useState<'minimized' | 'open' | 'closed'>('closed');
  const [runnerWindowMode, setRunnerWindowMode] = useState<PlayRunnerWindowMode>('windowed');
  const [runnerAspect, setRunnerAspect] = useState<PlayRunnerAspect>('free');
  const { isFullscreen: editorFullscreen, toggleFullscreen } = useFullscreenEditor(false);
  const animDragActive = useAnimDrag((s) => s.active);
  const animDragOver = useAnimDrag((s) => s.overDropzone);
  useEffect(() => {
    const onOpenDock = (e: Event) => {
      const tab = (e as CustomEvent<{ tab?: string }>).detail?.tab;
      if (tab && ['console', 'profiler', 'audio', 'anim', 'shader'].includes(tab)) {
        useStudio.getState().setBottomTab(tab as any);
      }
      setDockMode('open');
    };
    window.addEventListener('prism:open-dock', onOpenDock);
    return () => window.removeEventListener('prism:open-dock', onOpenDock);
  }, []);
  useEffect(() => {
    if (playStatus === 'stopped') {
      setRunnerWindowMode('windowed');
    }
  }, [playStatus]);
  const initialLayoutRef = useRef<ReturnType<typeof readStudioLayout> | null>(null);
  if (!initialLayoutRef.current) initialLayoutRef.current = readStudioLayout();
  const [rightWidth, setRightWidth] = useState(initialLayoutRef.current.rightWidth);
  const [rightSplitPct, setRightSplitPct] = useState(initialLayoutRef.current.rightSplitPct);
  const [rightCollapsed, setRightCollapsed] = useState(initialLayoutRef.current.rightCollapsed);
  const [explorerCollapsed, setExplorerCollapsed] = useState(false);
  const [propertiesCollapsed, setPropertiesCollapsed] = useState(false);
  const [activeSplit, setActiveSplit] = useState<'right' | 'rightY' | null>(null);
  useEffect(() => {
    try {
      window.localStorage.setItem(STUDIO_LAYOUT_KEY, JSON.stringify({
        rightWidth,
        rightSplitPct,
        rightCollapsed,
      }));
    } catch {
      // ignore storage errors
    }
  }, [rightWidth, rightSplitPct, rightCollapsed]);
  useEffect(() => {
    const clampToViewport = () => {
      const vw = window.innerWidth;
      const maxR = Math.max(220, Math.min(480, Math.round(vw * 0.42)));
      setRightWidth((rw) => Math.max(220, Math.min(maxR, rw)));
    };
    window.addEventListener('resize', clampToViewport);
    return () => window.removeEventListener('resize', clampToViewport);
  }, []);
  const rightColRef = useRef<HTMLDivElement>(null);
  const dragSplitRef = useRef<{
    type: 'right' | 'rightY';
    startPos: number;
    startVal: number;
    containerHeight?: number;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const skyboxRef = useRef<HTMLInputElement>(null);
  const image2dRef = useRef<HTMLInputElement>(null);
  const { message, show } = useToast();
  const exit = onExit ?? (() => useStudio.getState().closeProject());
  const saveRef = useRef<() => Promise<void>>(async () => {});
  const saveAllRef = useRef<() => Promise<void>>(async () => {});

  const save = async (silent = false, all = false): Promise<boolean> => {
    const res = await executeSave({ all });
    if (!res.ok) {
      show(res.error ?? 'Não foi possível salvar o projeto.', { title: 'Falha ao salvar', variant: 'error' });
      return false;
    }
    if (!silent) {
      if (all) {
        const extra = res.savedFiles.length ? `, ${res.savedFiles.length} arquivo(s)` : '';
        show(`“${res.projectName ?? 'Projeto'}”${extra} e configurações salvos no disco.`, {
          title: 'Tudo salvo',
          variant: 'success',
        });
      } else {
        show(`“${res.projectName ?? 'Projeto'}” salvo no disco com sucesso.`, {
          title: 'Projeto salvo',
          variant: 'success',
        });
      }
    }
    return true;
  };
  saveRef.current = async () => { await save(false, false); };
  saveAllRef.current = async () => { await save(false, true); };

  const back = () => {
    const confirmExit = useSettings.getState().editor.confirmOnExit !== false;
    if (confirmExit && hasAnyUnsavedChanges()) setShowExit(true);
    else exit();
  };

  const renderImageNow = async () => {
    const r = getViewportRenderer();
    const p = useStudio.getState().project;
    if (!r || !p) return;
    try {
      const data = await r.captureImage(p.render.width, p.render.height, Math.round(clock.frame));
      const name = `${p.name.replace(/[^\w\-]+/g, '-').toLowerCase()}-frame-${Math.round(clock.frame)}.png`;
      setPreview({ url: data, name });
      extensionManager.emitEvent('onRender', { frame: Math.round(clock.frame), file: name });
      show(`Frame ${Math.round(clock.frame)} renderizado em ${p.render.width}×${p.render.height}.`, { title: 'Imagem renderizada', variant: 'success' });
    } catch {
      show('Falha ao renderizar imagem.', { title: 'Erro de render', variant: 'error' });
    }
  };

  const importModel = async (fileList: FileList | File[] | null) => {
    const files = fileList ? Array.from(fileList) : [];
    if (!files.length) return;
    const st = useStudio.getState();
    const p = st.project;
    if (!p) return;
    const targetColId = st.activeCollectionId ?? p.collections[0].id;
    try {
      const expanded = await expandPackageFiles(files);
      if (!expanded.files.length) throw new Error('Nenhum arquivo válido encontrado no pacote.');
      const groups = splitModelImportGroups(expanded.files);
      let totalObjs = 0;
      let rigCount = 0;
      let animCount = 0;
      for (const group of groups.slice(0, 12)) {
        const res = await importModelFiles(group, targetColId, getImportOptionsFromSettings());
        useStudio.getState().importObjects(res.objects, res.materials, res.textures, res.actions);
        totalObjs += res.objects.length;
        rigCount += res.objects.filter((o) => o.kind === 'armature').length;
        animCount += res.actions?.length ?? 0;
      }
      let folderInfo = '';
      if (expanded.hasZip || expanded.files.length > 1) {
        const org = await organizeImportedFilesInProjectFs(p.id, expanded).catch(() => null);
        if (org) folderInfo = ` · pasta res://${org.rootFolder}/ (${org.summaryText})`;
      }
      const rigInfo = rigCount ? ` · esqueleto detectado` : '';
      const animInfo = animCount ? ` · ${animCount} animação(ões)` : '';
      show(`${totalObjs} objeto(s) importado(s) de “${files[0].name}”${rigInfo}${animInfo}${folderInfo}.`, { title: 'Modelo importado', variant: 'success' });
      useStudio.getState().log(`Modelo importado: ${files.map((f) => f.name).join(', ')}${rigInfo}${animInfo}${folderInfo}`);
    } catch (e: any) {
      show(e?.message ?? 'Falha ao importar modelo.', { title: 'Erro ao importar', variant: 'error' });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const importSkybox = async (fileList: FileList | File[] | null) => {
    const files = fileList ? Array.from(fileList) : [];
    if (!files.length) return;
    try {
      const hasModel = files.some((f) => /\.(glb|gltf|fbx|obj|dae|stl|ply|3mf)$/i.test(f.name));
      if (hasModel) {
        show('Convertendo ambiente 3D em Skybox 360°...', { title: 'Skybox 360°', variant: 'info' });
      }
      const skybox = await importSkyboxFiles(files, {
        skyTopColor: project?.environment.colorA,
        skyBottomColor: project?.environment.colorB,
      });
      useStudio.getState().mutate('Definir skybox oficial', (p) => {
        p.environment.background = 'skybox';
        p.environment.skybox = skybox;
      });
      const label = skybox.kind === 'model' ? 'convertido para Skybox 360° oficial' : 'definido como skybox oficial';
      show(`“${skybox.name}” ${label}.`, { title: 'Skybox oficial', variant: 'success' });
      useStudio.getState().log(`Skybox oficial: ${skybox.name} (${skybox.kind}${skybox.bakedDataUrl ? ' -> 360°' : ''})`);
    } catch (e: any) {
      show(e?.message ?? 'Falha ao importar skybox.', { title: 'Erro no skybox', variant: 'error' });
    } finally {
      if (skyboxRef.current) skyboxRef.current.value = '';
    }
  };

  const addImage2D = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const img = new Image();
      img.onload = () => {
        useStudio.getState().addImageSprite(file.name, dataUrl, img.naturalWidth || img.width, img.naturalHeight || img.height);
      };
      img.onerror = () => {
        useStudio.getState().addImageSprite(file.name, dataUrl, 512, 512);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
    if (image2dRef.current) image2dRef.current.value = '';
  };

  useStudioServices({
    onSave: () => saveRef.current(),
    onSaveAll: () => saveAllRef.current(),
    onNotify: (msg) => show(msg),
  });

  if (!project) return null;

  const openAddModal = () => {
    const btn = document.querySelector<HTMLElement>('[data-add-object]');
    if (btn) btn.click();
    else window.dispatchEvent(new CustomEvent('prism:open-add-modal'));
  };

  return (
    <div
      className={`studio rbs-studio${isPlayingUi ? ' is-playing' : ''}${editorFullscreen ? ' is-editor-fullscreen' : ''}${screenMode ? ' is-screen-mode' : ''}${activeSplit === 'rightY' ? ' is-resizing is-resizing-y' : activeSplit ? ' is-resizing is-resizing-x' : ''}`}
    >
      <TopBar
        onSave={() => void save(false, false)}
        onSaveAll={() => void save(false, true)}
        onBack={back}
        onImportModel={() => fileRef.current?.click()}
        onImportSkybox={() => skyboxRef.current?.click()}
        onRenderImage={renderImageNow}
        onOpenExportDialog={() => setShowExport(true)}
        onAddImage2D={() => image2dRef.current?.click()}
        onOpenExtensions={(tab) => setExtModalTab(tab)}
        isEditorFullscreen={editorFullscreen}
        onToggleFullscreen={() => void toggleFullscreen()}
      />

      {isPlayingUi && <div className="play-studio-scrim" aria-hidden="true" />}

      <div className="studio-body rbs-body">
        <div className="studio-col-center rbs-center">
          <ViewportHeaderBar
            onCloseScene={back}
            onAddClick={openAddModal}
            screenMode={screenMode}
            onToggleScreenMode={toggleScreenMode}
            hideInlineToolbar
            rightCollapsed={rightCollapsed}
            onToggleRight={() => {
              if (rightCollapsed || explorerCollapsed || propertiesCollapsed) {
                setRightCollapsed(false);
                setExplorerCollapsed(false);
                setPropertiesCollapsed(false);
              } else {
                setRightCollapsed(true);
              }
            }}
          />
          <div
            data-anim-dropzone={!isPlayingUi && workspace !== 'nodes' ? 'true' : undefined}
            className={`studio-center-stage${
              isPlayingUi
                ? ` is-isolated-runner mode-${runnerWindowMode} aspect-${runnerAspect === '16:9' ? '16x9' : runnerAspect === '9:16' ? '9x16' : 'free'}`
                : ''
            }${animDragActive && animDragOver ? ' is-anim-drop-active' : ''}`}
          >
            {isPlayingUi && (
              <PlayRunnerChrome
                windowMode={runnerWindowMode}
                onToggleWindowMode={() => setRunnerWindowMode((m) => (m === 'windowed' ? 'maximized' : 'windowed'))}
                aspect={runnerAspect}
                onCycleAspect={() => setRunnerAspect((a) => (a === 'free' ? '16:9' : a === '16:9' ? '9:16' : 'free'))}
              />
            )}
            <div className="play-runner-surface">
              {!isPlayingUi && !screenMode && workspace === 'nodes' ? (
                <NodeEditor />
              ) : (
                <Viewport />
              )}
            </div>
            {!isPlayingUi && !screenMode && workspace !== 'nodes' && (
              <ModelAnimDragStrip
                dockOpen={dockMode === 'open'}
                onNotify={(msg) => show(msg, { title: 'Animação', variant: 'success' })}
              />
            )}
            {animDragActive && !isPlayingUi && workspace !== 'nodes' && (
              <div className={`vp-anim-drop-overlay${animDragOver ? ' is-ready' : ''}`} aria-hidden="true">
                <PrismIcons.Filmstrip size={20} />
                <span>{animDragOver ? 'Solte para extrair para Animação' : 'Arraste até aqui para extrair'}</span>
              </div>
            )}
          </div>
          {workspace !== 'nodes' && !isPlayingUi && (
            dockMode === 'closed' ? (
              <BottomDockPeekBar
                onOpenTab={(tab) => {
                  useStudio.getState().setBottomTab(tab);
                  setDockMode('open');
                }}
              />
            ) : (
              <BottomDock
                minimized={dockMode === 'minimized'}
                onMinimize={() => setDockMode('minimized')}
                onExpand={() => setDockMode('open')}
                onClose={() => setDockMode('closed')}
              />
            )
          )}
        </div>

        {!rightCollapsed && (!explorerCollapsed || !propertiesCollapsed) && (
          <>
            <div
              className={`studio-splitter-x${activeSplit === 'right' ? ' is-dragging' : ''}`}
              role="separator"
              aria-orientation="vertical"
              aria-label="Redimensionar painel lateral direito"
              aria-valuenow={Math.round(rightWidth)}
              tabIndex={0}
              title="Arraste para redimensionar · Duplo clique para restaurar"
              onDoubleClick={() => setRightWidth(defaultStudioLayout().rightWidth)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') { e.preventDefault(); setRightWidth((w) => Math.min(480, w + 16)); }
                if (e.key === 'ArrowRight') { e.preventDefault(); setRightWidth((w) => Math.max(220, w - 16)); }
              }}
              onPointerDown={(e) => {
                (e.target as HTMLElement).setPointerCapture(e.pointerId);
                setActiveSplit('right');
                dragSplitRef.current = { type: 'right', startPos: e.clientX, startVal: rightWidth };
              }}
              onPointerMove={(e) => {
                const d = dragSplitRef.current;
                if (!d || d.type !== 'right') return;
                const maxR = Math.max(240, Math.min(480, window.innerWidth - 360));
                setRightWidth(Math.round(Math.max(220, Math.min(maxR, d.startVal - (e.clientX - d.startPos)))));
              }}
              onPointerUp={() => { dragSplitRef.current = null; setActiveSplit(null); }}
              onPointerCancel={() => { dragSplitRef.current = null; setActiveSplit(null); }}
            />

            <div
              className="studio-col-right rbs-right-dock"
              ref={rightColRef}
              style={{
                width: rightWidth,
                minWidth: rightWidth,
                maxWidth: rightWidth,
                flex: `0 0 ${rightWidth}px`,
              }}
              aria-hidden={isPlayingUi || undefined}
            >
              {!explorerCollapsed && (
                <div
                  className="rbs-right-top"
                  style={{ height: propertiesCollapsed ? '100%' : `${rightSplitPct}%` }}
                >
                  <Outliner
                    onImportModel={() => fileRef.current?.click()}
                    onClose={() => {
                      if (propertiesCollapsed) setRightCollapsed(true);
                      else setExplorerCollapsed(true);
                    }}
                    filesSlot={
                      <ProjectFilesPanel
                        onImportModel={() => fileRef.current?.click()}
                        onAddImage2D={() => image2dRef.current?.click()}
                      />
                    }
                  />
                </div>
              )}
              {!explorerCollapsed && !propertiesCollapsed && (
                <div
                  className={`studio-splitter-y${activeSplit === 'rightY' ? ' is-dragging' : ''}`}
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Redimensionar divisão entre Explorer e Properties"
                  aria-valuenow={Math.round(rightSplitPct)}
                  tabIndex={0}
                  title="Arraste para redimensionar · Duplo clique para restaurar"
                  onDoubleClick={() => setRightSplitPct(defaultStudioLayout().rightSplitPct)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp') { e.preventDefault(); setRightSplitPct((p) => Math.max(24, p - 4)); }
                    if (e.key === 'ArrowDown') { e.preventDefault(); setRightSplitPct((p) => Math.min(76, p + 4)); }
                  }}
                  onPointerDown={(e) => {
                    (e.target as HTMLElement).setPointerCapture(e.pointerId);
                    setActiveSplit('rightY');
                    dragSplitRef.current = {
                      type: 'rightY',
                      startPos: e.clientY,
                      startVal: rightSplitPct,
                      containerHeight: rightColRef.current?.clientHeight || 600,
                    };
                  }}
                  onPointerMove={(e) => {
                    const d = dragSplitRef.current;
                    if (!d || d.type !== 'rightY') return;
                    const deltaPct = ((e.clientY - d.startPos) / Math.max(200, d.containerHeight ?? 600)) * 100;
                    setRightSplitPct(Math.round(Math.max(24, Math.min(76, d.startVal + deltaPct))));
                  }}
                  onPointerUp={() => { dragSplitRef.current = null; setActiveSplit(null); }}
                  onPointerCancel={() => { dragSplitRef.current = null; setActiveSplit(null); }}
                />
              )}
              {!propertiesCollapsed && (
                <div className="rbs-right-bottom">
                  <Inspector
                    onRenderImage={renderImageNow}
                    onRenderVideo={() => setShowRender(true)}
                    onClose={() => {
                      if (explorerCollapsed) setRightCollapsed(true);
                      else setPropertiesCollapsed(true);
                    }}
                  />
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <input ref={fileRef} type="file" multiple accept={SUPPORTED_MODEL_ACCEPT} hidden
        onChange={(e) => importModel(e.target.files)} />
      <input ref={skyboxRef} type="file" multiple accept={`${SUPPORTED_SKYBOX_ACCEPT},.mtl,.bin`} hidden
        onChange={(e) => importSkybox(e.target.files)} />
      <input ref={image2dRef} type="file" accept="image/*" hidden
        onChange={(e) => addImage2D(e.target.files?.[0] ?? null)} />

      {preview && (
        <Modal title="Imagem renderizada" onClose={() => setPreview(null)} wide
          footer={<>
            <button className="btn ghost" onClick={() => setPreview(null)}>Fechar</button>
            <a className="btn primary" href={preview.url} download={preview.name}><PrismIcons.Download size={14} /> Baixar PNG</a>
          </>}>
          <img src={preview.url} alt="Render" style={{ width: '100%', borderRadius: 8, border: '1px solid var(--line)' }} />
          <div className="muted mono" style={{ fontSize: 10 }}>{preview.name}</div>
        </Modal>
      )}
      {showRender && <RenderDialog onClose={() => setShowRender(false)} />}
      {showExport && <ExportProjectDialog onClose={() => setShowExport(false)} />}
      <VisualScriptingEditor />
      <PrismScriptEditor />
      <VfxEditorWorkspace />
      {!isPlayingUi && !screenMode && assetStoreOpen && (
        <PrismAssetStore
          initialCategory={assetStoreCategory}
          initialTargetMode={assetStoreTargetMode}
          onCloseStore={closeAssetStore}
        />
      )}
      {extModalTab && <ExtensionsMcpModal initialTab={extModalTab} onClose={() => setExtModalTab(null)} />}
      <SettingsMenu hideTrigger onCloseApp={back} onLogout={onLogout} />

      {showExit && (
        <Modal
          title="Sair do projeto"
          onClose={() => setShowExit(false)}
          footer={<>
            <button className="btn ghost" onClick={() => setShowExit(false)}>Cancelar</button>
            <button className="btn danger" onClick={() => { setShowExit(false); exit(); }}>
              <PrismIcons.Xmark size={13} /> Sair sem salvar
            </button>
            <button className="btn primary" onClick={async () => {
              const ok = await save(true, true);
              if (ok) {
                setShowExit(false);
                exit();
              }
            }}>
              <PrismIcons.FileArrowDown size={13} /> Salvar e sair
            </button>
          </>}
        >
          <div style={{ display: 'flex', gap: 10 }}>
            <PrismIcons.Warning size={18} style={{ color: 'var(--warn)', flex: 'none', marginTop: 1 }} />
            <div>
              <b>Alterações não salvas</b>
              <p className="muted" style={{ lineHeight: 1.6 }}>
                O projeto “{project.name}” possui alterações. Salve antes de voltar ao gerenciador de projetos.
              </p>
            </div>
          </div>
        </Modal>
      )}
      <AnimDragOverlay />
      <Toast message={message} />
    </div>
  );
}
