import type * as THREE from 'three';

export interface SubsystemTiming {
  physicsMs: number;
  aiMs: number;
  scriptMs: number;
  visualScriptMs: number;
  animMs: number;
  simsMs: number;
  renderMs: number;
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
  history: number[];
  timestamp: number;
}

const HISTORY_LEN = 60;

/**
 * Real-time CPU + GPU profiler reading actual WebGLRenderer.info counters,
 * high-resolution performance.now() timings per subsystem, and JS heap telemetry.
 */
export class EngineProfiler {
  private frameStart = 0;
  private emaFrameMs = 16.67;
  private emaFps = 60;
  private fixedSteps = 0;
  private timings: SubsystemTiming = {
    physicsMs: 0,
    aiMs: 0,
    scriptMs: 0,
    visualScriptMs: 0,
    animMs: 0,
    simsMs: 0,
    renderMs: 0,
  };
  private drawCalls = 0;
  private triangles = 0;
  private points = 0;
  private lines = 0;
  private geometries = 0;
  private textures = 0;
  private programs = 0;
  private history: number[] = [];
  private listeners = new Set<(snap: ProfilerSnapshot) => void>();
  private lastNotify = 0;

  beginFrame(): void {
    this.frameStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.fixedSteps = 0;
    this.timings.physicsMs = 0;
    this.timings.aiMs = 0;
    this.timings.scriptMs = 0;
    this.timings.visualScriptMs = 0;
    this.timings.animMs = 0;
    this.timings.simsMs = 0;
    this.timings.renderMs = 0;
  }

  addTiming(key: keyof SubsystemTiming, deltaMs: number): void {
    this.timings[key] += Math.max(0, deltaMs);
  }

  incrementFixedSteps(): void {
    this.fixedSteps += 1;
  }

  captureRenderer(renderer?: THREE.WebGLRenderer | null): void {
    if (!renderer) return;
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
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const cpuMs = Math.max(0.05, now - this.frameStart);
    this.emaFrameMs = this.emaFrameMs * 0.85 + cpuMs * 0.15;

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

  getSnapshot(): ProfilerSnapshot {
    const mem = (typeof performance !== 'undefined' ? (performance as any).memory : null);
    const jsHeapMb = mem && typeof mem.usedJSHeapSize === 'number'
      ? Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10
      : null;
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
      timings: {
        physicsMs: Math.round(this.timings.physicsMs * 100) / 100,
        aiMs: Math.round(this.timings.aiMs * 100) / 100,
        scriptMs: Math.round(this.timings.scriptMs * 100) / 100,
        visualScriptMs: Math.round(this.timings.visualScriptMs * 100) / 100,
        animMs: Math.round(this.timings.animMs * 100) / 100,
        simsMs: Math.round(this.timings.simsMs * 100) / 100,
        renderMs: Math.round(this.timings.renderMs * 100) / 100,
      },
      history: [...this.history],
      timestamp: Date.now(),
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
