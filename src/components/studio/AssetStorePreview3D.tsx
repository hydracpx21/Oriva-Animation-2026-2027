import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { PrismIcons } from '../ui/PrismIcons';
import type { MaterialData, SceneObject } from '../../types';
import { toBufferGeometry } from '../../engine/geometry/meshData';
import { evaluateModifiers } from '../../engine/modifiers/modifiers';
import {
  buildEquirectangularEnvDataUrl,
  buildPbrMapsFromPack,
  buildWavBlobFromAudioSpec,
  type FabListingSummary,
  type PrismNativeStoreItem,
} from '../../engine/store/fabStoreClient';

export type PreviewTarget =
  | { kind: 'prism'; item: PrismNativeStoreItem }
  | { kind: 'imported'; objects: SceneObject[]; materials: MaterialData[]; name: string }
  | { kind: 'fab'; item: FabListingSummary }
  | { kind: 'staged'; files: File[]; name: string };

interface Props {
  target: PreviewTarget | null;
}

export function AssetStorePreview3D({ target }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [contextLost, setContextLost] = useState(false);
  const [galleryIdx, setGalleryIdx] = useState(0);
  const [brokenImages, setBrokenImages] = useState<Set<string>>(() => new Set());
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;
  const wireframeRef = useRef(wireframe);
  wireframeRef.current = wireframe;

  const isAudioTarget = target?.kind === 'prism' && target.item.kind === 'audio';
  const is2DTarget = target?.kind === 'prism' && target.item.kind === 'sprite2d';
  const isFabMediaOnly = target?.kind === 'fab';

  useEffect(() => {
    setGalleryIdx(0);
    setAudioPlaying(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }, [target]);

  useEffect(() => {
    if (!isAudioTarget || target?.kind !== 'prism' || !target.item.audioSpec) {
      setAudioUrl(null);
      return;
    }
    const blob = buildWavBlobFromAudioSpec(target.item.audioSpec);
    const url = URL.createObjectURL(blob);
    setAudioUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [isAudioTarget, target]);

  const fabImages = useMemo(() => {
    if (target?.kind !== 'fab') return [];
    const list = target.item.previewImages.length
      ? target.item.previewImages
      : target.item.thumbnailUrl
        ? [target.item.thumbnailUrl]
        : [];
    return list.filter((u) => !brokenImages.has(u));
  }, [target, brokenImages]);

  useEffect(() => {
    if (isAudioTarget || is2DTarget || isFabMediaOnly || !target) return;
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setContextLost(true);
      return;
    }
    setContextLost(false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(220, host.clientWidth || 320);
    const height = Math.max(180, host.clientHeight || 220);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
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
    scene.background = new THREE.Color('#0c1018');

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.02, 200);

    // Three-point Studio Lighting
    const hemi = new THREE.HemisphereLight('#dbeafe', '#1e293b', 0.85);
    const keyLight = new THREE.DirectionalLight('#fff7ed', 2.2);
    keyLight.position.set(3.2, 4.4, 3.6);
    keyLight.castShadow = true;
    const fillLight = new THREE.DirectionalLight('#93c5fd', 0.95);
    fillLight.position.set(-3.4, 2.0, 2.4);
    const rimLight = new THREE.DirectionalLight('#a78bfa', 1.35);
    rimLight.position.set(-2.4, 2.8, -3.5);
    scene.add(hemi, keyLight, fillLight, rimLight);

    const grid = new THREE.GridHelper(6, 12, '#334155', '#1b2232');
    grid.visible = showGrid;
    scene.add(grid);

    const root = new THREE.Group();
    scene.add(root);

    const disposables: Array<{ dispose: () => void }> = [];
    const previewMeshes: THREE.Mesh[] = [];
    let animPivot: THREE.Object3D | null = null;
    let isEnvMode = false;

    const buildFromObjects = (objects: SceneObject[], materials: MaterialData[]) => {
      const matMap = new Map<string, THREE.MeshStandardMaterial>();
      for (const m of materials) {
        const mat = new THREE.MeshStandardMaterial({
          color: m.color,
          roughness: m.roughness,
          metalness: m.metallic,
          emissive: m.emissive,
          emissiveIntensity: m.emissiveIntensity,
          side: m.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        });
        matMap.set(m.id, mat);
        disposables.push(mat);
      }
      const fallbackMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.45, metalness: 0.12 });
      disposables.push(fallbackMat);

      const objById = new Map(objects.map((o) => [o.id, o]));
      const worldMat = (obj: SceneObject): THREE.Matrix4 => {
        const chain: SceneObject[] = [];
        let cur: SceneObject | undefined = obj;
        while (cur) {
          chain.unshift(cur);
          cur = cur.parentId ? objById.get(cur.parentId) : undefined;
        }
        const m = new THREE.Matrix4();
        for (const o of chain) {
          m.multiply(
            new THREE.Matrix4().compose(
              new THREE.Vector3(...o.transform.position),
              new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.transform.rotation, 'XYZ')),
              new THREE.Vector3(...o.transform.scale),
            ),
          );
        }
        return m;
      };

      for (const o of objects) {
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
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        previewMeshes.push(mesh);
        root.add(mesh);
      }
    };

    if (target.kind === 'imported' && target.objects.length) {
      buildFromObjects(target.objects, target.materials);
    } else if (target.kind === 'prism') {
      const pItem = target.item;
      if ((pItem.kind === 'model' || pItem.kind === 'character' || pItem.kind === 'animation') && pItem.assetItem) {
        buildFromObjects(pItem.assetItem.objects, pItem.assetItem.materials);
        if (pItem.kind === 'animation') {
          animPivot = root;
        }
      } else if ((pItem.kind === 'pbr_texture' || pItem.kind === 'material') && pItem.pbrPack) {
        const maps = buildPbrMapsFromPack(pItem.pbrPack, 512);
        const texLoader = new THREE.TextureLoader();
        const albedoTex = texLoader.load(maps.albedoUrl);
        albedoTex.colorSpace = THREE.SRGBColorSpace;
        const normalTex = texLoader.load(maps.normalUrl);
        const roughTex = texLoader.load(maps.roughnessUrl);
        disposables.push(albedoTex, normalTex, roughTex);

        const sphereGeo = new THREE.SphereGeometry(0.85, 48, 32);
        const mat = new THREE.MeshStandardMaterial({
          map: albedoTex,
          normalMap: normalTex,
          roughnessMap: roughTex,
          roughness: pItem.pbrPack.roughness,
          metalness: pItem.pbrPack.metallic,
          emissive: pItem.pbrPack.emissive,
          emissiveIntensity: pItem.pbrPack.emissiveIntensity,
        });
        disposables.push(sphereGeo, mat);
        const sphere = new THREE.Mesh(sphereGeo, mat);
        sphere.position.y = 0.9;
        previewMeshes.push(sphere);
        root.add(sphere);
      } else if (pItem.kind === 'environment' && pItem.envSpec) {
        isEnvMode = true;
        const envUrl = buildEquirectangularEnvDataUrl(pItem.envSpec, 1024, 512);
        const envTex = new THREE.TextureLoader().load(envUrl);
        envTex.colorSpace = THREE.SRGBColorSpace;
        envTex.mapping = THREE.EquirectangularReflectionMapping;
        scene.environment = envTex;
        scene.background = envTex;
        disposables.push(envTex);

        const orbGeo = new THREE.SphereGeometry(0.7, 40, 28);
        const orbMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.06, metalness: 0.98 });
        disposables.push(orbGeo, orbMat);
        const orb = new THREE.Mesh(orbGeo, orbMat);
        orb.position.y = 0.85;
        previewMeshes.push(orb);
        root.add(orb);
        grid.visible = false;
      }
    } else if (target.kind === 'staged') {
      const geo = new THREE.OctahedronGeometry(0.75, 1);
      const mat = new THREE.MeshStandardMaterial({ color: '#8b7cff', roughness: 0.3, metalness: 0.4 });
      disposables.push(geo, mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = 0.85;
      previewMeshes.push(mesh);
      root.add(mesh);
    }

    // Frame camera via Box3
    const box = new THREE.Box3().setFromObject(root);
    const orbitTarget = new THREE.Vector3(0, 0.65, 0);
    let radius = 2.6;
    if (!box.isEmpty()) {
      box.getCenter(orbitTarget);
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z, 0.4);
      radius = (maxDim / 2) / Math.tan((38 * Math.PI) / 360) * 1.85;
    }

    let theta = 0.65;
    let phi = 1.15;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const updateCam = () => {
      const clampedPhi = Math.max(0.18, Math.min(Math.PI - 0.12, phi));
      camera.position.set(
        orbitTarget.x + radius * Math.sin(clampedPhi) * Math.cos(theta),
        orbitTarget.y + radius * Math.cos(clampedPhi),
        orbitTarget.z + radius * Math.sin(clampedPhi) * Math.sin(theta),
      );
      camera.lookAt(orbitTarget);
    };
    updateCam();

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      renderer.domElement.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      theta -= dx * 0.01;
      phi -= dy * 0.01;
      updateCam();
    };
    const onUp = () => {
      dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      radius = Math.max(0.45, Math.min(18, radius * (1 + e.deltaY * 0.001)));
      updateCam();
    };

    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver(() => {
      const w = Math.max(200, host.clientWidth);
      const h = Math.max(160, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    ro.observe(host);

    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const dt = (now - t0) * 0.001;
      if (autoRotateRef.current && !dragging) {
        theta += isEnvMode ? 0.004 : 0.007;
        updateCam();
      }
      if (animPivot) {
        animPivot.position.y = Math.abs(Math.sin(dt * 4.5)) * 0.06;
        animPivot.rotation.z = Math.sin(dt * 4.5) * 0.04;
      }
      for (const m of previewMeshes) {
        const mat = m.material as THREE.MeshStandardMaterial;
        if (mat && mat.wireframe !== wireframeRef.current) {
          mat.wireframe = wireframeRef.current;
        }
      }
      grid.visible = !isEnvMode && showGrid;
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
    };
  }, [target, isAudioTarget, is2DTarget, isFabMediaOnly, showGrid]);

  if (!target) {
    return (
      <div className="pas-preview-empty">
        <PrismIcons.Cube size={28} style={{ opacity: 0.4 }} />
        <span>Selecione um asset para pré-visualização 3D</span>
      </div>
    );
  }

  if (isAudioTarget && target.kind === 'prism') {
    const spec = target.item.audioSpec!;
    return (
      <div className="pas-preview-stage pas-preview-audio">
        <div className="pas-audio-wave" aria-hidden="true">
          {Array.from({ length: 28 }).map((_, idx) => {
            const h = 18 + Math.abs(Math.sin((idx + 1) * 0.72)) * 54;
            return (
              <span
                key={idx}
                className={audioPlaying ? 'playing' : ''}
                style={{ height: `${h}%`, animationDelay: `${(idx % 7) * 70}ms` }}
              />
            );
          })}
        </div>
        <div className="pas-audio-controls">
          <button
            type="button"
            className="btn small primary"
            onClick={() => {
              const el = audioRef.current;
              if (!el) return;
              if (audioPlaying) {
                el.pause();
                setAudioPlaying(false);
              } else {
                void el.play().then(() => setAudioPlaying(true)).catch(() => {});
              }
            }}
          >
            {audioPlaying ? <PrismIcons.Pause size={12} /> : <PrismIcons.Play size={12} />}
            <span>{audioPlaying ? 'Pausar Áudio' : 'Ouvir Prévia'}</span>
          </button>
          <span className="muted mono" style={{ fontSize: 11 }}>
            {spec.durationSec.toFixed(2)}s · WAV
          </span>
        </div>
        {audioUrl && (
          <audio
            ref={audioRef}
            src={audioUrl}
            onEnded={() => setAudioPlaying(false)}
          />
        )}
      </div>
    );
  }

  if (is2DTarget && target.kind === 'prism') {
    return (
      <div className="pas-preview-stage pas-preview-2d">
        {target.item.thumbnailDataUrl ? (
          <img src={target.item.thumbnailDataUrl} alt={target.item.title} />
        ) : (
          <PrismIcons.Picture size={36} />
        )}
      </div>
    );
  }

  if (isFabMediaOnly && target.kind === 'fab') {
    const activeImg = fabImages[galleryIdx] ?? null;
    return (
      <div className="pas-preview-stage pas-preview-fab">
        {activeImg ? (
          <img
            src={activeImg}
            alt={target.item.title}
            referrerPolicy="no-referrer"
            onError={() => {
              setBrokenImages((prev) => {
                const next = new Set(prev);
                next.add(activeImg);
                return next;
              });
            }}
          />
        ) : (
          <div className="pas-preview-fallback">
            <PrismIcons.Cube size={32} style={{ opacity: 0.45 }} />
            <span>{target.item.categoryName}</span>
          </div>
        )}
        {fabImages.length > 1 && (
          <div className="pas-gallery-dots">
            {fabImages.map((img, i) => (
              <button
                key={img}
                type="button"
                className={`pas-gallery-dot${i === galleryIdx ? ' active' : ''}`}
                aria-label={`Imagem ${i + 1}`}
                onClick={() => setGalleryIdx(i)}
              />
            ))}
          </div>
        )}
        <div className="pas-preview-overlay-top">
          {target.item.has3DPreview && (
            <span className="pas-overlay-chip">3D Interativo na Fab</span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="pas-preview-stage">
      {contextLost ? (
        <div className="pas-preview-fallback">
          <PrismIcons.Cube size={28} style={{ opacity: 0.45 }} />
          <span>Contexto WebGL indisponível no momento</span>
        </div>
      ) : (
        <div ref={hostRef} className="pas-preview-canvas-host" />
      )}
      <div className="pas-preview-toolbar">
        <button
          type="button"
          className={`pas-vp-btn${autoRotate ? ' active' : ''}`}
          title="Rotação automática"
          onClick={() => setAutoRotate((v) => !v)}
        >
          <PrismIcons.Refresh size={11} />
        </button>
        <button
          type="button"
          className={`pas-vp-btn${wireframe ? ' active' : ''}`}
          title="Modo arame (Wireframe)"
          onClick={() => setWireframe((v) => !v)}
        >
          <PrismIcons.LayoutCells size={11} />
        </button>
        <button
          type="button"
          className={`pas-vp-btn${showGrid ? ' active' : ''}`}
          title="Grade do chão"
          onClick={() => setShowGrid((v) => !v)}
        >
          <PrismIcons.LayoutGrid3 size={11} />
        </button>
      </div>
    </div>
  );
}
