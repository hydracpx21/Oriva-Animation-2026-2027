import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

interface Props {
  sceneObject: THREE.Object3D;
  animations?: THREE.AnimationClip[];
  playAnimation?: boolean;
  wireframe?: boolean;
}

export function ObjaversePreview3D({
  sceneObject,
  animations = [],
  playAnimation = true,
  wireframe = false,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const clonedRef = useRef<THREE.Object3D | null>(null);
  const playRef = useRef(playAnimation);
  playRef.current = playAnimation;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const width = Math.max(160, host.clientWidth || 320);
    const height = Math.max(140, host.clientHeight || 220);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const hemi = new THREE.HemisphereLight('#d7e2ff', '#1e2433', 1.1);
    scene.add(hemi);
    const key = new THREE.DirectionalLight('#ffffff', 1.8);
    key.position.set(4, 6, 5);
    scene.add(key);
    const rim = new THREE.DirectionalLight('#8b7cff', 0.85);
    rim.position.set(-4, 3, -4);
    scene.add(rim);

    const grid = new THREE.GridHelper(6, 12, '#303b54', '#1d2436');
    grid.position.y = 0;
    scene.add(grid);

    const root = sceneObject.clone(true);
    const clonedMats: THREE.Material[] = [];
    root.traverse((n) => {
      const m = n as THREE.Mesh;
      if (!m.isMesh || !m.material) return;
      if (Array.isArray(m.material)) {
        m.material = m.material.map((mat) => {
          const copy = mat.clone();
          clonedMats.push(copy);
          return copy;
        });
      } else {
        const copy = m.material.clone();
        clonedMats.push(copy);
        m.material = copy;
      }
    });
    clonedRef.current = root;

    // Fit model cleanly on the preview grid
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
    const center = box.isEmpty() ? new THREE.Vector3(0, 0.5, 0) : box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = 2.1 / maxDim;
    root.scale.multiplyScalar(scale);
    root.position.sub(center.multiplyScalar(scale));
    const fittedBox = new THREE.Box3().setFromObject(root);
    root.position.y -= fittedBox.min.y;
    scene.add(root);

    const targetY = Math.max(0.25, (fittedBox.max.y - fittedBox.min.y) * 0.45);
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 100);
    camera.position.set(2.4, targetY + 1.15, 2.8);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, targetY, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.7;
    controls.maxDistance = 12;
    controls.update();

    let mixer: THREE.AnimationMixer | null = null;
    if (animations.length > 0) {
      mixer = new THREE.AnimationMixer(root);
      const action = mixer.clipAction(animations[0]);
      action.play();
      mixerRef.current = mixer;
    }

    const ro = new ResizeObserver(() => {
      const w = Math.max(120, host.clientWidth);
      const h = Math.max(120, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    ro.observe(host);

    const clock = new THREE.Clock();
    let raf = 0;
    const renderLoop = () => {
      raf = requestAnimationFrame(renderLoop);
      const dt = Math.min(0.05, clock.getDelta());
      if (mixer && playRef.current) mixer.update(dt);
      controls.update();
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(renderLoop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      mixerRef.current?.stopAllAction();
      mixerRef.current = null;
      clonedRef.current = null;
      clonedMats.forEach((mat) => mat.dispose());
      renderer.dispose();
      if (host.contains(renderer.domElement)) host.removeChild(renderer.domElement);
    };
  }, [sceneObject, animations]);

  useEffect(() => {
    const root = clonedRef.current;
    if (!root) return;
    root.traverse((n) => {
      const m = n as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        if (mat && 'wireframe' in mat) {
          (mat as THREE.MeshStandardMaterial).wireframe = wireframe;
        }
      }
    });
  }, [wireframe]);

  return <div ref={hostRef} className="obx-preview-canvas" />;
}
