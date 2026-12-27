import { engineEvents } from './EventBus';
import { engineProfiler, type SubsystemTiming } from './Profiler';

export interface EngineSubsystem {
  id: string;
  order: number;
  enabled: boolean;
  timingKey?: keyof SubsystemTiming;
  onAwake?: () => void;
  onStart?: () => void;
  onFixedUpdate?: (fixedDt: number) => void;
  onUpdate?: (dt: number) => void;
  onLateUpdate?: (dt: number) => void;
  onDestroy?: () => void;
}

/**
 * Modular Engine Core implementing Unity-style lifecycle stages:
 * Awake -> Start -> FixedUpdate (1/60s deterministic accumulator) -> Update -> LateUpdate -> Destroy
 */
export class EngineCore {
  private subsystems: EngineSubsystem[] = [];
  private started = false;
  private accumulator = 0;
  readonly fixedStep = 1 / 60;
  readonly maxFixedStepsPerFrame = 5;

  registerSubsystem(sys: EngineSubsystem): () => void {
    this.subsystems = this.subsystems.filter((s) => s.id !== sys.id);
    this.subsystems.push(sys);
    this.subsystems.sort((a, b) => a.order - b.order);
    return () => {
      this.unregisterSubsystem(sys.id);
    };
  }

  unregisterSubsystem(id: string): void {
    const target = this.subsystems.find((s) => s.id === id);
    if (target?.onDestroy) {
      try { target.onDestroy(); } catch { /* noop */ }
    }
    this.subsystems = this.subsystems.filter((s) => s.id !== id);
  }

  getSubsystems(): EngineSubsystem[] {
    return [...this.subsystems];
  }

  startSession(projectId: string): void {
    this.accumulator = 0;
    this.started = true;
    engineEvents.emit('scene:awake', { projectId });
    for (const s of this.subsystems) {
      if (s.enabled && s.onAwake) s.onAwake();
    }
    for (const s of this.subsystems) {
      if (s.enabled && s.onStart) s.onStart();
    }
    engineEvents.emit('scene:start', { projectId });
  }

  stopSession(projectId: string): void {
    if (!this.started) return;
    this.started = false;
    this.accumulator = 0;
    for (const s of [...this.subsystems].reverse()) {
      if (s.onDestroy) s.onDestroy();
    }
    engineEvents.emit('scene:stop', { projectId });
  }

  stepFrame(rawDt: number): void {
    const dt = Math.max(0.0001, Math.min(0.1, rawDt));
    const timed = (sys: EngineSubsystem, fn?: () => void) => {
      if (!fn) return;
      const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
      fn();
      if (sys.timingKey && t0 > 0) {
        engineProfiler.addTiming(sys.timingKey, performance.now() - t0);
      }
    };

    // 1. FixedUpdate deterministic physics / simulation steps
    this.accumulator = Math.min(this.accumulator + dt, this.fixedStep * this.maxFixedStepsPerFrame);
    while (this.accumulator >= this.fixedStep) {
      engineProfiler.incrementFixedSteps();
      for (const s of this.subsystems) {
        if (!s.enabled || !s.onFixedUpdate) continue;
        timed(s, () => s.onFixedUpdate!(this.fixedStep));
      }
      this.accumulator -= this.fixedStep;
    }

    // 2. Variable-step Update (AI, Visual Scripting Blueprints, Animation)
    for (const s of this.subsystems) {
      if (!s.enabled || !s.onUpdate) continue;
      timed(s, () => s.onUpdate!(dt));
    }

    // 3. LateUpdate (camera tracking, IK, cleanup)
    for (const s of this.subsystems) {
      if (!s.enabled || !s.onLateUpdate) continue;
      timed(s, () => s.onLateUpdate!(dt));
    }
  }
}
