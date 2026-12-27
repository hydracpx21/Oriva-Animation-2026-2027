import { useRef, useState } from 'react';
import { AlertTriangle, Clapperboard, Download, Folder, Layers, Save, SlidersHorizontal, X } from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { useClock } from '../../store/useClock';
import { usePlayMode } from '../../store/playMode';
import { TopBar } from './TopBar';
import { Outliner } from './Outliner';
import { FilesSidePanel } from './FilesSidePanel';
import { Viewport } from './Viewport';
import { Inspector } from './Inspector';
import { BottomDock } from './BottomDock';
import { NodeEditor } from './NodeEditor';
import { RenderDialog } from './RenderDialog';
import { ExportProjectDialog } from './ExportProjectDialog';
import { BlueprintWorkspace } from './BlueprintWorkspace';
import { ModelComponentEditor } from './ModelComponentEditor';
import { ExtensionsMcpModal } from './ExtensionsMcpModal';
import { ModelBrowserModal } from './ModelBrowserModal';
import { SettingsMenu } from '../settings/SettingsMenu';
import { useT } from '../../i18n/useT';
import { useStudioServices } from './useStudioServices';
import { extensionManager } from '../../engine/extensions/extensionManager';
import { captureThumbnail, getViewportRenderer } from '../../engine/render/bridge';
import { filterObjectsForMode, resolveEngineMode } from '../../engine/scene/modeIsolation';
import {
  SUPPORTED_MODEL_ACCEPT,
  SUPPORTED_SKYBOX_ACCEPT,
  importModelOrDetectSkybox,
  importSkyboxFile,
} from '../../engine/io/modelIO';
import { saveProject } from '../../storage/projectStorage';
import { Modal, Toast, useToast } from '../ui/controls';

export function MobileStudio({ onExit }: { onExit?: () => void }) {
  const project = useStudio((s) => s.project);
  const dirty = useStudio((s) => s.dirty);
  const workspace = useStudio((s) => s.workspace);
  const mode = useStudio((s) => s.mode);
  const selection = useStudio((s) => s.selection);
  const autoKey = useStudio((s) => s.autoKey);
  const modelBrowserOpen = useStudio((s) => s.modelBrowserOpen);
  const setModelBrowserOpen = useStudio((s) => s.setModelBrowserOpen);
  const playStatus = usePlayMode((s) => s.status);
  const isPlayingUi = playStatus !== 'stopped';
  const { frame, fps } = useClock();
  const t = useT();
  const [compactLeft, setCompactLeft] = useState(false);
  const [compactFiles, setCompactFiles] = useState(false);
  const [compactRight, setCompactRight] = useState(false);
  const [compactDock, setCompactDock] = useState(false);
  const [showRender, setShowRender] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [extModalTab, setExtModalTab] = useState<'extensions' | 'mcp' | null>(null);
  const [preview, setPreview] = useState<{ url: string; name: string } | null>(null);
  const [showExit, setShowExit] = useState(false);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const skyboxRef = useRef<HTMLInputElement>(null);
  const image2dRef = useRef<HTMLInputElement>(null);
  const { message, show } = useToast();
  const exit = onExit ?? (() => useStudio.getState().closeProject());
  const saveRef = useRef<() => Promise<void>>(async () => {});

  const save = async (silent = false) => {
    const st = useStudio.getState();
    const p = st.project;
    if (!p) return;
    setSaving(true);
    try {
      const thumb = await captureThumbnail(640, 360);
      await saveProject(p, thumb);
      st.markSaved();
      st.log('Projeto salvo.');
      extensionManager.emitEvent('onSave', { projectId: p.id, name: p.name });
      if (!silent) show(`“${p.name}” salvo localmente com sucesso.`, { title: 'Projeto salvo', variant: 'success' });
    } catch (e: any) {
      show(e?.message ?? 'Não foi possível salvar o projeto.', { title: 'Falha ao salvar', variant: 'error' });
    } finally {
      setSaving(false);
    }
  };
  saveRef.current = save;

  useStudioServices({
    onSave: () => saveRef.current(),
    onNotify: (msg) => show(msg),
  });

  if (!project) return null;

  const back = () => {
    if (useStudio.getState().dirty) setShowExit(true);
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

  const importModel = async (file: File | null) => {
    if (!file) return;
    const p = useStudio.getState().project;
    if (!p) return;
    setImporting(true);
    try {
      const res = await importModelOrDetectSkybox(file, p.collections[0].id, {
        autoNormalizeScale: true,
        centerOrigin: true,
        placeOnFloor: true,
      });
      if (res.kind === 'skybox') {
        useStudio.getState().mutate('Definir skybox oficial', (proj) => {
          proj.environment.background = 'skybox';
          proj.environment.skybox = res.skybox;
        });
        show(`Skybox detectado automaticamente: “${res.skybox.name}” definido como skybox oficial.`, { title: 'Skybox oficial', variant: 'success' });
        useStudio.getState().log(`Skybox detectado e ativado: ${file.name} (${res.skybox.kind})`);
      } else {
        useStudio.getState().importObjects(res.objects, res.materials, res.textures, res.actions);
        const animInfo = res.actions?.length ? ` · ${res.actions.length} animação(ões)` : '';
        show(`${res.objects.length} objeto(s) importado(s)${animInfo}.`, { title: 'Modelo importado', variant: 'success' });
        useStudio.getState().log(`Modelo importado: ${file.name}`);
      }
    } catch (e: any) {
      show(e?.message ?? 'Falha ao importar modelo.', { title: 'Erro ao importar', variant: 'error' });
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const importSkybox = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    try {
      const skybox = await importSkyboxFile(file);
      useStudio.getState().mutate('Definir skybox oficial', (p) => {
        p.environment.background = 'skybox';
        p.environment.skybox = skybox;
      });
      show(`“${skybox.name}” definido como skybox oficial da cena.`, { title: 'Skybox importado', variant: 'success' });
      useStudio.getState().log(`Skybox oficial: ${file.name} (${skybox.kind})`);
    } catch (e: any) {
      show(e?.message ?? 'Falha ao importar skybox.', { title: 'Erro no skybox', variant: 'error' });
    } finally {
      setImporting(false);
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

  const closeCompactPanels = () => { setCompactLeft(false); setCompactFiles(false); setCompactRight(false); };
  const engineMode = resolveEngineMode(project);
  const modeObjectCount = filterObjectsForMode(project.objects, engineMode).length;

  return (
    <div className={`studio compact${isPlayingUi ? ' is-playing' : ''}`}>
      {!isPlayingUi && (
        <TopBar
          onSave={() => void save()}
          onBack={back}
          onImportModel={() => fileRef.current?.click()}
          onImportSkybox={() => skyboxRef.current?.click()}
          onRenderImage={renderImageNow}
          onOpenExportDialog={() => setShowExport(true)}
          onAddImage2D={() => image2dRef.current?.click()}
          onOpenExtensions={(tab) => setExtModalTab(tab)}
        />
      )}
      <div className="studio-body">
        <div className="studio-main">
          {!isPlayingUi && (compactLeft || compactFiles || compactRight) && (
            <div className="compact-backdrop" onClick={closeCompactPanels} />
          )}
          <div className="studio-viewport-row">
            {!isPlayingUi && compactLeft && <Outliner />}
            {!isPlayingUi && compactFiles && (
              <FilesSidePanel
                onImportModel={engineMode === '3d' ? () => fileRef.current?.click() : undefined}
                onAddImage2D={engineMode === '2d' ? () => image2dRef.current?.click() : undefined}
              />
            )}
            {!isPlayingUi && workspace === 'nodes' ? <NodeEditor /> : <Viewport />}
            {!isPlayingUi && compactRight && (
              <Inspector onRenderImage={renderImageNow} onRenderVideo={() => setShowRender(true)} />
            )}
          </div>
          {!isPlayingUi && workspace !== 'nodes' && compactDock && (
            <BottomDock
              compact
              onClose={() => setCompactDock(false)}
            />
          )}
          {!isPlayingUi && !compactDock && (
            <div className="compact-bar">
              <button className={compactLeft ? 'active' : ''} title={t('outlinerTitle')}
                onClick={() => { setCompactLeft((v) => !v); setCompactFiles(false); setCompactRight(false); }}>
                <Layers size={13} /><span>{t('outlinerTitle')}</span>
              </button>
              <button className={compactFiles ? 'active' : ''} title={t('filesTitle')}
                onClick={() => { setCompactFiles((v) => !v); setCompactLeft(false); setCompactRight(false); }}>
                <Folder size={13} /><span>{t('filesTitle')}</span>
              </button>
              <button className={compactRight ? 'active' : ''} title={t('inspectorTitle')}
                onClick={() => { setCompactRight((v) => !v); setCompactLeft(false); setCompactFiles(false); }}>
                <SlidersHorizontal size={13} /><span>{t('inspectorTitle')}</span>
              </button>
              {workspace !== 'nodes' && (
                <button title={t('dockAnim')}
                  onClick={() => {
                    closeCompactPanels();
                    useStudio.getState().setBottomTab('anim');
                    setCompactDock(true);
                  }}>
                  <Clapperboard size={13} /><span>{t('animation')}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {!isPlayingUi && (
        <div className="statusbar">
          <span className="dot-status" style={{ background: dirty ? 'var(--warn)' : 'var(--ok)' }} />
          <b>{project.name}</b>
          <span>·</span>
          <span>{engineMode === '2d' ? '2D' : '3D'}</span>
          <span>{dirty ? 'não salvo' : 'salvo'}</span>
          <span>·</span>
          <span>{workspace}</span>
          <span>·</span>
          <span>{mode}</span>
          <span className="right">
            <span>{modeObjectCount} objetos</span>
            <span>{selection.objectIds.length} sel.</span>
            <span>frame {Math.round(frame)}</span>
            <span>{fps} fps</span>
            {autoKey && <span style={{ color: 'var(--accent-2)' }}>AUTO-KEY</span>}
            {saving && <span>salvando…</span>}
            {importing && <span>importando…</span>}
          </span>
        </div>
      )}

      <input ref={fileRef} type="file" accept={SUPPORTED_MODEL_ACCEPT} hidden
        onChange={(e) => void importModel(e.target.files?.[0] ?? null)} />
      <input ref={skyboxRef} type="file" accept={SUPPORTED_SKYBOX_ACCEPT} hidden
        onChange={(e) => void importSkybox(e.target.files?.[0] ?? null)} />
      <input ref={image2dRef} type="file" accept="image/*" hidden
        onChange={(e) => addImage2D(e.target.files?.[0] ?? null)} />

      {preview && (
        <Modal title="Imagem renderizada" onClose={() => setPreview(null)} wide
          footer={<>
            <button className="btn ghost" onClick={() => setPreview(null)}>Fechar</button>
            <a className="btn primary" href={preview.url} download={preview.name}><Download size={14} /> Baixar PNG</a>
          </>}>
          <img src={preview.url} alt="Render" style={{ width: '100%', borderRadius: 8, border: '1px solid var(--line)' }} />
          <div className="muted mono" style={{ fontSize: 10 }}>{preview.name}</div>
        </Modal>
      )}
      {showRender && <RenderDialog onClose={() => setShowRender(false)} />}
      {showExport && <ExportProjectDialog onClose={() => setShowExport(false)} />}
      <BlueprintWorkspace />
      <ModelComponentEditor />
      {extModalTab && <ExtensionsMcpModal initialTab={extModalTab} onClose={() => setExtModalTab(null)} />}
      <ModelBrowserModal open={modelBrowserOpen} onClose={() => setModelBrowserOpen(false)} />
      <SettingsMenu hideTrigger onCloseApp={back} />

      {showExit && (
        <Modal title="Sair do projeto" onClose={() => setShowExit(false)}
          footer={<>
            <button className="btn ghost" onClick={() => setShowExit(false)}>Cancelar</button>
            <button className="btn danger" onClick={() => { setShowExit(false); exit(); }}>
              <X size={13} /> Sair sem salvar
            </button>
            <button className="btn primary" onClick={async () => { await save(true); setShowExit(false); exit(); }}>
              <Save size={13} /> Salvar e sair
            </button>
          </>}>
          <div style={{ display: 'flex', gap: 10 }}>
            <AlertTriangle size={18} color="var(--warn)" style={{ flex: 'none', marginTop: 1 }} />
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
