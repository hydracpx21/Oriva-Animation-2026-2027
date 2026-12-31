import { useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { getViewportRenderer } from '../../engine/render/bridge';
import { downloadBlob } from '../../lib/utils';
import { Modal, NumberField, SelectField, ToggleRow } from '../ui/controls';
import { effectiveRenderSize, resolveCamera } from '../../engine/camera/cinematic';

function downloadDataUrl(dataUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  a.click();
}

export function RenderDialog({ onClose }: { onClose: () => void }) {
  const project = useStudio((s) => s.project);
  const updateRender = useStudio((s) => s.updateRender);
  const [kind, setKind] = useState<'image' | 'video' | null>(null);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!project) return null;

  const safeName = project.name.replace(/[^\w\-]+/g, '-').toLowerCase() || 'render';
  const activeCamera = project.activeCameraId
    ? project.objects.find((o) => o.id === project.activeCameraId && o.kind === 'camera')
    : project.objects.find((o) => o.kind === 'camera');
  const activeData = activeCamera?.camera ? resolveCamera(activeCamera.camera) : null;
  const effective = activeData ? effectiveRenderSize(project, activeData) : { width: project.render.width, height: project.render.height };

  const render = async (type: 'image' | 'video') => {
    const r = getViewportRenderer();
    if (!r) { setError('Viewport indisponível. Abra uma cena 3D.'); return; }
    setKind(type);
    setProgress(0);
    setMessage(null);
    setError(null);
    try {
      if (type === 'image') {
        const data = await r.captureImage(project.render.width, project.render.height, Math.round(clock.frame));
        downloadDataUrl(data, `${safeName}-frame-${Math.round(clock.frame)}.png`);
        setMessage('Imagem renderizada e baixada.');
      } else {
        const blob = await r.renderAnimation(
          project.render.width, project.render.height,
          project.render.frameStart, project.render.frameEnd, project.render.fps,
          (p) => setProgress(p),
        );
        const ext = blob.__ext === 'webm' ? 'webm' : 'mp4';
        downloadBlob(blob, `${safeName}.${ext}`);
        setMessage(ext === 'mp4'
          ? 'Vídeo MP4 (H.264) renderizado e baixado com sucesso.'
          : 'Vídeo renderizado e baixado (WebM — MP4 indisponível neste navegador).');
      }
      setProgress(1);
    } catch (e: any) {
      setError(e?.message ?? 'Falha na renderização.');
    } finally {
      setKind(null);
    }
  };

  const busy = kind !== null;

  return (
    <Modal title="Renderização" onClose={() => { if (!busy) onClose(); }} wide
      footer={<>
        <button className="btn ghost" onClick={onClose} disabled={busy}>Fechar</button>
        <button className="btn" onClick={() => render('image')} disabled={busy}><PrismIcons.Picture size={14} /> Renderizar imagem</button>
        <button className="btn primary" onClick={() => render('video')} disabled={busy}><PrismIcons.Video size={14} /> Renderizar animação</button>
      </>}>
      <div className="form-grid">
        <label className="field col"><span className="muted">Resolução</span>
          <SelectField value={`${project.render.width}x${project.render.height}`}
            onChange={(v) => { const [w, h] = v.split('x').map(Number); updateRender({ width: w, height: h }); }}
            options={[
              { value: '3840x2160', label: '3840 × 2160 · 4K UHD' },
              { value: '2560x1440', label: '2560 × 1440 · 2K QHD' },
              { value: '1920x1080', label: '1920 × 1080 · Full HD' },
              { value: '1280x720', label: '1280 × 720 · HD' },
              { value: '1080x1920', label: '1080 × 1920 · Vertical' },
              { value: '1080x1080', label: '1080 × 1080 · Quadrado' },
            ]} />
        </label>
        <label className="field col"><span className="muted">Qualidade gráfica</span>
          <SelectField value={project.render.quality}
            onChange={(v) => updateRender({ quality: v as 'rascunho' | 'boa' | 'final' })}
            options={[
              { value: 'final', label: 'Ultra PBR (4K / Full HD)' },
              { value: 'boa', label: 'Alta' },
              { value: 'rascunho', label: 'Rascunho rápido' },
            ]} />
        </label>
        <label className="field col"><span className="muted">Taxa de quadros</span>
          <NumberField value={project.render.fps} step={1} min={1} max={120} precision={0} onChange={(v) => updateRender({ fps: v })} />
        </label>
        <label className="field col"><span className="muted">Primeiro frame</span>
          <NumberField value={project.render.frameStart} step={1} min={0} precision={0} onChange={(v) => updateRender({ frameStart: v })} />
        </label>
        <label className="field col"><span className="muted">Último frame</span>
          <NumberField value={project.render.frameEnd} step={1} min={1} precision={0} onChange={(v) => updateRender({ frameEnd: v })} />
        </label>
      </div>
      <ToggleRow label="Fundo transparente" on={project.render.transparent} onChange={(v) => updateRender({ transparent: v })} />
      <div className="muted" style={{ fontSize: 11, lineHeight: 1.6, display: 'flex', gap: 8 }}>
        <PrismIcons.Camera size={14} style={{ flex: 'none', marginTop: 1 }} />
        <span>
          {activeData ? (
            <>Câmera ativa: <b>{activeCamera?.name}</b> · {activeData.focalLength?.toFixed(0)} mm · f/{activeData.aperture?.toFixed(1)} · {activeData.aspect} · saída {effective.width} × {effective.height} px.</>
          ) : (
            <>Nenhuma câmera na cena: a renderização usa a vista atual.</>
          )}{' '}
          A renderização avalia a ação ativa, materiais, iluminação, sombras, skybox, DOF e simulações e exporta em MP4 (H.264) quadro a quadro.
        </span>
      </div>
      {busy && (
        <div>
          <div className="row between" style={{ marginBottom: 5 }}>
            <span className="muted">{kind === 'image' ? 'Renderizando imagem…' : 'Renderizando animação…'}</span>
            <span className="mono">{Math.round(progress * 100)}%</span>
          </div>
          <div className="progress"><div style={{ width: `${Math.max(2, progress * 100)}%` }} /></div>
        </div>
      )}
      {message && <div className="badge accent" style={{ alignSelf: 'flex-start' }}><PrismIcons.Download size={10} /> {message}</div>}
      {error && <div className="badge" style={{ color: 'var(--danger)', alignSelf: 'flex-start' }}>{error}</div>}
    </Modal>
  );
}
