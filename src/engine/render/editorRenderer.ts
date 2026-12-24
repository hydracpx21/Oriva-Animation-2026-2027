import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { CameraData, Project, SelectionState, Transform, Vec3 } from '../../types';
import {
  aspectValue, dofUniforms, exposureFactor, fitAspect, focalToFov, verticalFov,
} from '../camera/cinematic';
import { hasActivePostStyle, normalizeProjectStyle } from '../style/animationStyle';
import { StylizedPostShader, syncPostStyleUniforms } from '../style/postStylePass';
import { SceneRuntime } from './sceneRuntime';
import { edgesOf, getVertex } from '../geometry/meshData';
import { clock } from '../../store/clock';
import { usePlayMode, type PlayModeStatus } from '../../store/playMode';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

RectAreaLightUniformsLib.init();

const ACCENT = 0x8b7cff;

/**
 * Final DOF pass. Applies exposure with a linear transfer rather than ACES:
 * unlit materials (sky, guides) bypass tone mapping in the direct viewport,
 * so ACES here would make the render diverge visibly from the preview.
 */
class CinematicOutputPass extends OutputPass {
  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, dt: number, maskActive: boolean) {
    const previous = renderer.toneMapping;
    renderer.toneMapping = THREE.LinearToneMapping;
    super.render(renderer, writeBuffer, readBuffer, dt, maskActive);
    renderer.toneMapping = previous;
  }
}

export interface RendererCallbacks {
  onSelect: (ids: string[], additive: boolean) => void;
  onTransformCommit: (id: string, transform: Transform) => void;
  onTransformStart?: () => void;
  onBoneSelect?: (objectId: string, boneId: string | null) => void;
  onPlayInteract?: (objectId: string, name: string) => void;
}

export interface EditorStateInput {
  mode: 'object' | 'edit' | 'sculpt' | 'pose';
  tool: string;
  shading: 'solid' | 'material' | 'wireframe' | 'rendered';
  showOverlays: boolean;
  showGrid: boolean;
  cameraView: boolean;
  orthographic: boolean;
  activeCameraId: string | null;
  selection: SelectionState;
  editSelection?: SelectionState;
  transformMode: 'translate' | 'rotate' | 'scale' | 'none';
  transformSpace: 'world' | 'local';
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
  selection: SelectionState = { objectIds: [], vertices: [], edges: [], faces: [], boneId: null };
  editSelection: SelectionState = { objectIds: [], vertices: [], edges: [], faces: [], boneId: null };
  transformMode: 'translate' | 'rotate' | 'scale' | 'none' = 'translate';
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private boxes = new Map<string, THREE.BoxHelper>();
  private selectionEdges = new Map<string, THREE.LineSegments>();
  private editOverlay = new THREE.Group();
  private brushCursor: THREE.Mesh;
  private dragging = false;
  private draggedId: string | null = null;
  private lastFrame = -999;
  private lastTime = 0;
  private raf = 0;
  private outputMode = false;
  private outputSize = { width: 1, height: 1 };
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bokehPass: BokehPass | null = null;
  private stylePass: ShaderPass | null = null;
  private composerKey = '';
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

  constructor(canvas: HTMLCanvasElement, callbacks: RendererCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#4a4e54');
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;
    pmrem.dispose();

    this.perspCamera = new THREE.PerspectiveCamera(45, 1, 0.08, 2000);
    this.perspCamera.position.set(4.5, 3.2, 5.6);
    this.orthoCamera = new THREE.OrthographicCamera(-4, 4, 4, -4, -2000, 2000);
    this.orthoCamera.position.copy(this.perspCamera.position);
    this.runtime = new SceneRuntime(this.scene);
    this.runtime.setRenderer(this.renderer, this.scene.environment);
    this.scene.add(this.editOverlay);
    this.editOverlay.name = 'editOverlay';

    this.orbit = new OrbitControls(this.perspCamera, canvas);
    this.configureOrbit();
    this.orbit.target.set(0, 1, 0);
    this.orbit.update();

    this.gizmo = new TransformControls(this.perspCamera, canvas);
    this.gizmo.setSize(0.85);
    this.gizmo.setMode('translate');
    this.gizmo.enabled = false;
    this.gizmoHelper = this.gizmo.getHelper();
    this.gizmoHelper.visible = false;
    this.scene.add(this.gizmoHelper);
    this.gizmo.addEventListener('dragging-changed', (e: any) => {
      if (!this.gizmo.enabled && e.value) return;
      this.dragging = Boolean(e.value);
      this.orbit.enabled = !e.value;
      if (!e.value) {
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

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('dblclick', this.onDoubleClick);
    this.resize();
    this.loop();
  }

  private configureOrbit() {
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.09;
    this.orbit.screenSpacePanning = true;
    this.orbit.minDistance = 0.01;
    this.orbit.maxDistance = 20000;
    this.orbit.minPolarAngle = 0;
    this.orbit.maxPolarAngle = Math.PI;
    this.orbit.zoomToCursor = true;
    this.orbit.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN } as any;
    this.orbit.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  }

  get camera(): THREE.Camera {
    return this.orthographic ? this.orthoCamera : this.perspCamera;
  }

  setProject(project: Project) {
    this.project = project;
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
    this.setCameraView(this.cameraView, this.activeCameraId);
    this.refreshSelectionVisuals();
  }

  setState(input: Partial<EditorStateInput>) {
    let modeChanged = false;
    if (input.mode !== undefined && input.mode !== this.mode) { this.mode = input.mode; modeChanged = true; }
    if (input.tool !== undefined) this.tool = input.tool;
    if (input.shading !== undefined && input.shading !== this.runtime.shading) this.runtime.setShading(input.shading);
    if (input.showOverlays !== undefined) this.showOverlays = input.showOverlays;
    if (input.showGrid !== undefined) { this.showGrid = input.showGrid; this.runtime.setGridVisible(input.showGrid); }
    if (input.cameraView !== undefined || input.activeCameraId !== undefined) {
      this.setCameraView(input.cameraView ?? this.cameraView, input.activeCameraId !== undefined ? input.activeCameraId : this.activeCameraId);
    }
    if (input.orthographic !== undefined && input.orthographic !== this.orthographic) this.setOrthographic(input.orthographic);
    if (input.selection) this.selection = input.selection;
    if (input.editSelection) this.editSelection = input.editSelection;
    if (input.transformMode !== undefined) this.setTransformMode(input.transformMode);
    if (input.transformSpace !== undefined) this.gizmo.setSpace(input.transformSpace);
    if (input.snap !== undefined) {
      this.gizmo.setTranslationSnap(input.snap ? 0.25 : null);
      this.gizmo.setRotationSnap(input.snap ? Math.PI / 12 : null);
      this.gizmo.setScaleSnap(input.snap ? 0.1 : null);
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
    this.orbit.dispose();
    this.orbit = new OrbitControls(next, this.canvas);
    this.configureOrbit();
    this.orbit.target.copy(target);
    this.orbit.update();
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
    if (opts.status === 'stopped') {
      this.playKeys.clear();
      this.fpsFrames = 0;
      this.fpsLastAt = 0;
    }
    if (prevStatus !== opts.status || prevClean !== opts.clean) {
      const hideHelpers = opts.status !== 'stopped' && opts.clean;
      this.runtime.setPlayHelpersHidden(hideHelpers, hideHelpers ? false : this.showGrid);
      if (!hideHelpers) {
        this.runtime.setHelpersVisible(this.showOverlays);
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
  }

  setPlayKeys(keys: Iterable<string>) {
    this.playKeys = new Set(keys);
  }

  resetPlayRuntime(restoreFrame?: number) {
    const targetFrame = restoreFrame ?? clock.frame;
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
    return this.runtime.applyPlayImpulse(id, this.playRayDir, 7.2);
  }

  private resolveGizmoTarget(): THREE.Object3D | null {
    if (this.playStatus !== 'stopped') return null;
    if (!this.showOverlays || this.transformMode === 'none' || this.mode !== 'object') return null;
    if (!this.project || this.selection.objectIds.length === 0) return null;
    const id = this.selection.objectIds[0];
    const obj = this.project.objects.find((o) => o.id === id);
    if (!obj || obj.locked) return null;
    const rt = this.runtime.runtimes.get(id);
    if (!rt?.group?.parent) return null;
    if (!this.isVisibleInHierarchy(rt.group)) return null;
    return rt.group;
  }

  private detachGizmo() {
    this.gizmo.detach();
    this.gizmo.enabled = false;
    this.gizmoHelper.visible = false;
  }

  setTransformMode(mode: 'translate' | 'rotate' | 'scale' | 'none') {
    this.transformMode = mode;
    if (mode === 'none') this.detachGizmo();
    else {
      this.gizmo.setMode(mode);
      this.attachGizmo();
    }
  }

  private attachGizmo() {
    const target = this.resolveGizmoTarget();
    if (!target) {
      this.detachGizmo();
      return;
    }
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

    for (const id of this.selection.objectIds) {
      const rt = this.runtime.runtimes.get(id);
      if (!rt) continue;
      const box = new THREE.BoxHelper(rt.group, ACCENT);
      box.userData.helper = true;
      box.material.depthTest = false;
      box.material.transparent = true;
      box.material.opacity = 0.9;
      box.renderOrder = 8;
      this.scene.add(box);
      this.boxes.set(id, box);
      if (rt.mesh) {
        const triCount = rt.mesh.geometry.index
          ? rt.mesh.geometry.index.count / 3
          : (rt.mesh.geometry.getAttribute('position')?.count ?? 0) / 3;
        if (triCount <= 12000) {
          const edges = new THREE.LineSegments(
            new THREE.EdgesGeometry(rt.mesh.geometry, 28),
            new THREE.LineBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.45, depthTest: false }),
          );
          edges.userData.helper = true;
          edges.renderOrder = 7;
          rt.mesh.add(edges);
          this.selectionEdges.set(id, edges);
        }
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
    if (sel.objectIds[0]) this.buildEditOverlay(sel.objectIds[0]);
  }

  private buildEditOverlay(objectId: string) {
    const rt = this.runtime.runtimes.get(objectId);
    if (!rt?.baseMeshData) return;
    const mesh = rt.baseMeshData;
    const sel = this.editSelection;
    const pointGeo = new THREE.BufferGeometry();
    const pos = new Float32Array(mesh.positions);
    const col = new Float32Array(mesh.positions.length);
    const selectedVerts = new Set(sel.vertices);
    for (let i = 0; i < mesh.positions.length / 3; i++) {
      const c = selectedVerts.has(i) ? [0.545, 0.486, 1] : [0.55, 0.6, 0.7];
      col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
    }
    pointGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pointGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const points = new THREE.Points(pointGeo, new THREE.PointsMaterial({
      size: 0.045, sizeAttenuation: true, vertexColors: true, depthTest: false, transparent: true, opacity: 0.95,
    }));
    points.renderOrder = 9;
    points.userData.helper = true;
    this.editOverlay.add(points);

    const allEdges = edgesOf(mesh);
    const edgePos: number[] = [];
    const selEdgePos: number[] = [];
    const selectedEdges = new Set(sel.edges);
    for (const [k, [a, b]] of allEdges) {
      const pa = getVertex(mesh, a);
      const pb = getVertex(mesh, b);
      const target = selectedEdges.has(k) ? selEdgePos : edgePos;
      target.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2]);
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
        const f = mesh.faces[fi];
        if (!f) continue;
        for (let i = 1; i < f.length - 1; i++) {
          for (const v of [f[0], f[i], f[i + 1]]) vp.push(...getVertex(mesh, v));
        }
      }
      if (vp.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3));
        const faceMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
          color: ACCENT, transparent: true, opacity: 0.32, depthTest: false, side: THREE.DoubleSide,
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

  pickVertex(objectId: string, clientX: number, clientY: number, threshold = 12): number | null {
    const rt = this.runtime.runtimes.get(objectId);
    if (!rt?.baseMeshData) return null;
    const rect = this.ndc(clientX, clientY);
    const cam = this.camera;
    const v = new THREE.Vector3();
    let best = -1;
    let bestD = threshold;
    for (let i = 0; i < rt.baseMeshData.positions.length / 3; i++) {
      v.set(rt.baseMeshData.positions[i * 3], rt.baseMeshData.positions[i * 3 + 1], rt.baseMeshData.positions[i * 3 + 2]);
      v.applyMatrix4(rt.group.matrixWorld).project(cam);
      if (v.z < -1 || v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * rect.width + rect.left;
      const sy = (-v.y * 0.5 + 0.5) * rect.height + rect.top;
      const d = Math.hypot(sx - clientX, sy - clientY);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best >= 0 ? best : null;
  }

  pickEdge(objectId: string, clientX: number, clientY: number, threshold = 10): string | null {
    const rt = this.runtime.runtimes.get(objectId);
    if (!rt?.baseMeshData) return null;
    const rect = this.ndc(clientX, clientY);
    const cam = this.camera;
    const project = (idx: number) => {
      const v = new THREE.Vector3(
        rt.baseMeshData!.positions[idx * 3], rt.baseMeshData!.positions[idx * 3 + 1], rt.baseMeshData!.positions[idx * 3 + 2],
      ).applyMatrix4(rt.group.matrixWorld).project(cam);
      return { x: (v.x * 0.5 + 0.5) * rect.width + rect.left, y: (-v.y * 0.5 + 0.5) * rect.height + rect.top };
    };
    let best: string | null = null;
    let bestD = threshold;
    for (const [k, [a, b]] of edgesOf(rt.baseMeshData)) {
      const pa = project(a), pb = project(b);
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((clientX - pa.x) * dx + (clientY - pa.y) * dy) / len2));
      const d = Math.hypot(pa.x + dx * t - clientX, pa.y + dy * t - clientY);
      if (d < bestD) { bestD = d; best = k; }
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
    this.downPos = { x: e.clientX, y: e.clientY };
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const dist = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
    if (dist > 5 || this.dragging) return;
    if (this.playStatus === 'playing') {
      const hit = this.raycastScene(e.clientX, e.clientY);
      if (hit) {
        const view = this.resolveRenderView(false);
        this.raycaster.setFromCamera(this.pointer, view.camera);
        this.playRayDir.copy(this.raycaster.ray.direction);
        this.runtime.applyPlayImpulse(hit.objectId, this.playRayDir, 6.8);
        const obj = this.project?.objects.find((o) => o.id === hit.objectId);
        this.callbacks.onPlayInteract?.(hit.objectId, obj?.name ?? 'Objeto');
      }
      return;
    }
    if (this.playStatus !== 'stopped') return;
    if (this.mode !== 'object') {
      if (this.mode === 'pose') {
        const bone = this.pickBone(e.clientX, e.clientY);
        if (bone) this.callbacks.onBoneSelect?.(bone.objectId, bone.boneId);
      }
      return;
    }
    const hit = this.raycastScene(e.clientX, e.clientY);
    if (hit) this.callbacks.onSelect([hit.objectId], e.shiftKey);
    else this.callbacks.onSelect([], e.shiftKey);
  };

  private onDoubleClick = () => {
    this.focusSelection();
  };

  focusSelection() {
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
    const wanted = preferProjectActive
      ? (this.project.activeCameraId ?? null)
      : (this.activeCameraId ?? this.project.activeCameraId ?? null);
    let obj = wanted ? this.project.objects.find((o) => o.id === wanted && o.kind === 'camera') : null;
    if (!obj) obj = this.project.objects.find((o) => o.kind === 'camera') ?? null;
    if (!obj?.camera) return null;
    const rt = this.runtime.runtimes.get(obj.id);
    if (!rt?.camera) return null;
    return { obj, rt, camera: rt.camera };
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
        const center = new THREE.Box3().setFromObject(target.group).getCenter(new THREE.Vector3());
        const camPos = camera.getWorldPosition(new THREE.Vector3());
        return Math.max(0.05, camPos.distanceTo(center));
      }
      this.raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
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
    const useCam = forOutput || this.cameraView || (this.playStatus !== 'stopped' && this.playUseActiveCam);
    if (!useCam) {
      return { camera: this.camera, data: null as CameraData | null, rect: { x: 0, y: 0, width: w, height: h, aspect: w / Math.max(1, h) } };
    }
    const active = this.activeCameraRuntime(forOutput);
    if (!active) {
      return { camera: this.camera, data: null as CameraData | null, rect: { x: 0, y: 0, width: w, height: h, aspect: w / Math.max(1, h) } };
    }
    const data = this.cameraDataFor(active.rt, active.obj);
    const rect = this.viewRect(w, h, data);
    this.applyCameraLens(active.camera, data, rect.aspect);
    return { camera: active.camera, data, rect };
  }

  private ensureComposer(width: number, height: number, camera: THREE.Camera) {
    const key = `${width}x${height}`;
    if (!this.composer) {
      this.composer = new EffectComposer(this.renderer);
      this.renderPass = new RenderPass(this.scene, camera);
      this.bokehPass = new BokehPass(this.scene, camera, { focus: 5, aperture: 0.001, maxblur: 0.018 });
      this.stylePass = new ShaderPass(StylizedPostShader);
      this.composer.addPass(this.renderPass);
      this.composer.addPass(this.bokehPass);
      this.composer.addPass(new CinematicOutputPass());
      this.composer.addPass(this.stylePass);
      this.composerKey = key;
      this.composer.setSize(width, height);
    }
    if (this.renderPass) this.renderPass.camera = camera;
    if (this.bokehPass) this.bokehPass.camera = camera;
    if (this.composerKey !== key) {
      this.composer.setSize(width, height);
      this.composerKey = key;
    }
  }

  private renderScene(
    camera: THREE.Camera,
    rect: { x: number; y: number; width: number; height: number },
    data: CameraData | null,
    timeSec = performance.now() / 1000,
  ) {
    this.runtime.syncSkyboxCamera(camera.position);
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
    const projStyle = this.project ? normalizeProjectStyle(this.project.style) : null;
    const usePostStyle = Boolean(projStyle && hasActivePostStyle(projStyle));

    if (dof || usePostStyle) {
      this.ensureComposer(rect.width, rect.height, camera);
      if (this.bokehPass) {
        this.bokehPass.enabled = dof;
        if (dof && data) {
          const focus = this.focusDistanceFor(data, camera);
          const uniforms = dofUniforms(data, focus);
          const bu = this.bokehPass.uniforms as any;
          bu.focus.value = uniforms.focus;
          bu.aperture.value = uniforms.aperture;
          bu.maxblur.value = uniforms.maxblur;
          bu.aspect.value = (camera as THREE.PerspectiveCamera).aspect;
          bu.nearClip.value = (camera as THREE.PerspectiveCamera).near;
          bu.farClip.value = (camera as THREE.PerspectiveCamera).far;
        }
      }
      if (this.stylePass) {
        this.stylePass.enabled = usePostStyle;
        if (usePostStyle && projStyle) {
          syncPostStyleUniforms(
            this.stylePass.uniforms as Record<string, THREE.IUniform<any>>,
            projStyle,
            Math.max(1, rect.width),
            Math.max(1, rect.height),
            timeSec,
          );
        }
      }
      this.composer!.render();
    } else {
      this.renderer.render(this.scene, camera);
    }
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, fullW, fullH);
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = this.lastTime ? Math.min(0.1, (now - this.lastTime) / 1000) : 0.016;
    this.lastTime = now;

    const view = this.resolveRenderView(false);
    const hidePlayHelpers = this.playStatus !== 'stopped' && this.playClean;

    if (this.project) {
      const action = this.activeAction();
      if (this.playStatus === 'playing') {
        const simDt = dt * Math.max(0.1, Math.min(4, clock.speed));
        this.runtime.applyAnimation(action, clock.frame, this.draggedId);
        this.runtime.stepSims(simDt, true, false);
        this.runtime.stepPlayControls(simDt, this.playTargetId, this.playKeys, view.camera);
        this.lastFrame = clock.frame;
        this.fpsFrames += 1;
        if (!this.fpsLastAt) this.fpsLastAt = now;
        if (now - this.fpsLastAt >= 350) {
          const fps = Math.round((this.fpsFrames * 1000) / Math.max(1, now - this.fpsLastAt));
          this.fpsFrames = 0;
          this.fpsLastAt = now;
          usePlayMode.getState().setLiveFps(fps);
        }
      } else if (this.playStatus === 'paused') {
        // Keep simulated physics/particles/cloth/hair frozen; allow manual timeline scrubbing to update keyframes.
        if (clock.frame !== this.lastFrame) {
          this.runtime.applyAnimation(action, clock.frame, this.draggedId);
          this.lastFrame = clock.frame;
        }
        this.fpsLastAt = now;
        this.fpsFrames = 0;
      } else if (clock.playing) {
        this.runtime.applyAnimation(action, clock.frame, this.draggedId);
        this.runtime.stepSims(dt, true, false);
        this.lastFrame = clock.frame;
      } else if (clock.frame !== this.lastFrame) {
        this.runtime.applyAnimation(action, clock.frame, this.draggedId);
        this.runtime.resetSims();
        this.lastFrame = clock.frame;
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
    this.orbit.update();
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
      this.brushCursor.visible = !hidePlayHelpers && this.brushCursor.visible && (this.mode === 'sculpt');
    }
    const timeSec = now / 1000;
    this.runtime.updateStylizedMaterials(timeSec);
    const activeCamView = this.cameraView || (this.playStatus !== 'stopped' && this.playUseActiveCam);
    this.runtime.updateGrid(view.camera, activeCamView ? view.camera.getWorldPosition(this.gridFocus) : this.orbit.target);
    this.renderer.toneMappingExposure = view.data ? exposureFactor(view.data) : 1.05;
    this.renderScene(view.camera, view.rect, view.data, timeSec);
  };

  /* ---------------------------------------------------------------- */
  /* Output rendering                                                  */
  /* ---------------------------------------------------------------- */

  private outputHidden: Array<[THREE.Object3D, boolean]> = [];
  private gridFocus = new THREE.Vector3();

  private beginOutput(width: number, height: number) {
    this.outputMode = true;
    this.outputSize = { width, height };
    this.composerKey = '';
    this.outputHidden = [];
    const hide = (o: THREE.Object3D | undefined | null) => {
      if (!o) return;
      this.outputHidden.push([o, o.visible]);
      o.visible = false;
    };
    hide(this.gizmoHelper);
    hide(this.editOverlay);
    hide(this.brushCursor);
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
    this.resize();
  }

  async captureImage(width: number, height: number, frame: number): Promise<string> {
    const active = this.activeCameraRuntime(true);
    const data = active ? this.cameraDataFor(active.rt, active.obj) : null;
    const size = data ? fitAspect(width, height, aspectValue(data.aspect)) : { width, height };
    this.beginOutput(size.width, size.height);
    try {
      const action = this.activeAction();
      const timeSec = frame / Math.max(1, this.project?.render.fps ?? 30);
      this.runtime.applyAnimation(action, frame);
      this.runtime.resetSims();
      this.runtime.updateStylizedMaterials(timeSec);
      const view = this.resolveRenderView(true);
      this.renderer.toneMappingExposure = view.data ? exposureFactor(view.data) : 1.05;
      this.renderScene(view.camera, view.rect, view.data, timeSec);
      return this.renderer.domElement.toDataURL('image/png');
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
          this.runtime.applyAnimation(action, f);
          this.runtime.stepSims(1 / safeFps, true);
          this.runtime.updateStylizedMaterials(timeSec);
          const view = this.resolveRenderView(true);
          this.runtime.syncSkyboxCamera(view.camera.position);
          this.renderer.toneMappingExposure = view.data ? exposureFactor(view.data) : 1.1;
          this.renderScene(view.camera, view.rect, view.data, timeSec);
          const timestampUs = Math.round((idx / safeFps) * 1_000_000);
          const durationUs = Math.round((1 / safeFps) * 1_000_000);
          const frame = new VideoFrame(canvas, { timestamp: timestampUs, duration: durationUs });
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
    const stream = canvas.captureStream(0);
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
        this.runtime.applyAnimation(action, f);
        this.runtime.stepSims(1 / safeFps, true);
        this.runtime.updateStylizedMaterials(timeSec);
        const view = this.resolveRenderView(true);
        this.runtime.syncSkyboxCamera(view.camera.position);
        this.renderer.toneMappingExposure = view.data ? exposureFactor(view.data) : 1.1;
        this.renderScene(view.camera, view.rect, view.data, timeSec);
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

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('dblclick', this.onDoubleClick);
    this.gizmo.dispose();
    this.orbit.dispose();
    this.composer?.dispose();
    this.runtime.dispose();
    this.renderer.dispose();
  }
}
