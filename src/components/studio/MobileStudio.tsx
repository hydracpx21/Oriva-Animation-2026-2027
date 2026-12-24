import { useRef, useState } from 'react';
import { AlertTriangle, Clapperboard, Download, Layers, Save, SlidersHorizontal, X } from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { useClock } from '../../store/useClock';
import { TopBar } from './TopBar';
import { ToolRail } from './ToolRail';
import { Outliner } from './Outliner';
import { Viewport } from './Viewport';
import { Inspector } from './Inspector';
import { BottomDock } from './BottomDock';
import { NodeEditor } from './NodeEditor';
import { RenderDialog } from './RenderDialog';
import { ExtensionsMcpModal } from './ExtensionsMcpModal';
import { ProToolsModal, type ProToolTab } from './tools/ProToolsModal';
import { captureThumbnail, getViewportRenderer } from '../../engine/render/bridge';
import {
  SUPPORTED_MODEL_ACCEPT,
  SUPPORTED_SKYBOX_ACCEPT,
  downloadScene,
  importModelFile,
  importSkyboxFile,
} from '../../engine/io/modelIO';
import { exportProjectFile, saveProject } from '../../storage/projectStorage';
import { Modal, Toast, useToast } from '../ui/controls';

export function MobileStudio({ onExit }: { onExit?: () => void }) {
  const project = useStudio((s) => s.project);
  const dirty = useStudio((s) => s.dirty);
  const workspace = useStudio((s) => s.workspace);
  const mode = useStudio((s) => s.mode);
  const selection = useStudio((s) => s.selection);
  const autoKey = useStudio((s) => s.autoKey);
  const { frame, fps } = useClock();
  const [compactLeft, setCompactLeft] = useState(false);
  const [compactRight, setCompactRight] = useState(false);
  const [compactDock, setCompactDock] = useState(false);
  const [showRender, setShowRender] = useState(false);
  const [extModalTab, setExtModalTab] = useState<'extensions' | 'mcp' | null>(null);
  const [proToolTab, setProToolTab] = useState<ProToolTab | null>(null);
  const [preview, setPreview] = useState<{ url: string; name: string } | null>(null);
  const [showExit, setShowExit] = useState(false);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const skyboxRef = useRef<HTMLInputElement>(null);
  const { message, show } = useToast();
  const exit = onExit ?? (() => useStudio.getState().closeProject());

  if (!project) return null;

  const save = async (silent = false) => {
    setSaving(true);
    try {
      const thumb = await captureThumbnail(640, 360);
      await saveProject(project, thumb);
      useStudio.getState().markSaved();
      useStudio.getState().log('Projeto salvo.');
      if (!silent) show('Projeto salvo.');
    } catch (e: any) {
      show(e?.message ?? 'Não foi possível salvar o projeto.');
    } finally {
      setSaving(false);
    }
  };

  const back = () => {
    if (useStudio.getState().dirty) setShowExit(true);
    else exit();
  };

  const exportScene = async (fmt: 'glb' | 'obj') => {
    try {
      await downloadScene(project, fmt);
      show(`Cena exportada em ${fmt.toUpperCase()}.`);
    } catch {
      show('Falha ao exportar a cena.');
    }
  };

  const exportProject = () => {
    exportProjectFile(project);
  };

  const renderImageNow = async () => {
    const r = getViewportRenderer();
    if (!r) return;
    try {
      const data = await r.captureImage(project.render.width, project.render.height, Math.round(clock.frame));
      const name = `${project.name.replace(/[^\w\-]+/g, '-').toLowerCase()}-frame-${Math.round(clock.frame)}.png`;
      setPreview({ url: data, name });
      show('Imagem renderizada.');
    } catch {
      show('Falha ao renderizar imagem.');
    }
  };

  const importModel = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    try {
      const res = await importModelFile(file, project.collections[0].id);
      useStudio.getState().importObjects(res.objects, res.materials, res.textures);
      show(`${res.objects.length} malha(s) importada(s).`);
      useStudio.getState().log(`Modelo importado: ${file.name}`);
    } catch (e: any) {
      show(e?.message ?? 'Falha ao importar modelo.');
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

  const closeCompactPanels = () => { setCompactLeft(false); setCompactRight(false); };

  return (
    <div className="studio compact">
      <TopBar
        onSave={() => void save()}
        onBack={back}
        onImportModel={() => fileRef.current?.click()}
        onImportSkybox={() => skyboxRef.current?.click()}
        onExport={exportScene}
        onRenderImage={renderImageNow}
        onRenderVideo={() => setShowRender(true)}
        onRenderSettings={() => useStudio.getState().setWorkspace('render')}
        onExportProject={exportProject}
        onOpenExtensions={(tab) => setExtModalTab(tab)}
        onOpenProTool={(tab) => setProToolTab(tab)}
      />
      <div className="studio-body">
        <ToolRail />
        <div className="studio-main">
          {(compactLeft || compactRight) && (
            <div className="compact-backdrop" onClick={closeCompactPanels} />
          )}
          <div className="studio-viewport-row">
            {compactLeft && <Outliner />}
            {workspace === 'nodes' ? <NodeEditor /> : <Viewport />}
            {compactRight && (
              <Inspector onRenderImage={renderImageNow} onRenderVideo={() => setShowRender(true)} />
            )}
          </div>
          {workspace !== 'nodes' && compactDock && (
            <BottomDock
              compact
              onClose={() => setCompactDock(false)}
              onImportModel={() => fileRef.current?.click()}
              onExport={exportScene}
              onExportProject={exportProject}
              onOpenProTool={(tab) => setProToolTab(tab)}
            />
          )}
          {!compactDock && (
            <div className="compact-bar">
              <button className={compactLeft ? 'active' : ''} title="Hierarquia"
                onClick={() => { setCompactLeft((v) => !v); setCompactRight(false); }}>
                <Layers size={13} /><span>Hierarquia</span>
              </button>
              <button className={compactRight ? 'active' : ''} title="Inspetor"
                onClick={() => { setCompactRight((v) => !v); setCompactLeft(false); }}>
                <SlidersHorizontal size={13} /><span>Inspetor</span>
              </button>
              {workspace !== 'nodes' && (
                <button title="Linha do tempo"
                  onClick={() => {
                    closeCompactPanels();
                    useStudio.getState().setBottomTab('timeline');
                    setCompactDock(true);
                  }}>
                  <Clapperboard size={13} /><span>Timeline</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="statusbar">
        <span className="dot-status" style={{ background: dirty ? 'var(--warn)' : 'var(--ok)' }} />
        <b>{project.name}</b>
        <span>{dirty ? 'não salvo' : 'salvo'}</span>
        <span>·</span>
        <span>{workspace}</span>
        <span>·</span>
        <span>{mode}</span>
        <span className="right">
          <span>{project.objects.length} objetos</span>
          <span>{selection.objectIds.length} sel.</span>
          <span>frame {Math.round(frame)}</span>
          <span>{fps} fps</span>
          {autoKey && <span style={{ color: 'var(--accent-2)' }}>AUTO-KEY</span>}
          {saving && <span>salvando…</span>}
          {importing && <span>importando…</span>}
        </span>
      </div>

      <input ref={fileRef} type="file" accept={SUPPORTED_MODEL_ACCEPT} hidden
        onChange={(e) => void importModel(e.target.files?.[0] ?? null)} />
      <input ref={skyboxRef} type="file" accept={SUPPORTED_SKYBOX_ACCEPT} hidden
        onChange={(e) => void importSkybox(e.target.files?.[0] ?? null)} />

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
      {extModalTab && <ExtensionsMcpModal initialTab={extModalTab} onClose={() => setExtModalTab(null)} />}
      {proToolTab && <ProToolsModal initialTab={proToolTab} onClose={() => setProToolTab(null)} />}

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
