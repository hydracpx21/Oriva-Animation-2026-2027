import type { AudioCategory, AudioClip } from '../../types';
import { uid } from '../../lib/utils';

interface ActiveNode {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

function fileToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Falha ao ler arquivo de áudio.'));
    reader.readAsDataURL(blob);
  });
}

function computePeaks(buffer: AudioBuffer, bars = 180): number[] {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const total = ch0.length;
  const blockSize = Math.max(1, Math.floor(total / bars));
  const peaks: number[] = [];
  let maxPeak = 0.001;
  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = Math.min(total, start + blockSize);
    let max = 0;
    const step = Math.max(1, Math.floor((end - start) / 128));
    for (let j = start; j < end; j += step) {
      let s = Math.abs(ch0[j]);
      if (ch1) s = Math.max(s, Math.abs(ch1[j]));
      if (s > max) max = s;
    }
    if (max > maxPeak) maxPeak = max;
    peaks.push(max);
  }
  return peaks.map((p) => Number((p / maxPeak).toFixed(3)));
}

class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private busGains: Record<AudioCategory, GainNode | null> = {
    music: null,
    sfx: null,
    dialogue: null,
  };
  private busVolumes: Record<AudioCategory, number> = {
    music: 1,
    sfx: 1,
    dialogue: 1,
  };
  private analyser: AnalyserNode | null = null;
  private freqData = new Uint8Array(64);
  private buffers = new Map<string, AudioBuffer>();
  private active = new Map<string, ActiveNode>();
  private decoding = new Set<string>();
  private masterVolume = 1;
  private masterMuted = false;
  private isPlaying = false;
  private lastTimelineSec = -1;
  private mediaRecorder: MediaRecorder | null = null;
  private micChunks: BlobPart[] = [];
  private micStream: MediaStream | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterMuted ? 0 : this.masterVolume;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.72;
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      for (const cat of ['music', 'sfx', 'dialogue'] as AudioCategory[]) {
        const g = this.ctx.createGain();
        g.gain.value = this.busVolumes[cat];
        g.connect(this.masterGain);
        this.busGains[cat] = g;
      }
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private getBusNode(category: AudioCategory): GainNode {
    this.ensureContext();
    return this.busGains[category] ?? this.masterGain!;
  }

  /** Unlock Web Audio synchronously inside a user gesture (Play/Restart). */
  unlock() {
    this.ensureContext();
  }

  setMasterVolume(vol: number) {
    this.masterVolume = Math.max(0, Math.min(2, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterMuted ? 0 : this.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  getMasterVolume(): number {
    return this.masterVolume;
  }

  setBusVolume(category: AudioCategory, vol: number) {
    const clamped = Math.max(0, Math.min(2, vol));
    this.busVolumes[category] = clamped;
    const node = this.busGains[category];
    if (node && this.ctx) {
      node.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.02);
    }
  }

  getBusVolumes(): Record<AudioCategory, number> {
    return { ...this.busVolumes };
  }

  getSampleRate(): number | null {
    return this.ctx?.sampleRate ?? null;
  }

  playTestTone(category: AudioCategory = 'sfx') {
    const ctx = this.ensureContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = category === 'music' ? 'triangle' : 'sine';
    const baseFreq = category === 'music' ? 440 : category === 'dialogue' ? 523.25 : 659.25;
    osc.frequency.setValueAtTime(baseFreq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.25, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.18, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(this.getBusNode(category));
    osc.start();
    osc.stop(ctx.currentTime + 0.23);
  }

  setMasterMuted(muted: boolean) {
    this.masterMuted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  isMasterMuted() {
    return this.masterMuted;
  }

  async createClipFromFile(
    file: Blob,
    name: string,
    startFrame: number,
    category: AudioCategory = 'dialogue',
    track = 0,
  ): Promise<AudioClip> {
    const ctx = this.ensureContext();
    const arrayBuf = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    const dataUrl = await fileToDataUrl(file);
    const id = uid('aud_');
    this.buffers.set(id, decoded);
    return {
      id,
      name: name || 'Áudio',
      dataUrl,
      duration: Number(decoded.duration.toFixed(3)),
      mimeType: file.type || 'audio/wav',
      peaks: computePeaks(decoded, 180),
      startFrame: Math.max(0, Math.round(startFrame)),
      offsetSec: 0,
      volume: 1,
      muted: false,
      loop: false,
      track,
      fadeIn: 0,
      fadeOut: 0,
      category,
      characterId: null,
    };
  }

  async ensureBuffer(clip: AudioClip): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(clip.id);
    if (cached) return cached;
    if (this.decoding.has(clip.id)) return null;
    this.decoding.add(clip.id);
    try {
      const ctx = this.ensureContext();
      const res = await fetch(clip.dataUrl);
      const buf = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(buf);
      this.buffers.set(clip.id, decoded);
      return decoded;
    } catch {
      return null;
    } finally {
      this.decoding.delete(clip.id);
    }
  }

  preloadClips(clips: AudioClip[]) {
    for (const c of clips) {
      if (!this.buffers.has(c.id)) void this.ensureBuffer(c);
    }
  }

  stopAll() {
    for (const node of this.active.values()) {
      try {
        node.source.onended = null;
        node.source.stop();
        node.source.disconnect();
        node.gain.disconnect();
      } catch { /* ignore already stopped */ }
    }
    this.active.clear();
    this.isPlaying = false;
    this.lastTimelineSec = -1;
  }

  syncPlayback(clips: AudioClip[], frame: number, fps: number, playing: boolean, speed = 1, forceRestart = false) {
    if (!playing) {
      if (this.isPlaying || this.active.size) this.stopAll();
      return;
    }
    const ctx = this.ensureContext();
    const nowCtx = ctx.currentTime;
    const timelineSec = Math.max(0, frame / Math.max(1, fps));
    const jumped =
      forceRestart ||
      (this.lastTimelineSec >= 0 && (timelineSec < this.lastTimelineSec - 0.12 || Math.abs(timelineSec - this.lastTimelineSec) > 0.65));
    if (jumped && this.active.size) {
      for (const node of this.active.values()) {
        try {
          node.source.onended = null;
          node.source.stop();
          node.source.disconnect();
          node.gain.disconnect();
        } catch { /* ignore */ }
      }
      this.active.clear();
    }
    this.lastTimelineSec = timelineSec;
    this.isPlaying = true;

    const validIds = new Set(clips.map((c) => c.id));
    for (const [id, node] of [...this.active.entries()]) {
      if (!validIds.has(id)) {
        try { node.source.stop(); node.source.disconnect(); node.gain.disconnect(); } catch { /* ignore */ }
        this.active.delete(id);
      }
    }

    for (const clip of clips) {
      const clipStartSec = clip.startFrame / Math.max(1, fps);
      const effectiveDur = Math.max(0.01, clip.duration - Math.max(0, clip.offsetSec));
      const clipEndSec = clipStartSec + (clip.loop ? 9999 : effectiveDur);
      const activeNode = this.active.get(clip.id);

      if (clip.muted || timelineSec >= clipEndSec) {
        if (activeNode) {
          try { activeNode.source.stop(); activeNode.source.disconnect(); activeNode.gain.disconnect(); } catch { /* ignore */ }
          this.active.delete(clip.id);
        }
        continue;
      }

      if (activeNode) {
        const gainVal = Math.max(0, Math.min(2, clip.volume));
        activeNode.gain.gain.setTargetAtTime(gainVal, nowCtx, 0.03);
        if (Math.abs(activeNode.source.playbackRate.value - speed) > 0.02) {
          activeNode.source.playbackRate.setTargetAtTime(Math.max(0.25, Math.min(4, speed)), nowCtx, 0.02);
        }
        continue;
      }

      const buffer = this.buffers.get(clip.id);
      if (!buffer) {
        void this.ensureBuffer(clip);
        continue;
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = Boolean(clip.loop);
      source.playbackRate.value = Math.max(0.25, Math.min(4, speed));

      const gain = ctx.createGain();
      const targetVol = Math.max(0, Math.min(2, clip.volume));
      const delaySec = Math.max(0, clipStartSec - timelineSec);
      const relOffset = Math.max(0, timelineSec - clipStartSec);
      const startOffset = Math.min(buffer.duration - 0.01, Math.max(0, clip.offsetSec) + relOffset);

      if (clip.fadeIn > 0.01 && relOffset < clip.fadeIn) {
        const startGain = targetVol * (relOffset / clip.fadeIn);
        gain.gain.setValueAtTime(startGain, nowCtx + delaySec);
        gain.gain.linearRampToValueAtTime(targetVol, nowCtx + delaySec + (clip.fadeIn - relOffset));
      } else {
        gain.gain.setValueAtTime(targetVol, nowCtx + delaySec);
      }

      if (!clip.loop && clip.fadeOut > 0.01) {
        const fadeStart = clipEndSec - clip.fadeOut - timelineSec;
        if (fadeStart > delaySec) {
          gain.gain.setValueAtTime(targetVol, nowCtx + fadeStart);
          gain.gain.linearRampToValueAtTime(0, nowCtx + (clipEndSec - timelineSec));
        }
      }

      source.connect(gain);
      gain.connect(this.getBusNode(clip.category || 'dialogue'));
      source.onended = () => {
        if (this.active.get(clip.id)?.source === source) {
          this.active.delete(clip.id);
        }
      };

      const remaining = clip.loop ? undefined : Math.max(0.01, buffer.duration - startOffset);
      try {
        source.start(nowCtx + delaySec, startOffset, remaining);
        this.active.set(clip.id, { source, gain });
      } catch {
        // ignore invalid offset
      }
    }
  }

  /** Play a clip on demand (also used by Blueprint Play Sound with optional volume & loop). */
  async previewClip(clip: AudioClip, opts?: { volume?: number; loop?: boolean }) {
    const buffer = await this.ensureBuffer(clip);
    if (!buffer) return;
    const ctx = this.ensureContext();
    this.stopClip(clip.id);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = Boolean(opts?.loop ?? clip.loop);
    const gain = ctx.createGain();
    const vol = opts?.volume !== undefined ? opts.volume : clip.volume;
    gain.gain.value = Math.max(0, Math.min(2, vol));
    src.connect(gain);
    gain.connect(this.getBusNode(clip.category || 'dialogue'));
    src.onended = () => {
      if (this.active.get(clip.id)?.source === src) {
        this.active.delete(clip.id);
      }
    };
    this.active.set(clip.id, { source: src, gain });
    src.start(ctx.currentTime, Math.max(0, clip.offsetSec));
  }

  stopClip(clipId: string) {
    const active = this.active.get(clipId);
    if (!active) return;
    try {
      active.source.onended = null;
      active.source.stop();
      active.source.disconnect();
      active.gain.disconnect();
    } catch { /* ignore already stopped */ }
    this.active.delete(clipId);
  }

  getLiveLevel(): number {
    if (!this.analyser || !this.isPlaying) return 0;
    this.analyser.getByteFrequencyData(this.freqData);
    let sum = 0;
    for (let i = 0; i < this.freqData.length; i++) sum += this.freqData[i];
    return Math.min(1, sum / (this.freqData.length * 180));
  }

  isRecording(): boolean {
    return this.mediaRecorder?.state === 'recording';
  }

  async startMicRecording(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Gravação de microfone não suportada neste navegador.');
    }
    this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.micChunks = [];
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    this.mediaRecorder = new MediaRecorder(this.micStream, { mimeType: mime });
    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.micChunks.push(e.data);
    };
    this.mediaRecorder.start();
  }

  async stopMicRecording(startFrame: number, name = 'Gravação de voz'): Promise<AudioClip> {
    const rec = this.mediaRecorder;
    if (!rec) throw new Error('Nenhuma gravação ativa.');
    const blob = await new Promise<Blob>((resolve) => {
      rec.onstop = () => resolve(new Blob(this.micChunks, { type: rec.mimeType || 'audio/webm' }));
      rec.stop();
    });
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.mediaRecorder = null;
    this.micChunks = [];
    return this.createClipFromFile(blob, name, startFrame, 'dialogue', 0);
  }

  removeClipCache(id: string) {
    this.buffers.delete(id);
    const active = this.active.get(id);
    if (active) {
      try { active.source.stop(); active.source.disconnect(); active.gain.disconnect(); } catch { /* ignore */ }
      this.active.delete(id);
    }
  }

  dispose() {
    this.stopAll();
    this.micStream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.buffers.clear();
  }
}

export const audioEngine = new StudioAudioEngine();
