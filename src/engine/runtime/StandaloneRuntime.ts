import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { AIState, ExpressionWeights, PostProcessingSettings, Project, SceneObject, Vec3 } from '../../types';
import { SceneRuntime } from '../render/sceneRuntime';
import { PostPipeline, detectSoftwareGl } from '../render/PostPipeline';
import { EngineCore } from '../core/EngineCore';
import { engineProfiler } from '../core/Profiler';
import { AISystem, type AgentAdapter } from '../ai/AISystem';
import { BlueprintRunner, type BlueprintExecutionHost } from '../blueprint/BlueprintRunner';
import { PrismScriptRuntime } from '../prismscript/PrismScriptRuntime';
import { audioEngine } from '../audio/audioEngine';
import { sampleTerrainHeight } from '../terrain/TerrainSystem';
import { aspectValue, resolveCamera, resolveValidPlayCamera } from '../camera/cinematic';
import { resolveEngineMode } from '../scene/modeIsolation';
import { StandaloneUi2DOverlay } from './ui2dOverlayDom';
import { clearAllMobileControls, peekMobileControls } from '../input/mobileControlsState';
import { isMobileDevice, isPhysicalKeyboardEvent } from '../../lib/uiMode';
import { useSettings, type StoredSettings } from '../../settings/settingsStore';
import {
  DEFAULT_PERFORMANCE_PREFS,
  DynamicResolutionController,
  estimateGpuMemoryMb,
  readJsHeapMb,
  registerPerformanceHost,
  resolveEffectivePerformancePrefs,
  type MemoryCleanupResult,
  type PerformancePrefs,
} from '../core/performanceOptimizer';
import { assetManager } from '../core/AssetManager';
import { engineSystems, profileIdToQualityTier, QUALITY_PROFILES } from '../systems/SystemRegistry';
import { waterSystem } from '../render/WaterSystem';
import { vegetationSystem } from '../render/VegetationSystem';
import { globalIlluminationSystem } from '../render/GlobalIlluminationSystem';
import { worldStreamingSystem, sampleStreamingHeight } from '../world/WorldStreamingSystem';
import { proceduralAnimationSystem } from '../anim/ProceduralAnimationSystem';
import { destructionSystem } from '../physics/DestructionSystem';
import { spatialAudioSystem } from '../audio/SpatialAudioSystem';
import { multiplayerSystem } from '../network/MultiplayerSystem';

export interface StandaloneRuntimeOptions {
  canvas: HTMLCanvasElement;
  project: Project;
  enablePlayerControls?: boolean;
  playerTargetId?: string | null;
}

/**
 * Self-contained zero-React Runtime engine for standalone exported builds
 * and commercial game previews (Web, Windows, Linux, Android, iOS, macOS).
 */
export class StandaloneRuntime {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly runtime: SceneRuntime;
  readonly postPipeline: PostPipeline;
  readonly engineCore: EngineCore;
  readonly aiSystem: AISystem;
  readonly blueprintRunner: BlueprintRunner;
  readonly psRuntime: PrismScriptRuntime;
  readonly camera: THREE.PerspectiveCamera;
  readonly orthoCamera: THREE.OrthographicCamera;

  private project: Project;
  private keys = new Set<string>();
  private raf = 0;
  private lastAt = 0;
  private elapsedSec = 0;
  private frame = 0;
  private disposed = false;
  private enablePlayerControls: boolean;
  private playerTargetId: string | null;
  private bpCameraOverrideId: string | null = null;
  private bpActionOverride: { actionId: string; speed: number; loop: boolean; startSec: number } | null = null;
  private bpBloomOverride: { enabled: boolean; strength?: number; threshold?: number } | null = null;
  private bpPostFxOverride: Partial<PostProcessingSettings> | null = null;
  private bpExposureOverride: number | null = null;
  private shakeIntensity = 0;
  private shakeDuration = 0;
  private shakeTimeLeft = 0;
  private uiOverlay: StandaloneUi2DOverlay;
  private roomEnvTarget: THREE.WebGLRenderTarget | null = null;
  private readonly _sizeVec = new THREE.Vector2();
  private readonly _savedCamPos = new THREE.Vector3();
  private readonly _camWorldPos = new THREE.Vector3();
  private readonly _shadowFocusPos = new THREE.Vector3();
  private readonly _camLookMat = new THREE.Matrix4();
  private readonly _camLookEye = new THREE.Vector3();
  private readonly _camLookTarget = new THREE.Vector3();
  private readonly _camLookUp = new THREE.Vector3(0, 1, 0);
  private readonly _camTmpVec = new THREE.Vector3();
  private readonly _camTmpQuat = new THREE.Quaternion();
  private readonly _camTmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private perfPrefs: PerformancePrefs = resolveEffectivePerformancePrefs(DEFAULT_PERFORMANCE_PREFS);
  private dynRes = new DynamicResolutionController();
  private maxDpr = 2;
  private baseResScale = 1;
  private targetFpsCap = 0;
  private pauseWhenUnfocused = false;
  private shadowAutoUpdatePref = true;
  private lastRenderAt = 0;
  private lastMemorySweepAt = 0;
  private lastPerfCleanup: MemoryCleanupResult | null = null;
  private fpsEstimate = 60;
  private unsubSettings: (() => void) | null = null;
  private unregisterPerfHost: (() => void) | null = null;

  constructor(opts: StandaloneRuntimeOptions) {
    this.project = opts.project;
    this.enablePlayerControls = opts.enablePlayerControls ?? true;
    this.playerTargetId = opts.playerTargetId ?? this.findDefaultPlayer(opts.project);

    const isSw = detectSoftwareGl();
    const maxDpr = isSw ? 1 : isMobileDevice() ? 2 : 2.5;
    this.renderer = new THREE.WebGLRenderer({
      canvas: opts.canvas,
      antialias: !isSw,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(Math.min(maxDpr, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = !isSw;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.roomEnvTarget = pmrem.fromScene(roomEnv, 0.025);
    this.scene.environment = this.roomEnvTarget.texture;
    this.scene.environmentIntensity = 0.8;
    roomEnv.dispose();
    pmrem.dispose();

    // Attach modular 3D engine systems
    waterSystem.attachScene(this.scene);
    vegetationSystem.attachScene(this.scene);
    globalIlluminationSystem.attachScene(this.scene);
    worldStreamingSystem.attachScene(this.scene);
    destructionSystem.attachToScene(this.scene);
    const groundSampler = (x: number, z: number) => this.sampleWorldGroundHeight(x, z);
    proceduralAnimationSystem.setGroundSampler(groundSampler);
    destructionSystem.setGroundSampler(groundSampler);

    this.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 5000);
    this.camera.position.set(0, 3.5, 8);
    this.camera.lookAt(0, 0.8, 0);
    this.orthoCamera = new THREE.OrthographicCamera(-3.2, 3.2, 3.2, -3.2, -2000, 2000);
    this.orthoCamera.position.set(0, 0, 10);

    this.runtime = new SceneRuntime(this.scene);
    this.runtime.setRenderer(this.renderer, this.scene.environment);
    this.runtime.setShading('rendered');
    this.runtime.sync(this.project);
    this.runtime.setPlayHelpersHidden(true, false);

    this.syncModularSystems(this.project);

    this.postPipeline = new PostPipeline(this.renderer, this.scene, isSw);
    this.engineCore = new EngineCore();
    this.aiSystem = new AISystem();
    this.blueprintRunner = new BlueprintRunner();
    this.psRuntime = new PrismScriptRuntime();

    this.aiSystem.reset(this.project);
    this.uiOverlay = new StandaloneUi2DOverlay(opts.canvas, this.project);
    this.applySettings(useSettings.getState());
    this.unsubSettings = useSettings.subscribe((st) => this.applySettings(st));
    this.unregisterPerfHost = registerPerformanceHost({
      kind: 'game',
      getSnapshot: () => {
        const info = this.renderer.info;
        return {
          fps: Math.round(this.fpsEstimate),
          frameMs: Math.round(this.dynRes.averageFrameMs * 10) / 10,
          dynamicResFactor: this.dynRes.currentScale,
          drawCalls: info.render.calls,
          triangles: info.render.triangles,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
          estimatedVramMb: estimateGpuMemoryMb(this.renderer),
          culledMeshes: this.runtime.lastCulledMeshes,
          skippedSims: this.runtime.lastSkippedSims,
          lastCleanup: this.lastPerfCleanup,
        };
      },
      cleanupMemory: () => this.runMemoryCleanup(),
    });
    this.bindEvents();
  }

  private sampleWorldGroundHeight(x: number, z: number): number {
    let highest: number | null = null;
    for (const o of this.project.objects) {
      if (!o.visible || o.kind !== 'terrain' || !o.terrain) continue;
      const h = sampleTerrainHeight(o.terrain, o.transform, x, z);
      if (h !== null && (highest === null || h > highest)) highest = h;
    }
    if (highest !== null) return highest;
    if (this.project.worldStreaming?.enabled && this.project.worldStreaming.autoGenerateTerrain) {
      return sampleStreamingHeight(x, z, this.project.worldStreaming.seed);
    }
    return 0;
  }

  private syncModularSystems(project: Project) {
    waterSystem.syncVolumes(project.waterVolumes);
    vegetationSystem.syncLayers(project.vegetationLayers, project.objects);
    destructionSystem.syncConfigs(project.destructibles ?? []);
    proceduralAnimationSystem.setRigs(project.proceduralRigs ?? []);
    spatialAudioSystem.setEmitters(project.spatialEmitters ?? []);
    worldStreamingSystem.setConfig(project.worldStreaming);
    globalIlluminationSystem.setConfig(project.globalIllumination);
    globalIlluminationSystem.bake(project.objects, project.materials);
  }

  applySettings(s: StoredSettings) {
    if (this.disposed) return;
    const mobileNow = isMobileDevice();
    engineSystems.setQualityTier(profileIdToQualityTier(s.performance.profile));
    const isSw = detectSoftwareGl();
    const backendCap = s.rendering.rendererBackend === 'compatibility' ? 1.25 : s.rendering.rendererBackend === 'mobile' ? 1.75 : 3;
    const mobileCap = s.rendering.lowPowerMobileMode && mobileNow ? 1.5 : 3;
    this.maxDpr = isSw ? 1 : Math.max(0.5, Math.min(backendCap, mobileCap, s.rendering.maxDpr));
    this.baseResScale = Math.max(0.5, Math.min(1, s.rendering.resolutionScale || 1));
    this.perfPrefs = resolveEffectivePerformancePrefs(s.performance);
    if (!this.perfPrefs.dynamicResolution) this.dynRes.reset();
    this.renderer.setPixelRatio(
      Math.min(this.maxDpr, window.devicePixelRatio || 1) * this.baseResScale * this.dynRes.currentScale,
    );

    const tierCfg = QUALITY_PROFILES[engineSystems.getEffectiveQualityTier()];
    const shadowInterval = (s.rendering.lowPowerMobileMode && mobileNow)
      ? Math.max(2, tierCfg.shadowUpdateInterval)
      : tierCfg.shadowUpdateInterval;
    this.runtime.setShadowUpdateInterval(shadowInterval);

    const allowShadows = s.rendering.shadowsEnabled && !isSw && s.rendering.rendererBackend !== 'compatibility';
    this.renderer.shadowMap.enabled = allowShadows && this.runtime.shadowsEnabled;
    const nextShadowType =
      s.rendering.shadowType === 'basic' ? THREE.BasicShadowMap :
      s.rendering.shadowType === 'pcf' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    if (this.renderer.shadowMap.type !== nextShadowType) {
      this.renderer.shadowMap.type = nextShadowType;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.shadowAutoUpdatePref = s.rendering.shadowAutoUpdate;
    this.renderer.shadowMap.autoUpdate = s.rendering.shadowAutoUpdate && shadowInterval <= 1;
    if (!s.rendering.shadowAutoUpdate || shadowInterval > 1) {
      this.renderer.shadowMap.needsUpdate = true;
    }

    const targetMapSize = s.rendering.rendererBackend === 'compatibility'
      ? Math.min(1024, s.rendering.shadowMapSize)
      : s.rendering.shadowMapSize;
    const shadowDist = Math.max(10, Math.min(200, s.rendering.shadowDistance || 40));
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.DirectionalLight || obj instanceof THREE.SpotLight || obj instanceof THREE.PointLight) {
        if (obj.shadow) {
          obj.shadow.bias = s.rendering.shadowBias;
          obj.shadow.normalBias = s.rendering.shadowNormalBias;
          if (obj.shadow.mapSize.x !== targetMapSize || obj.shadow.mapSize.y !== targetMapSize) {
            obj.shadow.mapSize.set(targetMapSize, targetMapSize);
            if (obj.shadow.map) { obj.shadow.map.dispose(); obj.shadow.map = null; }
            obj.shadow.needsUpdate = true;
          }
          if (obj instanceof THREE.DirectionalLight && obj.shadow.camera instanceof THREE.OrthographicCamera) {
            const half = shadowDist * 0.5;
            if (Math.abs(obj.shadow.camera.right - half) > 0.5) {
              obj.shadow.camera.left = -half;
              obj.shadow.camera.right = half;
              obj.shadow.camera.top = half;
              obj.shadow.camera.bottom = -half;
              obj.shadow.camera.far = Math.max(120, shadowDist * 3.5);
              obj.shadow.camera.updateProjectionMatrix();
            }
          }
        }
      } else if (obj instanceof THREE.Mesh && !obj.userData?.helper) {
        obj.frustumCulled = s.rendering.frustumCulling;
      }
    });

    this.targetFpsCap = s.rendering.targetFps;
    this.pauseWhenUnfocused = s.rendering.pauseWhenUnfocused;
    this.postPipeline.setOptimization({ disablePostMsaa: this.perfPrefs.disablePostMsaa });
    this.runtime.applyPerformanceSettings(s.performance, s.resources);
    this.syncModularSystems(this.project);
  }

  runMemoryCleanup(): MemoryCleanupResult {
    const freedRegistryAssets = assetManager.pruneUnused();
    const gpu = this.runtime.pruneUnusedGpuMemory();
    const freedPostBuffers = !this.project.postProcessing?.bloomEnabled
      ? this.postPipeline.releaseBuffers()
      : false;
    const res: MemoryCleanupResult = {
      freedRegistryAssets,
      freedTextures: gpu.freedTextures,
      freedShadowMaps: gpu.freedShadowMaps,
      freedPostBuffers,
      freedReflectionProbe: gpu.freedReflectionProbe,
      timestamp: Date.now(),
    };
    this.lastPerfCleanup = res;
    this.lastMemorySweepAt = performance.now();
    return res;
  }

  private findDefaultPlayer(project: Project): string | null {
    const tagged = project.objects.find((o) =>
      o.tags?.includes('player') || /player|jogador|hero|char/i.test(o.name),
    );
    if (tagged) return tagged.id;
    const dyn = project.objects.find((o) => o.physics?.enabled && !o.physics?.isStatic);
    return dyn?.id ?? null;
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (!isPhysicalKeyboardEvent(e) || this.isEditableTarget(e.target)) return;
    if (e.code) this.keys.add(e.code);
    if (e.key) this.keys.add(e.key.toLowerCase());
  };

  private onKeyUp = (e: KeyboardEvent) => {
    if (this.isEditableTarget(e.target)) return;
    if (e.code) this.keys.delete(e.code);
    if (e.key) this.keys.delete(e.key.toLowerCase());
  };

  private onBlur = () => {
    this.keys.clear();
  };

  private onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.hidden) this.keys.clear();
  };

  private bindEvents() {
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  resize(width: number, height: number) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    const orthoHalf = 3.2;
    this.orthoCamera.left = -orthoHalf * aspect;
    this.orthoCamera.right = orthoHalf * aspect;
    this.orthoCamera.top = orthoHalf;
    this.orthoCamera.bottom = -orthoHalf;
    this.orthoCamera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    const camObj = resolveValidPlayCamera(this.project, this.project.activeCameraId, this.bpCameraOverrideId);
    const aspectRatio = camObj?.camera ? aspectValue(resolveCamera(camObj.camera).aspect) : null;
    this.uiOverlay.resize(w, h, aspectRatio);
  }

  private activeRenderCamera(): THREE.Camera {
    const camObj = resolveValidPlayCamera(this.project, this.project.activeCameraId, this.bpCameraOverrideId);
    if (camObj) {
      const rt = this.runtime.runtimes.get(camObj.id);
      if (rt?.camera && this.runtime.isVisibleInHierarchy(rt.group)) return rt.camera;
    }
    return resolveEngineMode(this.project) === '2d' ? this.orthoCamera : this.camera;
  }

  private resolveScriptCameraTarget(cameraId?: string) {
    if (cameraId) {
      const found = this.project.objects.find((o) => (o.id === cameraId || o.name === cameraId) && o.kind === 'camera');
      if (found) return { obj: found, rt: this.runtime.runtimes.get(found.id) ?? null };
    }
    const camObj = resolveValidPlayCamera(this.project, this.project.activeCameraId, this.bpCameraOverrideId);
    if (camObj) {
      return { obj: camObj, rt: this.runtime.runtimes.get(camObj.id) ?? null };
    }
    return { obj: null, rt: null };
  }

  start() {
    if (this.disposed) return;
    this.engineCore.startSession(this.project.id);
    spatialAudioSystem.start();
    this.lastAt = performance.now();
    const tick = () => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(tick);
      const now = performance.now();
      if (this.pauseWhenUnfocused && typeof document !== 'undefined' && document.hidden) {
        this.lastAt = now;
        return;
      }
      if (this.targetFpsCap > 0) {
        const minMs = 1000 / this.targetFpsCap;
        if (now - this.lastRenderAt < minMs - 1) return;
      }
      this.lastRenderAt = now;
      const rawMs = now - this.lastAt;
      const dt = Math.min(0.1, Math.max(0.001, rawMs / 1000));
      this.lastAt = now;
      const dyn = this.dynRes.update(
        rawMs,
        this.perfPrefs.dynamicResolution,
        this.perfPrefs.adaptiveTargetFps,
        this.perfPrefs.minResolutionScale,
        now,
      );
      if (dyn.changed) {
        this.renderer.setPixelRatio(
          Math.min(this.maxDpr, window.devicePixelRatio || 1) * this.baseResScale * dyn.scale,
        );
      }
      this.fpsEstimate = Math.min(240, Math.round(1000 / Math.max(4, this.dynRes.averageFrameMs)));
      this.runtime.setLiveFpsEstimate(this.fpsEstimate);

      if (this.perfPrefs.autoMemoryCleanup) {
        const intervalMs = Math.max(10, this.perfPrefs.cleanupIntervalSec || 45) * 1000;
        if (!this.lastMemorySweepAt) this.lastMemorySweepAt = now;
        if (now - this.lastMemorySweepAt >= intervalMs) {
          const heap = readJsHeapMb();
          const vram = estimateGpuMemoryMb(this.renderer);
          const overBudget =
            (heap.usedMb !== null && heap.usedMb >= this.perfPrefs.ramBudgetMb * 0.85) ||
            vram >= this.perfPrefs.vramBudgetMb * 0.85;
          if (overBudget || now - this.lastMemorySweepAt >= intervalMs * 2) {
            this.runMemoryCleanup();
          } else {
            this.lastMemorySweepAt = now;
          }
        }
      }
      this.step(dt);
    };
    this.raf = requestAnimationFrame(tick);
  }

  step(dt: number) {
    engineProfiler.beginFrame();
    this.elapsedSec += dt;
    if (this.shakeTimeLeft > 0) this.shakeTimeLeft = Math.max(0, this.shakeTimeLeft - dt);
    const fps = Math.max(1, this.project.render.fps || 24);
    const totalFrames = Math.max(1, this.project.render.frameEnd - this.project.render.frameStart);
    this.frame = this.project.render.frameStart + ((this.elapsedSec * fps) % totalFrames);

    if (this.bpActionOverride) {
      const ov = this.bpActionOverride;
      const action = this.project.actions.find((a) => a.id === ov.actionId || a.name === ov.actionId);
      if (action) {
        const start = action.frameStart ?? this.project.render.frameStart ?? 0;
        const end = Math.max(start + 1, action.frameEnd ?? this.project.render.frameEnd ?? 120);
        const span = Math.max(1, end - start);
        const elapsedFrames = Math.max(0, (this.elapsedSec - ov.startSec) * fps * ov.speed);
        const animFrame = ov.loop ? start + (elapsedFrames % span) : Math.min(end, start + elapsedFrames);
        this.runtime.applyAnimation(action, animFrame);
      }
    } else {
      const activeAction = this.project.actions.find((a) => a.id === this.project.activeActionId) ?? this.project.actions[0];
      this.runtime.applyAnimation(activeAction, this.frame);
    }
    this.runtime.syncPhysicsTransformsToScene();
    const renderCam = this.activeRenderCamera();
    if (this.enablePlayerControls) {
      this.runtime.stepPlayControls(dt, this.playerTargetId, this.keys, renderCam ?? this.camera, true);
    }
    this.runtime.stepAnimators(dt, this.playerTargetId, this.keys);

    // AI step
    const agents: SceneObject[] = this.project.objects.filter((o) => o.visible && o.aiAgent?.enabled);
    if (agents.length > 0) {
      const adapters = new Map<string, AgentAdapter>();
      for (const obj of this.project.objects) {
        const rt = this.runtime.runtimes.get(obj.id);
        if (!rt) continue;
        adapters.set(obj.id, {
          id: obj.id,
          getPosition: () => [rt.group.position.x, rt.group.position.y, rt.group.position.z],
          setPosition: (x, y, z) => {
            rt.group.position.set(x, y, z);
            this.runtime.physics.setBodyPosition(obj.id, x, y, z);
          },
          moveWithCollision: (dx, dy, dz) => {
            this.runtime.moveWithCollision(obj.id, dx, dy, dz, true);
          },
          getRotationY: () => rt.group.rotation.y,
          setRotationY: (ry) => {
            rt.group.rotation.y = ry;
            this.runtime.physics.setBodyRotation(obj.id, rt.group.rotation.x, ry, rt.group.rotation.z);
          },
        });
      }
      const terrains = this.project.objects.filter((o) => o.visible && o.kind === 'terrain' && o.terrain);
      this.aiSystem.step(dt, this.project, adapters, (x, z) => {
        let highest: number | null = null;
        for (const t of terrains) {
          const h = sampleTerrainHeight(t.terrain!, t.transform, x, z);
          if (h !== null && (highest === null || h > highest)) highest = h;
        }
        return highest;
      });
    }

    this.runtime.stepSims(dt, true, true, this.activeRenderCamera() ?? this.camera);

    // Blueprint Visual Scripting runtime
    const bpHost: BlueprintExecutionHost = {
      getPosition: (id) => this.runtime.getObjectPosition(id),
      getRotation: (id) => this.runtime.getObjectRotation(id),
      getScale: (id) => this.runtime.getObjectScale(id),
      getForwardVector: (id) => this.runtime.getForwardVector(id),
      setPosition: (id, x, y, z) => this.runtime.setLiveTransform(id, { position: [x, y, z] }),
      move: (id, dx, dy, dz) => {
        const rt = this.runtime.runtimes.get(id);
        if (!rt) return;
        this.runtime.setLiveTransform(id, {
          position: [rt.group.position.x + dx, rt.group.position.y + dy, rt.group.position.z + dz],
        });
      },
      rotate: (id, rx, ry, rz) => {
        const rt = this.runtime.runtimes.get(id);
        if (!rt) return;
        this.runtime.setLiveTransform(id, {
          rotation: [rt.group.rotation.x + rx, rt.group.rotation.y + ry, rt.group.rotation.z + rz],
        });
      },
      setRotation: (id, rx, ry, rz) => this.runtime.setLiveTransform(id, { rotation: [rx, ry, rz] }),
      setScale: (id, sx, sy, sz) => this.runtime.setLiveTransform(id, { scale: [sx, sy, sz] }),
      lookAt: (id, targetPos) => {
        this.runtime.lookAtTarget(id, targetPos);
        if (this.project.objects.some((o) => o.id === id && o.kind === 'camera')) {
          this.bpCameraOverrideId = id;
        }
      },
      markScriptTransform: (id) => {
        this.runtime.markScriptControlled(id);
      },
      applyImpulse: (id, vx, vy, vz) => this.runtime.physics.applyImpulse(id, vx, vy, vz),
      setVelocity: (id, vx, vy, vz) => {
        this.runtime.physics.setVelocity(id, vx, vy, vz);
      },
      getVelocity: (id) => this.runtime.physics.getVelocity(id),
      setPhysicsProps: (id, patch) => {
        this.runtime.physics.setBodyProperties(id, patch);
      },
      moveAndCollide: (id, dx, dy, dz, slide) => this.runtime.moveWithCollision(id, dx, dy, dz, slide),
      setColliderProps: (id, idx, patch) => {
        this.runtime.physics.setColliderProps(id, idx, patch);
      },
      isColliding: (id, otherId) => this.runtime.physics.isColliding(id, otherId),
      isGrounded: (id) => Boolean(this.runtime.physics.getBody(id)?.grounded),
      getTerrainHeightAt: (x, z) => this.sampleWorldGroundHeight(x, z),
      raycast: (origin, direction, maxDistance, excludeId) => {
        const hit = this.runtime.physics.raycast(origin, direction, maxDistance, excludeId);
        if (!hit) return null;
        return { bodyId: hit.bodyId, point: hit.point, normal: hit.normal, distance: hit.distance };
      },
      setVisible: (id, v) => {
        this.runtime.setLiveVisible(id, v);
        this.uiOverlay.setUiVisible(id, v);
      },
      spawnObject: (templateId, pos) => this.runtime.spawnRuntimeClone(templateId, pos),
      destroyObject: (id) => {
        this.runtime.destroyRuntimeObject(id);
      },
      getPlayerId: () => this.playerTargetId ?? '',
      getMobileInput: () => peekMobileControls(),
      setPlayerController: (id, speed, jumpForce) => {
        if (id) this.playerTargetId = id;
        this.runtime.setPlayerMovementParams(speed, jumpForce);
      },
      findObject: (query, byTag) => this.runtime.findObjectId(query, byTag),
      setAIState: (id, s) => this.aiSystem.setState(id, s as AIState),
      getAIState: (id) => {
        const live = this.aiSystem.getState(id);
        if (live) return live;
        return this.project.objects.find((o) => o.id === id)?.aiAgent?.state ?? 'idle';
      },
      setAITarget: (id, targetId, speed) => {
        this.aiSystem.setTarget(id, targetId);
        if (speed !== undefined) this.aiSystem.setSpeed(id, speed);
      },
      setMaterialColor: (id, color) => {
        const rt = this.runtime.runtimes.get(id);
        if (!rt) return;
        if (rt.material) {
          rt.material.color.set(color);
          rt.baseColor?.set(color);
        } else if (rt.stylizedMat?.uniforms?.uBaseColor) {
          rt.stylizedMat.uniforms.uBaseColor.value.set(color);
        }
      },
      setMaterialProps: (id, patch) => {
        this.runtime.setLiveMaterial(id, patch);
      },
      controlParticles: (id, opts) => {
        this.runtime.controlParticles(id, opts);
      },
      setLight: (id, patch) => {
        this.runtime.setLiveLight(id, patch);
      },
      setPostBloom: (patch) => {
        this.bpBloomOverride = patch;
      },
      setPostFx: (patch) => {
        this.bpPostFxOverride = { ...(this.bpPostFxOverride ?? {}), ...patch };
      },
      setExposure: (exposure) => {
        this.bpExposureOverride = Math.max(0.05, Math.min(8, exposure));
      },
      setFog: (patch) => {
        this.runtime.setLiveFog(patch);
      },
      playSound: (clipId, opts) => {
        const clip = this.project.audioClips?.find((c) => c.id === clipId || c.name === clipId);
        if (clip) void audioEngine.previewClip(clip, opts);
      },
      stopSound: (clipId) => {
        const clip = this.project.audioClips?.find((c) => c.id === clipId || c.name === clipId);
        audioEngine.stopClip(clip ? clip.id : clipId);
      },
      setMasterVolume: (volume) => {
        audioEngine.setMasterVolume(Math.max(0, Math.min(2, volume)));
      },
      playAnimation: (actionId, opts) => {
        const action = this.project.actions.find((a) => a.id === actionId || a.name === actionId);
        if (!action) return;
        this.bpActionOverride = {
          actionId: action.id,
          speed: opts?.speed ?? 1,
          loop: opts?.loop ?? action.loop,
          startSec: this.elapsedSec,
        };
        this.runtime.applyAnimation(action, action.frameStart ?? 0);
      },
      stopAnimation: () => {
        this.bpActionOverride = null;
      },
      setAnimationFrame: (actionId, frame) => {
        const action = actionId
          ? this.project.actions.find((a) => a.id === actionId || a.name === actionId)
          : this.project.actions.find((a) => a.id === this.project.activeActionId) ?? this.project.actions[0];
        if (action) this.runtime.applyAnimation(action, frame);
      },
      getAnimationFrame: () => this.frame,
      setExpression: (id, expr: keyof ExpressionWeights, weight) => {
        this.runtime.setLiveExpression(id, expr, weight);
      },
      setAnimatorParam: (id, name, value) => {
        this.runtime.setAnimatorParam(id, name, value);
      },
      getAnimatorParam: (id, name) => this.runtime.getAnimatorParam(id, name),
      setAnimatorTrigger: (id, name) => {
        this.runtime.setAnimatorTrigger(id, name);
      },
      resetAnimatorTrigger: (id, name) => {
        this.runtime.resetAnimatorTrigger(id, name);
      },
      getAnimatorState: (id, layerIndex) => this.runtime.getAnimatorState(id, layerIndex),
      setBonePose: (id, boneIdOrSlot, patch) => {
        this.runtime.setLiveBoneTransform(id, boneIdOrSlot, patch);
      },
      getBonePose: (id, boneIdOrSlot) => this.runtime.getLiveBoneRotation(id, boneIdOrSlot),
      setIKTarget: (id, constraintIdOrName, targetPos, weight, hintPos, enabled) => {
        this.runtime.setLiveIKTarget(id, constraintIdOrName, targetPos, weight, hintPos, enabled);
      },
      setLookAtTarget: (id, opts) => {
        this.runtime.setLiveLookAt(id, opts);
      },
      setFingerPose: (id, side, pose) => {
        this.runtime.setLiveFingerPose(id, side, pose);
      },
      setFootGrounding: (id, enabled, weight) => {
        this.runtime.setLiveFootGrounding(id, enabled, weight);
      },
      setRootMotion: (id, enabled) => {
        this.runtime.setLiveRootMotion(id, enabled);
      },
      getActiveCameraId: () => this.bpCameraOverrideId ?? this.project.activeCameraId ?? '',
      setActiveCamera: (cameraId) => {
        const camObj = this.project.objects.find((o) => (o.id === cameraId || o.name === cameraId) && o.kind === 'camera');
        if (camObj) this.bpCameraOverrideId = camObj.id;
      },
      setCameraFov: (cameraId, fov) => {
        const clamped = Math.max(10, Math.min(140, fov));
        const target = this.resolveScriptCameraTarget(cameraId);
        if (target.obj && target.rt) {
          this.runtime.setLiveCameraFov(target.obj.id, clamped);
          this.bpCameraOverrideId = target.obj.id;
        } else {
          this.camera.fov = clamped;
          this.camera.updateProjectionMatrix();
        }
      },
      getCameraPosition: (cameraId) => {
        const target = this.resolveScriptCameraTarget(cameraId);
        if (target.rt) {
          target.rt.group.updateMatrixWorld(true);
          target.rt.group.getWorldPosition(this._camTmpVec);
          return [this._camTmpVec.x, this._camTmpVec.y, this._camTmpVec.z];
        }
        return [this.camera.position.x, this.camera.position.y, this.camera.position.z];
      },
      setCameraPosition: (cameraId, x, y, z) => {
        const target = this.resolveScriptCameraTarget(cameraId);
        if (target.obj && target.rt) {
          this.runtime.setLiveTransform(target.obj.id, { position: [x, y, z] });
          this.bpCameraOverrideId = target.obj.id;
        } else {
          this.camera.position.set(x, y, z);
          this.camera.updateMatrixWorld(true);
        }
      },
      moveCamera: (cameraId, dx, dy, dz) => {
        const target = this.resolveScriptCameraTarget(cameraId);
        if (target.obj && target.rt) {
          const p = target.rt.group.position;
          this.runtime.setLiveTransform(target.obj.id, { position: [p.x + dx, p.y + dy, p.z + dz] });
          this.bpCameraOverrideId = target.obj.id;
        } else {
          this.camera.position.x += dx;
          this.camera.position.y += dy;
          this.camera.position.z += dz;
          this.camera.updateMatrixWorld(true);
        }
      },
      getCameraRotation: (cameraId) => {
        const target = this.resolveScriptCameraTarget(cameraId);
        if (target.rt) {
          target.rt.group.rotation.order = 'YXZ';
          return [target.rt.group.rotation.x, target.rt.group.rotation.y, target.rt.group.rotation.z];
        }
        this._camTmpEuler.setFromQuaternion(this.camera.quaternion, 'YXZ');
        return [this._camTmpEuler.x, this._camTmpEuler.y, this._camTmpEuler.z];
      },
      setCameraRotation: (cameraId, rx, ry, rz) => {
        const target = this.resolveScriptCameraTarget(cameraId);
        if (target.obj && target.rt) {
          this.runtime.setLiveTransform(target.obj.id, { rotation: [rx, ry, rz] });
          this.bpCameraOverrideId = target.obj.id;
        } else {
          this.camera.rotation.order = 'YXZ';
          this.camera.rotation.set(rx, ry, rz);
          this.camera.updateMatrixWorld(true);
        }
      },
      rotateCamera: (cameraId, drx, dry, drz) => {
        const target = this.resolveScriptCameraTarget(cameraId);
        if (target.obj && target.rt) {
          const r = target.rt.group.rotation;
          this.runtime.setLiveTransform(target.obj.id, { rotation: [r.x + drx, r.y + dry, r.z + drz] });
          this.bpCameraOverrideId = target.obj.id;
        } else {
          this.camera.rotation.order = 'YXZ';
          this.camera.rotation.set(
            this.camera.rotation.x + drx,
            this.camera.rotation.y + dry,
            this.camera.rotation.z + drz,
          );
          this.camera.updateMatrixWorld(true);
        }
      },
      lookAtCamera: (cameraId, targetPos) => {
        const target = this.resolveScriptCameraTarget(cameraId);
        if (target.obj && target.rt) {
          this.runtime.lookAtTarget(target.obj.id, targetPos);
          this.bpCameraOverrideId = target.obj.id;
        } else {
          this._camLookEye.copy(this.camera.position);
          this._camLookTarget.set(targetPos[0], targetPos[1], targetPos[2]);
          if (this._camLookEye.distanceToSquared(this._camLookTarget) > 1e-8) {
            this._camLookMat.lookAt(this._camLookEye, this._camLookTarget, this._camLookUp);
            this._camTmpEuler.setFromRotationMatrix(this._camLookMat, 'YXZ');
            this.camera.rotation.order = 'YXZ';
            this.camera.rotation.copy(this._camTmpEuler);
            this.camera.updateMatrixWorld(true);
          }
        }
      },
      getCameraForward: (cameraId) => {
        const target = this.resolveScriptCameraTarget(cameraId);
        const camObj = target.rt?.camera ?? target.rt?.group ?? this.camera;
        camObj.updateMatrixWorld(true);
        camObj.getWorldQuaternion(this._camTmpQuat);
        this._camTmpVec.set(0, 0, -1).applyQuaternion(this._camTmpQuat).normalize();
        return [this._camTmpVec.x, this._camTmpVec.y, this._camTmpVec.z];
      },
      getCameraRight: (cameraId) => {
        const target = this.resolveScriptCameraTarget(cameraId);
        const camObj = target.rt?.camera ?? target.rt?.group ?? this.camera;
        camObj.updateMatrixWorld(true);
        camObj.getWorldQuaternion(this._camTmpQuat);
        this._camTmpVec.set(1, 0, 0).applyQuaternion(this._camTmpQuat).normalize();
        return [this._camTmpVec.x, this._camTmpVec.y, this._camTmpVec.z];
      },
      followCameraTarget: (cameraId, targetId, offset, smoothing = 8, lookAtOffset) => {
        const tgtRt = this.runtime.runtimes.get(targetId);
        if (!tgtRt) return;
        tgtRt.group.updateMatrixWorld(true);
        tgtRt.group.getWorldPosition(this._camTmpVec);
        const desiredX = this._camTmpVec.x + offset[0];
        const desiredY = this._camTmpVec.y + offset[1];
        const desiredZ = this._camTmpVec.z + offset[2];
        const alpha = smoothing <= 0 ? 1 : 1 - Math.exp(-smoothing * Math.max(0.001, dt));
        const lookX = this._camTmpVec.x + (lookAtOffset ? lookAtOffset[0] : 0);
        const lookY = this._camTmpVec.y + (lookAtOffset ? lookAtOffset[1] : 1.0);
        const lookZ = this._camTmpVec.z + (lookAtOffset ? lookAtOffset[2] : 0);
        const target = this.resolveScriptCameraTarget(cameraId);
        if (target.obj && target.rt) {
          const cur = target.rt.group.position;
          this.runtime.setLiveTransform(target.obj.id, {
            position: [
              cur.x + (desiredX - cur.x) * alpha,
              cur.y + (desiredY - cur.y) * alpha,
              cur.z + (desiredZ - cur.z) * alpha,
            ],
          });
          this.runtime.lookAtTarget(target.obj.id, [lookX, lookY, lookZ]);
          this.bpCameraOverrideId = target.obj.id;
        } else {
          this.camera.position.x += (desiredX - this.camera.position.x) * alpha;
          this.camera.position.y += (desiredY - this.camera.position.y) * alpha;
          this.camera.position.z += (desiredZ - this.camera.position.z) * alpha;
          this._camLookEye.copy(this.camera.position);
          this._camLookTarget.set(lookX, lookY, lookZ);
          if (this._camLookEye.distanceToSquared(this._camLookTarget) > 1e-8) {
            this._camLookMat.lookAt(this._camLookEye, this._camLookTarget, this._camLookUp);
            this._camTmpEuler.setFromRotationMatrix(this._camLookMat, 'YXZ');
            this.camera.rotation.order = 'YXZ';
            this.camera.rotation.copy(this._camTmpEuler);
            this.camera.updateMatrixWorld(true);
          }
        }
      },
      cameraShake: (intensity, duration) => {
        const dur = Math.max(0.05, Math.min(10, duration));
        this.shakeIntensity = Math.max(this.shakeIntensity, Math.max(0, Math.min(5, intensity)));
        this.shakeDuration = dur;
        this.shakeTimeLeft = Math.max(this.shakeTimeLeft, dur);
      },
      setUiText: (id, text) => this.uiOverlay.setUiText(id, text),
      setUiValue: (id, value) => this.uiOverlay.setUiValue(id, value),
      setUiVisible: (id, visible) => this.uiOverlay.setUiVisible(id, visible),
      getUiText: (id) => this.uiOverlay.getUiText(id),
      getUiValue: (id) => this.uiOverlay.getUiValue(id),
      isKeyDown: (k) => this.keys.has(k) || this.keys.has(k.toLowerCase()),
      getInputMap: () => this.project.inputMap ?? [],
    };

    this.blueprintRunner.stepProject(this.project, dt, bpHost);
    this.psRuntime.stepProject(this.project, dt, bpHost);

    const size = this.renderer.getSize(this._sizeVec);
    const finalCam = this.activeRenderCamera();
    this.uiOverlay.setVisible(true);
    this.uiOverlay.flush();
    finalCam.updateMatrixWorld();
    finalCam.getWorldPosition(this._camWorldPos);

    // Modular systems step (Water, Vegetation, GI, Streaming, Procedural Anim, Destruction, Audio, Net)
    const resolveGroup = (id: string) => this.runtime.runtimes.get(id)?.group;
    const focusCamVec3: Vec3 = [this._camWorldPos.x, this._camWorldPos.y, this._camWorldPos.z];
    waterSystem.step(dt);
    vegetationSystem.step(dt, focusCamVec3);
    globalIlluminationSystem.step(dt, this.project.objects, this.project.materials);
    worldStreamingSystem.update(focusCamVec3, dt);
    proceduralAnimationSystem.update(dt, resolveGroup, this._camWorldPos);
    destructionSystem.update(dt);
    spatialAudioSystem.update(finalCam, dt, resolveGroup);
    multiplayerSystem.step(dt);

    // Align directional shadow frustum smoothly around camera / player focus
    const playerRt = this.playerTargetId ? this.runtime.runtimes.get(this.playerTargetId) : null;
    if (playerRt) {
      playerRt.group.getWorldPosition(this._shadowFocusPos);
    } else {
      finalCam.getWorldDirection(this._camTmpVec);
      this._shadowFocusPos.copy(this._camWorldPos).addScaledVector(this._camTmpVec, 12);
    }

    this.runtime.applyDistanceCulling(finalCam);
    const camFar = (finalCam as THREE.PerspectiveCamera).far || 5000;
    this.runtime.stepWeather(dt, this._camWorldPos, camFar);
    this.runtime.updateStylizedMaterials(this.elapsedSec);
    this.runtime.updateEditorShadows(this._shadowFocusPos, this._camWorldPos);
    this.runtime.stepShadowPacing(this.renderer, this.shadowAutoUpdatePref);
    this.runtime.updateRealtimeReflections(false);

    const basePost = this.project.postProcessing;
    const ren = useSettings.getState().rendering;
    const compatOff = detectSoftwareGl() || ren.rendererBackend === 'compatibility';
    const fallbackAa: 'off' | 'fxaa' | 'smaa' = ren.aaMode ?? (ren.fxaaEnabled ? 'fxaa' : 'off');
    const effAa: 'off' | 'fxaa' | 'smaa' =
      this.bpPostFxOverride?.fxaaEnabled === false
        ? 'off'
        : this.bpPostFxOverride?.aaMode ?? basePost?.aaMode ?? (basePost?.fxaaEnabled === false ? 'off' : fallbackAa);
    const effTone =
      this.bpPostFxOverride?.toneMapping ??
      basePost?.toneMapping ??
      (ren.toneMapping === 'agx' || ren.toneMapping === 'reinhard' || ren.toneMapping === 'linear' ? ren.toneMapping : 'aces');
    const effectivePost: PostProcessingSettings = {
      bloomEnabled: this.bpBloomOverride?.enabled ?? this.bpPostFxOverride?.bloomEnabled ?? basePost?.bloomEnabled ?? ren.bloomEnabled,
      bloomStrength: this.bpBloomOverride?.strength ?? this.bpPostFxOverride?.bloomStrength ?? basePost?.bloomStrength ?? 0.22,
      bloomRadius: this.bpPostFxOverride?.bloomRadius ?? basePost?.bloomRadius ?? 0.35,
      bloomThreshold: this.bpBloomOverride?.threshold ?? this.bpPostFxOverride?.bloomThreshold ?? basePost?.bloomThreshold ?? 1.05,
      toneMapping: effTone,
      exposureBoost: this.bpExposureOverride ?? this.bpPostFxOverride?.exposureBoost ?? basePost?.exposureBoost ?? 1,
      fxaaEnabled: this.bpPostFxOverride?.fxaaEnabled ?? (effAa !== 'off'),
      aaMode: effAa,
      ssaoEnabled: !compatOff && (this.bpPostFxOverride?.ssaoEnabled ?? basePost?.ssaoEnabled ?? ren.ssaoEnabled),
      ssaoIntensity: this.bpPostFxOverride?.ssaoIntensity ?? basePost?.ssaoIntensity ?? ren.ssaoIntensity ?? 0.35,
      ssaoRadius: this.bpPostFxOverride?.ssaoRadius ?? basePost?.ssaoRadius ?? 0.48,
      vignetteStrength: this.bpPostFxOverride?.vignetteStrength ?? basePost?.vignetteStrength ?? 0,
      contrastBoost: this.bpPostFxOverride?.contrastBoost ?? basePost?.contrastBoost ?? 1.04,
      saturationBoost: this.bpPostFxOverride?.saturationBoost ?? basePost?.saturationBoost ?? 1.06,
      chromaticAberration: this.bpPostFxOverride?.chromaticAberration ?? basePost?.chromaticAberration ?? 0,
    };

    this.postPipeline.applyToneMapping(effectivePost, this.runtime.globalExposure);
    const shouldShake = this.shakeTimeLeft > 0 && this.shakeDuration > 0;
    if (shouldShake) {
      this._savedCamPos.copy(finalCam.position);
      const k = (this.shakeTimeLeft / this.shakeDuration) * this.shakeIntensity;
      finalCam.position.x += (Math.sin(this.elapsedSec * 57) + Math.random() - 0.5) * 0.5 * k;
      finalCam.position.y += (Math.cos(this.elapsedSec * 63) + Math.random() - 0.5) * 0.5 * k;
      finalCam.position.z += (Math.sin(this.elapsedSec * 49) * 0.25) * k;
      finalCam.updateMatrixWorld();
    }
    finalCam.getWorldPosition(this._camWorldPos);
    this.runtime.syncSkyboxCamera(this._camWorldPos, camFar);
    this.postPipeline.render({
      camera: finalCam,
      width: Math.max(1, size.x),
      height: Math.max(1, size.y),
      cameraData: null,
      focusDistance: 5,
      projectStyle: this.project.style,
      postSettings: effectivePost,
      timeSec: this.elapsedSec,
    });
    if (shouldShake) {
      finalCam.position.copy(this._savedCamPos);
      finalCam.updateMatrixWorld();
    }
    engineProfiler.captureRenderer(this.renderer);
    engineProfiler.endFrame(dt);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('blur', this.onBlur);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    spatialAudioSystem.stop();
    this.bpCameraOverrideId = null;
    this.bpActionOverride = null;
    this.bpBloomOverride = null;
    this.bpPostFxOverride = null;
    this.bpExposureOverride = null;
    this.shakeTimeLeft = 0;
    clearAllMobileControls();
    this.uiOverlay.dispose();
    this.blueprintRunner.dispose();
    this.psRuntime.dispose();
    this.unsubSettings?.();
    this.unsubSettings = null;
    this.unregisterPerfHost?.();
    this.unregisterPerfHost = null;
    this.engineCore.stopSession(this.project.id);
    this.postPipeline.dispose();
    this.runtime.dispose();
    this.roomEnvTarget?.dispose();
    this.roomEnvTarget = null;
    this.renderer.dispose();
  }
}
