/**
 * Procedural cinematic sound design. Every effect is synthesized at runtime
 * with the Web Audio API, so the app ships no audio assets and can reuse the
 * same engine for intros, transitions, UI feedback and shutdown.
 */

export type CinematicSound =
  | 'riser' | 'impact' | 'shimmer' | 'whoosh' | 'success'
  | 'projectOpen' | 'projectClose' | 'logout' | 'shutdown'
  | 'error' | 'click';

const MUTED_KEY = 'over_studio_audio_muted_v1';

class CinematicAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private reverb: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private muted = false;
  private listeners = new Set<(muted: boolean) => void>();
  private unlockInstalled = false;

  constructor() {
    try { this.muted = localStorage.getItem(MUTED_KEY) === '1'; } catch { /* ignore */ }
  }

  get isMuted(): boolean { return this.muted; }

  subscribe = (listener: (muted: boolean) => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  setMuted(muted: boolean): void {
    this.muted = muted;
    try { localStorage.setItem(MUTED_KEY, muted ? '1' : '0'); } catch { /* ignore */ }
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.55, this.context.currentTime, 0.02);
    }
    for (const listener of this.listeners) listener(muted);
  }

  toggleMuted(): void { this.setMuted(!this.muted); }

  prime(): void {
    this.ensure();
  }

  play(sound: CinematicSound): boolean {
    if (this.muted) return false;
    const ctx = this.ensure();
    if (!ctx) return false;
    if (ctx.state !== 'running') {
      void ctx.resume();
      return false;
    }
    switch (sound) {
      case 'riser': this.riser(ctx); break;
      case 'impact': this.impact(ctx); break;
      case 'shimmer': this.shimmer(ctx); break;
      case 'whoosh': this.whoosh(ctx, 0.55); break;
      case 'success': this.success(ctx); break;
      case 'projectOpen': this.projectOpen(ctx); break;
      case 'projectClose': this.projectClose(ctx); break;
      case 'logout': this.logoutSound(ctx); break;
      case 'shutdown': this.shutdown(ctx); break;
      case 'error': this.error(ctx); break;
      case 'click': this.click(ctx); break;
    }
    return true;
  }

  private ensure(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.context) {
      const Ctor = window.AudioContext ?? (window as any).webkitAudioContext;
      if (!Ctor) return null;
      const ctx = new Ctor({ latencyHint: 'interactive' }) as AudioContext;
      this.context = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.55;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.3;
      this.master.connect(compressor).connect(ctx.destination);
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = this.makeImpulse(ctx, 2.4, 2.8);
      this.reverbSend = ctx.createGain();
      this.reverbSend.gain.value = 0.22;
      this.reverbSend.connect(this.reverb).connect(this.master);
      this.noise = this.makeNoise(ctx, 2);
      this.installUnlock();
      void ctx.resume();
    }
    return this.context;
  }

  private installUnlock(): void {
    if (this.unlockInstalled || typeof window === 'undefined') return;
    this.unlockInstalled = true;
    const unlock = () => {
      if (this.context?.state === 'suspended') void this.context.resume();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
  }

  private makeNoise(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      let last = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        last = last * 0.82 + white * 0.18;
        data[i] = last;
      }
    }
    return buffer;
  }

  private makeImpulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < length; i++) {
        const t = i / length;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (channel ? 0.85 : 1);
      }
    }
    return buffer;
  }

  private output(ctx: AudioContext, gain: number, pan = 0, reverb = 0.25): GainNode {
    const node = ctx.createGain();
    node.gain.value = gain;
    if (pan && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      node.connect(panner).connect(this.master!);
    } else {
      node.connect(this.master!);
    }
    if (reverb > 0 && this.reverbSend) {
      const send = ctx.createGain();
      send.gain.value = reverb;
      node.connect(send).connect(this.reverbSend);
    }
    return node;
  }

  private envelope(param: AudioParam, t0: number, attack: number, decay: number, peak: number): void {
    param.cancelScheduledValues(t0);
    param.setValueAtTime(0.0001, t0);
    param.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + attack);
    param.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }

  private tone(
    ctx: AudioContext,
    opts: {
      type?: OscillatorType; freq: number; endFreq?: number; duration: number;
      gain?: number; attack?: number; pan?: number; reverb?: number; detune?: number;
      filter?: { type: BiquadFilterType; freq: number; endFreq?: number; q?: number };
    },
  ): void {
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(opts.freq, t0);
    if (opts.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.endFreq), t0 + opts.duration);
    }
    if (opts.detune) osc.detune.value = opts.detune;
    const amp = this.output(ctx, 0, opts.pan ?? 0, opts.reverb ?? 0.18);
    this.envelope(amp.gain, t0, opts.attack ?? 0.01, opts.duration, opts.gain ?? 0.1);
    let tail: AudioNode = osc;
    if (opts.filter) {
      const filter = ctx.createBiquadFilter();
      filter.type = opts.filter.type;
      filter.frequency.setValueAtTime(opts.filter.freq, t0);
      if (opts.filter.endFreq !== undefined) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(30, opts.filter.endFreq), t0 + opts.duration);
      }
      filter.Q.value = opts.filter.q ?? 0.7;
      tail.connect(filter);
      tail = filter;
    }
    tail.connect(amp);
    osc.start(t0);
    osc.stop(t0 + (opts.attack ?? 0.01) + opts.duration + 0.05);
  }

  private noiseBurst(
    ctx: AudioContext,
    opts: {
      duration: number; gain?: number; type?: BiquadFilterType;
      freq: number; endFreq?: number; q?: number; attack?: number; pan?: number; reverb?: number;
    },
  ): void {
    if (!this.noise) return;
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = opts.type ?? 'bandpass';
    filter.frequency.setValueAtTime(opts.freq, t0);
    if (opts.endFreq !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFreq), t0 + opts.duration);
    }
    filter.Q.value = opts.q ?? 0.9;
    const amp = this.output(ctx, 0, opts.pan ?? 0, opts.reverb ?? 0.24);
    this.envelope(amp.gain, t0, opts.attack ?? 0.02, opts.duration, opts.gain ?? 0.1);
    src.connect(filter).connect(amp);
    src.start(t0);
    src.stop(t0 + (opts.attack ?? 0.02) + opts.duration + 0.05);
  }

  private riser(ctx: AudioContext): void {
    this.tone(ctx, {
      type: 'sawtooth', freq: 55, endFreq: 420, duration: 2.35, gain: 0.055, attack: 0.8,
      filter: { type: 'lowpass', freq: 180, endFreq: 4200, q: 2.2 }, reverb: 0.16,
    });
    this.noiseBurst(ctx, {
      duration: 2.15, gain: 0.055, type: 'highpass', freq: 180, endFreq: 5200, q: 0.8, attack: 1.4,
    });
    this.tone(ctx, { type: 'sine', freq: 110, endFreq: 220, duration: 2.2, gain: 0.025, attack: 1.2 });
  }

  private impact(ctx: AudioContext): void {
    this.tone(ctx, { type: 'sine', freq: 92, endFreq: 30, duration: 1.15, gain: 0.42, attack: 0.006, reverb: 0.4 });
    this.tone(ctx, { type: 'triangle', freq: 180, endFreq: 48, duration: 0.55, gain: 0.13, attack: 0.004, reverb: 0.3 });
    this.noiseBurst(ctx, {
      duration: 0.38, gain: 0.2, type: 'lowpass', freq: 1800, endFreq: 160, q: 0.6, attack: 0.004,
    });
    this.noiseBurst(ctx, { duration: 0.9, gain: 0.05, type: 'highpass', freq: 4200, q: 0.5, attack: 0.01 });
  }

  private shimmer(ctx: AudioContext): void {
    const notes = [659.25, 987.77, 1318.51, 1975.53];
    notes.forEach((freq, i) => {
      this.tone(ctx, {
        type: 'triangle', freq, duration: 1.9 - i * 0.18, gain: 0.035 - i * 0.004,
        attack: 0.12 + i * 0.04, pan: i % 2 ? 0.45 : -0.45, reverb: 0.55,
      });
    });
    this.noiseBurst(ctx, { duration: 1.6, gain: 0.02, type: 'highpass', freq: 6500, q: 0.4, attack: 0.25 });
  }

  private whoosh(ctx: AudioContext, duration: number): void {
    this.noiseBurst(ctx, {
      duration, gain: 0.13, type: 'bandpass', freq: 380, endFreq: 2900, q: 1.4,
      pan: -0.55, attack: 0.08,
    });
    this.noiseBurst(ctx, {
      duration: duration * 0.9, gain: 0.08, type: 'bandpass', freq: 3200, endFreq: 620, q: 1.1,
      pan: 0.5, attack: 0.06,
    });
    this.tone(ctx, { type: 'sine', freq: 160, endFreq: 55, duration, gain: 0.08, attack: 0.02 });
  }

  private success(ctx: AudioContext): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      this.tone(ctx, {
        type: 'triangle', freq, duration: 0.85 - i * 0.05, gain: 0.085,
        attack: 0.008, pan: i % 2 ? 0.25 : -0.25, reverb: 0.35,
      });
    });
    this.tone(ctx, { type: 'sine', freq: 2093, duration: 1.2, gain: 0.028, attack: 0.04, pan: 0.3, reverb: 0.6 });
  }

  private projectOpen(ctx: AudioContext): void {
    this.whoosh(ctx, 0.48);
    this.tone(ctx, { type: 'sine', freq: 140, endFreq: 42, duration: 0.75, gain: 0.22, attack: 0.004, reverb: 0.3 });
    [261.63, 392].forEach((freq, i) => {
      this.tone(ctx, {
        type: 'triangle', freq, duration: 0.7, gain: 0.04, attack: 0.03,
        pan: i ? 0.3 : -0.3, reverb: 0.4,
      });
    });
  }

  private projectClose(ctx: AudioContext): void {
    this.noiseBurst(ctx, {
      duration: 0.55, gain: 0.1, type: 'bandpass', freq: 2400, endFreq: 280, q: 1.1,
      pan: 0.4, attack: 0.02,
    });
    this.tone(ctx, { type: 'sine', freq: 120, endFreq: 38, duration: 0.8, gain: 0.18, attack: 0.004, reverb: 0.3 });
  }

  private logoutSound(ctx: AudioContext): void {
    this.tone(ctx, { type: 'triangle', freq: 392, endFreq: 196, duration: 1.3, gain: 0.06, attack: 0.05, reverb: 0.4 });
    this.noiseBurst(ctx, { duration: 0.8, gain: 0.04, type: 'highpass', freq: 3200, endFreq: 900, q: 0.5 });
  }

  private shutdown(ctx: AudioContext): void {
    [220, 164.81, 110].forEach((freq, i) => {
      this.tone(ctx, {
        type: 'sine', freq, endFreq: freq * 0.35, duration: 1.6, gain: 0.11 - i * 0.02,
        attack: 0.02 + i * 0.05, pan: i === 1 ? 0.2 : -0.2, reverb: 0.45,
      });
    });
    this.noiseBurst(ctx, { duration: 1.4, gain: 0.035, type: 'lowpass', freq: 1400, endFreq: 90, q: 0.6 });
  }

  private error(ctx: AudioContext): void {
    [130, 98].forEach((freq, i) => {
      this.tone(ctx, {
        type: 'square', freq, duration: 0.18, gain: 0.045, attack: 0.005,
        pan: i ? 0.2 : -0.2, reverb: 0.1,
      });
    });
  }

  private click(ctx: AudioContext): void {
    this.tone(ctx, { type: 'sine', freq: 1480, endFreq: 900, duration: 0.06, gain: 0.025, attack: 0.002, reverb: 0.05 });
  }
}

export const cinematicAudio = new CinematicAudio();
