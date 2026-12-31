import * as THREE from 'three';

export interface BakeSkyboxOptions {
  /** Reuse an active WebGLRenderer when available to avoid creating extra WebGL contexts. */
  renderer?: THREE.WebGLRenderer | null;
  /** Cube map face resolution (power of two). Default: 512. */
  cubeSize?: number;
  /** Output equirectangular width. Default: 1024 (height = width / 2). */
  width?: number;
  /** Fallback sky zenith color behind open environment gaps. */
  skyTopColor?: string;
  /** Fallback sky horizon/ground color behind open environment gaps. */
  skyBottomColor?: string;
  /** Output JPEG quality (0.1..1). Default: 0.88. */
  quality?: number;
  /** Light intensity multiplier applied when baking lit PBR environments. Default: 1. */
  intensity?: number;
}

export interface BakedSkyboxResult {
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Ensures all image-backed textures on a parsed 3D model finish decoding
 * before the cubemap capture runs (important for GLB/GLTF/FBX embedded data).
 */
export async function waitForModelTextures(root: THREE.Object3D, timeoutMs = 4000): Promise<void> {
  const seen = new Set<THREE.Texture>();
  const pending: Promise<void>[] = [];

  const collect = (tex: unknown) => {
    if (!(tex instanceof THREE.Texture) || seen.has(tex)) return;
    seen.add(tex);
    const img = tex.image as HTMLImageElement | ImageBitmap | HTMLCanvasElement | undefined;
    if (!img) return;
    if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) {
      if (!img.complete) {
        pending.push(
          new Promise<void>((resolve) => {
            const done = () => resolve();
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
          }),
        );
      } else if (typeof img.decode === 'function') {
        pending.push(img.decode().catch(() => undefined));
      }
    }
    tex.needsUpdate = true;
  };

  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const m = mat as unknown as Record<string, unknown>;
      for (const key of [
        'map',
        'emissiveMap',
        'normalMap',
        'roughnessMap',
        'metalnessMap',
        'aoMap',
        'alphaMap',
        'bumpMap',
        'lightMap',
      ]) {
        collect(m[key]);
      }
    }
  });

  if (!pending.length) return;
  await Promise.race([
    Promise.all(pending),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

function buildSkyBackdropDome(radius: number, topHex: string, bottomHex: string): THREE.Mesh {
  const topColor = new THREE.Color(topHex);
  const bottomColor = new THREE.Color(bottomHex);
  const horizonColor = topColor.clone().lerp(bottomColor, 0.45).multiplyScalar(1.1);
  const geo = new THREE.SphereGeometry(radius, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: topColor },
      uHorizon: { value: horizonColor },
      uBottom: { value: bottomColor },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uBottom;
      varying vec3 vWorldDir;
      void main() {
        float y = clamp(vWorldDir.y, -1.0, 1.0);
        vec3 col = y >= 0.0
          ? mix(uHorizon, uTop, pow(y, 0.65))
          : mix(uHorizon, uBottom, pow(-y, 0.75));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const dome = new THREE.Mesh(geo, mat);
  dome.renderOrder = -2000;
  return dome;
}

function createStudioBakeEnv(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  envScene.add(buildSkyBackdropDome(40, '#2d3f5e', '#1e222b'));
  const softLight1 = new THREE.Mesh(
    new THREE.PlaneGeometry(18, 12),
    new THREE.MeshBasicMaterial({ color: '#fff8ec', side: THREE.DoubleSide }),
  );
  softLight1.position.set(16, 18, 14);
  softLight1.lookAt(0, 0, 0);
  envScene.add(softLight1);

  const softLight2 = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 10),
    new THREE.MeshBasicMaterial({ color: '#9ab9ff', side: THREE.DoubleSide }),
  );
  softLight2.position.set(-18, 12, -12);
  softLight2.lookAt(0, 0, 0);
  envScene.add(softLight2);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const target = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  envScene.traverse((n) => {
    const m = n as THREE.Mesh;
    if (m.isMesh) {
      m.geometry?.dispose();
      const mat = m.material;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    }
  });
  return target;
}

function clampSkyboxTextureIfNonTiling(tex: unknown, forceSrgb = false) {
  if (!(tex instanceof THREE.Texture)) return;
  if (forceSrgb) tex.colorSpace = THREE.SRGBColorSpace;
  const rx = Math.abs(tex.repeat?.x ?? 1);
  const ry = Math.abs(tex.repeat?.y ?? 1);
  if (rx <= 1.001 && ry <= 1.001) {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.needsUpdate = true;
}

const SKYBOX_NAME_RE = /sky|skybox|skydome|dome|atmosphere|panorama|cubemap|horizon|backdrop|env/i;

function detectEnclosingSkyboxShell(model: THREE.Object3D, center: THREE.Vector3, isFlatEnvironment: boolean): boolean {
  if (isFlatEnvironment) return false;
  let meshCount = 0;
  let totalVerts = 0;
  let inwardDotSum = 0;
  let inwardWeight = 0;
  let unlitOrEmissiveCount = 0;
  let boxLikeWithTexture = 0;
  let hasSkyName = false;
  const posTmp = new THREE.Vector3();
  const normTmp = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  model.traverse((n) => {
    if (SKYBOX_NAME_RE.test(n.name || '')) hasSkyName = true;
    const mesh = n as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    meshCount++;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let meshHasMapOrEmissive = false;
    for (const m of mats) {
      if (!m) continue;
      if (SKYBOX_NAME_RE.test(m.name || '')) hasSkyName = true;
      const std = m as THREE.MeshStandardMaterial;
      if (m instanceof THREE.MeshBasicMaterial || Boolean(std.emissiveMap) || m.side === THREE.BackSide) {
        unlitOrEmissiveCount++;
      }
      if (std.map || std.emissiveMap) meshHasMapOrEmissive = true;
    }

    const posAttr = mesh.geometry.getAttribute('position');
    if (!posAttr) return;
    const normAttr = mesh.geometry.getAttribute('normal');
    totalVerts += posAttr.count;
    if (meshHasMapOrEmissive && posAttr.count <= 48) {
      boxLikeWithTexture++;
    }
    if (normAttr) {
      normalMat.getNormalMatrix(mesh.matrixWorld);
      const step = Math.max(1, Math.floor(posAttr.count / 96));
      for (let i = 0; i < posAttr.count; i += step) {
        posTmp.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld).sub(center);
        normTmp.fromBufferAttribute(normAttr, i).applyMatrix3(normalMat).normalize();
        const dist = posTmp.length();
        if (dist > 1e-4) {
          inwardDotSum += normTmp.dot(posTmp) / dist;
          inwardWeight++;
        }
      }
    }
  });

  if (meshCount === 0) return false;
  const avgInward = inwardWeight > 0 ? inwardDotSum / inwardWeight : 0;
  // Inward-facing dome/cube, explicit sky-named mesh, unlit skybox, or low-poly textured box shell (<= 6 faces)
  return (
    avgInward < -0.25 ||
    (boxLikeWithTexture > 0 && boxLikeWithTexture === meshCount && totalVerts <= 144) ||
    (hasSkyName && totalVerts <= 4096) ||
    unlitOrEmissiveCount === meshCount
  );
}

function toUnlitSkyboxMaterial(src: THREE.Material | undefined, hasVertexColors: boolean, intensity: number): THREE.MeshBasicMaterial {
  const std = src as THREE.MeshStandardMaterial | undefined;
  const chosenMap = std?.map ?? std?.emissiveMap ?? null;
  let baseColor = new THREE.Color('#ffffff');
  if (std?.emissiveMap && !std?.map) {
    const em = std.emissive && std.emissive.getHex() !== 0 ? std.emissive : null;
    baseColor = em ? em.clone() : new THREE.Color('#ffffff');
  } else if (std?.color) {
    baseColor = (std.color.getHex() === 0 && std?.emissive && std.emissive.getHex() !== 0)
      ? std.emissive.clone()
      : std.color.clone();
  }
  const hasAlphaMap = Boolean(std?.alphaMap);
  const isTransparent = Boolean(std?.transparent || hasAlphaMap || (std?.opacity !== undefined && std.opacity < 0.999));
  const basic = new THREE.MeshBasicMaterial({
    color: baseColor.multiplyScalar(Math.max(0.05, intensity)),
    map: chosenMap,
    alphaMap: std?.alphaMap ?? null,
    alphaTest: std?.alphaTest ?? 0,
    side: THREE.DoubleSide,
    depthWrite: !isTransparent,
    depthTest: true,
    fog: false,
    toneMapped: false,
    vertexColors: hasVertexColors,
    transparent: isTransparent,
    opacity: std?.opacity ?? 1,
  });
  clampSkyboxTextureIfNonTiling(basic.map, true);
  clampSkyboxTextureIfNonTiling(basic.alphaMap, false);
  basic.needsUpdate = true;
  return basic;
}

function cloneMaterialPreservingMaps(src: THREE.Material, hasVertexColors: boolean): THREE.Material {
  const cloned = src.clone();
  cloned.side = THREE.DoubleSide;
  if ('vertexColors' in cloned && hasVertexColors) {
    (cloned as THREE.MeshStandardMaterial).vertexColors = true;
  }
  const std = cloned as THREE.MeshStandardMaterial;
  clampSkyboxTextureIfNonTiling(std.map, true);
  clampSkyboxTextureIfNonTiling(std.emissiveMap, true);
  clampSkyboxTextureIfNonTiling(std.alphaMap, false);
  clampSkyboxTextureIfNonTiling(std.normalMap, false);
  clampSkyboxTextureIfNonTiling(std.roughnessMap, false);
  clampSkyboxTextureIfNonTiling(std.metalnessMap, false);
  clampSkyboxTextureIfNonTiling(std.aoMap, false);
  clampSkyboxTextureIfNonTiling(std.bumpMap, false);
  clampSkyboxTextureIfNonTiling(std.lightMap, true);
  if (cloned.transparent || Boolean(std.alphaMap)) {
    cloned.depthWrite = false;
  }
  cloned.needsUpdate = true;
  return cloned;
}

/**
 * Converts any 3D environment model (dome, room, city, cave, terrain, skybox GLB/OBJ/FBX/etc.)
 * into a seamless 360° equirectangular panorama image preserving real PBR materials,
 * textures, vertex colors, emissive maps, and calibrated lighting.
 */
export async function bakeModelToEquirectangular360(
  sourceModel: THREE.Object3D,
  opts: BakeSkyboxOptions = {},
): Promise<BakedSkyboxResult> {
  const reqCubeSize = opts.cubeSize ?? 768;
  const reqWidth = opts.width ?? 1536;
  const quality = opts.quality ?? 0.93;
  const intensity = Math.max(0.1, opts.intensity ?? 1);

  let ownedRenderer: THREE.WebGLRenderer | null = null;
  const renderer = opts.renderer ?? (() => {
    const canvas = document.createElement('canvas');
    const r = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    r.setPixelRatio(1);
    r.setSize(reqWidth, Math.max(256, Math.round(reqWidth / 2)), false);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05 * intensity;
    ownedRenderer = r;
    return r;
  })();

  const maxCube = Math.max(256, Math.min(2048, renderer.capabilities?.maxCubemapSize || 1024));
  const maxTex = Math.max(512, Math.min(4096, renderer.capabilities?.maxTextureSize || 2048));
  const cubeSize = Math.min(reqCubeSize, maxCube);
  const width = Math.min(reqWidth, maxTex);
  const height = Math.max(256, Math.round(width / 2));

  // Save active renderer state so we never disrupt Editor or Runtime viewport
  const prevTarget = renderer.getRenderTarget();
  const prevViewport = new THREE.Vector4();
  renderer.getViewport(prevViewport);
  const prevScissor = new THREE.Vector4();
  renderer.getScissor(prevScissor);
  const prevScissorTest = renderer.getScissorTest();
  const prevToneMapping = renderer.toneMapping;
  const prevExposure = renderer.toneMappingExposure;
  const prevColorSpace = renderer.outputColorSpace;

  const bakeScene = new THREE.Scene();
  const clonedMaterials: THREE.Material[] = [];
  let hasEmbeddedLights = false;
  let hasLitMaterials = false;
  let hasMetals = false;

  const model = sourceModel.clone(true);
  await waitForModelTextures(model);

  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  if (box.isEmpty()) {
    size.set(10, 10, 10);
  } else {
    box.getCenter(center);
    box.getSize(size);
  }

  const isFlatEnvironment = size.y / Math.max(size.x, size.z, 0.001) < 0.28;
  const isSkyboxShell = detectEnclosingSkyboxShell(model, center, isFlatEnvironment);

  model.traverse((n) => {
    if ((n as THREE.Light).isLight) {
      hasEmbeddedLights = true;
    }
    const mesh = n as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    const hasVC = Boolean(mesh.geometry?.getAttribute('color'));
    const srcMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const nextMats = srcMats.map((m) => {
      if (isSkyboxShell) {
        const unlit = toUnlitSkyboxMaterial(m, hasVC, 1);
        clonedMaterials.push(unlit);
        return unlit;
      }
      if (!m) {
        const fallback = new THREE.MeshStandardMaterial({
          color: '#cfd6e3',
          roughness: 0.75,
          metalness: 0.05,
          side: THREE.DoubleSide,
          vertexColors: hasVC,
        });
        hasLitMaterials = true;
        clonedMaterials.push(fallback);
        return fallback;
      }
      if (
        m instanceof THREE.MeshStandardMaterial ||
        m instanceof THREE.MeshPhysicalMaterial ||
        m instanceof THREE.MeshPhongMaterial ||
        m instanceof THREE.MeshLambertMaterial ||
        m instanceof THREE.MeshToonMaterial
      ) {
        hasLitMaterials = true;
        if ('metalness' in m && Number((m as THREE.MeshStandardMaterial).metalness) > 0.25) {
          hasMetals = true;
        }
      }
      const cloned = cloneMaterialPreservingMaps(m, hasVC);
      clonedMaterials.push(cloned);
      return cloned;
    });
    mesh.material = nextMats.length === 1 ? nextMats[0] : nextMats;
  });

  const maxDim = Math.max(size.x, size.y, size.z, 1);
  // Normalize into a predictable world span so near/far planes stay razor-sharp
  const normScale = 100 / maxDim;
  model.position.sub(center);

  // If the model is flat/open terrain rather than an enclosing sphere/room,
  // elevate the camera origin above the surface so the 360° horizon is unobstructed.
  const bakeOriginY = isFlatEnvironment ? (size.y * normScale) * 0.25 + 6 : 0;

  const wrapper = new THREE.Group();
  wrapper.scale.setScalar(normScale);
  wrapper.add(model);
  bakeScene.add(wrapper);

  // Subtle sky dome behind open gaps so outdoor environments never bake black holes
  const dome = buildSkyBackdropDome(
    450,
    opts.skyTopColor ?? '#1b2840',
    opts.skyBottomColor ?? '#0d131d',
  );
  bakeScene.add(dome);

  let tempEnvTarget: THREE.WebGLRenderTarget | null = null;
  if (!isSkyboxShell && hasLitMaterials) {
    if (!hasEmbeddedLights) {
      const hemi = new THREE.HemisphereLight('#dceaff', '#485266', 1.35 * intensity);
      const sun = new THREE.DirectionalLight('#fff6e5', 2.0 * intensity);
      sun.position.set(60, 95, 50);
      const fill = new THREE.DirectionalLight('#9cbcff', 0.65 * intensity);
      fill.position.set(-70, 40, -55);
      bakeScene.add(hemi, sun, fill);
    }
    if (hasMetals) {
      tempEnvTarget = createStudioBakeEnv(renderer);
      bakeScene.environment = tempEnvTarget.texture;
      bakeScene.environmentIntensity = 0.85 * intensity;
    }
  }

  // Disable cubemap mipmaps so derivative discontinuities along cube edges never leave square seams
  const cubeTarget = new THREE.WebGLCubeRenderTarget(cubeSize, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    colorSpace: THREE.SRGBColorSpace,
  });
  const eqTarget = new THREE.WebGLRenderTarget(width, height, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  });

  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadMat = new THREE.ShaderMaterial({
    uniforms: {
      tCube: { value: cubeTarget.texture },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform samplerCube tCube;
      varying vec2 vUv;
      void main() {
        float phi = (vUv.x - 0.5) * 6.28318530718;
        float theta = (1.0 - vUv.y) * 3.14159265359;
        vec3 dir = vec3(
          sin(theta) * sin(phi),
          cos(theta),
          sin(theta) * cos(phi)
        );
        gl_FragColor = textureCube(tCube, normalize(dir));
      }
    `,
  });
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  quadScene.add(new THREE.Mesh(quadGeo, quadMat));

  try {
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = isSkyboxShell ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = isSkyboxShell ? 1 : (1.05 * intensity);
    renderer.setScissorTest(false);

    const cubeCam = new THREE.CubeCamera(0.25, 600, cubeTarget);
    cubeCam.position.set(0, bakeOriginY, 0);
    cubeCam.update(renderer, bakeScene);

    // Project 6-face cubemap to seamless 360° equirectangular panorama
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(eqTarget);
    renderer.setViewport(0, 0, width, height);
    renderer.render(quadScene, quadCam);

    const pixels = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(eqTarget, 0, 0, width, height, pixels);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = width;
    outCanvas.height = height;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) throw new Error('Falha ao gerar canvas para Skybox 360°.');
    const imgData = ctx.createImageData(width, height);
    const dst = imgData.data;

    // Flip vertically so WebGL bottom-origin matches Canvas top-origin (zenith on top)
    const rowBytes = width * 4;
    for (let y = 0; y < height; y++) {
      const srcOffset = (height - 1 - y) * rowBytes;
      const dstOffset = y * rowBytes;
      dst.set(pixels.subarray(srcOffset, srcOffset + rowBytes), dstOffset);
    }
    ctx.putImageData(imgData, 0, 0);

    return {
      dataUrl: outCanvas.toDataURL('image/jpeg', quality),
      width,
      height,
    };
  } finally {
    // Restore previous renderer state
    renderer.setRenderTarget(prevTarget);
    renderer.setViewport(prevViewport.x, prevViewport.y, prevViewport.z, prevViewport.w);
    renderer.setScissor(prevScissor.x, prevScissor.y, prevScissor.z, prevScissor.w);
    renderer.setScissorTest(prevScissorTest);
    renderer.toneMapping = prevToneMapping;
    renderer.toneMappingExposure = prevExposure;
    renderer.outputColorSpace = prevColorSpace;

    // Clean GPU resources
    clonedMaterials.forEach((m) => m.dispose());
    dome.geometry.dispose();
    (dome.material as THREE.Material).dispose();
    tempEnvTarget?.dispose();
    cubeTarget.dispose();
    eqTarget.dispose();
    quadGeo.dispose();
    quadMat.dispose();
    if (ownedRenderer) {
      ownedRenderer.dispose();
      ownedRenderer.forceContextLoss?.();
    }
  }
}

/**
 * Loads a baked equirectangular 360° image data URL as a configured Three.js texture
 * ready for both `scene.background` and `PMREMGenerator.fromEquirectangular(...)`.
 */
export function loadEquirectangularTexture(dataUrl: string): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(
      dataUrl,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        // Avoid mipmap derivative seams along the 360° azimuth wrap edge
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        resolve(tex);
      },
      undefined,
      () => reject(new Error('Falha ao carregar panorama 360° do Skybox.')),
    );
  });
}
