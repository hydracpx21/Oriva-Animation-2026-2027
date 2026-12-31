import * as THREE from 'three';

/**
 * Fixed natural daylight sun direction for the native 3D Editor skybox.
 * Shared with SceneRuntime keyLight so real-time viewport shadows align
 * precisely with the visible sun in the sky.
 */
export const EDITOR_SUN_DIR = new THREE.Vector3(0.45, 0.56, 0.69).normalize();

const EDITOR_SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = position;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const EDITOR_SKY_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyMid;
  uniform vec3 uSkyHorizon;
  uniform vec3 uGroundHorizon;
  uniform vec3 uGroundBottom;
  uniform vec3 uSunColor;
  uniform vec3 uSunGlowColor;

  varying vec3 vWorldDir;

  void main() {
    vec3 dir = normalize(vWorldDir);
    float y = dir.y;

    vec3 col;
    if (y >= 0.0) {
      // Smooth Godot 4 ProceduralSkyMaterial-inspired cloudless daytime gradient
      float horizonFactor = pow(1.0 - clamp(y, 0.0, 1.0), 4.0);
      float midFactor = pow(clamp(y, 0.0, 1.0), 0.58);
      vec3 skyGrad = mix(uSkyMid, uSkyTop, midFactor);
      col = mix(skyGrad, uSkyHorizon, horizonFactor);
    } else {
      float groundFactor = pow(clamp(-y, 0.0, 1.0), 0.55);
      col = mix(uGroundHorizon, uGroundBottom, groundFactor);
      // Soft atmospheric seam right at y = 0
      float seam = exp(-abs(y) * 18.0);
      col = mix(col, uSkyHorizon * 0.78, seam * 0.6);
    }

    // Visible sun disk and soft natural daylight halo (zero clouds)
    float mu = dot(dir, normalize(uSunDir));
    float horizonMask = smoothstep(-0.08, 0.04, y);
    float sunGlowWide = pow(max(mu, 0.0), 10.0) * 0.16;
    float sunHalo = pow(max(mu, 0.0), 140.0) * 0.45;
    float sunDisk = smoothstep(0.99915, 0.99968, mu) * 1.45;
    col += (uSunGlowColor * (sunGlowWide + sunHalo) + uSunColor * sunDisk) * horizonMask;

    // Subtle warm horizon scattering in the direction of the sun
    float sunAzimuthWarmth = pow(max(mu, 0.0), 4.0) * exp(-abs(y) * 7.5) * 0.14;
    col += uSunGlowColor * sunAzimuthWarmth;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createEditorSkyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: EDITOR_SUN_DIR.clone() },
      uSkyTop: { value: new THREE.Color('#2d6cd6') },
      uSkyMid: { value: new THREE.Color('#63a4f0') },
      uSkyHorizon: { value: new THREE.Color('#d8e9fa') },
      uGroundHorizon: { value: new THREE.Color('#8e9aa8') },
      uGroundBottom: { value: new THREE.Color('#4c5664') },
      uSunColor: { value: new THREE.Color('#fffef2') },
      uSunGlowColor: { value: new THREE.Color('#ffe7bf') },
    },
    vertexShader: EDITOR_SKY_VERT,
    fragmentShader: EDITOR_SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  });
}

/**
 * Builds the fixed native daytime skybox dome for the 3D Editor viewport.
 * Intentionally cloudless and non-configurable.
 */
export function createEditorSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(1, 32, 20);
  const mat = createEditorSkyMaterial();
  const dome = new THREE.Mesh(geo, mat);
  dome.name = 'prism-editor-skybox';
  dome.userData.helper = true;
  dome.userData.editorSkybox = true;
  dome.frustumCulled = false;
  dome.castShadow = false;
  dome.receiveShadow = false;
  dome.renderOrder = -1000;
  dome.visible = false;
  return dome;
}

/**
 * Generates a natural daytime PMREM environment map matching the editor's
 * Godot 4-inspired sky so glossy and metallic PBR objects reflect blue sky
 * and sunlight naturally without altering the user's game skybox.
 */
export function bakeEditorSkyEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture | null {
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const skyScene = new THREE.Scene();
    const dome = new THREE.Mesh(new THREE.SphereGeometry(20, 24, 16), createEditorSkyMaterial());
    skyScene.add(dome);
    const target = pmrem.fromScene(skyScene, 0.02);
    dome.geometry.dispose();
    (dome.material as THREE.Material).dispose();
    pmrem.dispose();
    return target.texture;
  } catch {
    return null;
  }
}
