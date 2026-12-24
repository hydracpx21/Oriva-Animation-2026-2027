import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  BoxSelect, Camera, Crosshair, Eye, Focus, Grid2x2, Magnet, MousePointer2, Move3d,
  Rotate3d, Scaling, Square, Video, Scan, Brush, Bone, ArrowUpFromLine, SquareDashed,
  Scissors, Component, PaintBucket, FlipHorizontal2, CircleDashed, Plus,
  Play, Pause, RotateCcw, ArrowUp, Zap,
} from 'lucide-react';
import { EditorRenderer } from '../../engine/render/editorRenderer';
import { setViewportRenderer } from '../../engine/render/bridge';
import { CameraGuides } from './CameraGuides';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { useClock } from '../../store/useClock';
import { usePlayMode } from '../../store/playMode';
import type { MeshData, SelectionState, ToolId } from '../../types';
import { cloneObjectDeep } from '../../lib/utils';
import {
  bevelFaces, extrudeFaces, fillHoles, flipFaces, insetFaces, loopCut, mergeSelected,
  selectedVertsForEdges, selectedVertsForFaces, subdivideFaces, transformVertices,
} from '../../engine/edit/meshOps';
import { sculptMesh, type SculptBrush } from '../../engine/sculpt/sculpt';
import { SelectField, Toast, useToast } from '../ui/controls';

const VIEW_OPTIONS = [
  { value: 'perspective', label: 'Perspectiva' },
  { value: 'front', label: 'Frontal' },
  { value: 'back', label: 'Traseira' },
  { value: 'left', label: 'Esquerda' },
  { value: 'right', label: 'Direita' },
  { value: 'top', label: 'Superior' },
  { value: 'bottom', label: 'Inferior' },
];

export function Viewport() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<EditorRenderer | null>(null);
  const project = useStudio((s) => s.project);
  const revision = useStudio((s) => s.revision);
  const mode = useStudio((s) => s.mode);
  const tool = useStudio((s) => s.tool);
  const selection = useStudio((s) => s.selection);
  const selectMode = useStudio((s) => s.selectMode);
  const shading = useStudio((s) => s.shading);
  const showOverlays = useStudio((s) => s.showOverlays);
  const cameraView = useStudio((s) => s.cameraView);
  const orthographic = useStudio((s) => s.orthographic);
  const transformSpace = useStudio((s) => s.transformSpace);
  const snap = useStudio((s) => s.snap);
  const sculpt = useStudio((s) => s.sculpt);
  const setMode = useStudio((s) => s.setMode);
  const setWorkspace = useStudio((s) => s.setWorkspace);
  const setTool = useStudio((s) => s.setTool);
  const setSelectMode = useStudio((s) => s.setSelectMode);
  const setShading = useStudio((s) => s.setShading);
  const setShowOverlays = useStudio((s) => s.setShowOverlays);
  const setCameraView = useStudio((s) => s.setCameraView);
  const setOrthographic = useStudio((s) => s.setOrthographic);
  const setTransformSpace = useStudio((s) => s.setTransformSpace);
  const setSnap = useStudio((s) => s.setSnap);
  const setSculpt = useStudio((s) => s.setSculpt);
  const { frame, playing, fps } = useClock();
  const playStatus = usePlayMode((s) => s.status);
  const playSpeed = usePlayMode((s) => s.speed);
  const playTargetId = usePlayMode((s) => s.targetId);
  const playUseActiveCam = usePlayMode((s) => s.useActiveCamera);
  const playClean = usePlayMode((s) => s.cleanViewport);
  const liveFps = usePlayMode((s) => s.liveFps);
  const startPlay = usePlayMode((s) => s.play);
  const pausePlay = usePlayMode((s) => s.pause);
  const stopPlay = usePlayMode((s) => s.stop);
  const restartPlay = usePlayMode((s) => s.restart);
  const setPlaySpeed = usePlayMode((s) => s.setSpeed);
  const setPlayTargetId = usePlayMode((s) => s.setTargetId);
  const setPlayUseActiveCam = usePlayMode((s) => s.setUseActiveCamera);
  const setPlayClean = usePlayMode((s) => s.setCleanViewport);
  const [showGrid, setShowGrid] = useState(true);
  const [stats, setStats] = useState({ tris: 0, verts: 0, objects: 0 });
  const [amount, setAmount] = useState(0.22);
  const { message, show } = useToast();
  const dragRef = useRef<any>(null);
  const lastPointer = useRef({ x: 0, y: 0 });
  const playKeysRef = useRef<Set<string>>(new Set());

  const selectedObj = useMemo(
    () => project?.objects.find((o) => o.id === selection.objectIds[0]) ?? null,
    [project, selection.objectIds],
  );
  const activeCameraId = useMemo(() => {
    const projectActive = project?.activeCameraId
      ? project.objects.find((o) => o.id === project.activeCameraId && o.kind === 'camera')
      : null;
    if (projectActive) return projectActive.id;
    if (selectedObj?.kind === 'camera') return selectedObj.id;
    return project?.objects.find((o) => o.kind === 'camera')?.id ?? null;
  }, [project, selectedObj]);

  useEffect(() => {
    if (!canvasRef.current) return;
    const r = new EditorRenderer(canvasRef.current, {
      onSelect: (ids, additive) => useStudio.getState().setSelection(ids, additive),
      onTransformCommit: (id, t) => useStudio.getState().setTransform(id, t, false),
      onTransformStart: () => useStudio.getState().pushHistory(),
      onBoneSelect: (objectId, boneId) => {
        useStudio.getState().setSelection([objectId]);
        useStudio.getState().setBone(boneId);
      },
      onPlayInteract: (_id, name) => {
        show(`Impulso aplicado em "${name}"`);
      },
    });
    rendererRef.current = r;
    setViewportRenderer(r);
    const project0 = useStudio.getState().project;
    if (project0) r.setProject(project0);
    const ro = new ResizeObserver(() => r.resize());
    if (containerRef.current) ro.observe(containerRef.current);
    const statsTimer = window.setInterval(() => setStats(r.getStats()), 700);
    return () => {
      window.clearInterval(statsTimer);
      ro.disconnect();
      r.dispose();
      setViewportRenderer(null);
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (rendererRef.current && project) rendererRef.current.setProject(project);
  }, [project, revision]);

  useEffect(() => {
    const r = rendererRef.current;
    if (!r) return;
    const transformMode = mode === 'object' && selection.objectIds.length > 0
      ? (tool === 'rotate' ? 'rotate' : tool === 'scale' ? 'scale' : 'translate')
      : 'none';
    r.setState({
      mode,
      tool,
      shading,
      showOverlays,
      showGrid,
      cameraView,
      orthographic,
      activeCameraId,
      selection,
      editSelection: selection,
      transformMode,
      transformSpace,
      snap,
    });
    if (mode !== 'sculpt') r.setBrushCursor(null, null, sculpt.radius);
  }, [mode, tool, shading, showOverlays, showGrid, cameraView, orthographic, activeCameraId, selection, transformSpace, snap, sculpt.radius]);

  const playableTargets = useMemo(() => {
    return (project?.objects ?? []).filter(
      (o) => !o.parentId && (o.kind === 'armature' || o.kind === 'mesh' || o.kind === 'empty' || o.kind === 'group'),
    );
  }, [project?.objects]);

  const resolvedPlayTargetId = useMemo(() => {
    if (playTargetId && playableTargets.some((o) => o.id === playTargetId)) return playTargetId;
    if (selectedObj && playableTargets.some((o) => o.id === selectedObj.id)) return selectedObj.id;
    const arm = playableTargets.find((o) => o.kind === 'armature');
    if (arm) return arm.id;
    return playableTargets[0]?.id ?? null;
  }, [playTargetId, playableTargets, selectedObj]);

  useEffect(() => {
    const r = rendererRef.current;
    if (!r) return;
    r.setPlayMode({
      status: playStatus,
      clean: playClean,
      useActiveCamera: playUseActiveCam,
      targetId: resolvedPlayTargetId,
    });
  }, [playStatus, playClean, playUseActiveCam, resolvedPlayTargetId]);

  useEffect(() => {
    if (playStatus === 'stopped') {
      playKeysRef.current.clear();
      rendererRef.current?.setPlayKeys([]);
      return;
    }
    const tracked = new Set([
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'ShiftLeft', 'ShiftRight',
    ]);
    const onDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable)) return;
      if (tracked.has(e.code)) {
        if (e.code.startsWith('Arrow')) e.preventDefault();
        playKeysRef.current.add(e.code);
        rendererRef.current?.setPlayKeys(playKeysRef.current);
      } else if (e.code === 'KeyJ' && playStatus === 'playing') {
        rendererRef.current?.triggerPlayJump();
      } else if (e.code === 'KeyC' && activeCameraId) {
        setPlayUseActiveCam(!usePlayMode.getState().useActiveCamera);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (playKeysRef.current.delete(e.code)) {
        rendererRef.current?.setPlayKeys(playKeysRef.current);
      }
    };
    const onBlur = () => {
      playKeysRef.current.clear();
      rendererRef.current?.setPlayKeys([]);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [playStatus, activeCameraId, setPlayUseActiveCam]);

  const localDelta = (dx: number, dy: number, point: THREE.Vector3, objectId: string) => {
    const r = rendererRef.current!;
    const cam = r.camera as THREE.PerspectiveCamera;
    const h = canvasRef.current?.clientHeight ?? 600;
    const dist = cam.position.distanceTo(point);
    const fov = cam.fov ? (cam.fov * Math.PI) / 180 : 0.8;
    const perPixel = (2 * Math.tan(fov / 2) * dist) / Math.max(1, h);
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).multiplyScalar(dx * perPixel);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1).multiplyScalar(-dy * perPixel);
    const world = right.add(up);
    const rt = r.runtime.runtimes.get(objectId);
    if (rt) {
      const q = rt.group.getWorldQuaternion(new THREE.Quaternion()).invert();
      world.applyQuaternion(q);
    }
    return [world.x, world.y, world.z] as [number, number, number];
  };

  const getMesh = () => {
    const st = useStudio.getState();
    return st.project?.objects.find((o) => o.id === st.selection.objectIds[0] && o.kind === 'mesh') ?? null;
  };

  const setEditSel = (patch: Partial<SelectionState>) => {
    const st = useStudio.getState();
    useStudio.setState({ selection: { ...st.selection, ...patch } });
  };

  const applyEditOperation = (op?: ToolId) => {
    const st = useStudio.getState();
    const obj = getMesh();
    if (!obj?.mesh) { show('Selecione um objeto de malha.'); return; }
    const mesh: MeshData = obj.mesh;
    const sel = st.selection;
    const activeTool = op ?? tool;
    let res = null;
    const allFaces = mesh.faces.map((_, i) => i);
    try {
      switch (activeTool) {
        case 'extrude':
          if (!sel.faces.length) { show('Selecione faces para extrudar.'); return; }
          res = extrudeFaces(mesh, sel.faces, amount);
          break;
        case 'inset':
          if (!sel.faces.length) { show('Selecione faces para inserir.'); return; }
          res = insetFaces(mesh, sel.faces, amount);
          break;
        case 'bevel':
          if (!sel.faces.length) { show('Selecione faces para chanfrar.'); return; }
          res = bevelFaces(mesh, sel.faces, amount * 0.6);
          break;
        case 'subdivide':
          res = subdivideFaces(mesh, sel.faces.length ? sel.faces : allFaces);
          break;
        case 'loopcut': {
          if (!sel.edges.length) { show('Selecione uma aresta para cortar o laço.'); return; }
          const [a, b] = sel.edges[0].split('_').map(Number);
          res = loopCut(mesh, [a, b]);
          if (!res) { show('Não foi possível encontrar um laço de quadriláteros nesta aresta.'); return; }
          break;
        }
        case 'merge':
          if (sel.vertices.length < 2) { show('Selecione ao menos dois vértices.'); return; }
          res = mergeSelected(mesh, sel.vertices);
          break;
        case 'fill':
          if (!sel.edges.length) { show('Selecione as arestas do furo.'); return; }
          res = fillHoles(mesh, sel.edges);
          break;
        case 'flip':
          res = flipFaces(mesh, sel.faces.length ? sel.faces : allFaces);
          break;
        default:
          show('Selecione uma ferramenta de malha.');
          return;
      }
    } catch {
      show('A operação não pôde ser aplicada a esta seleção.');
      return;
    }
    if (!res) return;
    st.pushHistory();
    st.replaceMesh(obj.id, res.mesh, false);
    useStudio.setState({
      selection: {
        ...st.selection,
        vertices: res.verts,
        edges: res.edges,
        faces: res.faces,
      },
    });
    show(`Operação aplicada · ${Math.round(res.mesh.positions.length / 3)} vértices.`);
  };

  const startPointer = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const r = rendererRef.current;
    if (!r) return;
    const st = useStudio.getState();
    lastPointer.current = { x: e.clientX, y: e.clientY };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);

    if (st.mode === 'edit') {
      let obj = getMesh();
      if (!obj) {
        const hit = r.raycastScene(e.clientX, e.clientY);
        if (hit) st.setSelection([hit.objectId]);
        return;
      }
      if (st.selectMode === 'vertex') {
        const v = r.pickVertex(obj.id, e.clientX, e.clientY);
        if (v === null) { if (!e.shiftKey) setEditSel({ vertices: [], edges: [], faces: [] }); return; }
        let verts = st.selection.vertices;
        if (e.shiftKey) verts = verts.includes(v) ? verts.filter((x) => x !== v) : [...verts, v];
        else verts = verts.includes(v) ? verts : [v];
        setEditSel({ vertices: verts, edges: [], faces: [] });
        if (verts.length) {
          st.pushHistory();
          dragRef.current = {
            kind: 'edit', objectId: obj.id, startX: e.clientX, startY: e.clientY,
            snapshot: cloneObjectDeep({ positions: obj.mesh!.positions, faces: obj.mesh!.faces }) as MeshData,
            verts,
          };
        }
      } else if (st.selectMode === 'edge') {
        const k = r.pickEdge(obj.id, e.clientX, e.clientY);
        if (!k) { if (!e.shiftKey) setEditSel({ vertices: [], edges: [], faces: [] }); return; }
        let edges = st.selection.edges;
        if (e.shiftKey) edges = edges.includes(k) ? edges.filter((x) => x !== k) : [...edges, k];
        else edges = [k];
        const verts = selectedVertsForEdges(obj.mesh!, edges);
        setEditSel({ edges, vertices: verts, faces: [] });
        st.pushHistory();
        dragRef.current = {
          kind: 'edit', objectId: obj.id, startX: e.clientX, startY: e.clientY,
          snapshot: cloneObjectDeep({ positions: obj.mesh!.positions, faces: obj.mesh!.faces }) as MeshData,
          verts,
        };
      } else {
        const hit = r.raycastScene(e.clientX, e.clientY);
        if (!hit || hit.objectId !== obj.id) { if (!e.shiftKey) setEditSel({ vertices: [], edges: [], faces: [] }); return; }
        const tri = r.runtime.triFaceMap(obj.id)?.[hit.faceIndex] ?? -1;
        if (tri < 0) return;
        let faces = st.selection.faces;
        if (e.shiftKey) faces = faces.includes(tri) ? faces.filter((x) => x !== tri) : [...faces, tri];
        else faces = [tri];
        const verts = selectedVertsForFaces(obj.mesh!, faces);
        setEditSel({ faces, vertices: verts, edges: [] });
        st.pushHistory();
        dragRef.current = {
          kind: 'edit', objectId: obj.id, startX: e.clientX, startY: e.clientY,
          snapshot: cloneObjectDeep({ positions: obj.mesh!.positions, faces: obj.mesh!.faces }) as MeshData,
          verts,
        };
      }
      return;
    }

    if (st.mode === 'sculpt') {
      const hit = r.raycastScene(e.clientX, e.clientY);
      if (!hit) return;
      if (!st.selection.objectIds.includes(hit.objectId)) st.setSelection([hit.objectId]);
      st.pushHistory();
      applySculpt(hit.objectId, hit.localPoint, hit.point, 0, 0);
      dragRef.current = { kind: 'sculpt', objectId: hit.objectId, lastX: e.clientX, lastY: e.clientY, point: hit.point };
      return;
    }

    if (st.mode === 'pose') {
      if (!st.selection.boneId) return;
      let armObj = st.project?.objects.find((o) => o.id === st.selection.objectIds[0]);
      if (armObj && !armObj.armature && armObj.skin) {
        armObj = st.project?.objects.find((o) => o.id === armObj!.skin!.armatureId);
      }
      if (!armObj?.armature) return;
      st.pushHistory();
      dragRef.current = {
        kind: 'pose', objectId: armObj.id, boneId: st.selection.boneId,
        startX: e.clientX, startY: e.clientY,
        startPose: [...(armObj.armature.pose[st.selection.boneId] ?? [0, 0, 0])],
      };
    }
  };

  const applySculpt = (objectId: string, localPoint: THREE.Vector3, worldPoint: THREE.Vector3, dx: number, dy: number) => {
    const r = rendererRef.current;
    const st = useStudio.getState();
    const obj = st.project?.objects.find((o) => o.id === objectId);
    if (!r || !obj?.mesh) return;
    const brush = (tool === 'sculptSmooth' ? 'smooth' : tool === 'sculptInflate' ? 'inflate'
      : tool === 'sculptPinch' ? 'pinch' : tool === 'sculptFlatten' ? 'flatten'
        : tool === 'sculptGrab' ? 'grab' : 'draw') as SculptBrush;
    const delta = brush === 'grab' ? localDelta(dx, dy, worldPoint, objectId) : [0, 0, 0] as [number, number, number];
    const next = sculptMesh(
      obj.mesh, brush, [localPoint.x, localPoint.y, localPoint.z],
      st.sculpt.radius, st.sculpt.strength, delta, st.sculpt.symmetryX,
    );
    st.replaceMesh(objectId, next, false);
  };

  const movePointer = (e: React.PointerEvent) => {
    const r = rendererRef.current;
    if (!r) return;
    const st = useStudio.getState();
    if (st.mode === 'sculpt') {
      const hit = r.raycastScene(e.clientX, e.clientY);
      if (hit) {
        const rt = r.runtime.runtimes.get(hit.objectId);
        const scale = rt ? Math.max(rt.group.scale.x, rt.group.scale.y, rt.group.scale.z) : 1;
        r.setBrushCursor(hit.point, hit.normal, st.sculpt.radius * scale);
      } else r.setBrushCursor(null, null, 0);
    }
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - lastPointer.current.x;
    const dy = e.clientY - lastPointer.current.y;
    if (drag.kind === 'edit' && drag.snapshot) {
      const obj = st.project?.objects.find((o) => o.id === drag.objectId);
      if (!obj?.mesh) return;
      const worldPoint = new THREE.Vector3();
      const rt = r.runtime.runtimes.get(drag.objectId);
      if (rt) rt.group.getWorldPosition(worldPoint); else worldPoint.set(0, 0, 0);
      const totalDx = e.clientX - drag.startX;
      const totalDy = e.clientY - drag.startY;
      const delta = localDelta(totalDx, totalDy, worldPoint, drag.objectId);
      const next = transformVertices(drag.snapshot, drag.verts, [0, 0, 0], delta, [0, 0, 0], [1, 1, 1]);
      st.replaceMesh(drag.objectId, next, false);
      return;
    }
    if (drag.kind === 'sculpt') {
      const hit = r.raycastScene(e.clientX, e.clientY);
      if (hit) {
        applySculpt(drag.objectId, hit.localPoint, hit.point, dx, dy);
        drag.point = hit.point;
      }
    }
    if (drag.kind === 'pose') {
      const pose: [number, number, number] = [
        drag.startPose[0] + (e.clientY - drag.startY) * 0.012,
        drag.startPose[1] + (e.clientX - drag.startX) * 0.012,
        drag.startPose[2],
      ];
      st.setBonePose(drag.objectId, drag.boneId, pose, false);
    }
    lastPointer.current = { x: e.clientX, y: e.clientY };
  };

  const endPointer = () => { dragRef.current = null; };

  const modeBtn = (m: 'object' | 'edit' | 'sculpt' | 'pose', label: string, Icon: any) => (
    <button className={mode === m ? 'active' : ''} onClick={() => {
      if (m === 'sculpt') setWorkspace('sculpt');
      else if (m === 'pose') setWorkspace('rig');
      else setMode(m);
    }}><Icon size={12} /> {label}</button>
  );

  return (
    <div className="viewport" ref={containerRef}>
      <canvas
        ref={canvasRef}
        onPointerDown={startPointer}
        onPointerMove={movePointer}
        onPointerUp={endPointer}
        onPointerLeave={() => { endPointer(); rendererRef.current?.setBrushCursor(null, null, 0); }}
      />
      {(cameraView || (playStatus !== 'stopped' && playUseActiveCam)) && project && <CameraGuides project={project} />}
      <div className="viewport-overlay">
        {playStatus === 'stopped' && (
        <div className="vp-toolbar">
          <div className="vp-modes">
            {modeBtn('object', 'Objeto', MousePointer2)}
            {modeBtn('edit', 'Edição', Scan)}
            {modeBtn('sculpt', 'Escultura', Brush)}
            {modeBtn('pose', 'Pose', Bone)}
          </div>
          <div className="vsep" />
          <button className={`iconbtn${tool === 'select' ? ' active' : ''}`} title="Selecionar" onClick={() => setTool('select')}><MousePointer2 size={14} /></button>
          <button className={`iconbtn${tool === 'move' ? ' active' : ''}`} title="Mover (G)" onClick={() => setTool('move')}><Move3d size={14} /></button>
          <button className={`iconbtn${tool === 'rotate' ? ' active' : ''}`} title="Girar (R)" onClick={() => setTool('rotate')}><Rotate3d size={14} /></button>
          <button className={`iconbtn${tool === 'scale' ? ' active' : ''}`} title="Escalar (S)" onClick={() => setTool('scale')}><Scaling size={14} /></button>
          <button className="iconbtn space-btn" title="Espaço de transformação" onClick={() => setTransformSpace(transformSpace === 'world' ? 'local' : 'world')}>
            <span style={{ fontSize: 8.5, fontWeight: 800 }}>{transformSpace === 'world' ? 'W' : 'L'}</span>
          </button>
          <button className={`iconbtn snap-btn${snap ? ' active' : ''}`} title="Encaixe" onClick={() => setSnap(!snap)}><Magnet size={14} /></button>
          <div className="vsep" />
          <SelectField
            size="sm"
            style={{ width: 104 }}
            value={shading}
            title="Sombreamento"
            onChange={(v) => setShading(v as any)}
            options={[
              { value: 'material', label: 'Material' },
              { value: 'solid', label: 'Sólido' },
              { value: 'wireframe', label: 'Arame' },
              { value: 'rendered', label: 'Renderizado' },
            ]}
          />
          <button className={`iconbtn overlays-btn${showOverlays ? ' active' : ''}`} title="Sobreposições" onClick={() => setShowOverlays(!showOverlays)}><Eye size={14} /></button>
          <button className={`iconbtn grid-btn${showGrid ? ' active' : ''}`} title="Grade" onClick={() => setShowGrid(!showGrid)}><Grid2x2 size={14} /></button>
          <button className={`iconbtn camera-btn${cameraView ? ' active' : ''}`} title="Ver pela câmera ativa" onClick={() => setCameraView(!cameraView)} disabled={!activeCameraId}><Camera size={14} /></button>
          <button className={`iconbtn ortho-btn${orthographic ? ' active' : ''}`} title="Projeção ortográfica" onClick={() => setOrthographic(!orthographic)}><Square size={14} /></button>
          <div className="vsep" />
          <SelectField
            size="sm"
            style={{ width: 108 }}
            value=""
            placeholder="Vistas"
            title="Vistas"
            onChange={(v) => { if (v) rendererRef.current?.setView(v as any); }}
            options={VIEW_OPTIONS}
          />
          <button className="iconbtn" title="Focar seleção (F)" onClick={() => rendererRef.current?.focusSelection()}><Focus size={14} /></button>
        </div>
        )}

        {playStatus === 'stopped' && (
        <div className="vp-right">
          <div className="axis-widget"><span className="y">Y</span><span className="x">X</span><span className="z">Z</span></div>
        </div>
        )}

        {playStatus === 'stopped' && mode === 'edit' && (
          <div className="tool-options">
            <h4>Edição de malha</h4>
            <div className="vp-modes" style={{ marginBottom: 8 }}>
              <button className={selectMode === 'vertex' ? 'active' : ''} onClick={() => setSelectMode('vertex')}>Vértice</button>
              <button className={selectMode === 'edge' ? 'active' : ''} onClick={() => setSelectMode('edge')}>Aresta</button>
              <button className={selectMode === 'face' ? 'active' : ''} onClick={() => setSelectMode('face')}>Face</button>
            </div>
            <div className="row" style={{ marginBottom: 7 }}>
              <button className="btn small" onClick={() => {
                const obj = getMesh();
                if (!obj?.mesh) return;
                const all = obj.mesh.faces.map((_, i) => i);
                if (selectMode === 'face') setEditSel({ faces: all, vertices: selectedVertsForFaces(obj.mesh, all), edges: [] });
                else if (selectMode === 'vertex') setEditSel({ vertices: obj.mesh.positions.map((_, i) => Math.floor(i / 3)), faces: [], edges: [] });
                else setEditSel({ edges: [], vertices: [], faces: [] });
              }}>Tudo</button>
              <button className="btn small" onClick={() => setEditSel({ vertices: [], edges: [], faces: [] })}>Limpar</button>
              <span className="muted" style={{ marginLeft: 'auto' }}>{selection.faces.length}F · {selection.edges.length}A · {selection.vertices.length}V</span>
            </div>
            {['extrude', 'inset', 'bevel'].includes(tool) && (
              <div className="slider-row" style={{ marginBottom: 7 }}>
                <input type="range" min={0.02} max={1} step={0.01} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
                <span className="mono" style={{ fontSize: 10 }}>{amount.toFixed(2)}</span>
              </div>
            )}
            <div className="row" style={{ marginBottom: 7, flexWrap: 'wrap' }}>
              <button className="btn small" onClick={() => applyEditOperation('extrude')}>Extrudar</button>
              <button className="btn small" onClick={() => applyEditOperation('inset')}>Inserir</button>
              <button className="btn small" onClick={() => applyEditOperation('bevel')}>Chanfro</button>
              <button className="btn small" onClick={() => applyEditOperation('subdivide')}>Subdividir</button>
              <button className="btn small" onClick={() => applyEditOperation('merge')}>Mesclar</button>
            </div>
            <button className="btn primary" style={{ width: '100%' }} onClick={() => applyEditOperation()} disabled={!selectedObj || selectedObj.kind !== 'mesh'}>
              <ArrowUpFromLine size={13} /> Aplicar {tool === 'extrude' ? 'extrusão' : tool === 'inset' ? 'inserção'
                : tool === 'subdivide' ? 'subdivisão' : tool === 'loopcut' ? 'corte'
                  : tool === 'merge' ? 'mescla' : tool === 'fill' ? 'preenchimento'
                    : tool === 'flip' ? 'inversão' : 'chanfro'}
            </button>
            <div className="hint">Clique para selecionar. Shift adiciona à seleção. Arraste para mover os vértices.</div>
          </div>
        )}

        {playStatus === 'stopped' && mode === 'sculpt' && (
          <div className="tool-options">
            <h4>Escultura</h4>
            <div className="slider-row" style={{ marginBottom: 6 }}>
              <input type="range" min={0.03} max={1.5} step={0.01} value={sculpt.radius} onChange={(e) => setSculpt({ radius: Number(e.target.value) })} />
              <span className="mono" style={{ fontSize: 10 }}>R {sculpt.radius.toFixed(2)}</span>
            </div>
            <div className="slider-row" style={{ marginBottom: 6 }}>
              <input type="range" min={0.02} max={1} step={0.01} value={sculpt.strength} onChange={(e) => setSculpt({ strength: Number(e.target.value) })} />
              <span className="mono" style={{ fontSize: 10 }}>F {sculpt.strength.toFixed(2)}</span>
            </div>
            <label className="row" style={{ fontSize: 10.5, color: 'var(--muted)' }}>
              <input type="checkbox" checked={sculpt.symmetryX} onChange={(e) => setSculpt({ symmetryX: e.target.checked })} />
              Simetria no eixo X
            </label>
            <div className="hint">Pincéis no menu lateral. O cursor indica o raio do pincel.</div>
          </div>
        )}

        {playStatus === 'stopped' && mode === 'pose' && (
          <div className="tool-options">
            <h4>Pose</h4>
            <div className="hint">
              {selection.boneId ? 'Osso selecionado. Arraste no viewport para girar.' : 'Clique sobre um osso para selecioná-lo.'}
            </div>
            <div className="muted" style={{ fontFamily: 'var(--mono)', fontSize: 10 }}>
              {selectedObj?.kind === 'armature' ? selectedObj.name : selectedObj?.skin ? 'Armadura vinculada' : 'Nenhuma armadura selecionada'}
            </div>
          </div>
        )}

        {playStatus !== 'stopped' && (
          <div className="play-hud" role="toolbar" aria-label="Controles do Play Mode">
            <span className={`play-hud-badge${playStatus === 'paused' ? ' is-paused' : ''}`}>
              <span className="play-hud-dot" />
              {playStatus === 'playing' ? 'AO VIVO' : 'PAUSADO'}
            </span>
            <div className="play-hud-sep" />
            <button
              type="button"
              className={`play-hud-btn play${playStatus === 'playing' ? ' active' : ''}`}
              title="Executar / Retomar (Espaço)"
              onClick={startPlay}
            >
              <Play size={12} fill="currentColor" />
            </button>
            <button
              type="button"
              className={`play-hud-btn pause${playStatus === 'paused' ? ' active' : ''}`}
              title="Pausar cena mantendo física e partículas (Espaço)"
              disabled={playStatus !== 'playing'}
              onClick={pausePlay}
            >
              <Pause size={12} fill="currentColor" />
            </button>
            <button
              type="button"
              className="play-hud-btn stop"
              title="Parar e restaurar cena (Esc)"
              onClick={stopPlay}
            >
              <Square size={10} fill="currentColor" />
            </button>
            <button
              type="button"
              className="play-hud-btn"
              title="Reiniciar cena do início"
              onClick={restartPlay}
            >
              <RotateCcw size={12} />
            </button>
            <div className="play-hud-sep" />
            <SelectField
              size="sm"
              style={{ width: 68 }}
              value={String(playSpeed)}
              title="Velocidade de execução"
              onChange={(v) => setPlaySpeed(Number(v) || 1)}
              options={[
                { value: '0.25', label: '0.25×' },
                { value: '0.5', label: '0.5×' },
                { value: '1', label: '1×' },
                { value: '1.5', label: '1.5×' },
                { value: '2', label: '2×' },
              ]}
            />
            {playableTargets.length > 0 && (
              <SelectField
                size="sm"
                style={{ width: 126 }}
                value={resolvedPlayTargetId ?? ''}
                title="Objeto/personagem controlado por WASD"
                onChange={(v) => setPlayTargetId(v || null)}
                options={playableTargets.map((o) => ({ value: o.id, label: o.name }))}
              />
            )}
            <button
              type="button"
              className="play-hud-action"
              title="Pular (tecla J)"
              disabled={playStatus !== 'playing' || !resolvedPlayTargetId}
              onClick={() => rendererRef.current?.triggerPlayJump()}
            >
              <ArrowUp size={12} /> Pular
            </button>
            <button
              type="button"
              className="play-hud-action"
              title="Aplicar impulso físico no alvo (ou clique em qualquer objeto na cena)"
              disabled={playStatus !== 'playing' || !resolvedPlayTargetId}
              onClick={() => {
                if (rendererRef.current?.triggerPlayImpulse(resolvedPlayTargetId)) {
                  const name = playableTargets.find((o) => o.id === resolvedPlayTargetId)?.name ?? 'alvo';
                  show(`Impulso aplicado em "${name}"`);
                }
              }}
            >
              <Zap size={12} /> Impulso
            </button>
            <button
              type="button"
              className={`play-hud-action${playUseActiveCam ? ' active' : ''}`}
              title="Alternar entre Câmera Ativa e Câmera Livre (C)"
              disabled={!activeCameraId}
              onClick={() => setPlayUseActiveCam(!playUseActiveCam)}
            >
              <Camera size={12} /> {playUseActiveCam ? 'Câm. ativa' : 'Câm. livre'}
            </button>
            <button
              type="button"
              className={`play-hud-action${!playClean ? ' active' : ''}`}
              title="Mostrar/ocultar guias e gizmos durante o Play Mode"
              onClick={() => setPlayClean(!playClean)}
            >
              <Eye size={12} /> Guias
            </button>
            <div className="play-hud-sep" />
            <span className="play-hud-metric">
              <b>{Math.round(frame)}</b>/{project?.render.frameEnd ?? 120} · {(frame / Math.max(1, fps)).toFixed(2)}s · {liveFps || fps}fps
            </span>
          </div>
        )}

        <div className="vp-stats">
          <span><b>{stats.objects}</b> objetos</span>
          <span><b>{stats.verts.toLocaleString('pt-BR')}</b> vértices</span>
          <span><b>{stats.tris.toLocaleString('pt-BR')}</b> tris</span>
          <span><b>{Math.round(frame)}</b>/{project?.render.frameEnd ?? 120}</span>
          {(playing || playStatus === 'playing') && <span style={{ color: 'var(--accent-2)' }}>▶ {liveFps || project?.render.fps || 30}fps</span>}
        </div>
        <div className="vp-hint">
          {playStatus !== 'stopped' ? <><b>WASD</b> move · <b>Shift</b> corre · <b>J</b> pula · <b>Clique</b> impulso · <b>C</b> câmera · <b>Espaço</b> pausa · <b>Esc</b> sai</>
            : mode === 'object' ? <>Botão do meio orbita · direito move · roda aproxima · <b>F</b> foca</>
              : mode === 'edit' ? <>Edição de malha · <b>Tab</b> alterna modo</>
                : mode === 'sculpt' ? <>Pincel ativo · ajuste raio e força à esquerda</>
                  : <>Pose · clique no osso · arraste para girar</>}
        </div>
      </div>
      <Toast message={message} />
    </div>
  );
}
