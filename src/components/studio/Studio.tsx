import { useEffect, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { usePlayMode } from '../../store/playMode';
import { TopBar } from './TopBar';
import { Outliner } from './Outliner';
import { FilesSidePanel } from './FilesSidePanel';
import { ViewportHeaderBar } from './ViewportHeaderBar';
import { Viewport } from './Viewport';
import { Inspector } from './Inspector';
import { BottomDock } from './BottomDock';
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

export function Studio({ onExit, onLogout }: { onExit?: () => void; onLogout?: () => void }) {
  const project = useStudio((s) => s.project);
  const workspace = useStudio((s) => s.workspace);
  const screenMode = useStudio((s) => s.screenMode);
  const toggleScreenMode = useStudio((s) => s.toggleScreenMode);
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
  const [dockMode, setDockMode] = useState<'minimized' | 'open' | 'closed'>('minimized');
  const [runnerWindowMode, setRunnerWindowMode] = useState<PlayRunnerWindowMode>('windowed');
  const [runnerAspect, setRunnerAspect] = useState<PlayRunnerAspect>('free');
  const { isFullscreen: editorFullscreen, toggleFullscreen } = useFullscreenEditor(false);
  useEffect(() => {
    const onOpenDock = (e: Event) => {
      const tab = (e as CustomEvent<{ tab?: string }>).detail?.tab;
      if (tab && ['console', 'profiler', 'systems', 'audio', 'anim', 'shader'].includes(tab)) {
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
  const [leftWidth, setLeftWidth] = useState(() => Math.round(Math.max(210, Math.min(284, window.innerWidth * 0.205))));
  const [rightWidth, setRightWidth] = useState(() => Math.round(Math.max(236, Math.min(316, window.innerWidth * 0.22))));
  const [leftSplitPct, setLeftSplitPct] = useState(50);
  const leftColRef = useRef<HTMLDivElement>(null);
  const dragSplitRef = useRef<{
    type: 'left' | 'right' | 'leftY';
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
    <div className={`studio${isPlayingUi ? ' is-playing' : ''}${editorFullscreen ? ' is-editor-fullscreen' : ''}${screenMode ? ' is-screen-mode' : ''}`}>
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

      <div className="studio-body">
        <div className="studio-col-left" ref={leftColRef} style={{ width: leftWidth }} aria-hidden={isPlayingUi || undefined}>
          <div className="studio-left-top" style={{ height: `${leftSplitPct}%` }}>
            <Outliner onImportModel={() => fileRef.current?.click()} />
          </div>
          <div
            className="studio-splitter-y"
            role="separator"
            aria-orientation="horizontal"
            onPointerDown={(e) => {
              (e.target as HTMLElement).setPointerCapture(e.pointerId);
              dragSplitRef.current = {
                type: 'leftY',
                startPos: e.clientY,
                startVal: leftSplitPct,
                containerHeight: leftColRef.current?.clientHeight || 600,
              };
            }}
            onPointerMove={(e) => {
              const d = dragSplitRef.current;
              if (!d || d.type !== 'leftY') return;
              const deltaPct = ((e.clientY - d.startPos) / Math.max(200, d.containerHeight ?? 600)) * 100;
              setLeftSplitPct(Math.max(24, Math.min(76, d.startVal + deltaPct)));
            }}
            onPointerUp={() => { dragSplitRef.current = null; }}
          />
          <div className="studio-left-bottom">
            <FilesSidePanel
              onImportModel={() => fileRef.current?.click()}
              onAddImage2D={() => image2dRef.current?.click()}
            />
          </div>
        </div>

        <div
          className="studio-splitter-x"
          role="separator"
          aria-orientation="vertical"
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            dragSplitRef.current = { type: 'left', startPos: e.clientX, startVal: leftWidth };
          }}
          onPointerMove={(e) => {
            const d = dragSplitRef.current;
            if (!d || d.type !== 'left') return;
            setLeftWidth(Math.max(175, Math.min(420, d.startVal + (e.clientX - d.startPos))));
          }}
          onPointerUp={() => { dragSplitRef.current = null; }}
        />

        <div className="studio-col-center">
          <ViewportHeaderBar
            onCloseScene={back}
            onAddClick={openAddModal}
            screenMode={screenMode}
            onToggleScreenMode={toggleScreenMode}
          />
          <div
            className={`studio-center-stage${
              isPlayingUi
                ? ` is-isolated-runner mode-${runnerWindowMode} aspect-${runnerAspect === '16:9' ? '16x9' : runnerAspect === '9:16' ? '9x16' : 'free'}`
                : ''
            }`}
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
              ) : !isPlayingUi && !screenMode && workspace === 'store' ? (
                <PrismAssetStore
                  initialCategory={assetStoreCategory}
                  initialTargetMode={assetStoreTargetMode}
                  onCloseStore={closeAssetStore}
                />
              ) : (
                <Viewport />
              )}
            </div>
          </div>
          {workspace !== 'nodes' && workspace !== 'store' && dockMode !== 'closed' && (
            <BottomDock
              minimized={dockMode === 'minimized'}
              onMinimize={() => setDockMode('minimized')}
              onExpand={() => setDockMode('open')}
              onClose={() => setDockMode('closed')}
            />
          )}
        </div>

        <div
          className="studio-splitter-x"
          role="separator"
          aria-orientation="vertical"
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            dragSplitRef.current = { type: 'right', startPos: e.clientX, startVal: rightWidth };
          }}
          onPointerMove={(e) => {
            const d = dragSplitRef.current;
            if (!d || d.type !== 'right') return;
            setRightWidth(Math.max(210, Math.min(460, d.startVal - (e.clientX - d.startPos))));
          }}
          onPointerUp={() => { dragSplitRef.current = null; }}
        />

        <div className="studio-col-right" style={{ width: rightWidth }} aria-hidden={isPlayingUi || undefined}>
          <Inspector onRenderImage={renderImageNow} onRenderVideo={() => setShowRender(true)} />
        </div>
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
      <Toast message={message} />
    </div>
  );
}
