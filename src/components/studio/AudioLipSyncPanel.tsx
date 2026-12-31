import { useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { useClock } from '../../store/useClock';
import { audioEngine } from '../../engine/audio/audioEngine';
import {
  exportDialoguesToSRT,
  generateLipSyncFromPeaks,
  generateLipSyncFromText,
  importSRTToDialogues,
  VISEME_COLORS,
  VISEME_LABELS,
} from '../../engine/audio/lipSync';
import { extensionManager } from '../../engine/extensions/extensionManager';
import { downloadText } from '../../storage/projectStorage';
import { uid } from '../../lib/utils';
import type { AudioCategory, AudioClip, DialogueEmotion, DialogueLine, LipSyncCue, Viseme } from '../../types';
import { SelectField, Toggle } from '../ui/controls';

type SubTab = 'tracks' | 'dialogues' | 'lipsync';

const CATEGORY_LABELS: Record<AudioCategory, string> = {
  dialogue: 'Diálogo',
  sfx: 'Efeito (SFX)',
  music: 'Música',
};

const EMOTION_OPTIONS = [
  { value: 'neutral', label: 'Neutro' },
  { value: 'happy', label: 'Feliz' },
  { value: 'sad', label: 'Triste' },
  { value: 'angry', label: 'Bravo' },
  { value: 'surprised', label: 'Surpreso' },
];

const VISEME_OPTIONS = (Object.keys(VISEME_LABELS) as Viseme[]).map((v) => ({
  value: v,
  label: VISEME_LABELS[v],
  swatch: VISEME_COLORS[v],
}));

function WaveformCanvas({
  clip,
  fps,
  frameStart,
  frameEnd,
  playheadFrame,
  onSeek,
}: {
  clip: AudioClip;
  fps: number;
  frameStart: number;
  frameEnd: number;
  playheadFrame: number;
  onSeek: (frame: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [sizeTick, setSizeTick] = useState(0);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setSizeTick((t) => t + 1));
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const w = canvas.clientWidth || 400;
    const h = canvas.clientHeight || 42;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#0a0e16';
    ctx.fillRect(0, 0, w, h);

    const range = Math.max(1, frameEnd - frameStart);
    const clipStartX = ((clip.startFrame - frameStart) / range) * w;
    const clipFrames = Math.max(1, (clip.duration - clip.offsetSec) * Math.max(1, fps));
    const clipW = (clipFrames / range) * w;

    const color = clip.category === 'dialogue' ? '#8b7cff' : clip.category === 'sfx' ? '#35d6c8' : '#f59e0b';
    ctx.fillStyle = clip.muted ? 'rgba(100,116,139,0.16)' : `${color}26`;
    ctx.fillRect(clipStartX, 2, Math.max(2, clipW), h - 4);
    ctx.strokeStyle = clip.muted ? '#475569' : color;
    ctx.lineWidth = 1;
    ctx.strokeRect(clipStartX + 0.5, 2.5, Math.max(2, clipW - 1), h - 5);

    const peaks = clip.peaks.length ? clip.peaks : [0.2, 0.5, 0.3];
    const barW = Math.max(1, clipW / peaks.length);
    const midY = h / 2;
    ctx.fillStyle = clip.muted ? '#64748b' : color;
    for (let i = 0; i < peaks.length; i++) {
      const bx = clipStartX + i * barW;
      if (bx > w || bx + barW < 0) continue;
      const bh = Math.max(2, peaks[i] * (h - 10) * Math.min(1.2, clip.volume));
      ctx.fillRect(bx, midY - bh / 2, Math.max(1, barW - 0.6), bh);
    }

    const headX = ((playheadFrame - frameStart) / range) * w;
    ctx.strokeStyle = '#ff5c7c';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(headX, 0);
    ctx.lineTo(headX, h);
    ctx.stroke();
  }, [clip, fps, frameStart, frameEnd, playheadFrame, sizeTick]);

  return (
    <canvas
      ref={ref}
      className="audio-wave-canvas"
      title="Clique para posicionar o frame"
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        onSeek(Math.round(frameStart + ratio * (frameEnd - frameStart)));
      }}
    />
  );
}

export function AudioLipSyncPanel() {
  const project = useStudio((s) => s.project);
  const addAudioClip = useStudio((s) => s.addAudioClip);
  const updateAudioClip = useStudio((s) => s.updateAudioClip);
  const removeAudioClip = useStudio((s) => s.removeAudioClip);
  const addDialogue = useStudio((s) => s.addDialogue);
  const updateDialogue = useStudio((s) => s.updateDialogue);
  const removeDialogue = useStudio((s) => s.removeDialogue);
  const importDialogues = useStudio((s) => s.importDialogues);
  const bakeDialogueLipSync = useStudio((s) => s.bakeDialogueLipSync);
  const log = useStudio((s) => s.log);
  const { frame, playing, fps } = useClock();

  const [subTab, setSubTab] = useState<SubTab>('tracks');
  const [selectedDlgId, setSelectedDlgId] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [masterMuted, setMasterMuted] = useState(false);
  const [masterVol, setMasterVol] = useState(1);
  const [peakThreshold, setPeakThreshold] = useState(0.16);
  const [bakeIntensity, setBakeIntensity] = useState(1);
  const [liveLevel, setLiveLevel] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const audioInputRef = useRef<HTMLInputElement>(null);
  const srtInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!playing) { setLiveLevel(0); return; }
    let raf = 0;
    const tick = () => {
      setLiveLevel(audioEngine.getLiveLevel());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const clips = project?.audioClips ?? [];
  const dialogues = project?.dialogues ?? [];
  const characters = useMemo(
    () => (project?.objects ?? []).filter((o) => o.kind === 'mesh' || o.kind === 'armature'),
    [project?.objects],
  );
  const activeDlg = dialogues.find((d) => d.id === selectedDlgId) ?? dialogues[0] ?? null;

  if (!project) return null;

  const flash = (msg: string) => {
    setStatusMsg(msg);
    log(`[Áudio] ${msg}`);
    window.setTimeout(() => setStatusMsg((cur) => (cur === msg ? null : cur)), 2800);
  };

  const handleImportAudio = async (file: File | null) => {
    if (!file) return;
    try {
      const clip = await audioEngine.createClipFromFile(
        file,
        file.name.replace(/\.[^.]+$/, ''),
        Math.round(clock.frame),
        'dialogue',
        clips.length,
      );
      addAudioClip(clip);
      flash(`Áudio "${clip.name}" importado (${clip.duration.toFixed(1)}s).`);
    } catch (e: any) {
      flash(e?.message ?? 'Não foi possível decodificar o áudio.');
    } finally {
      if (audioInputRef.current) audioInputRef.current.value = '';
    }
  };

  const toggleRecord = async () => {
    if (recording) {
      try {
        const clip = await audioEngine.stopMicRecording(Math.round(clock.frame), `Voz ${clips.length + 1}`);
        addAudioClip(clip);
        flash(`Gravação salva (${clip.duration.toFixed(1)}s).`);
      } catch (e: any) {
        flash(e?.message ?? 'Falha ao finalizar gravação.');
      } finally {
        setRecording(false);
      }
    } else {
      try {
        await audioEngine.startMicRecording();
        setRecording(true);
        flash('Gravando microfone… clique em Parar para salvar.');
      } catch (e: any) {
        flash(e?.message ?? 'Permissão de microfone negada.');
      }
    }
  };

  const createDialogue = () => {
    const startF = Math.round(clock.frame);
    const defaultChar = characters.find((c) => c.skin)?.id ?? characters[0]?.id ?? null;
    const line: DialogueLine = {
      id: uid('dlg_'),
      characterId: defaultChar,
      audioClipId: clips[0]?.id ?? null,
      speaker: 'Personagem',
      text: 'Olá! Bem-vindo à cena.',
      startFrame: startF,
      endFrame: startF + 60,
      emotion: 'neutral',
      cues: generateLipSyncFromText('Olá! Bem-vindo à cena.', startF, startF + 60),
      liveSync: true,
    };
    addDialogue(line);
    setSelectedDlgId(line.id);
    extensionManager.emitEvent('onDialogue', { dialogueId: line.id, speaker: line.speaker, text: line.text });
    flash('Diálogo criado com visemas iniciais.');
  };

  const handleImportSrt = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const defaultChar = characters.find((c) => c.skin)?.id ?? characters[0]?.id ?? null;
      const lines = importSRTToDialogues(text, fps, defaultChar);
      if (!lines.length) {
        flash('Nenhuma legenda válida encontrada no arquivo SRT.');
        return;
      }
      importDialogues(lines);
      setSelectedDlgId(lines[0].id);
      flash(`${lines.length} fala(s) importada(s) do SRT.`);
    } catch {
      flash('Erro ao ler arquivo SRT.');
    } finally {
      if (srtInputRef.current) srtInputRef.current.value = '';
    }
  };

  const generateFromText = (dlg: DialogueLine) => {
    const cues = generateLipSyncFromText(dlg.text, dlg.startFrame, dlg.endFrame);
    updateDialogue(dlg.id, { cues }, false);
    flash(`${cues.length} visema(s) gerado(s) pelo texto.`);
  };

  const generateFromAudio = (dlg: DialogueLine) => {
    const clip = clips.find((c) => c.id === dlg.audioClipId)
      ?? clips.find((c) => c.category === 'dialogue')
      ?? clips[0];
    if (!clip) {
      flash('Importe ou vincule um clipe de áudio primeiro.');
      return;
    }
    const durFrames = Math.max(4, clip.duration * Math.max(1, fps));
    const cues = generateLipSyncFromPeaks(clip.peaks, clip.startFrame, durFrames, peakThreshold);
    updateDialogue(dlg.id, {
      audioClipId: clip.id,
      cues,
      startFrame: clip.startFrame,
      endFrame: Math.ceil(clip.startFrame + durFrames),
    }, false);
    flash(`${cues.length} visema(s) detectado(s) do áudio.`);
  };

  const bakeCues = (dlg: DialogueLine) => {
    if (!dlg.characterId) {
      flash('Selecione um personagem para aplicar os keyframes.');
      return;
    }
    const written = bakeDialogueLipSync(dlg.id, bakeIntensity);
    flash(`${written} keyframes de expressão gravados na ação ativa.`);
  };

  const addCue = (dlg: DialogueLine) => {
    const cue: LipSyncCue = {
      id: uid('cue_'),
      frame: Math.max(dlg.startFrame, Math.min(dlg.endFrame, Math.round(clock.frame))),
      duration: 4,
      viseme: 'A',
      intensity: 0.9,
    };
    updateDialogue(dlg.id, { cues: [...dlg.cues, cue].sort((a, b) => a.frame - b.frame) }, false);
  };

  const frameStart = project.actions.find((a) => a.id === project.activeActionId)?.frameStart ?? 0;
  const frameEnd = project.actions.find((a) => a.id === project.activeActionId)?.frameEnd ?? 120;

  return (
    <div className="audio-panel">
      <div className="audio-toolbar">
        <div className="audio-subtabs">
          <button type="button" className={subTab === 'tracks' ? 'active' : ''} onClick={() => setSubTab('tracks')}>
            <PrismIcons.Bars size={12} /> Trilhas ({clips.length})
          </button>
          <button type="button" className={subTab === 'dialogues' ? 'active' : ''} onClick={() => setSubTab('dialogues')}>
            <PrismIcons.Comment size={12} /> Diálogos ({dialogues.length})
          </button>
          <button type="button" className={subTab === 'lipsync' ? 'active' : ''} onClick={() => setSubTab('lipsync')}>
            <PrismIcons.Bars size={12} /> Lip Sync
          </button>
        </div>

        <div className="vsep" style={{ width: 1, height: 18, background: 'var(--line)' }} />

        <button type="button" className="btn small" onClick={() => audioInputRef.current?.click()}>
          <PrismIcons.Upload size={12} /> Importar áudio
        </button>
        <button
          type="button"
          className={`btn small${recording ? ' danger' : ''}`}
          onClick={() => void toggleRecord()}
        >
          {recording ? <PrismIcons.Square size={11} fill="currentColor" /> : <PrismIcons.Microphone size={12} />}
          {recording ? 'Parar' : 'Gravar voz'}
        </button>
        <button type="button" className="btn small" onClick={createDialogue}>
          <PrismIcons.Plus size={12} /> Novo diálogo
        </button>

        <span style={{ flex: 1 }} />

        {statusMsg && <span className="audio-status-note">{statusMsg}</span>}

        <div className="audio-master">
          <button
            type="button"
            className="iconbtn"
            title={masterMuted ? 'Ativar áudio' : 'Silenciar master'}
            onClick={() => {
              const next = !masterMuted;
              setMasterMuted(next);
              audioEngine.setMasterMuted(next);
            }}
          >
            {masterMuted ? <PrismIcons.VolumeSlash size={13} /> : <PrismIcons.Volume size={13} />}
          </button>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.01}
            value={masterVol}
            style={{ width: 64 }}
            onChange={(e) => {
              const v = Number(e.target.value);
              setMasterVol(v);
              audioEngine.setMasterVolume(v);
            }}
            title="Volume master"
          />
          <div className="audio-vu" title="Nível de áudio ao vivo">
            <div className="audio-vu-fill" style={{ width: `${Math.round(liveLevel * 100)}%` }} />
          </div>
        </div>
      </div>

      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
        hidden
        onChange={(e) => void handleImportAudio(e.target.files?.[0] ?? null)}
      />
      <input
        ref={srtInputRef}
        type="file"
        accept=".srt,.txt"
        hidden
        onChange={(e) => void handleImportSrt(e.target.files?.[0] ?? null)}
      />

      <div className="audio-body">
        {subTab === 'tracks' && (
          clips.length === 0 ? (
            <div className="empty-note" style={{ padding: '24px 16px' }}>
              <PrismIcons.Music size={20} style={{ opacity: 0.5, marginBottom: 6 }} />
              <div>Nenhum clipe de áudio carregado. Importe MP3/WAV/OGG ou grave voz pelo microfone para sincronizar com a animação.</div>
            </div>
          ) : (
            <div className="audio-track-list">
              {clips.map((clip) => (
                <div key={clip.id} className="audio-track-row">
                  <div className="audio-track-meta">
                    <div className="row" style={{ gap: 5 }}>
                      <button
                        type="button"
                        className="mini"
                        title="Ouvir clipe"
                        onClick={() => void audioEngine.previewClip(clip)}
                      >
                        <PrismIcons.Play size={10} fill="currentColor" />
                      </button>
                      <button
                        type="button"
                        className={`mini${clip.muted ? ' is-off' : ''}`}
                        title={clip.muted ? 'Reativar' : 'Silenciar'}
                        onClick={() => updateAudioClip(clip.id, { muted: !clip.muted }, false)}
                      >
                        {clip.muted ? <PrismIcons.VolumeSlash size={11} /> : <PrismIcons.Volume size={11} />}
                      </button>
                      <input
                        className="audio-name-input"
                        value={clip.name}
                        onChange={(e) => updateAudioClip(clip.id, { name: e.target.value }, true)}
                      />
                      <button
                        type="button"
                        className="mini danger-hover"
                        title="Remover clipe"
                        onClick={() => {
                          audioEngine.removeClipCache(clip.id);
                          removeAudioClip(clip.id);
                        }}
                      >
                        <PrismIcons.Trash size={11} />
                      </button>
                    </div>
                    <div className="audio-track-controls">
                      <SelectField
                        size="xs"
                        style={{ width: 92 }}
                        value={clip.category}
                        onChange={(v) => updateAudioClip(clip.id, { category: v as AudioCategory }, false)}
                        options={(Object.keys(CATEGORY_LABELS) as AudioCategory[]).map((k) => ({ value: k, label: CATEGORY_LABELS[k] }))}
                      />
                      <label title="Frame inicial">
                        <span>In</span>
                        <input
                          className="num"
                          type="number"
                          value={clip.startFrame}
                          style={{ width: 42, height: 22 }}
                          onChange={(e) => updateAudioClip(clip.id, { startFrame: Math.max(0, Math.round(Number(e.target.value) || 0)) }, true)}
                        />
                      </label>
                      <label title="Volume">
                        <span>Vol</span>
                        <input
                          type="range"
                          min={0}
                          max={1.5}
                          step={0.05}
                          value={clip.volume}
                          style={{ width: 48 }}
                          onChange={(e) => updateAudioClip(clip.id, { volume: Number(e.target.value) }, true)}
                        />
                      </label>
                      <span className="mono muted" style={{ fontSize: 10 }}>{clip.duration.toFixed(1)}s</span>
                    </div>
                  </div>
                  <WaveformCanvas
                    clip={clip}
                    fps={fps}
                    frameStart={frameStart}
                    frameEnd={frameEnd}
                    playheadFrame={frame}
                    onSeek={(f) => clock.setFrame(f)}
                  />
                </div>
              ))}
            </div>
          )
        )}

        {subTab === 'dialogues' && (
          <div className="dialogue-pane">
            <div className="row" style={{ gap: 6, marginBottom: 6 }}>
              <button type="button" className="btn small" onClick={() => srtInputRef.current?.click()}>
                <PrismIcons.Upload size={11} /> Importar SRT
              </button>
              <button
                type="button"
                className="btn small"
                disabled={!dialogues.length}
                onClick={() => {
                  downloadText(exportDialoguesToSRT(dialogues, fps), `${project.name || 'dialogos'}.srt`, 'text/plain;charset=utf-8');
                  flash('Legendas exportadas em .SRT.');
                }}
              >
                <PrismIcons.Download size={11} /> Exportar SRT
              </button>
            </div>
            {dialogues.length === 0 ? (
              <div className="empty-note">Nenhum diálogo cadastrado. Clique em “Novo diálogo” ou importe um arquivo SRT.</div>
            ) : (
              <div className="dialogue-list">
                {dialogues.map((d) => (
                  <div
                    key={d.id}
                    className={`dialogue-row${activeDlg?.id === d.id ? ' selected' : ''}`}
                    onClick={() => setSelectedDlgId(d.id)}
                  >
                    <input
                      className="input"
                      style={{ width: 104, height: 24 }}
                      value={d.speaker}
                      placeholder="Personagem"
                      onChange={(e) => updateDialogue(d.id, { speaker: e.target.value }, true)}
                    />
                    <input
                      className="input"
                      style={{ flex: 1, height: 24 }}
                      value={d.text}
                      placeholder="Texto da fala…"
                      onChange={(e) => updateDialogue(d.id, { text: e.target.value }, true)}
                    />
                    <SelectField
                      size="xs"
                      style={{ width: 112 }}
                      value={d.characterId ?? ''}
                      placeholder="Malha/Rig"
                      onChange={(v) => updateDialogue(d.id, { characterId: v || null }, false)}
                      options={[
                        { value: '', label: 'Nenhum' },
                        ...characters.map((c) => ({ value: c.id, label: c.name })),
                      ]}
                    />
                    <SelectField
                      size="xs"
                      style={{ width: 108 }}
                      value={d.audioClipId ?? ''}
                      placeholder="Áudio"
                      onChange={(v) => updateDialogue(d.id, { audioClipId: v || null }, false)}
                      options={[
                        { value: '', label: 'Sem áudio' },
                        ...clips.map((c) => ({ value: c.id, label: c.name })),
                      ]}
                    />
                    <SelectField
                      size="xs"
                      style={{ width: 88 }}
                      value={d.emotion}
                      onChange={(v) => updateDialogue(d.id, { emotion: v as DialogueEmotion }, false)}
                      options={EMOTION_OPTIONS}
                    />
                    <input
                      className="num"
                      style={{ width: 42, height: 24 }}
                      type="number"
                      title="Frame inicial"
                      value={d.startFrame}
                      onChange={(e) => updateDialogue(d.id, { startFrame: Math.max(0, Math.round(Number(e.target.value) || 0)) }, true)}
                    />
                    <span className="muted">→</span>
                    <input
                      className="num"
                      style={{ width: 42, height: 24 }}
                      type="number"
                      title="Frame final"
                      value={d.endFrame}
                      onChange={(e) => updateDialogue(d.id, { endFrame: Math.max(d.startFrame + 2, Math.round(Number(e.target.value) || 0)) }, true)}
                    />
                    <label className="row" style={{ gap: 4, fontSize: 10, color: 'var(--muted)' }} title="Sincronia labial em tempo real">
                      <Toggle on={d.liveSync} label="Live Lip Sync" onChange={(v) => updateDialogue(d.id, { liveSync: v }, false)} />
                      Live
                    </label>
                    <button
                      type="button"
                      className="mini"
                      title="Abrir no Lip Sync"
                      onClick={(e) => { e.stopPropagation(); setSelectedDlgId(d.id); setSubTab('lipsync'); }}
                    >
                      <PrismIcons.Bars size={11} />
                    </button>
                    <button
                      type="button"
                      className="mini danger-hover"
                      title="Excluir fala"
                      onClick={(e) => { e.stopPropagation(); removeDialogue(d.id); }}
                    >
                      <PrismIcons.Trash size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {subTab === 'lipsync' && (
          !activeDlg ? (
            <div className="empty-note">Crie ou selecione um diálogo para editar visemas e aplicar Lip Sync.</div>
          ) : (
            <div className="lipsync-pane">
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <SelectField
                  size="sm"
                  style={{ width: 200 }}
                  value={activeDlg.id}
                  onChange={(v) => setSelectedDlgId(v)}
                  options={dialogues.map((d) => ({ value: d.id, label: `${d.speaker}: ${d.text.slice(0, 26)}` }))}
                />
                <button type="button" className="btn small" onClick={() => generateFromText(activeDlg)}>
                  <PrismIcons.Comment size={11} /> Gerar do texto
                </button>
                <button type="button" className="btn small" onClick={() => generateFromAudio(activeDlg)}>
                  <PrismIcons.Bars size={11} /> Detectar do áudio
                </button>
                <label className="row" style={{ gap: 4, fontSize: 10, color: 'var(--muted)' }} title="Limiar de detecção no áudio">
                  <span>Limiar</span>
                  <input
                    type="range"
                    min={0.04}
                    max={0.5}
                    step={0.02}
                    value={peakThreshold}
                    style={{ width: 54 }}
                    onChange={(e) => setPeakThreshold(Number(e.target.value))}
                  />
                </label>
                <button type="button" className="btn small" onClick={() => addCue(activeDlg)}>
                  <PrismIcons.Plus size={11} /> Visema
                </button>
                <span style={{ flex: 1 }} />
                <label className="row" style={{ gap: 4, fontSize: 10, color: 'var(--muted)' }}>
                  <span>Intensidade</span>
                  <input
                    type="range"
                    min={0.3}
                    max={1.4}
                    step={0.05}
                    value={bakeIntensity}
                    style={{ width: 54 }}
                    onChange={(e) => setBakeIntensity(Number(e.target.value))}
                  />
                </label>
                <button type="button" className="btn small primary" onClick={() => bakeCues(activeDlg)}>
                  <PrismIcons.Key size={11} /> Aplicar keyframes
                </button>
              </div>

              <div className="viseme-strip">
                {activeDlg.cues.map((cue) => {
                  const span = Math.max(1, activeDlg.endFrame - activeDlg.startFrame);
                  const leftPct = Math.max(0, Math.min(100, ((cue.frame - activeDlg.startFrame) / span) * 100));
                  const widthPct = Math.max(1.8, (cue.duration / span) * 100);
                  return (
                    <div
                      key={cue.id}
                      className="viseme-block"
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        background: `${VISEME_COLORS[cue.viseme]}33`,
                        borderColor: VISEME_COLORS[cue.viseme],
                      }}
                      title={`${VISEME_LABELS[cue.viseme]} · f${cue.frame}`}
                      onClick={() => clock.setFrame(cue.frame)}
                    >
                      <span>{cue.viseme}</span>
                    </div>
                  );
                })}
                {(() => {
                  const span = Math.max(1, activeDlg.endFrame - activeDlg.startFrame);
                  if (frame < activeDlg.startFrame || frame > activeDlg.endFrame) return null;
                  return (
                    <div
                      className="viseme-playhead"
                      style={{ left: `${((frame - activeDlg.startFrame) / span) * 100}%` }}
                    />
                  );
                })()}
              </div>

              <div className="viseme-cue-grid">
                {activeDlg.cues.slice(0, 60).map((cue) => (
                  <div key={cue.id} className="viseme-cue-item">
                    <SelectField
                      size="xs"
                      style={{ width: 92 }}
                      value={cue.viseme}
                      onChange={(v) => {
                        const cues = activeDlg.cues.map((c) => (c.id === cue.id ? { ...c, viseme: v as Viseme } : c));
                        updateDialogue(activeDlg.id, { cues }, false);
                      }}
                      options={VISEME_OPTIONS}
                    />
                    <input
                      className="num"
                      style={{ width: 42, height: 22 }}
                      type="number"
                      value={cue.frame}
                      onChange={(e) => {
                        const cues = activeDlg.cues.map((c) => (c.id === cue.id ? { ...c, frame: Number(e.target.value) || 0 } : c));
                        updateDialogue(activeDlg.id, { cues }, true);
                      }}
                    />
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={cue.intensity}
                      style={{ width: 44 }}
                      onChange={(e) => {
                        const cues = activeDlg.cues.map((c) => (c.id === cue.id ? { ...c, intensity: Number(e.target.value) } : c));
                        updateDialogue(activeDlg.id, { cues }, true);
                      }}
                    />
                    <button
                      type="button"
                      className="mini danger-hover"
                      onClick={() => {
                        const cues = activeDlg.cues.filter((c) => c.id !== cue.id);
                        updateDialogue(activeDlg.id, { cues }, false);
                      }}
                    >
                      <PrismIcons.Trash size={10} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}
