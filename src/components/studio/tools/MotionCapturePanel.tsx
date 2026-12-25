import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Download, KeyRound, Play, Square, Upload } from 'lucide-react';
import { useStudio, activeAction } from '../../../store/studioStore';
import { notify } from '../../../store/toastStore';
import { setKeyframe } from '../../../engine/anim/anim';
import { buildSampleBVH, matchJointToBone, parseBVH, parseMocapJSON, type MocapClip } from '../../../engine/mocap/bvhParser';
import { Field, NumberField, SelectField, SliderField } from '../../ui/controls';
import type { Vec3 } from '../../../types';

interface CamSample {
  frame: number;
  cx: number;
  cy: number;
  motion: number;
}

export function MotionCapturePanel() {
  const project = useStudio((s) => s.project);
  const addArmature = useStudio((s) => s.addArmature);
  const armatures = useMemo(() => (project?.objects ?? []).filter((o) => o.kind === 'armature'), [project?.objects]);
  const [targetId, setTargetId] = useState<string>(armatures[0]?.id ?? '');
  const [startFrame, setStartFrame] = useState(0);
  const [gain, setGain] = useState(1.0);
  const [smoothing, setSmoothing] = useState(0.35);
  const [sensitivity, setSensitivity] = useState(28);
  const [clip, setClip] = useState<MocapClip | null>(null);
  const [boneMap, setBoneMap] = useState<Record<string, string>>({});

  // Webcam live capture state
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const prevRef = useRef<Uint8ClampedArray | null>(null);
  const rafRef = useRef<number | null>(null);
  const sampleBufRef = useRef<CamSample[]>([]);
  const [camActive, setCamActive] = useState(false);
  const [recording, setRecording] = useState(false);
  const [camBone, setCamBone] = useState<string>('');
  const [capturedCount, setCapturedCount] = useState(0);
  const [motionLevel, setMotionLevel] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const selectedArm = armatures.find((a) => a.id === targetId) ?? armatures[0] ?? null;
  const bones = selectedArm?.armature?.bones ?? [];

  useEffect(() => {
    if ((!targetId || !armatures.some((a) => a.id === targetId)) && armatures[0]?.id) {
      setTargetId(armatures[0].id);
    }
  }, [armatures, targetId]);

  useEffect(() => {
    if ((!camBone || !bones.some((b) => b.id === camBone)) && bones[0]?.id) {
      const headOrSpine = bones.find((b) => /head|spine|chest|hips/i.test(b.name)) ?? bones[0];
      setCamBone(headOrSpine.id);
    }
  }, [bones, camBone]);

  useEffect(() => {
    if (!clip) return;
    const next: Record<string, string> = {};
    for (const j of clip.joints) {
      const match = matchJointToBone(j.name, bones.map((b) => ({ id: b.id, name: b.name })));
      if (match) next[j.name.toLowerCase()] = match;
    }
    setBoneMap(next);
  }, [clip, selectedArm?.id]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    prevRef.current = null;
    setCamActive(false);
    setRecording(false);
  };

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCamActive(true);
      notify('Câmera conectada. Ajuste a sensibilidade e inicie a gravação.', { title: 'Motion Capture', variant: 'success' });
      const loop = () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || video.readyState < 2) {
          rafRef.current = requestAnimationFrame(loop);
          return;
        }
        const w = 160;
        const h = 120;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.save();
        ctx.scale(-1, 1);
        ctx.drawImage(video, -w, 0, w, h);
        ctx.restore();
        const img = ctx.getImageData(0, 0, w, h);
        const cur = img.data;
        if (prevRef.current && prevRef.current.length === cur.length) {
          let sumX = 0, sumY = 0, sumW = 0;
          const prev = prevRef.current;
          for (let y = 0; y < h; y += 2) {
            for (let x = 0; x < w; x += 2) {
              const i = (y * w + x) * 4;
              const diff = (
                Math.abs(cur[i] - prev[i]) +
                Math.abs(cur[i + 1] - prev[i + 1]) +
                Math.abs(cur[i + 2] - prev[i + 2])
              ) / 3;
              if (diff > sensitivity) {
                sumX += x * diff;
                sumY += y * diff;
                sumW += diff;
              }
            }
          }
          const level = Math.min(1, sumW / (w * h * 8));
          setMotionLevel(level);
          if (sumW > 120) {
            const cx = sumX / sumW;
            const cy = sumY / sumW;
            ctx.strokeStyle = '#35d6c8';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(cx, cy, 8, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(w / 2, h / 2);
            ctx.lineTo(cx, cy);
            ctx.stroke();
            if (recRef.current) {
              const nx = (cx / w) * 2 - 1;
              const ny = (cy / h) * 2 - 1;
              sampleBufRef.current.push({
                frame: startFrameRef.current + sampleBufRef.current.length,
                cx: nx,
                cy: ny,
                motion: level,
              });
              setCapturedCount(sampleBufRef.current.length);
            }
          }
        }
        prevRef.current = new Uint8ClampedArray(cur);
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch (e: any) {
      notify(e?.message ?? 'Permissão de câmera negada ou dispositivo indisponível.', { title: 'Câmera indisponível', variant: 'error' });
    }
  };

  const recRef = useRef(false);
  const startFrameRef = useRef(startFrame);
  useEffect(() => { recRef.current = recording; }, [recording]);
  useEffect(() => { startFrameRef.current = startFrame; }, [startFrame]);

  const toggleRecording = () => {
    if (!camActive) return;
    if (!recording) {
      sampleBufRef.current = [];
      setCapturedCount(0);
      setRecording(true);
    } else {
      setRecording(false);
    }
  };

  const bakeCameraToBone = () => {
    if (!selectedArm || !camBone || !sampleBufRef.current.length) {
      notify('Selecione uma armadura, um osso e grave movimentos primeiro.', { title: 'Nada para gravar', variant: 'warning' });
      return;
    }
    const samples = sampleBufRef.current;
    let sx = samples[0].cx, sy = samples[0].cy;
    useStudio.getState().mutate('Gravar Mocap (Câmera)', (proj) => {
      const action = activeAction(proj);
      if (!action) return;
      for (const s of samples) {
        sx = sx * smoothing + s.cx * (1 - smoothing);
        sy = sy * smoothing + s.cy * (1 - smoothing);
        const rot: Vec3 = [sy * 0.9 * gain, sx * 1.1 * gain, -sx * 0.35 * gain];
        setKeyframe(action, selectedArm.id, `bone.${camBone}.rotation`, s.frame, rot, 'linear');
      }
      const lastFrame = samples[samples.length - 1].frame;
      if (lastFrame > action.frameEnd) action.frameEnd = lastFrame;
    });
    notify(`${samples.length} frames gravados no osso selecionado.`, { title: 'Mocap aplicado', variant: 'success' });
  };

  const onLoadFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = file.name.toLowerCase().endsWith('.json')
        ? parseMocapJSON(text, file.name)
        : parseBVH(text, file.name);
      setClip(parsed);
      notify(`${parsed.frames} frames e ${parsed.joints.length} juntas carregadas.`, { title: 'Arquivo Mocap', variant: 'success' });
    } catch (e: any) {
      notify(e?.message ?? 'Erro ao ler arquivo de captura.', { title: 'Falha ao importar', variant: 'error' });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const loadSample = () => {
    const parsed = parseBVH(buildSampleBVH(), 'exemplo_caminhada.bvh');
    setClip(parsed);
    notify('Clipe BVH de exemplo carregado (24 frames).', { title: 'Mocap carregado', variant: 'info' });
  };

  const downloadSample = () => {
    const blob = new Blob([buildSampleBVH()], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'orvia_exemplo.bvh';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const bakeClip = () => {
    if (!selectedArm || !clip) return;
    const mapped = Object.entries(boneMap).filter(([, boneId]) => Boolean(boneId));
    if (!mapped.length) {
      notify('Mapeie ao menos uma junta do arquivo para um osso da armadura.', { title: 'Mapeamento vazio', variant: 'warning' });
      return;
    }
    useStudio.getState().mutate('Gravar Mocap (BVH/JSON)', (proj) => {
      const action = activeAction(proj);
      if (!action) return;
      const lastPrev: Record<string, Vec3> = {};
      for (let i = 0; i < clip.samples.length; i++) {
        const pose = clip.samples[i];
        const f = startFrame + i;
        for (const [jointKey, boneId] of mapped) {
          const raw = pose[jointKey];
          if (!raw) continue;
          const prev = lastPrev[jointKey] ?? raw;
          const sm: Vec3 = [
            (prev[0] * smoothing + raw[0] * (1 - smoothing)) * gain,
            (prev[1] * smoothing + raw[1] * (1 - smoothing)) * gain,
            (prev[2] * smoothing + raw[2] * (1 - smoothing)) * gain,
          ];
          lastPrev[jointKey] = [
            prev[0] * smoothing + raw[0] * (1 - smoothing),
            prev[1] * smoothing + raw[1] * (1 - smoothing),
            prev[2] * smoothing + raw[2] * (1 - smoothing),
          ];
          setKeyframe(action, selectedArm.id, `bone.${boneId}.rotation`, f, sm, 'linear');
        }
      }
      const endF = startFrame + clip.samples.length - 1;
      if (endF > action.frameEnd) action.frameEnd = endF;
    });
    notify(`${clip.samples.length} frames aplicados em ${mapped.length} osso(s).`, { title: 'Mocap gravado', variant: 'success' });
  };

  return (
    <div className="pro-panel-grid">
      <div className="pro-card">
        <div className="pro-card-head">
          <Camera size={14} />
          <b>Captura pela câmera (manual)</b>
        </div>
        <div className="pro-preview-box">
          <video ref={videoRef} muted playsInline style={{ display: 'none' }} />
          <canvas ref={canvasRef} className="mocap-canvas" />
          {!camActive && <div className="pro-preview-empty">Câmera desligada. Clique em “Abrir câmera” para rastrear o centroide de movimento.</div>}
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {!camActive ? (
            <button className="btn primary" onClick={startCamera}><Camera size={13} /> Abrir câmera</button>
          ) : (
            <>
              <button className={`btn${recording ? ' danger' : ' primary'}`} onClick={toggleRecording}>
                {recording ? <Square size={12} /> : <Play size={12} />}
                {recording ? 'Parar gravação' : 'Gravar movimento'}
              </button>
              <button className="btn" onClick={stopCamera}>Fechar câmera</button>
            </>
          )}
          <span className="badge mono">{capturedCount} frames</span>
          <span className="badge mono">mov. {(motionLevel * 100).toFixed(0)}%</span>
        </div>
        <SliderField label="Sensibilidade de detecção" value={sensitivity} min={8} max={80} step={1} onChange={setSensitivity} format={(v) => `${Math.round(v)}`} />
        <Field label="Osso alvo (câmera)">
          <SelectField
            value={camBone}
            onChange={setCamBone}
            options={bones.map((b) => ({ value: b.id, label: b.name }))}
            placeholder="Crie uma armadura primeiro"
          />
        </Field>
        <button className="btn primary" disabled={!capturedCount || !selectedArm || !camBone} onClick={bakeCameraToBone}>
          <KeyRound size={13} /> Gravar keyframes da câmera
        </button>
      </div>

      <div className="pro-card">
        <div className="pro-card-head">
          <Upload size={14} />
          <b>Importar arquivo (.bvh / .json) e retarget</b>
        </div>
        <Field label="Armadura de destino">
          {armatures.length ? (
            <SelectField
              value={selectedArm?.id ?? ''}
              onChange={setTargetId}
              options={armatures.map((a) => ({ value: a.id, label: a.name }))}
            />
          ) : (
            <button className="btn small" onClick={addArmature}>Criar armadura humanoide</button>
          )}
        </Field>
        <div className="pro-two-col">
          <Field label="Frame inicial"><NumberField value={startFrame} step={1} onChange={(v) => setStartFrame(Math.round(v))} /></Field>
          <Field label="Ganho (escala)"><NumberField value={gain} step={0.1} onChange={setGain} /></Field>
        </div>
        <SliderField label="Suavização temporal" value={smoothing} min={0} max={0.9} step={0.05} onChange={setSmoothing} />

        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <input ref={fileRef} type="file" accept=".bvh,.json" hidden onChange={(e) => onLoadFile(e.target.files?.[0] ?? null)} />
          <button className="btn primary" onClick={() => fileRef.current?.click()}><Upload size={13} /> Carregar BVH / JSON</button>
          <button className="btn" onClick={loadSample}>Testar exemplo BVH</button>
          <button className="btn ghost" onClick={downloadSample}><Download size={13} /> Baixar modelo</button>
        </div>

        {clip && (
          <div className="pro-sublist">
            <div className="muted" style={{ fontSize: 10.5 }}>
              <b>{clip.name}</b> · {clip.frames} frames · {clip.fps} fps · {clip.joints.length} juntas
            </div>
            <div className="mocap-map-list">
              {clip.joints.map((j) => (
                <div className="mocap-map-row" key={j.name}>
                  <span className="mono">{j.name}</span>
                  <SelectField
                    size="xs"
                    value={boneMap[j.name.toLowerCase()] ?? ''}
                    onChange={(v) => setBoneMap((prev) => ({ ...prev, [j.name.toLowerCase()]: v }))}
                    options={[
                      { value: '', label: 'Ignorar' },
                      ...bones.map((b) => ({ value: b.id, label: b.name })),
                    ]}
                  />
                </div>
              ))}
            </div>
            <button className="btn primary" disabled={!selectedArm} onClick={bakeClip}>
              <KeyRound size={13} /> Aplicar keyframes na armadura
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
