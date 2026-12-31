import { useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../../ui/PrismIcons';
import { useStudio, activeAction } from '../../../store/studioStore';
import { notify } from '../../../store/toastStore';
import { setKeyframe } from '../../../engine/anim/anim';
import { solveCameraFromMarkers, trackPatchSSD, type TrackMarker } from '../../../engine/camera/tracker';
import { Field, NumberField, SelectField, SliderField } from '../../ui/controls';
import { uid } from '../../../lib/utils';
import type { Vec3 } from '../../../types';

const COLORS = ['#35d6c8', '#a78bfa', '#f59e0b', '#fb7185', '#4ade80', '#60a5fa'];

export function CameraTrackingPanel() {
  const project = useStudio((s) => s.project);
  const addCamera = useStudio((s) => s.addCamera);
  const cameras = useMemo(() => (project?.objects ?? []).filter((o) => o.kind === 'camera'), [project?.objects]);
  const [targetCamId, setTargetCamId] = useState(cameras[0]?.id ?? '');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoName, setVideoName] = useState('');
  const [videoSize, setVideoSize] = useState({ w: 480, h: 270, duration: 0 });
  const [markers, setMarkers] = useState<TrackMarker[]>([]);
  const [tracking, setTracking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [fps, setFps] = useState(24);
  const [patchRadius, setPatchRadius] = useState(7);
  const [searchRadius, setSearchRadius] = useState(20);
  const [transGain, setTransGain] = useState(3.2);
  const [rotGain, setRotGain] = useState(0.9);
  const [smoothing, setSmoothing] = useState(0.25);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if ((!targetCamId || !cameras.some((c) => c.id === targetCamId)) && cameras[0]?.id) {
      setTargetCamId(cameras[0].id);
    }
  }, [cameras, targetCamId]);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const drawFrame = () => {
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const w = c.width;
    const h = c.height;
    ctx.clearRect(0, 0, w, h);
    if (v && v.readyState >= 2) {
      ctx.drawImage(v, 0, 0, w, h);
    } else {
      ctx.fillStyle = '#090d16';
      ctx.fillRect(0, 0, w, h);
    }
    for (const m of markers) {
      if (!m.samples.length) continue;
      ctx.strokeStyle = m.color;
      ctx.lineWidth = 1.6;
      if (m.samples.length > 1) {
        ctx.beginPath();
        m.samples.forEach((s, i) => {
          if (i === 0) ctx.moveTo(s.x, s.y);
          else ctx.lineTo(s.x, s.y);
        });
        ctx.stroke();
      }
      const last = m.samples[m.samples.length - 1];
      ctx.strokeRect(last.x - patchRadius, last.y - patchRadius, patchRadius * 2, patchRadius * 2);
      ctx.fillStyle = m.color;
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText(m.label, last.x + patchRadius + 4, last.y - 2);
    }
  };

  useEffect(() => {
    drawFrame();
  }, [markers, patchRadius, videoSize]);

  const onFile = (file: File | null) => {
    if (!file) return;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setVideoName(file.name);
    setMarkers([]);
    setProgress(0);
    notify(`Vídeo “${file.name}” carregado. Clique na imagem para adicionar marcadores.`, { title: 'Camera Tracking', variant: 'info' });
  };

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!videoUrl || tracking) return;
    const c = canvasRef.current;
    if (!c) return;
    const r = c.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * c.width;
    const y = ((e.clientY - r.top) / r.height) * c.height;
    const idx = markers.length + 1;
    setMarkers((prev) => [
      ...prev,
      {
        id: uid('trk_'),
        label: `P${idx}`,
        color: COLORS[(idx - 1) % COLORS.length],
        samples: [{ frame: 0, x, y, score: 1 }],
      },
    ]);
  };

  const seekTo = (v: HTMLVideoElement, t: number) =>
    new Promise<void>((resolve) => {
      const done = () => { v.removeEventListener('seeked', done); resolve(); };
      v.addEventListener('seeked', done);
      v.currentTime = t;
    });

  const runTracking = async () => {
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c || !markers.length || !videoSize.duration) {
      notify('Carregue um vídeo e marque ao menos 1 ponto no canvas.', { title: 'Rastreamento', variant: 'warning' });
      return;
    }
    setTracking(true);
    setProgress(0);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) { setTracking(false); return; }
    const w = c.width;
    const h = c.height;
    const totalFrames = Math.max(2, Math.min(180, Math.floor(videoSize.duration * fps)));

    const working: TrackMarker[] = markers.map((m) => ({
      ...m,
      samples: [m.samples[0]],
    }));

    await seekTo(v, 0);
    ctx.drawImage(v, 0, 0, w, h);
    let prevData = ctx.getImageData(0, 0, w, h).data;

    for (let f = 1; f < totalFrames; f++) {
      await seekTo(v, f / fps);
      ctx.drawImage(v, 0, 0, w, h);
      const nextData = ctx.getImageData(0, 0, w, h).data;
      for (const m of working) {
        const last = m.samples[m.samples.length - 1];
        const res = trackPatchSSD(prevData, nextData, w, h, last.x, last.y, patchRadius, searchRadius);
        m.samples.push({ frame: f, x: res.x, y: res.y, score: res.score });
      }
      prevData = nextData;
      setProgress(Math.round((f / (totalFrames - 1)) * 100));
      if (f % 4 === 0 || f === totalFrames - 1) {
        setMarkers(working.map((m) => ({ ...m, samples: [...m.samples] })));
      }
    }
    setMarkers(working);
    setTracking(false);
    notify(`${totalFrames} frames rastreados com sucesso.`, { title: 'Camera Tracking', variant: 'success' });
  };

  const bakeCamera = () => {
    const cam = cameras.find((o) => o.id === targetCamId) ?? cameras[0];
    if (!cam) {
      notify('Crie ou selecione uma câmera 3D primeiro.', { title: 'Camera Tracking', variant: 'warning' });
      return;
    }
    const c = canvasRef.current;
    const poses = solveCameraFromMarkers(markers, c?.width ?? 480, c?.height ?? 270, transGain, rotGain, smoothing);
    if (!poses.length) {
      notify('Rastreie os marcadores antes de gravar keyframes.', { title: 'Sem dados', variant: 'warning' });
      return;
    }
    useStudio.getState().mutate('Aplicar Camera Tracking', (p) => {
      const action = activeAction(p);
      const target = p.objects.find((o) => o.id === cam.id);
      if (!action || !target) return;
      const bp: Vec3 = [...target.transform.position];
      const br: Vec3 = [...target.transform.rotation];
      for (const pose of poses) {
        setKeyframe(action, target.id, 'position', pose.frame, [bp[0] + pose.dx, bp[1] + pose.dy, bp[2]], 'linear');
        setKeyframe(action, target.id, 'rotation', pose.frame, [br[0] + pose.dPitch, br[1] + pose.dYaw, br[2] + pose.dRoll], 'linear');
      }
      const endF = poses[poses.length - 1].frame;
      if (endF > action.frameEnd) action.frameEnd = endF;
    });
    notify(`${poses.length} keyframes aplicados à câmera “${cam.name}”.`, { title: 'Câmera rastreada', variant: 'success' });
  };

  return (
    <div className="pro-panel-grid">
      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Target size={14} />
          <b>Vídeo e marcadores manuais</b>
          <span style={{ flex: 1 }} />
          <input ref={fileRef} type="file" accept="video/*" hidden onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
          <button className="btn small primary" onClick={() => fileRef.current?.click()}><PrismIcons.Upload size={12} /> Carregar vídeo</button>
        </div>
        <video
          ref={videoRef}
          src={videoUrl ?? undefined}
          muted
          playsInline
          style={{ display: 'none' }}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            const aspect = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 16 / 9;
            const w = 480;
            const h = Math.round(w / aspect);
            setVideoSize({ w, h, duration: v.duration || 0 });
            setTimeout(drawFrame, 60);
          }}
        />
        <canvas
          ref={canvasRef}
          width={videoSize.w}
          height={videoSize.h}
          className="mocap-canvas"
          style={{ cursor: videoUrl ? 'crosshair' : 'default' }}
          onClick={onCanvasClick}
        />
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn primary" disabled={!videoUrl || !markers.length || tracking} onClick={() => void runTracking()}>
            <PrismIcons.Play size={12} /> {tracking ? `Rastreando ${progress}%` : 'Rastrear frames'}
          </button>
          <button className="btn" disabled={!markers.length || tracking} onClick={() => setMarkers([])}>Limpar pontos</button>
          {videoName && <span className="badge">{videoName}</span>}
          <span className="badge mono">{markers.length} ponto(s)</span>
        </div>
        <div className="pro-sublist" style={{ maxHeight: 110, overflowY: 'auto' }}>
          {markers.map((m) => (
            <div className="pro-list-row" key={m.id}>
              <span className="row" style={{ gap: 6 }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: m.color, display: 'inline-block' }} />
                <b>{m.label}</b>
                <span className="muted mono" style={{ fontSize: 10 }}>{m.samples.length} amostra(s)</span>
              </span>
              <button className="iconbtn" onClick={() => setMarkers((p) => p.filter((x) => x.id !== m.id))}><PrismIcons.Trash size={12} /></button>
            </div>
          ))}
        </div>
      </div>

      <div className="pro-card">
        <div className="pro-card-head">
          <PrismIcons.Diamond size={14} />
          <b>Solucionador manual e câmera 3D</b>
        </div>
        <Field label="Câmera de destino">
          {cameras.length ? (
            <SelectField value={targetCamId} onChange={setTargetCamId} options={cameras.map((c) => ({ value: c.id, label: c.name }))} />
          ) : (
            <button className="btn small" onClick={() => addCamera('camera3d')}>Criar câmera 3D</button>
          )}
        </Field>
        <div className="pro-two-col">
          <Field label="FPS de leitura"><NumberField value={fps} step={1} onChange={(v) => setFps(Math.max(5, Math.min(60, Math.round(v))))} /></Field>
          <Field label="Raio do patch"><NumberField value={patchRadius} step={1} onChange={(v) => setPatchRadius(Math.max(4, Math.min(18, Math.round(v))))} /></Field>
        </div>
        <SliderField label="Janela de busca (px)" value={searchRadius} min={8} max={42} step={2} onChange={setSearchRadius} format={(v) => `${Math.round(v)}px`} />
        <SliderField label="Ganho de translação" value={transGain} min={0} max={10} step={0.1} onChange={setTransGain} />
        <SliderField label="Ganho de rotação" value={rotGain} min={0} max={3} step={0.05} onChange={setRotGain} />
        <SliderField label="Suavização temporal" value={smoothing} min={0} max={0.9} step={0.05} onChange={setSmoothing} />
        <div className="muted" style={{ fontSize: 10.5, lineHeight: 1.55 }}>
          Rastreamento óptico por comparação de blocos (SSD) executado localmente no navegador. Clique em cantos com bom contraste para maior precisão.
        </div>
        <button className="btn primary" disabled={!markers.some((m) => m.samples.length >= 2)} onClick={bakeCamera}>
          <PrismIcons.Diamond size={13} /> Gravar movimento na câmera 3D
        </button>
      </div>
    </div>
  );
}
