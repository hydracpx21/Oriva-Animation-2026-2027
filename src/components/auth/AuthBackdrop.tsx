import { useEffect, useRef } from 'react';
import * as THREE from 'three';

type PanelKind = 'timeline' | 'nodes' | 'viewport';

function makePanelTexture(kind: PanelKind): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext('2d')!;
  const accent = kind === 'nodes' ? '#35d6c8' : kind === 'timeline' ? '#8b7cff' : '#dbe4ff';

  ctx.fillStyle = '#070a10';
  ctx.fillRect(0, 0, 640, 360);
  const gradient = ctx.createLinearGradient(0, 0, 640, 360);
  gradient.addColorStop(0, 'rgba(139,124,255,0.16)');
  gradient.addColorStop(1, 'rgba(53,214,200,0.055)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 640, 360);

  ctx.strokeStyle = '#263247';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 638, 358);

  ctx.fillStyle = '#0b0f17';
  ctx.fillRect(2, 2, 636, 38);
  ctx.fillStyle = accent;
  ctx.fillRect(16, 15, 8, 11);
  ctx.fillStyle = '#dce4f3';
  ctx.font = '600 17px ui-sans-serif, system-ui, sans-serif';
  const titles: Record<PanelKind, string> = {
    timeline: 'ANIMATION · TAKE 01',
    nodes: 'SHADER GRAPH · SURFACE',
    viewport: 'STUDIO VIEWPORT · CAM 01',
  };
  ctx.fillText(titles[kind], 34, 27);
  ctx.fillStyle = '#738099';
  ctx.font = '11px ui-monospace, Menlo, monospace';
  ctx.fillText('OVER STUDIO', 495, 25);

  if (kind === 'timeline') {
    ctx.strokeStyle = '#1c2534';
    for (let x = 24; x < 620; x += 34) {
      ctx.beginPath(); ctx.moveTo(x, 60); ctx.lineTo(x, 342); ctx.stroke();
    }
    ctx.fillStyle = '#7d879b';
    ctx.font = '10px ui-monospace, Menlo, monospace';
    for (let i = 0; i < 6; i++) {
      ctx.fillText(String(i * 20), 28 + i * 100, 78);
      ctx.fillStyle = '#1c2534'; ctx.fillRect(28, 86 + i * 40, 570, 1); ctx.fillStyle = '#7d879b';
    }
    const rows = [
      { y: 98, color: '#8b7cff', heights: [14, 22, 9, 18, 30, 12] },
      { y: 138, color: '#35d6c8', heights: [8, 16, 28, 14, 10, 22] },
      { y: 178, color: '#ffb545', heights: [20, 12, 8, 24, 14, 9] },
      { y: 218, color: '#8b7cff', heights: [12, 18, 10, 16, 8, 20] },
    ];
    for (const row of rows) {
      ctx.fillStyle = row.color;
      row.heights.forEach((h, i) => {
        ctx.globalAlpha = 0.75;
        ctx.fillRect(30 + i * 94, row.y + (26 - h), 54, h);
      });
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#e9eeff';
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.arc(57 + i * 94, row.y + 4, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.fillStyle = '#8b7cff';
    ctx.fillRect(326, 56, 2, 290);
  } else if (kind === 'nodes') {
    const nodes = [
      [36, 82, 150, 54, 'Color Ramp'],
      [236, 58, 154, 54, 'Noise'],
      [236, 156, 154, 54, 'Voronoi'],
      [436, 102, 156, 54, 'Principled'],
      [436, 214, 156, 54, 'Output'],
    ] as const;
    const line = (x1: number, y1: number, x2: number, y2: number) => {
      ctx.strokeStyle = '#35d6c8';
      ctx.globalAlpha = 0.65;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo(x1 + 38, y1, x2 - 38, y2, x2, y2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    line(186, 109, 236, 85);
    line(186, 109, 236, 183);
    line(390, 85, 436, 129);
    line(390, 183, 436, 129);
    line(592, 129, 592, 214);
    for (const [x, y, w, h, label] of nodes) {
      ctx.fillStyle = '#101621';
      ctx.strokeStyle = '#2b3850';
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 9);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#1a2332';
      ctx.fillRect(x + 1, y + 1, w - 2, 19);
      ctx.fillStyle = '#dce4f3';
      ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(label, x + 10, y + 15);
      ctx.fillStyle = '#35d6c8';
      ctx.beginPath(); ctx.arc(x + 8, y + 37, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + w - 8, y + 37, 3.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#6e7b91';
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.fillText('BSDF  0.42', 448, 286);
    ctx.fillText('ROUGH 0.18', 448, 302);
  } else {
    const horizon = 146;
    ctx.strokeStyle = '#202a3c';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 12; i++) {
      const x = 24 + i * 50;
      ctx.beginPath(); ctx.moveTo(x, 60); ctx.lineTo(320 + (x - 320) * 2.9, 342); ctx.stroke();
    }
    for (let i = 0; i < 9; i++) {
      const y = horizon + Math.pow(i / 8, 2) * 196;
      ctx.beginPath(); ctx.moveTo(20, y); ctx.lineTo(620, y); ctx.stroke();
    }
    ctx.strokeStyle = '#8b7cff';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(20, horizon); ctx.lineTo(620, horizon); ctx.stroke();
    ctx.strokeStyle = '#dbe4ff';
    ctx.lineWidth = 2;
    const cubeX = 320, cubeY = 152, s = 44;
    const pts = [
      [cubeX, cubeY - s], [cubeX + s, cubeY - s * 0.45], [cubeX + s, cubeY + s * 0.42],
      [cubeX, cubeY + s], [cubeX - s, cubeY + s * 0.42], [cubeX - s, cubeY - s * 0.45],
    ];
    ctx.beginPath();
    pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.stroke();
    ctx.strokeStyle = '#8b7cff';
    ctx.beginPath(); ctx.moveTo(cubeX, cubeY - s); ctx.lineTo(cubeX, cubeY + s); ctx.stroke();
    ctx.strokeStyle = '#35d6c8';
    ctx.beginPath(); ctx.moveTo(cubeX, cubeY); ctx.lineTo(cubeX + 86, cubeY - 24); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cubeX, cubeY); ctx.lineTo(cubeX - 64, cubeY + 12); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cubeX, cubeY); ctx.lineTo(cubeX, cubeY - 74); ctx.stroke();
    ctx.fillStyle = '#7d879b';
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.fillText('PERSPECTIVE  28mm  f/2.8  1/48  ISO 100', 24, 328);
    ctx.fillStyle = '#35d6c8';
    ctx.fillText('FRAME 084 · 30 FPS', 490, 328);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function disposeScene(root: THREE.Object3D) {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(material)) {
      material.forEach((m) => {
        const map = (m as THREE.MeshBasicMaterial).map;
        map?.dispose();
        m.dispose();
      });
    } else if (material) {
      const map = (material as THREE.MeshBasicMaterial).map;
      map?.dispose();
      material.dispose();
    }
  });
}

export function AuthBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch {
      canvas.style.display = 'none';
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x05070d);
    scene.fog = new THREE.FogExp2(0x05070d, 0.045);
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 120);
    camera.position.set(5.4, 3.1, 8.6);
    camera.lookAt(0, 1.5, 0);

    const world = new THREE.Group();
    scene.add(world);

    const ambient = new THREE.HemisphereLight(0x6f7fff, 0x05070d, 1.4);
    scene.add(ambient);
    const key = new THREE.SpotLight(0x8b7cff, 320, 34, Math.PI / 4.6, 0.72, 1.4);
    key.position.set(4.6, 8, 5.2);
    key.target.position.set(0, 1.8, 0);
    scene.add(key, key.target);
    const rim = new THREE.SpotLight(0x35d6c8, 240, 30, Math.PI / 3.6, 0.78, 1.3);
    rim.position.set(-5.4, 3.4, -4.2);
    rim.target.position.set(0, 1.8, 0);
    scene.add(rim, rim.target);
    const fill = new THREE.PointLight(0x6d78ff, 80, 22, 2);
    fill.position.set(0, 2.2, 4.6);
    scene.add(fill);

    const floorMaterial = new THREE.MeshStandardMaterial({ color: 0x080b12, roughness: 0.76, metalness: 0.32 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), floorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    world.add(floor);

    const grid = new THREE.GridHelper(34, 34, 0x2a3550, 0x151b26);
    const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMaterials.forEach((material) => {
      material.transparent = true;
      material.opacity = 0.44;
    });
    world.add(grid);

    const knotMaterial = new THREE.MeshStandardMaterial({
      color: 0x2a3560, metalness: 0.58, roughness: 0.24,
      emissive: 0x2c2074, emissiveIntensity: 0.95,
    });
    const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.98, 0.27, 200, 28), knotMaterial);
    knot.position.y = 2.4;
    world.add(knot);

    const shell = new THREE.Mesh(
      new THREE.IcosahedronGeometry(2.22, 2),
      new THREE.MeshBasicMaterial({
        color: 0x35d6c8, wireframe: true, transparent: true, opacity: 0.11,
        depthWrite: false, blending: THREE.AdditiveBlending,
      }),
    );
    shell.position.y = 2.4;
    world.add(shell);

    const ringMaterial = new THREE.MeshBasicMaterial({
      color: 0x8b7cff, transparent: true, opacity: 0.38,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const rings = [1.95, 2.75, 3.45].map((radius, index) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.009 + index * 0.003, 8, 140), ringMaterial.clone());
      ring.position.y = 2.55;
      ring.rotation.x = Math.PI / 2 + index * 0.22;
      ring.rotation.y = index * 0.5;
      world.add(ring);
      return ring;
    });

    const panelKinds: PanelKind[] = ['timeline', 'nodes', 'viewport'];
    const panelMaterials: THREE.MeshBasicMaterial[] = [];
    const panels: THREE.Group[] = [];
    const panelConfig = [
      { pos: [-4.15, 2.75, -1.0], rot: 0.42, scale: 1.04 },
      { pos: [4.2, 3.15, -2.05], rot: -0.46, scale: 1.1 },
      { pos: [0.25, 4.55, -5.1], rot: -0.06, scale: 1.5 },
    ];
    panelConfig.forEach((config, index) => {
      const texture = makePanelTexture(panelKinds[index]);
      const material = new THREE.MeshBasicMaterial({
        map: texture, transparent: true, opacity: index === 2 ? 0.72 : 0.92,
        side: THREE.DoubleSide, toneMapped: false, depthWrite: false,
      });
      panelMaterials.push(material);
      const panel = new THREE.Group();
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.8), material);
      panel.add(plane);
      const frame = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.PlaneGeometry(3.2, 1.8)),
        new THREE.LineBasicMaterial({ color: 0x33415c, transparent: true, opacity: 0.85 }),
      );
      frame.position.z = 0.002;
      panel.add(frame);
      panel.position.set(config.pos[0], config.pos[1], config.pos[2]);
      panel.rotation.y = config.rot;
      panel.scale.setScalar(config.scale);
      world.add(panel);
      panels.push(panel);
    });

    const pillars = new THREE.Group();
    const pillarMaterial = new THREE.MeshBasicMaterial({
      color: 0x8b7cff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending,
    });
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.018, 2.1 + (i % 3) * 0.4, 0.018), pillarMaterial);
      pillar.position.set(Math.cos(angle) * 5.2, 1.05, Math.sin(angle) * 5.2);
      pillars.add(pillar);
    }
    world.add(pillars);

    const coneMaterial = new THREE.MeshBasicMaterial({
      color: 0x8b7cff, transparent: true, opacity: 0.028,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const beamA = new THREE.Mesh(new THREE.ConeGeometry(0.9, 7.6, 32, 1, true), coneMaterial);
    beamA.position.set(3.5, 5.2, 2.5);
    beamA.rotation.z = -0.18;
    world.add(beamA);
    const beamB = new THREE.Mesh(new THREE.ConeGeometry(0.7, 6.4, 32, 1, true), coneMaterial.clone());
    (beamB.material as THREE.MeshBasicMaterial).color.set(0x35d6c8);
    (beamB.material as THREE.MeshBasicMaterial).opacity = 0.022;
    beamB.position.set(-4.1, 4.8, 1.2);
    beamB.rotation.z = 0.2;
    world.add(beamB);

    const particleCount = reduced ? 180 : 620;
    const particlePositions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      particlePositions[i * 3] = (Math.random() - 0.5) * 16;
      particlePositions[i * 3 + 1] = Math.random() * 7;
      particlePositions[i * 3 + 2] = (Math.random() - 0.5) * 14;
    }
    const particleGeometry = new THREE.BufferGeometry();
    particleGeometry.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
    const particles = new THREE.Points(
      particleGeometry,
      new THREE.PointsMaterial({
        color: 0x9aa8c7, size: 0.018, transparent: true, opacity: 0.65,
        blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
      }),
    );
    world.add(particles);

    const pointer = { x: 0, y: 0 };
    const onPointer = (event: PointerEvent) => {
      pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
      pointer.y = (event.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener('pointermove', onPointer, { passive: true });

    const resize = () => {
      const width = canvas.clientWidth || window.innerWidth;
      const height = canvas.clientHeight || window.innerHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const started = performance.now();
    let raf = 0;
    const animate = (now: number) => {
      raf = requestAnimationFrame(animate);
      if (document.hidden) return;
      const t = (now - started) / 1000;
      const motion = reduced ? 0.12 : 1;
      knot.rotation.y = t * 0.22 * motion;
      knot.rotation.x = Math.sin(t * 0.36) * 0.16 * motion;
      knot.rotation.z = Math.cos(t * 0.24) * 0.08 * motion;
      shell.rotation.y = -t * 0.12 * motion;
      shell.rotation.x = t * 0.05 * motion;
      rings.forEach((ring, index) => {
        ring.rotation.z = t * (0.12 + index * 0.04) * motion;
        ring.rotation.y = index * 0.7 + t * 0.09 * motion;
      });
      panels.forEach((panel, index) => {
        panel.position.y = panelConfig[index].pos[1] + Math.sin(t * 0.55 + index * 1.3) * 0.07 * motion;
        panel.rotation.z = Math.sin(t * 0.35 + index) * 0.012 * motion;
      });
      particles.rotation.y = t * 0.012 * motion;
      pillars.children.forEach((pillar, index) => {
        const material = (pillar as THREE.Mesh).material as THREE.MeshBasicMaterial;
        material.opacity = 0.34 + Math.sin(t * 1.1 + index * 0.8) * 0.2;
      });
      camera.position.x = 5.4 + Math.sin(t * 0.15) * 0.42 * motion + pointer.x * 0.28;
      camera.position.y = 3.1 + Math.cos(t * 0.2) * 0.16 * motion - pointer.y * 0.2;
      camera.position.z = 8.6 + Math.cos(t * 0.11) * 0.22 * motion;
      camera.lookAt(0.1 + pointer.x * 0.12, 1.9 - pointer.y * 0.08, 0);
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener('pointermove', onPointer);
      disposeScene(scene);
      renderer.dispose();
    };
  }, []);

  return <canvas ref={canvasRef} className="auth-backdrop-canvas" aria-hidden="true" />;
}
