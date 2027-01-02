import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { AIState, BlueprintGraph, CameraData, ExpressionWeights, MeshData, PivotMode, PostProcessingSettings, PrismScriptAsset, Project, SelectionState, Transform, Vec3 } from '../../types';
import { aspectValue, exposureFactor, fitAspect, focalToFov, resolveValidPlayCamera, verticalFov } from '../camera/cinematic';
import { SceneRuntime } from './sceneRuntime';
import { cloneMeshData, edgesOf, visibleVertices } from '../geometry/meshData';
import { clock } from '../../store/clock';
import { usePlayMode, type PlayModeStatus } from '../../store/playMode';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { getLiveKeys } from '../input/keyboardState';
import { BlueprintRunner, type BlueprintDebugSnapshot, type BlueprintExecutionHost } from '../blueprint/BlueprintRunner';
import { PrismScriptRuntime, type PsDebugSnapshot } from '../prismscript/PrismScriptRuntime';
import { audioEngine } from '../audio/audioEngine';
import { composeFrameToCanvas, hasActiveCompositor, preloadCompositorImages } from './compositorRender';
import { computeAdaptiveUiFrame, resolveUi2DRect, UI2D_CONTAINER_SET } from '../scene/ui2dSync';
import { buildHudHierarchyLookup, isUi2DVisibleInHierarchy, resolveHudSourceObjects } from '../scene/modeIsolation';
import { renderUi2DToCanvas } from './ui2dTexture';
import { PostPipeline, detectSoftwareGl } from './PostPipeline';
import { engineProfiler } from '../core/Profiler';
import { EngineCore } from '../core/EngineCore';
import { AISystem, type AgentAdapter } from '../ai/AISystem';
import { sampleTerrainHeight } from '../terrain/TerrainSystem';
import { clearAllMobileControls, peekMobileControls, stepMobileControls } from '../input/mobileControlsState';
import { isMobileControlsAllowed, isMobileDevice, isMobileOnlyUiKind, isPlayKeyboardAllowed } from '../../lib/uiMode';
import { consumeMouseLookDelta, getGamepadLookVector, resolveCharacterConfig } from '../input/inputMap';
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
import { engineSystems, QUALITY_PROFILES, type QualityTier } from '../systems/SystemRegistry';
import { waterSystem } from './WaterSystem';
import { vegetationSystem } from './VegetationSystem';
import { globalIlluminationSystem } from './GlobalIlluminationSystem';
import { worldStreamingSystem, sampleStreamingHeight } from '../world/WorldStreamingSystem';
import { proceduralAnimationSystem } from '../anim/ProceduralAnimationSystem';
import { destructionSystem } from '../physics/DestructionSystem';
import { spatialAudioSystem, type ReverbPreset } from '../audio/SpatialAudioSystem';
import { multiplayerSystem } from '../network/MultiplayerSystem';
import { resourceRuntimeEngine } from '../runtime/ResourceRuntimeEngine';

RectAreaLightUniformsLib.init();

const ACCENT = 0x8b7cff;

export interface RendererCallbacks {
  onSelect: (ids: string[], additive: boolean) => void;
  onTransformCommit: (id: string, transform: Transform) => void;
  onMultiTransformCommit?: (updates: Array<{ id: string; transform: Transform }>) => void;
  onTransformStart?: () => void;
  onBoneSelect?: (objectId: string, boneId: string | null) => void;
  onPlayInteract?: (objectId: string, name: string) => void;
  onEditTransformCommit?: (objectId: string, mesh: MeshData) => void;
  onColliderSelect?: (objectId: string, colliderId: string | null) => void;
}

export type AxisGizmoDirection = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';

export interface EditorStateInput {
  mode: 'object' | 'edit' | 'sculpt' | 'pose' | 'terrain';
  tool: string;
  shading: 'solid' | 'material' | 'wireframe' | 'rendered';
  showOverlays: boolean;
  showGrid: boolean;
  showColliders?: boolean;
  selectedCollider?: { objectId: string; colliderId: string } | null;
  cameraView: boolean;
  orthographic: boolean;
  activeCameraId: string | null;
  selection: SelectionState;
  editSelection?: SelectionState;
  transformMode: 'translate' | 'rotate' | 'scale' | 'none';
  transformSpace: 'world' | 'local';
  pivotMode?: PivotMode;
  cursor3d?: Vec3;
  snap: boolean;
}

export class EditorRenderer {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  perspCamera: THREE.PerspectiveCamera;
  orthoCamera: THREE.OrthographicCamera;
  runtime: SceneRuntime;
  canvas: HTMLCanvasElement;
  orbit: OrbitControls;
  gizmo: TransformControls;
  gizmoHelper: THREE.Object3D;
  callbacks: RendererCallbacks;
  project: Project | null = null;
  orthographic = false;
  cameraView = false;
  activeCameraId: string | null = null;
  mode: EditorStateInput['mode'] = 'object';
  tool = 'select';
  showOverlays = true;
  showGrid = true;
  snapEnabled = false;
  private lastDefaultGridPref: boolean | null = null;
  selection: SelectionState = { objectIds: [], vertices: [], edges: [], faces: [], boneId: null };
  editSelection: SelectionState = { objectIds: [], vertices: [], edges: [], faces: [], boneId: null };
  transformMode: 'translate' | 'rotate' | 'scale' | 'none' = 'translate';
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private boxes = new Map<string, THREE.BoxHelper>();
  private selectionEdges = new Map<string, THREE.LineSegments>();
  private editOverlay = new THREE.Group();
  private editPivot = new THREE.Group();
  private multiPivot = new THREE.Group();
  private multiDrag: {
    startPivotInv: THREE.Matrix4;
    items: Array<{
      id: string;
      startWorld: THREE.Matrix4;
      parentInvWorld: THREE.Matrix4;
    }>;
  } | null = null;
  private editDrag: {
    objectId: string;
    snapshot: MeshData;
    latest: MeshData;
    verts: number[];
    startWorld: THREE.Matrix4;
    startInvWorld: THREE.Matrix4;
    startPivotInv: THREE.Matrix4;
  } | null = null;
  private brushCursor: THREE.Mesh;
  private cursor3dMarker: THREE.Group;
  private pivotMode: PivotMode = 'median';
  private cursor3d = new THREE.Vector3(0, 0, 0);
  private dragging = false;
  private orbitLocked = false;
  private boxSelectActive = false;
  private activePointerIds = new Set<number>();
  private multiTouchOccurred = false;
  private isCoarsePointer = false;
  private draggedId: string | null = null;
  private lastFrame = -999;
  private lastTime = 0;
  private raf = 0;
  private outputMode = false;
  private outputSize = { width: 1, height: 1 };
  private postPipeline: PostPipeline;
  private roomEnvTarget: THREE.WebGLRenderTarget | null = null;
  private maxDpr: number;
  private editorShadowOverride: boolean | null = null;
  private editorFpsEstimate = 60;
  private targetFpsCap = 0;
  private pauseWhenUnfocused = false;
  private shadowAutoUpdatePref = true;
  private lastRenderAt = 0;
  private savedFog: THREE.Fog | THREE.FogExp2 | null = null;
  private fogSuppressed = false;
  private perfPrefs: PerformancePrefs = resolveEffectivePerformancePrefs(DEFAULT_PERFORMANCE_PREFS);
  private dynRes = new DynamicResolutionController();
  private baseResScale = 1.0;
  private lastMemorySweepAt = 0;
  private lastPerfCleanup: MemoryCleanupResult | null = null;
  private unregisterPerfHost: (() => void) | null = null;
  private readonly _lookSpherical = new THREE.Spherical();
  private readonly _lookOffset = new THREE.Vector3();
  private readonly _dragDelta = new THREE.Matrix4();
  private readonly _dragNextWorld = new THREE.Matrix4();
  private readonly _dragNextLocal = new THREE.Matrix4();
  private readonly _dragPos = new THREE.Vector3();
  private readonly _dragQuat = new THREE.Quaternion();
  private readonly _dragScale = new THREE.Vector3();
  private readonly _focusBox = new THREE.Box3();
  private readonly _focusVecA = new THREE.Vector3();
  private readonly _focusVecB = new THREE.Vector3();
  private readonly _zeroNdc = new THREE.Vector2(0, 0);
  private engineCore = new EngineCore();
  private aiSystem = new AISystem();
  private downPos = { x: 0, y: 0 };
  private disposed = false;
  private playStatus: PlayModeStatus = 'stopped';
  private playClean = true;
  private playUseActiveCam = false;
  private playTargetId: string | null = null;
  private playKeys = new Set<string>();
  private fpsFrames = 0;
  private fpsLastAt = 0;
  private playRayDir = new THREE.Vector3();
  private blueprintRunner = new BlueprintRunner();
  private psRuntime = new PrismScriptRuntime();
  private bpCameraOverrideId: string | null = null;
  private scriptControlledCamera = false;
  private readonly _camLookMat = new THREE.Matrix4();
  private readonly _camLookEye = new THREE.Vector3();
  private readonly _camLookTarget = new THREE.Vector3();
  private readonly _camLookUp = new THREE.Vector3(0, 1, 0);
  private readonly _camTmpVec = new THREE.Vector3();
  private readonly _camTmpQuat = new THREE.Quaternion();
  private readonly _camTmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private bpPlayerOverrideId: string | null = null;
  private bpActionOverride: { actionId: string; speed: number; loop: boolean; startSec: number } | null = null;
  private bpBloomOverride: { enabled: boolean; strength?: number; threshold?: number } | null = null;
  private bpPostFxOverride: Partial<PostProcessingSettings> | null = null;
  private bpExposureOverride: number | null = null;
  private playElapsedSec = 0;
  private shakeIntensity = 0;
  private shakeDuration = 0;
  private shakeTimeLeft = 0;
  private compImageCache = new Map<string, HTMLImageElement>();
  private compCanvas: HTMLCanvasElement | null = null;
  private cameraPipEnabled = false;
  private lastEngineMode: '2d' | '3d' | null = null;
  private axisAnim: {
    active: boolean;
    startDir: THREE.Vector3;
    targetDir: THREE.Vector3;
    orthoAxis: THREE.Vector3;
    angle: number;
    distance: number;
    progress: number;
    duration: number;
  } = {
    active: false,
    startDir: new THREE.Vector3(0, 0, 1),
    targetDir: new THREE.Vector3(0, 0, 1),
    orthoAxis: new THREE.Vector3(0, 1, 0),
    angle: 0,
    distance: 5,
    progress: 0,
    duration: 0.24,
  };
  private readonly _axisTmpVec = new THREE.Vector3();
  private readonly _axisTmpQuat = new THREE.Quaternion();
  private readonly _axisTmpSpherical = new THREE.Spherical();
  private readonly _axisUpRef = new THREE.Vector3(0, 1, 0);
  private readonly _axisRightRef = new THREE.Vector3(1, 0, 0);
  private readonly _weatherCamWorldPos = new THREE.Vector3();
  private readonly onOrbitStart = () => {
    this.axisAnim.active = false;
  };
  private readonly onSystemAction = (e: Event) => {
    const detail = (e as CustomEvent<{ type?: string; payload?: Record<string, unknown> }>).detail;
    if (!detail?.type) return;
    const p = detail.payload ?? {};
    switch (detail.type) {
      case 'fractureObject':
        if (typeof p.id === 'string') this.fractureObject(p.id);
        break;
      case 'triggerExplosion': {
        const o = Array.isArray(p.origin) ? (p.origin as Vec3) : ([0, 1, 0] as Vec3);
        this.triggerExplosion(
          o,
          typeof p.radius === 'number' ? p.radius : 8,
          typeof p.force === 'number' ? p.force : 9,
          typeof p.damage === 'number' ? p.damage : 150,
        );
        break;
      }
      case 'repairDestructibles':
        this.repairDestructibles();
        break;
      case 'rebakeGI':
        this.rebakeGI();
        break;
      case 'emitAiNoise': {
        const pos = Array.isArray(p.pos) ? (p.pos as Vec3) : ([0, 0, 0] as Vec3);
        this.emitAiNoise(pos, typeof p.radius === 'number' ? p.radius : 16, typeof p.loudness === 'number' ? p.loudness : 1);
        break;
      }
      case 'setQualityTier':
        if (typeof p.tier === 'string') this.setQualityTier(p.tier as QualityTier);
        break;
      case 'setReverbPreset':
        if (typeof p.preset === 'string') this.setReverbPreset(p.preset as ReverbPreset);
        break;
      case 'previewSpatialAudio':
        this.previewSpatialAudio(Boolean(p.active));
        break;
    }
  };

  constructor(canvas: HTMLCanvasElement, callbacks: RendererCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    const initRen = useSettings.getState().rendering;
    const isSw = detectSoftwareGl();
    const effMobileCap = initRen.lowPowerMobileMode && isMobileDevice() ? 1.5 : 2.5;
    this.maxDpr = isSw ? 1 : Math.min(effMobileCap, Math.max(0.5, initRen.maxDpr));
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !isSw && initRen.hardwareMsaa !== 'off' && initRen.rendererBackend !== 'compatibility',
      preserveDrawingBuffer: initRen.preserveDrawingBuffer,
      powerPreference: initRen.gpuPowerPreference,
    });
    this.renderer.setPixelRatio(Math.min(this.maxDpr, window.devicePixelRatio || 1) * initRen.resolutionScale);
    this.renderer.shadowMap.enabled = !isSw && initRen.shadowsEnabled;
    this.renderer.shadowMap.type =
      initRen.shadowType === 'basic' ? THREE.BasicShadowMap :
      initRen.shadowType === 'pcf' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = initRen.shadowAutoUpdate;
    this.renderer.toneMapping =
      initRen.toneMapping === 'agx' ? THREE.AgXToneMapping :
      initRen.toneMapping === 'reinhard' ? THREE.ReinhardToneMapping :
      initRen.toneMapping === 'linear' ? THREE.LinearToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = initRen.exposure;
    this.renderer.outputColorSpace = initRen.outputColorSpace === 'srgb-linear'
      ? THREE.LinearSRGBColorSpace
      : THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#4a4e54');
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.roomEnvTarget = pmrem.fromScene(roomEnv, 0.025);
    this.scene.environment = this.roomEnvTarget.texture;
    this.scene.environmentIntensity = 0.8;
    roomEnv.dispose();
    pmrem.dispose();

    // Attach modular 3D engine systems (roots named __prism_*_root)
    waterSystem.attachScene(this.scene);
    vegetationSystem.attachScene(this.scene);
    globalIlluminationSystem.attachScene(this.scene);
    worldStreamingSystem.attachScene(this.scene);
    destructionSystem.attachToScene(this.scene);
    const groundFn = (x: number, z: number) => this.sampleWorldGroundHeight(x, z);
    proceduralAnimationSystem.setGroundSampler(groundFn);
    destructionSystem.setGroundSampler(groundFn);

    this.perspCamera = new THREE.PerspectiveCamera(45, 1, 0.05, 5000);
    this.perspCamera.position.set(4.5, 3.2, 5.6);
    this.orthoCamera = new THREE.OrthographicCamera(-3.2, 3.2, 3.2, -3.2, -2000, 2000);
    this.orthoCamera.position.copy(this.perspCamera.position);
    this.runtime = new SceneRuntime(this.scene);
    this.runtime.setRenderer(this.renderer, this.scene.environment);
    this.postPipeline = new PostPipeline(this.renderer, this.scene, isSw);
    this.unregisterPerfHost = registerPerformanceHost({
      kind: 'editor',
      getSnapshot: () => {
        const info = this.renderer.info;
        return {
          fps: Math.round(this.editorFpsEstimate || clock.fps || 0),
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
    this.scene.add(this.editOverlay);
    this.editOverlay.name = 'editOverlay';
    this.editPivot.name = 'editPivot';
    this.editPivot.userData.helper = true;
    this.scene.add(this.editPivot);
    this.multiPivot.name = 'multiPivot';
    this.multiPivot.userData.helper = true;
    this.scene.add(this.multiPivot);

    this.isCoarsePointer = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);

    this.orbit = new OrbitControls(this.perspCamera, canvas);
    this.configureOrbit();
    this.orbit.target.set(0, 1, 0);
    this.orbit.update();
    this.orbit.addEventListener('start', this.onOrbitStart);

    this.gizmo = new TransformControls(this.perspCamera, canvas);
    this.gizmo.setSize(this.isCoarsePointer ? 1.24 : 0.9);
    this.gizmo.setMode('translate');
    this.gizmo.enabled = false;
    this.gizmoHelper = this.gizmo.getHelper();
    this.gizmoHelper.visible = false;
    this.scene.add(this.gizmoHelper);
    this.gizmo.addEventListener('objectChange', () => {
      if (this.multiDrag && this.dragging) {
        this.multiPivot.updateMatrixWorld(true);
        this._dragDelta.multiplyMatrices(this.multiPivot.matrixWorld, this.multiDrag.startPivotInv);
        for (const item of this.multiDrag.items) {
          const rt = this.runtime.runtimes.get(item.id);
          if (!rt) continue;
          this._dragNextWorld.multiplyMatrices(this._dragDelta, item.startWorld);
          this._dragNextLocal.multiplyMatrices(item.parentInvWorld, this._dragNextWorld);
          this._dragNextLocal.decompose(this._dragPos, this._dragQuat, this._dragScale);
          rt.group.position.copy(this._dragPos);
          rt.group.quaternion.copy(this._dragQuat);
          rt.group.scale.copy(this._dragScale);
          rt.group.updateMatrixWorld(true);
        }
        return;
      }
      if (!this.editDrag || !this.dragging) return;
      const rt = this.runtime.runtimes.get(this.editDrag.objectId);
      if (!rt) return;
      this.editPivot.updateMatrixWorld(true);
      const localDelta = this.editDrag.startInvWorld
        .clone()
        .multiply(this.editPivot.matrixWorld)
        .multiply(this.editDrag.startPivotInv)
        .multiply(this.editDrag.startWorld);
      const e = localDelta.elements;
      const next = cloneMeshData(this.editDrag.snapshot);
      for (const v of this.editDrag.verts) {
        const px = next.positions[v * 3];
        const py = next.positions[v * 3 + 1];
        const pz = next.positions[v * 3 + 2];
        next.positions[v * 3] = e[0] * px + e[4] * py + e[8] * pz + e[12];
        next.positions[v * 3 + 1] = e[1] * px + e[5] * py + e[9] * pz + e[13];
        next.positions[v * 3 + 2] = e[2] * px + e[6] * py + e[10] * pz + e[14];
      }
      this.editDrag.latest = next;
      rt.baseMeshData = next;
      if (rt.mesh) {
        const attr = rt.mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
        if (attr && attr.count * 3 === next.positions.length) {
          (attr.array as Float32Array).set(next.positions);
          attr.needsUpdate = true;
          rt.mesh.geometry.computeVertexNormals();
          rt.mesh.geometry.computeBoundingBox();
          rt.mesh.geometry.computeBoundingSphere();
        }
      }
      if (rt.skin) {
        rt.skin.source = next;
        rt.skin.exprPositions = null;
        rt.skin.sig = '';
        this.runtime.updateSkeleton();
      }
      this.editOverlay.clear();
      this.buildEditOverlay(this.editDrag.objectId);
    });
    this.gizmo.addEventListener('dragging-changed', (e: any) => {
      if (!this.gizmo.enabled && e.value) return;
      this.dragging = Boolean(e.value);
      this.syncOrbitEnabled();
      const attached = (this.gizmo as any).object as THREE.Object3D | undefined;
      if (!e.value) {
        if (this.multiDrag) {
          const drag = this.multiDrag;
          this.multiDrag = null;
          const updates: Array<{ id: string; transform: Transform }> = [];
          for (const item of drag.items) {
            const rt = this.runtime.runtimes.get(item.id);
            if (!rt) continue;
            const t: Transform = {
              position: [rt.group.position.x, rt.group.position.y, rt.group.position.z],
              rotation: [rt.group.rotation.x, rt.group.rotation.y, rt.group.rotation.z],
              scale: [rt.group.scale.x, rt.group.scale.y, rt.group.scale.z],
            };
            if (this.project) {
              const obj = this.project.objects.find((o) => o.id === item.id);
              if (obj) obj.transform = t;
            }
            updates.push({ id: item.id, transform: t });
          }
          if (updates.length) {
            if (this.callbacks.onMultiTransformCommit) this.callbacks.onMultiTransformCommit(updates);
            else updates.forEach((u) => this.callbacks.onTransformCommit(u.id, u.transform));
          }
          this.draggedId = null;
          this.refreshSelectionVisuals();
          return;
        }
        if (this.editDrag) {
          const drag = this.editDrag;
          this.editDrag = null;
          this.callbacks.onEditTransformCommit?.(drag.objectId, drag.latest);
          this.draggedId = null;
          return;
        }
        const id = this.draggedId ?? this.selection.objectIds[0];
        const rt = id ? this.runtime.runtimes.get(id) : null;
        if (id && rt) {
          const t: Transform = {
            position: [rt.group.position.x, rt.group.position.y, rt.group.position.z],
            rotation: [rt.group.rotation.x, rt.group.rotation.y, rt.group.rotation.z],
            scale: [rt.group.scale.x, rt.group.scale.y, rt.group.scale.z],
          };
          if (this.project) {
            const obj = this.project.objects.find((o) => o.id === id);
            if (obj) obj.transform = t;
          }
          this.callbacks.onTransformCommit(id, t);
        }
        this.draggedId = null;
      } else {
        if (attached === this.multiPivot && this.mode === 'object') {
          const roots = this.getSelectedTransformRoots();
          if (roots.length >= 2) {
            this.multiPivot.updateMatrixWorld(true);
            const items = roots.map((id) => {
              const rt = this.runtime.runtimes.get(id)!;
              rt.group.updateMatrixWorld(true);
              const parentInvWorld = rt.group.parent
                ? rt.group.parent.matrixWorld.clone().invert()
                : new THREE.Matrix4();
              return { id, startWorld: rt.group.matrixWorld.clone(), parentInvWorld };
            });
            this.multiDrag = {
              startPivotInv: this.multiPivot.matrixWorld.clone().invert(),
              items,
            };
            this.draggedId = roots[0];
            this.callbacks.onTransformStart?.();
            return;
          }
        }
        if (attached === this.editPivot && this.mode === 'edit') {
          const id = this.selection.objectIds[0];
          const obj = id ? this.project?.objects.find((o) => o.id === id) : null;
          const rt = id ? this.runtime.runtimes.get(id) : null;
          const mesh = obj?.mesh ?? rt?.baseMeshData;
          if (id && rt && mesh) {
            const verts = this.selectedEditVertices(mesh, this.editSelection);
            if (verts.length) {
              rt.group.updateWorldMatrix(true, false);
              this.editPivot.updateMatrixWorld(true);
              const snap = cloneMeshData(mesh);
              this.editDrag = {
                objectId: id,
                snapshot: snap,
                latest: cloneMeshData(snap),
                verts,
                startWorld: rt.group.matrixWorld.clone(),
                startInvWorld: rt.group.matrixWorld.clone().invert(),
                startPivotInv: this.editPivot.matrixWorld.clone().invert(),
              };
              this.draggedId = id;
              this.callbacks.onTransformStart?.();
              return;
            }
          }
        }
        this.draggedId = this.selection.objectIds[0] ?? null;
        this.callbacks.onTransformStart?.();
      }
    });

    this.brushCursor = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.02, 6, 64),
      new THREE.MeshBasicMaterial({ color: ACCENT, depthTest: false, transparent: true, opacity: 0.9 }),
    );
    this.brushCursor.rotation.x = Math.PI / 2;
    this.brushCursor.visible = false;
    this.brushCursor.renderOrder = 20;
    this.brushCursor.userData.helper = true;
    this.scene.add(this.brushCursor);

    this.cursor3dMarker = this.buildCursor3dMarker();
    this.scene.add(this.cursor3dMarker);

    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('prism:system-action', this.onSystemAction);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    canvas.addEventListener('dblclick', this.onDoubleClick);
    this.resize();
    this.loop();
  }

  private syncOrbitEnabled() {
    this.orbit.enabled =
      this.playStatus === 'stopped'
      && !this.dragging
      && !this.orbitLocked
      && !this.boxSelectActive;
  }

  setOrbitLocked(locked: boolean) {
    this.orbitLocked = locked;
    this.syncOrbitEnabled();
  }

  setBoxSelectActive(active: boolean) {
    this.boxSelectActive = active;
    this.syncOrbitEnabled();
  }

  isGizmoDragging(): boolean {
    return this.dragging || Boolean((this.gizmo as any).dragging);
  }

  isGizmoHovered(): boolean {
    return Boolean(this.gizmo.enabled && (this.gizmo as any).axis);
  }

  private getSelectedTransformRoots(): string[] {
    if (!this.project) return [];
    const selectedSet = new Set(this.selection.objectIds);
    const byId = new Map(this.project.objects.map((o) => [o.id, o]));
    const roots: string[] = [];
    for (const id of this.selection.objectIds) {
      const obj = byId.get(id);
      if (!obj || obj.locked) continue;
      const rt = this.runtime.runtimes.get(id);
      if (!rt?.group?.parent || !this.isVisibleInHierarchy(rt.group)) continue;
      // Skip child if one of its ancestors is also selected (avoid double transform)
      let hasSelectedAncestor = false;
      let parentId = obj.parentId;
      while (parentId) {
        if (selectedSet.has(parentId)) {
          hasSelectedAncestor = true;
          break;
        }
        parentId = byId.get(parentId)?.parentId ?? null;
      }
      if (!hasSelectedAncestor) roots.push(id);
    }
    return roots;
  }

  pickGroundOrSurface(clientX: number, clientY: number): Vec3 {
    const is2d = this.project?.engineMode === '2d';
    const floorY = this.project?.physics?.groundY ?? 0;
    const canvasRect = this.canvas.getBoundingClientRect();
    const view = this.resolveRenderView(false);
    const localX = clientX - canvasRect.left - view.rect.x;
    const localY = clientY - canvasRect.top - view.rect.y;
    const rw = Math.max(1, view.rect.width);
    const rh = Math.max(1, view.rect.height);
    this.pointer.set((localX / rw) * 2 - 1, -(localY / rh) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, view.camera);
    if (is2d) {
      const plane2d = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
      const out2d = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(plane2d, out2d)) {
        return [
          Math.max(-100, Math.min(100, out2d.x)),
          Math.max(-100, Math.min(100, out2d.y)),
          0,
        ];
      }
      return [this.cursor3d.x, this.cursor3d.y, 0];
    }
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -floorY);
    const out = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(plane, out)) {
      return [
        Math.max(-40, Math.min(40, out.x)),
        floorY,
        Math.max(-40, Math.min(40, out.z)),
      ];
    }
    return [this.cursor3d.x, floorY, this.cursor3d.z];
  }

  selectObjectsInScreenRect(x1: number, y1: number, x2: number, y2: number): string[] {
    if (!this.project) return [];
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    const canvasRect = this.canvas.getBoundingClientRect();
    const view = this.resolveRenderView(false);
    const left = canvasRect.left + view.rect.x;
    const top = canvasRect.top + view.rect.y;
    const rw = Math.max(1, view.rect.width);
    const rh = Math.max(1, view.rect.height);
    const box = new THREE.Box3();
    const center = new THREE.Vector3();
    const ndc = new THREE.Vector3();
    const hits: string[] = [];

    for (const obj of this.project.objects) {
      if (obj.locked || !obj.visible || obj.ui2d) continue;
      const rt = this.runtime.runtimes.get(obj.id);
      if (!rt || !this.isVisibleInHierarchy(rt.group)) continue;
      rt.group.updateWorldMatrix(true, false);
      box.setFromObject(rt.group);
      if (box.isEmpty()) rt.group.getWorldPosition(center);
      else box.getCenter(center);
      ndc.copy(center).project(view.camera);
      if (ndc.z < -1 || ndc.z > 1) continue;
      const sx = (ndc.x * 0.5 + 0.5) * rw + left;
      const sy = (-ndc.y * 0.5 + 0.5) * rh + top;
      if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
        hits.push(obj.id);
      }
    }
    return hits;
  }

  selectVerticesInScreenRect(objectId: string, x1: number, y1: number, x2: number, y2: number): number[] {
    const rt = this.runtime.runtimes.get(objectId);
    if (!rt?.baseMeshData) return [];
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    const canvasRect = this.canvas.getBoundingClientRect();
    const view = this.resolveRenderView(false);
    const left = canvasRect.left + view.rect.x;
    const top = canvasRect.top + view.rect.y;
    const rw = Math.max(1, view.rect.width);
    const rh = Math.max(1, view.rect.height);
    const mesh = rt.baseMeshData;
    const posArr = this.displayedPositions(rt) ?? mesh.positions;
    const visVerts = mesh.faces.length ? visibleVertices(mesh) : null;
    const count = Math.floor(mesh.positions.length / 3);
    const worldP = new THREE.Vector3();
    const ndcP = new THREE.Vector3();
    const found: number[] = [];

    rt.group.updateWorldMatrix(true, false);
    for (let i = 0; i < count; i++) {
      if (visVerts && !visVerts.has(i)) continue;
      worldP.set(posArr[i * 3] ?? 0, posArr[i * 3 + 1] ?? 0, posArr[i * 3 + 2] ?? 0).applyMatrix4(rt.group.matrixWorld);
      ndcP.copy(worldP).project(view.camera);
      if (ndcP.z < -1 || ndcP.z > 1) continue;
      const sx = (ndcP.x * 0.5 + 0.5) * rw + left;
      const sy = (-ndcP.y * 0.5 + 0.5) * rh + top;
      if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) found.push(i);
    }
    return found;
  }

  private buildCursor3dMarker(): THREE.Group {
    const g = new THREE.Group();
    g.name = 'cursor3dMarker';
    g.userData.helper = true;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.11, 0.135, 24),
      new THREE.MeshBasicMaterial({ color: 0xf43f5e, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.9 }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.renderOrder = 19;
    const ring2 = ring.clone();
    ring2.rotation.x = 0;
    const crossGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.2, 0, 0), new THREE.Vector3(0.2, 0, 0),
      new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0, 0.2, 0),
      new THREE.Vector3(0, 0, -0.2), new THREE.Vector3(0, 0, 0.2),
    ]);
    const cross = new THREE.LineSegments(
      crossGeo,
      new THREE.LineBasicMaterial({ color: 0xf8fafc, depthTest: false, transparent: true, opacity: 0.9 }),
    );
    cross.renderOrder = 20;
    g.add(ring, ring2, cross);
    return g;
  }

  private configureOrbit() {
    const is2d = this.project?.engineMode === '2d';
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.09;
    this.orbit.screenSpacePanning = true;
    this.orbit.enableRotate = !is2d;
    this.orbit.minDistance = 0.01;
    this.orbit.maxDistance = 20000;
    this.orbit.minZoom = 0.05;
    this.orbit.maxZoom = 20;
    this.orbit.minPolarAngle = 0;
    this.orbit.maxPolarAngle = Math.PI;
    this.orbit.zoomToCursor = true;
    this.orbit.mouseButtons = is2d
      ? ({ LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN } as any)
      : ({ LEFT: null, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN } as any);
    this.orbit.touches = is2d
      ? { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN }
      : { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  }

  get camera(): THREE.Camera {
    return this.orthographic ? this.orthoCamera : this.perspCamera;
  }

  setProject(project: Project) {
    this.project = project;
    const nextMode: '2d' | '3d' = project.engineMode === '2d' ? '2d' : '3d';
    const modeChanged = this.lastEngineMode !== nextMode;
    this.lastEngineMode = nextMode;

    const attached = (this.gizmo as any).object as THREE.Object3D | undefined;
    if (attached) {
      const attachedId = attached.userData?.objectId as string | undefined;
      const obj = attachedId ? project.objects.find((o) => o.id === attachedId) : null;
      const oldRt = attachedId ? this.runtime.runtimes.get(attachedId) : null;
      if (!obj || !oldRt || oldRt.kind !== obj.kind || oldRt.group !== attached) {
        this.detachGizmo();
      }
    }
    this.runtime.sync(project);
    this.syncModularSystems(project);
    if (this.playStatus === 'playing') {
      this.psRuntime.syncProjectScripts(project);
    }
    this.configureOrbit();
    if (modeChanged) {
      if (nextMode === '2d') {
        this.mode = 'object';
        this.orbit.target.set(0, 0, 0);
        this.setOrthographic(true);
        this.setView('front');
      } else {
        this.setOrthographic(false);
        this.setView('perspective');
      }
    }
    this.setCameraView(this.cameraView, this.activeCameraId);
    this.refreshSelectionVisuals();
  }

  private sampleWorldGroundHeight(x: number, z: number): number {
    const proj = this.project;
    if (proj) {
      let highest: number | null = null;
      for (const o of proj.objects) {
        if (!o.visible || o.kind !== 'terrain' || !o.terrain) continue;
        const h = sampleTerrainHeight(o.terrain, o.transform, x, z);
        if (h !== null && (highest === null || h > highest)) highest = h;
      }
      if (highest !== null) return highest;
    }
    if (proj?.worldStreaming?.enabled && proj.worldStreaming.autoGenerateTerrain) {
      return sampleStreamingHeight(x, z, proj.worldStreaming.seed);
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

  fractureObject(objectOrConfigId: string): boolean {
    return destructionSystem.fracture(
      objectOrConfigId,
      undefined,
      undefined,
      (id) => this.runtime.runtimes.get(id)?.group,
    );
  }

  triggerExplosion(origin: Vec3, radius = 8, force = 9, damage = 120): number {
    return destructionSystem.applyExplosion(
      new THREE.Vector3(origin[0], origin[1], origin[2]),
      radius,
      force,
      damage,
      (id) => this.runtime.runtimes.get(id)?.group,
    );
  }

  repairDestructibles(): void {
    destructionSystem.repairAll();
  }

  rebakeGI(): void {
    if (this.project) {
      globalIlluminationSystem.setConfig(this.project.globalIllumination);
      globalIlluminationSystem.bake(this.project.objects, this.project.materials);
    }
  }

  emitAiNoise(pos: Vec3, radius = 14, loudness = 1, tag = 'editor_ping'): void {
    this.aiSystem.emitNoise(pos, radius, loudness, tag);
  }

  setQualityTier(tier: QualityTier): void {
    engineSystems.setQualityTier(tier);
    if (this.project) this.syncModularSystems(this.project);
  }

  setReverbPreset(preset: ReverbPreset): void {
    spatialAudioSystem.setReverbPreset(preset);
  }

  previewSpatialAudio(active: boolean): void {
    if (active) spatialAudioSystem.start();
    else spatialAudioSystem.stop();
  }

  getSystemsSnapshot() {
    return {
      qualityTier: engineSystems.getQualityTier(),
      effectiveTier: engineSystems.getEffectiveQualityTier(),
      systems: engineSystems.snapshotMetrics(),
      ai: this.aiSystem.getMetrics(),
      multiplayer: multiplayerSystem.getMetrics(),
      water: waterSystem.getMetrics(),
      proceduralAnim: proceduralAnimationSystem.getMetrics(),
      destruction: destructionSystem.getMetrics(),
      vegetation: vegetationSystem.getMetrics(),
      spatialAudio: spatialAudioSystem.getMetrics(),
      worldStreaming: worldStreamingSystem.getMetrics(),
      globalIllumination: globalIlluminationSystem.getMetrics(),
      profiler: engineProfiler.getSnapshot(),
    };
  }

  applyEditorSettings(s: StoredSettings) {
    if (this.disposed) return;
    // Camera FOV, clipping planes & Orbit dynamics
    let camChanged = false;
    if (Math.abs(this.perspCamera.fov - s.editor.cameraFov) > 0.05) {
      this.perspCamera.fov = s.editor.cameraFov;
      camChanged = true;
    }
    const nextNear = Math.max(0.01, Math.min(2, s.editor.cameraNear || 0.05));
    const nextFar = Math.max(50, Math.min(10000, s.editor.cameraFar || 5000));
    if (Math.abs(this.perspCamera.near - nextNear) > 0.001 || Math.abs(this.perspCamera.far - nextFar) > 0.5) {
      this.perspCamera.near = nextNear;
      this.perspCamera.far = nextFar;
      camChanged = true;
    }
    if (camChanged) this.perspCamera.updateProjectionMatrix();

    this.orbit.dampingFactor = Math.max(0.01, Math.min(0.4, s.editor.orbitDamping));
    const speed = Math.max(0.2, Math.min(5, s.editor.cameraSpeed));
    this.orbit.panSpeed = speed;
    this.orbit.zoomSpeed = s.editor.invertZoom ? -speed : speed;
    this.orbit.rotateSpeed = Math.max(0.4, Math.min(2.2, 0.75 + speed * 0.25));

    // Renderer backend, DPR & resolution scale
    const isSw = detectSoftwareGl();
    const backendCap = s.rendering.rendererBackend === 'compatibility' ? 1.25 : s.rendering.rendererBackend === 'mobile' ? 1.75 : 3;
    const mobileCap = s.rendering.lowPowerMobileMode && isMobileDevice() ? 1.5 : 3;
    this.maxDpr = isSw ? 1 : Math.max(0.5, Math.min(backendCap, mobileCap, s.rendering.maxDpr));
    const resScale = Math.max(0.5, Math.min(1, s.rendering.resolutionScale || 1));
    this.baseResScale = resScale;
    this.perfPrefs = resolveEffectivePerformancePrefs(s.performance);
    if (!this.perfPrefs.dynamicResolution) this.dynRes.reset();
    this.renderer.setPixelRatio(
      Math.min(this.maxDpr, window.devicePixelRatio || 1) * resScale * this.dynRes.currentScale,
    );
    this.postPipeline.setOptimization({ disablePostMsaa: this.perfPrefs.disablePostMsaa });
    this.runtime.applyPerformanceSettings(s.performance, s.resources);

    const tierCfg = QUALITY_PROFILES[engineSystems.getEffectiveQualityTier()];
    const shadowInterval = (s.rendering.lowPowerMobileMode && isMobileDevice())
      ? Math.max(2, tierCfg.shadowUpdateInterval)
      : tierCfg.shadowUpdateInterval;
    this.runtime.setShadowUpdateInterval(shadowInterval);

    // Shadows (enable, type, auto-update, map size, bias, distance)
    const allowShadows = s.rendering.shadowsEnabled && !isSw && s.rendering.rendererBackend !== 'compatibility';
    this.editorShadowOverride = allowShadows;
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

    // Tone mapping, exposure, output color space & environment intensity
    const nextTm =
      s.rendering.toneMapping === 'agx' ? THREE.AgXToneMapping :
      s.rendering.toneMapping === 'reinhard' ? THREE.ReinhardToneMapping :
      s.rendering.toneMapping === 'linear' ? THREE.LinearToneMapping : THREE.ACESFilmicToneMapping;
    if (this.renderer.toneMapping !== nextTm) {
      this.renderer.toneMapping = nextTm;
    }
    this.renderer.toneMappingExposure = s.rendering.exposure;
    const nextColorSpace = s.rendering.outputColorSpace === 'srgb-linear'
      ? THREE.LinearSRGBColorSpace
      : THREE.SRGBColorSpace;
    if (this.renderer.outputColorSpace !== nextColorSpace) {
      this.renderer.outputColorSpace = nextColorSpace;
    }
    this.scene.environmentIntensity = Math.max(0, Math.min(3, s.rendering.environmentIntensity));

    // Fog override
    if (!s.rendering.fogEnabled) {
      if (this.scene.fog) {
        this.savedFog = this.scene.fog;
        this.scene.fog = null;
        this.fogSuppressed = true;
      }
    } else if (this.fogSuppressed) {
      this.scene.fog = this.savedFog;
      this.fogSuppressed = false;
    }

    // Apply live light, shadow map, ambient scaling, frustum culling, and wireframe settings
    const targetMapSize = s.rendering.rendererBackend === 'compatibility'
      ? Math.min(1024, s.rendering.shadowMapSize)
      : s.rendering.shadowMapSize;
    const ambientScale = Math.max(0.2, Math.min(2.5, s.rendering.ambientIntensityScale || 1));
    const shadowDist = Math.max(10, Math.min(200, s.rendering.shadowDistance || 40));
    const wantWire = Boolean(s.debug.showWireframeOverlay);

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.AmbientLight || obj instanceof THREE.HemisphereLight) {
        if (typeof obj.userData.__baseIntensity !== 'number') {
          obj.userData.__baseIntensity = obj.intensity;
        }
        obj.intensity = obj.userData.__baseIntensity * ambientScale;
      }
      if (obj instanceof THREE.DirectionalLight || obj instanceof THREE.SpotLight || obj instanceof THREE.PointLight) {
        if (obj.shadow) {
          obj.shadow.bias = s.rendering.shadowBias;
          obj.shadow.normalBias = s.rendering.shadowNormalBias;
          if (obj.shadow.mapSize.x !== targetMapSize || obj.shadow.mapSize.y !== targetMapSize) {
            obj.shadow.mapSize.set(targetMapSize, targetMapSize);
            if (obj.shadow.map) {
              obj.shadow.map.dispose();
              obj.shadow.map = null;
            }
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
      }
      if (obj instanceof THREE.Mesh && !obj.userData?.helper) {
        obj.frustumCulled = s.rendering.frustumCulling;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && 'wireframe' in m) {
            const mat = m as THREE.MeshStandardMaterial;
            if (typeof mat.userData.__origWireframe !== 'boolean') {
              mat.userData.__origWireframe = Boolean(mat.wireframe);
            }
            mat.wireframe = wantWire ? true : mat.userData.__origWireframe;
          }
        }
      }
    });

    // Frame pacing & background pause
    this.targetFpsCap = s.rendering.targetFps;
    this.pauseWhenUnfocused = s.rendering.pauseWhenUnfocused;

    // Live grid, snap steps & sync
    if (this.lastDefaultGridPref === null || this.lastDefaultGridPref !== s.editor.defaultGridVisible) {
      this.lastDefaultGridPref = s.editor.defaultGridVisible;
      this.showGrid = s.editor.defaultGridVisible;
    }
    this.runtime.setGridVisible(this.showGrid);
    this.applyGizmoSnapSettings(s);
    if (this.project) {
      this.runtime.sync(this.project);
    }
  }

  private applyGizmoSnapSettings(s?: StoredSettings) {
    const ed = (s ?? useSettings.getState()).editor;
    const posStep = Math.max(0.01, ed.gizmoSnapStep || 0.25);
    const rotRad = (Math.max(1, ed.snapAngleDeg || 15) * Math.PI) / 180;
    const scaleStep = Math.max(0.01, ed.scaleSnapStep || 0.1);
    this.gizmo.setTranslationSnap(this.snapEnabled ? posStep : null);
    this.gizmo.setRotationSnap(this.snapEnabled ? rotRad : null);
    this.gizmo.setScaleSnap(this.snapEnabled ? scaleStep : null);
  }

  runMemoryCleanup(): MemoryCleanupResult {
    const freedRegistryAssets = assetManager.pruneUnused();
    const gpu = this.runtime.pruneUnusedGpuMemory();
    const freedPostBuffers = !this.getEffectivePostSettings()?.bloomEnabled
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

  getDebugStats() {
    const info = this.renderer.info;
    return {
      fps: Math.round(this.editorFpsEstimate || clock.fps || 0),
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      objects: this.project?.objects.length ?? 0,
    };
  }

  setState(input: Partial<EditorStateInput>) {
    let modeChanged = false;
    if (input.mode !== undefined && input.mode !== this.mode) { this.mode = input.mode; modeChanged = true; }
    if (input.tool !== undefined) this.tool = input.tool;
    if (input.shading !== undefined && input.shading !== this.runtime.shading) this.runtime.setShading(input.shading);
    if (input.showOverlays !== undefined) this.showOverlays = input.showOverlays;
    if (input.showGrid !== undefined) { this.showGrid = input.showGrid; this.runtime.setGridVisible(input.showGrid); }
    if (input.showColliders !== undefined) this.runtime.setShowColliders(input.showColliders);
    if (input.selectedCollider !== undefined) this.runtime.setSelectedCollider(input.selectedCollider);
    if (input.cameraView !== undefined || input.activeCameraId !== undefined) {
      this.setCameraView(input.cameraView ?? this.cameraView, input.activeCameraId !== undefined ? input.activeCameraId : this.activeCameraId);
    }
    if (input.orthographic !== undefined && input.orthographic !== this.orthographic) this.setOrthographic(input.orthographic);
    if (input.selection) this.selection = input.selection;
    if (input.editSelection) this.editSelection = input.editSelection;
    if (input.transformMode !== undefined) this.setTransformMode(input.transformMode);
    if (input.transformSpace !== undefined) this.gizmo.setSpace(input.transformSpace);
    if (input.pivotMode !== undefined) this.pivotMode = input.pivotMode;
    if (input.cursor3d !== undefined) {
      this.cursor3d.set(input.cursor3d[0], input.cursor3d[1], input.cursor3d[2]);
      this.cursor3dMarker.position.copy(this.cursor3d);
    }
    if (input.snap !== undefined) {
      this.snapEnabled = Boolean(input.snap);
      this.applyGizmoSnapSettings();
    }
    if (modeChanged) {
      this.runtime.setEditorMode(this.mode);
      if (this.project) this.runtime.applyAnimation(this.activeAction(), clock.frame);
    }
    this.refreshSelectionVisuals();
  }

  setCameraView(enabled: boolean, cameraId: string | null) {
    this.cameraView = enabled;
    this.activeCameraId = cameraId;
  }

  setCameraPipEnabled(enabled: boolean) {
    this.cameraPipEnabled = enabled;
  }

  getEditorCameraPose(): { position: Vec3; rotation: Vec3 } {
    this.camera.updateMatrixWorld();
    const pos = this.camera.position;
    const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'XYZ');
    return {
      position: [pos.x, pos.y, pos.z],
      rotation: [e.x, e.y, e.z],
    };
  }

  setOrthographic(on: boolean) {
    if (on === this.orthographic) return;
    const prev = this.camera as THREE.PerspectiveCamera;
    this.orthographic = on;
    const next = this.camera;
    next.position.copy(prev.position);
    next.quaternion.copy(prev.quaternion);
    if (next instanceof THREE.OrthographicCamera) {
      const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
      next.left = -3.2 * aspect; next.right = 3.2 * aspect;
      next.top = 3.2; next.bottom = -3.2;
      next.updateProjectionMatrix();
    }
    const target = this.orbit.target.clone();
    this.orbit.removeEventListener('start', this.onOrbitStart);
    this.orbit.dispose();
    this.orbit = new OrbitControls(next, this.canvas);
    this.configureOrbit();
    this.orbit.target.copy(target);
    this.orbit.update();
    this.orbit.addEventListener('start', this.onOrbitStart);
    this.gizmo.camera = next;
    this.refreshSelectionVisuals();
  }

  private isVisibleInHierarchy(obj: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  }

  setPlayMode(opts: { status: PlayModeStatus; clean: boolean; useActiveCamera: boolean; targetId: string | null }) {
    const prevStatus = this.playStatus;
    const prevClean = this.playClean;
    this.playStatus = opts.status;
    this.playClean = opts.clean;
    this.playUseActiveCam = opts.useActiveCamera;
    this.playTargetId = opts.targetId;
    if (prevStatus !== opts.status) {
      this.axisAnim.active = false;
      const hadDamping = this.orbit.enableDamping;
      this.orbit.enableDamping = false;
      this.orbit.update();
      this.orbit.enableDamping = hadDamping;
    }
    this.syncOrbitEnabled();

    if (opts.status === 'stopped') {
      this.playKeys.clear();
      clearAllMobileControls();
      this.fpsFrames = 0;
      this.fpsLastAt = 0;
      this.bpCameraOverrideId = null;
      this.scriptControlledCamera = false;
      this.bpPlayerOverrideId = null;
      this.bpActionOverride = null;
      this.bpBloomOverride = null;
      this.bpPostFxOverride = null;
      this.bpExposureOverride = null;
      this.playElapsedSec = 0;
      this.shakeTimeLeft = 0;
      this.shakeIntensity = 0;
      this.shakeDuration = 0;
      this.blueprintRunner.reset();
      this.psRuntime.reset();
      resourceRuntimeEngine.reset();
      spatialAudioSystem.stop();
      destructionSystem.repairAll();
      proceduralAnimationSystem.reset();
      this.engineCore.stopSession(this.project?.id ?? 'editor');
    } else if (prevStatus === 'stopped') {
      clearAllMobileControls();
      this.bpCameraOverrideId = null;
      this.scriptControlledCamera = false;
      this.bpPlayerOverrideId = null;
      this.bpActionOverride = null;
      this.bpBloomOverride = null;
      this.bpPostFxOverride = null;
      this.bpExposureOverride = null;
      this.playElapsedSec = 0;
      this.shakeTimeLeft = 0;
      this.shakeIntensity = 0;
      this.shakeDuration = 0;
      this.blueprintRunner.reset();
      this.psRuntime.reset();
      resourceRuntimeEngine.reset();
      if (this.project) {
        this.aiSystem.reset(this.project);
        this.syncModularSystems(this.project);
        if ((this.project.spatialEmitters?.length ?? 0) > 0) {
          spatialAudioSystem.start();
        }
        this.engineCore.startSession(this.project.id);
      }
    }

    if (prevStatus !== opts.status || prevClean !== opts.clean) {
      const hideHelpers = opts.status !== 'stopped';
      this.runtime.setPlayHelpersHidden(hideHelpers, hideHelpers ? false : this.showGrid);
      if (!hideHelpers) {
        this.runtime.setHelpersVisible(this.showOverlays);
        this.runtime.setGridVisible(this.showGrid);
      }
      if (hideHelpers) {
        this.detachGizmo();
      }
      this.refreshSelectionVisuals();
      if (hideHelpers) {
        for (const box of this.boxes.values()) box.visible = false;
        for (const e of this.selectionEdges.values()) e.visible = false;
        this.editOverlay.visible = false;
        this.brushCursor.visible = false;
      }
    }
    if (prevStatus !== opts.status) {
      this.resize();
      this.renderNow();
    }
  }

  setPlayKeys(keys: Iterable<string>) {
    this.playKeys = new Set(keys);
  }

  getBlueprintDebugSnapshot(blueprintId: string, blueprint?: BlueprintGraph): BlueprintDebugSnapshot {
    return this.blueprintRunner.getDebugSnapshot(blueprintId, blueprint);
  }

  getPsDebugSnapshot(): PsDebugSnapshot {
    return this.psRuntime.getDebugSnapshot();
  }

  setPsPaused(paused: boolean) {
    this.psRuntime.setPaused(paused);
  }

  stepPsFrame(dt = 1 / 60): boolean {
    return this.psRuntime.stepSingleFrame(dt);
  }

  reloadPsScript(script: PrismScriptAsset): boolean {
    return this.psRuntime.reloadScript(script);
  }

  togglePsBreakpoint(moduleName: string, line: number): number[] {
    return this.psRuntime.toggleBreakpoint(moduleName, line);
  }

  clearPsLogs() {
    this.psRuntime.clearLogs();
  }

  resetPlayRuntime(restoreFrame?: number) {
    const targetFrame = restoreFrame ?? clock.frame;
    this.bpCameraOverrideId = null;
    this.scriptControlledCamera = false;
    this.bpPlayerOverrideId = null;
    this.bpActionOverride = null;
    this.bpBloomOverride = null;
    this.bpPostFxOverride = null;
    this.bpExposureOverride = null;
    this.playElapsedSec = 0;
    this.shakeTimeLeft = 0;
    this.shakeIntensity = 0;
    this.shakeDuration = 0;
    this.blueprintRunner.reset();
    this.psRuntime.reset();
    usePlayMode.getState().clearUi2DOverrides();
    destructionSystem.repairAll();
    proceduralAnimationSystem.reset();
    if (this.project) {
      this.aiSystem.reset(this.project);
      this.syncModularSystems(this.project);
    }
    this.runtime.resetPlayState();
    if (this.project) {
      this.runtime.applyAnimation(this.activeAction(), targetFrame);
    }
    this.lastFrame = targetFrame;
  }

  triggerPlayJump(): boolean {
    return this.runtime.triggerPlayJump(this.playTargetId);
  }

  triggerPlayImpulse(objectId?: string | null): boolean {
    const id = objectId ?? this.playTargetId;
    if (!id) return false;
    const view = this.resolveRenderView(false);
    view.camera.getWorldDirection(this.playRayDir);
    return this.runtime.applyPlayImpulse(id, this.playRayDir, 7.2, 2.6);
  }

  private selectedEditVertices(mesh: MeshData, sel: SelectionState): number[] {
    const out = new Set<number>();
    const maxV = Math.floor(mesh.positions.length / 3);
    for (const v of sel.vertices) {
      if (v >= 0 && v < maxV) out.add(v);
    }
    if (sel.edges.length) {
      const em = edgesOf(mesh);
      for (const ek of sel.edges) {
        const pair = em.get(ek);
        if (pair) {
          if (pair[0] >= 0 && pair[0] < maxV) out.add(pair[0]);
          if (pair[1] >= 0 && pair[1] < maxV) out.add(pair[1]);
        }
      }
    }
    if (sel.faces.length) {
      const hidden = new Set(mesh.hiddenFaces ?? []);
      for (const fi of sel.faces) {
        if (hidden.has(fi)) continue;
        const f = mesh.faces[fi];
        if (!f) continue;
        for (const v of f) {
          if (v >= 0 && v < maxV) out.add(v);
        }
      }
    }
    return [...out];
  }

  private displayedPositions(rt: { baseMeshData?: MeshData; skin?: unknown; mesh?: THREE.Mesh }): ArrayLike<number> | null {
    if (!rt.baseMeshData) return null;
    if (rt.skin && rt.mesh) {
      const attr = rt.mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (attr && attr.count * 3 === rt.baseMeshData.positions.length) {
        return attr.array as Float32Array;
      }
    }
    return rt.baseMeshData.positions;
  }

  private visibleEdgeMap(mesh: MeshData): Map<string, [number, number]> {
    const hidden = new Set(mesh.hiddenFaces ?? []);
    const map = new Map<string, [number, number]>();
    mesh.faces.forEach((f, fi) => {
      if (hidden.has(fi)) return;
      for (let i = 0; i < f.length; i++) {
        const a = f[i];
        const b = f[(i + 1) % f.length];
        const k = a < b ? `${a}_${b}` : `${b}_${a}`;
        if (!map.has(k)) map.set(k, [Math.min(a, b), Math.max(a, b)]);
      }
    });
    return map;
  }

  private resolveGizmoTarget(): THREE.Object3D | null {
    if (this.playStatus !== 'stopped') return null;
    if (!this.showOverlays || this.transformMode === 'none') return null;
    if (!this.project || this.selection.objectIds.length === 0) return null;
    const id = this.selection.objectIds[0];
    const obj = this.project.objects.find((o) => o.id === id);
    if (!obj || obj.locked || obj.ui2d) return null;
    const rt = this.runtime.runtimes.get(id);
    if (!rt?.group?.parent) return null;
    if (!this.isVisibleInHierarchy(rt.group)) return null;
    if (this.mode === 'edit') {
      if (!rt.baseMeshData) return null;
      const verts = this.selectedEditVertices(rt.baseMeshData, this.editSelection);
      if (!verts.length) return null;
      if (!this.editDrag) {
        const posArr = this.displayedPositions(rt) ?? rt.baseMeshData.positions;
        let sx = 0, sy = 0, sz = 0;
        for (const v of verts) {
          sx += posArr[v * 3] ?? 0;
          sy += posArr[v * 3 + 1] ?? 0;
          sz += posArr[v * 3 + 2] ?? 0;
        }
        const n = verts.length || 1;
        const worldCenter = new THREE.Vector3(sx / n, sy / n, sz / n);
        rt.group.updateWorldMatrix(true, false);
        rt.group.localToWorld(worldCenter);
        if (this.pivotMode === 'cursor') worldCenter.copy(this.cursor3d);
        else if (this.pivotMode === 'origin') rt.group.getWorldPosition(worldCenter);
        if (this.editPivot.parent !== this.scene) this.scene.add(this.editPivot);
        this.editPivot.position.copy(worldCenter);
        this.editPivot.quaternion.set(0, 0, 0, 1);
        this.editPivot.scale.set(1, 1, 1);
      }
      return this.editPivot;
    }
    if (this.mode !== 'object') return null;
    const roots = this.getSelectedTransformRoots();
    if (!roots.length) return null;
    if (roots.length === 1) {
      return this.runtime.runtimes.get(roots[0])?.group ?? null;
    }
    if (!this.multiDrag) {
      const center = new THREE.Vector3();
      const tmp = new THREE.Vector3();
      if (this.pivotMode === 'cursor') {
        center.copy(this.cursor3d);
      } else if (this.pivotMode === 'active') {
        const activeRt = this.runtime.runtimes.get(roots[0]);
        activeRt?.group.getWorldPosition(center);
      } else {
        for (const rid of roots) {
          const r = this.runtime.runtimes.get(rid);
          if (!r) continue;
          r.group.getWorldPosition(tmp);
          center.add(tmp);
        }
        center.divideScalar(roots.length);
      }
      if (this.multiPivot.parent !== this.scene) this.scene.add(this.multiPivot);
      this.multiPivot.position.copy(center);
      this.multiPivot.quaternion.set(0, 0, 0, 1);
      this.multiPivot.scale.set(1, 1, 1);
      this.multiPivot.updateMatrixWorld(true);
    }
    return this.multiPivot;
  }

  private detachGizmo() {
    this.gizmo.detach();
    this.gizmo.enabled = false;
    this.gizmoHelper.visible = false;
  }

  private syncGizmoAxes() {
    const is2d = this.project?.engineMode === '2d';
    if (!is2d) {
      this.gizmo.showX = true;
      this.gizmo.showY = true;
      this.gizmo.showZ = true;
    } else if (this.transformMode === 'rotate') {
      this.gizmo.showX = false;
      this.gizmo.showY = false;
      this.gizmo.showZ = true;
    } else {
      this.gizmo.showX = true;
      this.gizmo.showY = true;
      this.gizmo.showZ = false;
    }
  }

  setTransformMode(mode: 'translate' | 'rotate' | 'scale' | 'none') {
    this.transformMode = mode;
    if (mode === 'none') this.detachGizmo();
    else {
      this.gizmo.setMode(mode);
      this.syncGizmoAxes();
      this.attachGizmo();
    }
  }

  private attachGizmo() {
    const target = this.resolveGizmoTarget();
    if (!target) {
      this.detachGizmo();
      return;
    }
    this.syncGizmoAxes();
    this.gizmo.enabled = true;
    this.gizmo.attach(target);
    this.gizmoHelper.visible = !this.outputMode;
  }

  private activeAction() {
    if (!this.project) return undefined;
    return this.project.actions.find((a) => a.id === this.project!.activeActionId) ?? this.project.actions[0];
  }

  refreshSelectionVisuals() {
    for (const box of this.boxes.values()) { box.removeFromParent(); box.geometry.dispose(); }
    this.boxes.clear();
    for (const e of this.selectionEdges.values()) { e.removeFromParent(); e.geometry.dispose(); }
    this.selectionEdges.clear();
    this.editOverlay.clear();
    this.editOverlay.removeFromParent();
    this.runtime.setHelpersVisible(this.showOverlays);
    this.runtime.setSelectedIds(this.selection.objectIds);

    for (const id of this.selection.objectIds) {
      const obj = this.project?.objects.find((o) => o.id === id);
      if (obj?.ui2d) continue;
      const rt = this.runtime.runtimes.get(id);
      if (!rt) continue;
      // Meshes use the crisp GPU silhouette Outline in SceneRuntime; non-mesh nodes show a clean bounding box helper.
      const hasMeshOutline = rt.kind === 'mesh' && Boolean(rt.mesh);
      if (rt.kind !== 'light' && !hasMeshOutline) {
        const box = new THREE.BoxHelper(rt.group, 0x35d6c8);
        box.userData.helper = true;
        box.material.depthTest = false;
        box.material.transparent = true;
        box.material.opacity = 0.85;
        box.renderOrder = 8;
        this.scene.add(box);
        this.boxes.set(id, box);
      }
    }

    const primary = this.selection.objectIds[0];
    if (primary && this.mode === 'edit') this.buildEditOverlay(primary);
    for (const rt of this.runtime.runtimes.values()) {
      if (rt.armature) rt.armature.selectedBoneId = this.mode === 'pose' && this.selection.objectIds[0] === rt.id ? this.selection.boneId : null;
    }
    this.runtime.updateSkeleton();
    this.attachGizmo();
  }

  setSelection(sel: SelectionState) {
    this.selection = sel;
    this.refreshSelectionVisuals();
  }

  setEditSelection(sel: SelectionState) {
    this.editSelection = sel;
    this.selection = sel;
    this.editOverlay.clear();
    if (sel.objectIds[0] && this.mode === 'edit') this.buildEditOverlay(sel.objectIds[0]);
    this.attachGizmo();
  }

  private buildEditOverlay(objectId: string) {
    const rt = this.runtime.runtimes.get(objectId);
    if (!rt?.baseMeshData) return;
    const mesh = rt.baseMeshData;
    const posArr = this.displayedPositions(rt) ?? mesh.positions;
    const sel = this.editSelection;
    const hiddenSet = new Set(mesh.hiddenFaces ?? []);
    const visVertSet = mesh.faces.length ? visibleVertices(mesh) : new Set(Array.from({ length: Math.floor(mesh.positions.length / 3) }, (_, i) => i));
    const visVerts = [...visVertSet];
    const selectedVerts = new Set(sel.vertices);

    const pointGeo = new THREE.BufferGeometry();
    const pos = new Float32Array(visVerts.length * 3);
    const col = new Float32Array(visVerts.length * 3);
    for (let idx = 0; idx < visVerts.length; idx++) {
      const i = visVerts[idx];
      pos[idx * 3] = posArr[i * 3] ?? 0;
      pos[idx * 3 + 1] = posArr[i * 3 + 1] ?? 0;
      pos[idx * 3 + 2] = posArr[i * 3 + 2] ?? 0;
      const c = selectedVerts.has(i) ? [0.64, 0.56, 1] : [0.55, 0.6, 0.7];
      col[idx * 3] = c[0]; col[idx * 3 + 1] = c[1]; col[idx * 3 + 2] = c[2];
    }
    pointGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pointGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const points = new THREE.Points(pointGeo, new THREE.PointsMaterial({
      size: 0.042, sizeAttenuation: true, vertexColors: true, depthTest: false, transparent: true, opacity: 0.95,
    }));
    points.renderOrder = 9;
    points.userData.helper = true;
    this.editOverlay.add(points);

    const visEdges = this.visibleEdgeMap(mesh);
    const edgePos: number[] = [];
    const selEdgePos: number[] = [];
    const selectedEdges = new Set(sel.edges);
    for (const [k, [a, b]] of visEdges) {
      const target = selectedEdges.has(k) ? selEdgePos : edgePos;
      target.push(
        posArr[a * 3] ?? 0, posArr[a * 3 + 1] ?? 0, posArr[a * 3 + 2] ?? 0,
        posArr[b * 3] ?? 0, posArr[b * 3 + 1] ?? 0, posArr[b * 3 + 2] ?? 0,
      );
    }
    if (edgePos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(edgePos, 3));
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x4d586c, transparent: true, opacity: 0.55, depthTest: false }));
      l.userData.helper = true;
      this.editOverlay.add(l);
    }
    if (selEdgePos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(selEdgePos, 3));
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: ACCENT, depthTest: false }));
      l.userData.helper = true;
      this.editOverlay.add(l);
    }
    if (sel.faces.length) {
      const vp: number[] = [];
      for (const fi of sel.faces) {
        if (hiddenSet.has(fi)) continue;
        const f = mesh.faces[fi];
        if (!f) continue;
        for (let i = 1; i < f.length - 1; i++) {
          for (const v of [f[0], f[i], f[i + 1]]) {
            vp.push(posArr[v * 3] ?? 0, posArr[v * 3 + 1] ?? 0, posArr[v * 3 + 2] ?? 0);
          }
        }
      }
      if (vp.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3));
        const faceMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
          color: ACCENT, transparent: true, opacity: 0.34, depthTest: false, side: THREE.DoubleSide,
        }));
        faceMesh.userData.helper = true;
        faceMesh.renderOrder = 6;
        this.editOverlay.add(faceMesh);
      }
    }
    rt.group.add(this.editOverlay);
    this.editOverlay.position.set(0, 0, 0);
    this.editOverlay.rotation.set(0, 0, 0);
    this.editOverlay.scale.set(1, 1, 1);
  }

  setBrushCursor(point: THREE.Vector3 | null, normal: THREE.Vector3 | null, radius: number) {
    if (!point) { this.brushCursor.visible = false; return; }
    this.brushCursor.visible = true;
    this.brushCursor.position.copy(point);
    if (normal) {
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.clone().normalize());
      this.brushCursor.quaternion.copy(q);
    }
    this.brushCursor.scale.setScalar(Math.max(0.01, radius));
  }

  private ndc(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    return rect;
  }

  raycastScene(clientX: number, clientY: number) {
    const canvasRect = this.canvas.getBoundingClientRect();
    const view = this.resolveRenderView(false);
    const localX = clientX - canvasRect.left - view.rect.x;
    const localY = clientY - canvasRect.top - view.rect.y;
    const rw = Math.max(1, view.rect.width);
    const rh = Math.max(1, view.rect.height);
    this.pointer.set((localX / rw) * 2 - 1, -(localY / rh) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, view.camera);
    const hits = this.raycaster.intersectObjects(this.runtime.getPickables(), false);
    if (!hits.length) return null;
    const hit = hits[0];
    const objectId = (hit.object.userData.objectId as string) ?? null;
    if (!objectId) return null;
    const rt = this.runtime.runtimes.get(objectId);
    const local = rt ? rt.group.worldToLocal(hit.point.clone()) : hit.point.clone();
    let normal = new THREE.Vector3(0, 1, 0);
    if (hit.face) {
      normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    }
    return { objectId, point: hit.point.clone(), localPoint: local, normal, faceIndex: hit.faceIndex ?? -1 };
  }

  raycastCollider(clientX: number, clientY: number): { objectId: string; colliderId: string; point: THREE.Vector3 } | null {
    const pickables = this.runtime.getColliderPickables();
    if (!pickables.length) return null;
    const canvasRect = this.canvas.getBoundingClientRect();
    const view = this.resolveRenderView(false);
    const localX = clientX - canvasRect.left - view.rect.x;
    const localY = clientY - canvasRect.top - view.rect.y;
    const rw = Math.max(1, view.rect.width);
    const rh = Math.max(1, view.rect.height);
    this.pointer.set((localX / rw) * 2 - 1, -(localY / rh) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, view.camera);
    const hits = this.raycaster.intersectObjects(pickables, false);
    if (!hits.length) return null;
    const hit = hits[0];
    const objectId = (hit.object.userData.objectId as string) ?? null;
    const colliderId = (hit.object.userData.colliderId as string) ?? null;
    if (!objectId || !colliderId) return null;
    return { objectId, colliderId, point: hit.point.clone() };
  }

  raycastObject(objectId: string, clientX: number, clientY: number) {
    const rt = this.runtime.runtimes.get(objectId);
    const target = rt?.terrainMesh ?? rt?.mesh;
    if (!rt || !target || !this.isVisibleInHierarchy(rt.group)) return null;
    const canvasRect = this.canvas.getBoundingClientRect();
    const view = this.resolveRenderView(false);
    const localX = clientX - canvasRect.left - view.rect.x;
    const localY = clientY - canvasRect.top - view.rect.y;
    const rw = Math.max(1, view.rect.width);
    const rh = Math.max(1, view.rect.height);
    this.pointer.set((localX / rw) * 2 - 1, -(localY / rh) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, view.camera);
    const hits = this.raycaster.intersectObject(target, false);
    if (!hits.length) return null;
    const hit = hits[0];
    const local = rt.group.worldToLocal(hit.point.clone());
    let normal = new THREE.Vector3(0, 1, 0);
    if (hit.face) {
      normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    }
    return { objectId, point: hit.point.clone(), localPoint: local, normal, faceIndex: hit.faceIndex ?? -1 };
  }

  pickVertex(objectId: string, clientX: number, clientY: number, threshold = 13): number | null {
    const rt = this.runtime.runtimes.get(objectId);
    if (!rt?.baseMeshData) return null;
    const canvasRect = this.canvas.getBoundingClientRect();
    const view = this.resolveRenderView(false);
    const cam = view.camera;
    const camWorld = cam.getWorldPosition(new THREE.Vector3());
    const hit = this.raycastScene(clientX, clientY);
    const maxCamDist = hit && hit.objectId === objectId ? hit.point.distanceTo(camWorld) + 0.12 : Infinity;
    const mesh = rt.baseMeshData;
    const posArr = this.displayedPositions(rt) ?? mesh.positions;
    const visVerts = mesh.faces.length ? visibleVertices(mesh) : null;
    const left = canvasRect.left + view.rect.x;
    const top = canvasRect.top + view.rect.y;
    const rw = Math.max(1, view.rect.width);
    const rh = Math.max(1, view.rect.height);

    rt.group.updateWorldMatrix(true, false);
    const worldP = new THREE.Vector3();
    const ndcP = new THREE.Vector3();
    let best = -1;
    let bestScore = Infinity;
    const count = Math.floor(mesh.positions.length / 3);
    for (let i = 0; i < count; i++) {
      if (visVerts && !visVerts.has(i)) continue;
      worldP.set(posArr[i * 3] ?? 0, posArr[i * 3 + 1] ?? 0, posArr[i * 3 + 2] ?? 0).applyMatrix4(rt.group.matrixWorld);
      const camDist = worldP.distanceTo(camWorld);
      if (camDist > maxCamDist) continue;
      ndcP.copy(worldP).project(cam);
      if (ndcP.z < -1 || ndcP.z > 1) continue;
      const sx = (ndcP.x * 0.5 + 0.5) * rw + left;
      const sy = (-ndcP.y * 0.5 + 0.5) * rh + top;
      const d = Math.hypot(sx - clientX, sy - clientY);
      if (d <= threshold) {
        const score = d + camDist * 0.01;
        if (score < bestScore) { bestScore = score; best = i; }
      }
    }
    return best >= 0 ? best : null;
  }

  pickEdge(objectId: string, clientX: number, clientY: number, threshold = 11): string | null {
    const rt = this.runtime.runtimes.get(objectId);
    if (!rt?.baseMeshData) return null;
    const canvasRect = this.canvas.getBoundingClientRect();
    const view = this.resolveRenderView(false);
    const cam = view.camera;
    const camWorld = cam.getWorldPosition(new THREE.Vector3());
    const hit = this.raycastScene(clientX, clientY);
    const maxCamDist = hit && hit.objectId === objectId ? hit.point.distanceTo(camWorld) + 0.14 : Infinity;
    const mesh = rt.baseMeshData;
    const posArr = this.displayedPositions(rt) ?? mesh.positions;
    const left = canvasRect.left + view.rect.x;
    const top = canvasRect.top + view.rect.y;
    const rw = Math.max(1, view.rect.width);
    const rh = Math.max(1, view.rect.height);

    rt.group.updateWorldMatrix(true, false);
    const project = (idx: number) => {
      const world = new THREE.Vector3(
        posArr[idx * 3] ?? 0, posArr[idx * 3 + 1] ?? 0, posArr[idx * 3 + 2] ?? 0,
      ).applyMatrix4(rt.group.matrixWorld);
      const ndc = world.clone().project(cam);
      return {
        x: (ndc.x * 0.5 + 0.5) * rw + left,
        y: (-ndc.y * 0.5 + 0.5) * rh + top,
        z: ndc.z,
        world,
      };
    };
    let best: string | null = null;
    let bestScore = Infinity;
    const mid = new THREE.Vector3();
    for (const [k, [a, b]] of this.visibleEdgeMap(mesh)) {
      const pa = project(a), pb = project(b);
      if (pa.z < -1 || pa.z > 1 || pb.z < -1 || pb.z > 1) continue;
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((clientX - pa.x) * dx + (clientY - pa.y) * dy) / len2));
      const d = Math.hypot(pa.x + dx * t - clientX, pa.y + dy * t - clientY);
      if (d <= threshold) {
        mid.lerpVectors(pa.world, pb.world, t);
        const camDist = mid.distanceTo(camWorld);
        if (camDist > maxCamDist) continue;
        const score = d + camDist * 0.01;
        if (score < bestScore) { bestScore = score; best = k; }
      }
    }
    return best;
  }

  pickBone(clientX: number, clientY: number, threshold = 14): { objectId: string; boneId: string } | null {
    const rect = this.ndc(clientX, clientY);
    const cam = this.camera;
    let best: { objectId: string; boneId: string } | null = null;
    let bestD = threshold;
    for (const rt of this.runtime.runtimes.values()) {
      if (!rt.armature) continue;
      for (const boneId of rt.armature.bones.keys()) {
        const seg = rt.armature.boneWorldSegment(boneId);
        if (!seg) continue;
        const pa = seg[0].clone().project(cam);
        const pb = seg[1].clone().project(cam);
        const ax = (pa.x * 0.5 + 0.5) * rect.width + rect.left;
        const ay = (-pa.y * 0.5 + 0.5) * rect.height + rect.top;
        const bx = (pb.x * 0.5 + 0.5) * rect.width + rect.left;
        const by = (-pb.y * 0.5 + 0.5) * rect.height + rect.top;
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((clientX - ax) * dx + (clientY - ay) * dy) / len2));
        const d = Math.hypot(ax + dx * t - clientX, ay + dy * t - clientY);
        if (d < bestD) { bestD = d; best = { objectId: rt.id, boneId }; }
      }
    }
    return best;
  }

  private onPointerDown = (e: PointerEvent) => {
    this.activePointerIds.add(e.pointerId);
    if (this.activePointerIds.size >= 2) {
      this.multiTouchOccurred = true;
    }
    this.downPos = { x: e.clientX, y: e.clientY };
  };

  private onPointerCancel = (e: PointerEvent) => {
    this.activePointerIds.delete(e.pointerId);
    if (this.activePointerIds.size === 0) this.multiTouchOccurred = false;
  };

  private onPointerUp = (e: PointerEvent) => {
    this.activePointerIds.delete(e.pointerId);
    const wasMultiTouch = this.multiTouchOccurred;
    if (this.activePointerIds.size === 0) this.multiTouchOccurred = false;

    if (e.button !== 0 || wasMultiTouch || this.boxSelectActive) return;
    const tolerance = e.pointerType === 'touch' ? 10 : 6;
    const dist = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
    if (dist > tolerance || this.dragging) return;
    if (this.playStatus !== 'stopped') return;
    if (this.mode !== 'object') {
      if (this.mode === 'pose') {
        const bone = this.pickBone(e.clientX, e.clientY, e.pointerType === 'touch' ? 22 : 14);
        if (bone) this.callbacks.onBoneSelect?.(bone.objectId, bone.boneId);
      }
      return;
    }
    const hit = this.raycastScene(e.clientX, e.clientY);
    const colHit = this.runtime.showColliders ? this.raycastCollider(e.clientX, e.clientY) : null;
    if (hit) {
      let targetId = hit.objectId;
      // Alt+Click selects root hierarchy (whole character/model instead of individual part)
      if (e.altKey && this.project) {
        let cur = this.project.objects.find((o) => o.id === targetId);
        while (cur?.parentId) {
          const parent = this.project.objects.find((o) => o.id === cur!.parentId);
          if (!parent) break;
          cur = parent;
        }
        if (cur) targetId = cur.id;
      }
      this.callbacks.onSelect([targetId], e.shiftKey);
      if (colHit && colHit.objectId === targetId) {
        this.callbacks.onColliderSelect?.(targetId, colHit.colliderId);
      } else if (!e.altKey && this.runtime.showColliders) {
        const hitObj = this.project?.objects.find((o) => o.id === targetId);
        const firstCol = hitObj?.physics?.colliders?.[0] ?? hitObj?.physics?.collider;
        const firstColId = firstCol ? (firstCol.id ?? 'col_0') : (hitObj?.kind === 'terrain' ? 'terrain_col' : null);
        this.callbacks.onColliderSelect?.(targetId, firstColId);
      }
    } else if (colHit) {
      this.callbacks.onSelect([colHit.objectId], e.shiftKey);
      this.callbacks.onColliderSelect?.(colHit.objectId, colHit.colliderId);
    } else {
      this.callbacks.onSelect([], e.shiftKey);
      this.callbacks.onColliderSelect?.('', null);
    }
  };

  private onDoubleClick = () => {
    if (this.playStatus !== 'stopped' || this.orbitLocked) return;
    this.focusSelection();
  };

  focusSelection() {
    this.axisAnim.active = false;
    const ids = this.selection.objectIds;
    const box = new THREE.Box3();
    let found = false;
    for (const id of ids) {
      const rt = this.runtime.runtimes.get(id);
      if (!rt) continue;
      box.expandByObject(rt.group);
      found = true;
    }
    if (!found) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const dir = this.camera.position.clone().sub(this.orbit.target).normalize();
    const dist = Math.max(1.2, sphere.radius * 3.2);
    this.orbit.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).add(dir.multiplyScalar(dist));
    this.orbit.update();
  }

  setView(view: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'perspective') {
    this.axisAnim.active = false;
    const t = this.orbit.target;
    const d = Math.max(2, this.camera.position.distanceTo(t));
    const positions: Record<string, Vec3> = {
      front: [0, 0, d], back: [0, 0, -d], left: [-d, 0, 0], right: [d, 0, 0],
      top: [0, d, 0.0001], bottom: [0, -d, 0.0001], perspective: [d * 0.7, d * 0.55, d * 0.7],
    };
    const p = positions[view];
    this.camera.position.set(t.x + p[0], t.y + p[1], t.z + p[2]);
    this.camera.lookAt(t);
    this.orbit.update();
  }

  getZoomState(): {
    mode: 'persp' | 'ortho';
    ratio: number;
    current: number;
    min: number;
    max: number;
    label: string;
    minLabel: string;
    maxLabel: string;
  } {
    if (this.orthographic || this.project?.engineMode === '2d') {
      const min = Math.max(0.01, this.orbit.minZoom || 0.05);
      const max = Math.max(min + 0.1, this.orbit.maxZoom || 20);
      const cur = Math.max(min, Math.min(max, this.orthoCamera.zoom || 1));
      const ratio = (Math.log(cur) - Math.log(min)) / (Math.log(max) - Math.log(min));
      return {
        mode: 'ortho',
        ratio: Math.max(0, Math.min(1, ratio)),
        current: cur,
        min,
        max,
        label: `${Math.round(cur * 100)}%`,
        minLabel: `${Math.round(min * 100)}%`,
        maxLabel: `${Math.round(max * 100)}%`,
      };
    }
    const minDist = Math.max(0.01, this.orbit.minDistance || 0.01);
    const maxDist = Math.max(minDist + 1, this.orbit.maxDistance || 20000);
    const dist = Math.max(minDist, Math.min(maxDist, this.perspCamera.position.distanceTo(this.orbit.target)));
    // Closer camera = higher zoom percentage (left = maxDist / far, right = minDist / near)
    const ratio = (Math.log(maxDist) - Math.log(dist)) / (Math.log(maxDist) - Math.log(minDist));
    const fmt = (d: number) => (d >= 1000 ? `${(d / 1000).toFixed(d >= 10000 ? 0 : 1)}km` : d < 1 ? `${d.toFixed(2)}m` : `${d.toFixed(d >= 100 ? 0 : 1)}m`);
    return {
      mode: 'persp',
      ratio: Math.max(0, Math.min(1, ratio)),
      current: dist,
      min: minDist,
      max: maxDist,
      label: fmt(dist),
      minLabel: fmt(maxDist),
      maxLabel: fmt(minDist),
    };
  }

  setZoomRatio(ratio: number) {
    const r = Math.max(0, Math.min(1, ratio));
    if (this.orthographic || this.project?.engineMode === '2d') {
      const min = Math.max(0.01, this.orbit.minZoom || 0.05);
      const max = Math.max(min + 0.1, this.orbit.maxZoom || 20);
      this.orthoCamera.zoom = Math.exp(Math.log(min) + r * (Math.log(max) - Math.log(min)));
      this.orthoCamera.updateProjectionMatrix();
      this.orbit.update();
      return;
    }
    const minDist = Math.max(0.01, this.orbit.minDistance || 0.01);
    const maxDist = Math.max(minDist + 1, this.orbit.maxDistance || 20000);
    const nextDist = Math.exp(Math.log(maxDist) - r * (Math.log(maxDist) - Math.log(minDist)));
    const dir = this._axisTmpVec.copy(this.perspCamera.position).sub(this.orbit.target);
    if (dir.lengthSq() < 1e-8) dir.set(0.7, 0.55, 0.7);
    dir.normalize();
    this.perspCamera.position.copy(this.orbit.target).addScaledVector(dir, nextDist);
    const hadDamping = this.orbit.enableDamping;
    this.orbit.enableDamping = false;
    this.orbit.update();
    this.orbit.enableDamping = hadDamping;
  }

  animateViewToAxis(axis: AxisGizmoDirection, duration = 0.24) {
    if (this.playStatus !== 'stopped' || this.project?.engineMode === '2d') return;
    if (this.orbitLocked) return;
    const t = this.orbit.target;
    const dist = Math.max(0.5, this.camera.position.distanceTo(t));
    const startDir = this.axisAnim.startDir.copy(this.camera.position).sub(t);
    if (startDir.lengthSq() < 1e-8) startDir.set(0, 0, 1);
    startDir.normalize();

    const targetDir = this.axisAnim.targetDir;
    switch (axis) {
      case 'px': targetDir.set(1, 0, 0); break;
      case 'nx': targetDir.set(-1, 0, 0); break;
      case 'py': targetDir.set(0, 1, 0.0002).normalize(); break;
      case 'ny': targetDir.set(0, -1, 0.0002).normalize(); break;
      case 'pz': targetDir.set(0, 0, 1); break;
      case 'nz': targetDir.set(0, 0, -1); break;
    }

    const dot = THREE.MathUtils.clamp(startDir.dot(targetDir), -1, 1);
    const angle = Math.acos(dot);
    if (angle < 0.0005) {
      this.axisAnim.active = false;
      this.camera.position.copy(t).addScaledVector(targetDir, dist);
      this.camera.lookAt(t);
      const hadDamping = this.orbit.enableDamping;
      this.orbit.enableDamping = false;
      this.orbit.update();
      this.orbit.enableDamping = hadDamping;
      return;
    }

    const ortho = this.axisAnim.orthoAxis;
    if (dot < -0.999) {
      ortho.crossVectors(startDir, this._axisUpRef);
      if (ortho.lengthSq() < 1e-5) ortho.crossVectors(startDir, this._axisRightRef);
      ortho.normalize();
    } else {
      ortho.crossVectors(startDir, targetDir).normalize();
    }

    this.axisAnim.angle = angle;
    this.axisAnim.distance = dist;
    this.axisAnim.progress = 0;
    this.axisAnim.duration = Math.max(0.08, duration);
    this.axisAnim.active = true;
  }

  orbitByDelta(deltaX: number, deltaY: number) {
    if (this.playStatus !== 'stopped' || this.orbitLocked || this.project?.engineMode === '2d') return;
    this.axisAnim.active = false;
    const t = this.orbit.target;
    const offset = this._axisTmpVec.copy(this.camera.position).sub(t);
    if (offset.lengthSq() < 1e-8) offset.set(0, 0, 2);
    this._axisTmpSpherical.setFromVector3(offset);
    const scale = Math.max(240, this.canvas.clientHeight || 600);
    const sensitivity = 1.65;
    this._axisTmpSpherical.theta -= (2 * Math.PI * deltaX * sensitivity) / scale;
    this._axisTmpSpherical.phi -= (2 * Math.PI * deltaY * sensitivity) / scale;
    this._axisTmpSpherical.phi = THREE.MathUtils.clamp(this._axisTmpSpherical.phi, 0.0005, Math.PI - 0.0005);
    offset.setFromSpherical(this._axisTmpSpherical);
    this.camera.position.copy(t).add(offset);
    this.camera.lookAt(t);
    const hadDamping = this.orbit.enableDamping;
    this.orbit.enableDamping = false;
    this.orbit.update();
    this.orbit.enableDamping = hadDamping;
  }

  getViewCameraQuaternion(out: THREE.Quaternion): THREE.Quaternion {
    if (this.cameraView && this.playStatus === 'stopped') {
      const active = this.activeCameraRuntime(false);
      if (active?.camera) return active.camera.getWorldQuaternion(out);
    }
    return this.camera.getWorldQuaternion(out);
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = parent?.clientWidth ?? this.canvas.clientWidth;
    const h = parent?.clientHeight ?? this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    const aspect = w / h;
    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();
    this.orthoCamera.left = -3.2 * aspect;
    this.orthoCamera.right = 3.2 * aspect;
    this.orthoCamera.top = 3.2;
    this.orthoCamera.bottom = -3.2;
    this.orthoCamera.updateProjectionMatrix();
  }

  private activeCameraRuntime(preferProjectActive = false) {
    if (!this.project) return null;
    const preferred = preferProjectActive
      ? (this.project.activeCameraId ?? null)
      : (this.activeCameraId ?? this.project.activeCameraId ?? null);
    const override = this.playStatus !== 'stopped' ? this.bpCameraOverrideId : null;
    const obj = resolveValidPlayCamera(this.project, preferred, override);
    if (!obj?.camera) return null;
    const rt = this.runtime.runtimes.get(obj.id);
    if (!rt?.camera || !this.runtime.isVisibleInHierarchy(rt.group)) return null;
    return { obj, rt, camera: rt.camera };
  }

  private resolveScriptCameraTarget(proj: Project, cameraId?: string) {
    if (cameraId) {
      const found = proj.objects.find((o) => (o.id === cameraId || o.name === cameraId) && o.kind === 'camera');
      if (found) return { obj: found, rt: this.runtime.runtimes.get(found.id) ?? null };
    }
    const activeId = this.bpCameraOverrideId ?? (this.playUseActiveCam ? (this.activeCameraId ?? proj.activeCameraId ?? null) : null);
    if (activeId) {
      const found = proj.objects.find((o) => o.id === activeId && o.kind === 'camera');
      if (found) return { obj: found, rt: this.runtime.runtimes.get(found.id) ?? null };
    }
    return { obj: null, rt: null };
  }

  private cameraDataFor(rt: { camera?: THREE.Camera }, obj: { camera?: CameraData }): CameraData {
    const base = obj.camera!;
    const ud = rt.camera?.userData ?? {};
    return {
      ...base,
      focusDistance: ud.focusDistance ?? base.focusDistance ?? base.dofFocus ?? 5,
      aperture: ud.aperture ?? base.aperture ?? base.dofAperture ?? 2.8,
      iso: ud.iso ?? base.iso ?? 100,
      shutter: ud.shutter ?? base.shutter ?? 1 / 48,
      exposure: ud.exposure ?? base.exposure ?? 0,
      focusMode: ud.focusMode ?? base.focusMode ?? 'manual',
      focusObjectId: ud.focusObjectId ?? base.focusObjectId ?? null,
      focalLength: ud.focalLength ?? base.focalLength,
      sensorWidth: ud.sensorWidth ?? base.sensorWidth,
    };
  }

  private focusDistanceFor(data: CameraData, camera: THREE.Camera): number {
    if (data.focusMode === 'auto') {
      const target = data.focusObjectId ? this.runtime.runtimes.get(data.focusObjectId) : null;
      if (target) {
        const center = this._focusBox.setFromObject(target.group).getCenter(this._focusVecA);
        const camPos = camera.getWorldPosition(this._focusVecB);
        return Math.max(0.05, camPos.distanceTo(center));
      }
      this.raycaster.setFromCamera(this._zeroNdc, camera);
      const hits = this.raycaster.intersectObjects(this.runtime.getPickables(), false);
      if (hits.length) return Math.max(0.05, hits[0].distance);
    }
    return Math.max(0.02, data.focusDistance ?? 5);
  }

  private applyCameraLens(camera: THREE.Camera, data: CameraData, aspect: number) {
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.aspect = aspect;
      camera.fov = typeof camera.userData.animatedFov === 'number'
        ? camera.userData.animatedFov
        : verticalFov(data, aspect);
      camera.near = Math.max(0.05, data.near);
      camera.far = Math.min(5000, Math.max(camera.near + 0.5, data.far));
      camera.updateProjectionMatrix();
    } else if (camera instanceof THREE.OrthographicCamera) {
      camera.left = -data.orthoSize * aspect;
      camera.right = data.orthoSize * aspect;
      camera.top = data.orthoSize;
      camera.bottom = -data.orthoSize;
      camera.near = Math.max(-2000, data.near);
      camera.far = Math.min(2000, Math.max(camera.near + 0.5, data.far));
      camera.updateProjectionMatrix();
    }
  }

  private viewRect(width: number, height: number, data: CameraData) {
    const ratio = aspectValue(data.aspect);
    if (!ratio) return { x: 0, y: 0, width, height, aspect: width / Math.max(1, height) };
    const size = fitAspect(width, height, ratio);
    return {
      x: Math.floor((width - size.width) / 2),
      y: Math.floor((height - size.height) / 2),
      width: size.width,
      height: size.height,
      aspect: size.width / Math.max(1, size.height),
    };
  }

  private resolveRenderView(forOutput: boolean) {
    const w = forOutput ? this.outputSize.width : (this.canvas.clientWidth || this.canvas.width || 1);
    const h = forOutput ? this.outputSize.height : (this.canvas.clientHeight || this.canvas.height || 1);
    const isPlaying = !forOutput && this.playStatus !== 'stopped';
    const useCam = forOutput || this.cameraView || (isPlaying && this.playUseActiveCam);
    if (!useCam) {
      return {
        camera: this.camera,
        data: null as CameraData | null,
        rect: { x: 0, y: 0, width: w, height: h, aspect: w / Math.max(1, h) },
        hasSceneCamera: false,
      };
    }
    const active = this.activeCameraRuntime(forOutput || isPlaying);
    if (!active) {
      return {
        camera: this.camera,
        data: null as CameraData | null,
        rect: { x: 0, y: 0, width: w, height: h, aspect: w / Math.max(1, h) },
        hasSceneCamera: false,
      };
    }
    const data = this.cameraDataFor(active.rt, active.obj);
    const rect = this.viewRect(w, h, data);
    this.applyCameraLens(active.camera, data, rect.aspect);
    return { camera: active.camera, data, rect, hasSceneCamera: true };
  }

  renderNow() {
    if (this.disposed || !this.project) return;
    const now = performance.now();
    const timeSec = now / 1000;
    const view = this.resolveRenderView(false);
    const hidePlayHelpers = this.playStatus !== 'stopped';
    if (hidePlayHelpers) {
      this.runtime.setPlayHelpersHidden(true, false);
    }
    if (this.orthographic) {
      this.orthoCamera.updateProjectionMatrix();
    }
    view.camera.updateMatrixWorld();
    const activeCamView = this.cameraView || (hidePlayHelpers && view.hasSceneCamera);
    const gridFocus = activeCamView ? view.camera.getWorldPosition(this.gridFocus) : this.orbit.target;
    this.runtime.applyDistanceCulling(view.camera);
    this.runtime.updateGrid(view.camera, gridFocus);
    this.runtime.updateEditorShadows(gridFocus, this._weatherCamWorldPos);
    const baseExposure = view.data
      ? exposureFactor(view.data) * (this.runtime.globalExposure / 1.05)
      : this.runtime.globalExposure;
    this.postPipeline.applyToneMapping(this.getEffectivePostSettings(), baseExposure);
    this.renderScene(view.camera, view.rect, view.data, timeSec);
  }

  private stepPlaySubsystems(simDt: number, camera: THREE.Camera | null) {
    if (!this.project) return;
    const proj = this.project;
    this.playElapsedSec += simDt;
    if (this.shakeTimeLeft > 0) this.shakeTimeLeft = Math.max(0, this.shakeTimeLeft - simDt);

    const animT = performance.now();
    if (this.bpActionOverride) {
      const ov = this.bpActionOverride;
      const action = proj.actions.find((a) => a.id === ov.actionId || a.name === ov.actionId);
      if (action) {
        const fps = Math.max(1, proj.render.fps || 24);
        const start = action.frameStart ?? proj.render.frameStart ?? 0;
        const end = Math.max(start + 1, action.frameEnd ?? proj.render.frameEnd ?? 120);
        const span = Math.max(1, end - start);
        const elapsedFrames = Math.max(0, (this.playElapsedSec - ov.startSec) * fps * ov.speed);
        const frame = ov.loop ? start + (elapsedFrames % span) : Math.min(end, start + elapsedFrames);
        this.runtime.applyAnimation(action, frame, this.draggedId);
      } else {
        this.runtime.applyAnimation(this.activeAction(), clock.frame, this.draggedId);
      }
    } else {
      this.runtime.applyAnimation(this.activeAction(), clock.frame, this.draggedId);
    }
    engineProfiler.addTiming('animMs', performance.now() - animT);

    const activePlayerId = this.bpPlayerOverrideId ?? this.playTargetId;
    const physT = performance.now();
    this.runtime.syncPhysicsTransformsToScene();
    const allowKeyboard = isPlayKeyboardAllowed();
    const liveKeys = allowKeyboard ? getLiveKeys() : new Set<string>();
    this.runtime.stepPlayControls(
      simDt,
      activePlayerId,
      liveKeys,
      camera ?? this.camera,
      usePlayMode.getState().playerMovementEnabled,
    );
    this.runtime.stepAnimators(simDt, activePlayerId, liveKeys);

    // Mouse look (pointer lock / RMB-MMB drag) & Gamepad right-stick camera look in Play Mode
    if (this.playStatus === 'playing' && !this.playUseActiveCam && !this.scriptControlledCamera) {
      const charObj = activePlayerId ? proj.objects.find((o) => o.id === activePlayerId) : null;
      const charCfg = resolveCharacterConfig(charObj?.character);
      const mDelta = consumeMouseLookDelta();
      const gpLook = charCfg.gamepadEnabled ? getGamepadLookVector(0.15) : { x: 0, y: 0 };
      const invertSign = charCfg.invertY ? -1 : 1;
      const sens = Math.max(0.1, charCfg.mouseSensitivity);
      const dYaw = (-mDelta.x * 0.0038 - gpLook.x * 2.2 * simDt) * sens;
      const dPitch = (-mDelta.y * 0.0032 - gpLook.y * 1.6 * simDt) * sens * invertSign;
      if (Math.abs(dYaw) > 1e-5 || Math.abs(dPitch) > 1e-5) {
        this._lookOffset.copy(this.perspCamera.position).sub(this.orbit.target);
        if (this._lookOffset.lengthSq() > 1e-5) {
          this._lookSpherical.setFromVector3(this._lookOffset);
          this._lookSpherical.theta += dYaw;
          this._lookSpherical.phi = Math.max(0.08, Math.min(Math.PI - 0.08, this._lookSpherical.phi + dPitch));
          this._lookOffset.setFromSpherical(this._lookSpherical);
          this.perspCamera.position.copy(this.orbit.target).add(this._lookOffset);
          this.perspCamera.lookAt(this.orbit.target);
        }
      }
    }

    // AI Navigation & FSM agents
    const aiT = performance.now();
    const agents = proj.objects.filter((o) => o.visible && o.aiAgent?.enabled);
    if (agents.length > 0) {
      const adapters = new Map<string, AgentAdapter>();
      for (const obj of proj.objects) {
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
      const terrains = proj.objects.filter((o) => o.visible && o.kind === 'terrain' && o.terrain);
      this.aiSystem.step(simDt, proj, adapters, (x, z) => {
        let highest: number | null = null;
        for (const t of terrains) {
          const h = sampleTerrainHeight(t.terrain!, t.transform, x, z);
          if (h !== null && (highest === null || h > highest)) highest = h;
        }
        return highest;
      });
    }
    engineProfiler.addTiming('aiMs', performance.now() - aiT);

    this.runtime.stepSims(simDt, true, false, camera ?? undefined);
    engineProfiler.addTiming('physicsMs', performance.now() - physT);

    // UE5-style Blueprint Visual Scripting runtime
    const bpT = performance.now();
    const host: BlueprintExecutionHost = {
      getPosition: (id) => this.runtime.getObjectPosition(id),
      getRotation: (id) => this.runtime.getObjectRotation(id),
      getScale: (id) => this.runtime.getObjectScale(id),
      getForwardVector: (id) => this.runtime.getForwardVector(id),
      setPosition: (id, x, y, z) => {
        this.runtime.setLiveTransform(id, { position: [x, y, z] });
        if (proj.objects.some((o) => o.id === id && o.kind === 'camera')) {
          this.bpCameraOverrideId = id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        }
      },
      move: (id, dx, dy, dz) => {
        const rt = this.runtime.runtimes.get(id);
        if (!rt) return;
        this.runtime.setLiveTransform(id, {
          position: [rt.group.position.x + dx, rt.group.position.y + dy, rt.group.position.z + dz],
        });
        if (proj.objects.some((o) => o.id === id && o.kind === 'camera')) {
          this.bpCameraOverrideId = id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        }
      },
      rotate: (id, rx, ry, rz) => {
        const rt = this.runtime.runtimes.get(id);
        if (!rt) return;
        this.runtime.setLiveTransform(id, {
          rotation: [rt.group.rotation.x + rx, rt.group.rotation.y + ry, rt.group.rotation.z + rz],
        });
        if (proj.objects.some((o) => o.id === id && o.kind === 'camera')) {
          this.bpCameraOverrideId = id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        }
      },
      setRotation: (id, rx, ry, rz) => {
        this.runtime.setLiveTransform(id, { rotation: [rx, ry, rz] });
        if (proj.objects.some((o) => o.id === id && o.kind === 'camera')) {
          this.bpCameraOverrideId = id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        }
      },
      setScale: (id, sx, sy, sz) => {
        this.runtime.setLiveTransform(id, { scale: [sx, sy, sz] });
      },
      lookAt: (id, targetPos) => {
        this.runtime.lookAtTarget(id, targetPos);
        if (proj.objects.some((o) => o.id === id && o.kind === 'camera')) {
          this.bpCameraOverrideId = id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        }
      },
      markScriptTransform: (id) => {
        this.runtime.markScriptControlled(id);
      },
      applyImpulse: (id, vx, vy, vz) => {
        this.runtime.physics.applyImpulse(id, vx, vy, vz);
      },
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
      getTerrainHeightAt: (x, z) => {
        let best: number | null = null;
        for (const o of proj.objects) {
          if (o.kind !== 'terrain' || !o.visible || !o.terrain) continue;
          const h = sampleTerrainHeight(o.terrain, o.transform, x, z);
          if (h !== null && (best === null || h > best)) best = h;
        }
        return best ?? 0;
      },
      raycast: (origin, direction, maxDistance, excludeId) => {
        const hit = this.runtime.physics.raycast(origin, direction, maxDistance, excludeId);
        if (!hit) return null;
        return { bodyId: hit.bodyId, point: hit.point, normal: hit.normal, distance: hit.distance };
      },
      setVisible: (id, v) => {
        this.runtime.setLiveVisible(id, v);
        if (proj.objects.some((o) => o.id === id && Boolean(o.ui2d))) {
          usePlayMode.getState().setUi2DOverride(id, { visible: v });
        }
      },
      spawnObject: (templateId, pos) => this.runtime.spawnRuntimeClone(templateId, pos),
      destroyObject: (id) => {
        this.runtime.destroyRuntimeObject(id);
      },
      getPlayerId: () => this.bpPlayerOverrideId ?? this.playTargetId ?? '',
      getMobileInput: () => peekMobileControls(),
      setPlayerController: (id, speed, jumpForce) => {
        if (id) this.bpPlayerOverrideId = id;
        this.runtime.setPlayerMovementParams(speed, jumpForce);
      },
      findObject: (query, byTag) => this.runtime.findObjectId(query, byTag),
      setAIState: (id, s) => {
        this.aiSystem.setState(id, s as AIState);
      },
      getAIState: (id) => {
        const live = this.aiSystem.getState(id);
        if (live) return live;
        return proj.objects.find((o) => o.id === id)?.aiAgent?.state ?? 'idle';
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
        const clip = proj.audioClips?.find((c) => c.id === clipId || c.name === clipId);
        if (clip) void audioEngine.previewClip(clip, opts);
      },
      stopSound: (clipId) => {
        const clip = proj.audioClips?.find((c) => c.id === clipId || c.name === clipId);
        audioEngine.stopClip(clip ? clip.id : clipId);
      },
      setMasterVolume: (volume) => {
        audioEngine.setMasterVolume(Math.max(0, Math.min(2, volume)));
      },
      playAnimation: (actionId, opts) => {
        const action = proj.actions.find((a) => a.id === actionId || a.name === actionId);
        if (!action) return;
        this.bpActionOverride = {
          actionId: action.id,
          speed: opts?.speed ?? 1,
          loop: opts?.loop ?? action.loop,
          startSec: this.playElapsedSec,
        };
        this.runtime.applyAnimation(action, action.frameStart ?? 0, this.draggedId);
      },
      stopAnimation: () => {
        this.bpActionOverride = null;
      },
      setAnimationFrame: (actionId, frame) => {
        const action = actionId
          ? proj.actions.find((a) => a.id === actionId || a.name === actionId)
          : this.activeAction();
        if (action) {
          this.runtime.applyAnimation(action, frame, this.draggedId);
        }
      },
      getAnimationFrame: () => clock.frame,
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
      getActiveCameraId: () => this.bpCameraOverrideId ?? this.activeCameraId ?? '',
      setActiveCamera: (cameraId) => {
        const camObj = proj.objects.find((o) => (o.id === cameraId || o.name === cameraId) && o.kind === 'camera');
        if (camObj) {
          this.bpCameraOverrideId = camObj.id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        }
      },
      setCameraFov: (cameraId, fov) => {
        const clamped = Math.max(10, Math.min(140, fov));
        const camObj = cameraId
          ? proj.objects.find((o) => (o.id === cameraId || o.name === cameraId) && o.kind === 'camera')
          : null;
        if (camObj) {
          this.runtime.setLiveCameraFov(camObj.id, clamped);
          this.bpCameraOverrideId = camObj.id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        } else {
          const activeId = this.bpCameraOverrideId ?? (this.playUseActiveCam ? this.activeCameraId : null);
          if (activeId && this.runtime.setLiveCameraFov(activeId, clamped)) return;
          this.perspCamera.fov = clamped;
          this.perspCamera.updateProjectionMatrix();
          this.scriptControlledCamera = true;
        }
      },
      getCameraPosition: (cameraId) => {
        const target = this.resolveScriptCameraTarget(proj, cameraId);
        if (target.rt) {
          target.rt.group.updateMatrixWorld(true);
          target.rt.group.getWorldPosition(this._camTmpVec);
          return [this._camTmpVec.x, this._camTmpVec.y, this._camTmpVec.z];
        }
        return [this.perspCamera.position.x, this.perspCamera.position.y, this.perspCamera.position.z];
      },
      setCameraPosition: (cameraId, x, y, z) => {
        const target = this.resolveScriptCameraTarget(proj, cameraId);
        if (target.obj && target.rt) {
          this.runtime.setLiveTransform(target.obj.id, { position: [x, y, z] });
          this.bpCameraOverrideId = target.obj.id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        } else {
          this.perspCamera.position.set(x, y, z);
          this.perspCamera.updateMatrixWorld(true);
          this.scriptControlledCamera = true;
        }
      },
      moveCamera: (cameraId, dx, dy, dz) => {
        const target = this.resolveScriptCameraTarget(proj, cameraId);
        if (target.obj && target.rt) {
          const p = target.rt.group.position;
          this.runtime.setLiveTransform(target.obj.id, { position: [p.x + dx, p.y + dy, p.z + dz] });
          this.bpCameraOverrideId = target.obj.id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        } else {
          this.perspCamera.position.x += dx;
          this.perspCamera.position.y += dy;
          this.perspCamera.position.z += dz;
          this.perspCamera.updateMatrixWorld(true);
          this.scriptControlledCamera = true;
        }
      },
      getCameraRotation: (cameraId) => {
        const target = this.resolveScriptCameraTarget(proj, cameraId);
        if (target.rt) {
          target.rt.group.rotation.order = 'YXZ';
          return [target.rt.group.rotation.x, target.rt.group.rotation.y, target.rt.group.rotation.z];
        }
        this._camTmpEuler.setFromQuaternion(this.perspCamera.quaternion, 'YXZ');
        return [this._camTmpEuler.x, this._camTmpEuler.y, this._camTmpEuler.z];
      },
      setCameraRotation: (cameraId, rx, ry, rz) => {
        const target = this.resolveScriptCameraTarget(proj, cameraId);
        if (target.obj && target.rt) {
          this.runtime.setLiveTransform(target.obj.id, { rotation: [rx, ry, rz] });
          this.bpCameraOverrideId = target.obj.id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        } else {
          this.perspCamera.rotation.order = 'YXZ';
          this.perspCamera.rotation.set(rx, ry, rz);
          this.perspCamera.updateMatrixWorld(true);
          this.scriptControlledCamera = true;
        }
      },
      rotateCamera: (cameraId, drx, dry, drz) => {
        const target = this.resolveScriptCameraTarget(proj, cameraId);
        if (target.obj && target.rt) {
          const r = target.rt.group.rotation;
          this.runtime.setLiveTransform(target.obj.id, { rotation: [r.x + drx, r.y + dry, r.z + drz] });
          this.bpCameraOverrideId = target.obj.id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        } else {
          this.perspCamera.rotation.order = 'YXZ';
          this.perspCamera.rotation.set(
            this.perspCamera.rotation.x + drx,
            this.perspCamera.rotation.y + dry,
            this.perspCamera.rotation.z + drz,
          );
          this.perspCamera.updateMatrixWorld(true);
          this.scriptControlledCamera = true;
        }
      },
      lookAtCamera: (cameraId, targetPos) => {
        const target = this.resolveScriptCameraTarget(proj, cameraId);
        if (target.obj && target.rt) {
          this.runtime.lookAtTarget(target.obj.id, targetPos);
          this.bpCameraOverrideId = target.obj.id;
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        } else {
          this._camLookEye.copy(this.perspCamera.position);
          this._camLookTarget.set(targetPos[0], targetPos[1], targetPos[2]);
          if (this._camLookEye.distanceToSquared(this._camLookTarget) > 1e-8) {
            this._camLookMat.lookAt(this._camLookEye, this._camLookTarget, this._camLookUp);
            this._camTmpEuler.setFromRotationMatrix(this._camLookMat, 'YXZ');
            this.perspCamera.rotation.order = 'YXZ';
            this.perspCamera.rotation.copy(this._camTmpEuler);
            this.perspCamera.updateMatrixWorld(true);
            this.orbit.target.copy(this._camLookTarget);
            this.scriptControlledCamera = true;
          }
        }
      },
      getCameraForward: (cameraId) => {
        const target = this.resolveScriptCameraTarget(proj, cameraId);
        const camObj = target.rt?.camera ?? target.rt?.group ?? this.perspCamera;
        camObj.updateMatrixWorld(true);
        camObj.getWorldQuaternion(this._camTmpQuat);
        this._camTmpVec.set(0, 0, -1).applyQuaternion(this._camTmpQuat).normalize();
        return [this._camTmpVec.x, this._camTmpVec.y, this._camTmpVec.z];
      },
      getCameraRight: (cameraId) => {
        const target = this.resolveScriptCameraTarget(proj, cameraId);
        const camObj = target.rt?.camera ?? target.rt?.group ?? this.perspCamera;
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
        const alpha = smoothing <= 0 ? 1 : 1 - Math.exp(-smoothing * Math.max(0.001, simDt));
        const lookX = this._camTmpVec.x + (lookAtOffset ? lookAtOffset[0] : 0);
        const lookY = this._camTmpVec.y + (lookAtOffset ? lookAtOffset[1] : 1.0);
        const lookZ = this._camTmpVec.z + (lookAtOffset ? lookAtOffset[2] : 0);
        const target = this.resolveScriptCameraTarget(proj, cameraId);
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
          if (this.playStatus !== 'stopped') this.playUseActiveCam = true;
        } else {
          this.perspCamera.position.x += (desiredX - this.perspCamera.position.x) * alpha;
          this.perspCamera.position.y += (desiredY - this.perspCamera.position.y) * alpha;
          this.perspCamera.position.z += (desiredZ - this.perspCamera.position.z) * alpha;
          this._camLookEye.copy(this.perspCamera.position);
          this._camLookTarget.set(lookX, lookY, lookZ);
          if (this._camLookEye.distanceToSquared(this._camLookTarget) > 1e-8) {
            this._camLookMat.lookAt(this._camLookEye, this._camLookTarget, this._camLookUp);
            this._camTmpEuler.setFromRotationMatrix(this._camLookMat, 'YXZ');
            this.perspCamera.rotation.order = 'YXZ';
            this.perspCamera.rotation.copy(this._camTmpEuler);
            this.perspCamera.updateMatrixWorld(true);
            this.orbit.target.copy(this._camLookTarget);
          }
          this.scriptControlledCamera = true;
        }
      },
      cameraShake: (intensity, duration) => {
        const dur = Math.max(0.05, Math.min(10, duration));
        this.shakeIntensity = Math.max(this.shakeIntensity, Math.max(0, Math.min(5, intensity)));
        this.shakeDuration = dur;
        this.shakeTimeLeft = Math.max(this.shakeTimeLeft, dur);
      },
      setUiText: (id, text) => {
        const hudAll = resolveHudSourceObjects(proj, { ignoreHudEnabled: true }).objects;
        const target = hudAll.find((o) => (o.id === id || o.name === id) && Boolean(o.ui2d));
        if (target) usePlayMode.getState().setUi2DOverride(target.id, { text });
      },
      setUiValue: (id, value) => {
        const hudAll = resolveHudSourceObjects(proj, { ignoreHudEnabled: true }).objects;
        const target = hudAll.find((o) => (o.id === id || o.name === id) && Boolean(o.ui2d));
        if (target) usePlayMode.getState().setUi2DOverride(target.id, { value });
      },
      setUiVisible: (id, visible) => {
        const hudAll = resolveHudSourceObjects(proj, { ignoreHudEnabled: true }).objects;
        const target = hudAll.find((o) => (o.id === id || o.name === id) && Boolean(o.ui2d));
        if (target) usePlayMode.getState().setUi2DOverride(target.id, { visible });
      },
      getUiText: (id) => {
        const hudAll = resolveHudSourceObjects(proj, { ignoreHudEnabled: true }).objects;
        const target = hudAll.find((o) => (o.id === id || o.name === id) && Boolean(o.ui2d));
        if (!target?.ui2d) return '';
        const ov = usePlayMode.getState().ui2dOverrides[target.id];
        return ov?.text ?? target.ui2d.text ?? '';
      },
      getUiValue: (id) => {
        const hudAll = resolveHudSourceObjects(proj, { ignoreHudEnabled: true }).objects;
        const target = hudAll.find((o) => (o.id === id || o.name === id) && Boolean(o.ui2d));
        if (!target?.ui2d) return 0;
        const ov = usePlayMode.getState().ui2dOverrides[target.id];
        return ov?.value ?? target.ui2d.value ?? 0;
      },
      isKeyDown: (k) => (
        liveKeys.has(k) ||
        liveKeys.has(k.toLowerCase()) ||
        this.playKeys.has(k) ||
        this.playKeys.has(k.toLowerCase())
      ),
      getInputMap: () => {
        const fromProj = proj.inputMap;
        if (fromProj && fromProj.length > 0) return fromProj;
        return useSettings.getState().defaultInputMap;
      },
    };

    this.blueprintRunner.stepProject(proj, simDt, host);
    this.psRuntime.stepProject(proj, simDt, host);
    engineProfiler.addTiming('visualScriptMs', performance.now() - bpT);

    // Modular Engine Systems (Water, Vegetation, GI, Streaming, Procedural Anim, Destruction, Spatial Audio, Multiplayer)
    const resolveGroup = (id: string) => this.runtime.runtimes.get(id)?.group;
    const focusCamPos: Vec3 = camera
      ? [camera.position.x, camera.position.y, camera.position.z]
      : [0, 0, 0];

    const wT = performance.now();
    waterSystem.step(simDt);
    engineProfiler.addTiming('waterMs', performance.now() - wT);

    const vegT = performance.now();
    vegetationSystem.step(simDt, focusCamPos);
    engineProfiler.addTiming('vegetationMs', performance.now() - vegT);

    const giT = performance.now();
    globalIlluminationSystem.step(simDt, proj.objects, proj.materials);
    engineProfiler.addTiming('giMs', performance.now() - giT);

    const strT = performance.now();
    worldStreamingSystem.update(focusCamPos, simDt);
    engineProfiler.addTiming('streamingMs', performance.now() - strT);

    const paT = performance.now();
    proceduralAnimationSystem.update(simDt, resolveGroup, camera?.position);
    engineProfiler.addTiming('proceduralAnimMs', performance.now() - paT);

    const destT = performance.now();
    destructionSystem.update(simDt);
    engineProfiler.addTiming('destructionMs', performance.now() - destT);

    const saT = performance.now();
    if (camera) spatialAudioSystem.update(camera, simDt, resolveGroup);
    engineProfiler.addTiming('spatialAudioMs', performance.now() - saT);

    const mpT = performance.now();
    multiplayerSystem.step(simDt);
    engineProfiler.addTiming('multiplayerMs', performance.now() - mpT);

    // 1,000-Resource Expansion Pack Runtime Engine (scaled for PC & Android budgets)
    const meshMap = new Map<string, THREE.Object3D>();
    for (const [id, rt] of this.runtime.runtimes.entries()) {
      if (rt?.group) meshMap.set(id, rt.group);
    }
    resourceRuntimeEngine.step(simDt, proj, meshMap, camera?.position);
  }

  private getEffectivePostSettings(): PostProcessingSettings | undefined {
    const basePost = this.project?.postProcessing;
    const ren = useSettings.getState().rendering;
    const compatOff = detectSoftwareGl() || ren.rendererBackend === 'compatibility';
    const fallbackAa: 'off' | 'fxaa' | 'smaa' = ren.aaMode ?? (ren.fxaaEnabled ? 'fxaa' : 'off');
    const effAa: 'off' | 'fxaa' | 'smaa' =
      this.bpPostFxOverride?.fxaaEnabled === false
        ? 'off'
        : basePost?.aaMode ?? (basePost?.fxaaEnabled === false ? 'off' : fallbackAa);

    const effTone =
      this.bpPostFxOverride?.toneMapping ??
      basePost?.toneMapping ??
      (ren.toneMapping === 'agx' || ren.toneMapping === 'reinhard' || ren.toneMapping === 'linear'
        ? ren.toneMapping
        : 'aces');

    return {
      bloomEnabled: this.bpBloomOverride?.enabled ?? basePost?.bloomEnabled ?? ren.bloomEnabled,
      bloomStrength: this.bpBloomOverride?.strength ?? basePost?.bloomStrength ?? 0.22,
      bloomRadius: basePost?.bloomRadius ?? 0.35,
      bloomThreshold: this.bpBloomOverride?.threshold ?? basePost?.bloomThreshold ?? 1.05,
      toneMapping: effTone,
      exposureBoost: this.bpExposureOverride ?? basePost?.exposureBoost ?? 1,
      fxaaEnabled: this.bpPostFxOverride?.fxaaEnabled ?? (effAa !== 'off'),
      aaMode: effAa,
      ssaoEnabled: !compatOff && (basePost?.ssaoEnabled ?? ren.ssaoEnabled),
      ssaoIntensity: basePost?.ssaoIntensity ?? ren.ssaoIntensity ?? 0.35,
      ssaoRadius: basePost?.ssaoRadius ?? 0.48,
      vignetteStrength: this.bpPostFxOverride?.vignetteStrength ?? basePost?.vignetteStrength ?? 0,
      contrastBoost: this.bpPostFxOverride?.contrastBoost ?? basePost?.contrastBoost ?? 1.04,
      saturationBoost: this.bpPostFxOverride?.saturationBoost ?? basePost?.saturationBoost ?? 1.06,
      chromaticAberration: this.bpPostFxOverride?.chromaticAberration ?? basePost?.chromaticAberration ?? 0,
    };
  }

  private renderScene(
    camera: THREE.Camera,
    rect: { x: number; y: number; width: number; height: number },
    data: CameraData | null,
    timeSec = performance.now() / 1000,
  ) {
    const camFar = (camera as THREE.PerspectiveCamera | THREE.OrthographicCamera).far || 500;
    camera.updateMatrixWorld();
    this.runtime.syncSkyboxCamera(camera.getWorldPosition(this._weatherCamWorldPos), camFar);
    const output = this.outputMode;
    const fullW = output ? this.outputSize.width : (this.canvas.clientWidth || this.canvas.width || 1);
    const fullH = output ? this.outputSize.height : (this.canvas.clientHeight || this.canvas.height || 1);
    const letterbox = rect.x !== 0 || rect.y !== 0 || rect.width !== fullW || rect.height !== fullH;

    if (letterbox) {
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, fullW, fullH);
      this.renderer.setClearColor(0x000000, 1);
      this.renderer.clear();
    }
    this.renderer.setViewport(rect.x, rect.y, rect.width, rect.height);
    this.renderer.setScissor(rect.x, rect.y, rect.width, rect.height);
    this.renderer.setScissorTest(letterbox);

    const dof = Boolean(data?.dofEnabled) && camera instanceof THREE.PerspectiveCamera;
    const focusDistance = dof && data ? this.focusDistanceFor(data, camera) : 5;
    const effectivePost = this.getEffectivePostSettings();
    this.postPipeline.render({
      camera,
      width: rect.width,
      height: rect.height,
      cameraData: data,
      focusDistance,
      projectStyle: this.project?.style,
      postSettings: effectivePost,
      timeSec,
    });
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, fullW, fullH);
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    if (this.pauseWhenUnfocused && typeof document !== 'undefined' && document.hidden) {
      this.lastTime = now;
      return;
    }
    if (this.targetFpsCap > 0) {
      const minMs = 1000 / this.targetFpsCap;
      if (now - this.lastRenderAt < minMs - 1) return;
    }
    this.lastRenderAt = now;
    engineProfiler.beginFrame();
    const rawFrameMs = this.lastTime ? (now - this.lastTime) : 16.6;
    const dt = this.lastTime ? Math.min(0.1, rawFrameMs / 1000) : 0.016;
    this.lastTime = now;

    // Smooth dynamic resolution & FPS estimate feed
    const dynUpdate = this.dynRes.update(
      rawFrameMs,
      this.perfPrefs.dynamicResolution,
      this.perfPrefs.adaptiveTargetFps,
      this.perfPrefs.minResolutionScale,
      now,
    );
    if (dynUpdate.changed) {
      this.renderer.setPixelRatio(
        Math.min(this.maxDpr, window.devicePixelRatio || 1) * this.baseResScale * dynUpdate.scale,
      );
    }
    if (this.playStatus !== 'playing' && rawFrameMs > 0) {
      const est = Math.min(240, Math.round(1000 / Math.max(4, this.dynRes.averageFrameMs)));
      this.editorFpsEstimate = est;
      this.runtime.setLiveFpsEstimate(est);
    } else if (this.playStatus === 'playing') {
      this.runtime.setLiveFpsEstimate(this.editorFpsEstimate || 60);
    }

    // Periodic automatic RAM/VRAM cleanup when enabled or over budget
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

    let view = this.resolveRenderView(false);
    const hidePlayHelpers = this.playStatus !== 'stopped';

    if (this.project) {
      const action = this.activeAction();
      if (this.playStatus === 'playing') {
        const simDt = dt * Math.max(0.1, Math.min(4, clock.speed));
        this.stepPlaySubsystems(simDt, view.camera);
        view = this.resolveRenderView(false);
        this.lastFrame = clock.frame;
        this.fpsFrames += 1;
        if (!this.fpsLastAt) this.fpsLastAt = now;
        if (now - this.fpsLastAt >= 350) {
          const fps = Math.round((this.fpsFrames * 1000) / Math.max(1, now - this.fpsLastAt));
          this.editorFpsEstimate = fps;
          this.fpsFrames = 0;
          this.fpsLastAt = now;
          usePlayMode.getState().setLiveFps(fps);
        }
      } else if (this.playStatus === 'paused') {
        if (clock.frame !== this.lastFrame) {
          this.runtime.applyAnimation(action, clock.frame, this.draggedId);
          this.lastFrame = clock.frame;
        }
        this.fpsLastAt = now;
        this.fpsFrames = 0;
      } else if (clock.playing) {
        const animT = performance.now();
        this.runtime.applyAnimation(action, clock.frame, this.draggedId);
        engineProfiler.addTiming('animMs', performance.now() - animT);
        const simT = performance.now();
        this.runtime.stepSims(dt, true, false, view.camera);
        engineProfiler.addTiming('simsMs', performance.now() - simT);
        this.lastFrame = clock.frame;
      } else {
        if (clock.frame !== this.lastFrame) {
          this.runtime.applyAnimation(action, clock.frame, this.draggedId);
          this.runtime.resetSims();
          this.lastFrame = clock.frame;
        }
        // Always allow active VFX objects to preview live in the editor viewport
        const densityScale = Math.max(0.25, Math.min(1.5, this.perfPrefs.particleDensityScale ?? 1));
        for (const rt of this.runtime.runtimes.values()) {
          if (rt.vfx && rt.group.visible) {
            rt.vfx.setDensityScale(densityScale);
            rt.vfx.step(dt, view.camera);
          }
        }
        // Live edit-mode preview for Water, Vegetation, GI, Streaming, and active Debris/Audio
        const camPos: Vec3 = [view.camera.position.x, view.camera.position.y, view.camera.position.z];
        waterSystem.step(dt);
        vegetationSystem.step(dt, camPos);
        globalIlluminationSystem.step(dt, this.project.objects, this.project.materials);
        worldStreamingSystem.update(camPos, dt);
        destructionSystem.update(dt);
        spatialAudioSystem.update(view.camera, dt, (id) => this.runtime.runtimes.get(id)?.group);
      }
    }

    if (hidePlayHelpers) {
      this.runtime.setPlayHelpersHidden(true, false);
    } else {
      this.runtime.updateHelpers();
      for (const rt of this.runtime.runtimes.values()) {
        if (rt.cameraIcon) {
          rt.cameraIcon.visible = !this.outputMode && this.showOverlays && (!this.cameraView || rt.id !== this.activeCameraId);
        }
      }
    }

    for (const box of this.boxes.values()) {
      box.visible = !hidePlayHelpers;
      if (!hidePlayHelpers) box.update();
    }
    for (const e of this.selectionEdges.values()) {
      e.visible = !hidePlayHelpers;
    }

    if (this.orthographic) {
      this.orthoCamera.updateProjectionMatrix();
    }
    if (this.playStatus === 'stopped') {
      if (this.axisAnim.active) {
        this.axisAnim.progress = Math.min(1, this.axisAnim.progress + dt / this.axisAnim.duration);
        const eased = 1 - Math.pow(1 - this.axisAnim.progress, 3);
        if (this.axisAnim.progress >= 1) {
          this._axisTmpVec.copy(this.axisAnim.targetDir);
          this.axisAnim.active = false;
        } else {
          this._axisTmpQuat.setFromAxisAngle(this.axisAnim.orthoAxis, this.axisAnim.angle * eased);
          this._axisTmpVec.copy(this.axisAnim.startDir).applyQuaternion(this._axisTmpQuat).normalize();
        }
        this.camera.position.copy(this.orbit.target).addScaledVector(this._axisTmpVec, this.axisAnim.distance);
        this.camera.lookAt(this.orbit.target);
        const hadDamping = this.orbit.enableDamping;
        this.orbit.enableDamping = false;
        this.orbit.update();
        this.orbit.enableDamping = hadDamping;
      } else {
        const mob = (!this.orbitLocked && !this.cameraView && isMobileControlsAllowed())
          ? stepMobileControls(dt)
          : null;
        if (mob && mob.active) {
          const cam = this.camera;
          const dist = Math.max(1.5, cam.position.distanceTo(this.orbit.target));
          const speed = Math.min(18, Math.max(1.8, dist * 0.58));
          const is2d = this.project?.engineMode === '2d';
          const move = this._axisTmpVec.set(0, 0, 0);
          if (is2d) {
            move.set(mob.joyX * speed * dt, (mob.joyY + mob.vertical) * speed * dt, 0);
          } else {
            const forward = new THREE.Vector3();
            cam.getWorldDirection(forward);
            forward.y = 0;
            if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
            else forward.normalize();
            const right = new THREE.Vector3().crossVectors(forward, THREE.Object3D.DEFAULT_UP).normalize();
            move.addScaledVector(forward, mob.joyY * speed * dt);
            move.addScaledVector(right, mob.joyX * speed * dt);
            move.y += mob.vertical * speed * dt;
          }
          cam.position.add(move);
          this.orbit.target.add(move);
          const hadDamping = this.orbit.enableDamping;
          this.orbit.enableDamping = false;
          this.orbit.update();
          this.orbit.enableDamping = hadDamping;
        } else {
          this.orbit.update();
        }
      }
    }
    if (!this.outputMode) {
      const target = this.resolveGizmoTarget();
      if (!target || (this.gizmo as any).object !== target) {
        if (!target) {
          if ((this.gizmo as any).object || this.gizmo.enabled || this.gizmoHelper.visible) this.detachGizmo();
        } else {
          this.gizmo.enabled = true;
          this.gizmo.attach(target);
        }
      }
      this.gizmoHelper.visible = !hidePlayHelpers && Boolean(target) && Boolean((this.gizmo as any).object);
      this.editOverlay.visible = !hidePlayHelpers && (this.mode === 'edit' || this.mode === 'sculpt');
      this.brushCursor.visible = !hidePlayHelpers && this.brushCursor.visible && (this.mode === 'sculpt' || this.mode === 'terrain');
      this.cursor3dMarker.visible = !hidePlayHelpers && !this.outputMode && this.showOverlays && this.pivotMode === 'cursor';
    }
    const timeSec = now / 1000;
    if (this.dragging) this.runtime.markReflectionsDirty();
    this.renderer.shadowMap.enabled = this.editorShadowOverride !== null
      ? (this.editorShadowOverride && this.runtime.shadowsEnabled)
      : this.runtime.shadowsEnabled;
    const activeCamView = this.cameraView || (this.playStatus !== 'stopped' && view.hasSceneCamera);
    view.camera.updateMatrixWorld();
    const viewCamFar = (view.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera).far || 500;
    this.runtime.stepWeather(dt, view.camera.getWorldPosition(this._weatherCamWorldPos), viewCamFar);
    this.runtime.updateStylizedMaterials(timeSec);
    this.runtime.updateRealtimeReflections(false, [
      this.gizmoHelper,
      this.editOverlay,
      this.brushCursor,
      this.cursor3dMarker,
      ...this.boxes.values(),
      ...this.selectionEdges.values(),
    ]);
    const gridFocus = activeCamView ? view.camera.getWorldPosition(this.gridFocus) : this.orbit.target;
    this.runtime.applyDistanceCulling(view.camera);
    this.runtime.updateGrid(view.camera, gridFocus);
    this.runtime.updateEditorShadows(gridFocus, this._weatherCamWorldPos);
    this.runtime.stepShadowPacing(this.renderer, this.shadowAutoUpdatePref);
    const baseExposure = view.data
      ? exposureFactor(view.data) * (this.runtime.globalExposure / 1.05)
      : this.runtime.globalExposure;
    this.postPipeline.applyToneMapping(this.getEffectivePostSettings(), baseExposure);

    const renderT = performance.now();
    const shouldShake = this.playStatus === 'playing' && this.shakeTimeLeft > 0 && this.shakeDuration > 0;
    const savedCamPos = shouldShake ? view.camera.position.clone() : null;
    if (shouldShake) {
      const k = (this.shakeTimeLeft / this.shakeDuration) * this.shakeIntensity;
      view.camera.position.x += (Math.sin(timeSec * 57) + Math.random() - 0.5) * 0.5 * k;
      view.camera.position.y += (Math.cos(timeSec * 63) + Math.random() - 0.5) * 0.5 * k;
      view.camera.position.z += (Math.sin(timeSec * 49) * 0.25) * k;
      view.camera.updateMatrixWorld();
    }
    this.renderScene(view.camera, view.rect, view.data, timeSec);
    if (savedCamPos) {
      view.camera.position.copy(savedCamPos);
      view.camera.updateMatrixWorld();
    }

    // Optional live Camera PiP preview rendered with WebGL scissor on the same context
    if (
      this.cameraPipEnabled &&
      this.playStatus === 'stopped' &&
      !this.cameraView &&
      !this.outputMode &&
      this.project
    ) {
      const pipCam = this.activeCameraRuntime(false);
      if (pipCam) {
        const fullW = this.canvas.clientWidth || this.canvas.width || 1;
        const fullH = this.canvas.clientHeight || this.canvas.height || 1;
        const pipData = this.cameraDataFor(pipCam.rt, pipCam.obj);
        const pipAspect = aspectValue(pipData.aspect) || 16 / 9;
        const pipW = Math.round(Math.min(fullW * 0.3, Math.max(150, fullW * 0.24)));
        const pipH = Math.round(Math.min(fullH * 0.34, Math.max(92, pipW / pipAspect)));
        const pad = 12;
        const px = Math.max(0, fullW - pipW - pad);
        const py = pad;

        const prevHelpers = this.showOverlays;
        const prevGizmo = this.gizmoHelper.visible;
        this.gizmoHelper.visible = false;
        this.runtime.setEditorSkySuppressed(true);
        this.runtime.setSelectionOutlinesAllowed(false);
        this.runtime.setHelpersVisible(false);
        this.applyCameraLens(pipCam.camera, pipData, pipW / Math.max(1, pipH));
        this.renderer.setScissorTest(true);
        this.renderer.setScissor(px, py, pipW, pipH);
        this.renderer.setViewport(px, py, pipW, pipH);
        this.renderer.setClearColor(0x0b0e14, 1);
        this.renderer.clear(true, true, false);
        this.renderer.render(this.scene, pipCam.camera);
        this.renderer.setScissorTest(false);
        this.renderer.setViewport(0, 0, fullW, fullH);
        this.runtime.setEditorSkySuppressed(false);
        this.runtime.setHelpersVisible(prevHelpers);
        this.runtime.setSelectionOutlinesAllowed(true);
        this.gizmoHelper.visible = prevGizmo;
      }
    }

    engineProfiler.addTiming('renderMs', performance.now() - renderT);
    engineProfiler.captureRenderer(this.renderer);
    engineProfiler.endFrame(dt);
  };

  /* ---------------------------------------------------------------- */
  /* Output rendering                                                  */
  /* ---------------------------------------------------------------- */

  private outputHidden: Array<[THREE.Object3D, boolean]> = [];
  private gridFocus = new THREE.Vector3();

  private beginOutput(width: number, height: number) {
    this.outputMode = true;
    this.outputSize = { width, height };
    this.outputHidden = [];
    const hide = (o: THREE.Object3D | undefined | null) => {
      if (!o) return;
      this.outputHidden.push([o, o.visible]);
      o.visible = false;
    };
    hide(this.gizmoHelper);
    hide(this.editOverlay);
    hide(this.brushCursor);
    hide(this.cursor3dMarker);
    for (const b of this.boxes.values()) hide(b);
    for (const e of this.selectionEdges.values()) hide(e);
    for (const rt of this.runtime.runtimes.values()) {
      hide(rt.lightHelper); hide(rt.cameraIcon); hide(rt.lightIcon);
      if (rt.armature) { hide(rt.armature.lines); hide(rt.armature.joints); hide(rt.armature.selectedLine); }
    }
    this.runtime.prepareOutput();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
  }

  private endOutput() {
    this.outputMode = false;
    for (const [o, v] of this.outputHidden) o.visible = v;
    this.outputHidden = [];
    this.runtime.restoreOutput();
    this.runtime.setHelpersVisible(this.showOverlays);
    this.attachGizmo();
    this.renderer.setPixelRatio(Math.min(this.maxDpr, window.devicePixelRatio || 1));
    this.resize();
  }

  private applyOutputCompositor(
    width: number,
    height: number,
    viewRect: { x: number; y: number; width: number; height: number } = { x: 0, y: 0, width, height },
  ): HTMLCanvasElement {
    const glCanvas = this.renderer.domElement;
    const comp = this.project?.compositor;
    const hasComp = Boolean(comp && hasActiveCompositor(comp));
    const hudData = resolveHudSourceObjects(this.project);
    const hudLookup = buildHudHierarchyLookup(this.project, hudData.objects);
    const uiNodes = hudData.objects.filter(
      (o) =>
        Boolean(o.ui2d) &&
        !isMobileOnlyUiKind(o.ui2d?.kind) &&
        isUi2DVisibleInHierarchy(o, hudLookup, hudData.collectionVisibility),
    );
    if (!hasComp && uiNodes.length === 0) return glCanvas;

    if (!this.compCanvas) this.compCanvas = document.createElement('canvas');
    if (this.compCanvas.width !== width || this.compCanvas.height !== height) {
      this.compCanvas.width = width;
      this.compCanvas.height = height;
    }
    const ctx = this.compCanvas.getContext('2d');
    if (!ctx) return glCanvas;

    if (hasComp && comp) {
      composeFrameToCanvas(ctx, width, height, glCanvas, comp, this.compImageCache);
    } else {
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(glCanvas, 0, 0, width, height);
    }

    if (this.project && uiNodes.length > 0) {
      const frame = computeAdaptiveUiFrame(viewRect.width, viewRect.height);
      const viewSize = { width: frame.logicalWidth, height: frame.logicalHeight };
      const byParent = new Map<string, typeof uiNodes>();
      const idSet = new Set(uiNodes.map((n) => n.id));
      for (const n of uiNodes) {
        const pk = n.parentId && idSet.has(n.parentId) ? n.parentId : '__root__';
        const arr = byParent.get(pk) ?? [];
        arr.push(n);
        byParent.set(pk, arr);
      }
      for (const arr of byParent.values()) {
        arr.sort((a, b) => (a.ui2d?.zIndex ?? 0) - (b.ui2d?.zIndex ?? 0));
      }
      const scratch = document.createElement('canvas');
      const drawTree = (obj: typeof uiNodes[number], originX: number, originY: number) => {
        if (!obj.ui2d) return;
        const rect = resolveUi2DRect(obj, hudData.objects, viewSize);
        if (!rect) return;
        const left = originX + (rect.centerX - rect.width * 0.5);
        const top = originY + (rect.centerY - rect.height * 0.5);
        renderUi2DToCanvas(scratch, obj, this.project!, rect.width, rect.height);
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, obj.ui2d.opacity ?? 1));
        ctx.drawImage(
          scratch,
          viewRect.x + left * frame.scale,
          viewRect.y + top * frame.scale,
          rect.width * frame.scale,
          rect.height * frame.scale,
        );
        ctx.restore();
        if (UI2D_CONTAINER_SET.has(obj.ui2d.kind)) {
          for (const child of byParent.get(obj.id) ?? []) {
            drawTree(child, left, top);
          }
        }
      };
      for (const root of byParent.get('__root__') ?? []) {
        drawTree(root, 0, 0);
      }
    }

    return this.compCanvas;
  }

  async captureImage(width: number, height: number, frame: number): Promise<string> {
    const active = this.activeCameraRuntime(true);
    const data = active ? this.cameraDataFor(active.rt, active.obj) : null;
    const size = data ? fitAspect(width, height, aspectValue(data.aspect)) : { width, height };
    await this.runtime.waitForAssets();
    if (this.project?.compositor && hasActiveCompositor(this.project.compositor)) {
      await preloadCompositorImages(this.project.compositor, this.compImageCache);
    }
    this.beginOutput(size.width, size.height);
    try {
      const action = this.activeAction();
      const timeSec = frame / Math.max(1, this.project?.render.fps ?? 30);
      this.renderer.shadowMap.enabled = this.runtime.shadowsEnabled;
      this.runtime.applyAnimation(action, frame);
      this.runtime.resetSims();
      this.runtime.updateStylizedMaterials(timeSec);
      this.runtime.updateRealtimeReflections(true);
      const view = this.resolveRenderView(true);
      this.renderer.toneMappingExposure = view.data
        ? exposureFactor(view.data) * (this.runtime.globalExposure / 1.05)
        : this.runtime.globalExposure;
      this.renderScene(view.camera, view.rect, view.data, timeSec);
      const outCanvas = this.applyOutputCompositor(size.width, size.height, view.rect);
      return outCanvas.toDataURL('image/png');
    } finally {
      this.endOutput();
    }
  }

  async renderAnimation(
    width: number, height: number, start: number, end: number, fps: number,
    onProgress: (p: number) => void,
  ): Promise<Blob & { __ext?: 'mp4' | 'webm' }> {
    const active = this.activeCameraRuntime(true);
    const activeData = active ? this.cameraDataFor(active.rt, active.obj) : null;
    const rawSized = activeData ? fitAspect(width, height, aspectValue(activeData.aspect)) : { width, height };
    // H.264 requires even width/height
    const sized = {
      width: Math.max(2, Math.floor(rawSized.width / 2) * 2),
      height: Math.max(2, Math.floor(rawSized.height / 2) * 2),
    };
    await this.runtime.waitForAssets();
    const hudCheck = resolveHudSourceObjects(this.project);
    const hudCheckLookup = buildHudHierarchyLookup(this.project, hudCheck.objects);
    const hasUiOverlay = hudCheck.objects.some(
      (o) =>
        Boolean(o.ui2d) &&
        !isMobileOnlyUiKind(o.ui2d?.kind) &&
        isUi2DVisibleInHierarchy(o, hudCheckLookup, hudCheck.collectionVisibility),
    );
    const useComp = Boolean((this.project?.compositor && hasActiveCompositor(this.project.compositor)) || hasUiOverlay);
    if (this.project?.compositor && hasActiveCompositor(this.project.compositor)) {
      await preloadCompositorImages(this.project.compositor, this.compImageCache);
    }
    this.beginOutput(sized.width, sized.height);
    const canvas = this.renderer.domElement;
    this.runtime.resetSims();
    const action = this.activeAction();
    const total = Math.max(1, end - start + 1);
    const safeFps = Math.max(1, Math.round(fps));

    // Path 1: True frame-accurate MP4 (H.264) via WebCodecs + mp4-muxer
    const canWebCodecs = typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
    let h264Supported = false;
    if (canWebCodecs) {
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec: 'avc1.42001f',
          width: sized.width,
          height: sized.height,
          bitrate: 12_000_000,
          framerate: safeFps,
        });
        h264Supported = Boolean(support.supported);
      } catch {
        h264Supported = false;
      }
    }

    if (h264Supported) {
      try {
        const target = new ArrayBufferTarget();
        const muxer = new Muxer({
          target,
          video: { codec: 'avc', width: sized.width, height: sized.height },
          fastStart: 'in-memory',
        });
        let encodeError: Error | null = null;
        const encoder = new VideoEncoder({
          output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
          error: (e) => { encodeError = e instanceof Error ? e : new Error(String(e)); },
        });
        encoder.configure({
          codec: 'avc1.42001f',
          width: sized.width,
          height: sized.height,
          bitrate: 12_000_000,
          framerate: safeFps,
        });

        for (let f = start; f <= end; f++) {
          if (encodeError) throw encodeError;
          const idx = f - start;
          const timeSec = f / safeFps;
          this.renderer.shadowMap.enabled = this.runtime.shadowsEnabled;
          this.runtime.applyAnimation(action, f);
          this.runtime.stepSims(1 / safeFps, true);
          this.runtime.updateStylizedMaterials(timeSec);
          this.runtime.updateRealtimeReflections(idx === 0);
          const view = this.resolveRenderView(true);
          this.renderer.toneMappingExposure = view.data
            ? exposureFactor(view.data) * (this.runtime.globalExposure / 1.05)
            : this.runtime.globalExposure;
          this.renderScene(view.camera, view.rect, view.data, timeSec);
          const outCanvas = useComp ? this.applyOutputCompositor(sized.width, sized.height) : canvas;
          const timestampUs = Math.round((idx / safeFps) * 1_000_000);
          const durationUs = Math.round((1 / safeFps) * 1_000_000);
          const frame = new VideoFrame(outCanvas, { timestamp: timestampUs, duration: durationUs });
          encoder.encode(frame, { keyFrame: idx % Math.max(1, safeFps) === 0 });
          frame.close();
          onProgress((idx + 1) / total);
          // Yield to keep UI responsive
          if (idx % 2 === 0) await new Promise((r) => setTimeout(r, 0));
        }

        await encoder.flush();
        encoder.close();
        if (encodeError) throw encodeError;
        muxer.finalize();
        this.endOutput();
        const mp4Blob = new Blob([target.buffer], { type: 'video/mp4' }) as Blob & { __ext?: 'mp4' | 'webm' };
        mp4Blob.__ext = 'mp4';
        return mp4Blob;
      } catch {
        // Fall through cleanly to MediaRecorder if H.264 encoder fails at runtime
      }
    }

    // Path 2: Native MediaRecorder preferring MP4, falling back to WebM only if unsupported
    const captureTarget = useComp ? this.applyOutputCompositor(sized.width, sized.height) : canvas;
    const stream = captureTarget.captureStream(0);
    const track = stream.getVideoTracks()[0] as any;
    const mp4Mime = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4'].find((m) =>
      typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
    );
    const webmMime = ['video/webm;codecs=vp9', 'video/webm'].find((m) =>
      typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
    );
    const chosenMime = mp4Mime ?? webmMime ?? 'video/webm';
    const ext: 'mp4' | 'webm' = mp4Mime ? 'mp4' : 'webm';
    const recorder = new MediaRecorder(stream, { mimeType: chosenMime, videoBitsPerSecond: 12_000_000 });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const done = new Promise<Blob & { __ext?: 'mp4' | 'webm' }>((resolve) => {
      recorder.onstop = () => {
        const b = new Blob(chunks, { type: ext === 'mp4' ? 'video/mp4' : 'video/webm' }) as Blob & { __ext?: 'mp4' | 'webm' };
        b.__ext = ext;
        resolve(b);
      };
    });
    recorder.start();
    try {
      for (let f = start; f <= end; f++) {
        const timeSec = f / safeFps;
        this.renderer.shadowMap.enabled = this.runtime.shadowsEnabled;
        this.runtime.applyAnimation(action, f);
        this.runtime.stepSims(1 / safeFps, true);
        this.runtime.updateStylizedMaterials(timeSec);
        this.runtime.updateRealtimeReflections(f === start);
        const view = this.resolveRenderView(true);
        this.renderer.toneMappingExposure = view.data
          ? exposureFactor(view.data) * (this.runtime.globalExposure / 1.05)
          : this.runtime.globalExposure;
        this.renderScene(view.camera, view.rect, view.data, timeSec);
        if (useComp) this.applyOutputCompositor(sized.width, sized.height);
        track.requestFrame?.();
        onProgress((f - start + 1) / total);
        await new Promise((r) => setTimeout(r, 1000 / safeFps));
      }
    } finally {
      recorder.stop();
      await done;
      stream.getTracks().forEach((t) => t.stop());
      this.endOutput();
    }
    return done;
  }

  getStats() {
    let tris = 0;
    let verts = 0;
    for (const rt of this.runtime.runtimes.values()) {
      if (rt.mesh) {
        const g = rt.mesh.geometry;
        const idx = g.getIndex();
        tris += idx ? idx.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3;
        verts += g.getAttribute('position')?.count ?? 0;
      }
      if (rt.clothMesh) tris += Math.round((rt.clothMesh.geometry.getAttribute('position')?.count ?? 0) / 3);
    }
    return { tris: Math.round(tris), verts, objects: this.runtime.runtimes.size };
  }

  getCameraPose(): { position: Vec3; target: Vec3 } {
    const cam = this.orthographic ? this.orthoCamera : this.perspCamera;
    const t = this.orbit.target;
    return {
      position: [cam.position.x, cam.position.y, cam.position.z],
      target: [t.x, t.y, t.z],
    };
  }

  projectWorldToScreen(point: Vec3): { x: number; y: number; visible: boolean } {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    const cam = this.orthographic ? this.orthoCamera : this.perspCamera;
    const v = new THREE.Vector3(point[0], point[1], point[2]).project(cam);
    const visible = v.z >= -1 && v.z <= 1;
    return {
      x: (v.x * 0.5 + 0.5) * w,
      y: (-v.y * 0.5 + 0.5) * h,
      visible,
    };
  }

  getObjectScreenBounds(objectId: string): { x: number; y: number; width: number; height: number; visible: boolean } | null {
    const rt = this.runtime.runtimes.get(objectId);
    if (!rt) return null;
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    const cam = this.orthographic ? this.orthoCamera : this.perspCamera;
    rt.group.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(rt.group);
    if (box.isEmpty()) {
      const p = new THREE.Vector3();
      rt.group.getWorldPosition(p);
      const sp = p.project(cam);
      if (sp.z < -1 || sp.z > 1) return null;
      return {
        x: (sp.x * 0.5 + 0.5) * w - 20,
        y: (-sp.y * 0.5 + 0.5) * h - 20,
        width: 40,
        height: 40,
        visible: true,
      };
    }
    const corners = [
      new THREE.Vector3(box.min.x, box.min.y, box.min.z),
      new THREE.Vector3(box.max.x, box.min.y, box.min.z),
      new THREE.Vector3(box.min.x, box.max.y, box.min.z),
      new THREE.Vector3(box.max.x, box.max.y, box.min.z),
      new THREE.Vector3(box.min.x, box.min.y, box.max.z),
      new THREE.Vector3(box.max.x, box.min.y, box.max.z),
      new THREE.Vector3(box.min.x, box.max.y, box.max.z),
      new THREE.Vector3(box.max.x, box.max.y, box.max.z),
    ];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let anyVisible = false;
    for (const c of corners) {
      const p = c.project(cam);
      if (p.z < -1 || p.z > 1) continue;
      anyVisible = true;
      const sx = (p.x * 0.5 + 0.5) * w;
      const sy = (-p.y * 0.5 + 0.5) * h;
      if (sx < minX) minX = sx;
      if (sx > maxX) maxX = sx;
      if (sy < minY) minY = sy;
      if (sy > maxY) maxY = sy;
    }
    if (!anyVisible || !Number.isFinite(minX)) return null;
    const pad = 4;
    const x = minX - pad;
    const y = minY - pad;
    const width = Math.max(24, maxX - minX + pad * 2);
    const height = Math.max(24, maxY - minY + pad * 2);
    if (x + width < -40 || x > w + 40 || y + height < -40 || y > h + 40) return null;
    return { x, y, width, height, visible: true };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('prism:system-action', this.onSystemAction);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('dblclick', this.onDoubleClick);
    this.cursor3dMarker.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      if (Array.isArray(m.material)) m.material.forEach((mat) => mat?.dispose?.());
      else m.material?.dispose?.();
    });
    this.gizmo.dispose();
    this.orbit.removeEventListener('start', this.onOrbitStart);
    this.orbit.dispose();
    this.postPipeline.dispose();
    clearAllMobileControls();
    this.blueprintRunner.dispose();
    this.psRuntime.dispose();
    spatialAudioSystem.stop();
    destructionSystem.clearDebris();
    this.engineCore.stopSession(this.project?.id ?? 'editor');
    this.unregisterPerfHost?.();
    this.unregisterPerfHost = null;
    this.runtime.dispose();
    this.roomEnvTarget?.dispose();
    this.roomEnvTarget = null;
    this.renderer.dispose();
  }
}
