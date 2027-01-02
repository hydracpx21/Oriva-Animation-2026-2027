/**
 * PRISM ENGINE — 3D Spatial Audio System (Web Audio API).
 * Real PannerNode (HRTF / equalpower), distance attenuation, directional cones,
 * Doppler pitch shifting, occlusion lowpass filtering, procedural ConvolverNode
 * impulse-response reverb (room/cave/hall/forest/canyon), synthesized ambient
 * presets (wind, water, fire, rain, engine, alarm, drone), and camera listener sync.
 */

import * as THREE from 'three';
import type { SpatialAudioEmitterConfig } from '../../types';
import {
  QUALITY_PROFILES,
  engineSystems,
  type EngineSystemModule,
  type QualityTier,
  type SystemCapabilityMeta,
} from '../systems/SystemRegistry';

export type ReverbPreset = 'none' | 'room' | 'cave' | 'hall' | 'forest' | 'canyon';

interface ActiveEmitterNode {
  config: SpatialAudioEmitterConfig;
  panner: PannerNode;
  occlusionFilter: BiquadFilterNode;
  gain: GainNode;
  reverbSend: GainNode;
  sources: AudioNode[];
  stopCallbacks: Array<() => void>;
  lastPos: THREE.Vector3;
}

export class SpatialAudioSystem implements EngineSystemModule {
  readonly meta: SystemCapabilityMeta = {
    id: 'spatialAudio',
    label: 'Áudio Espacial',
    category: 'audio',
    version: '1.0.0',
    description: 'Web Audio 3D HRTF, cones direcionais, Doppler, oclusão, reverb procedural e sintetizadores.',
    extensible: true,
  };

  enabled = true;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private reverbConvolver: ConvolverNode | null = null;
  private reverbWetGain: GainNode | null = null;
  private reverbPreset: ReverbPreset = 'room';
  private noiseBuffer: AudioBuffer | null = null;

  private configs: SpatialAudioEmitterConfig[] = [];
  private active = new Map<string, ActiveEmitterNode>();
  private maxEmitters = QUALITY_PROFILES['pc-balanced'].audioMaxEmitters;
  private qualityTier: Exclude<QualityTier, 'auto'> = 'pc-balanced';
  private masterVolume = 0.85;
  private listenerLastPos = new THREE.Vector3();
  private listenerInitialized = false;
  private listenerFwd = new THREE.Vector3(0, 0, -1);
  private listenerUp = new THREE.Vector3(0, 1, 0);
  private listenerPos = new THREE.Vector3();
  private listenerVel = new THREE.Vector3();
  private emitterVel = new THREE.Vector3();
  private toListener = new THREE.Vector3();
  private running = false;

  constructor() {
    engineSystems.register(this);
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;

      this.reverbConvolver = this.ctx.createConvolver();
      this.reverbWetGain = this.ctx.createGain();
      this.reverbWetGain.gain.value = 0.35;
      this.reverbConvolver.connect(this.reverbWetGain);
      this.reverbWetGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.buildReverbImpulse(this.reverbPreset);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private ensureNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Soft pink-ish filtered noise for natural wind/rain/fire/water
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.12) * 0.55;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  private buildReverbImpulse(preset: ReverbPreset): void {
    const ctx = this.ctx;
    const conv = this.reverbConvolver;
    if (!ctx || !conv) return;
    if (preset === 'none') {
      if (this.reverbWetGain) this.reverbWetGain.gain.value = 0;
      return;
    }
    const params: Record<Exclude<ReverbPreset, 'none'>, { dur: number; decay: number; wet: number }> = {
      room: { dur: 0.7, decay: 3.2, wet: 0.25 },
      hall: { dur: 2.1, decay: 2.2, wet: 0.42 },
      cave: { dur: 3.2, decay: 1.6, wet: 0.58 },
      forest: { dur: 1.1, decay: 4.1, wet: 0.22 },
      canyon: { dur: 3.8, decay: 1.3, wet: 0.5 },
    };
    const p = params[preset];
    const len = Math.max(128, Math.floor(ctx.sampleRate * p.dur));
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, p.decay);
        d[i] = (Math.random() * 2 - 1) * env * 0.45;
      }
    }
    conv.buffer = buf;
    if (this.reverbWetGain) this.reverbWetGain.gain.value = p.wet;
  }

  setReverbPreset(preset: ReverbPreset): void {
    this.reverbPreset = preset;
    this.buildReverbImpulse(preset);
  }

  getReverbPreset(): ReverbPreset {
    return this.reverbPreset;
  }

  setMasterVolume(vol: number): void {
    this.masterVolume = THREE.MathUtils.clamp(vol, 0, 1.5);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.03);
    }
  }

  getMasterVolume(): number {
    return this.masterVolume;
  }

  applyQualityTier(tier: Exclude<QualityTier, 'auto'>): void {
    this.qualityTier = tier;
    this.maxEmitters = QUALITY_PROFILES[tier].audioMaxEmitters;
    const panningModel: PanningModelType = tier === 'android-low' ? 'equalpower' : 'HRTF';
    for (const node of this.active.values()) {
      node.panner.panningModel = panningModel;
    }
    this.syncActiveNodes();
  }

  setEmitters(list: SpatialAudioEmitterConfig[]): void {
    this.configs = list;
    if (this.running) this.syncActiveNodes();
  }

  getEmitters(): SpatialAudioEmitterConfig[] {
    return this.configs;
  }

  start(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.running = true;
    this.syncActiveNodes();
  }

  stop(): void {
    this.running = false;
    for (const id of [...this.active.keys()]) {
      this.destroyEmitterNode(id);
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  /** Play a one-shot 3D positional synth ping (great for PRISM Script SFX & editor preview). */
  playOneShot(
    position: [number, number, number],
    frequency = 440,
    durationSec = 0.25,
    volume = 0.35,
  ): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const panner = ctx.createPanner();
    panner.panningModel = this.qualityTier === 'android-low' ? 'equalpower' : 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 2;
    panner.maxDistance = 60;
    panner.positionX.value = position[0];
    panner.positionY.value = position[1];
    panner.positionZ.value = position[2];

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(frequency, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(60, frequency * 0.65), ctx.currentTime + durationSec);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, ctx.currentTime);
    g.gain.linearRampToValueAtTime(Math.max(0.01, volume), ctx.currentTime + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0008, ctx.currentTime + durationSec);

    osc.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);
    osc.start();
    osc.stop(ctx.currentTime + durationSec + 0.02);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
      panner.disconnect();
    };
  }

  private syncActiveNodes(): void {
    if (!this.running || !this.enabled || !this.ctx || !this.masterGain) return;
    const wanted = new Set<string>();
    const activeList = this.configs.filter((c) => c.enabled && (c.synthPreset && c.synthPreset !== 'none'));
    const capped = activeList.slice(0, this.maxEmitters);

    for (const cfg of capped) {
      wanted.add(cfg.id);
      const existing = this.active.get(cfg.id);
      if (existing) {
        if (existing.config.synthPreset !== cfg.synthPreset) {
          this.destroyEmitterNode(cfg.id);
          this.createEmitterNode(cfg);
        } else {
          existing.config = cfg;
          this.applyNodeParams(existing);
        }
      } else {
        this.createEmitterNode(cfg);
      }
    }

    for (const id of [...this.active.keys()]) {
      if (!wanted.has(id)) this.destroyEmitterNode(id);
    }
  }

  private createEmitterNode(cfg: SpatialAudioEmitterConfig): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain || !this.reverbConvolver) return;

    const panner = ctx.createPanner();
    panner.panningModel =
      !cfg.spatialize || this.qualityTier === 'android-low' ? 'equalpower' : 'HRTF';
    const occlusionFilter = ctx.createBiquadFilter();
    occlusionFilter.type = 'lowpass';
    const gain = ctx.createGain();
    const reverbSend = ctx.createGain();

    occlusionFilter.connect(gain);
    gain.connect(panner);
    panner.connect(this.masterGain);
    panner.connect(reverbSend);
    reverbSend.connect(this.reverbConvolver);

    const sources: AudioNode[] = [];
    const stopCallbacks: Array<() => void> = [];
    this.buildSynthGraph(ctx, cfg.synthPreset ?? 'wind', occlusionFilter, sources, stopCallbacks);

    const node: ActiveEmitterNode = {
      config: cfg,
      panner,
      occlusionFilter,
      gain,
      reverbSend,
      sources,
      stopCallbacks,
      lastPos: new THREE.Vector3(cfg.position[0], cfg.position[1], cfg.position[2]),
    };
    this.applyNodeParams(node);
    this.active.set(cfg.id, node);
  }

  private buildSynthGraph(
    ctx: AudioContext,
    preset: NonNullable<SpatialAudioEmitterConfig['synthPreset']>,
    dest: AudioNode,
    sources: AudioNode[],
    stops: Array<() => void>,
  ): void {
    const noiseBuf = this.ensureNoiseBuffer(ctx);
    const makeNoise = (freq: number, q: number, type: BiquadFilterType, gVal: number) => {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;
      const flt = ctx.createBiquadFilter();
      flt.type = type;
      flt.frequency.value = freq;
      flt.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = gVal;
      src.connect(flt);
      flt.connect(g);
      g.connect(dest);
      src.start();
      sources.push(src, flt, g);
      stops.push(() => {
        try { src.stop(); } catch { /* ignore */ }
      });
      return { src, flt, g };
    };

    switch (preset) {
      case 'wind': {
        const { flt } = makeNoise(360, 2.4, 'bandpass', 0.48);
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.value = 0.19;
        lfoGain.gain.value = 180;
        lfo.connect(lfoGain);
        lfoGain.connect(flt.frequency);
        lfo.start();
        sources.push(lfo, lfoGain);
        stops.push(() => { try { lfo.stop(); } catch { /* ignore */ } });
        break;
      }
      case 'water': {
        const { flt } = makeNoise(850, 1.1, 'bandpass', 0.42);
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.value = 0.55;
        lfoGain.gain.value = 220;
        lfo.connect(lfoGain);
        lfoGain.connect(flt.frequency);
        lfo.start();
        sources.push(lfo, lfoGain);
        stops.push(() => { try { lfo.stop(); } catch { /* ignore */ } });
        break;
      }
      case 'fire': {
        makeNoise(220, 0.8, 'lowpass', 0.5);
        const crackle = makeNoise(2200, 3.2, 'bandpass', 0.14);
        const lfo = ctx.createOscillator();
        const lfoG = ctx.createGain();
        lfo.type = 'sawtooth';
        lfo.frequency.value = 6.2;
        lfoG.gain.value = 0.12;
        lfo.connect(lfoG);
        lfoG.connect(crackle.g.gain);
        lfo.start();
        sources.push(lfo, lfoG);
        stops.push(() => { try { lfo.stop(); } catch { /* ignore */ } });
        break;
      }
      case 'rain': {
        makeNoise(1800, 0.6, 'highpass', 0.25);
        makeNoise(600, 0.7, 'lowpass', 0.2);
        break;
      }
      case 'engine': {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
        osc1.frequency.value = 56;
        osc2.frequency.value = 112;
        const flt = ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.value = 280;
        const g = ctx.createGain();
        g.gain.value = 0.22;
        osc1.connect(flt);
        osc2.connect(flt);
        flt.connect(g);
        g.connect(dest);
        osc1.start();
        osc2.start();
        sources.push(osc1, osc2, flt, g);
        stops.push(() => {
          try { osc1.stop(); osc2.stop(); } catch { /* ignore */ }
        });
        break;
      }
      case 'alarm': {
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.value = 680;
        const lfo = ctx.createOscillator();
        const lfoG = ctx.createGain();
        lfo.frequency.value = 1.6;
        lfoG.gain.value = 220;
        lfo.connect(lfoG);
        lfoG.connect(osc.frequency);
        const flt = ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.value = 1600;
        const g = ctx.createGain();
        g.gain.value = 0.14;
        osc.connect(flt);
        flt.connect(g);
        g.connect(dest);
        osc.start();
        lfo.start();
        sources.push(osc, lfo, lfoG, flt, g);
        stops.push(() => {
          try { osc.stop(); lfo.stop(); } catch { /* ignore */ }
        });
        break;
      }
      case 'drone':
      default: {
        const osc = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        osc.type = 'sine';
        osc2.type = 'triangle';
        osc.frequency.value = 73.4;
        osc2.frequency.value = 110.0;
        const flt = ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.value = 340;
        const g = ctx.createGain();
        g.gain.value = 0.24;
        osc.connect(flt);
        osc2.connect(flt);
        flt.connect(g);
        g.connect(dest);
        osc.start();
        osc2.start();
        sources.push(osc, osc2, flt, g);
        stops.push(() => {
          try { osc.stop(); osc2.stop(); } catch { /* ignore */ }
        });
        break;
      }
    }
  }

  private applyNodeParams(node: ActiveEmitterNode): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const cfg = node.config;
    const now = ctx.currentTime;
    node.panner.distanceModel = cfg.distanceModel;
    node.panner.refDistance = Math.max(0.2, cfg.refDistance);
    node.panner.maxDistance = Math.max(cfg.refDistance + 1, cfg.maxDistance);
    node.panner.rolloffFactor = Math.max(0, cfg.rolloffFactor);
    node.panner.coneInnerAngle = THREE.MathUtils.clamp(cfg.coneInnerDeg, 0, 360);
    node.panner.coneOuterAngle = THREE.MathUtils.clamp(cfg.coneOuterDeg, 0, 360);
    node.panner.coneOuterGain = THREE.MathUtils.clamp(cfg.coneOuterGain, 0, 1);

    const occ = THREE.MathUtils.clamp(cfg.occlusion, 0, 1);
    const cutoff = THREE.MathUtils.lerp(18000, 420, occ);
    node.occlusionFilter.frequency.setTargetAtTime(cutoff, now, 0.04);
    node.gain.gain.setTargetAtTime(THREE.MathUtils.clamp(cfg.volume, 0, 2), now, 0.04);
    node.reverbSend.gain.setTargetAtTime(THREE.MathUtils.clamp(cfg.reverbSend, 0, 1.2), now, 0.05);
  }

  private destroyEmitterNode(id: string): void {
    const node = this.active.get(id);
    if (!node) return;
    for (const stop of node.stopCallbacks) stop();
    for (const s of node.sources) {
      try { s.disconnect(); } catch { /* ignore */ }
    }
    try {
      node.occlusionFilter.disconnect();
      node.gain.disconnect();
      node.reverbSend.disconnect();
      node.panner.disconnect();
    } catch { /* ignore */ }
    this.active.delete(id);
  }

  /** Sync Web Audio listener transform with the active camera and update emitter positions + Doppler. */
  update(
    camera: THREE.Camera,
    dt: number,
    resolveObject?: (id: string) => THREE.Object3D | null | undefined,
  ): void {
    if (!this.running || !this.enabled || !this.ctx) return;
    const step = Math.max(0.004, Math.min(0.1, dt));
    const ctx = this.ctx;
    const listener = ctx.listener;
    const now = ctx.currentTime;

    camera.getWorldPosition(this.listenerPos);
    camera.getWorldDirection(this.listenerFwd);
    this.listenerUp.set(0, 1, 0).applyQuaternion(camera.quaternion);

    if (!this.listenerInitialized) {
      this.listenerLastPos.copy(this.listenerPos);
      this.listenerInitialized = true;
    }
    this.listenerVel.subVectors(this.listenerPos, this.listenerLastPos).divideScalar(step);
    this.listenerLastPos.copy(this.listenerPos);

    if ('positionX' in listener) {
      listener.positionX.setTargetAtTime(this.listenerPos.x, now, 0.02);
      listener.positionY.setTargetAtTime(this.listenerPos.y, now, 0.02);
      listener.positionZ.setTargetAtTime(this.listenerPos.z, now, 0.02);
      listener.forwardX.setTargetAtTime(this.listenerFwd.x, now, 0.02);
      listener.forwardY.setTargetAtTime(this.listenerFwd.y, now, 0.02);
      listener.forwardZ.setTargetAtTime(this.listenerFwd.z, now, 0.02);
      listener.upX.setTargetAtTime(this.listenerUp.x, now, 0.02);
      listener.upY.setTargetAtTime(this.listenerUp.y, now, 0.02);
      listener.upZ.setTargetAtTime(this.listenerUp.z, now, 0.02);
    }

    const speedOfSound = 343;
    for (const node of this.active.values()) {
      const cfg = node.config;
      let px = cfg.position[0];
      let py = cfg.position[1];
      let pz = cfg.position[2];

      if (cfg.objectId && resolveObject) {
        const obj = resolveObject(cfg.objectId);
        if (obj) {
          obj.getWorldPosition(this.emitterVel);
          px = this.emitterVel.x;
          py = this.emitterVel.y;
          pz = this.emitterVel.z;
        }
      }

      this.emitterVel.set(px - node.lastPos.x, py - node.lastPos.y, pz - node.lastPos.z).divideScalar(step);
      node.lastPos.set(px, py, pz);

      node.panner.positionX.setTargetAtTime(px, now, 0.025);
      node.panner.positionY.setTargetAtTime(py, now, 0.025);
      node.panner.positionZ.setTargetAtTime(pz, now, 0.025);

      // Subtle Doppler shift for moving emitters / listener
      if (cfg.dopplerFactor > 0.01) {
        this.toListener.set(this.listenerPos.x - px, this.listenerPos.y - py, this.listenerPos.z - pz);
        const dist = this.toListener.length();
        if (dist > 0.05) {
          this.toListener.divideScalar(dist);
          const relSpeed =
            this.emitterVel.dot(this.toListener) - this.listenerVel.dot(this.toListener);
          const doppler = THREE.MathUtils.clamp(
            1 + (relSpeed / speedOfSound) * cfg.dopplerFactor,
            0.55,
            1.65,
          );
          const rate = THREE.MathUtils.clamp(cfg.pitch * doppler, 0.4, 2.5);
          for (const src of node.sources) {
            if (src instanceof AudioBufferSourceNode) {
              src.playbackRate.setTargetAtTime(rate, now, 0.04);
            }
          }
        }
      }
    }
  }

  reset(): void {
    this.stop();
    this.listenerInitialized = false;
  }

  dispose(): void {
    this.stop();
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.masterGain = null;
    this.reverbConvolver = null;
    this.reverbWetGain = null;
    this.noiseBuffer = null;
  }

  getMetrics(): Record<string, number | string | boolean> {
    return {
      tier: this.qualityTier,
      running: this.running,
      emitters: this.configs.length,
      activeVoices: this.active.size,
      maxVoices: this.maxEmitters,
      reverb: this.reverbPreset,
      sampleRate: this.ctx?.sampleRate ?? 0,
    };
  }
}

export const spatialAudioSystem = new SpatialAudioSystem();
