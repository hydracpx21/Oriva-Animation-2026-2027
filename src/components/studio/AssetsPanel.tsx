import { useRef } from 'react';
import { Download, FileJson, Image as ImageIcon, Plus, Trash2, Upload, Boxes, Terminal } from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { Toast, useToast } from '../ui/controls';

export function AssetsPanel({ onImportModel, onExport, onExportProject }: {
  onImportModel: () => void; onExport: (fmt: 'glb' | 'obj') => void; onExportProject: () => void;
}) {
  const project = useStudio((s) => s.project);
  const activeMaterialId = useStudio((s) => s.activeMaterialId);
  const setActiveMaterial = useStudio((s) => s.setActiveMaterial);
  const setWorkspace = useStudio((s) => s.setWorkspace);
  const addTexture = useStudio((s) => s.addTexture);
  const removeTexture = useStudio((s) => s.removeTexture);
  const updateMaterial = useStudio((s) => s.updateMaterial);
  const fileRef = useRef<HTMLInputElement>(null);
  const { message, show } = useToast();
  if (!project) return null;

  const importTexture = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const img = new Image();
      img.onload = () => {
        addTexture(file.name, dataUrl, img.width, img.height);
        show('Textura importada.');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div style={{ height: '100%', display: 'flex', minHeight: 0 }}>
      <div style={{ flex: 1, padding: 10, overflow: 'auto', borderRight: '1px solid var(--line-soft)' }}>
        <div className="row between" style={{ marginBottom: 8 }}>
          <div className="muted" style={{ fontSize: 9.5, letterSpacing: '0.1em', textTransform: 'uppercase', fontWeight: 700 }}>Texturas ({project.textures.length})</div>
          <button className="btn small" onClick={() => fileRef.current?.click()}><Plus size={12} /> Importar textura</button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => importTexture(e.target.files?.[0] ?? null)} />
        </div>
        {project.textures.length === 0 ? (
          <div className="empty-note" style={{ padding: '24px 10px' }}>Nenhuma textura importada.<br />PNG, JPG ou WebP.</div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: 8 }}>
            {project.textures.map((t) => (
              <div key={t.id} className="mod-card" style={{ padding: 6 }}>
                <img src={t.dataUrl} alt={t.name} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 4, background: '#080b10' }} />
                <div style={{ fontSize: 10, marginTop: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t.name}>{t.name}</div>
                <div className="dim mono" style={{ fontSize: 8.5 }}>{t.width}×{t.height}</div>
                <div className="row" style={{ marginTop: 5 }}>
                  <button className="btn tiny" disabled={!activeMaterialId}
                    onClick={() => { if (activeMaterialId) { updateMaterial(activeMaterialId, { textureId: t.id }, false); show('Textura aplicada ao material ativo.'); } }}>
                    Aplicar
                  </button>
                  <button className="btn tiny icon" title="Excluir textura" onClick={() => removeTexture(t.id)}><Trash2 size={10} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div style={{ width: 270, flex: 'none', padding: 10, overflow: 'auto' }}>
        <div className="muted" style={{ fontSize: 9.5, letterSpacing: '0.1em', textTransform: 'uppercase', fontWeight: 700, marginBottom: 7 }}>Materiais</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }}>
          {project.materials.map((m) => (
            <button key={m.id} className={`graph-ch${activeMaterialId === m.id ? ' on' : ''}`}
              onClick={() => { setActiveMaterial(m.id); setWorkspace('shading'); }}>
              <span className="sw" style={{ background: m.color, border: '1px solid rgba(255,255,255,.2)' }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span>
              <span className="dim" style={{ marginLeft: 'auto', fontSize: 9 }}>{m.nodes ? 'nós' : 'PBR'}</span>
            </button>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 9.5, letterSpacing: '0.1em', textTransform: 'uppercase', fontWeight: 700, marginBottom: 7 }}>Modelos 3D</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <button className="btn" onClick={onImportModel}><Upload size={13} /> Importar GLB / glTF / OBJ</button>
          <div className="row">
            <button className="btn" style={{ flex: 1 }} onClick={() => onExport('glb')}><Download size={13} /> GLB</button>
            <button className="btn" style={{ flex: 1 }} onClick={() => onExport('obj')}><Download size={13} /> OBJ</button>
          </div>
          <button className="btn" onClick={onExportProject}><FileJson size={13} /> Exportar projeto</button>
        </div>
        <div className="muted" style={{ fontSize: 9.5, letterSpacing: '0.1em', textTransform: 'uppercase', fontWeight: 700, margin: '14px 0 7px' }}>Estatísticas</div>
        <div className="mono" style={{ fontSize: 10, color: 'var(--muted)', lineHeight: 1.8 }}>
          <div>{project.objects.length} objetos</div>
          <div>{project.materials.length} materiais</div>
          <div>{project.textures.length} texturas</div>
          <div>{project.actions.length} ações</div>
        </div>
      </div>
      <Toast message={message} />
    </div>
  );
}

export function ConsolePanel() {
  const logs = useStudio((s) => s.console);
  return (
    <div style={{ height: '100%', overflow: 'auto', padding: '8px 12px', fontFamily: 'var(--mono)', fontSize: 10.5, color: 'var(--text-2)', lineHeight: 1.7 }}>
      {logs.length === 0 && <div className="empty-note">Sem eventos.</div>}
      {logs.map((l, i) => <div key={i}><span style={{ color: 'var(--dim)' }}>›</span> {l}</div>)}
    </div>
  );
}
