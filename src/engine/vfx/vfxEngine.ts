import * as THREE from 'three';
import type {
  VfxBlendMode,
  VfxBurstEvent,
  VfxColorStop,
  VfxCurvePoint,
  VfxEffectData,
  VfxKeyframeProperty,
  VfxLayer,
  VfxLayerKind,
  VfxMeshShape,
  VfxParticleShape,
} from '../../types';
import { uid } from '../../lib/utils';

export const DEFAULT_VFX_VERTEX_SHADER = `varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
uniform float uTime;
uniform float uProgress;
uniform float uSpeed;
uniform float uIntensity;
uniform float uNoiseScale;

void main() {
  vUv = uv;
  vNormal = normalize(normalMatrix * normal);
  vec3 pos = position;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}`;

export const DEFAULT_VFX_FRAGMENT_SHADER = `varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
uniform float uTime;
uniform float uProgress;
uniform float uDuration;
uniform float uSpeed;
uniform float uIntensity;
uniform float uNoiseScale;
uniform float uScrollSpeed;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uOpacity;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  vec2 centered = vUv - 0.5;
  float dist = length(centered) * 2.0;
  float radial = clamp(1.0 - dist, 0.0, 1.0);

  vec2 uvScroll = vUv * max(0.5, uNoiseScale) + vec2(0.0, -uTime * uScrollSpeed);
  float n = valueNoise(uvScroll * 3.0) * 0.65 + valueNoise(uvScroll * 6.5) * 0.35;

  float energy = pow(radial, 1.35) * (0.45 + 0.85 * n);
  vec3 col = mix(uColorB, uColorA, clamp(energy * 1.15, 0.0, 1.0)) * uIntensity;
  float alpha = clamp(energy * uOpacity * smoothstep(1.0, 0.25, dist), 0.0, 1.0);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, alpha);
}`;

export const DEFAULT_VFX_PROGRAM_CODE = `// Programação manual do VFX (executada em tempo real por frame)
// ctx.time, ctx.dt, ctx.progress (0..1), ctx.duration
// ctx.layer(0) -> controla emissão, velocidade, escala, intensidade, opacidade, emit(n)
// ctx.burst(quantidade) -> dispara burst manual

const base = ctx.layer(0);
if (base) {
  // Exemplo: mantém emissão configurada manualmente
  // if (ctx.progress < 0.05 && !ctx.vars.fired) { ctx.vars.fired = true; ctx.burst(12); }
}
`;

export function createVfxLayer(kind: VfxLayerKind, name?: string): VfxLayer {
  const defaultNames: Record<VfxLayerKind, string> = {
    particles: 'Camada de Partículas',
    ribbon: 'Trilha / Ribbon',
    mesh: 'Malha VFX',
    shader_quad: 'Shader GLSL',
  };
  return {
    id: uid('vfxl_'),
    name: name || defaultNames[kind],
    kind,
    enabled: true,
    blendMode: 'additive',
    offset: [0, 0, 0],
    rotation: [0, 0, 0],
    maxParticles: kind === 'particles' ? 600 : 120,
    emissionRate: kind === 'particles' ? 45 : 0,
    lifetime: 1.6,
    lifetimeVariance: 0.25,
    emitterShape: 'sphere',
    emitterRadius: 0.25,
    emitterAngle: 0.45,
    speed: 2.2,
    speedVariance: 0.3,
    spread: 0.65,
    gravity: -1.8,
    drag: 0.35,
    turbulence: 0.4,
    turbulenceFreq: 1.8,
    vortex: 0,
    sizeStart: kind === 'particles' ? 0.24 : 0.45,
    sizeEnd: 0.04,
    stretchFactor: 1,
    spinSpeed: 0,
    particleShape: kind === 'particles' ? 'soft' : 'spark',
    colorStops: [
      { t: 0, color: '#ffffff', alpha: 1 },
      { t: 0.3, color: '#38bdf8', alpha: 0.95 },
      { t: 0.8, color: '#6366f1', alpha: 0.55 },
      { t: 1, color: '#1e1b4b', alpha: 0 },
    ],
    sizeCurve: [
      { t: 0, v: 0.4 },
      { t: 0.2, v: 1 },
      { t: 1, v: 0.1 },
    ],
    alphaCurve: [
      { t: 0, v: 0 },
      { t: 0.12, v: 1 },
      { t: 0.78, v: 0.75 },
      { t: 1, v: 0 },
    ],
    trailLength: 28,
    trailWidth: 0.22,
    orbitRadius: 0.85,
    orbitSpeed: 4.5,
    meshShape: 'ring',
    wireframe: false,
    scaleStart: 0.25,
    scaleEnd: 1.8,
    rotSpeed: [0, 2.2, 0],
    shaderEnabled: kind === 'shader_quad',
    vertexShader: DEFAULT_VFX_VERTEX_SHADER,
    fragmentShader: DEFAULT_VFX_FRAGMENT_SHADER,
    shaderColorA: '#38bdf8',
    shaderColorB: '#f97316',
    shaderIntensity: 1.6,
    shaderNoiseScale: 2.5,
    shaderScrollSpeed: 0.8,
  };
}

export function createDefaultVfxData(name = 'Efeito VFX'): VfxEffectData {
  return {
    id: uid('vfx_'),
    name,
    playing: true,
    loop: true,
    duration: 3.0,
    playbackSpeed: 1,
    layers: [createVfxLayer('particles', 'Partículas Base')],
    bursts: [],
    tracks: [],
    programCode: DEFAULT_VFX_PROGRAM_CODE,
  };
}

export function evaluateVfxCurve(points: VfxCurvePoint[] | undefined, t: number): number {
  if (!points || points.length === 0) return 1;
  const clamped = Math.max(0, Math.min(1, t));
  const sorted = points.length <= 1 ? points : [...points].sort((a, b) => a.t - b.t);
  if (clamped <= sorted[0].t) return sorted[0].v;
  if (clamped >= sorted[sorted.length - 1].t) return sorted[sorted.length - 1].v;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (clamped >= a.t && clamped <= b.t) {
      const span = Math.max(1e-5, b.t - a.t);
      const u = (clamped - a.t) / span;
      return a.v + (b.v - a.v) * u;
    }
  }
  return sorted[sorted.length - 1].v;
}

const _colA = new THREE.Color();
const _colB = new THREE.Color();

export function evaluateVfxColorRamp(
  stops: VfxColorStop[] | undefined,
  t: number,
  outColor: THREE.Color,
): number {
  if (!stops || stops.length === 0) {
    outColor.setHex(0xffffff);
    return 1;
  }
  const clamped = Math.max(0, Math.min(1, t));
  const sorted = stops.length <= 1 ? stops : [...stops].sort((a, b) => a.t - b.t);
  if (clamped <= sorted[0].t) {
    outColor.set(sorted[0].color || '#ffffff');
    return sorted[0].alpha ?? 1;
  }
  const last = sorted[sorted.length - 1];
  if (clamped >= last.t) {
    outColor.set(last.color || '#ffffff');
    return last.alpha ?? 1;
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (clamped >= a.t && clamped <= b.t) {
      const span = Math.max(1e-5, b.t - a.t);
      const u = (clamped - a.t) / span;
      _colA.set(a.color || '#ffffff');
      _colB.set(b.color || '#ffffff');
      outColor.copy(_colA).lerp(_colB, u);
      const alphaA = a.alpha ?? 1;
      const alphaB = b.alpha ?? 1;
      return alphaA + (alphaB - alphaA) * u;
    }
  }
  outColor.set(last.color || '#ffffff');
  return last.alpha ?? 1;
}

function evaluateTrackValue(keys: Array<{ time: number; value: number; interp: 'linear' | 'smooth' | 'step' }>, time: number): number | null {
  if (!keys.length) return null;
  const sorted = keys.length <= 1 ? keys : [...keys].sort((a, b) => a.time - b.time);
  if (time <= sorted[0].time) return sorted[0].value;
  if (time >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1].value;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (time >= a.time && time <= b.time) {
      if (a.interp === 'step') return a.value;
      const span = Math.max(1e-5, b.time - a.time);
      let u = (time - a.time) / span;
      if (a.interp === 'smooth') {
        u = u * u * (3 - 2 * u);
      }
      return a.value + (b.value - a.value) * u;
    }
  }
  return sorted[sorted.length - 1].value;
}

// Cached sprite textures by shape (generated once cleanly on demand)
const shapeTextureCache = new Map<VfxParticleShape, THREE.CanvasTexture>();

export function getVfxParticleTexture(shape: VfxParticleShape): THREE.CanvasTexture {
  const hit = shapeTextureCache.get(shape);
  if (hit) return hit;

  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  ctx.clearRect(0, 0, size, size);

  if (shape === 'soft') {
    const g = ctx.createRadialGradient(half, half, 0, half, half, half);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  } else if (shape === 'spark') {
    ctx.save();
    ctx.translate(half, half);
    ctx.scale(0.35, 1.0);
    const g = ctx.createRadialGradient(0, 0, 1, 0, 0, half);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.7)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, half, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (shape === 'ring') {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(half, half, half * 0.68, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(half, half, half * 0.68, 0, Math.PI * 2);
    ctx.stroke();
  } else if (shape === 'star') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const r = i % 2 === 0 ? half * 0.92 : half * 0.2;
      const x = half + Math.cos(ang) * r;
      const y = half + Math.sin(ang) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    const g = ctx.createRadialGradient(half, half, 0, half, half, half * 0.55);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  } else if (shape === 'smoke') {
    for (let i = 0; i < 5; i++) {
      const ox = half + Math.cos(i * 1.25) * 11;
      const oy = half + Math.sin(i * 1.25) * 11;
      const g = ctx.createRadialGradient(ox, oy, 2, ox, oy, 30);
      g.addColorStop(0, 'rgba(255,255,255,0.38)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(ox, oy, 30, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (shape === 'slash') {
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(half, half + 10, half * 0.78, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else {
    // diamond
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(half, 6);
    ctx.lineTo(size - 12, half);
    ctx.lineTo(half, size - 6);
    ctx.lineTo(12, half);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  shapeTextureCache.set(shape, tex);
  return tex;
}

export function validateGlslProgram(
  vertexSrc: string,
  fragmentSrc: string,
): { ok: boolean; error: string | null } {
  if (typeof document === 'undefined') return { ok: true, error: null };
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  if (!gl) return { ok: true, error: null };

  const headerV = 'precision highp float;\nattribute vec3 position;\nattribute vec3 normal;\nattribute vec2 uv;\nuniform mat4 modelMatrix;\nuniform mat4 modelViewMatrix;\nuniform mat4 projectionMatrix;\nuniform mat4 viewMatrix;\nuniform mat3 normalMatrix;\nuniform vec3 cameraPosition;\n';
  const headerF = 'precision highp float;\nuniform mat4 viewMatrix;\nuniform vec3 cameraPosition;\n';

  const compile = (type: number, source: string, prefix: string): string | null => {
    const sh = gl.createShader(type);
    if (!sh) return 'Falha ao alocar shader WebGL.';
    gl.shaderSource(sh, `${prefix}${source}`);
    gl.compileShader(sh);
    const ok = gl.getShaderParameter(sh, gl.COMPILE_STATUS);
    const log = ok ? null : (gl.getShaderInfoLog(sh) || 'Erro de compilação GLSL.');
    gl.deleteShader(sh);
    return log;
  };

  const vErr = compile(gl.VERTEX_SHADER, vertexSrc, headerV);
  if (vErr) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { ok: false, error: `Vertex Shader: ${vErr}` };
  }
  const fErr = compile(gl.FRAGMENT_SHADER, fragmentSrc, headerF);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  if (fErr) {
    return { ok: false, error: `Fragment Shader: ${fErr}` };
  }
  return { ok: true, error: null };
}

function resolveBlending(mode: VfxBlendMode): THREE.Blending {
  switch (mode) {
    case 'normal': return THREE.NormalBlending;
    case 'multiply': return THREE.MultiplyBlending;
    case 'screen':
    case 'additive':
    default:
      return THREE.AdditiveBlending;
  }
}

const PARTICLE_VERT = `attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
attribute float aAngle;
varying float vAlpha;
varying vec3 vColor;
varying float vAngle;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vAngle = aAngle;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * (340.0 / max(0.35, -mvPosition.z)), 1.0, 260.0);
  gl_Position = projectionMatrix * mvPosition;
}`;

const PARTICLE_FRAG = `uniform sampler2D uMap;
varying float vAlpha;
varying vec3 vColor;
varying float vAngle;
void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float c = cos(vAngle);
  float s = sin(vAngle);
  vec2 rotUv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c) + 0.5;
  vec4 tex = texture2D(uMap, rotUv);
  float a = tex.a * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor * tex.rgb, a);
}`;

interface ParticlePool {
  max: number;
  alive: Uint8Array;
  pos: Float32Array;
  vel: Float32Array;
  age: Float32Array;
  life: Float32Array;
  angle: Float32Array;
  colors: Float32Array;
  sizes: Float32Array;
  alphas: Float32Array;
  geo: THREE.BufferGeometry;
  mat: THREE.ShaderMaterial;
  points: THREE.Points;
  cursor: number;
  emitCarry: number;
}

interface RibbonPool {
  maxPts: number;
  headAge: number;
  trail: THREE.Vector3[];
  geo: THREE.BufferGeometry;
  posAttr: THREE.BufferAttribute;
  colAttr: THREE.BufferAttribute;
  mat: THREE.MeshBasicMaterial;
  mesh: THREE.Mesh;
}

interface MeshLayerRuntime {
  shape: VfxMeshShape;
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  mesh: THREE.Mesh;
  shaderKey: string;
}

interface LayerOverrideState {
  emissionRateMul: number;
  scaleMul: number;
  speedMul: number;
  intensityMul: number;
  opacityMul: number;
  offsetDelta: [number, number, number];
  rotDelta: [number, number, number];
  pendingProgramEmit: number;
  colorOverrideA: string | null;
  colorOverrideB: string | null;
}

interface CompiledLayerRuntime {
  layer: VfxLayer;
  group: THREE.Group;
  particles?: ParticlePool;
  ribbon?: RibbonPool;
  meshRt?: MeshLayerRuntime;
  override: LayerOverrideState;
}

const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _tmpVecC = new THREE.Vector3();
const _tmpCamPos = new THREE.Vector3();
const _tmpColor = new THREE.Color();
const _tmpColor2 = new THREE.Color();

function createVfxMeshGeometry(shape: VfxMeshShape): THREE.BufferGeometry {
  switch (shape) {
    case 'sphere': return new THREE.SphereGeometry(0.55, 24, 18);
    case 'cone': return new THREE.ConeGeometry(0.5, 1.2, 24, 1, true);
    case 'cylinder': return new THREE.CylinderGeometry(0.45, 0.45, 1.1, 24, 1, true);
    case 'slash_arc': return new THREE.TorusGeometry(0.75, 0.1, 10, 32, Math.PI * 1.15);
    case 'icosphere': return new THREE.IcosahedronGeometry(0.55, 1);
    case 'ring':
    default:
      return new THREE.TorusGeometry(0.65, 0.08, 12, 36);
  }
}

export class VfxInstanceRuntime {
  readonly group = new THREE.Group();
  private data: VfxEffectData;
  private signature = '';
  private elapsed = 0;
  private prevLoopProgress = 0;
  private compiled: CompiledLayerRuntime[] = [];
  private burstFiredKeys = new Set<string>();
  private runtimePlayingOverride: boolean | null = null;
  private scriptFn: ((ctx: any) => void) | null = null;
  private scriptSource = '';
  private scriptVars: Record<string, any> = {};
  private densityScale = 1.0;
  public lastProgramError: string | null = null;
  public lastShaderError: string | null = null;

  constructor(data: VfxEffectData) {
    this.data = data;
    this.rebuild();
  }

  setDensityScale(scale: number) {
    this.densityScale = Math.max(0.25, Math.min(1.5, scale || 1));
  }

  private computeSignature(d: VfxEffectData): string {
    return JSON.stringify({
      id: d.id,
      layers: d.layers.map((l) => ({
        id: l.id,
        kind: l.kind,
        enabled: l.enabled,
        blendMode: l.blendMode,
        maxParticles: l.maxParticles,
        particleShape: l.particleShape,
        trailLength: l.trailLength,
        meshShape: l.meshShape,
        wireframe: l.wireframe,
        shaderEnabled: l.shaderEnabled,
        vertexShader: l.vertexShader,
        fragmentShader: l.fragmentShader,
      })),
    });
  }

  updateData(next: VfxEffectData) {
    const nextSig = this.computeSignature(next);
    this.data = next;
    if (nextSig !== this.signature) {
      this.rebuild();
    }
    if ((next.programCode || '') !== this.scriptSource) {
      this.compileProgram(next.programCode || '');
    }
  }

  private compileProgram(code: string) {
    this.scriptSource = code;
    this.lastProgramError = null;
    const trimmed = code.trim();
    if (!trimmed) {
      this.scriptFn = null;
      return;
    }
    try {
      this.scriptFn = new Function('ctx', trimmed) as (ctx: any) => void;
    } catch (err) {
      this.scriptFn = null;
      this.lastProgramError = err instanceof Error ? err.message : 'Erro de sintaxe no script VFX.';
    }
  }

  private rebuild() {
    this.disposeLayers();
    this.signature = this.computeSignature(this.data);
    this.lastShaderError = null;
    if ((this.data.programCode || '') !== this.scriptSource) {
      this.compileProgram(this.data.programCode || '');
    }

    for (const layer of this.data.layers) {
      const layerGroup = new THREE.Group();
      layerGroup.name = layer.name;
      layerGroup.visible = layer.enabled;
      this.group.add(layerGroup);

      const rt: CompiledLayerRuntime = {
        layer,
        group: layerGroup,
        override: {
          emissionRateMul: 1,
          scaleMul: 1,
          speedMul: 1,
          intensityMul: 1,
          opacityMul: 1,
          offsetDelta: [0, 0, 0],
          rotDelta: [0, 0, 0],
          pendingProgramEmit: 0,
          colorOverrideA: null,
          colorOverrideB: null,
        },
      };

      if (layer.kind === 'particles') {
        const max = Math.max(10, Math.min(4000, Math.round(layer.maxParticles || 400)));
        const pos = new Float32Array(max * 3);
        const vel = new Float32Array(max * 3);
        const age = new Float32Array(max);
        const life = new Float32Array(max);
        const angle = new Float32Array(max);
        const alive = new Uint8Array(max);
        const colors = new Float32Array(max * 3);
        const sizes = new Float32Array(max);
        const alphas = new Float32Array(max);

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
        geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
        geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
        geo.setAttribute('aAngle', new THREE.BufferAttribute(angle, 1));

        const mat = new THREE.ShaderMaterial({
          uniforms: {
            uMap: { value: getVfxParticleTexture(layer.particleShape || 'soft') },
          },
          vertexShader: PARTICLE_VERT,
          fragmentShader: PARTICLE_FRAG,
          transparent: true,
          depthWrite: false,
          blending: resolveBlending(layer.blendMode),
        });

        const points = new THREE.Points(geo, mat);
        points.frustumCulled = false;
        layerGroup.add(points);
        rt.particles = {
          max, alive, pos, vel, age, life, angle, colors, sizes, alphas,
          geo, mat, points, cursor: 0, emitCarry: 0,
        };
      } else if (layer.kind === 'ribbon') {
        const maxPts = Math.max(6, Math.min(120, Math.round(layer.trailLength || 24)));
        const vCount = maxPts * 2;
        const posArr = new Float32Array(vCount * 3);
        const colArr = new Float32Array(vCount * 3);
        const indices: number[] = [];
        for (let i = 0; i < maxPts - 1; i++) {
          const a = i * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          indices.push(a, c, b, b, c, d);
        }
        const geo = new THREE.BufferGeometry();
        const posAttr = new THREE.BufferAttribute(posArr, 3);
        const colAttr = new THREE.BufferAttribute(colArr, 3);
        geo.setAttribute('position', posAttr);
        geo.setAttribute('color', colAttr);
        geo.setIndex(indices);

        const mat = new THREE.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: resolveBlending(layer.blendMode),
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        layerGroup.add(mesh);
        rt.ribbon = {
          maxPts,
          headAge: 0,
          trail: [],
          geo,
          posAttr,
          colAttr,
          mat,
          mesh,
        };
      } else {
        const isQuad = layer.kind === 'shader_quad';
        const geo = isQuad
          ? new THREE.PlaneGeometry(1.6, 1.6, 1, 1)
          : createVfxMeshGeometry(layer.meshShape || 'ring');

        let mat: THREE.Material;
        const useShader = isQuad || layer.shaderEnabled;
        if (useShader) {
          const vSrc = (layer.vertexShader || DEFAULT_VFX_VERTEX_SHADER).trim() || DEFAULT_VFX_VERTEX_SHADER;
          const fSrc = (layer.fragmentShader || DEFAULT_VFX_FRAGMENT_SHADER).trim() || DEFAULT_VFX_FRAGMENT_SHADER;
          const check = validateGlslProgram(vSrc, fSrc);
          if (!check.ok && check.error) {
            this.lastShaderError = check.error;
          }
          mat = new THREE.ShaderMaterial({
            uniforms: {
              uTime: { value: 0 },
              uProgress: { value: 0 },
              uDuration: { value: Math.max(0.1, this.data.duration || 3) },
              uSpeed: { value: layer.speed ?? 1 },
              uIntensity: { value: layer.shaderIntensity ?? 1.5 },
              uNoiseScale: { value: layer.shaderNoiseScale ?? 2.5 },
              uScrollSpeed: { value: layer.shaderScrollSpeed ?? 0.8 },
              uColorA: { value: new THREE.Color(layer.shaderColorA || '#38bdf8') },
              uColorB: { value: new THREE.Color(layer.shaderColorB || '#f97316') },
              uOpacity: { value: 1 },
            },
            vertexShader: check.ok ? vSrc : DEFAULT_VFX_VERTEX_SHADER,
            fragmentShader: check.ok ? fSrc : DEFAULT_VFX_FRAGMENT_SHADER,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            wireframe: Boolean(layer.wireframe),
            blending: resolveBlending(layer.blendMode),
          });
        } else {
          mat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(layer.colorStops?.[0]?.color || layer.shaderColorA || '#38bdf8'),
            transparent: true,
            opacity: 0.9,
            depthWrite: false,
            side: THREE.DoubleSide,
            wireframe: Boolean(layer.wireframe),
            blending: resolveBlending(layer.blendMode),
          });
        }
        const mesh = new THREE.Mesh(geo, mat);
        layerGroup.add(mesh);
        rt.meshRt = {
          shape: layer.meshShape || 'ring',
          geo,
          mat,
          mesh,
          shaderKey: useShader ? 'shader' : 'basic',
        };
      }

      this.compiled.push(rt);
    }
  }

  private spawnParticle(pool: ParticlePool, layer: VfxLayer, ov: LayerOverrideState) {
    const i = pool.cursor;
    pool.cursor = (pool.cursor + 1) % pool.max;
    pool.alive[i] = 1;
    pool.age[i] = 0;

    const lifeVar = 1 + (Math.random() * 2 - 1) * Math.max(0, Math.min(0.9, layer.lifetimeVariance || 0));
    pool.life[i] = Math.max(0.08, (layer.lifetime || 1.5) * lifeVar);
    pool.angle[i] = Math.random() * Math.PI * 2;

    const rad = Math.max(0, layer.emitterRadius || 0.25);
    let sx = 0, sy = 0, sz = 0;
    let dx = 0, dy = 1, dz = 0;

    if (layer.emitterShape === 'sphere') {
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const r = Math.cbrt(Math.random()) * rad;
      const k = Math.sqrt(Math.max(0, 1 - u * u));
      sx = k * Math.cos(theta) * r;
      sy = u * r;
      sz = k * Math.sin(theta) * r;
      const len = Math.hypot(sx, sy, sz) || 1;
      dx = sx / len; dy = sy / len; dz = sz / len;
    } else if (layer.emitterShape === 'box') {
      sx = (Math.random() * 2 - 1) * rad;
      sy = (Math.random() * 2 - 1) * rad;
      sz = (Math.random() * 2 - 1) * rad;
    } else if (layer.emitterShape === 'disc' || layer.emitterShape === 'ring') {
      const theta = Math.random() * Math.PI * 2;
      const r = layer.emitterShape === 'ring' ? rad : Math.sqrt(Math.random()) * rad;
      sx = Math.cos(theta) * r;
      sz = Math.sin(theta) * r;
    } else if (layer.emitterShape === 'cone') {
      const theta = Math.random() * Math.PI * 2;
      const spreadA = Math.max(0.05, layer.emitterAngle ?? 0.45);
      const tilt = Math.random() * spreadA;
      dx = Math.sin(tilt) * Math.cos(theta);
      dy = Math.cos(tilt);
      dz = Math.sin(tilt) * Math.sin(theta);
      sx = dx * rad * 0.25;
      sz = dz * rad * 0.25;
    }

    // Apply random spread cone
    const sp = Math.max(0, layer.spread || 0);
    dx += (Math.random() * 2 - 1) * sp;
    dy += (Math.random() * 2 - 1) * sp * 0.5;
    dz += (Math.random() * 2 - 1) * sp;
    const dLen = Math.hypot(dx, dy, dz) || 1;
    dx /= dLen; dy /= dLen; dz /= dLen;

    const spdVar = 1 + (Math.random() * 2 - 1) * Math.max(0, Math.min(0.9, layer.speedVariance || 0));
    const speed = (layer.speed ?? 1) * spdVar * ov.speedMul;

    const i3 = i * 3;
    pool.pos[i3] = sx;
    pool.pos[i3 + 1] = sy;
    pool.pos[i3 + 2] = sz;
    pool.vel[i3] = dx * speed;
    pool.vel[i3 + 1] = dy * speed;
    pool.vel[i3 + 2] = dz * speed;
  }

  triggerBurst(count = 20, layerId: string | 'all' = 'all') {
    for (const rt of this.compiled) {
      if (!rt.layer.enabled || !rt.particles) continue;
      if (layerId !== 'all' && rt.layer.id !== layerId) continue;
      const n = Math.max(1, Math.min(rt.particles.max, Math.round(count * this.densityScale)));
      for (let k = 0; k < n; k++) {
        this.spawnParticle(rt.particles, rt.layer, rt.override);
      }
    }
  }

  setPlaying(playing: boolean | null) {
    this.runtimePlayingOverride = playing;
  }

  reset() {
    this.elapsed = 0;
    this.prevLoopProgress = 0;
    this.burstFiredKeys.clear();
    this.scriptVars = {};
    for (const rt of this.compiled) {
      if (rt.particles) {
        rt.particles.alive.fill(0);
        rt.particles.alphas.fill(0);
        rt.particles.emitCarry = 0;
        rt.particles.geo.attributes.aAlpha.needsUpdate = true;
      }
      if (rt.ribbon) {
        rt.ribbon.trail = [];
        rt.ribbon.headAge = 0;
      }
    }
  }

  seek(timeSec: number) {
    this.reset();
    const target = Math.max(0, timeSec);
    const stepDt = 1 / 30;
    let t = 0;
    while (t < target) {
      const slice = Math.min(stepDt, target - t);
      this.step(slice, undefined, true);
      t += slice;
    }
  }

  getTime(): number {
    return this.elapsed;
  }

  step(dt: number, camera?: THREE.Camera, forceStep = false) {
    const isPlaying = forceStep
      ? true
      : (this.runtimePlayingOverride !== null ? this.runtimePlayingOverride : this.data.playing !== false);

    if (!isPlaying) return;

    const speed = Math.max(0.05, this.data.playbackSpeed || 1);
    const effDt = Math.min(0.05, Math.max(0, dt)) * speed;
    const duration = Math.max(0.2, this.data.duration || 3);

    this.elapsed += effDt;
    if (!this.data.loop && this.elapsed > duration) {
      this.elapsed = duration;
    }
    const loopTime = this.data.loop ? (this.elapsed % duration) : Math.min(this.elapsed, duration);
    const loopProgress = loopTime / duration;
    if (loopProgress < this.prevLoopProgress) {
      this.burstFiredKeys.clear();
    }
    this.prevLoopProgress = loopProgress;

    // Reset per-frame overrides
    for (const rt of this.compiled) {
      rt.override.emissionRateMul = 1;
      rt.override.scaleMul = 1;
      rt.override.speedMul = 1;
      rt.override.intensityMul = 1;
      rt.override.opacityMul = 1;
      rt.override.offsetDelta[0] = 0;
      rt.override.offsetDelta[1] = 0;
      rt.override.offsetDelta[2] = 0;
      rt.override.rotDelta[0] = 0;
      rt.override.rotDelta[1] = 0;
      rt.override.rotDelta[2] = 0;
      rt.override.pendingProgramEmit = 0;
      rt.override.colorOverrideA = null;
      rt.override.colorOverrideB = null;
    }

    // Apply manual Keyframe Tracks
    for (const track of this.data.tracks || []) {
      const val = evaluateTrackValue(track.keys, loopTime);
      if (val === null) continue;
      for (const rt of this.compiled) {
        if (track.layerId !== 'root' && rt.layer.id !== track.layerId) continue;
        this.applyTrackProp(rt.override, track.property, val);
      }
    }

    // Execute user's manual VFX program script if present
    if (this.scriptFn) {
      try {
        const ctx = {
          time: this.elapsed,
          loopTime,
          dt: effDt,
          progress: loopProgress,
          duration,
          vars: this.scriptVars,
          burst: (count = 16, layerId: string | 'all' = 'all') => this.triggerBurst(count, layerId),
          layer: (indexOrName: number | string) => {
            const rt = typeof indexOrName === 'number'
              ? this.compiled[indexOrName]
              : this.compiled.find((c) => c.layer.name === indexOrName || c.layer.id === indexOrName);
            if (!rt) return null;
            return {
              set emissionRate(v: number) { rt.override.emissionRateMul = Math.max(0, v / Math.max(1, rt.layer.emissionRate || 1)); },
              get emissionRate() { return (rt.layer.emissionRate || 0) * rt.override.emissionRateMul; },
              set scale(v: number) { rt.override.scaleMul = v; },
              get scale() { return rt.override.scaleMul; },
              set speed(v: number) { rt.override.speedMul = v; },
              get speed() { return rt.override.speedMul; },
              set intensity(v: number) { rt.override.intensityMul = v; },
              get intensity() { return rt.override.intensityMul; },
              set opacity(v: number) { rt.override.opacityMul = v; },
              get opacity() { return rt.override.opacityMul; },
              set colorA(hex: string) { rt.override.colorOverrideA = hex; },
              set colorB(hex: string) { rt.override.colorOverrideB = hex; },
              setOffset(x: number, y: number, z: number) {
                rt.override.offsetDelta[0] = x;
                rt.override.offsetDelta[1] = y;
                rt.override.offsetDelta[2] = z;
              },
              setRotation(rx: number, ry: number, rz: number) {
                rt.override.rotDelta[0] = rx;
                rt.override.rotDelta[1] = ry;
                rt.override.rotDelta[2] = rz;
              },
              emit(count = 1) { rt.override.pendingProgramEmit += Math.max(0, Math.round(count)); },
            };
          },
        };
        this.scriptFn(ctx);
        this.lastProgramError = null;
      } catch (err) {
        this.lastProgramError = err instanceof Error ? err.message : 'Erro em runtime no script VFX.';
      }
    }

    // Fire scheduled Burst Events
    for (const b of this.data.bursts || []) {
      const bTime = Math.max(0, Math.min(duration, b.time));
      const key = `${b.id}:${bTime.toFixed(3)}`;
      if (!this.burstFiredKeys.has(key) && loopTime >= bTime) {
        this.burstFiredKeys.add(key);
        this.triggerBurst(b.count, b.layerId);
      }
    }

    if (camera) camera.getWorldPosition(_tmpCamPos);
    else _tmpCamPos.set(0, 2, 6);

    // Update each layer
    for (const rt of this.compiled) {
      const l = rt.layer;
      const ov = rt.override;
      rt.group.visible = l.enabled;
      if (!l.enabled) continue;

      rt.group.position.set(
        (l.offset?.[0] ?? 0) + ov.offsetDelta[0],
        (l.offset?.[1] ?? 0) + ov.offsetDelta[1],
        (l.offset?.[2] ?? 0) + ov.offsetDelta[2],
      );
      rt.group.rotation.set(
        (l.rotation?.[0] ?? 0) + ov.rotDelta[0],
        (l.rotation?.[1] ?? 0) + ov.rotDelta[1],
        (l.rotation?.[2] ?? 0) + ov.rotDelta[2],
      );

      if (rt.particles) {
        this.stepParticles(rt.particles, l, ov, effDt);
      } else if (rt.ribbon) {
        this.stepRibbon(rt.ribbon, l, ov, effDt, _tmpCamPos);
      } else if (rt.meshRt) {
        this.stepMesh(rt.meshRt, l, ov, effDt, loopProgress, duration, camera);
      }
    }
  }

  private applyTrackProp(ov: LayerOverrideState, prop: VfxKeyframeProperty, val: number) {
    switch (prop) {
      case 'emissionRate': ov.emissionRateMul = Math.max(0, val); break;
      case 'scale': ov.scaleMul = Math.max(0.01, val); break;
      case 'speed': ov.speedMul = Math.max(0, val); break;
      case 'intensity': ov.intensityMul = Math.max(0, val); break;
      case 'opacity': ov.opacityMul = Math.max(0, Math.min(2, val)); break;
      case 'posX': ov.offsetDelta[0] += val; break;
      case 'posY': ov.offsetDelta[1] += val; break;
      case 'posZ': ov.offsetDelta[2] += val; break;
      case 'rotY': ov.rotDelta[1] += val; break;
      case 'rotZ': ov.rotDelta[2] += val; break;
    }
  }

  private stepParticles(pool: ParticlePool, l: VfxLayer, ov: LayerOverrideState, dt: number) {
    const rate = Math.max(0, (l.emissionRate || 0) * ov.emissionRateMul * this.densityScale);
    pool.emitCarry += rate * dt + ov.pendingProgramEmit * this.densityScale;
    const toSpawn = Math.min(pool.max, Math.floor(pool.emitCarry));
    pool.emitCarry -= toSpawn;
    for (let s = 0; s < toSpawn; s++) {
      this.spawnParticle(pool, l, ov);
    }

    const dragFactor = Math.max(0, 1 - (l.drag || 0) * dt);
    const turb = l.turbulence || 0;
    const freq = l.turbulenceFreq || 1.5;
    const vortex = l.vortex || 0;
    const spin = l.spinSpeed || 0;
    const baseSizeStart = Math.max(0.01, l.sizeStart ?? 0.25);
    const baseSizeEnd = Math.max(0, l.sizeEnd ?? 0.02);

    for (let i = 0; i < pool.max; i++) {
      if (!pool.alive[i]) {
        pool.alphas[i] = 0;
        pool.sizes[i] = 0;
        continue;
      }
      pool.age[i] += dt;
      if (pool.age[i] >= pool.life[i]) {
        pool.alive[i] = 0;
        pool.alphas[i] = 0;
        pool.sizes[i] = 0;
        continue;
      }
      const i3 = i * 3;
      const t = pool.age[i] / pool.life[i];

      // Forces: gravity + curl turbulence + vortex + drag
      pool.vel[i3 + 1] += (l.gravity ?? 0) * dt;
      if (turb > 0.001) {
        const px = pool.pos[i3] * freq + this.elapsed * 1.4;
        const py = pool.pos[i3 + 1] * freq + this.elapsed * 1.1;
        const pz = pool.pos[i3 + 2] * freq + this.elapsed * 0.9;
        pool.vel[i3] += Math.sin(py + pz) * turb * dt * 2.5;
        pool.vel[i3 + 1] += Math.cos(px - pz) * turb * dt * 2.0;
        pool.vel[i3 + 2] += Math.sin(px + py) * turb * dt * 2.5;
      }
      if (Math.abs(vortex) > 0.001) {
        const rx = pool.pos[i3];
        const rz = pool.pos[i3 + 2];
        pool.vel[i3] += -rz * vortex * dt;
        pool.vel[i3 + 2] += rx * vortex * dt;
      }

      pool.vel[i3] *= dragFactor;
      pool.vel[i3 + 1] *= dragFactor;
      pool.vel[i3 + 2] *= dragFactor;

      pool.pos[i3] += pool.vel[i3] * dt;
      pool.pos[i3 + 1] += pool.vel[i3 + 1] * dt;
      pool.pos[i3 + 2] += pool.vel[i3 + 2] * dt;
      pool.angle[i] += spin * dt;

      const curveSize = evaluateVfxCurve(l.sizeCurve, t);
      const lerpBase = baseSizeStart + (baseSizeEnd - baseSizeStart) * t;
      pool.sizes[i] = Math.max(0.01, lerpBase * curveSize * ov.scaleMul);

      const rampAlpha = evaluateVfxColorRamp(l.colorStops, t, _tmpColor);
      const curveAlpha = evaluateVfxCurve(l.alphaCurve, t);
      pool.alphas[i] = Math.max(0, Math.min(1, rampAlpha * curveAlpha * ov.opacityMul));
      pool.colors[i3] = _tmpColor.r * ov.intensityMul;
      pool.colors[i3 + 1] = _tmpColor.g * ov.intensityMul;
      pool.colors[i3 + 2] = _tmpColor.b * ov.intensityMul;
    }

    pool.geo.attributes.position.needsUpdate = true;
    pool.geo.attributes.aColor.needsUpdate = true;
    pool.geo.attributes.aSize.needsUpdate = true;
    pool.geo.attributes.aAlpha.needsUpdate = true;
    pool.geo.attributes.aAngle.needsUpdate = true;
  }

  private stepRibbon(
    pool: RibbonPool,
    l: VfxLayer,
    ov: LayerOverrideState,
    dt: number,
    camPos: THREE.Vector3,
  ) {
    pool.headAge += dt * (l.orbitSpeed || 4.0) * ov.speedMul;
    const r = Math.max(0.05, (l.orbitRadius ?? 0.85) * ov.scaleMul);
    const hx = Math.cos(pool.headAge) * r;
    const hy = Math.sin(pool.headAge * 1.4) * (l.turbulence || 0.25);
    const hz = Math.sin(pool.headAge) * r;
    pool.trail.unshift(new THREE.Vector3(hx, hy, hz));
    if (pool.trail.length > pool.maxPts) pool.trail.length = pool.maxPts;

    const n = pool.trail.length;
    const pos = pool.posAttr.array as Float32Array;
    const col = pool.colAttr.array as Float32Array;
    const halfW = Math.max(0.01, (l.trailWidth || 0.2) * 0.5 * ov.scaleMul);

    for (let i = 0; i < pool.maxPts; i++) {
      const idx = Math.min(i, Math.max(0, n - 1));
      const p = pool.trail[idx] || _tmpVecA.set(0, 0, 0);
      const next = pool.trail[Math.min(idx + 1, Math.max(0, n - 1))] || p;
      const t = pool.maxPts > 1 ? i / (pool.maxPts - 1) : 0;

      _tmpVecB.subVectors(p, next);
      if (_tmpVecB.lengthSq() < 1e-6) _tmpVecB.set(0, 1, 0);
      _tmpVecC.subVectors(camPos, p).cross(_tmpVecB).normalize();
      if (_tmpVecC.lengthSq() < 1e-6) _tmpVecC.set(0, 1, 0);

      const width = halfW * Math.max(0.02, 1 - t) * evaluateVfxCurve(l.sizeCurve, t);
      const alpha = evaluateVfxColorRamp(l.colorStops, t, _tmpColor) * evaluateVfxCurve(l.alphaCurve, t) * ov.opacityMul;

      const v0 = i * 6;
      pos[v0] = p.x + _tmpVecC.x * width;
      pos[v0 + 1] = p.y + _tmpVecC.y * width;
      pos[v0 + 2] = p.z + _tmpVecC.z * width;
      pos[v0 + 3] = p.x - _tmpVecC.x * width;
      pos[v0 + 4] = p.y - _tmpVecC.y * width;
      pos[v0 + 5] = p.z - _tmpVecC.z * width;

      const cr = _tmpColor.r * alpha * ov.intensityMul;
      const cg = _tmpColor.g * alpha * ov.intensityMul;
      const cb = _tmpColor.b * alpha * ov.intensityMul;
      col[v0] = cr; col[v0 + 1] = cg; col[v0 + 2] = cb;
      col[v0 + 3] = cr; col[v0 + 4] = cg; col[v0 + 5] = cb;
    }

    pool.posAttr.needsUpdate = true;
    pool.colAttr.needsUpdate = true;
  }

  private stepMesh(
    rt: MeshLayerRuntime,
    l: VfxLayer,
    ov: LayerOverrideState,
    dt: number,
    loopProgress: number,
    duration: number,
    camera?: THREE.Camera,
  ) {
    const isQuad = l.kind === 'shader_quad';
    if (isQuad && camera) {
      rt.mesh.quaternion.copy(camera.quaternion);
    } else {
      rt.mesh.rotation.x += (l.rotSpeed?.[0] ?? 0) * dt * ov.speedMul;
      rt.mesh.rotation.y += (l.rotSpeed?.[1] ?? 0) * dt * ov.speedMul;
      rt.mesh.rotation.z += (l.rotSpeed?.[2] ?? 0) * dt * ov.speedMul;
    }

    const s0 = l.scaleStart ?? 0.3;
    const s1 = l.scaleEnd ?? 1.6;
    const scaleCurveVal = evaluateVfxCurve(l.sizeCurve, loopProgress);
    const s = Math.max(0.01, (s0 + (s1 - s0) * loopProgress) * scaleCurveVal * ov.scaleMul);
    rt.mesh.scale.setScalar(s);

    const rampAlpha = evaluateVfxColorRamp(l.colorStops, loopProgress, _tmpColor);
    const alpha = Math.max(0, Math.min(1, rampAlpha * evaluateVfxCurve(l.alphaCurve, loopProgress) * ov.opacityMul));

    if (rt.mat instanceof THREE.ShaderMaterial) {
      const u = rt.mat.uniforms;
      u.uTime.value = this.elapsed;
      u.uProgress.value = loopProgress;
      u.uDuration.value = duration;
      u.uSpeed.value = (l.speed ?? 1) * ov.speedMul;
      u.uIntensity.value = (l.shaderIntensity ?? 1.5) * ov.intensityMul;
      u.uNoiseScale.value = l.shaderNoiseScale ?? 2.5;
      u.uScrollSpeed.value = l.shaderScrollSpeed ?? 0.8;
      u.uColorA.value.set(ov.colorOverrideA || l.shaderColorA || '#38bdf8');
      u.uColorB.value.set(ov.colorOverrideB || l.shaderColorB || '#f97316');
      u.uOpacity.value = Math.max(0, Math.min(1, alpha));
    } else if (rt.mat instanceof THREE.MeshBasicMaterial) {
      _tmpColor2.copy(_tmpColor).multiplyScalar(ov.intensityMul);
      rt.mat.color.copy(_tmpColor2);
      rt.mat.opacity = alpha;
    }
  }

  private disposeLayers() {
    for (const rt of this.compiled) {
      if (rt.particles) {
        rt.particles.geo.dispose();
        rt.particles.mat.dispose();
      }
      if (rt.ribbon) {
        rt.ribbon.geo.dispose();
        rt.ribbon.mat.dispose();
      }
      if (rt.meshRt) {
        rt.meshRt.geo.dispose();
        rt.meshRt.mat.dispose();
      }
      this.group.remove(rt.group);
    }
    this.compiled = [];
  }

  dispose() {
    this.disposeLayers();
  }
}
