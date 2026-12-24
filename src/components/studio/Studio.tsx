import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Download, Save, X } from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { useClock } from '../../store/useClock';
import { usePlayMode } from '../../store/playMode';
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
import { audioEngine } from '../../engine/audio/audioEngine';
import { mcpManager } from '../../engine/mcp/mcpClient';
import { extensionManager } from '../../engine/extensions/extensionManager';
import { renderFarm } from '../../engine/render/renderFarm';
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

export function Studio({ onExit }: { onExit?: () => void }) {
  const project = useStudio((s) => s.project);
  const dirty = useStudio((s) => s.dirty);
  const workspace = useStudio((s) => s.workspace);
  const mode = useStudio((s) => s.mode);
  const selection = useStudio((s) => s.selection);
  const autoKey = useStudio((s) => s.autoKey);
  const { frame, fps } = useClock();
  const playStatus = usePlayMode((s) => s.status);
  const playSpeed = usePlayMode((s) => s.speed);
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

  const back = () => {
    if (useStudio.getState().dirty) setShowExit(true);
    else exit();
  };

  const exportScene = async (fmt: 'glb' | 'obj') => {
    const p = useStudio.getState().project;
    if (!p) return;
    try {
      await downloadScene(p, fmt);
      show(`Cena exportada em ${fmt.toUpperCase()}.`, { title: 'Exportação concluída', variant: 'success' });
    } catch {
      show('Falha ao exportar a cena.', { title: 'Erro na exportação', variant: 'error' });
    }
  };

  const exportProject = () => {
    const p = useStudio.getState().project;
    if (p) {
      exportProjectFile(p);
      show(`Arquivo de projeto “${p.name}” baixado.`, { title: 'Backup exportado', variant: 'success' });
    }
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

  const importModel = async (file: File | null) => {
    if (!file) return;
    const p = useStudio.getState().project;
    if (!p) return;
    setImporting(true);
    try {
      const res = await importModelFile(file, p.collections[0].id);
      useStudio.getState().importObjects(res.objects, res.materials, res.textures);
      show(`${res.objects.length} malha(s) importada(s) de “${file.name}”.`, { title: 'Modelo importado', variant: 'success' });
      useStudio.getState().log(`Modelo importado: ${file.name}`);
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing = /INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable;
      const st = useStudio.getState();
      const r = getViewportRenderer();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveRef.current();
        return;
      }
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redo(); else st.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); st.redo(); return; }
      if (e.key === 'Tab') {
        e.preventDefault();
        st.setMode(st.mode === 'edit' ? 'object' : 'edit');
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (st.mode === 'object') st.deleteSelected();
        else if (st.mode === 'edit') {
          const obj = st.project?.objects.find((o) => o.id === st.selection.objectIds[0]);
          if (obj?.mesh) show('Use as ferramentas de malha para excluir geometria.');
        }
        return;
      }
      if (e.key === ' ') { e.preventDefault(); usePlayMode.getState().togglePlayPause(); return; }
      if (e.key === 'Escape') {
        if (usePlayMode.getState().status !== 'stopped') {
          usePlayMode.getState().stop();
        } else {
          st.setMode('object');
        }
        return;
      }
      if (usePlayMode.getState().status !== 'stopped') return;
      if (e.key.toLowerCase() === 'k') { for (const id of st.selection.objectIds) st.keyframeObject(id, ['position', 'rotation', 'scale']); return; }
      if (e.key.toLowerCase() === 'f') { r?.focusSelection(); return; }
      if (e.key.toLowerCase() === 'a' && !e.ctrlKey && !e.metaKey) { st.setSelection(st.project?.objects.map((o) => o.id) ?? []); return; }
      if (e.key === '1' && st.mode === 'edit') { st.setSelectMode('vertex'); return; }
      if (e.key === '2' && st.mode === 'edit') { st.setSelectMode('edge'); return; }
      if (e.key === '3' && st.mode === 'edit') { st.setSelectMode('face'); return; }
      if (e.code === 'Numpad1') { r?.setView('front'); return; }
      if (e.code === 'Numpad3') { r?.setView('right'); return; }
      if (e.code === 'Numpad7') { r?.setView('top'); return; }
      if (e.code === 'Numpad5') { st.setOrthographic(!st.orthographic); return; }
      if (e.key === '5') { st.setOrthographic(!st.orthographic); return; }
      if (e.shiftKey && e.key.toLowerCase() === 'd') { st.duplicateSelected(); return; }
      if (e.key.toLowerCase() === 'g') { st.setTool('move'); return; }
      if (e.key.toLowerCase() === 'r') { st.setTool('rotate'); return; }
      if (e.key.toLowerCase() === 's' && !e.ctrlKey) { st.setTool('scale'); return; }
      if (e.key.toLowerCase() === 'e') { st.setTool('extrude'); if (st.mode !== 'edit') st.setMode('edit'); return; }
      if (e.key.toLowerCase() === 'i') { st.setTool('inset'); if (st.mode !== 'edit') st.setMode('edit'); return; }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    mcpManager.bindLocalHost();
    renderFarm.setLocalRenderer(async (w, h, f) => {
      const r = getViewportRenderer();
      if (!r) throw new Error('Viewport indisponível para renderizar frame.');
      return r.captureImage(w, h, f);
    });
    renderFarm.bindWorker();
    return () => {
      renderFarm.unbindWorker();
      renderFarm.setLocalRenderer(null);
      usePlayMode.getState().stop();
      audioEngine.stopAll();
    };
  }, []);

  useEffect(() => {
    if (project?.id) {
      usePlayMode.getState().stop();
    }
  }, [project?.id]);

  useEffect(() => {
    if (project?.audioClips?.length) {
      audioEngine.preloadClips(project.audioClips);
    }
  }, [project?.id, project?.audioClips?.length]);

  useEffect(() => {
    audioEngine.syncPlayback(project?.audioClips ?? [], frame, fps, playStatus === 'playing', playSpeed);
  }, [project?.audioClips, frame, fps, playStatus, playSpeed]);

  if (!project) return null;

  return (
    <div className="studio">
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
          <div className="studio-viewport-row">
            <Outliner />
            {workspace === 'nodes' ? <NodeEditor /> : <Viewport />}
            <Inspector onRenderImage={renderImageNow} onRenderVideo={() => setShowRender(true)} />
          </div>
          {workspace !== 'nodes' && (
            <BottomDock
              onImportModel={() => fileRef.current?.click()}
              onExport={exportScene}
              onExportProject={exportProject}
              onOpenProTool={(tab) => setProToolTab(tab)}
            />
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
        onChange={(e) => importModel(e.target.files?.[0] ?? null)} />
      <input ref={skyboxRef} type="file" accept={SUPPORTED_SKYBOX_ACCEPT} hidden
        onChange={(e) => importSkybox(e.target.files?.[0] ?? null)} />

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
        <Modal
          title="Sair do projeto"
          onClose={() => setShowExit(false)}
          footer={<>
            <button className="btn ghost" onClick={() => setShowExit(false)}>Cancelar</button>
            <button className="btn danger" onClick={() => { setShowExit(false); exit(); }}>
              <X size={13} /> Sair sem salvar
            </button>
            <button className="btn primary" onClick={async () => { await save(true); setShowExit(false); exit(); }}>
              <Save size={13} /> Salvar e sair
            </button>
          </>}
        >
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
