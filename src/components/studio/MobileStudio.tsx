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
import { Modal, Toast, useToast } from '../ui/controls';
import { tryLockLandscapeOrientation, useFullscreenEditor } from '../../hooks/useFullscreenEditor';
import { isMobileDevice, useIsMobileDevice } from '../../lib/uiMode';
import { getImportOptionsFromSettings, useSettings } from '../../settings/settingsStore';

function computeMobileDockSizes(viewportWidth: number, mobileDev = isMobileDevice()) {
  const safeW = Math.max(360, viewportWidth);
  if (!mobileDev) {
    const maxSideBudget = Math.max(240, safeW - 196);
    const desiredLeft = Math.round(Math.max(128, Math.min(230, safeW * 0.205)));
    const desiredRight = Math.round(Math.max(142, Math.min(260, safeW * 0.225)));
    if (desiredLeft + desiredRight <= maxSideBudget) {
      return { left: desiredLeft, right: desiredRight };
    }
    const scale = maxSideBudget / Math.max(1, desiredLeft + desiredRight);
    return {
      left: Math.max(112, Math.floor(desiredLeft * scale)),
      right: Math.max(122, Math.floor(desiredRight * scale)),
    };
  }

  // Balanced proportions matching reference layout:
  // ~22.5% Hierarchy/Files | ~52.5% 3D View | ~25% Inspector
  const minCenter = Math.max(250, Math.round(safeW * 0.48));
  const maxSideBudget = Math.max(280, safeW - minCenter);
  const desiredLeft = Math.round(Math.max(156, Math.min(242, safeW * 0.225)));
  const desiredRight = Math.round(Math.max(176, Math.min(272, safeW * 0.25)));
  if (desiredLeft + desiredRight <= maxSideBudget) {
    return { left: desiredLeft, right: desiredRight };
  }
  const scale = maxSideBudget / Math.max(1, desiredLeft + desiredRight);
  return {
    left: Math.max(144, Math.floor(desiredLeft * scale)),
    right: Math.max(162, Math.floor(desiredRight * scale)),
  };
}

const MOBILE_LAYOUT_KEY = 'prism:mobile:layout:v4';

function defaultMobileRightWidth(viewportWidth: number) {
  const safeW = Math.max(360, viewportWidth);
  return Math.round(Math.max(252, Math.min(316, safeW * 0.295)));
}

function readMobileLayout() {
  try {
    const raw = window.localStorage.getItem(MOBILE_LAYOUT_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as { leftRatio?: number; rightRatio?: number; leftSplitPct?: number };
    return p;
  } catch {
    return null;
  }
}

export function MobileStudio({ onExit, onLogout }: { onExit?: () => void; onLogout?: () => void }) {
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
  const mobileDev = useIsMobileDevice();
  const [dockMode, setDockMode] = useState<'minimized' | 'open' | 'closed'>('closed');
  const [runnerWindowMode, setRunnerWindowMode] = useState<PlayRunnerWindowMode>('windowed');
  const [runnerAspect, setRunnerAspect] = useState<PlayRunnerAspect>('free');
  const { isFullscreen: editorFullscreen, enterFullscreen, toggleFullscreen } = useFullscreenEditor(true);
  const [dockSizes, setDockSizes] = useState(() => {
    const base = computeMobileDockSizes(window.innerWidth, isMobileDevice());
    const stored = readMobileLayout();
    if (!stored) return base;
    const safeW = Math.max(360, window.innerWidth);
    const minL = isMobileDevice() ? 148 : 112;
    const minR = isMobileDevice() ? 168 : 122;
    const maxCenterReserve = isMobileDevice() ? 220 : 196;
    let left = typeof stored.leftRatio === 'number' && Number.isFinite(stored.leftRatio)
      ? Math.round(Math.max(minL, Math.min(340, safeW * stored.leftRatio)))
      : base.left;
    let right = typeof stored.rightRatio === 'number' && Number.isFinite(stored.rightRatio)
      ? Math.round(Math.max(minR, Math.min(380, safeW * stored.rightRatio)))
      : base.right;
    if (left + right > safeW - maxCenterReserve) {
      const scale = Math.max(0.5, (safeW - maxCenterReserve) / Math.max(1, left + right));
      left = Math.max(minL, Math.floor(left * scale));
      right = Math.max(minR, Math.floor(right * scale));
    }
    return { left, right };
  });
  const [leftSplitPct, setLeftSplitPct] = useState(() => {
    const stored = readMobileLayout();
    return typeof stored?.leftSplitPct === 'number' && Number.isFinite(stored.leftSplitPct)
      ? Math.max(24, Math.min(76, Math.round(stored.leftSplitPct)))
      : 48;
  });
  const [rightWidth, setRightWidth] = useState(() => {
    const safeW = Math.max(360, window.innerWidth);
    const stored = readMobileLayout();
    const base = defaultMobileRightWidth(safeW);
    if (stored && typeof stored.rightRatio === 'number' && Number.isFinite(stored.rightRatio)) {
      return Math.round(Math.max(224, Math.min(Math.round(safeW * 0.40), safeW * stored.rightRatio)));
    }
    return base;
  });
  const [rightSplitPct, setRightSplitPct] = useState(() => {
    const stored = readMobileLayout();
    return typeof stored?.leftSplitPct === 'number' && Number.isFinite(stored.leftSplitPct)
      ? Math.max(24, Math.min(76, Math.round(stored.leftSplitPct)))
      : 46;
  });
  const [activeSplit, setActiveSplit] = useState<'right' | 'rightY' | null>(null);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [explorerCollapsed, setExplorerCollapsed] = useState(false);
  const [propertiesCollapsed, setPropertiesCollapsed] = useState(false);
  const rightColRef = useRef<HTMLDivElement>(null);
  const dragSplitRef = useRef<{
    type: 'right' | 'rightY';
    startPos: number;
    startVal: number;
    containerHeight?: number;
  } | null>(null);
  void dockSizes;
  void leftSplitPct;
  useEffect(() => {
    try {
      const safeW = Math.max(360, window.innerWidth);
      window.localStorage.setItem(MOBILE_LAYOUT_KEY, JSON.stringify({
        rightRatio: rightWidth / safeW,
        leftSplitPct: rightSplitPct,
      }));
    } catch {
      // ignore storage errors
    }
  }, [rightWidth, rightSplitPct]);
  useEffect(() => {
    // reserved for mobile layout persistence
  }, []);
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
  const [isPortrait, setIsPortrait] = useState(() => window.innerHeight > window.innerWidth);
  const [showRender, setShowRender] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [extModalTab, setExtModalTab] = useState<'extensions' | 'collab' | null>(null);
  const [preview, setPreview] = useState<{ url: string; name: string } | null>(null);
  const [showExit, setShowExit] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const skyboxRef = useRef<HTMLInputElement>(null);
  const image2dRef = useRef<HTMLInputElement>(null);
  const { message, show } = useToast();
  const exit = onExit ?? (() => useStudio.getState().closeProject());
  const saveRef = useRef<() => Promise<void>>(async () => {});
  const saveAllRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    tryLockLandscapeOrientation();
    const check = () => {
      setIsPortrait(window.innerHeight > window.innerWidth);
      const safeW = Math.max(360, window.innerWidth);
      const isMob = isMobileDevice();
      const minL = isMob ? 148 : 112;
      const minR = isMob ? 168 : 122;
      const minCenter = isMob ? 210 : 196;
      setRightWidth((rw) => {
        const maxR = Math.max(240, Math.min(340, Math.round(safeW * 0.40)));
        return Math.max(224, Math.min(maxR, rw));
      });
      setDockSizes((prev) => {
        if (prev.left + prev.right <= safeW - minCenter) return prev;
        const maxBudget = Math.max(minL + minR, safeW - minCenter);
        const scale = maxBudget / Math.max(1, prev.left + prev.right);
        return {
          left: Math.max(minL, Math.floor(prev.left * scale)),
          right: Math.max(minR, Math.floor(prev.right * scale)),
        };
      });
    };
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    document.addEventListener('fullscreenchange', check);
    window.visualViewport?.addEventListener('resize', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
      document.removeEventListener('fullscreenchange', check);
      window.visualViewport?.removeEventListener('resize', check);
    };
  }, []);

  const enterHorizontalFullscreen = async () => {
    await enterFullscreen();
  };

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

  useStudioServices({
    onSave: () => saveRef.current(),
    onSaveAll: () => saveAllRef.current(),
    onNotify: (msg) => show(msg),
  });

  if (!project) return null;

  const back = () => {
    if (useSettings.getState().editor.confirmOnExit && hasAnyUnsavedChanges()) setShowExit(true);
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
      show('Imagem renderizada.', { title: 'Render concluído', variant: 'success' });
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
        if (org) folderInfo = ` · res://${org.rootFolder}/ (${org.summaryText})`;
      }
      const rigInfo = rigCount ? ' · esqueleto detectado' : '';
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

  const openAddModal = () => {
    const btn = document.querySelector<HTMLElement>('[data-add-object]');
    if (btn) btn.click();
    else window.dispatchEvent(new CustomEvent('prism:open-add-modal'));
  };

  return (
    <div
      className={`studio studio-mobile rbs-studio${mobileDev ? ' is-mobile-device' : ''}${isPlayingUi ? ' is-playing' : ''}${editorFullscreen ? ' is-editor-fullscreen' : ''}${screenMode ? ' is-screen-mode' : ''}${activeSplit === 'rightY' ? ' is-resizing is-resizing-y' : activeSplit ? ' is-resizing is-resizing-x' : ''}`}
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
                compact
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
                <Viewport isMobileStudio />
              )}
            </div>
            {!isPlayingUi && !screenMode && workspace !== 'nodes' && (
              <ModelAnimDragStrip
                compact
                dockOpen={dockMode === 'open'}
                onNotify={(msg) => show(msg, { title: 'Animação', variant: 'success' })}
              />
            )}
            {animDragActive && !isPlayingUi && workspace !== 'nodes' && (
              <div className={`vp-anim-drop-overlay${animDragOver ? ' is-ready' : ''}`} aria-hidden="true">
                <PrismIcons.Filmstrip size={18} />
                <span>{animDragOver ? 'Solte para extrair para Animação' : 'Arraste até aqui para extrair'}</span>
              </div>
            )}
          </div>
          {workspace !== 'nodes' && !isPlayingUi && (
            dockMode === 'closed' ? (
              <BottomDockPeekBar
                compact
                onOpenTab={(tab) => {
                  useStudio.getState().setBottomTab(tab);
                  setDockMode('open');
                }}
              />
            ) : (
              <BottomDock
                compact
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
              onDoubleClick={() => setRightWidth(defaultMobileRightWidth(window.innerWidth))}
              onPointerDown={(e) => {
                (e.target as HTMLElement).setPointerCapture(e.pointerId);
                setActiveSplit('right');
                dragSplitRef.current = { type: 'right', startPos: e.clientX, startVal: rightWidth };
              }}
              onPointerMove={(e) => {
                const d = dragSplitRef.current;
                if (!d || d.type !== 'right') return;
                const maxRight = Math.max(240, Math.min(340, window.innerWidth - 260));
                setRightWidth(Math.round(Math.max(224, Math.min(maxRight, d.startVal - (e.clientX - d.startPos)))));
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
                  onDoubleClick={() => setRightSplitPct(46)}
                  onPointerDown={(e) => {
                    (e.target as HTMLElement).setPointerCapture(e.pointerId);
                    setActiveSplit('rightY');
                    dragSplitRef.current = {
                      type: 'rightY',
                      startPos: e.clientY,
                      startVal: rightSplitPct,
                      containerHeight: rightColRef.current?.clientHeight || 300,
                    };
                  }}
                  onPointerMove={(e) => {
                    const d = dragSplitRef.current;
                    if (!d || d.type !== 'rightY') return;
                    const deltaPct = ((e.clientY - d.startPos) / Math.max(120, d.containerHeight ?? 300)) * 100;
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

      {isPortrait && (
        <div className="mobile-landscape-guard" role="dialog" aria-modal="true" aria-label="Orientação horizontal recomendada">
          <div className="mobile-landscape-card">
            <PrismIcons.Redo size={28} />
            <b>Modo Horizontal Obrigatório</b>
            <p>Gire seu celular para a posição horizontal para utilizar a PRISM ENGINE com o layout completo.</p>
            <button type="button" className="btn primary" onClick={() => void enterHorizontalFullscreen()}>
              <PrismIcons.Expand size={14} /> Ativar Tela Cheia Horizontal
            </button>
          </div>
        </div>
      )}

      <input ref={fileRef} type="file" multiple accept={SUPPORTED_MODEL_ACCEPT} hidden
        onChange={(e) => void importModel(e.target.files)} />
      <input ref={skyboxRef} type="file" multiple accept={`${SUPPORTED_SKYBOX_ACCEPT},.mtl,.bin`} hidden
        onChange={(e) => void importSkybox(e.target.files)} />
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
        <Modal title="Sair do projeto" onClose={() => setShowExit(false)}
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
          </>}>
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
