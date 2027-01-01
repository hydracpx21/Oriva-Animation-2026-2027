import type * as THREE from 'three';
import { isMobileDevice } from '../../lib/uiMode';
import { assetManager } from './AssetManager';

export type PerformanceProfileId =
  | 'auto'
  | 'ultra-low'
  | 'eco'
  | 'balanced'
  | 'quality'
  | 'custom';

export type ConcretePerformanceProfileId = 'ultra-low' | 'eco' | 'balanced' | 'quality';
export type ReflectionProbeQuality = 'off' | 'low' | 'medium' | 'high';
export type DeviceClassId =
  | 'software'
  | 'mobile-low'
  | 'mobile-mid'
  | 'mobile-high'
  | 'desktop-low'
  | 'desktop-mid'
  | 'desktop-high';

export interface PerformancePrefs {
  profile: PerformanceProfileId;
  dynamicResolution: boolean;
  minResolutionScale: number;
  adaptiveTargetFps: 30 | 45 | 60;
  ramBudgetMb: number;
  vramBudgetMb: number;
  autoMemoryCleanup: boolean;
  cleanupIntervalSec: number;
  textureStreaming: boolean;
  generateMipmaps: boolean;
  lazyResourceLoading: boolean;
  distanceCullingEnabled: boolean;
  maxDrawDistance: number;
  meshLodEnabled: boolean;
  lodBias: number;
  particleDensityScale: number;
  transmissionEnabled: boolean;
  skipOffscreenSims: boolean;
  reflectionProbeQuality: ReflectionProbeQuality;
  disablePostMsaa: boolean;
  physicsThrottleOnLowFps: boolean;
}

export const DEFAULT_PERFORMANCE_PREFS: PerformancePrefs = {
  profile: 'auto',
  dynamicResolution: false,
  minResolutionScale: 0.65,
  adaptiveTargetFps: 60,
  ramBudgetMb: 768,
  vramBudgetMb: 512,
  autoMemoryCleanup: true,
  cleanupIntervalSec: 45,
  textureStreaming: true,
  generateMipmaps: true,
  lazyResourceLoading: true,
  distanceCullingEnabled: false,
  maxDrawDistance: 250,
  meshLodEnabled: true,
  lodBias: 1.0,
  particleDensityScale: 1.0,
  transmissionEnabled: true,
  skipOffscreenSims: true,
  reflectionProbeQuality: 'medium',
  disablePostMsaa: false,
  physicsThrottleOnLowFps: true,
};

export interface DeviceCapabilities {
  deviceClass: DeviceClassId;
  deviceClassLabel: string;
  isMobile: boolean;
  isSoftwareGl: boolean;
  isIntegratedGpu: boolean;
  cpuCores: number;
  ramGb: number | null;
  gpuRenderer: string;
  isWebGL2: boolean;
  maxTextureSize: number;
  maxAnisotropy: number;
  devicePixelRatio: number;
  saveData: boolean;
  effectiveConnection: string | null;
  recommendedProfile: ConcretePerformanceProfileId;
  recommendedLabel: string;
  reasons: string[];
}

export interface MemoryCleanupResult {
  freedRegistryAssets: number;
  freedTextures: number;
  freedShadowMaps: number;
  freedPostBuffers: boolean;
  freedReflectionProbe: boolean;
  timestamp: number;
}

export interface LivePerformanceSnapshot {
  fps: number;
  frameMs: number;
  dynamicResFactor: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  estimatedVramMb: number;
  registryEntries: number;
  ramUsedMb: number | null;
  ramLimitMb: number | null;
  culledMeshes: number;
  skippedSims: number;
  lastCleanup: MemoryCleanupResult | null;
  activeHost: 'editor' | 'game' | 'none';
}

export interface PerformanceHostBridge {
  kind: 'editor' | 'game';
  getSnapshot: () => Partial<LivePerformanceSnapshot>;
  cleanupMemory: () => MemoryCleanupResult;
}

const activeHosts = new Set<PerformanceHostBridge>();
let lastGlobalCleanup: MemoryCleanupResult | null = null;

export function registerPerformanceHost(host: PerformanceHostBridge): () => void {
  activeHosts.add(host);
  return () => {
    activeHosts.delete(host);
  };
}

export function getLastMemoryCleanup(): MemoryCleanupResult | null {
  return lastGlobalCleanup;
}

export function readJsHeapMb(): { usedMb: number | null; limitMb: number | null } {
  if (typeof performance === 'undefined') return { usedMb: null, limitMb: null };
  const mem = (performance as Performance & {
    memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
  }).memory;
  if (!mem || !Number.isFinite(mem.usedJSHeapSize)) {
    return { usedMb: null, limitMb: null };
  }
  return {
    usedMb: Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10,
    limitMb: Math.round(mem.jsHeapSizeLimit / (1024 * 1024)),
  };
}

export function estimateGpuMemoryMb(renderer?: THREE.WebGLRenderer | null): number {
  const assetStats = assetManager.getStats();
  if (!renderer) return assetStats.estimatedVramMb;
  const info = renderer.info;
  // Conservative baseline: geometry buffers (~0.18 MB avg) + texture buffers (~1.5 MB avg) + registry tracked bytes
  const fallbackEstimate = info.memory.geometries * 0.18 + info.memory.textures * 1.5;
  return Math.round(Math.max(assetStats.estimatedVramMb, fallbackEstimate) * 10) / 10;
}

export function getLivePerformanceSnapshot(): LivePerformanceSnapshot {
  const assetStats = assetManager.getStats();
  const heap = readJsHeapMb();
  let preferred: PerformanceHostBridge | null = null;
  for (const h of activeHosts) {
    preferred = h;
    if (h.kind === 'game') break;
  }
  const hostSnap = preferred?.getSnapshot() ?? {};
  return {
    fps: hostSnap.fps ?? 0,
    frameMs: hostSnap.frameMs ?? 0,
    dynamicResFactor: hostSnap.dynamicResFactor ?? 1,
    drawCalls: hostSnap.drawCalls ?? 0,
    triangles: hostSnap.triangles ?? 0,
    geometries: hostSnap.geometries ?? assetStats.byKind.geometry,
    textures: hostSnap.textures ?? assetStats.byKind.texture,
    estimatedVramMb: hostSnap.estimatedVramMb ?? assetStats.estimatedVramMb,
    registryEntries: assetStats.totalEntries,
    ramUsedMb: heap.usedMb,
    ramLimitMb: heap.limitMb,
    culledMeshes: hostSnap.culledMeshes ?? 0,
    skippedSims: hostSnap.skippedSims ?? 0,
    lastCleanup: hostSnap.lastCleanup ?? lastGlobalCleanup,
    activeHost: preferred?.kind ?? 'none',
  };
}

export function triggerGlobalMemoryCleanup(): MemoryCleanupResult {
  let total: MemoryCleanupResult = {
    freedRegistryAssets: 0,
    freedTextures: 0,
    freedShadowMaps: 0,
    freedPostBuffers: false,
    freedReflectionProbe: false,
    timestamp: Date.now(),
  };
  if (activeHosts.size > 0) {
    for (const h of activeHosts) {
      try {
        const res = h.cleanupMemory();
        total = {
          freedRegistryAssets: total.freedRegistryAssets + res.freedRegistryAssets,
          freedTextures: total.freedTextures + res.freedTextures,
          freedShadowMaps: total.freedShadowMaps + res.freedShadowMaps,
          freedPostBuffers: total.freedPostBuffers || res.freedPostBuffers,
          freedReflectionProbe: total.freedReflectionProbe || res.freedReflectionProbe,
          timestamp: Date.now(),
        };
      } catch {
        // ignore torn-down hosts
      }
    }
  } else {
    total.freedRegistryAssets = assetManager.pruneUnused();
  }
  lastGlobalCleanup = total;
  return total;
}

const PROFILE_LABELS: Record<ConcretePerformanceProfileId, string> = {
  'ultra-low': 'Ultra Leve',
  eco: 'Economia',
  balanced: 'Equilibrado',
  quality: 'Alta Qualidade',
};

const DEVICE_CLASS_LABELS: Record<DeviceClassId, string> = {
  software: 'Renderização por Software (CPU)',
  'mobile-low': 'Celular / Tablet de Entrada',
  'mobile-mid': 'Celular / Tablet Intermediário',
  'mobile-high': 'Celular / Tablet Potente',
  'desktop-low': 'PC / Notebook Básico',
  'desktop-mid': 'PC / Notebook Intermediário',
  'desktop-high': 'PC / Workstation com GPU Dedicada',
};

export interface PresetBundle {
  id: ConcretePerformanceProfileId;
  label: string;
  subtitle: string;
  performance: Omit<PerformancePrefs, 'profile'>;
  rendering: {
    rendererBackend: 'forward_plus' | 'mobile' | 'compatibility';
    gpuPowerPreference: 'default' | 'high-performance' | 'low-power';
    hardwareMsaa: 'off' | '2x' | '4x' | '8x';
    quality: 'rascunho' | 'boa' | 'final';
    maxDpr: number;
    resolutionScale: number;
    shadowsEnabled: boolean;
    shadowType: 'pcf_soft' | 'pcf' | 'basic';
    shadowMapSize: 512 | 1024 | 2048 | 4096;
    shadowAutoUpdate: boolean;
    shadowDistance: number;
    bloomEnabled: boolean;
    fxaaEnabled: boolean;
    aaMode: 'off' | 'fxaa' | 'smaa';
    ssaoEnabled: boolean;
    ssaoIntensity: number;
    frustumCulling: boolean;
    pauseWhenUnfocused: boolean;
    lowPowerMobileMode: boolean;
    targetFps: 0 | 30 | 60 | 90 | 120;
  };
  resources: {
    autoPruneOnSave: boolean;
    maxTextureSize: 512 | 1024 | 2048 | 4096;
    textureFilter: 'linear' | 'nearest';
    textureAnisotropy: 1 | 2 | 4 | 8 | 16;
  };
  physics: {
    substeps: number;
    fixedHz: number;
    maxContactPairs: number;
  };
}

export const PERFORMANCE_PRESETS: Record<ConcretePerformanceProfileId, PresetBundle> = {
  'ultra-low': {
    id: 'ultra-low',
    label: 'Ultra Leve',
    subtitle: 'Máxima economia para Android antigo e PCs fracos',
    performance: {
      dynamicResolution: true,
      minResolutionScale: 0.5,
      adaptiveTargetFps: 30,
      ramBudgetMb: 256,
      vramBudgetMb: 192,
      autoMemoryCleanup: true,
      cleanupIntervalSec: 20,
      textureStreaming: true,
      generateMipmaps: false,
      lazyResourceLoading: true,
      distanceCullingEnabled: true,
      maxDrawDistance: 90,
      meshLodEnabled: true,
      lodBias: 0.6,
      particleDensityScale: 0.4,
      transmissionEnabled: false,
      skipOffscreenSims: true,
      reflectionProbeQuality: 'off',
      disablePostMsaa: true,
      physicsThrottleOnLowFps: true,
    },
    rendering: {
      rendererBackend: 'compatibility',
      gpuPowerPreference: 'low-power',
      hardwareMsaa: 'off',
      quality: 'rascunho',
      maxDpr: 1.0,
      resolutionScale: 0.75,
      shadowsEnabled: false,
      shadowType: 'basic',
      shadowMapSize: 512,
      shadowAutoUpdate: false,
      shadowDistance: 20,
      bloomEnabled: false,
      fxaaEnabled: false,
      aaMode: 'off',
      ssaoEnabled: false,
      ssaoIntensity: 0.4,
      frustumCulling: true,
      pauseWhenUnfocused: true,
      lowPowerMobileMode: true,
      targetFps: 30,
    },
    resources: {
      autoPruneOnSave: true,
      maxTextureSize: 512,
      textureFilter: 'linear',
      textureAnisotropy: 1,
    },
    physics: {
      substeps: 1,
      fixedHz: 30,
      maxContactPairs: 96,
    },
  },
  eco: {
    id: 'eco',
    label: 'Economia',
    subtitle: 'Equilíbrio leve para notebooks e celulares médios',
    performance: {
      dynamicResolution: true,
      minResolutionScale: 0.65,
      adaptiveTargetFps: 45,
      ramBudgetMb: 512,
      vramBudgetMb: 320,
      autoMemoryCleanup: true,
      cleanupIntervalSec: 30,
      textureStreaming: true,
      generateMipmaps: true,
      lazyResourceLoading: true,
      distanceCullingEnabled: true,
      maxDrawDistance: 160,
      meshLodEnabled: true,
      lodBias: 0.82,
      particleDensityScale: 0.7,
      transmissionEnabled: false,
      skipOffscreenSims: true,
      reflectionProbeQuality: 'low',
      disablePostMsaa: true,
      physicsThrottleOnLowFps: true,
    },
    rendering: {
      rendererBackend: 'mobile',
      gpuPowerPreference: 'low-power',
      hardwareMsaa: 'off',
      quality: 'boa',
      maxDpr: 1.5,
      resolutionScale: 0.85,
      shadowsEnabled: true,
      shadowType: 'basic',
      shadowMapSize: 1024,
      shadowAutoUpdate: false,
      shadowDistance: 28,
      bloomEnabled: false,
      fxaaEnabled: true,
      aaMode: 'fxaa',
      ssaoEnabled: false,
      ssaoIntensity: 0.5,
      frustumCulling: true,
      pauseWhenUnfocused: true,
      lowPowerMobileMode: true,
      targetFps: 60,
    },
    resources: {
      autoPruneOnSave: true,
      maxTextureSize: 1024,
      textureFilter: 'linear',
      textureAnisotropy: 2,
    },
    physics: {
      substeps: 1,
      fixedHz: 50,
      maxContactPairs: 160,
    },
  },
  balanced: {
    id: 'balanced',
    label: 'Equilibrado',
    subtitle: 'Boa nitidez com controle inteligente de recursos',
    performance: {
      dynamicResolution: false,
      minResolutionScale: 0.75,
      adaptiveTargetFps: 60,
      ramBudgetMb: 768,
      vramBudgetMb: 512,
      autoMemoryCleanup: true,
      cleanupIntervalSec: 45,
      textureStreaming: true,
      generateMipmaps: true,
      lazyResourceLoading: true,
      distanceCullingEnabled: false,
      maxDrawDistance: 250,
      meshLodEnabled: true,
      lodBias: 1.0,
      particleDensityScale: 1.0,
      transmissionEnabled: true,
      skipOffscreenSims: true,
      reflectionProbeQuality: 'medium',
      disablePostMsaa: false,
      physicsThrottleOnLowFps: true,
    },
    rendering: {
      rendererBackend: 'forward_plus',
      gpuPowerPreference: 'default',
      hardwareMsaa: '2x',
      quality: 'boa',
      maxDpr: 2.0,
      resolutionScale: 1.0,
      shadowsEnabled: true,
      shadowType: 'pcf_soft',
      shadowMapSize: 2048,
      shadowAutoUpdate: true,
      shadowDistance: 40,
      bloomEnabled: true,
      fxaaEnabled: true,
      aaMode: 'fxaa',
      ssaoEnabled: true,
      ssaoIntensity: 0.55,
      frustumCulling: true,
      pauseWhenUnfocused: false,
      lowPowerMobileMode: true,
      targetFps: 60,
    },
    resources: {
      autoPruneOnSave: false,
      maxTextureSize: 2048,
      textureFilter: 'linear',
      textureAnisotropy: 4,
    },
    physics: {
      substeps: 2,
      fixedHz: 60,
      maxContactPairs: 256,
    },
  },
  quality: {
    id: 'quality',
    label: 'Alta Qualidade',
    subtitle: 'Máxima fidelidade visual para GPUs dedicadas',
    performance: {
      dynamicResolution: false,
      minResolutionScale: 0.9,
      adaptiveTargetFps: 60,
      ramBudgetMb: 1536,
      vramBudgetMb: 1536,
      autoMemoryCleanup: false,
      cleanupIntervalSec: 90,
      textureStreaming: false,
      generateMipmaps: true,
      lazyResourceLoading: false,
      distanceCullingEnabled: false,
      maxDrawDistance: 600,
      meshLodEnabled: true,
      lodBias: 1.35,
      particleDensityScale: 1.25,
      transmissionEnabled: true,
      skipOffscreenSims: false,
      reflectionProbeQuality: 'high',
      disablePostMsaa: false,
      physicsThrottleOnLowFps: false,
    },
    rendering: {
      rendererBackend: 'forward_plus',
      gpuPowerPreference: 'high-performance',
      hardwareMsaa: '4x',
      quality: 'final',
      maxDpr: 2.5,
      resolutionScale: 1.0,
      shadowsEnabled: true,
      shadowType: 'pcf_soft',
      shadowMapSize: 4096,
      shadowAutoUpdate: true,
      shadowDistance: 80,
      bloomEnabled: true,
      fxaaEnabled: true,
      aaMode: 'smaa',
      ssaoEnabled: true,
      ssaoIntensity: 0.72,
      frustumCulling: true,
      pauseWhenUnfocused: false,
      lowPowerMobileMode: false,
      targetFps: 0,
    },
    resources: {
      autoPruneOnSave: false,
      maxTextureSize: 4096,
      textureFilter: 'linear',
      textureAnisotropy: 8,
    },
    physics: {
      substeps: 3,
      fixedHz: 60,
      maxContactPairs: 512,
    },
  },
};

let cachedCapabilities: DeviceCapabilities | null = null;

export function detectDeviceCapabilities(forceRefresh = false): DeviceCapabilities {
  if (cachedCapabilities && !forceRefresh) return cachedCapabilities;

  const isMobile = isMobileDevice();
  const cpuCores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 2) : 4;
  const rawMem = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
    : undefined;
  const ramGb = typeof rawMem === 'number' && Number.isFinite(rawMem) ? rawMem : null;
  const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;

  const conn = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
    : undefined;
  const saveData = Boolean(conn?.saveData);
  const effectiveConnection = conn?.effectiveType ?? null;

  let gpuRenderer = 'Desconhecida';
  let isWebGL2 = false;
  let maxTextureSize = 2048;
  let maxAnisotropy = 1;
  let isSoftwareGl = false;

  if (typeof document !== 'undefined') {
    try {
      const c = document.createElement('canvas');
      const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | WebGL2RenderingContext | null;
      if (gl) {
        isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        gpuRenderer = dbg
          ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || gl.getParameter(gl.RENDERER))
          : String(gl.getParameter(gl.RENDERER));
        const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
        if (Number.isFinite(maxTex) && maxTex > 0) maxTextureSize = maxTex;
        const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
        if (aniso) {
          const val = Number(gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
          if (Number.isFinite(val) && val > 0) maxAnisotropy = val;
        }
        isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpuRenderer);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } else {
        isSoftwareGl = true;
      }
    } catch {
      isSoftwareGl = false;
    }
  }

  const isIntegratedGpu = /Intel|HD Graphics|UHD Graphics|Iris|Mali-4|Mali-T|Mali-G3|Mali-G5|Adreno \(TM\) [2345]|Adreno \(TM\) 61|PowerVR|Apple GPU|Radeon.*Vega|AMD Radeon\(TM\) Graphics|VideoCore/i.test(gpuRenderer);
  const isDedicatedGpu = /RTX|GTX|Radeon RX|Radeon Pro|Quadro|ARC A|GeForce|Titan/i.test(gpuRenderer) && !isIntegratedGpu;
  const isWeakMobileGpu = /Mali-4|Mali-T|Mali-G3|Mali-G5[12]|Adreno \(TM\) [2345]|Adreno \(TM\) 61[02568]|PowerVR|IMG|VideoCore/i.test(gpuRenderer);

  const reasons: string[] = [];
  let score = 0;

  if (cpuCores <= 2) { score -= 2; reasons.push(`CPU com ${cpuCores} núcleos (limitada para simulações pesadas).`); }
  else if (cpuCores <= 4) { score -= 1; reasons.push(`CPU com ${cpuCores} núcleos.`); }
  else if (cpuCores >= 8) { score += 1; reasons.push(`CPU com ${cpuCores} núcleos.`); }

  if (ramGb !== null) {
    if (ramGb <= 2) { score -= 3; reasons.push(`RAM reportada muito baixa (${ramGb} GB).`); }
    else if (ramGb <= 4) { score -= 1; reasons.push(`RAM limitada (${ramGb} GB).`); }
    else if (ramGb >= 8) { score += 1; reasons.push(`Boa folga de RAM (${ramGb} GB+).`); }
  }

  if (isSoftwareGl) {
    score = -10;
    reasons.push('GPU física não disponível; renderização rodando via CPU (software).');
  } else if (isWeakMobileGpu) {
    score -= 2;
    reasons.push('GPU mobile de entrada/intermediária detectada.');
  } else if (isDedicatedGpu) {
    score += 3;
    reasons.push('GPU dedicada detectada.');
  } else if (isIntegratedGpu) {
    score -= 1;
    reasons.push('GPU integrada/compartilhada detectada (divide RAM com o sistema).');
  }

  if (maxTextureSize <= 2048) { score -= 1; reasons.push(`Limite de textura da GPU reduzido (${maxTextureSize} px).`); }
  if (!isWebGL2) { score -= 1; reasons.push('Apenas WebGL 1.0 disponível.'); }
  if (isMobile) { score -= 1; reasons.push('Dispositivo móvel detectado (bateria e temperatura).'); }
  if (saveData) { score -= 1; reasons.push('Modo de economia de dados/recursos ativo no navegador.'); }

  let deviceClass: DeviceClassId;
  let recommendedProfile: ConcretePerformanceProfileId;

  if (isSoftwareGl) {
    deviceClass = 'software';
    recommendedProfile = 'ultra-low';
  } else if (isMobile) {
    if (score <= -3) { deviceClass = 'mobile-low'; recommendedProfile = 'ultra-low'; }
    else if (score <= -1) { deviceClass = 'mobile-mid'; recommendedProfile = 'eco'; }
    else { deviceClass = 'mobile-high'; recommendedProfile = 'balanced'; }
  } else {
    if (score <= -2) { deviceClass = 'desktop-low'; recommendedProfile = 'ultra-low'; }
    else if (score <= 0) { deviceClass = 'desktop-mid'; recommendedProfile = 'eco'; }
    else if (score >= 3 && isDedicatedGpu) { deviceClass = 'desktop-high'; recommendedProfile = 'quality'; }
    else { deviceClass = 'desktop-mid'; recommendedProfile = 'balanced'; }
  }

  if (reasons.length === 0) {
    reasons.push('Hardware equilibrado para renderização 3D padrão.');
  }

  cachedCapabilities = {
    deviceClass,
    deviceClassLabel: DEVICE_CLASS_LABELS[deviceClass],
    isMobile,
    isSoftwareGl,
    isIntegratedGpu,
    cpuCores,
    ramGb,
    gpuRenderer,
    isWebGL2,
    maxTextureSize,
    maxAnisotropy,
    devicePixelRatio: Math.round(dpr * 100) / 100,
    saveData,
    effectiveConnection,
    recommendedProfile,
    recommendedLabel: PROFILE_LABELS[recommendedProfile],
    reasons,
  };
  return cachedCapabilities;
}

export function resolveEffectiveProfile(prefs: PerformancePrefs): ConcretePerformanceProfileId {
  if (prefs.profile === 'auto') return detectDeviceCapabilities().recommendedProfile;
  if (prefs.profile === 'custom') return 'balanced';
  return prefs.profile;
}

export function resolveEffectivePerformancePrefs(prefs: PerformancePrefs): PerformancePrefs {
  if (prefs.profile !== 'auto') return prefs;
  const rec = detectDeviceCapabilities().recommendedProfile;
  return { ...PERFORMANCE_PRESETS[rec].performance, profile: 'auto' };
}

/**
 * Smooth dynamic resolution controller driven by EWMA frame times.
 * Drops resolution quickly under pressure and restores gradually when headroom returns.
 */
export class DynamicResolutionController {
  private ewmaMs = 16.6;
  private scale = 1.0;
  private lastAdjustAt = 0;

  reset() {
    this.ewmaMs = 16.6;
    this.scale = 1.0;
    this.lastAdjustAt = 0;
  }

  get currentScale(): number {
    return this.scale;
  }

  get averageFrameMs(): number {
    return this.ewmaMs;
  }

  update(
    frameMs: number,
    enabled: boolean,
    targetFps: number,
    minScale: number,
    now = performance.now(),
  ): { scale: number; changed: boolean } {
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 500) {
      return { scale: this.scale, changed: false };
    }
    this.ewmaMs = this.ewmaMs * 0.88 + frameMs * 0.12;
    if (!enabled) {
      const changed = Math.abs(this.scale - 1) > 0.005;
      this.scale = 1;
      return { scale: 1, changed };
    }
    if (now - this.lastAdjustAt < 450) {
      return { scale: this.scale, changed: false };
    }
    const targetMs = 1000 / Math.max(20, targetFps || 60);
    const floor = Math.max(0.5, Math.min(0.95, minScale || 0.65));
    let next = this.scale;
    if (this.ewmaMs > targetMs * 1.18) {
      next = Math.max(floor, Math.round((this.scale - 0.08) * 100) / 100);
    } else if (this.ewmaMs < targetMs * 0.82 && this.scale < 1) {
      next = Math.min(1, Math.round((this.scale + 0.04) * 100) / 100);
    }
    if (Math.abs(next - this.scale) > 0.005) {
      this.scale = next;
      this.lastAdjustAt = now;
      return { scale: next, changed: true };
    }
    return { scale: this.scale, changed: false };
  }
}

export function downscaleImageForVram(
  img: HTMLImageElement | ImageBitmap | HTMLCanvasElement,
  maxSize: number,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || maxSize <= 0) return null;
  const w = 'naturalWidth' in img && img.naturalWidth ? img.naturalWidth : img.width;
  const h = 'naturalHeight' in img && img.naturalHeight ? img.naturalHeight : img.height;
  if (!w || !h || (w <= maxSize && h <= maxSize)) return null;
  const ratio = maxSize / Math.max(w, h);
  const nw = Math.max(1, Math.round(w * ratio));
  const nh = Math.max(1, Math.round(h * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = nw;
  canvas.height = nh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(img as CanvasImageSource, 0, 0, nw, nh);
  return canvas;
}
