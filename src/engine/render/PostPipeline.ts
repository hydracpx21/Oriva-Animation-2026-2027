import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { CameraData, PostProcessingSettings } from '../../types';
import { dofUniforms } from '../camera/cinematic';
import { hasActivePostStyle, normalizeProjectStyle } from '../style/animationStyle';
import { StylizedPostShader, syncPostStyleUniforms } from '../style/postStylePass';
import type { ProjectStyleSettings } from '../../types';

export function detectSoftwareGl(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export const DEFAULT_POST_PROCESSING: PostProcessingSettings = {
  bloomEnabled: false,
  bloomStrength: 0.45,
  bloomRadius: 0.35,
  bloomThreshold: 0.85,
  toneMapping: 'aces',
  exposureBoost: 1.0,
};

class LinearOutputPass extends OutputPass {
  render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    dt: number,
    maskActive: boolean,
  ) {
    const previous = renderer.toneMapping;
    renderer.toneMapping = THREE.LinearToneMapping;
    super.render(renderer, writeBuffer, readBuffer, dt, maskActive);
    renderer.toneMapping = previous;
  }
}

export class PostPipeline {
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private bokehPass: BokehPass | null = null;
  private stylePass: ShaderPass | null = null;
  private sizeKey = '';

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    public readonly isSoftwareGl = detectSoftwareGl(),
  ) {}

  private ensureComposer(width: number, height: number, camera: THREE.Camera) {
    const key = `${width}x${height}`;
    if (!this.composer) {
      this.composer = new EffectComposer(this.renderer);
      this.renderPass = new RenderPass(this.scene, camera);
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, width), Math.max(1, height)),
        DEFAULT_POST_PROCESSING.bloomStrength,
        DEFAULT_POST_PROCESSING.bloomRadius,
        DEFAULT_POST_PROCESSING.bloomThreshold,
      );
      this.bokehPass = new BokehPass(this.scene, camera, {
        focus: 5,
        aperture: 0.001,
        maxblur: 0.018,
      });
      this.stylePass = new ShaderPass(StylizedPostShader);
      this.composer.addPass(this.renderPass);
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(this.bokehPass);
      this.composer.addPass(new LinearOutputPass());
      this.composer.addPass(this.stylePass);
      this.composer.setSize(width, height);
      this.sizeKey = key;
    }
    if (this.renderPass) this.renderPass.camera = camera;
    if (this.bokehPass) this.bokehPass.camera = camera;
    if (this.sizeKey !== key) {
      this.composer.setSize(width, height);
      this.bloomPass?.resolution.set(Math.max(1, width), Math.max(1, height));
      this.sizeKey = key;
    }
  }

  applyToneMapping(settings: PostProcessingSettings | undefined, baseExposure: number) {
    const cfg = settings ?? DEFAULT_POST_PROCESSING;
    if (cfg.toneMapping === 'linear') {
      this.renderer.toneMapping = THREE.LinearToneMapping;
    } else if (cfg.toneMapping === 'reinhard') {
      this.renderer.toneMapping = THREE.ReinhardToneMapping;
    } else {
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    }
    this.renderer.toneMappingExposure = Math.max(0.05, Math.min(8, baseExposure * (cfg.exposureBoost ?? 1)));
  }

  render(opts: {
    camera: THREE.Camera;
    width: number;
    height: number;
    cameraData: CameraData | null;
    focusDistance: number;
    projectStyle?: ProjectStyleSettings;
    postSettings?: PostProcessingSettings;
    timeSec: number;
  }) {
    const { camera, width, height, cameraData, focusDistance, projectStyle, postSettings, timeSec } = opts;
    const cfg = postSettings ?? DEFAULT_POST_PROCESSING;
    const dof = Boolean(cameraData?.dofEnabled) && camera instanceof THREE.PerspectiveCamera;
    const normStyle = projectStyle ? normalizeProjectStyle(projectStyle) : null;
    const useStyle = Boolean(normStyle && hasActivePostStyle(normStyle));
    const useBloom = Boolean(cfg.bloomEnabled) && !this.isSoftwareGl;

    if (!dof && !useStyle && !useBloom) {
      this.renderer.render(this.scene, camera);
      return;
    }

    this.ensureComposer(width, height, camera);
    if (this.bloomPass) {
      this.bloomPass.enabled = useBloom;
      if (useBloom) {
        this.bloomPass.strength = cfg.bloomStrength;
        this.bloomPass.radius = cfg.bloomRadius;
        this.bloomPass.threshold = cfg.bloomThreshold;
      }
    }
    if (this.bokehPass) {
      this.bokehPass.enabled = dof;
      if (dof && cameraData && camera instanceof THREE.PerspectiveCamera) {
        const uniforms = dofUniforms(cameraData, focusDistance);
        const bu = this.bokehPass.uniforms as Record<string, THREE.IUniform<number>>;
        bu.focus.value = uniforms.focus;
        bu.aperture.value = uniforms.aperture;
        bu.maxblur.value = uniforms.maxblur;
        bu.aspect.value = camera.aspect;
        bu.nearClip.value = camera.near;
        bu.farClip.value = camera.far;
      }
    }
    if (this.stylePass) {
      this.stylePass.enabled = useStyle;
      if (useStyle && normStyle) {
        syncPostStyleUniforms(
          this.stylePass.uniforms as Record<string, THREE.IUniform<unknown>>,
          normStyle,
          Math.max(1, width),
          Math.max(1, height),
          timeSec,
        );
      }
    }
    this.composer!.render();
  }

  dispose() {
    this.bloomPass?.dispose();
    this.bokehPass?.dispose();
    this.composer?.dispose();
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.bokehPass = null;
    this.stylePass = null;
  }
}
