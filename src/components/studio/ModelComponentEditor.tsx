import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ArrowLeft, Bone, Box, Check, Copy, Eye, EyeOff, Focus, Grid2x2, Layers,
  Plus, RotateCcw, Scissors, Search, Shield, Tag, Trash2, Undo2, Unlink, X,
} from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { ColorWheelPicker } from '../ui/ColorWheelPicker';
import { getModelHierarchyRoot, getModelSubtree } from '../../engine/scene/modelHierarchy';
import { defaultMaterial, uid } from '../../lib/utils';
import type { MaterialData, SceneObject, TextureAsset, Vec3 } from '../../types';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function buildPreviewGeometry(obj: SceneObject): THREE.BufferGeometry | null {
  const m = obj.mesh;
  if (!m?.positions?.length || !m.faces?.length) return null;
  const srcPos = m.positions;
  const srcUv = m.uvs;
  const srcNorm = m.normals;
  const srcCol = m.colors;

  const posOut: number[] = [];
  const uvOut: number[] = [];
  const normOut: number[] = [];
  const colOut: number[] = [];
  const hasUv = Boolean(srcUv && srcUv.length >= 2);
  const hasNorm = Boolean(srcNorm && srcNorm.length >= 3);
  const hasCol = Boolean(srcCol && srcCol.length >= 3);

  for (const face of m.faces) {
    if (face.length < 3) continue;
    for (let i = 1; i < face.length - 1; i++) {
      const idxs = [face[0], face[i], face[i + 1]];
      for (const idx of idxs) {
        posOut.push(srcPos[idx * 3] ?? 0, srcPos[idx * 3 + 1] ?? 0, srcPos[idx * 3 + 2] ?? 0);
        if (hasUv) uvOut.push(srcUv![idx * 2] ?? 0, srcUv![idx * 2 + 1] ?? 0);
        if (hasNorm) normOut.push(srcNorm![idx * 3] ?? 0, srcNorm![idx * 3 + 1] ?? 1, srcNorm![idx * 3 + 2] ?? 0);
        if (hasCol) colOut.push(srcCol![idx * 3] ?? 1, srcCol![idx * 3 + 1] ?? 1, srcCol![idx * 3 + 2] ?? 1);
      }
    }
  }
  if (!posOut.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  if (hasUv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvOut, 2));
  if (hasCol) geo.setAttribute('color', new THREE.Float32BufferAttribute(colOut, 3));
  if (hasNorm) geo.setAttribute('normal', new THREE.Float32BufferAttribute(normOut, 3));
  else geo.computeVertexNormals();
  return geo;
}

function buildPreviewMaterial(
  mat: MaterialData | undefined,
  texMap: Map<string, THREE.Texture>,
  globalWireframe: boolean,
  dimmed: boolean,
): THREE.MeshStandardMaterial {
  if (!mat) {
    return new THREE.MeshStandardMaterial({
      color: '#9aa4b2',
      roughness: 0.65,
      metalness: 0.1,
      wireframe: globalWireframe,
      transparent: dimmed,
      opacity: dimmed ? 0.16 : 1,
      side: THREE.DoubleSide,
    });
  }
  const m = new THREE.MeshStandardMaterial({
    color: mat.textureId && texMap.has(mat.textureId) ? '#ffffff' : mat.color,
    roughness: Math.max(0.05, Math.min(1, mat.roughness)),
    metalness: Math.max(0, Math.min(1, mat.metallic)),
    emissive: new THREE.Color(mat.emissive || '#000000'),
    emissiveIntensity: mat.emissiveIntensity || 0,
    wireframe: globalWireframe || mat.wireframe,
    flatShading: mat.flatShading,
    side: mat.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    transparent: dimmed || mat.transparent || mat.opacity < 0.995,
    opacity: dimmed ? Math.min(0.16, mat.opacity) : mat.opacity,
    alphaTest: mat.alphaTest && mat.alphaTest > 0 ? mat.alphaTest : 0,
    vertexColors: Boolean(mat.vertexColors),
  });
  const baseTex = mat.textureId ? texMap.get(mat.textureId) : undefined;
  if (baseTex) m.map = baseTex;
  const normTex = mat.normalTextureId ? texMap.get(mat.normalTextureId) : undefined;
  if (normTex) m.normalMap = normTex;
  const roughTex = mat.roughnessTextureId ? texMap.get(mat.roughnessTextureId) : undefined;
  if (roughTex) m.roughnessMap = roughTex;
  const metalTex = mat.metalnessTextureId ? texMap.get(mat.metalnessTextureId) : undefined;
  if (metalTex) m.metalnessMap = metalTex;
  const emTex = mat.emissiveTextureId ? texMap.get(mat.emissiveTextureId) : undefined;
  if (emTex) m.emissiveMap = emTex;
  const alphaTex = mat.alphaTextureId ? texMap.get(mat.alphaTextureId) : undefined;
  if (alphaTex) { m.alphaMap = alphaTex; m.transparent = true; }
  return m;
}

export function ModelComponentEditor() {
  const modelEditorObjectId = useStudio((s) => s.modelEditorObjectId);
  const openModelEditor = useStudio((s) => s.openModelEditor);
  const project = useStudio((s) => s.project);
  const revision = useStudio((s) => s.revision);
  const updateObject = useStudio((s) => s.updateObject);
  const setTransform = useStudio((s) => s.setTransform);
  const updateMaterial = useStudio((s) => s.updateMaterial);
  const assignMaterial = useStudio((s) => s.assignMaterial);
  const setObjectPhysics = useStudio((s) => s.setObjectPhysics);
  const addObjectTag = useStudio((s) => s.addObjectTag);
  const removeObjectTag = useStudio((s) => s.removeObjectTag);
  const setParent = useStudio((s) => s.setParent);
  const undo = useStudio((s) => s.undo);
  const pastCount = useStudio((s) => s.past.length);

  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [wireframe, setWireframe] = useState(false);
  const [isolate, setIsolate] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [newTag, setNewTag] = useState('');
  const [inspectorTab, setInspectorTab] = useState<'part' | 'material' | 'components'>('part');

  const mountRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const modelGroupRef = useRef<THREE.Group | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const texCacheRef = useRef<Map<string, THREE.Texture>>(new Map());

  const root = useMemo(() => {
    if (!project || !modelEditorObjectId) return null;
    return getModelHierarchyRoot(project.objects, modelEditorObjectId);
  }, [project, modelEditorObjectId, revision]);

  const subtree = useMemo(() => {
    if (!project || !root) return [];
    return getModelSubtree(project.objects, root.id);
  }, [project, root, revision]);

  useEffect(() => {
    if (!modelEditorObjectId) {
      setSelectedPartId(null);
      return;
    }
    setSelectedPartId((cur) => {
      if (cur && subtree.some((o) => o.id === cur)) return cur;
      if (subtree.some((o) => o.id === modelEditorObjectId)) return modelEditorObjectId;
      return subtree.find((o) => o.kind === 'mesh')?.id ?? root?.id ?? null;
    });
  }, [modelEditorObjectId, subtree, root]);

  // Dispose cached textures on unmount
  useEffect(() => {
    const cache = texCacheRef.current;
    return () => {
      for (const t of cache.values()) t.dispose();
      cache.clear();
    };
  }, []);

  // Build Three.js scene once while modal is open
  useEffect(() => {
    if (!modelEditorObjectId) return;
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0c111b');

    const camera = new THREE.PerspectiveCamera(42, Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight), 0.01, 500);
    camera.position.set(2.8, 2.0, 3.4);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0.8, 0);
    controls.update();
    controlsRef.current = controls;

    // Studio lighting rig
    const hemi = new THREE.HemisphereLight('#e2e8f0', '#1e293b', 0.95);
    scene.add(hemi);
    const key = new THREE.DirectionalLight('#ffffff', 1.65);
    key.position.set(4, 7, 5);
    scene.add(key);
    const fill = new THREE.DirectionalLight('#7dd3fc', 0.65);
    fill.position.set(-5, 3, -3);
    scene.add(fill);
    const rim = new THREE.DirectionalLight('#c4b5fd', 0.55);
    rim.position.set(0, 4, -6);
    scene.add(rim);

    const grid = new THREE.GridHelper(10, 20, '#2a364d', '#182130');
    gridRef.current = grid;
    scene.add(grid);

    const modelGroup = new THREE.Group();
    modelGroupRef.current = modelGroup;
    scene.add(modelGroup);

    let raf = 0;
    const renderLoop = () => {
      raf = requestAnimationFrame(renderLoop);
      controls.update();
      renderer.render(scene, camera);
    };
    renderLoop();

    const ro = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      modelGroupRef.current = null;
      controlsRef.current = null;
      cameraRef.current = null;
    };
  }, [modelEditorObjectId]);

  useEffect(() => {
    if (gridRef.current) gridRef.current.visible = showGrid;
  }, [showGrid]);

  const frameModel = () => {
    const group = modelGroupRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!group || !camera || !controls) return;
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.5);
    const dist = maxDim * 1.9;
    controls.target.copy(center);
    camera.position.set(center.x + dist * 0.72, center.y + dist * 0.45, center.z + dist * 0.85);
    camera.near = Math.max(0.01, maxDim / 200);
    camera.far = Math.max(100, maxDim * 40);
    camera.updateProjectionMatrix();
    controls.update();
  };

  // Sync model subtree geometry & materials into Three.js preview
  const framedForRef = useRef<string | null>(null);
  useEffect(() => {
    const group = modelGroupRef.current;
    if (!group || !project || !root) return;

    // Clear previous meshes
    while (group.children.length) {
      const ch = group.children.pop()!;
      ch.traverse((n) => {
        const mesh = n as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
          else mesh.material?.dispose();
        }
      });
    }

    // Load texture cache
    const loader = new THREE.TextureLoader();
    const texById = new Map<string, TextureAsset>(project.textures.map((t) => [t.id, t]));
    const texMap = new Map<string, THREE.Texture>();
    for (const [id, asset] of texById) {
      let tex = texCacheRef.current.get(id);
      if (!tex) {
        tex = loader.load(asset.dataUrl);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.flipY = asset.flipY !== false;
        texCacheRef.current.set(id, tex);
      }
      texMap.set(id, tex);
    }

    const matsById = new Map(project.materials.map((m) => [m.id, m]));
    const nodes = new Map<string, THREE.Object3D>();

    for (const obj of subtree) {
      const obj3d = new THREE.Group();
      obj3d.name = obj.name;
      obj3d.position.set(obj.transform.position[0], obj.transform.position[1], obj.transform.position[2]);
      obj3d.rotation.set(obj.transform.rotation[0], obj.transform.rotation[1], obj.transform.rotation[2], 'XYZ');
      obj3d.scale.set(obj.transform.scale[0], obj.transform.scale[1], obj.transform.scale[2]);
      obj3d.visible = obj.visible;
      if (obj.kind === 'mesh') {
        const geo = buildPreviewGeometry(obj);
        if (geo) {
          const mat = obj.mesh?.materialId ? matsById.get(obj.mesh.materialId) : undefined;
          const isSelected = obj.id === selectedPartId;
          const dimmed = isolate && Boolean(selectedPartId) && !isSelected;
          const threeMat = buildPreviewMaterial(mat, texMap, wireframe, dimmed);
          const mesh = new THREE.Mesh(geo, threeMat);
          obj3d.add(mesh);

          if (isSelected && !dimmed) {
            const boxHelper = new THREE.BoxHelper(mesh, 0x35d6c8);
            obj3d.add(boxHelper);
          }
        }
      }
      nodes.set(obj.id, obj3d);
    }

    const subIds = new Set(subtree.map((o) => o.id));
    for (const obj of subtree) {
      const cur = nodes.get(obj.id)!;
      if (obj.parentId && subIds.has(obj.parentId) && nodes.has(obj.parentId)) {
        nodes.get(obj.parentId)!.add(cur);
      } else {
        // Keep root at origin for clean inspection
        cur.position.set(0, 0, 0);
        group.add(cur);
      }
    }

    if (framedForRef.current !== root.id) {
      framedForRef.current = root.id;
      frameModel();
    }
  }, [project, root, subtree, selectedPartId, wireframe, isolate, revision]);

  if (!modelEditorObjectId || !project || !root) return null;

  const selectedObj = subtree.find((o) => o.id === selectedPartId) ?? root;
  const selectedMat = selectedObj.mesh?.materialId
    ? project.materials.find((m) => m.id === selectedObj.mesh!.materialId) ?? null
    : null;

  const totalVerts = subtree.reduce((acc, o) => acc + Math.round((o.mesh?.positions.length ?? 0) / 3), 0);
  const meshCount = subtree.filter((o) => o.kind === 'mesh').length;
  const usedMatIds = new Set(subtree.map((o) => o.mesh?.materialId).filter(Boolean));

  const q = search.trim().toLowerCase();
  const visibleRows = q
    ? subtree.filter((o) => o.name.toLowerCase().includes(q))
    : subtree;

  const getDepth = (obj: SceneObject): number => {
    if (q) return 0;
    const subIds = new Set(subtree.map((o) => o.id));
    let d = 0;
    let cur: SceneObject | undefined = obj;
    const seen = new Set<string>();
    while (cur?.parentId && subIds.has(cur.parentId) && !seen.has(cur.id)) {
      seen.add(cur.id);
      d += 1;
      cur = subtree.find((x) => x.id === cur!.parentId);
    }
    return d;
  };

  const removePart = (partId: string) => {
    if (partId === root.id && subtree.length === 1) {
      useStudio.getState().mutate('Remover modelo', (p) => {
        p.objects = p.objects.filter((o) => o.id !== partId);
      });
      openModelEditor(null);
      return;
    }
    const toRemove = new Set(getModelSubtree(project.objects, partId).map((o) => o.id));
    useStudio.getState().mutate('Remover peça / acessório do modelo', (p) => {
      p.objects = p.objects.filter((o) => !toRemove.has(o.id));
    });
    if (selectedPartId && toRemove.has(selectedPartId)) {
      setSelectedPartId(root.id);
    }
    useStudio.getState().log(`Removido(s) ${toRemove.size} parte(s)/acessório(s) do modelo.`);
  };

  const duplicatePart = (part: SceneObject) => {
    const newId = uid('obj_');
    useStudio.getState().mutate('Duplicar peça', (p) => {
      const clone: SceneObject = {
        ...JSON.parse(JSON.stringify(part)),
        id: newId,
        name: `${part.name} (cópia)`,
        transform: {
          ...part.transform,
          position: [part.transform.position[0] + 0.15, part.transform.position[1], part.transform.position[2]] as Vec3,
        },
      };
      p.objects.push(clone);
    });
    setSelectedPartId(newId);
  };

  const makeUniqueMaterial = () => {
    if (!selectedObj.mesh) return;
    const base = selectedMat ?? defaultMaterial(`Material · ${selectedObj.name}`);
    const newMatId = uid('mat_');
    useStudio.getState().mutate('Criar material exclusivo para peça', (p) => {
      const copy: MaterialData = {
        ...JSON.parse(JSON.stringify(base)),
        id: newMatId,
        name: `${base.name} (${selectedObj.name})`,
      };
      p.materials.push(copy);
      const target = p.objects.find((o) => o.id === selectedObj.id);
      if (target?.mesh) target.mesh.materialId = newMatId;
    });
  };

  const setTransformAxis = (field: 'position' | 'rotation' | 'scale', axis: 0 | 1 | 2, val: number) => {
    const next = [...selectedObj.transform[field]] as Vec3;
    next[axis] = field === 'rotation' ? val * DEG_TO_RAD : val;
    setTransform(selectedObj.id, { ...selectedObj.transform, [field]: next }, true);
  };

  return (
    <div className="mce-backdrop" role="dialog" aria-modal="true" aria-label="Editor de Modelo e Componentes">
      {/* Header */}
      <header className="mce-header">
        <button type="button" className="btn small" onClick={() => openModelEditor(null)}>
          <ArrowLeft size={13} /> Voltar à Cena
        </button>
        <div className="mce-title-block">
          <b>Editor de Modelo: {root.name}</b>
          <span>{meshCount} peça(s) · {totalVerts} vértices · {usedMatIds.size} material(is)</span>
        </div>
        <div className="mce-header-actions">
          <button
            type="button"
            className="btn small"
            disabled={!pastCount}
            title="Desfazer última alteração no modelo"
            onClick={undo}
          >
            <Undo2 size={12} /> Desfazer
          </button>
          <button type="button" className="btn small primary" onClick={() => openModelEditor(null)}>
            <Check size={13} /> Aplicar e Voltar
          </button>
          <button type="button" className="iconbtn" onClick={() => openModelEditor(null)} title="Fechar">
            <X size={15} />
          </button>
        </div>
      </header>

      <div className="mce-body">
        {/* Left: Hierarchy of Parts & Accessories */}
        <aside className="mce-pane mce-left">
          <div className="mce-pane-head">
            <Layers size={13} />
            <span>Hierarquia, Peças &amp; Acessórios</span>
          </div>
          <div className="mce-search">
            <Search size={12} />
            <input
              placeholder="Buscar peça, roupa, acessório…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="mce-tree">
            {visibleRows.map((obj) => {
              const depth = getDepth(obj);
              const active = selectedObj.id === obj.id;
              const verts = obj.mesh ? Math.round(obj.mesh.positions.length / 3) : null;
              return (
                <div
                  key={obj.id}
                  className={`mce-tree-row${active ? ' active' : ''}${!obj.visible ? ' is-hidden' : ''}`}
                  style={{ paddingLeft: 10 + depth * 14 }}
                  onClick={() => setSelectedPartId(obj.id)}
                >
                  {obj.kind === 'armature' ? <Bone size={12} className="mce-ic-bone" />
                    : obj.kind === 'mesh' ? <Box size={12} className="mce-ic-mesh" />
                      : <Layers size={12} className="mce-ic-group" />}
                  <span className="mce-row-name" title={obj.name}>{obj.name}</span>
                  {obj.boneAttachment && <span className="mce-chip">osso</span>}
                  {verts !== null && <span className="mce-meta">{verts}v</span>}
                  <button
                    type="button"
                    className="mini"
                    title={obj.visible ? 'Ocultar acessório/peça' : 'Mostrar acessório/peça'}
                    onClick={(e) => { e.stopPropagation(); updateObject(obj.id, { visible: !obj.visible }, false); }}
                  >
                    {obj.visible ? <Eye size={11} /> : <EyeOff size={11} />}
                  </button>
                  {obj.id !== root.id && (
                    <button
                      type="button"
                      className="mini danger-hover"
                      title="Remover acessório / peça"
                      onClick={(e) => { e.stopPropagation(); removePart(obj.id); }}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mce-left-foot">
            <button
              type="button"
              className="btn tiny"
              onClick={() => duplicatePart(selectedObj)}
              title="Duplicar peça selecionada"
            >
              <Copy size={11} /> Duplicar
            </button>
            {selectedObj.id !== root.id && (
              <button
                type="button"
                className="btn tiny"
                title="Separar esta peça/acessório para a raiz da cena"
                onClick={() => setParent(selectedObj.id, null)}
              >
                <Unlink size={11} /> Separar
              </button>
            )}
            <button
              type="button"
              className="btn tiny danger"
              title="Remover peça ou acessório selecionado"
              onClick={() => removePart(selectedObj.id)}
            >
              <Trash2 size={11} /> Remover
            </button>
          </div>
        </aside>

        {/* Center: Dedicated Live Three.js Preview */}
        <main className="mce-viewport-wrap">
          <div className="mce-vp-toolbar">
            <button
              type="button"
              className={`btn tiny${wireframe ? ' primary' : ''}`}
              onClick={() => setWireframe((v) => !v)}
            >
              <Grid2x2 size={11} /> Wireframe
            </button>
            <button
              type="button"
              className={`btn tiny${isolate ? ' primary' : ''}`}
              onClick={() => setIsolate((v) => !v)}
              title="Isolar visualmente apenas a peça selecionada"
            >
              <Focus size={11} /> Isolar peça
            </button>
            <button
              type="button"
              className={`btn tiny${showGrid ? ' active' : ''}`}
              onClick={() => setShowGrid((v) => !v)}
            >
              Grade
            </button>
            <button type="button" className="btn tiny" onClick={frameModel}>
              <RotateCcw size={11} /> Enquadrar
            </button>
          </div>
          <div ref={mountRef} className="mce-canvas-host" />
          <div className="mce-vp-hint">
            Arraste para orbitar · Scroll para zoom · Selecionado: <b>{selectedObj.name}</b>
          </div>
        </main>

        {/* Right: Selected Part Properties, Material & Game Components */}
        <aside className="mce-pane mce-right">
          <div className="mce-tabs">
            <button type="button" className={inspectorTab === 'part' ? 'active' : ''} onClick={() => setInspectorTab('part')}>
              Peça
            </button>
            <button type="button" className={inspectorTab === 'material' ? 'active' : ''} onClick={() => setInspectorTab('material')}>
              Material
            </button>
            <button type="button" className={inspectorTab === 'components' ? 'active' : ''} onClick={() => setInspectorTab('components')}>
              Componentes
            </button>
          </div>

          <div className="mce-inspector-body">
            {inspectorTab === 'part' && (
              <>
                <div className="mce-field">
                  <label>Nome</label>
                  <input
                    value={selectedObj.name}
                    onChange={(e) => updateObject(selectedObj.id, { name: e.target.value }, true)}
                  />
                </div>
                <div className="mce-row-toggle">
                  <label>
                    <input
                      type="checkbox"
                      checked={selectedObj.visible}
                      onChange={(e) => updateObject(selectedObj.id, { visible: e.target.checked }, false)}
                    />
                    Visível na cena
                  </label>
                </div>

                {(['position', 'rotation', 'scale'] as const).map((field) => (
                  <div className="mce-vec" key={field}>
                    <label>{field === 'position' ? 'Posição' : field === 'rotation' ? 'Rotação (°)' : 'Escala'}</label>
                    <div className="mce-vec-grid">
                      {(['X', 'Y', 'Z'] as const).map((axis, idx) => {
                        const raw = selectedObj.transform[field][idx];
                        const display = field === 'rotation' ? raw * RAD_TO_DEG : raw;
                        return (
                          <div className="mce-axis" key={axis}>
                            <span className={`ax-${axis.toLowerCase()}`}>{axis}</span>
                            <input
                              type="number"
                              step={field === 'rotation' ? 5 : 0.05}
                              value={Number(display.toFixed(2))}
                              onChange={(e) => setTransformAxis(field, idx as 0 | 1 | 2, Number(e.target.value) || 0)}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}

                <div className="mce-divider" />
                <div className="mce-actions-col">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => setTransform(selectedObj.id, { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, false)}
                  >
                    <RotateCcw size={12} /> Resetar transformação local
                  </button>
                  {selectedObj.id !== root.id && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setParent(selectedObj.id, null)}
                    >
                      <Scissors size={12} /> Separar acessório como objeto independente
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn small danger"
                    onClick={() => removePart(selectedObj.id)}
                  >
                    <Trash2 size={12} /> Excluir esta peça / acessório
                  </button>
                </div>
              </>
            )}

            {inspectorTab === 'material' && (
              !selectedObj.mesh ? (
                <div className="sf-empty">Este nó é um grupo/armadura sem malha própria. Selecione uma peça com geometria.</div>
              ) : (
                <>
                  <div className="mce-field">
                    <label>Material atribuído</label>
                    <select
                      value={selectedObj.mesh.materialId ?? ''}
                      onChange={(e) => assignMaterial(selectedObj.id, e.target.value)}
                    >
                      {project.materials.map((m) => (
                        <option key={m.id} value={m.id}>{m.name}</option>
                      ))}
                    </select>
                  </div>
                  <button type="button" className="btn small" onClick={makeUniqueMaterial}>
                    <Copy size={12} /> Duplicar material só para esta peça
                  </button>

                  {selectedMat && (
                    <>
                      <div className="mce-divider" />
                      <div className="mce-field-inline">
                        <label>Cor base</label>
                        <ColorWheelPicker
                          variant="swatch"
                          label="Cor base"
                          value={selectedMat.color}
                          onChange={(hex) => updateMaterial(selectedMat.id, { color: hex }, true)}
                        />
                      </div>
                      <div className="mce-slider">
                        <label>Rugosidade <b>{selectedMat.roughness.toFixed(2)}</b></label>
                        <input
                          type="range" min={0} max={1} step={0.01}
                          value={selectedMat.roughness}
                          onChange={(e) => updateMaterial(selectedMat.id, { roughness: Number(e.target.value) }, true)}
                        />
                      </div>
                      <div className="mce-slider">
                        <label>Metálico <b>{selectedMat.metallic.toFixed(2)}</b></label>
                        <input
                          type="range" min={0} max={1} step={0.01}
                          value={selectedMat.metallic}
                          onChange={(e) => updateMaterial(selectedMat.id, { metallic: Number(e.target.value) }, true)}
                        />
                      </div>
                      <div className="mce-slider">
                        <label>Opacidade <b>{selectedMat.opacity.toFixed(2)}</b></label>
                        <input
                          type="range" min={0} max={1} step={0.01}
                          value={selectedMat.opacity}
                          onChange={(e) => {
                            const opacity = Number(e.target.value);
                            updateMaterial(selectedMat.id, { opacity, transparent: opacity < 0.995 }, true);
                          }}
                        />
                      </div>
                      <div className="mce-slider">
                        <label>Recorte Alpha (Cutout) <b>{(selectedMat.alphaTest ?? 0).toFixed(2)}</b></label>
                        <input
                          type="range" min={0} max={0.95} step={0.01}
                          value={selectedMat.alphaTest ?? 0}
                          onChange={(e) => updateMaterial(selectedMat.id, { alphaTest: Number(e.target.value) }, true)}
                        />
                      </div>
                      <div className="mce-field-inline">
                        <label>Emissivo</label>
                        <ColorWheelPicker
                          variant="swatch"
                          label="Emissivo"
                          value={selectedMat.emissive}
                          onChange={(hex) => updateMaterial(selectedMat.id, { emissive: hex }, true)}
                        />
                      </div>
                      <div className="mce-slider">
                        <label>Intensidade Emissiva <b>{selectedMat.emissiveIntensity.toFixed(2)}</b></label>
                        <input
                          type="range" min={0} max={4} step={0.05}
                          value={selectedMat.emissiveIntensity}
                          onChange={(e) => updateMaterial(selectedMat.id, { emissiveIntensity: Number(e.target.value) }, true)}
                        />
                      </div>
                      <div className="mce-row-toggle">
                        <label>
                          <input
                            type="checkbox"
                            checked={selectedMat.doubleSided}
                            onChange={(e) => updateMaterial(selectedMat.id, { doubleSided: e.target.checked }, false)}
                          />
                          Frente e verso (Double-Sided)
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={selectedMat.flatShading}
                            onChange={(e) => updateMaterial(selectedMat.id, { flatShading: e.target.checked }, false)}
                          />
                          Sombreamento facetado
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={selectedMat.wireframe}
                            onChange={(e) => updateMaterial(selectedMat.id, { wireframe: e.target.checked }, false)}
                          />
                          Arame (Wireframe)
                        </label>
                      </div>
                    </>
                  )}
                </>
              )
            )}

            {inspectorTab === 'components' && (
              <>
                <div className="mce-comp-card">
                  <div className="mce-comp-head">
                    <Shield size={13} /> <b>Física / Collider</b>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedObj.physics?.enabled)}
                      onChange={(e) => setObjectPhysics(selectedObj.id, { enabled: e.target.checked }, false)}
                    />
                  </div>
                  {selectedObj.physics?.enabled && (
                    <div className="mce-comp-body">
                      <div className="mce-field-inline">
                        <label>Massa (kg)</label>
                        <input
                          type="number" min={0.1} step={0.5}
                          value={selectedObj.physics.mass ?? 1}
                          onChange={(e) => setObjectPhysics(selectedObj.id, { mass: Number(e.target.value) || 1 }, true)}
                        />
                      </div>
                      <label className="mce-check">
                        <input
                          type="checkbox"
                          checked={selectedObj.physics.gravity !== false}
                          onChange={(e) => setObjectPhysics(selectedObj.id, { gravity: e.target.checked }, false)}
                        />
                        Afetado pela gravidade
                      </label>
                      <label className="mce-check">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedObj.physics.isStatic)}
                          onChange={(e) => setObjectPhysics(selectedObj.id, { isStatic: e.target.checked }, false)}
                        />
                        Corpo estático (cenário / chão)
                      </label>
                    </div>
                  )}
                </div>

                <div className="mce-comp-card">
                  <div className="mce-comp-head">
                    <Tag size={13} /> <b>Tags / Rótulos</b>
                  </div>
                  <div className="mce-comp-body">
                    <div className="mce-tag-list">
                      {(selectedObj.tags ?? []).map((t) => (
                        <span key={t} className="mce-tag">
                          {t}
                          <button type="button" onClick={() => removeObjectTag(selectedObj.id, t)}><X size={9} /></button>
                        </span>
                      ))}
                      {!(selectedObj.tags?.length) && <span className="muted" style={{ fontSize: 10 }}>Sem tags</span>}
                    </div>
                    <div className="mce-tag-add">
                      <input
                        placeholder="Ex: Player, Acessório, Arma…"
                        value={newTag}
                        onChange={(e) => setNewTag(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && newTag.trim()) {
                            addObjectTag(selectedObj.id, newTag);
                            setNewTag('');
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn tiny"
                        onClick={() => {
                          if (newTag.trim()) {
                            addObjectTag(selectedObj.id, newTag);
                            setNewTag('');
                          }
                        }}
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
