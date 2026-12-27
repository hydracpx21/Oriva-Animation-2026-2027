import type {
  ActionData, CollectionData, EnvironmentData, ID, MaterialData, MeshData,
  Project, RenderSettings, SceneObject, Transform, Vec3,
} from '../types';
import { defaultMaterialStyle, defaultProjectStyle } from '../engine/style/animationStyle';

let counter = 0;
export const uid = (prefix = '') =>
  `${prefix}${Date.now().toString(36).slice(-4)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const round = (v: number, p = 3) => Math.round(v * 10 ** p) / 10 ** p;
export const deg = (r: number) => (r * 180) / Math.PI;
export const rad = (d: number) => (d * Math.PI) / 180;

export const v3 = {
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  len: (a: Vec3) => Math.hypot(a[0], a[1], a[2]),
  norm: (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  cross: (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
  dot: (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
};

export const IDENTITY_TRANSFORM = (): Transform => ({
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
});

export const DEFAULT_ENVIRONMENT: EnvironmentData = {
  background: 'gradient',
  colorA: '#5c6066',
  colorB: '#3c3f44',
  fogEnabled: false,
  fogColor: '#4f5359',
  fogNear: 12,
  fogFar: 60,
  ambientColor: '#f0f2f5',
  ambientIntensity: 0.72,
  groundVisible: true,
  groundColor: '#484b52',
  gridVisible: true,
  studioLightMode: 'auto',
  giEnabled: true,
  giIntensity: 0.65,
  giGroundColor: '#3d414a',
  reflectionIntensity: 0.75,
  realtimeReflections: true,
  shadowsEnabled: true,
  exposure: 1.05,
};

export const DEFAULT_RENDER: RenderSettings = {
  width: 1920,
  height: 1080,
  fps: 30,
  frameStart: 0,
  frameEnd: 120,
  transparent: false,
  quality: 'boa',
};

export const defaultMaterial = (name = 'Material'): MaterialData => ({
  id: uid('mat_'),
  name,
  color: '#b8bfcc',
  roughness: 0.5,
  metallic: 0,
  emissive: '#000000',
  emissiveIntensity: 0,
  opacity: 1,
  transparent: false,
  doubleSided: false,
  flatShading: false,
  wireframe: false,
  textureId: null,
  textureScale: 1,
  nodes: null,
  style: defaultMaterialStyle(),
});

export function createEmptyProject(
  name: string,
  render: Partial<RenderSettings> = {},
  engineMode: '2d' | '3d' = '3d',
  opts?: { vcs?: 'git' | 'none'; projectPath?: string },
): Project {
  const is2d = engineMode === '2d';
  const collection: CollectionData = {
    id: uid('col_'),
    name: 'Cena',
    visible: true,
    color: is2d ? '#35d6c8' : '#8b7cff',
  };
  const action: ActionData = {
    id: uid('act_'),
    name: 'Ação 1',
    tracks: [],
    frameStart: 0,
    frameEnd: 120,
    loop: true,
  };
  const now = Date.now();
  return {
    id: uid('prj_'),
    name,
    engineMode,
    createdAt: now,
    updatedAt: now,
    objects: [],
    collections: [collection],
    materials: [],
    textures: [],
    actions: [action],
    activeActionId: action.id,
    activeCameraId: null,
    environment: is2d
      ? { ...DEFAULT_ENVIRONMENT, groundVisible: false, gridVisible: true, fogEnabled: false }
      : { ...DEFAULT_ENVIRONMENT },
    physics: { enabled: true, gravity: 9.81, groundY: 0, restitution: 0.35, friction: 0.6 },
    render: { ...DEFAULT_RENDER, ...render },
    style: defaultProjectStyle(),
    audioClips: [],
    dialogues: [],
    blueprints: [],
    vcs: opts?.vcs ?? 'git',
    projectPath: opts?.projectPath,
    projectFolders: ['cenas', 'modelos', 'sprites', 'blueprints', 'texturas', 'audio'],
  };
}

export function baseObject(
  kind: SceneObject['kind'], name: string, collectionId: ID,
): SceneObject {
  return {
    id: uid('obj_'),
    name,
    kind,
    parentId: null,
    collectionId,
    transform: IDENTITY_TRANSFORM(),
    visible: true,
    locked: false,
  };
}

export function createMeshObject(
  primitive: MeshData & { primitive: NonNullable<SceneObject['mesh']>['primitive'] },
  name: string, collectionId: ID, materialId: ID | null,
): SceneObject {
  const obj = baseObject('mesh', name, collectionId);
  obj.mesh = { ...primitive, materialId };
  obj.modifiers = [];
  return obj;
}

export function cloneObjectDeep<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

export function formatDate(ts: number): string {
  const d = new Date(ts);
  const locale = (typeof document !== 'undefined' && document.documentElement.lang) || 'en-US';
  return d.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatTime(ts: number): string {
  const d = new Date(ts);
  const locale = (typeof document !== 'undefined' && document.documentElement.lang) || 'en-US';
  return d.toLocaleString(locale, {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export function safeFileName(name: string): string {
  return name.trim().replace(/[^\p{L}\p{N}\-_ ]/gu, '').replace(/\s+/g, '-').toLowerCase() || 'projeto';
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const int = parseInt(n || '000000', 16);
  return [((int >> 16) & 255) / 255, ((int >> 8) & 255) / 255, (int & 255) / 255];
}

export function rgbToHex(rgb: [number, number, number]): string {
  return '#' + rgb.map((c) => Math.round(clamp(c, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
