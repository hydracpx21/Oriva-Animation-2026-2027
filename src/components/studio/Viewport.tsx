import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { PrismIcons } from '../ui/PrismIcons';
import { EditorRenderer } from '../../engine/render/editorRenderer';
import { setViewportContextMenuOpener, setViewportRenderer } from '../../engine/render/bridge';
import { CameraGuides } from './CameraGuides';
import { AxisGizmo3D } from './AxisGizmo3D';
import { NativeMobileHud } from './NativeMobileHud';
import { Ui2DOverlay } from './Ui2DOverlay';
import { ViewportZoomBar } from './ViewportZoomBar';
import { PRISM_DRAG_PRIMITIVE_MIME, ViewportContextMenu } from './ViewportContextMenu';
import { CollabViewportOverlay } from './CollabViewportOverlay';
import { useStudio } from '../../store/studioStore';
import { useCollab } from '../../store/collabStore';
import { clock } from '../../store/clock';
import { usePlayMode } from '../../store/playMode';
import type { MeshData, SelectionState, TerrainBrushTool, ToolId, Ui2DKind, Vec3 } from '../../types';
import { cloneMeshData } from '../../engine/geometry/meshData';
import {
  selectedVertsForEdges, selectedVertsForFaces, transformVertices,
} from '../../engine/edit/meshOps';
import { sculptMesh, type SculptBrush } from '../../engine/sculpt/sculpt';
import { SUPPORTED_MODEL_ACCEPT, importModelFiles } from '../../engine/io/modelIO';
import {
  expandPackageFiles,
  organizeImportedFilesInProjectFs,
  splitModelImportGroups,
} from '../../engine/io/packageImport';
import {
  getAvailable2DScenes, isObjectCompatibleWithMode, resolveEngineMode,
  resolveHudScene, resolveHudSourceObjects,
} from '../../engine/scene/modeIsolation';
import { resolveValidPlayCamera } from '../../engine/camera/cinematic';
import {
  getPlatformInputState,
  noteExternalKeyboardEvent,
  setMobileTouchOverride,
  usePlatformInput,
} from '../../lib/uiMode';
import { clearAllMobileControls } from '../../engine/input/mobileControlsState';
import { getConnectedGamepads } from '../../engine/input/inputMap';
import { getImportOptionsFromSettings, useSettings } from '../../settings/settingsStore';
import { ColorField, Field, NumberField, Toast, useToast } from '../ui/controls';

export function Viewport({ isMobileStudio = false }: { isMobileStudio?: boolean } = {}) {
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
  const pivotMode = useStudio((s) => s.pivotMode);
  const cursor3d = useStudio((s) => s.cursor3d);
  const snap = useStudio((s) => s.snap);
  const sculpt = useStudio((s) => s.sculpt);
  const terrainBrush = useStudio((s) => s.terrainBrush);
  const showAxes = useSettings((s) => s.debug.showAxes);
  const setSelectMode = useStudio((s) => s.setSelectMode);
  const setTool = useStudio((s) => s.setTool);
  const setSculpt = useStudio((s) => s.setSculpt);
  const setTerrainBrush = useStudio((s) => s.setTerrainBrush);
  const addTerrain = useStudio((s) => s.addTerrain);
  const flattenTerrain = useStudio((s) => s.flattenTerrain);
  const selectAllGeometry = useStudio((s) => s.selectAllGeometry);
  const selectLinkedGeometry = useStudio((s) => s.selectLinkedGeometry);
  const hideSelected = useStudio((s) => s.hideSelected);
  const hideUnselected = useStudio((s) => s.hideUnselected);
  const revealHidden = useStudio((s) => s.revealHidden);
  const deleteGeometrySelection = useStudio((s) => s.deleteGeometrySelection);
  const separateSelectedGeometry = useStudio((s) => s.separateSelectedGeometry);
  const setOrthographic = useStudio((s) => s.setOrthographic);
  const playStatus = usePlayMode((s) => s.status);
  const playTargetId = usePlayMode((s) => s.targetId);
  const playUseActiveCam = usePlayMode((s) => s.useActiveCamera);
  const playClean = usePlayMode((s) => s.cleanViewport);
  const playerMovementEnabled = usePlayMode((s) => s.playerMovementEnabled);
  const showGrid = useStudio((s) => s.showGrid);
  const showColliders = useStudio((s) => s.showColliders);
  const selectedCollider = useStudio((s) => s.selectedCollider);
  const boxSelectMode = useStudio((s) => s.boxSelectMode);
  const setBoxSelectMode = useStudio((s) => s.setBoxSelectMode);
  const orbitLocked = useStudio((s) => s.orbitLocked);
  const setOrbitLocked = useStudio((s) => s.setOrbitLocked);
  const screenMode = useStudio((s) => s.screenMode);
  const setScreenMode = useStudio((s) => s.setScreenMode);
  const [amount, setAmount] = useState(0.22);
  const [newTerrainW, setNewTerrainW] = useState(40);
  const [newTerrainD, setNewTerrainD] = useState(40);
  const [newTerrainSegs, setNewTerrainSegs] = useState(64);
  const [dragOverScene, setDragOverScene] = useState(false);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    worldPoint: Vec3;
    hitObjectId: string | null;
  } | null>(null);
  const { message, show } = useToast();
  const dragRef = useRef<any>(null);
  const lastPointer = useRef({ x: 0, y: 0 });
  const rightDownRef = useRef<{ x: number; y: number; time: number; hadMenuOpen: boolean } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const touchDownRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const activeTouchesRef = useRef<Set<number>>(new Set());
  const importInputRef = useRef<HTMLInputElement>(null);
  const image2dInputRef = useRef<HTMLInputElement>(null);
  const playKeysRef = useRef<Set<string>>(new Set());
  const ctxMenuOpenRef = useRef(false);
  ctxMenuOpenRef.current = Boolean(ctxMenu);
  const [hudPopOpen, setHudPopOpen] = useState(false);
  const hudPopRef = useRef<HTMLDivElement>(null);
  const engineMode = resolveEngineMode(project);
  const is2d = engineMode === '2d';
  const platformInput = usePlatformInput();
  const showKbd = platformInput.showKeyboardCommands;
  const showMouse = platformInput.showMouseCommands;
  const showTouchHud = platformInput.showTouchControls;
  const showPeripheralIndicator = platformInput.isMobile && platformInput.hasAnyExternalPeripheral;

  const selectedObj = useMemo(
    () => project?.objects.find((o) => o.id === selection.objectIds[0] && isObjectCompatibleWithMode(o, engineMode, project.objects)) ?? null,
    [project, selection.objectIds, engineMode],
  );
  const validPlayCamera = useMemo(
    () => resolveValidPlayCamera(project, project?.activeCameraId),
    [project],
  );
  const sceneCameras = useMemo(
    () => (project?.objects ?? []).filter((o) => o.kind === 'camera' && isObjectCompatibleWithMode(o, engineMode, project?.objects ?? [])),
    [project, engineMode],
  );
  const activeCameraId = useMemo(() => {
    if (validPlayCamera) return validPlayCamera.id;
    if (selectedObj?.kind === 'camera') return selectedObj.id;
    return sceneCameras[0]?.id ?? null;
  }, [sceneCameras, selectedObj, validPlayCamera]);
  const hudScene = useMemo(() => resolveHudScene(project), [project]);
  const available2dScenes = useMemo(() => getAvailable2DScenes(project), [project]);
  const hudSourceAll = useMemo(() => resolveHudSourceObjects(project, { ignoreHudEnabled: true }), [project]);
  const hudHasNodes = hudSourceAll.objects.length > 0;
  const hudEnabled = project?.hudEnabled !== false;
  const hudNodeSelected = useMemo(
    () => selection.objectIds.some((id) => hudSourceAll.objects.some((o) => o.id === id)),
    [selection.objectIds, hudSourceAll.objects],
  );

  useEffect(() => {
    if (!hudPopOpen) return;
    const onDown = (e: PointerEvent) => {
      if (hudPopRef.current?.contains(e.target as Node)) return;
      setHudPopOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [hudPopOpen]);

  useEffect(() => {
    if (cameraView && sceneCameras.length === 0) {
      useStudio.getState().setCameraView(false);
    }
  }, [cameraView, sceneCameras.length]);

  useEffect(() => {
    if (!canvasRef.current) return;
    const r = new EditorRenderer(canvasRef.current, {
      onSelect: (ids, additive) => useStudio.getState().setSelection(ids, additive),
      onTransformCommit: (id, t) => {
        const collab = useCollab.getState();
        if (collab.team && !collab.canLocalEdit()) {
          show('Sem permissão de edição nesta equipe.', { variant: 'warning' });
        } else {
          useStudio.getState().setTransform(id, t, false);
        }
        collab.releaseLock(id);
        collab.setLocalActiveDragObjects([]);
      },
      onMultiTransformCommit: (updates) => {
        const collab = useCollab.getState();
        if (collab.team && !collab.canLocalEdit()) {
          show('Sem permissão de edição nesta equipe.', { variant: 'warning' });
        } else {
          useStudio.getState().setMultiTransforms(updates);
        }
        for (const u of updates) collab.releaseLock(u.id);
        collab.setLocalActiveDragObjects([]);
      },
      onTransformStart: () => {
        const collab = useCollab.getState();
        const selectedIds = useStudio.getState().selection.objectIds;
        if (collab.team) {
          if (!collab.canLocalEdit()) {
            show('Modo somente leitura: o Owner não liberou edição.', { variant: 'warning' });
            return;
          }
          collab.setLocalActiveDragObjects(selectedIds);
          for (const id of selectedIds) collab.acquireLock(id);
        }
        useStudio.getState().pushHistory();
      },
      onBoneSelect: (objectId, boneId) => {
        useStudio.getState().setSelection([objectId]);
        useStudio.getState().setBone(boneId);
      },
      onPlayInteract: (_id, name) => {
        show(`Impulso aplicado em "${name}"`);
      },
      onEditTransformCommit: (objectId, mesh) => {
        useStudio.getState().replaceMesh(objectId, mesh, false);
      },
      onColliderSelect: (objectId, colliderId) => {
        useStudio.getState().setSelectedCollider(objectId && colliderId ? { objectId, colliderId } : null);
      },
    });
    rendererRef.current = r;
    setViewportRenderer(r);
    r.applyEditorSettings(useSettings.getState());
    const unsubSettings = useSettings.subscribe((state) => {
      r.applyEditorSettings(state);
    });
    const project0 = useStudio.getState().project;
    if (project0) {
      r.setProject(project0);
      if (project0.engineMode === '2d') r.setView('front');
    }
    const ro = new ResizeObserver(() => r.resize());
    if (containerRef.current) ro.observe(containerRef.current);
    return () => {
      unsubSettings();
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
    const transformMode =
      selection.objectIds.length > 0 && (mode === 'object' || mode === 'edit')
        ? (mode === 'edit' && tool === 'select'
            ? 'none'
            : tool === 'rotate'
              ? 'rotate'
              : tool === 'scale'
                ? 'scale'
                : 'translate')
        : 'none';
    r.setState({
      mode,
      tool,
      shading,
      showOverlays,
      showGrid,
      showColliders,
      selectedCollider,
      cameraView,
      orthographic,
      activeCameraId,
      selection,
      editSelection: selection,
      transformMode,
      transformSpace,
      pivotMode,
      cursor3d,
      snap,
    });
    if (mode !== 'sculpt' && mode !== 'terrain') r.setBrushCursor(null, null, sculpt.radius);
  }, [mode, tool, shading, showOverlays, showGrid, showColliders, selectedCollider, cameraView, orthographic, activeCameraId, selection, transformSpace, pivotMode, cursor3d, snap, sculpt.radius]);

  const playableTargets = useMemo(() => {
    const all = project?.objects ?? [];
    return all.filter(
      (o) => !o.parentId
        && isObjectCompatibleWithMode(o, engineMode, all)
        && (o.kind === 'armature' || o.kind === 'mesh' || o.kind === 'empty' || o.kind === 'group'),
    );
  }, [project?.objects, engineMode]);

  const resolvedPlayTargetId = useMemo(() => {
    if (playTargetId && playableTargets.some((o) => o.id === playTargetId)) return playTargetId;
    if (selectedObj && playableTargets.some((o) => o.id === selectedObj.id)) return selectedObj.id;
    const arm = playableTargets.find((o) => o.kind === 'armature');
    if (arm) return arm.id;
    return playableTargets[0]?.id ?? null;
  }, [playTargetId, playableTargets, selectedObj]);

  useLayoutEffect(() => {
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
    playKeysRef.current.clear();
    rendererRef.current?.setPlayKeys([]);
    if (playStatus !== 'stopped') {
      clearAllMobileControls();
    }
  }, [playStatus]);

  useEffect(() => {
    rendererRef.current?.setOrbitLocked(orbitLocked);
  }, [orbitLocked]);

  useEffect(() => {
    rendererRef.current?.setBoxSelectActive(boxSelectMode);
  }, [boxSelectMode]);

  useLayoutEffect(() => {
    const r = rendererRef.current;
    if (!r) return;
    r.resize();
    if (playStatus !== 'stopped') r.renderNow();
    const raf = requestAnimationFrame(() => rendererRef.current?.resize());
    const t = window.setTimeout(() => rendererRef.current?.resize(), 80);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [screenMode, playStatus]);

  const openContextMenuAt = (clientX: number, clientY: number) => {
    const r = rendererRef.current;
    if (!r || usePlayMode.getState().status !== 'stopped') return;
    const hit = r.raycastScene(clientX, clientY);
    const worldPoint = r.pickGroundOrSurface(clientX, clientY);
    setCtxMenu({
      x: clientX,
      y: clientY,
      worldPoint,
      hitObjectId: hit?.objectId ?? null,
    });
  };

  // Register context-menu opener so TopBar quick menu triggers the real viewport menu
  useEffect(() => {
    setViewportContextMenuOpener(openContextMenuAt);
    return () => setViewportContextMenuOpener(null);
  }, []);

  // Shift+A opens Blender-style Add/Context menu at viewport center (only when physical keyboard is active)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!noteExternalKeyboardEvent(e) && !getPlatformInputState().showKeyboardCommands) return;
      if (usePlayMode.getState().status !== 'stopped') return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.shiftKey && (e.key === 'A' || e.key === 'a') && !e.ctrlKey && !e.metaKey) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        e.preventDefault();
        openContextMenuAt(rect.left + rect.width / 2, rect.top + rect.height / 2);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchDownRef.current = null;
  };

  const handleImage2dFilesAt = (files: FileList | File[], dropWorldPoint?: Vec3) => {
    const arr = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (!arr.length) return;
    const st = useStudio.getState();
    for (const file of arr) {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result);
        const img = new Image();
        img.onload = () => st.addImageSprite(file.name, dataUrl, img.naturalWidth || img.width, img.naturalHeight || img.height, dropWorldPoint);
        img.onerror = () => st.addImageSprite(file.name, dataUrl, 512, 512, dropWorldPoint);
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    }
  };

  const handleImportFilesAt = async (
    files: FileList | File[],
    dropWorldPoint?: Vec3,
    hitObjectId?: string | null,
    forceSceneAsset = false,
  ) => {
    const rawArr = Array.from(files);
    if (!rawArr.length) return;
    const st = useStudio.getState();
    const p = st.project;
    if (!p) return;
    const expanded = await expandPackageFiles(rawArr).catch(() => null);
    const arr = expanded?.files.length ? expanded.files : rawArr;
    const imageFiles = arr.filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name));
    const modelFiles = arr.filter((f) => /\.(glb|gltf|obj|fbx|stl|dae|ply|3ds|mtl|bin)$/i.test(f.name));
    if (resolveEngineMode(p) === '2d') {
      if (modelFiles.length > 0) {
        show('Modelos 3D não são permitidos em cenas 2D. Alterne ou crie uma cena 3D.', {
          title: 'Contexto 2D ativo',
          variant: 'warning',
        });
        return;
      }
      if (imageFiles.length > 0) {
        handleImage2dFilesAt(imageFiles, dropWorldPoint);
        return;
      }
    }
    if (imageFiles.length > 0 && modelFiles.length === 0) {
      const hitObj = hitObjectId ? p.objects.find((o) => o.id === hitObjectId && o.kind === 'mesh' && !o.isSprite2d) : null;
      if (hitObj && !forceSceneAsset && imageFiles.length === 1) {
        const file = imageFiles[0];
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result);
          const img = new Image();
          const apply = (w: number, h: number) => {
            st.applyTextureToObjectPart(hitObj.id, 'textureId', file.name, dataUrl, w, h);
            st.setSelection([hitObj.id]);
            show(`Textura aplicada isoladamente em "${hitObj.name}".`, { title: 'Parte texturizada', variant: 'success' });
          };
          img.onload = () => apply(img.naturalWidth || img.width, img.naturalHeight || img.height);
          img.onerror = () => apply(512, 512);
          img.src = dataUrl;
        };
        reader.readAsDataURL(file);
        return;
      }
      for (const file of imageFiles) {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result);
          const img = new Image();
          img.onload = () => st.addImageTexture(file.name, dataUrl, img.naturalWidth || img.width, img.naturalHeight || img.height);
          img.onerror = () => st.addImageTexture(file.name, dataUrl, 512, 512);
          img.src = dataUrl;
        };
        reader.readAsDataURL(file);
      }
      show(`${imageFiles.length} imagem(ns) importada(s) em Texturas do projeto.`, { title: 'Imagens importadas', variant: 'success' });
      return;
    }
    try {
      const colId = st.activeCollectionId ?? p.collections[0]?.id ?? 'col_default';
      const groups = splitModelImportGroups(arr);
      let totalObjs = 0;
      for (const group of groups.slice(0, 12)) {
        const result = await importModelFiles(group, colId, getImportOptionsFromSettings());
        if (dropWorldPoint) {
          const importedIds = new Set(result.objects.map((o) => o.id));
          const roots = result.objects.filter((o) => !o.parentId || !importedIds.has(o.parentId));
          for (const root of roots) {
            root.transform.position = [
              root.transform.position[0] + dropWorldPoint[0],
              root.transform.position[1],
              root.transform.position[2] + dropWorldPoint[2],
            ];
          }
        }
        st.importIntoTarget(result, { mode: 'root', collectionId: colId });
        totalObjs += result.objects.length;
      }
      let folderInfo = '';
      if (expanded && (expanded.hasZip || expanded.files.length > 1)) {
        const org = await organizeImportedFilesInProjectFs(p.id, expanded).catch(() => null);
        if (org) folderInfo = ` · pasta res://${org.rootFolder}/ (${org.summaryText})`;
      }
      show(`${totalObjs} objeto(s) adicionado(s) à cena${folderInfo}.`, { title: 'Importação concluída', variant: 'success' });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Falha ao importar arquivo 3D.';
      show(msg, { title: 'Erro na importação', variant: 'error' });
    }
  };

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
    const activeTool = op ?? tool;
    const ok = useStudio.getState().applyMeshTool(activeTool, amount);
    if (!ok) {
      show('Selecione geometria válida para aplicar a operação.');
      return;
    }
    const obj = getMesh();
    if (obj?.mesh) {
      show(`Operação aplicada · ${Math.round(obj.mesh.positions.length / 3)} vértices.`);
    }
  };

  const startPointer = (e: React.PointerEvent) => {
    if (usePlayMode.getState().status !== 'stopped') return;
    const r = rendererRef.current;
    if (!r) return;

    const menuWasOpen = ctxMenuOpenRef.current;

    // Track right-click for Blender-style context menu (only opens on a single clean click, not drag/pan or while closing menu)
    if (e.button === 2) {
      clearLongPress();
      rightDownRef.current = {
        x: e.clientX,
        y: e.clientY,
        time: performance.now(),
        hadMenuOpen: menuWasOpen,
      };
      return;
    }

    // Track touch pointers for accidental-move guard and single deliberate long-press
    if (e.pointerType === 'touch') {
      activeTouchesRef.current.add(e.pointerId);
      if (activeTouchesRef.current.size >= 2 || menuWasOpen) {
        clearLongPress();
        setMarquee(null);
        dragRef.current = null;
        return;
      }
      if (!r.isGizmoHovered() && !r.isGizmoDragging() && !boxSelectMode) {
        touchDownRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
        if (longPressTimerRef.current !== null) {
          window.clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
        const cx = e.clientX;
        const cy = e.clientY;
        const pid = e.pointerId;
        longPressTimerRef.current = window.setTimeout(() => {
          longPressTimerRef.current = null;
          if (
            touchDownRef.current?.pointerId === pid
            && !r.isGizmoDragging()
            && !r.isGizmoHovered()
            && activeTouchesRef.current.size === 1
            && !ctxMenuOpenRef.current
          ) {
            touchDownRef.current = null;
            try { navigator.vibrate?.(15); } catch { /* ignore */ }
            openContextMenuAt(cx, cy);
          }
        }, 550);
      }
    }

    if (e.button !== 0) return;
    const st = useStudio.getState();
    lastPointer.current = { x: e.clientX, y: e.clientY };

    // Box / marquee selection mode (works on PC and mobile!)
    if ((boxSelectMode || (e.ctrlKey && !e.shiftKey && st.mode === 'object')) && !r.isGizmoHovered()) {
      clearLongPress();
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      dragRef.current = {
        kind: 'marquee',
        startX: e.clientX,
        startY: e.clientY,
        additive: e.shiftKey,
      };
      setMarquee({ x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY });
      return;
    }

    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);

    if (st.mode === 'edit') {
      if ((r.gizmo as any).axis) return;
      const obj = getMesh();
      if (!obj) {
        const hit = r.raycastScene(e.clientX, e.clientY);
        if (hit) st.setSelection([hit.objectId]);
        return;
      }
      if (st.selectMode === 'vertex') {
        const v = r.pickVertex(obj.id, e.clientX, e.clientY);
        if (v === null) {
          if (!e.shiftKey) {
            const hit = r.raycastScene(e.clientX, e.clientY);
            const hitMesh = hit ? st.project?.objects.find((o) => o.id === hit.objectId && o.kind === 'mesh') : null;
            if (hitMesh && hitMesh.id !== obj.id) st.setSelection([hitMesh.id]);
            else setEditSel({ vertices: [], edges: [], faces: [] });
          }
          return;
        }
        let verts = st.selection.vertices;
        if (e.shiftKey) verts = verts.includes(v) ? verts.filter((x) => x !== v) : [...verts, v];
        else verts = verts.includes(v) ? verts : [v];
        setEditSel({ vertices: verts, edges: [], faces: [] });
        if (verts.length && tool === 'select') {
          st.pushHistory();
          dragRef.current = {
            kind: 'edit', objectId: obj.id, startX: e.clientX, startY: e.clientY,
            snapshot: cloneMeshData(obj.mesh!),
            verts,
          };
        }
      } else if (st.selectMode === 'edge') {
        const k = r.pickEdge(obj.id, e.clientX, e.clientY);
        if (!k) {
          if (!e.shiftKey) {
            const hit = r.raycastScene(e.clientX, e.clientY);
            const hitMesh = hit ? st.project?.objects.find((o) => o.id === hit.objectId && o.kind === 'mesh') : null;
            if (hitMesh && hitMesh.id !== obj.id) st.setSelection([hitMesh.id]);
            else setEditSel({ vertices: [], edges: [], faces: [] });
          }
          return;
        }
        let edges = st.selection.edges;
        if (e.shiftKey) edges = edges.includes(k) ? edges.filter((x) => x !== k) : [...edges, k];
        else edges = [k];
        const verts = selectedVertsForEdges(obj.mesh!, edges);
        setEditSel({ edges, vertices: verts, faces: [] });
        if (tool === 'select') {
          st.pushHistory();
          dragRef.current = {
            kind: 'edit', objectId: obj.id, startX: e.clientX, startY: e.clientY,
            snapshot: cloneMeshData(obj.mesh!),
            verts,
          };
        }
      } else {
        const hit = r.raycastScene(e.clientX, e.clientY);
        if (!hit) {
          if (!e.shiftKey) setEditSel({ vertices: [], edges: [], faces: [] });
          return;
        }
        if (hit.objectId !== obj.id) {
          const hitMesh = st.project?.objects.find((o) => o.id === hit.objectId && o.kind === 'mesh');
          if (!e.shiftKey && hitMesh?.mesh) {
            st.setSelection([hitMesh.id]);
            const tri = r.runtime.triFaceMap(hitMesh.id)?.[hit.faceIndex] ?? -1;
            if (tri >= 0) {
              const verts = selectedVertsForFaces(hitMesh.mesh, [tri]);
              useStudio.setState({
                selection: { objectIds: [hitMesh.id], faces: [tri], vertices: verts, edges: [], boneId: null },
              });
            }
          } else if (!e.shiftKey) {
            setEditSel({ vertices: [], edges: [], faces: [] });
          }
          return;
        }
        const tri = r.runtime.triFaceMap(obj.id)?.[hit.faceIndex] ?? -1;
        if (tri < 0) return;
        let faces = st.selection.faces;
        if (e.shiftKey) faces = faces.includes(tri) ? faces.filter((x) => x !== tri) : [...faces, tri];
        else faces = [tri];
        const verts = selectedVertsForFaces(obj.mesh!, faces);
        setEditSel({ faces, vertices: verts, edges: [] });
        if (tool === 'select') {
          st.pushHistory();
          dragRef.current = {
            kind: 'edit', objectId: obj.id, startX: e.clientX, startY: e.clientY,
            snapshot: cloneMeshData(obj.mesh!),
            verts,
          };
        }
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

    if (st.mode === 'terrain') {
      const selectedTerrain = st.project?.objects.find((o) => st.selection.objectIds.includes(o.id) && o.kind === 'terrain');
      const fallbackTerrain = st.project?.objects.find((o) => o.kind === 'terrain');
      const targetTerrain = selectedTerrain ?? fallbackTerrain;
      if (!targetTerrain) return;
      if (!st.selection.objectIds.includes(targetTerrain.id)) st.setSelection([targetTerrain.id]);
      const hit = r.raycastObject(targetTerrain.id, e.clientX, e.clientY) ?? r.raycastScene(e.clientX, e.clientY);
      if (!hit || hit.objectId !== targetTerrain.id) return;
      st.pushHistory();
      applyTerrainBrushAtPoint(targetTerrain.id, hit.point.x, hit.point.z);
      dragRef.current = { kind: 'terrain', objectId: targetTerrain.id };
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

  const applyTerrainBrushAtPoint = (terrainId: string, worldX: number, worldZ: number) => {
    const st = useStudio.getState();
    const b = st.terrainBrush;
    if (b.tool === 'raise' || b.tool === 'lower' || b.tool === 'smooth' || b.tool === 'flatten' || b.tool === 'noise') {
      st.sculptTerrain(terrainId, worldX, worldZ, b.tool, b.radius, b.strength);
    } else {
      st.paintTerrain(terrainId, worldX, worldZ, b.tool, b.radius, b.strength, b.paintColor);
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
    if (usePlayMode.getState().status !== 'stopped') return;
    if (rightDownRef.current && Math.hypot(e.clientX - rightDownRef.current.x, e.clientY - rightDownRef.current.y) > 4) {
      rightDownRef.current = null;
    }
    if (touchDownRef.current && touchDownRef.current.pointerId === e.pointerId) {
      if (Math.hypot(e.clientX - touchDownRef.current.x, e.clientY - touchDownRef.current.y) > 6) {
        clearLongPress();
      }
    }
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
    } else if (st.mode === 'terrain') {
      const selectedTerrain = st.project?.objects.find((o) => st.selection.objectIds.includes(o.id) && o.kind === 'terrain');
      const targetTerrain = selectedTerrain ?? st.project?.objects.find((o) => o.kind === 'terrain');
      const hit = targetTerrain ? r.raycastObject(targetTerrain.id, e.clientX, e.clientY) : null;
      if (hit) {
        r.setBrushCursor(hit.point, hit.normal, st.terrainBrush.radius);
      } else {
        r.setBrushCursor(null, null, 0);
      }
    }
    const drag = dragRef.current;
    const collabState = useCollab.getState();
    if (collabState.team && collabState.status === 'connected') {
      const rect = containerRef.current?.getBoundingClientRect();
      const cursorScreen: [number, number] | null = rect && rect.width > 0 && rect.height > 0
        ? [
            Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
            Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
          ]
        : null;
      const cursor3d = st.project?.engineMode === '2d'
        ? undefined
        : r.pickGroundOrSurface(e.clientX, e.clientY);
      const actionLabel = drag?.kind === 'sculpt'
        ? 'Esculpindo'
        : drag?.kind === 'terrain'
          ? 'Terreno'
          : drag?.kind === 'pose'
            ? 'Posando'
            : drag?.kind === 'edit'
              ? 'Editando malha'
              : r.isGizmoDragging()
                ? 'Transformando'
                : undefined;
      collabState.sendPresence({
        cursorScreen,
        cursor3d: cursor3d ?? null,
        mode: st.mode,
        tool: st.tool,
        ...(actionLabel ? { actionLabel } : {}),
      });
    }
    if (!drag) return;
    if (drag.kind === 'marquee') {
      setMarquee({ x1: drag.startX, y1: drag.startY, x2: e.clientX, y2: e.clientY });
      return;
    }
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
    if (drag.kind === 'terrain') {
      const hit = r.raycastObject(drag.objectId, e.clientX, e.clientY);
      if (hit) {
        applyTerrainBrushAtPoint(drag.objectId, hit.point.x, hit.point.z);
        r.setBrushCursor(hit.point, hit.normal, st.terrainBrush.radius);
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

  const endPointer = (e?: React.PointerEvent) => {
    if (e) {
      activeTouchesRef.current.delete(e.pointerId);
      clearLongPress();
      if (e.button === 2 && rightDownRef.current) {
        const rd = rightDownRef.current;
        rightDownRef.current = null;
        const dist = Math.hypot(e.clientX - rd.x, e.clientY - rd.y);
        const heldMs = performance.now() - rd.time;
        if (
          e.type === 'pointerup'
          && !rd.hadMenuOpen
          && dist <= 4
          && heldMs < 600
          && !rendererRef.current?.isGizmoDragging()
        ) {
          openContextMenuAt(e.clientX, e.clientY);
        }
      }
    } else {
      activeTouchesRef.current.clear();
      clearLongPress();
      rightDownRef.current = null;
    }

    const drag = dragRef.current;
    if (drag?.kind === 'marquee' && e && rendererRef.current) {
      const moved = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      setMarquee(null);
      if (moved > 8) {
        const st = useStudio.getState();
        if (st.mode === 'edit') {
          const obj = getMesh();
          if (obj) {
            const verts = rendererRef.current.selectVerticesInScreenRect(obj.id, drag.startX, drag.startY, e.clientX, e.clientY);
            const nextVerts = drag.additive ? [...new Set([...st.selection.vertices, ...verts])] : verts;
            setEditSel({ vertices: nextVerts, edges: [], faces: [] });
          }
        } else {
          const ids = rendererRef.current.selectObjectsInScreenRect(drag.startX, drag.startY, e.clientX, e.clientY);
          if (drag.additive) {
            const merged = [...new Set([...st.selection.objectIds, ...ids])];
            st.setSelection(merged, false);
          } else {
            st.setSelection(ids, false);
          }
          if (ids.length > 0) {
            show(`${ids.length} objeto(s) selecionado(s).`, { variant: 'info' });
          }
        }
      }
    }
    dragRef.current = null;
  };

  const rectBounds = containerRef.current?.getBoundingClientRect();
  const marqueeStyle = marquee && rectBounds
    ? {
        left: Math.min(marquee.x1, marquee.x2) - rectBounds.left,
        top: Math.min(marquee.y1, marquee.y2) - rectBounds.top,
        width: Math.abs(marquee.x2 - marquee.x1),
        height: Math.abs(marquee.y2 - marquee.y1),
      }
    : null;

  const ctxHitObj = ctxMenu?.hitObjectId
    ? (project?.objects.find((o) => o.id === ctxMenu.hitObjectId) ?? null)
    : null;

  return (
    <div
      className={`viewport${dragOverScene ? ' is-drag-over' : ''}${orbitLocked ? ' is-orbit-locked' : ''}`}
      ref={containerRef}
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={(e) => {
        if (
          e.dataTransfer.types.includes('Files')
          || (!is2d && e.dataTransfer.types.includes(PRISM_DRAG_PRIMITIVE_MIME))
        ) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (!dragOverScene) setDragOverScene(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOverScene(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOverScene(false);
        const r = rendererRef.current;
        if (!r) return;
        const hit = r.raycastScene(e.clientX, e.clientY);
        const worldPoint = r.pickGroundOrSurface(e.clientX, e.clientY);
        const primitive = e.dataTransfer.getData(PRISM_DRAG_PRIMITIVE_MIME);
        if (primitive) {
          if (is2d) {
            show('Objetos 3D não são permitidos em cenas 2D. Alterne ou crie uma cena 3D.', {
              title: 'Contexto 2D ativo',
              variant: 'warning',
            });
            return;
          }
          useStudio.getState().addPrimitive(primitive, worldPoint);
          return;
        }
        if (e.dataTransfer.files?.length) {
          void handleImportFilesAt(e.dataTransfer.files, worldPoint, hit?.objectId ?? null, e.shiftKey);
        }
      }}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={startPointer}
        onPointerMove={movePointer}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onPointerLeave={() => { endPointer(); rendererRef.current?.setBrushCursor(null, null, 0); }}
      />
      <input
        ref={importInputRef}
        type="file"
        multiple
        accept={SUPPORTED_MODEL_ACCEPT}
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void handleImportFilesAt(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={image2dInputRef}
        type="file"
        multiple
        accept="image/*"
        hidden
        onChange={(e) => {
          if (e.target.files?.length) handleImage2dFilesAt(e.target.files);
          e.target.value = '';
        }}
      />
      {project && (
        (playStatus === 'stopped' && (is2d || (hudHasNodes && (hudEnabled || hudNodeSelected))))
        || (playStatus !== 'stopped' && (is2d || (hudHasNodes && hudEnabled) || Boolean(validPlayCamera)))
      ) && <Ui2DOverlay />}
      {project && showTouchHud && (
        (playStatus === 'stopped' && !is2d)
        || (playStatus !== 'stopped' && playerMovementEnabled)
      ) && (
        <NativeMobileHud
          active={showTouchHud}
          mode={playStatus === 'stopped' ? 'editor' : 'play'}
        />
      )}
      {marqueeStyle && <div className="vp-marquee" style={marqueeStyle} />}
      {dragOverScene && (
        <div className="vp-drop-overlay" aria-hidden="true">
          <PrismIcons.Upload size={22} />
          <span>{is2d ? 'Solte imagens 2D na cena' : 'Solte modelos 3D ou imagens na cena'}</span>
        </div>
      )}
      {(cameraView || (playStatus !== 'stopped' && playUseActiveCam && Boolean(validPlayCamera))) && project && (
        <CameraGuides project={project} framingOnly={playStatus !== 'stopped'} />
      )}
      {playStatus === 'stopped' && <CollabViewportOverlay rendererRef={rendererRef} />}
      <div className="viewport-overlay">

        {playStatus === 'stopped' && (
          <div className="vp-top-left-row">
            {mode === 'object' && !is2d && (
              <>
                <button
                  type="button"
                  className="vp-persp-pill"
                  title={showKbd ? 'Alternar projeção Perspectiva / Ortográfica (5)' : 'Alternar projeção Perspectiva / Ortográfica'}
                  onClick={() => setOrthographic(!orthographic)}
                >
                  <PrismIcons.Cube size={11} />
                  <span>{orthographic ? 'Ortográfica' : 'Perspectiva'}</span>
                </button>
                {sceneCameras.length > 0 && activeCameraId && (
                  <button
                    type="button"
                    className={`vp-persp-pill vp-preview-pill${cameraView ? ' is-active' : ''}`}
                    aria-pressed={cameraView}
                    title={cameraView ? 'Desativar pré-visualização e voltar à câmera do editor' : 'Pré-visualizar câmera da cena na View 3D'}
                    onClick={() => {
                      const store = useStudio.getState();
                      if (!cameraView) {
                        store.setActiveCamera(activeCameraId);
                        rendererRef.current?.setCameraPipEnabled(false);
                        store.setCameraView(true);
                      } else {
                        store.setCameraView(false);
                      }
                    }}
                  >
                    <PrismIcons.Camera size={11} />
                    <span>Pré-visualizar</span>
                  </button>
                )}
              </>
            )}
            {showPeripheralIndicator && (
              <button
                type="button"
                className="vp-persp-pill vp-hw-pill"
                title={
                  platformInput.activeInputMode === 'hardware'
                    ? 'Periférico externo conectado (toque para alternar ao joystick touch)'
                    : 'Periférico externo detectado (use teclado ou mouse para ativar comandos)'
                }
                onClick={() => setMobileTouchOverride()}
              >
                <PrismIcons.Keyboard size={11} />
                <span>
                  {[
                    platformInput.hasExternalKeyboard ? 'Teclado' : '',
                    platformInput.hasExternalMouse ? 'Mouse' : '',
                  ].filter(Boolean).join(' + ')}
                </span>
              </button>
            )}
            {mode === 'object' && !is2d && (hudHasNodes || hudScene) && (
              <div className="vp-hud-wrap" ref={hudPopRef}>
                <button
                  type="button"
                  className={`vp-persp-pill vp-hud-pill${(hudHasNodes && hudEnabled) ? ' is-active' : ''}`}
                  aria-expanded={hudPopOpen}
                  title="Controlar visibilidade dos elementos 2D sobre a cena 3D"
                  onClick={() => setHudPopOpen((v) => !v)}
                >
                  <PrismIcons.Layers size={11} />
                  <span>{hudScene ? `Overlay · ${hudScene.name}` : 'Overlay 2D'}</span>
                  <PrismIcons.ChevronDown size={10} />
                </button>
                {hudPopOpen && (
                  <div className="vp-hud-pop" onPointerDown={(e) => e.stopPropagation()}>
                    <div className="vp-hud-pop-head">
                      <span>Overlay 2D</span>
                      <button
                        type="button"
                        className="vp-hud-eye-btn"
                        title={hudEnabled ? 'Ocultar elementos 2D na viewport 3D' : 'Exibir elementos 2D na viewport 3D'}
                        onClick={() => useStudio.getState().setHudEnabled(!hudEnabled)}
                      >
                        {hudEnabled ? <PrismIcons.Eye size={12} /> : <PrismIcons.EyeSlash size={12} />}
                        <span>{hudEnabled ? 'Visível' : 'Oculto'}</span>
                      </button>
                    </div>
                    {available2dScenes.length > 0 && (
                      <label className="vp-hud-field">
                        <span>Cena 2D vinculada (opcional)</span>
                        <select
                          value={hudScene?.id ?? ''}
                          onChange={(e) => {
                            const val = e.target.value || null;
                            useStudio.getState().setHudScene(val);
                          }}
                        >
                          <option value="">Nenhuma cena 2D vinculada</option>
                          {available2dScenes.map((sc) => (
                            <option key={sc.id} value={sc.id}>{sc.name}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    {sceneCameras.length > 0 && activeCameraId && (
                      <div className="vp-hud-pop-actions">
                        <button
                          type="button"
                          className={`btn tiny${cameraView ? ' active' : ''}`}
                          onClick={() => {
                            const st = useStudio.getState();
                            st.setHudEnabled(true);
                            st.setActiveCamera(activeCameraId);
                            rendererRef.current?.setCameraPipEnabled(false);
                            st.setCameraView(!cameraView);
                            setHudPopOpen(false);
                          }}
                        >
                          <PrismIcons.Camera size={11} /> {cameraView ? 'Sair da Câmera' : 'Ver na Câmera 3D'}
                        </button>
                      </div>
                    )}
                    <div className="vp-hud-quick-title">Adicionar controle 2D</div>
                    <div className="vp-hud-quick-grid">
                      {([
                        ['label', 'Texto (Label)'],
                        ['button', 'Botão'],
                        ['progress_bar', 'Barra'],
                        ['panel', 'Painel'],
                        ['texture_rect', 'Imagem'],
                        ['vbox', 'VBox'],
                      ] as Array<[Ui2DKind, string]>).map(([kind, label]) => (
                        <button
                          key={kind}
                          type="button"
                          className="btn tiny"
                          onClick={() => {
                            useStudio.getState().addUi2D(kind);
                            setHudPopOpen(false);
                          }}
                        >
                          + {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {playStatus === 'stopped' && showAxes && (
        <div className={`vp-right${!is2d ? ' has-axis-gizmo' : ''}`}>
          {!is2d ? (
            <AxisGizmo3D
              rendererRef={rendererRef}
              cameraView={cameraView}
              orbitLocked={orbitLocked}
              onExitCameraView={() => useStudio.getState().setCameraView(false)}
            />
          ) : (
            <div className="axis-widget"><span className="y">Y</span><span className="x">X</span></div>
          )}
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
            <div className="row" style={{ marginBottom: 7, flexWrap: 'wrap' }}>
              <button className="btn small" title={showKbd ? 'Selecionar toda a parte conectada (L)' : 'Selecionar toda a parte conectada'} onClick={() => selectLinkedGeometry()}>{showKbd ? 'Ilha (L)' : 'Ilha'}</button>
              <button className="btn small" title={showKbd ? 'Selecionar tudo visível (A)' : 'Selecionar tudo visível'} onClick={() => selectAllGeometry()}>Tudo</button>
              <button className="btn small" onClick={() => setEditSel({ vertices: [], edges: [], faces: [] })}>Limpar</button>
              <span className="muted" style={{ marginLeft: 'auto' }}>{selection.faces.length}F · {selection.edges.length}A · {selection.vertices.length}V</span>
            </div>
            <div className="row" style={{ marginBottom: 7, flexWrap: 'wrap' }}>
              <button className="btn small" title={showKbd ? 'Ocultar seleção (H)' : 'Ocultar seleção'} onClick={() => hideSelected()}>{showKbd ? 'Ocultar (H)' : 'Ocultar'}</button>
              <button className="btn small" title={showKbd ? 'Ocultar restante (Shift+H)' : 'Ocultar restante'} onClick={() => hideUnselected()}>Isolar</button>
              <button className="btn small" title={showKbd ? 'Mostrar ocultos (Alt+H)' : 'Mostrar ocultos'} onClick={() => revealHidden()}>Mostrar</button>
              <button className="btn small" title={showKbd ? 'Separar seleção como novo objeto (P)' : 'Separar seleção como novo objeto'} onClick={() => separateSelectedGeometry('selection')}>{showKbd ? 'Separar (P)' : 'Separar'}</button>
              <button className="btn small" title="Separar todas as partes soltas em objetos" onClick={() => separateSelectedGeometry('loose')}>Soltas</button>
              <button className="btn small" title={showKbd ? 'Excluir vértices, arestas ou faces selecionados (Del)' : 'Excluir vértices, arestas ou faces selecionados'} onClick={() => deleteGeometrySelection()} style={{ color: 'var(--danger)' }}>Excluir</button>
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
              <button className="btn small" onClick={() => applyEditOperation('loopcut')}>Cortar</button>
              <button className="btn small" onClick={() => applyEditOperation('merge')}>Mesclar</button>
              <button className="btn small" onClick={() => applyEditOperation('fill')}>Furo</button>
              <button className="btn small" onClick={() => applyEditOperation('flip')}>Inverter</button>
            </div>
            <button className="btn primary" style={{ width: '100%' }} onClick={() => applyEditOperation()} disabled={!selectedObj || selectedObj.kind !== 'mesh'}>
              <PrismIcons.Upload size={13} /> Aplicar {tool === 'extrude' ? 'extrusão' : tool === 'inset' ? 'inserção'
                : tool === 'subdivide' ? 'subdivisão' : tool === 'loopcut' ? 'corte'
                  : tool === 'merge' ? 'mescla' : tool === 'fill' ? 'preenchimento'
                    : tool === 'flip' ? 'inversão' : 'chanfro'}
            </button>
            <div className="hint">
              {showKbd
                ? '1/2/3 vértice/aresta/face · L ilha · H oculta · P separa · Del apaga · G/R/S gizmo.'
                : 'Toque nos vértices, arestas ou faces para editar · segure na tela para opções.'}
            </div>
          </div>
        )}

        {playStatus === 'stopped' && mode === 'sculpt' && (
          <div className="tool-options">
            <h4>Escultura</h4>
            <div className="row" style={{ marginBottom: 7, flexWrap: 'wrap' }}>
              {([
                ['sculptDraw', 'Desenhar'],
                ['sculptSmooth', 'Suavizar'],
                ['sculptInflate', 'Inflar'],
                ['sculptPinch', 'Pinçar'],
                ['sculptFlatten', 'Achatar'],
                ['sculptGrab', 'Puxar'],
              ] as Array<[ToolId, string]>).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`btn small${tool === id ? ' active' : ''}`}
                  onClick={() => setTool(id)}
                >
                  {label}
                </button>
              ))}
            </div>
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
            <div className="hint">{showMouse ? 'O cursor indica o raio do pincel.' : 'Toque e arraste na malha para esculpir.'}</div>
          </div>
        )}

        {playStatus === 'stopped' && mode === 'terrain' && (() => {
          const activeTerrain =
            project?.objects.find((o) => selection.objectIds.includes(o.id) && o.kind === 'terrain') ??
            project?.objects.find((o) => o.kind === 'terrain') ??
            null;

          if (!activeTerrain) {
            return (
              <div className="tool-options">
                <h4><PrismIcons.Terrain size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />Editor de Terreno</h4>
                <div className="hint" style={{ marginBottom: 8 }}>
                  Nenhum terreno na cena. Defina o tamanho e crie um terreno vazio para começar a esculpir e pintar.
                </div>
                <div className="pro-two-col" style={{ marginBottom: 6 }}>
                  <Field label="Largura (m)">
                    <NumberField value={newTerrainW} min={8} max={240} step={2} onChange={(v) => setNewTerrainW(Math.max(8, v))} />
                  </Field>
                  <Field label="Comp. (m)">
                    <NumberField value={newTerrainD} min={8} max={240} step={2} onChange={(v) => setNewTerrainD(Math.max(8, v))} />
                  </Field>
                </div>
                <div style={{ marginBottom: 8 }}>
                  <Field label="Resolução">
                    <NumberField value={newTerrainSegs} min={8} max={128} step={8} precision={0} onChange={(v) => setNewTerrainSegs(Math.max(8, Math.min(128, Math.round(v))))} />
                  </Field>
                </div>
                <button
                  type="button"
                  className="btn small primary"
                  style={{ width: '100%' }}
                  onClick={() => addTerrain(undefined, {
                    width: newTerrainW,
                    depth: newTerrainD,
                    segmentsX: newTerrainSegs,
                    segmentsZ: newTerrainSegs,
                  })}
                >
                  <PrismIcons.Terrain size={12} /> Criar Terreno Vazio
                </button>
              </div>
            );
          }

          const isSculptTool = ['raise', 'lower', 'smooth', 'flatten', 'noise'].includes(terrainBrush.tool);
          const sculptTools: Array<[TerrainBrushTool, string]> = [
            ['raise', 'Elevar'],
            ['lower', 'Rebaixar'],
            ['smooth', 'Suavizar'],
            ['flatten', 'Aplainar'],
            ['noise', 'Ruído'],
          ];
          const paintTools: Array<[TerrainBrushTool, string]> = [
            ['paintGrass', 'Relva'],
            ['paintRock', 'Rocha'],
            ['paintSand', 'Areia'],
            ['paintSnow', 'Neve'],
            ['paintColor', 'Cor Livre'],
            ['erasePaint', 'Limpar'],
          ];
          return (
            <div className="tool-options">
              <h4><PrismIcons.Terrain size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />Editor de Terreno</h4>
              <div className="vp-modes" style={{ marginBottom: 8 }}>
                <button
                  type="button"
                  className={isSculptTool ? 'active' : ''}
                  onClick={() => { if (!isSculptTool) setTerrainBrush({ tool: 'raise' }); }}
                >
                  Escultura
                </button>
                <button
                  type="button"
                  className={!isSculptTool ? 'active' : ''}
                  onClick={() => { if (isSculptTool) setTerrainBrush({ tool: 'paintGrass' }); }}
                >
                  Pintura
                </button>
              </div>
              <div className="row" style={{ marginBottom: 7, flexWrap: 'wrap', gap: 4 }}>
                {(isSculptTool ? sculptTools : paintTools).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`btn small${terrainBrush.tool === id ? ' active' : ''}`}
                    onClick={() => setTerrainBrush({ tool: id })}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="slider-row" style={{ marginBottom: 6 }}>
                <input
                  type="range"
                  min={0.5}
                  max={18}
                  step={0.25}
                  value={terrainBrush.radius}
                  onChange={(e) => setTerrainBrush({ radius: Number(e.target.value) })}
                />
                <span className="mono" style={{ fontSize: 10 }}>R {terrainBrush.radius.toFixed(1)}m</span>
              </div>
              <div className="slider-row" style={{ marginBottom: 6 }}>
                <input
                  type="range"
                  min={0.05}
                  max={1.5}
                  step={0.05}
                  value={terrainBrush.strength}
                  onChange={(e) => setTerrainBrush({ strength: Number(e.target.value) })}
                />
                <span className="mono" style={{ fontSize: 10 }}>F {terrainBrush.strength.toFixed(2)}</span>
              </div>
              {terrainBrush.tool === 'paintColor' && (
                <div style={{ marginBottom: 6 }}>
                  <ColorField value={terrainBrush.paintColor} onChange={(v) => setTerrainBrush({ paintColor: v })} />
                </div>
              )}
              <button
                type="button"
                className="btn small"
                style={{ width: '100%', marginBottom: 6 }}
                onClick={() => flattenTerrain(activeTerrain.id)}
              >
                Aplainar Tudo (Zerar)
              </button>
              <div className="hint">
                {showMouse
                  ? 'Clique e arraste no terreno para esculpir ou pintar camadas PBR. Meio orbita.'
                  : 'Toque e arraste no terreno para esculpir ou pintar camadas PBR.'}
              </div>
            </div>
          );
        })()}

        {playStatus === 'stopped' && mode === 'pose' && (
          <div className="tool-options">
            <h4>Pose</h4>
            <div className="hint">
              {selection.boneId
                ? (showMouse ? 'Osso selecionado. Arraste no viewport para girar.' : 'Osso selecionado. Toque e arraste para girar.')
                : (showMouse ? 'Clique sobre um osso para selecioná-lo.' : 'Toque em um osso para selecioná-lo.')}
            </div>
            <div className="muted" style={{ fontFamily: 'var(--mono)', fontSize: 10 }}>
              {selectedObj?.kind === 'armature' ? selectedObj.name : selectedObj?.skin ? 'Armadura vinculada' : 'Nenhuma armadura selecionada'}
            </div>
          </div>
        )}

        {screenMode && playStatus === 'stopped' && (
          <div className="screen-mode-exit-pill" role="toolbar" aria-label="Controle do Modo Tela">
            <button
              type="button"
              className="play-exit-btn"
              title={showKbd ? 'Sair do Modo Tela (Esc)' : 'Sair do Modo Tela'}
              onClick={() => setScreenMode(false)}
            >
              <PrismIcons.Minimize size={11} />
              <span>Sair do Modo Tela</span>
            </button>
          </div>
        )}

        {playStatus === 'stopped' && <ViewportZoomBar rendererRef={rendererRef} />}

        <ViewportDebugStatsOverlay rendererRef={rendererRef} />

      </div>
      {ctxMenu && playStatus === 'stopped' && (
        <ViewportContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          worldPoint={ctxMenu.worldPoint}
          hitObject={ctxHitObj}
          mode={mode}
          selectMode={selectMode}
          orbitLocked={orbitLocked}
          boxSelectMode={boxSelectMode}
          onClose={() => setCtxMenu(null)}
          onFocusSelection={() => rendererRef.current?.focusSelection()}
          onImportModelFile={() => importInputRef.current?.click()}
          onAddImage2D={() => image2dInputRef.current?.click()}
          onToggleOrbitLock={() => setOrbitLocked(!orbitLocked)}
          onToggleBoxSelect={() => setBoxSelectMode(!boxSelectMode)}
          onApplyEditOp={applyEditOperation}
          onDragPrimitiveStart={() => setDragOverScene(true)}
        />
      )}
      {playStatus === 'stopped' && <Toast message={message} />}
    </div>
  );
}

function ViewportDebugStatsOverlay({ rendererRef }: { rendererRef: RefObject<EditorRenderer | null> }) {
  const showStatsSetting = useSettings((s) => s.debug.showStats);
  const projectShowStats = useStudio((s) => s.project?.debugConfig?.showStats);
  const enabled = Boolean(projectShowStats ?? showStatsSetting);
  const [stats, setStats] = useState({ fps: 0, drawCalls: 0, triangles: 0, objects: 0, gamepads: 0 });

  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    let last = 0;
    let frames = 0;
    let fpsLast = performance.now();
    let measuredFps = 0;
    const tick = (now: number) => {
      frames += 1;
      if (now - fpsLast >= 500) {
        measuredFps = Math.round((frames * 1000) / Math.max(1, now - fpsLast));
        frames = 0;
        fpsLast = now;
      }
      if (now - last >= 250) {
        last = now;
        const ds = rendererRef.current?.getDebugStats();
        setStats({
          fps: measuredFps || ds?.fps || 0,
          drawCalls: ds?.drawCalls ?? 0,
          triangles: ds?.triangles ?? 0,
          objects: ds?.objects ?? 0,
          gamepads: getConnectedGamepads().length,
        });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [enabled, rendererRef]);

  if (!enabled) return null;
  return (
    <div className="vp-debug-stats" aria-label="Estatísticas de depuração">
      <span>FPS: <b>{stats.fps}</b></span>
      <span>Calls: <b>{stats.drawCalls}</b> · Tris: <b>{stats.triangles.toLocaleString()}</b></span>
      <span>Objetos: <b>{stats.objects}</b> · Controles: <b>{stats.gamepads}</b></span>
    </div>
  );
}

