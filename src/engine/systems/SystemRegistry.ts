/**
 * PRISM ENGINE — Extensible Modular System Registry.
 * Allows registering, configuring, enabling/disabling, profiling, and scaling
 * any engine subsystem (built-in or future plugins) across PC and Android targets.
 */

export type QualityTier = 'auto' | 'android-low' | 'android-mid' | 'pc-balanced' | 'pc-ultra';

export type EngineSystemId =
  | 'ai'
  | 'multiplayer'
  | 'water'
  | 'proceduralAnim'
  | 'destruction'
  | 'vegetation'
  | 'spatialAudio'
  | 'worldStreaming'
  | 'globalIllumination'
  | 'profiler'
  | (string & {});

export interface SystemCapabilityMeta {
  id: EngineSystemId;
  label: string;
  category: 'gameplay' | 'network' | 'world' | 'rendering' | 'audio' | 'animation' | 'physics' | 'diagnostics';
  version: string;
  description: string;
  extensible: boolean;
}

export interface EngineSystemModule {
  meta: SystemCapabilityMeta;
  enabled: boolean;
  getMetrics(): Record<string, number | string | boolean>;
  applyQualityTier?(tier: Exclude<QualityTier, 'auto'>): void;
  step?(dt: number): void;
  reset?(): void;
  dispose?(): void;
}

export interface QualityProfileBudgets {
  tier: Exclude<QualityTier, 'auto'>;
  waterSegments: number;
  vegetationDensityScale: number;
  vegetationDrawDistance: number;
  giProbeCountPerAxis: number;
  giMaxBounceLights: number;
  destructionMaxDebris: number;
  streamingActiveRadius: number;
  streamingLoadsPerFrame: number;
  audioMaxEmitters: number;
  aiMaxUpdatesPerFrame: number;
  targetFps: number;
  meshLodEnabled: boolean;
  meshLodBias: number;
  particleDensityScale: number;
  aaMode: 'off' | 'fxaa' | 'smaa';
  ssaoEnabled: boolean;
  transmissionEnabled: boolean;
  shadowUpdateInterval: number;
}

export const QUALITY_PROFILES: Record<Exclude<QualityTier, 'auto'>, QualityProfileBudgets> = {
  'android-low': {
    tier: 'android-low',
    waterSegments: 28,
    vegetationDensityScale: 0.35,
    vegetationDrawDistance: 55,
    giProbeCountPerAxis: 2,
    giMaxBounceLights: 1,
    destructionMaxDebris: 48,
    streamingActiveRadius: 2,
    streamingLoadsPerFrame: 1,
    audioMaxEmitters: 12,
    aiMaxUpdatesPerFrame: 16,
    targetFps: 30,
    meshLodEnabled: true,
    meshLodBias: 0.6,
    particleDensityScale: 0.4,
    aaMode: 'off',
    ssaoEnabled: false,
    transmissionEnabled: false,
    shadowUpdateInterval: 3,
  },
  'android-mid': {
    tier: 'android-mid',
    waterSegments: 44,
    vegetationDensityScale: 0.6,
    vegetationDrawDistance: 85,
    giProbeCountPerAxis: 3,
    giMaxBounceLights: 2,
    destructionMaxDebris: 96,
    streamingActiveRadius: 3,
    streamingLoadsPerFrame: 2,
    audioMaxEmitters: 24,
    aiMaxUpdatesPerFrame: 32,
    targetFps: 60,
    meshLodEnabled: true,
    meshLodBias: 0.82,
    particleDensityScale: 0.7,
    aaMode: 'fxaa',
    ssaoEnabled: false,
    transmissionEnabled: false,
    shadowUpdateInterval: 2,
  },
  'pc-balanced': {
    tier: 'pc-balanced',
    waterSegments: 72,
    vegetationDensityScale: 1.0,
    vegetationDrawDistance: 140,
    giProbeCountPerAxis: 4,
    giMaxBounceLights: 4,
    destructionMaxDebris: 220,
    streamingActiveRadius: 4,
    streamingLoadsPerFrame: 4,
    audioMaxEmitters: 48,
    aiMaxUpdatesPerFrame: 64,
    targetFps: 60,
    meshLodEnabled: true,
    meshLodBias: 1.0,
    particleDensityScale: 1.0,
    aaMode: 'fxaa',
    ssaoEnabled: true,
    transmissionEnabled: true,
    shadowUpdateInterval: 1,
  },
  'pc-ultra': {
    tier: 'pc-ultra',
    waterSegments: 112,
    vegetationDensityScale: 1.6,
    vegetationDrawDistance: 240,
    giProbeCountPerAxis: 6,
    giMaxBounceLights: 8,
    destructionMaxDebris: 500,
    streamingActiveRadius: 6,
    streamingLoadsPerFrame: 8,
    audioMaxEmitters: 96,
    aiMaxUpdatesPerFrame: 160,
    targetFps: 120,
    meshLodEnabled: true,
    meshLodBias: 1.35,
    particleDensityScale: 1.35,
    aaMode: 'smaa',
    ssaoEnabled: true,
    transmissionEnabled: true,
    shadowUpdateInterval: 1,
  },
};

export function profileIdToQualityTier(profile: string): QualityTier {
  switch (profile) {
    case 'ultra-low':
      return 'android-low';
    case 'eco':
      return 'android-mid';
    case 'balanced':
      return 'pc-balanced';
    case 'quality':
      return 'pc-ultra';
    case 'auto':
    default:
      return 'auto';
  }
}

export function detectOptimalQualityTier(): Exclude<QualityTier, 'auto'> {
  if (typeof navigator === 'undefined') return 'pc-balanced';
  const ua = navigator.userAgent || '';
  const isAndroidOrMobile = /Android|iPhone|iPad|Mobile/i.test(ua);
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory || (isAndroidOrMobile ? 4 : 8);
  if (isAndroidOrMobile) {
    return mem <= 3 || cores <= 4 ? 'android-low' : 'android-mid';
  }
  return mem >= 8 && cores >= 8 ? 'pc-ultra' : 'pc-balanced';
}

export class EngineSystemRegistry {
  private modules = new Map<string, EngineSystemModule>();
  private qualityTier: QualityTier = 'auto';
  private listeners = new Set<() => void>();

  register(mod: EngineSystemModule): () => void {
    this.modules.set(mod.meta.id, mod);
    const effective = this.getEffectiveQualityTier();
    mod.applyQualityTier?.(effective);
    this.notify();
    return () => this.unregister(mod.meta.id);
  }

  unregister(id: string): void {
    const existing = this.modules.get(id);
    if (existing) {
      existing.dispose?.();
      this.modules.delete(id);
      this.notify();
    }
  }

  get<T extends EngineSystemModule = EngineSystemModule>(id: EngineSystemId): T | undefined {
    return this.modules.get(id) as T | undefined;
  }

  getAll(): EngineSystemModule[] {
    return Array.from(this.modules.values());
  }

  setEnabled(id: EngineSystemId, enabled: boolean): void {
    const mod = this.modules.get(id);
    if (!mod) return;
    mod.enabled = enabled;
    this.notify();
  }

  getQualityTier(): QualityTier {
    return this.qualityTier;
  }

  getEffectiveQualityTier(): Exclude<QualityTier, 'auto'> {
    return this.qualityTier === 'auto' ? detectOptimalQualityTier() : this.qualityTier;
  }

  getBudgets(): QualityProfileBudgets {
    return QUALITY_PROFILES[this.getEffectiveQualityTier()];
  }

  setQualityTier(tier: QualityTier): void {
    this.qualityTier = tier;
    const eff = this.getEffectiveQualityTier();
    for (const mod of this.modules.values()) {
      mod.applyQualityTier?.(eff);
    }
    this.notify();
  }

  stepAll(dt: number): void {
    for (const mod of this.modules.values()) {
      if (mod.enabled && mod.step) mod.step(dt);
    }
  }

  resetAll(): void {
    for (const mod of this.modules.values()) {
      mod.reset?.();
    }
    this.notify();
  }

  snapshotMetrics(): Array<{ meta: SystemCapabilityMeta; enabled: boolean; metrics: Record<string, number | string | boolean> }> {
    return this.getAll().map((m) => ({
      meta: m.meta,
      enabled: m.enabled,
      metrics: m.getMetrics(),
    }));
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }
}

export const engineSystems = new EngineSystemRegistry();
