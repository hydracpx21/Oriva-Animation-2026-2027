import * as THREE from 'three';
import type { ID, MaterialData, ShaderLink, ShaderNode, TextureAsset } from '../../types';
import { uid } from '../../lib/utils';
import { downscaleImageForVram } from '../core/performanceOptimizer';

export type PortType = 'color' | 'scalar' | 'vector' | 'texture' | 'shader';

export interface PortDef {
  key: string;
  label: string;
  type: PortType;
}

export interface NodeDef {
  title: string;
  inputs: PortDef[];
  outputs: PortDef[];
  defaults: Record<string, number | string | boolean>;
  width: number;
}

export const NODE_DEFS: Record<string, NodeDef> = {
  output: {
    title: 'Saída de superfície',
    inputs: [{ key: 'surface', label: 'Superfície', type: 'shader' }],
    outputs: [],
    defaults: {},
    width: 190,
  },
  principled: {
    title: 'Principado BSDF',
    inputs: [
      { key: 'baseColor', label: 'Cor base', type: 'color' },
      { key: 'roughness', label: 'Rugosidade', type: 'scalar' },
      { key: 'metallic', label: 'Metalicidade', type: 'scalar' },
      { key: 'emission', label: 'Emissão', type: 'color' },
      { key: 'emissionStrength', label: 'Força emissão', type: 'scalar' },
      { key: 'alpha', label: 'Opacidade', type: 'scalar' },
      { key: 'normal', label: 'Normal', type: 'vector' },
    ],
    outputs: [{ key: 'bsdf', label: 'BSDF', type: 'shader' }],
    defaults: {
      baseColor: '#b8bfcc', roughness: 0.5, metallic: 0, emission: '#000000',
      emissionStrength: 0, alpha: 1,
    },
    width: 220,
  },
  image: {
    title: 'Textura de imagem',
    inputs: [{ key: 'uv', label: 'UV', type: 'vector' }],
    outputs: [{ key: 'color', label: 'Cor', type: 'color' }, { key: 'alpha', label: 'Alfa', type: 'scalar' }],
    defaults: { assetId: '', scale: 1 },
    width: 200,
  },
  noise: {
    title: 'Textura de ruído',
    inputs: [{ key: 'uv', label: 'UV', type: 'vector' }],
    outputs: [{ key: 'color', label: 'Cor', type: 'color' }, { key: 'fac', label: 'Fator', type: 'scalar' }],
    defaults: { scale: 5, detail: 3, distortion: 0.2, colorA: '#000000', colorB: '#ffffff' },
    width: 200,
  },
  checker: {
    title: 'Textura xadrez',
    inputs: [{ key: 'uv', label: 'UV', type: 'vector' }],
    outputs: [{ key: 'color', label: 'Cor', type: 'color' }, { key: 'fac', label: 'Fator', type: 'scalar' }],
    defaults: { scale: 8, colorA: '#111111', colorB: '#dddddd' },
    width: 200,
  },
  gradient: {
    title: 'Gradiente',
    inputs: [{ key: 'uv', label: 'UV', type: 'vector' }],
    outputs: [{ key: 'color', label: 'Cor', type: 'color' }, { key: 'fac', label: 'Fator', type: 'scalar' }],
    defaults: { colorA: '#0b1020', colorB: '#7c5cff', angle: 0 },
    width: 200,
  },
  voronoi: {
    title: 'Voronoi',
    inputs: [{ key: 'uv', label: 'UV', type: 'vector' }],
    outputs: [{ key: 'color', label: 'Cor', type: 'color' }, { key: 'fac', label: 'Fator', type: 'scalar' }],
    defaults: { scale: 6, jitter: 0.5, colorA: '#000000', colorB: '#ffffff' },
    width: 200,
  },
  brick: {
    title: 'Tijolos',
    inputs: [{ key: 'uv', label: 'UV', type: 'vector' }],
    outputs: [{ key: 'color', label: 'Cor', type: 'color' }, { key: 'fac', label: 'Fator', type: 'scalar' }],
    defaults: { scaleX: 6, scaleY: 12, mortar: 0.06, colorA: '#8a3b2e', colorB: '#5c241b', mortarColor: '#d8d2c4' },
    width: 210,
  },
  colorRamp: {
    title: 'Rampa de cor',
    inputs: [{ key: 'factor', label: 'Fator', type: 'scalar' }],
    outputs: [{ key: 'color', label: 'Cor', type: 'color' }],
    defaults: { posA: 0, colorA: '#000000', posB: 0.5, colorB: '#ff6a00', posC: 1, colorC: '#ffffff' },
    width: 200,
  },
  mix: {
    title: 'Misturar',
    inputs: [
      { key: 'a', label: 'A', type: 'color' },
      { key: 'b', label: 'B', type: 'color' },
      { key: 'factor', label: 'Fator', type: 'scalar' },
    ],
    outputs: [{ key: 'color', label: 'Cor', type: 'color' }],
    defaults: { factor: 0.5, blend: 'mix', colorA: '#ffffff', colorB: '#000000' },
    width: 190,
  },
  math: {
    title: 'Matemática',
    inputs: [{ key: 'a', label: 'A', type: 'scalar' }, { key: 'b', label: 'B', type: 'scalar' }],
    outputs: [{ key: 'value', label: 'Valor', type: 'scalar' }],
    defaults: { op: 'multiply', valueA: 1, valueB: 1 },
    width: 190,
  },
  uv: {
    title: 'Coordenadas UV',
    inputs: [],
    outputs: [{ key: 'uv', label: 'UV', type: 'vector' }],
    defaults: {},
    width: 170,
  },
  mapping: {
    title: 'Mapeamento',
    inputs: [{ key: 'uv', label: 'UV', type: 'vector' }],
    outputs: [{ key: 'uv', label: 'UV', type: 'vector' }],
    defaults: { scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0 },
    width: 200,
  },
  bump: {
    title: 'Relevo (bump)',
    inputs: [{ key: 'height', label: 'Altura', type: 'scalar' }],
    outputs: [{ key: 'normal', label: 'Normal', type: 'vector' }],
    defaults: { strength: 0.6 },
    width: 190,
  },
  value: {
    title: 'Valor',
    inputs: [],
    outputs: [{ key: 'value', label: 'Valor', type: 'scalar' }],
    defaults: { value: 1 },
    width: 160,
  },
};

export function createNode(type: string, x: number, y: number): ShaderNode {
  const def = NODE_DEFS[type];
  return {
    id: uid('node_'),
    type: type as ShaderNode['type'],
    x, y,
    params: { ...(def?.defaults ?? {}) },
  };
}

export function createDefaultGraph(mat: MaterialData): { nodes: ShaderNode[]; links: ShaderLink[] } {
  const out = createNode('output', 660, 150);
  const bsdf = createNode('principled', 300, 130);
  bsdf.params.baseColor = mat.color;
  bsdf.params.roughness = mat.roughness;
  bsdf.params.metallic = mat.metallic;
  bsdf.params.emission = mat.emissive;
  bsdf.params.emissionStrength = mat.emissiveIntensity;
  bsdf.params.alpha = mat.opacity;
  return {
    nodes: [bsdf, out],
    links: [{ id: uid('lnk_'), from: bsdf.id, fromPort: 'bsdf', to: out.id, toPort: 'surface' }],
  };
}

/* ------------------------------------------------------------------ */
/* Procedural texture generation                                       */
/* ------------------------------------------------------------------ */

const SIZE = 512;

function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const v = parseInt(n || '000000', 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

const mixc = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function hash2(x: number, y: number): number {
  let h = x * 374761393 + y * 668265263;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

function vnoise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
}

function fbm2(x: number, y: number, octaves: number): number {
  let v = 0, amp = 0.5, f = 1;
  for (let i = 0; i < octaves; i++) { v += vnoise(x * f, y * f) * amp; f *= 2; amp *= 0.5; }
  return v;
}

function canvasTexture(draw: (ctx: CanvasRenderingContext2D, size: number) => void, srgb: boolean, repeat = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const ctx = c.getContext('2d')!;
  draw(ctx, SIZE);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 16;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

type EvalValue = {
  texture?: THREE.Texture;
  color?: [number, number, number];
  scalar?: number;
  alpha?: number;
  uvScale?: [number, number];
  uvOffset?: [number, number];
};

interface EvalCtx {
  nodes: Map<string, ShaderNode>;
  links: ShaderLink[];
  textures: TextureAsset[];
  imageCache: Map<string, THREE.Texture>;
  maxAnisotropy: number;
  textureOpts?: TextureCompileOptions;
  depth: number;
}

function incoming(ctx: EvalCtx, nodeId: string, port: string): ShaderLink | undefined {
  return ctx.links.find((l) => l.to === nodeId && l.toPort === port);
}

function sourceValue(ctx: EvalCtx, link: ShaderLink): EvalValue {
  return evalNode(ctx, link.from, link.fromPort);
}

function paramColor(node: ShaderNode, key: string, fallback = '#ffffff'): [number, number, number] {
  return hexRgb(String(node.params[key] ?? fallback));
}

function inputColor(ctx: EvalCtx, node: ShaderNode, port: string, fallbackKey: string): EvalValue {
  const link = incoming(ctx, node.id, port);
  if (link) return sourceValue(ctx, link);
  return { color: paramColor(node, fallbackKey) };
}

function inputScalar(ctx: EvalCtx, node: ShaderNode, port: string, fallbackKey: string, def = 1): EvalValue {
  const link = incoming(ctx, node.id, port);
  if (link) return sourceValue(ctx, link);
  return { scalar: Number(node.params[fallbackKey] ?? def) };
}

function drawTextureFromValue(ctx: EvalCtx, v: EvalValue, srgb = true, repeat = 1): THREE.CanvasTexture {
  if (v.texture) {
    const clone = v.texture.clone();
    clone.repeat.set(repeat, repeat);
    clone.wrapS = clone.wrapT = THREE.RepeatWrapping;
    clone.needsUpdate = true;
    return clone as THREE.CanvasTexture;
  }
  const c = v.color ?? [1, 1, 1];
  const scalar = v.scalar ?? 0;
  return canvasTexture((g) => {
    g.fillStyle = `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
    g.fillRect(0, 0, SIZE, SIZE);
    if (v.scalar !== undefined) {
      const val = Math.round(scalar * 255);
      g.fillStyle = `rgb(${val},${val},${val})`;
      g.fillRect(0, 0, SIZE, SIZE);
    }
  }, srgb, repeat);
}

function evalNode(ctx: EvalCtx, nodeId: string, port: string): EvalValue {
  if (ctx.depth > 32) return { color: [1, 1, 1] };
  const node = ctx.nodes.get(nodeId);
  if (!node) return { color: [1, 1, 1] };
  ctx.depth++;
  try {
    const p = node.params;
    const readUv = (): { scale: [number, number]; offset: [number, number] } => {
      const link = incoming(ctx, node.id, 'uv');
      if (!link) return { scale: [1, 1], offset: [0, 0] };
      const uvVal = sourceValue(ctx, link);
      return {
        scale: uvVal.uvScale ?? [1, 1],
        offset: uvVal.uvOffset ?? [0, 0],
      };
    };
    const applyUv = (tex: THREE.Texture, uv: { scale: [number, number]; offset: [number, number] }, mul = 1) => {
      tex.repeat.set(uv.scale[0] * mul, uv.scale[1] * mul);
      tex.offset.set(uv.offset[0], uv.offset[1]);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.needsUpdate = true;
      return tex;
    };

    switch (node.type) {
      case 'value':
        return { scalar: Number(p.value ?? 1) };
      case 'uv':
        return { color: [1, 1, 1], uvScale: [1, 1], uvOffset: [0, 0] };
      case 'mapping': {
        const base = readUv();
        const sx = Number(p.scaleX ?? 1);
        const sy = Number(p.scaleY ?? 1);
        const ox = Number(p.offsetX ?? 0);
        const oy = Number(p.offsetY ?? 0);
        return {
          color: [1, 1, 1],
          uvScale: [base.scale[0] * sx, base.scale[1] * sy],
          uvOffset: [base.offset[0] + ox, base.offset[1] + oy],
        };
      }
      case 'noise': {
        const scale = Math.max(0.5, Number(p.scale ?? 5));
        const detail = Math.max(1, Number(p.detail ?? 3));
        const distortion = Number(p.distortion ?? 0.2);
        const ca = paramColor(node, 'colorA', '#000000');
        const cb = paramColor(node, 'colorB', '#ffffff');
        const tex = canvasTexture((g) => {
          const img = g.createImageData(SIZE, SIZE);
          for (let y = 0; y < SIZE; y++) {
            for (let x = 0; x < SIZE; x++) {
              const nx = (x / SIZE) * scale;
              const ny = (y / SIZE) * scale;
              const d = distortion * fbm2(nx * 0.7, ny * 0.7, 2);
              const n = Math.min(1, Math.max(0, fbm2(nx + d, ny + d, detail)));
              const c = mixc(ca, cb, n);
              const i = (y * SIZE + x) * 4;
              img.data[i] = c[0] * 255; img.data[i + 1] = c[1] * 255; img.data[i + 2] = c[2] * 255; img.data[i + 3] = 255;
            }
          }
          g.putImageData(img, 0, 0);
        }, true);
        applyUv(tex, readUv());
        return { texture: tex, color: cb };
      }
      case 'checker': {
        const scale = Math.max(1, Number(p.scale ?? 8));
        const ca = paramColor(node, 'colorA', '#111111');
        const cb = paramColor(node, 'colorB', '#dddddd');
        const tex = canvasTexture((g) => {
          const cell = SIZE / scale;
          for (let y = 0; y < scale; y++) {
            for (let x = 0; x < scale; x++) {
              const c = (x + y) % 2 ? cb : ca;
              g.fillStyle = `rgb(${c[0] * 255},${c[1] * 255},${c[2] * 255})`;
              g.fillRect(x * cell, y * cell, cell + 1, cell + 1);
            }
          }
        }, true);
        applyUv(tex, readUv());
        return { texture: tex, color: cb };
      }
      case 'gradient': {
        const ca = paramColor(node, 'colorA', '#000000');
        const cb = paramColor(node, 'colorB', '#ffffff');
        const angle = Number(p.angle ?? 0);
        const tex = canvasTexture((g) => {
          const rad = (angle * Math.PI) / 180;
          const x = Math.cos(rad) * SIZE, y = Math.sin(rad) * SIZE;
          const grad = g.createLinearGradient(SIZE / 2 - x / 2, SIZE / 2 - y / 2, SIZE / 2 + x / 2, SIZE / 2 + y / 2);
          grad.addColorStop(0, `rgb(${ca[0] * 255},${ca[1] * 255},${ca[2] * 255})`);
          grad.addColorStop(1, `rgb(${cb[0] * 255},${cb[1] * 255},${cb[2] * 255})`);
          g.fillStyle = grad;
          g.fillRect(0, 0, SIZE, SIZE);
        }, true);
        applyUv(tex, readUv());
        return { texture: tex, color: cb };
      }
      case 'voronoi': {
        const scale = Math.max(1, Number(p.scale ?? 6));
        const jitter = Number(p.jitter ?? 0.5);
        const ca = paramColor(node, 'colorA', '#000000');
        const cb = paramColor(node, 'colorB', '#ffffff');
        const pts: Array<[number, number]> = [];
        for (let i = 0; i < scale * scale; i++) {
          pts.push([(i % scale) + 0.5 + (hash2(i, 3) - 0.5) * jitter, Math.floor(i / scale) + 0.5 + (hash2(i, 9) - 0.5) * jitter]);
        }
        const tex = canvasTexture((g) => {
          const img = g.createImageData(SIZE, SIZE);
          for (let y = 0; y < SIZE; y++) {
            for (let x = 0; x < SIZE; x++) {
              const px = (x / SIZE) * scale, py = (y / SIZE) * scale;
              let d1 = 1e9, d2 = 1e9;
              for (const [qx, qy] of pts) {
                const d = Math.hypot(px - qx, py - qy);
                if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
              }
              const edge = Math.min(1, (d2 - d1) * 2.2);
              const c = mixc(ca, cb, edge);
              const i = (y * SIZE + x) * 4;
              img.data[i] = c[0] * 255; img.data[i + 1] = c[1] * 255; img.data[i + 2] = c[2] * 255; img.data[i + 3] = 255;
            }
          }
          g.putImageData(img, 0, 0);
        }, true);
        applyUv(tex, readUv());
        return { texture: tex, color: cb };
      }
      case 'brick': {
        const sx = Math.max(1, Number(p.scaleX ?? 6));
        const sy = Math.max(1, Number(p.scaleY ?? 12));
        const mortar = Number(p.mortar ?? 0.06);
        const ca = paramColor(node, 'colorA', '#8a3b2e');
        const cb = paramColor(node, 'colorB', '#5c241b');
        const mc = paramColor(node, 'mortarColor', '#d8d2c4');
        const tex = canvasTexture((g) => {
          const img = g.createImageData(SIZE, SIZE);
          for (let y = 0; y < SIZE; y++) {
            for (let x = 0; x < SIZE; x++) {
              const bx = (x / SIZE) * sx;
              const by = (y / SIZE) * sy;
              const row = Math.floor(by);
              const offset = row % 2 ? 0.5 : 0;
              const fx = bx + offset - Math.floor(bx + offset);
              const fy = by - row;
              const isMortar = fx < mortar || fy < mortar;
              const tint = hash2(row, Math.floor(bx + offset));
              const c = isMortar ? mc : mixc(ca, cb, tint);
              const i = (y * SIZE + x) * 4;
              img.data[i] = c[0] * 255; img.data[i + 1] = c[1] * 255; img.data[i + 2] = c[2] * 255; img.data[i + 3] = 255;
            }
          }
          g.putImageData(img, 0, 0);
        }, true);
        applyUv(tex, readUv());
        return { texture: tex, color: ca };
      }
      case 'image': {
        const asset = ctx.textures.find((t) => t.id === String(p.assetId));
        if (!asset) return { color: [1, 1, 1] };
        const maxTexSize = ctx.textureOpts?.maxTextureSize ?? 0;
        const isNearest = ctx.textureOpts?.textureFilter === 'nearest';
        const wantMipmaps = !isNearest && (ctx.textureOpts?.generateMipmaps ?? true);
        const minFilter = isNearest
          ? THREE.NearestFilter
          : wantMipmaps
            ? THREE.LinearMipmapLinearFilter
            : THREE.LinearFilter;
        const magFilter = isNearest ? THREE.NearestFilter : THREE.LinearFilter;
        const key = `${asset.id}:srgb:${maxTexSize}`;
        let tex = ctx.imageCache.get(key);
        if (!tex) {
          const pendingClones: THREE.Texture[] = [];
          tex = new THREE.TextureLoader().load(asset.dataUrl, (loaded) => {
            if (maxTexSize > 0 && loaded.image) {
              const scaled = downscaleImageForVram(loaded.image, maxTexSize);
              if (scaled) loaded.image = scaled;
            }
            loaded.needsUpdate = true;
            if (loaded.source) loaded.source.needsUpdate = true;
            for (const c of pendingClones) {
              c.image = loaded.image;
              if (c.source) c.source.needsUpdate = true;
              c.needsUpdate = true;
            }
            pendingClones.length = 0;
          });
          tex.userData.__pendingClones = pendingClones;
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.flipY = asset.flipY ?? true;
          tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
          tex.generateMipmaps = wantMipmaps;
          tex.minFilter = minFilter;
          tex.magFilter = magFilter;
          tex.anisotropy = Math.max(1, Math.min(16, ctx.maxAnisotropy));
          ctx.imageCache.set(key, tex);
        }
        const clone = tex.clone();
        clone.flipY = asset.flipY ?? true;
        clone.colorSpace = THREE.SRGBColorSpace;
        clone.generateMipmaps = wantMipmaps;
        clone.minFilter = minFilter;
        clone.magFilter = magFilter;
        clone.anisotropy = Math.max(1, Math.min(16, ctx.maxAnisotropy));
        const imgEl = clone.image as HTMLImageElement | undefined;
        const isReady = Boolean(imgEl) && (typeof HTMLImageElement !== 'undefined' && imgEl instanceof HTMLImageElement
          ? imgEl.complete && imgEl.naturalWidth > 0
          : true);
        if (!isReady && Array.isArray(tex.userData.__pendingClones)) {
          (tex.userData.__pendingClones as THREE.Texture[]).push(clone);
        }
        applyUv(clone, readUv(), Number(p.scale ?? 1));
        return { texture: clone, color: [1, 1, 1] };
      }
      case 'colorRamp': {
        const input = inputScalar(ctx, node, 'factor', 'factor', 0.5);
        const pa = Number(p.posA ?? 0), pb = Number(p.posB ?? 0.5), pc = Number(p.posC ?? 1);
        const ca = paramColor(node, 'colorA', '#000000');
        const cb = paramColor(node, 'colorB', '#ff6a00');
        const cc = paramColor(node, 'colorC', '#ffffff');
        const ramp = (t: number): [number, number, number] => {
          if (t <= pb) {
            const k = pb === pa ? 0 : (t - pa) / (pb - pa);
            return mixc(ca, cb, Math.max(0, Math.min(1, k)));
          }
          const k = pc === pb ? 0 : (t - pb) / (pc - pb);
          return mixc(cb, cc, Math.max(0, Math.min(1, k)));
        };
        if (input.texture) {
          const src = input.texture.image as HTMLCanvasElement;
          const tex = canvasTexture((g) => {
            const tmp = document.createElement('canvas');
            tmp.width = SIZE; tmp.height = SIZE;
            const tctx = tmp.getContext('2d')!;
            tctx.drawImage(src, 0, 0, SIZE, SIZE);
            const data = tctx.getImageData(0, 0, SIZE, SIZE);
            const img = g.createImageData(SIZE, SIZE);
            for (let i = 0; i < data.data.length; i += 4) {
              const t = data.data[i] / 255;
              const c = ramp(t);
              img.data[i] = c[0] * 255; img.data[i + 1] = c[1] * 255; img.data[i + 2] = c[2] * 255; img.data[i + 3] = 255;
            }
            g.putImageData(img, 0, 0);
          }, true);
          return { texture: tex, color: ramp(input.scalar ?? 0.5) };
        }
        return { color: ramp(input.scalar ?? 0.5) };
      }
      case 'mix': {
        const a = inputColor(ctx, node, 'a', 'colorA');
        const b = inputColor(ctx, node, 'b', 'colorB');
        const fac = inputScalar(ctx, node, 'factor', 'factor', 0.5);
        const blend = String(p.blend ?? 'mix');
        const f = fac.scalar ?? 0.5;
        const apply = (x: [number, number, number], y: [number, number, number]): [number, number, number] => {
          if (blend === 'multiply') return mixc(x, [x[0] * y[0], x[1] * y[1], x[2] * y[2]], f);
          if (blend === 'add') return [x[0] + y[0] * f, x[1] + y[1] * f, x[2] + y[2] * f];
          if (blend === 'screen') return mixc(x, [1 - (1 - x[0]) * (1 - y[0]), 1 - (1 - x[1]) * (1 - y[1]), 1 - (1 - x[2]) * (1 - y[2])], f);
          return mixc(x, y, f);
        };
        if (a.texture || b.texture) {
          const at = drawTextureFromValue(ctx, a);
          const bt = drawTextureFromValue(ctx, b);
          const tex = canvasTexture((g) => {
            const ac = document.createElement('canvas'); ac.width = ac.height = SIZE;
            const bc = document.createElement('canvas'); bc.width = bc.height = SIZE;
            const actx = ac.getContext('2d')!; const bctx = bc.getContext('2d')!;
            actx.drawImage(at.image as HTMLCanvasElement, 0, 0, SIZE, SIZE);
            bctx.drawImage(bt.image as HTMLCanvasElement, 0, 0, SIZE, SIZE);
            const ad = actx.getImageData(0, 0, SIZE, SIZE).data;
            const bd = bctx.getImageData(0, 0, SIZE, SIZE).data;
            const img = g.createImageData(SIZE, SIZE);
            for (let i = 0; i < ad.length; i += 4) {
              const x: [number, number, number] = [ad[i] / 255, ad[i + 1] / 255, ad[i + 2] / 255];
              const y: [number, number, number] = [bd[i] / 255, bd[i + 1] / 255, bd[i + 2] / 255];
              const c = apply(x, y);
              img.data[i] = c[0] * 255; img.data[i + 1] = c[1] * 255; img.data[i + 2] = c[2] * 255; img.data[i + 3] = 255;
            }
            g.putImageData(img, 0, 0);
          }, true);
          return { texture: tex, color: apply(a.color ?? [1, 1, 1], b.color ?? [0, 0, 0]) };
        }
        return { color: apply(a.color ?? [1, 1, 1], b.color ?? [0, 0, 0]) };
      }
      case 'math': {
        const a = inputScalar(ctx, node, 'a', 'valueA', 1);
        const b = inputScalar(ctx, node, 'b', 'valueB', 1);
        const av = a.scalar ?? 1, bv = b.scalar ?? 1;
        let out = 0;
        switch (p.op) {
          case 'add': out = av + bv; break;
          case 'subtract': out = av - bv; break;
          case 'divide': out = bv === 0 ? 0 : av / bv; break;
          case 'power': out = Math.pow(av, bv); break;
          case 'min': out = Math.min(av, bv); break;
          case 'max': out = Math.max(av, bv); break;
          default: out = av * bv;
        }
        return { scalar: out };
      }
      case 'bump': {
        const h = inputScalar(ctx, node, 'height', 'height', 0.5);
        const strength = Number(p.strength ?? 0.6);
        const heightTex = h.texture;
        const tex = canvasTexture((g) => {
          let data: Uint8ClampedArray;
          if (heightTex) {
            const c = document.createElement('canvas'); c.width = c.height = SIZE;
            const cx = c.getContext('2d')!;
            cx.drawImage(heightTex.image as HTMLCanvasElement, 0, 0, SIZE, SIZE);
            data = cx.getImageData(0, 0, SIZE, SIZE).data;
          } else {
            data = new Uint8ClampedArray(SIZE * SIZE * 4).fill(128);
          }
          const img = g.createImageData(SIZE, SIZE);
          const hAt = (x: number, y: number) => data[((y + SIZE) % SIZE * SIZE + (x + SIZE) % SIZE) * 4] / 255;
          for (let y = 0; y < SIZE; y++) {
            for (let x = 0; x < SIZE; x++) {
              const dx = (hAt(x + 1, y) - hAt(x - 1, y)) * strength * 3;
              const dy = (hAt(x, y + 1) - hAt(x, y - 1)) * strength * 3;
              const nx = -dx, ny = -dy, nz = 1;
              const l = Math.hypot(nx, ny, nz);
              const i = (y * SIZE + x) * 4;
              img.data[i] = ((nx / l) * 0.5 + 0.5) * 255;
              img.data[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
              img.data[i + 2] = ((nz / l) * 0.5 + 0.5) * 255;
              img.data[i + 3] = 255;
            }
          }
          g.putImageData(img, 0, 0);
        }, false);
        return { texture: tex, color: [0.5, 0.5, 1] };
      }
      default:
        return { color: [0.8, 0.8, 0.8] };
    }
  } finally {
    ctx.depth--;
  }
}

export interface CompiledMaterial {
  material: THREE.MeshPhysicalMaterial;
  textures: THREE.Texture[];
}

export interface TextureCompileOptions {
  maxTextureSize?: number;
  textureFilter?: 'linear' | 'nearest';
  generateMipmaps?: boolean;
  transmissionEnabled?: boolean;
}

export function compileMaterial(
  mat: MaterialData,
  textureAssets: TextureAsset[],
  imageCache: Map<string, THREE.Texture>,
  maxAnisotropy = 8,
  textureOpts?: TextureCompileOptions,
): CompiledMaterial {
  const allowTransmission = textureOpts?.transmissionEnabled ?? true;
  const rawTransmission = Math.max(0, Math.min(1, mat.transmission ?? 0));
  const transmissionVal = allowTransmission ? rawTransmission : 0;
  const fallbackAlpha = !allowTransmission && rawTransmission > 0.02
    ? Math.max(0.18, Math.min(mat.opacity, 1 - rawTransmission * 0.72))
    : mat.opacity;
  const isTransparent = mat.transparent || fallbackAlpha < 0.995;
  const phys = new THREE.MeshPhysicalMaterial({
    color: mat.color,
    roughness: mat.roughness,
    metalness: mat.metallic,
    emissive: mat.emissive,
    emissiveIntensity: mat.emissiveIntensity,
    opacity: fallbackAlpha,
    transparent: isTransparent,
    depthWrite: !isTransparent && transmissionVal < 0.02,
    side: mat.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    flatShading: mat.flatShading,
    wireframe: mat.wireframe,
    vertexColors: Boolean(mat.vertexColors),
    clearcoat: Math.max(0, Math.min(1, mat.clearcoat ?? 0)),
    clearcoatRoughness: Math.max(0, Math.min(1, mat.clearcoatRoughness ?? 0.08)),
    transmission: transmissionVal,
    ior: Math.max(1.0, Math.min(2.5, mat.ior ?? 1.5)),
    thickness: allowTransmission ? Math.max(0, Math.min(10, mat.thickness ?? 0.4)) : 0,
    sheen: Math.max(0, Math.min(1, mat.sheen ?? 0)),
    sheenRoughness: Math.max(0, Math.min(1, mat.sheenRoughness ?? 0.5)),
    sheenColor: new THREE.Color(mat.sheenColor ?? '#ffffff'),
    anisotropy: Math.max(0, Math.min(1, mat.anisotropy ?? 0)),
    iridescence: Math.max(0, Math.min(1, mat.iridescence ?? 0)),
    specularIntensity: Math.max(0, Math.min(1, mat.specularIntensity ?? 1)),
    envMapIntensity: Math.max(0, Math.min(3, mat.envMapIntensity ?? 1)),
  });

  const out: CompiledMaterial = {
    material: phys,
    textures: [],
  };

  if (mat.nodes && mat.nodes.nodes.length) {
    const ctx: EvalCtx = {
      nodes: new Map(mat.nodes.nodes.map((n) => [n.id, n])),
      links: mat.nodes.links,
      textures: textureAssets,
      imageCache,
      maxAnisotropy,
      textureOpts,
      depth: 0,
    };
    const output = mat.nodes.nodes.find((n) => n.type === 'output');
    if (output) {
      const surfaceLink = incoming(ctx, output.id, 'surface');
      if (surfaceLink) {
        const bsdf = ctx.nodes.get(surfaceLink.from);
        if (bsdf && bsdf.type === 'principled') {
          const base = inputColor(ctx, bsdf, 'baseColor', 'baseColor');
          const rough = inputScalar(ctx, bsdf, 'roughness', 'roughness', 0.5);
          const metal = inputScalar(ctx, bsdf, 'metallic', 'metallic', 0);
          const emis = inputColor(ctx, bsdf, 'emission', 'emission');
          const emisStr = inputScalar(ctx, bsdf, 'emissionStrength', 'emissionStrength', 0);
          const alpha = inputScalar(ctx, bsdf, 'alpha', 'alpha', 1);
          const normalLink = incoming(ctx, bsdf.id, 'normal');

          const m = out.material;
          if (base.texture) {
            m.map = base.texture;
            out.textures.push(base.texture);
            m.color.set('#ffffff');
          } else if (base.color) {
            m.color.setRGB(base.color[0], base.color[1], base.color[2], THREE.SRGBColorSpace);
          }
          if (rough.texture) { m.roughnessMap = rough.texture; out.textures.push(rough.texture); }
          m.roughness = rough.scalar ?? 0.5;
          if (metal.texture) { m.metalnessMap = metal.texture; out.textures.push(metal.texture); }
          m.metalness = metal.scalar ?? 0;
          if (emis.color) m.emissive.setRGB(emis.color[0], emis.color[1], emis.color[2], THREE.SRGBColorSpace);
          m.emissiveIntensity = emisStr.scalar ?? 0;
          m.opacity = alpha.scalar ?? 1;
          m.transparent = mat.transparent || m.opacity < 0.995;
          m.depthWrite = !m.transparent && transmissionVal < 0.02;
          if (normalLink) {
            const nv = sourceValue(ctx, normalLink);
            if (nv.texture) { m.normalMap = nv.texture; out.textures.push(nv.texture); }
          }
        }
      }
    }
  } else {
    const aniso = Math.max(1, Math.min(16, maxAnisotropy));
    const maxTexSize = textureOpts?.maxTextureSize ?? 0;
    const isNearest = textureOpts?.textureFilter === 'nearest';
    const wantMipmaps = !isNearest && (textureOpts?.generateMipmaps ?? true);
    const minFilter = isNearest
      ? THREE.NearestFilter
      : wantMipmaps
        ? THREE.LinearMipmapLinearFilter
        : THREE.LinearFilter;
    const magFilter = isNearest ? THREE.NearestFilter : THREE.LinearFilter;

    const loadAsset = (id: ID | null | undefined, srgb: boolean): THREE.Texture | null => {
      if (!id) return null;
      const asset = textureAssets.find((t) => t.id === id);
      if (!asset) return null;
      const key = `${asset.id}:${srgb ? 'srgb' : 'linear'}:${maxTexSize}`;
      let tex = imageCache.get(key);
      if (!tex) {
        const pendingClones: THREE.Texture[] = [];
        tex = new THREE.TextureLoader().load(asset.dataUrl, (loaded) => {
          if (maxTexSize > 0 && loaded.image) {
            const scaled = downscaleImageForVram(loaded.image, maxTexSize);
            if (scaled) {
              loaded.image = scaled;
            }
          }
          loaded.needsUpdate = true;
          if (loaded.source) loaded.source.needsUpdate = true;
          for (const c of pendingClones) {
            c.image = loaded.image;
            if (c.source) c.source.needsUpdate = true;
            c.needsUpdate = true;
          }
          pendingClones.length = 0;
        });
        tex.userData.__pendingClones = pendingClones;
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.flipY = asset.flipY ?? true;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.generateMipmaps = wantMipmaps;
        tex.minFilter = minFilter;
        tex.magFilter = magFilter;
        tex.anisotropy = aniso;
        imageCache.set(key, tex);
      }
      const clone = tex.clone();
      clone.flipY = asset.flipY ?? true;
      clone.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      clone.generateMipmaps = wantMipmaps;
      clone.minFilter = minFilter;
      clone.magFilter = magFilter;
      clone.anisotropy = aniso;
      clone.repeat.set(
        mat.textureRepeat?.[0] ?? mat.textureScale,
        mat.textureRepeat?.[1] ?? mat.textureScale,
      );
      if (mat.textureOffset) clone.offset.set(mat.textureOffset[0], mat.textureOffset[1]);
      clone.rotation = mat.textureRotation ?? 0;
      const repX = Math.abs(mat.textureRepeat?.[0] ?? mat.textureScale);
      const repY = Math.abs(mat.textureRepeat?.[1] ?? mat.textureScale);
      const useClamp =
        mat.textureWrap === 'clamp' ||
        (isTransparent && !mat.textureWrap && repX <= 1.001 && repY <= 1.001);
      clone.wrapS = clone.wrapT = useClamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      const imgEl = clone.image as HTMLImageElement | undefined;
      const isReady = Boolean(imgEl) && (typeof HTMLImageElement !== 'undefined' && imgEl instanceof HTMLImageElement
        ? imgEl.complete && imgEl.naturalWidth > 0
        : true);
      if (isReady) {
        if (clone.source) clone.source.needsUpdate = true;
        clone.needsUpdate = true;
      } else if (Array.isArray(tex.userData.__pendingClones)) {
        (tex.userData.__pendingClones as THREE.Texture[]).push(clone);
      }
      out.textures.push(clone);
      return clone;
    };
    const base = loadAsset(mat.textureId, true);
    if (base) {
      out.material.map = base;
      out.material.color.set('#ffffff');
    }
    const normal = loadAsset(mat.normalTextureId, false);
    if (normal) {
      out.material.normalMap = normal;
      out.material.normalScale.setScalar(Math.min(2.5, Math.max(0, mat.normalScale ?? 1)));
    }
    const bump = loadAsset(mat.bumpTextureId, false);
    if (bump) {
      out.material.bumpMap = bump;
      out.material.bumpScale = Math.max(0, Math.min(2, mat.bumpScale ?? 0.05));
    }
    const roughness = loadAsset(mat.roughnessTextureId, false);
    if (roughness) out.material.roughnessMap = roughness;
    const metalness = loadAsset(mat.metalnessTextureId, false);
    if (metalness) out.material.metalnessMap = metalness;
    const emissive = loadAsset(mat.emissiveTextureId, true);
    if (emissive) out.material.emissiveMap = emissive;
    const alpha = loadAsset(mat.alphaTextureId, false);
    if (alpha) {
      out.material.alphaMap = alpha;
      out.material.transparent = true;
    }
    const ao = loadAsset(mat.aoTextureId, false);
    if (ao) {
      out.material.aoMap = ao;
      out.material.aoMapIntensity = 1.0;
    }
  }
  if (mat.alphaTest && mat.alphaTest > 0) {
    out.material.alphaTest = mat.alphaTest;
  }

  out.material.needsUpdate = true;
  return out;
}

export const DEFAULT_CUSTOM_VERTEX_SHADER = `varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
uniform float uTime;
void main() {
  vUv = uv;
  vNormal = normalize(normalMatrix * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const DEFAULT_CUSTOM_FRAGMENT_SHADER = `varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
uniform float uTime;
uniform vec3 uBaseColor;
uniform float uIntensity;
void main() {
  float wave = 0.5 + 0.5 * sin(vUv.x * 12.0 + vUv.y * 8.0 + uTime * 2.5);
  float rim = pow(1.0 - max(0.0, dot(normalize(vNormal), vec3(0.0, 0.3, 1.0))), 2.2);
  vec3 col = mix(uBaseColor * 0.65, uBaseColor * 1.45, wave * 0.65 + rim * 0.55) * max(0.2, uIntensity);
  gl_FragColor = vec4(col, 1.0);
}`;

export function compileCustomShaderMaterial(mat: MaterialData): THREE.ShaderMaterial {
  const vertexShader = (mat.customShader?.vertexCode || '').trim() || DEFAULT_CUSTOM_VERTEX_SHADER;
  const fragmentShader = (mat.customShader?.fragmentCode || '').trim() || DEFAULT_CUSTOM_FRAGMENT_SHADER;
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBaseColor: { value: new THREE.Color(mat.color || '#8b7cff') },
      uIntensity: { value: mat.customShader?.intensity ?? 1.0 },
    },
    vertexShader,
    fragmentShader,
    transparent: mat.transparent || mat.opacity < 0.995,
    side: mat.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    wireframe: mat.wireframe,
  });
}

export function nodePortColor(type: PortType): string {
  switch (type) {
    case 'color': return '#f4c95d';
    case 'scalar': return '#8fa3bf';
    case 'vector': return '#9d7bff';
    case 'texture': return '#35d6c8';
    case 'shader': return '#4ade80';
    default: return '#8fa3bf';
  }
}
