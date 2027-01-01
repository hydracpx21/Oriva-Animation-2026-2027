import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PrismIcons } from '../ui/PrismIcons';
import type { MaterialData, SceneObject, TextureAsset } from '../../types';
import { toBufferGeometry } from '../../engine/geometry/meshData';
import { evaluateModifiers } from '../../engine/modifiers/modifiers';

export type PreviewTarget =
  | {
      kind: 'mesh';
      objects: SceneObject[];
      materials: MaterialData[];
      textures?: TextureAsset[];
      name: string;
    };

interface Props {
  target: PreviewTarget | null;
  emptyHint?: string;
}

const isSoftwareGl = (() => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
})();

export function AssetStorePreview3D({ target, emptyHint }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [contextLost, setContextLost] = useState(false);
  const resetCamRef = useRef<(() => void) | null>(null);

  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;
  const wireframeRef = useRef(wireframe);
  wireframeRef.current = wireframe;
  const showGridRef = useRef(showGrid);
  showGridRef.current = showGrid;

  const stats = useMemo(() => {
    if (!target) return null;
    let verts = 0;
    let tris = 0;
    let meshes = 0;
    for (const o of target.objects) {
      if (o.kind !== 'mesh' || !o.mesh) continue;
      meshes += 1;
      verts += Math.floor(o.mesh.positions.length / 3);
      for (const f of o.mesh.faces) {
        tris += Math.max(1, f.length - 2);
      }
    }
    return { meshes, verts, tris, materials: target.materials.length };
  }, [target]);

  useEffect(() => {
    if (!target || !target.objects.length) return;
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setContextLost(true);
      return;
    }

    setContextLost(false);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(240, host.clientWidth || 640);
    const height = Math.max(200, host.clientHeight || 420);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.cursor = 'grab';
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0c0f15');
    scene.fog = new THREE.Fog('#0c0f15', 18, 48);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.02, 200);

    // 3-point warm/cool studio lighting rig
    const hemi = new THREE.HemisphereLight('#dce7f7', '#1c212b', 0.9);
    const keyLight = new THREE.DirectionalLight('#fff5e6', 2.4);
    keyLight.position.set(4, 6, 5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    const fillLight = new THREE.DirectionalLight('#93c5fd', 0.95);
    fillLight.position.set(-4, 2.5, 3);
    const rimLight = new THREE.DirectionalLight('#e2e8f0', 1.25);
    rimLight.position.set(-3, 3.2, -4.5);
    scene.add(hemi, keyLight, fillLight, rimLight);

    // Subtle ground grid
    const grid = new THREE.GridHelper(12, 24, '#2f3848', '#171c26');
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMats.forEach((gm) => {
      gm.transparent = true;
      gm.opacity = 0.55;
      gm.polygonOffset = true;
      gm.polygonOffsetFactor = -1;
      gm.polygonOffsetUnits = -1;
    });
    scene.add(grid);

    // Soft radial contact shadow plane
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 256;
    shadowCanvas.height = 256;
    const sCtx = shadowCanvas.getContext('2d')!;
    const grad = sCtx.createRadialGradient(128, 128, 12, 128, 128, 124);
    grad.addColorStop(0, 'rgba(0,0,0,0.58)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.22)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    sCtx.fillStyle = grad;
    sCtx.fillRect(0, 0, 256, 256);
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    const shadowGeo = new THREE.PlaneGeometry(3, 3);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = -0.004;
    scene.add(contactShadow);

    const root = new THREE.Group();
    scene.add(root);

    const disposables: Array<{ dispose: () => void }> = [envTarget, shadowTex, shadowGeo, shadowMat];
    const previewMeshes: THREE.Mesh[] = [];
    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    const texById = new Map<string, TextureAsset>();
    for (const t of target.textures ?? []) {
      texById.set(t.id, t);
    }

    const loadTex = (id: string | null | undefined, isColor: boolean): THREE.Texture | null => {
      if (!id) return null;
      const asset = texById.get(id);
      if (!asset?.dataUrl) return null;
      const tx = new THREE.TextureLoader().load(asset.dataUrl, () => {
        if (isSoftwareGl) requestRender();
      });
      tx.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tx.anisotropy = maxAniso;
      tx.wrapS = THREE.RepeatWrapping;
      tx.wrapT = THREE.RepeatWrapping;
      tx.flipY = false;
      disposables.push(tx);
      return tx;
    };

    const matMap = new Map<string, THREE.MeshStandardMaterial>();
    for (const m of target.materials) {
      const mat = new THREE.MeshStandardMaterial({
        color: m.color,
        roughness: m.roughness,
        metalness: m.metallic,
        emissive: m.emissive,
        emissiveIntensity: m.emissiveIntensity,
        side: m.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        map: loadTex(m.textureId, true),
        normalMap: loadTex(m.normalTextureId, false),
        roughnessMap: loadTex(m.roughnessTextureId, false),
      });
      matMap.set(m.id, mat);
      disposables.push(mat);
    }
    const fallbackMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.45,
      metalness: 0.14,
    });
    disposables.push(fallbackMat);

    const objById = new Map(target.objects.map((o) => [o.id, o]));
    const _pos = new THREE.Vector3();
    const _quat = new THREE.Quaternion();
    const _scl = new THREE.Vector3();
    const _euler = new THREE.Euler();

    const worldMat = (obj: SceneObject): THREE.Matrix4 => {
      const chain: SceneObject[] = [];
      let cur: SceneObject | undefined = obj;
      const visited = new Set<string>();
      while (cur && !visited.has(cur.id)) {
        visited.add(cur.id);
        chain.unshift(cur);
        cur = cur.parentId ? objById.get(cur.parentId) : undefined;
      }
      const m = new THREE.Matrix4();
      const stepM = new THREE.Matrix4();
      for (const o of chain) {
        _pos.set(...o.transform.position);
        _euler.set(...o.transform.rotation, 'XYZ');
        _quat.setFromEuler(_euler);
        _scl.set(...o.transform.scale);
        stepM.compose(_pos, _quat, _scl);
        m.multiply(stepM);
      }
      return m;
    };

    for (const o of target.objects) {
      if (o.kind !== 'mesh' || !o.mesh) continue;
      const evaluated = evaluateModifiers(
        { positions: o.mesh.positions, faces: o.mesh.faces, uvs: o.mesh.uvs, normals: o.mesh.normals },
        o.modifiers ?? [],
      );
      const geo = toBufferGeometry(evaluated);
      geo.computeVertexNormals();
      disposables.push(geo);
      const mat = (o.mesh.materialId && matMap.get(o.mesh.materialId)) || fallbackMat;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.applyMatrix4(worldMat(o));
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = !isSoftwareGl;
      previewMeshes.push(mesh);
      root.add(mesh);
    }

    // Center X/Z and ground bottom at Y=0
    const rawBox = new THREE.Box3().setFromObject(root);
    const orbitTarget = new THREE.Vector3(0, 0.65, 0);
    let defaultRadius = 3.2;

    if (!rawBox.isEmpty()) {
      const rawCenter = rawBox.getCenter(new THREE.Vector3());
      const rawSize = rawBox.getSize(new THREE.Vector3());
      root.position.set(-rawCenter.x, -rawBox.min.y, -rawCenter.z);

      const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.4);
      const scaleFactor = 2.6 / maxDim;
      if (maxDim > 8 || maxDim < 0.6) {
        root.scale.setScalar(scaleFactor);
        root.position.multiplyScalar(scaleFactor);
      }

      const fitted = new THREE.Box3().setFromObject(root);
      fitted.getCenter(orbitTarget);
      const fittedSize = fitted.getSize(new THREE.Vector3());
      const fittedMax = Math.max(fittedSize.x, fittedSize.y, fittedSize.z, 0.5);
      defaultRadius = (fittedMax / 2) / Math.tan((36 * Math.PI) / 360) * 2.05;
      const foot = Math.max(fittedSize.x, fittedSize.z, 0.9) * 1.45;
      contactShadow.scale.set(foot, foot, 1);

      keyLight.shadow.camera.left = -fittedMax * 2;
      keyLight.shadow.camera.right = fittedMax * 2;
      keyLight.shadow.camera.top = fittedMax * 2;
      keyLight.shadow.camera.bottom = -fittedMax * 2;
      keyLight.shadow.camera.updateProjectionMatrix();
    }

    let theta = 0.72;
    let phi = 1.18;
    let radius = defaultRadius;
    let targetTheta = theta;
    let targetPhi = phi;
    let targetRadius = radius;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    resetCamRef.current = () => {
      targetTheta = 0.72;
      targetPhi = 1.18;
      targetRadius = defaultRadius;
      requestRender();
    };

    const updateCam = () => {
      const clampedPhi = Math.max(0.14, Math.min(Math.PI - 0.12, phi));
      camera.position.set(
        orbitTarget.x + radius * Math.sin(clampedPhi) * Math.cos(theta),
        orbitTarget.y + radius * Math.cos(clampedPhi),
        orbitTarget.z + radius * Math.sin(clampedPhi) * Math.sin(theta),
      );
      camera.lookAt(orbitTarget);
    };
    updateCam();

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    };

    const applyWireAndGrid = () => {
      for (const m of previewMeshes) {
        const mat = m.material as THREE.MeshStandardMaterial;
        if (mat && mat.wireframe !== wireframeRef.current) mat.wireframe = wireframeRef.current;
      }
      grid.visible = showGridRef.current;
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        applyWireAndGrid();
        theta = THREE.MathUtils.lerp(theta, targetTheta, isSoftwareGl ? 1 : 0.16);
        phi = THREE.MathUtils.lerp(phi, targetPhi, isSoftwareGl ? 1 : 0.16);
        radius = THREE.MathUtils.lerp(radius, targetRadius, isSoftwareGl ? 1 : 0.16);
        updateCam();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    if (!isSoftwareGl) {
      let lastNow = performance.now();
      const tick = (now: number) => {
        if (disposed) return;
        const dt = Math.min(0.05, (now - lastNow) * 0.001);
        lastNow = now;
        if (autoRotateRef.current && !dragging) {
          targetTheta += dt * 0.42;
        }
        theta = THREE.MathUtils.damp(theta, targetTheta, 8, dt);
        phi = THREE.MathUtils.damp(phi, targetPhi, 8, dt);
        radius = THREE.MathUtils.damp(radius, targetRadius, 8, dt);
        applyWireAndGrid();
        updateCam();
        renderer.render(scene, camera);
        frameId = requestAnimationFrame(tick);
      };
      frameId = requestAnimationFrame(tick);
    } else {
      requestRender();
    }

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      renderer.domElement.style.cursor = 'grabbing';
      renderer.domElement.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      targetTheta -= dx * 0.009;
      targetPhi = Math.max(0.14, Math.min(Math.PI - 0.12, targetPhi - dy * 0.009));
      if (isSoftwareGl) requestRender();
    };
    const onUp = () => {
      dragging = false;
      renderer.domElement.style.cursor = 'grab';
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      targetRadius = Math.max(0.6, Math.min(24, targetRadius * (1 + e.deltaY * 0.001)));
      if (isSoftwareGl) requestRender();
    };

    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('pointercancel', onUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver(() => {
      const w = Math.max(200, host.clientWidth);
      const h = Math.max(160, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      if (isSoftwareGl) requestRender();
    });
    ro.observe(host);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      resetCamRef.current = null;
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('pointercancel', onUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
    };
  }, [target]);

  if (!target || !target.objects.length) {
    return (
      <div className="fab-3d-empty">
        <PrismIcons.Cube size={32} />
        <span>{emptyHint ?? 'Nenhuma malha 3D carregada'}</span>
      </div>
    );
  }

  return (
    <div className="fab-3d-stage">
      {contextLost ? (
        <div className="fab-3d-empty">
          <PrismIcons.Cube size={28} />
          <span>Contexto WebGL indisponível</span>
        </div>
      ) : (
        <div ref={hostRef} className="fab-3d-canvas-host" />
      )}

      {stats && (
        <div className="fab-3d-stats tabular-nums">
          <span>{stats.meshes} {stats.meshes === 1 ? 'malha' : 'malhas'}</span>
          <span aria-hidden="true">·</span>
          <span>{stats.tris.toLocaleString('pt-BR')} tris</span>
          <span aria-hidden="true">·</span>
          <span>{stats.materials} mat</span>
        </div>
      )}

      <div className="fab-3d-dock" role="toolbar" aria-label="Controles da prévia 3D">
        <button
          type="button"
          className={`fab-3d-btn${autoRotate ? ' active' : ''}`}
          title="Alternar rotação automática"
          onClick={() => setAutoRotate((v) => !v)}
        >
          <PrismIcons.Refresh size={13} />
          <span>Rotacionar</span>
        </button>
        <button
          type="button"
          className={`fab-3d-btn${wireframe ? ' active' : ''}`}
          title="Modo wireframe"
          onClick={() => setWireframe((v) => !v)}
        >
          <PrismIcons.LayoutCells size={13} />
          <span>Wireframe</span>
        </button>
        <button
          type="button"
          className={`fab-3d-btn${showGrid ? ' active' : ''}`}
          title="Mostrar grade"
          onClick={() => setShowGrid((v) => !v)}
        >
          <PrismIcons.LayoutGrid3 size={13} />
          <span>Grade</span>
        </button>
        <button
          type="button"
          className="fab-3d-btn"
          title="Resetar câmera"
          onClick={() => resetCamRef.current?.()}
        >
          <PrismIcons.Target size={13} />
          <span>Enquadrar</span>
        </button>
      </div>
    </div>
  );
}
