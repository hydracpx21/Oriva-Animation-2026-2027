import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SSAOPass } from 'three/examples/jsm/postprocessing/SSAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import type { CameraData, PostProcessingSettings, ProjectStyleSettings } from '../../types';
import { dofUniforms } from '../camera/cinematic';
import { hasActivePostStyle, normalizeProjectStyle } from '../style/animationStyle';
import { StylizedPostShader, syncPostStyleUniforms } from '../style/postStylePass';
import { isMobileDevice } from '../../lib/uiMode';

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
  bloomEnabled: true,
  bloomStrength: 0.22,
  bloomRadius: 0.35,
  bloomThreshold: 1.05,
  toneMapping: 'aces',
  exposureBoost: 1.0,
  fxaaEnabled: true,
  aaMode: 'fxaa',
  ssaoEnabled: false,
  ssaoIntensity: 0.9,
  ssaoRadius: 8,
  vignetteStrength: 0,
  contrastBoost: 1.04,
  saturationBoost: 1.06,
  chromaticAberration: 0,
};

export const ProGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0 },
    uContrast: { value: 1 },
    uSaturation: { value: 1 },
    uChromatic: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uChromatic;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;

      if (uChromatic > 0.0001) {
        vec2 offset = (vUv - 0.5) * uChromatic * 0.012;
        float r = texture2D(tDiffuse, clamp(vUv + offset, 0.0, 1.0)).r;
        float b = texture2D(tDiffuse, clamp(vUv - offset, 0.0, 1.0)).b;
        col = vec3(r, col.g, b);
      }

      // Filmic contrast pivot around middle grey
      col = (col - 0.5) * uContrast + 0.5;
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);

      if (uVignette > 0.001) {
        float dist = length((vUv - 0.5) * vec2(1.18, 1.0));
        float vig = smoothstep(0.36, 0.92, dist);
        col *= 1.0 - vig * clamp(uVignette, 0.0, 0.95);
      }

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), base.a);
    }
  `,
};

class ConditionalOutputPass extends OutputPass {
  preserveLinear = false;

  render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    dt: number,
    maskActive: boolean,
  ) {
    if (!this.preserveLinear) {
      super.render(renderer, writeBuffer, readBuffer, dt, maskActive);
      return;
    }
    const previous = renderer.toneMapping;
    renderer.toneMapping = THREE.LinearToneMapping;
    super.render(renderer, writeBuffer, readBuffer, dt, maskActive);
    renderer.toneMapping = previous;
  }
}

export class PostPipeline {
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private ssaoPass: SSAOPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private bokehPass: BokehPass | null = null;
  private outputPass: ConditionalOutputPass | null = null;
  private proGradePass: ShaderPass | null = null;
  private stylePass: ShaderPass | null = null;
  private fxaaPass: ShaderPass | null = null;
  private smaaPass: SMAAPass | null = null;
  private sizeKey = '';
  private disablePostMsaa = false;
  private composerSignature = '';

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    public readonly isSoftwareGl = detectSoftwareGl(),
  ) {}

  setOptimization(opts: { disablePostMsaa?: boolean }) {
    const nextDisable = Boolean(opts.disablePostMsaa);
    if (nextDisable === this.disablePostMsaa) return;
    this.disablePostMsaa = nextDisable;
    // Recreate composer on next render with updated MSAA sample count to genuinely reclaim/apply VRAM
    if (this.composer) {
      this.dispose();
    }
  }

  hasAllocatedBuffers(): boolean {
    return this.composer !== null;
  }

  releaseBuffers(): boolean {
    if (!this.composer) return false;
    this.dispose();
    return true;
  }

  private ensureComposer(
    width: number,
    height: number,
    camera: THREE.Camera,
    wantSsao: boolean,
    wantSmaa: boolean,
  ) {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const key = `${w}x${h}`;
    const wantSamples =
      this.renderer.capabilities.isWebGL2 && !this.isSoftwareGl && !isMobileDevice() && !this.disablePostMsaa
        ? 4
        : 0;
    const signature = `${wantSamples}:${wantSsao ? 1 : 0}:${wantSmaa ? 1 : 0}`;
    if (!this.composer || this.composerSignature !== signature) {
      if (this.composer) this.dispose();
      const hdrTarget = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        samples: wantSamples,
      });
      this.composerSignature = signature;
      this.composer = new EffectComposer(this.renderer, hdrTarget);
      this.renderPass = new RenderPass(this.scene, camera);
      this.composer.addPass(this.renderPass);

      if (wantSsao) {
        const ssao = new SSAOPass(this.scene, camera, w, h, 16);
        ssao.kernelRadius = 8;
        ssao.minDistance = 0.0025;
        ssao.maxDistance = 0.14;
        this.ssaoPass = ssao;
        this.composer.addPass(ssao);
      }

      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(w, h),
        DEFAULT_POST_PROCESSING.bloomStrength,
        DEFAULT_POST_PROCESSING.bloomRadius,
        DEFAULT_POST_PROCESSING.bloomThreshold,
      );
      this.bokehPass = new BokehPass(this.scene, camera, {
        focus: 5,
        aperture: 0.001,
        maxblur: 0.018,
      });
      this.outputPass = new ConditionalOutputPass();
      this.proGradePass = new ShaderPass(ProGradeShader);
      this.stylePass = new ShaderPass(StylizedPostShader);
      this.fxaaPass = new ShaderPass(FXAAShader);

      this.composer.addPass(this.bloomPass);
      this.composer.addPass(this.bokehPass);
      this.composer.addPass(this.outputPass);
      this.composer.addPass(this.proGradePass);
      this.composer.addPass(this.stylePass);
      this.composer.addPass(this.fxaaPass);

      if (wantSmaa) {
        const dpr = Math.max(1, this.renderer.getPixelRatio());
        this.smaaPass = new SMAAPass(Math.round(w * dpr), Math.round(h * dpr));
        this.composer.addPass(this.smaaPass);
      }

      this.composer.setSize(w, h);
      this.sizeKey = key;
    }

    if (this.renderPass) this.renderPass.camera = camera;
    if (this.bokehPass) this.bokehPass.camera = camera;
    if (this.ssaoPass) {
      this.ssaoPass.scene = this.scene;
      this.ssaoPass.camera = camera;
      if (camera instanceof THREE.PerspectiveCamera) {
        this.ssaoPass.ssaoMaterial.uniforms.cameraNear.value = camera.near;
        this.ssaoPass.ssaoMaterial.uniforms.cameraFar.value = camera.far;
        this.ssaoPass.ssaoMaterial.uniforms.cameraProjectionMatrix.value.copy(camera.projectionMatrix);
        this.ssaoPass.ssaoMaterial.uniforms.cameraInverseProjectionMatrix.value.copy(camera.projectionMatrixInverse);
        this.ssaoPass.depthRenderMaterial.uniforms.cameraNear.value = camera.near;
        this.ssaoPass.depthRenderMaterial.uniforms.cameraFar.value = camera.far;
      }
    }

    if (this.sizeKey !== key) {
      this.composer.setSize(w, h);
      this.bloomPass?.resolution.set(w, h);
      this.sizeKey = key;
    }
    if (this.fxaaPass) {
      const dpr = Math.max(1, this.renderer.getPixelRatio());
      (this.fxaaPass.uniforms.resolution.value as THREE.Vector2).set(
        1 / Math.max(1, w * dpr),
        1 / Math.max(1, h * dpr),
      );
    }
  }

  applyToneMapping(settings: PostProcessingSettings | undefined, baseExposure: number) {
    const cfg = settings ?? DEFAULT_POST_PROCESSING;
    if (cfg.toneMapping === 'linear') {
      this.renderer.toneMapping = THREE.LinearToneMapping;
    } else if (cfg.toneMapping === 'reinhard') {
      this.renderer.toneMapping = THREE.ReinhardToneMapping;
    } else if (cfg.toneMapping === 'agx') {
      this.renderer.toneMapping = THREE.AgXToneMapping;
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
    const isPerspective = camera instanceof THREE.PerspectiveCamera;
    const isWebGL2 = this.renderer.capabilities.isWebGL2;

    const dof = Boolean(cameraData?.dofEnabled) && isPerspective;
    const normStyle = projectStyle ? normalizeProjectStyle(projectStyle) : null;
    const useStyle = Boolean(normStyle && hasActivePostStyle(normStyle));
    const useBloom = Boolean(cfg.bloomEnabled) && !this.isSoftwareGl;
    const useSsao = Boolean(cfg.ssaoEnabled) && isPerspective && isWebGL2 && !this.isSoftwareGl;

    const aaMode = cfg.aaMode ?? (cfg.fxaaEnabled === false ? 'off' : 'fxaa');
    const useSmaa = aaMode === 'smaa' && isWebGL2 && !this.isSoftwareGl;

    const vignette = cfg.vignetteStrength ?? 0;
    const contrast = cfg.contrastBoost ?? 1;
    const saturation = cfg.saturationBoost ?? 1;
    const chromatic = cfg.chromaticAberration ?? 0;
    const useProGrade =
      vignette > 0.001 ||
      chromatic > 0.001 ||
      Math.abs(contrast - 1) > 0.005 ||
      Math.abs(saturation - 1) > 0.005;

    const anyMainEffect = dof || useStyle || useBloom || useProGrade || useSsao || useSmaa;
    const hasNativeAa = Boolean(this.renderer.getContext().getContextAttributes()?.antialias);
    const useFxaaOnly = aaMode === 'fxaa' && !hasNativeAa && !this.isSoftwareGl;

    if (!anyMainEffect && !useFxaaOnly) {
      this.renderer.render(this.scene, camera);
      return;
    }

    const useFxaa = aaMode === 'fxaa' && !this.isSoftwareGl;
    this.ensureComposer(width, height, camera, useSsao, useSmaa);

    if (this.ssaoPass) {
      this.ssaoPass.enabled = useSsao;
      if (useSsao) {
        this.ssaoPass.kernelRadius = Math.max(2, Math.min(24, cfg.ssaoRadius ?? 8));
        const copyUniforms = this.ssaoPass.copyMaterial.uniforms as Record<string, THREE.IUniform<number>>;
        if (copyUniforms.opacity) {
          copyUniforms.opacity.value = Math.max(0.08, Math.min(1.0, (cfg.ssaoIntensity ?? 0.9) * 0.62));
        }
      }
    }

    if (this.bloomPass) {
      this.bloomPass.enabled = useBloom;
      if (useBloom) {
        this.bloomPass.strength = Math.max(0, Math.min(0.85, cfg.bloomStrength));
        this.bloomPass.radius = Math.max(0, Math.min(0.85, cfg.bloomRadius));
        this.bloomPass.threshold = Math.max(0.65, Math.min(4, cfg.bloomThreshold));
      }
    }

    if (this.bokehPass) {
      this.bokehPass.enabled = dof;
      if (dof && cameraData && isPerspective) {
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

    if (this.outputPass) {
      this.outputPass.preserveLinear = useStyle;
    }

    if (this.proGradePass) {
      this.proGradePass.enabled = useProGrade;
      if (useProGrade) {
        this.proGradePass.uniforms.uVignette.value = vignette;
        this.proGradePass.uniforms.uContrast.value = contrast;
        this.proGradePass.uniforms.uSaturation.value = saturation;
        this.proGradePass.uniforms.uChromatic.value = chromatic;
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

    if (this.fxaaPass) {
      this.fxaaPass.enabled = useFxaa;
    }
    if (this.smaaPass) {
      this.smaaPass.enabled = useSmaa;
    }

    this.composer!.render();
  }

  dispose() {
    if (this.ssaoPass) {
      const p = this.ssaoPass as SSAOPass & { dispose?: () => void };
      p.dispose?.();
    }
    if (this.smaaPass) {
      this.smaaPass.edgesRT.dispose();
      this.smaaPass.weightsRT.dispose();
      this.smaaPass.areaTexture.dispose();
      this.smaaPass.searchTexture.dispose();
      this.smaaPass.materialEdges.dispose();
      this.smaaPass.materialWeights.dispose();
      this.smaaPass.materialBlend.dispose();
      this.smaaPass.fsQuad.dispose();
    }
    this.bloomPass?.dispose();
    this.bokehPass?.dispose();
    this.proGradePass?.dispose();
    this.stylePass?.dispose();
    this.fxaaPass?.dispose();
    this.outputPass?.dispose();
    this.composer?.dispose();
    this.composer = null;
    this.renderPass = null;
    this.ssaoPass = null;
    this.bloomPass = null;
    this.bokehPass = null;
    this.outputPass = null;
    this.proGradePass = null;
    this.stylePass = null;
    this.fxaaPass = null;
    this.smaaPass = null;
    this.sizeKey = '';
    this.composerSignature = '';
  }
}
