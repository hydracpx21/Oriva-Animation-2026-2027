import type * as THREE from 'three';
import {
  engineSystems,
  type EngineSystemModule,
  type QualityTier,
  type SystemCapabilityMeta,
} from '../systems/SystemRegistry';

export interface SubsystemTiming {
  physicsMs: number;
  aiMs: number;
  scriptMs: number;
  visualScriptMs: number;
  animMs: number;
  simsMs: number;
  multiplayerMs: number;
  waterMs: number;
  proceduralAnimMs: number;
  destructionMs: number;
  vegetationMs: number;
  spatialAudioMs: number;
  streamingMs: number;
  giMs: number;
  renderMs: number;
}

export interface ProfilerMarker {
  label: string;
  timeMs: number;
  timestamp: number;
}

export interface ProfilerStats {
  avgMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  bottleneckKey: keyof SubsystemTiming | null;
  bottleneckMs: number;
  recommendedTier: Exclude<QualityTier, 'auto'>;
  advice: string;
}

export interface ProfilerSnapshot {
  fps: number;
  frameTimeMs: number;
  fixedSteps: number;
  drawCalls: number;
  triangles: number;
  points: number;
  lines: number;
  geometries: number;
  textures: number;
  programs: number;
  jsHeapMb: number | null;
  timings: SubsystemTiming;
  stats: ProfilerStats;
  history: number[];
  markers: ProfilerMarker[];
  paused: boolean;
  timestamp: number;
}

const HISTORY_LEN = 120;

const EMPTY_TIMINGS: SubsystemTiming = {
  physicsMs: 0,
  aiMs: 0,
  scriptMs: 0,
  visualScriptMs: 0,
  animMs: 0,
  simsMs: 0,
  multiplayerMs: 0,
  waterMs: 0,
  proceduralAnimMs: 0,
  destructionMs: 0,
  vegetationMs: 0,
  spatialAudioMs: 0,
  streamingMs: 0,
  giMs: 0,
  renderMs: 0,
};

const TIMING_LABELS: Record<keyof SubsystemTiming, string> = {
  physicsMs: 'Física',
  aiMs: 'IA de NPCs',
  scriptMs: 'PRISM Script',
  visualScriptMs: 'Visual Script',
  animMs: 'Animação',
  simsMs: 'Simulações',
  multiplayerMs: 'Multiplayer',
  waterMs: 'Água 3D',
  proceduralAnimMs: 'Anim. Procedural',
  destructionMs: 'Destruição',
  vegetationMs: 'Vegetação',
  spatialAudioMs: 'Áudio Espacial',
  streamingMs: 'World Streaming',
  giMs: 'Iluminação Global',
  renderMs: 'Render WebGL',
};

/**
 * Real-time CPU + GPU profiler reading actual WebGLRenderer.info counters,
 * high-resolution performance.now() timings across all 10+ subsystems,
 * percentile statistics (Avg/P95/P99/Max), adaptive PC/Android quality advisor,
 * pause/resume capture, event markers, and JSON/CSV export.
 */
export class EngineProfiler implements EngineSystemModule {
  readonly meta: SystemCapabilityMeta = {
    id: 'profiler',
    label: 'Profiling',
    category: 'diagnostics',
    version: '2.0.0',
    description: 'Métricas reais CPU/GPU por subsistema, P95/P99, consultor Android/PC e exportação JSON/CSV.',
    extensible: true,
  };

  enabled = true;
  private paused = false;
  private frameStart = 0;
  private emaFrameMs = 16.67;
  private emaFps = 60;
  private fixedSteps = 0;
  private timings: SubsystemTiming = { ...EMPTY_TIMINGS };
  private drawCalls = 0;
  private triangles = 0;
  private points = 0;
  private lines = 0;
  private geometries = 0;
  private textures = 0;
  private programs = 0;
  private history: number[] = [];
  private markers: ProfilerMarker[] = [];
  private listeners = new Set<(snap: ProfilerSnapshot) => void>();
  private lastNotify = 0;

  constructor() {
    engineSystems.register(this);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    const snap = this.getSnapshot();
    for (const fn of this.listeners) fn(snap);
  }

  isPaused(): boolean {
    return this.paused;
  }

  clear(): void {
    this.history = [];
    this.markers = [];
    this.timings = { ...EMPTY_TIMINGS };
    this.emaFrameMs = 0;
    const snap = this.getSnapshot();
    for (const fn of this.listeners) fn(snap);
  }

  mark(label: string): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.markers.unshift({
      label: String(label || 'mark').slice(0, 48),
      timeMs: Math.round(Math.max(0, now - this.frameStart) * 100) / 100,
      timestamp: Date.now(),
    });
    if (this.markers.length > 24) this.markers.length = 24;
  }

  beginFrame(): void {
    if (this.paused || !this.enabled) return;
    this.frameStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.fixedSteps = 0;
    this.timings = { ...EMPTY_TIMINGS };
  }

  addTiming(key: keyof SubsystemTiming, deltaMs: number): void {
    if (this.paused || !this.enabled) return;
    this.timings[key] += Math.max(0, deltaMs);
  }

  incrementFixedSteps(): void {
    if (this.paused || !this.enabled) return;
    this.fixedSteps += 1;
  }

  captureRenderer(renderer?: THREE.WebGLRenderer | null): void {
    if (!renderer || this.paused || !this.enabled) return;
    const info = renderer.info;
    this.drawCalls = info.render.calls;
    this.triangles = info.render.triangles;
    this.points = info.render.points;
    this.lines = info.render.lines;
    this.geometries = info.memory.geometries;
    this.textures = info.memory.textures;
    this.programs = info.programs?.length ?? 0;
  }

  endFrame(frameIntervalSec?: number): void {
    if (this.paused || !this.enabled) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const cpuMs = Math.max(0.05, now - this.frameStart);
    this.emaFrameMs = this.emaFrameMs > 0 ? this.emaFrameMs * 0.85 + cpuMs * 0.15 : cpuMs;

    if (frameIntervalSec && frameIntervalSec > 0) {
      const instFps = Math.min(240, 1 / frameIntervalSec);
      this.emaFps = this.emaFps * 0.88 + instFps * 0.12;
    }

    this.history.push(Number(cpuMs.toFixed(2)));
    if (this.history.length > HISTORY_LEN) {
      this.history.shift();
    }

    if (now - this.lastNotify >= 180) {
      this.lastNotify = now;
      const snap = this.getSnapshot();
      for (const fn of this.listeners) fn(snap);
    }
  }

  computeStats(): ProfilerStats {
    const arr = this.history.length ? [...this.history].sort((a, b) => a - b) : [0];
    const sum = arr.reduce((a, b) => a + b, 0);
    const avgMs = Math.round((sum / arr.length) * 100) / 100;
    const p95Ms = arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.95))] ?? 0;
    const p99Ms = arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.99))] ?? 0;
    const maxMs = arr[arr.length - 1] ?? 0;

    let bottleneckKey: keyof SubsystemTiming | null = null;
    let bottleneckMs = 0;
    (Object.keys(this.timings) as Array<keyof SubsystemTiming>).forEach((k) => {
      if (this.timings[k] > bottleneckMs) {
        bottleneckMs = this.timings[k];
        bottleneckKey = k;
      }
    });

    let recommendedTier: Exclude<QualityTier, 'auto'> = 'pc-ultra';
    let advice = 'Desempenho excelente. Margem livre para densidade e efeitos máximos.';
    if (p95Ms > 30 || this.drawCalls > 450 || this.triangles > 900_000) {
      recommendedTier = 'android-low';
      advice = 'Carga alta detectada. Reduza segmentos de água, vegetação e luzes de rebote (Android Low).';
    } else if (p95Ms > 18 || this.drawCalls > 260 || this.triangles > 450_000) {
      recommendedTier = 'android-mid';
      advice = 'Quadros próximos do limite de 60 FPS. Use perfil Android Mid para estabilizar.';
    } else if (p95Ms > 11 || this.drawCalls > 140) {
      recommendedTier = 'pc-balanced';
      advice = 'Boa estabilidade. Perfil PC Balanced recomendado para equilíbrio visual/CPU.';
    }
    if (bottleneckKey && bottleneckMs >= 4) {
      advice = `Gargalo principal: ${TIMING_LABELS[bottleneckKey]} (${bottleneckMs.toFixed(1)} ms). ${advice}`;
    }

    return {
      avgMs,
      p95Ms: Math.round(p95Ms * 100) / 100,
      p99Ms: Math.round(p99Ms * 100) / 100,
      maxMs: Math.round(maxMs * 100) / 100,
      bottleneckKey,
      bottleneckMs: Math.round(bottleneckMs * 100) / 100,
      recommendedTier,
      advice,
    };
  }

  getSnapshot(): ProfilerSnapshot {
    const mem = typeof performance !== 'undefined' ? (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory : null;
    const jsHeapMb =
      mem && typeof mem.usedJSHeapSize === 'number'
        ? Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10
        : null;

    const roundedTimings: SubsystemTiming = { ...EMPTY_TIMINGS };
    (Object.keys(this.timings) as Array<keyof SubsystemTiming>).forEach((k) => {
      roundedTimings[k] = Math.round(this.timings[k] * 100) / 100;
    });

    return {
      fps: Math.round(this.emaFps),
      frameTimeMs: Math.round(this.emaFrameMs * 100) / 100,
      fixedSteps: this.fixedSteps,
      drawCalls: this.drawCalls,
      triangles: this.triangles,
      points: this.points,
      lines: this.lines,
      geometries: this.geometries,
      textures: this.textures,
      programs: this.programs,
      jsHeapMb,
      timings: roundedTimings,
      stats: this.computeStats(),
      history: [...this.history],
      markers: [...this.markers],
      paused: this.paused,
      timestamp: Date.now(),
    };
  }

  exportJson(): string {
    return JSON.stringify(
      {
        engine: 'PRISM ENGINE',
        snapshot: this.getSnapshot(),
        systems: engineSystems.snapshotMetrics(),
      },
      null,
      2,
    );
  }

  exportCsv(): string {
    const snap = this.getSnapshot();
    const lines = [
      'metric,value',
      `fps,${snap.fps}`,
      `frameTimeMs,${snap.frameTimeMs}`,
      `avgMs,${snap.stats.avgMs}`,
      `p95Ms,${snap.stats.p95Ms}`,
      `p99Ms,${snap.stats.p99Ms}`,
      `maxMs,${snap.stats.maxMs}`,
      `drawCalls,${snap.drawCalls}`,
      `triangles,${snap.triangles}`,
      `geometries,${snap.geometries}`,
      `textures,${snap.textures}`,
      `jsHeapMb,${snap.jsHeapMb ?? ''}`,
    ];
    (Object.keys(snap.timings) as Array<keyof SubsystemTiming>).forEach((k) => {
      lines.push(`timing_${k},${snap.timings[k]}`);
    });
    return lines.join('\n');
  }

  reset(): void {
    this.clear();
  }

  getMetrics(): Record<string, number | string | boolean> {
    const s = this.computeStats();
    return {
      fps: Math.round(this.emaFps),
      avgMs: s.avgMs,
      p95Ms: s.p95Ms,
      drawCalls: this.drawCalls,
      triangles: this.triangles,
      paused: this.paused,
    };
  }

  subscribe(fn: (snap: ProfilerSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.getSnapshot());
    return () => {
      this.listeners.delete(fn);
    };
  }
}

export const engineProfiler = new EngineProfiler();
