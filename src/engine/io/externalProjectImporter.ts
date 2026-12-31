import JSZip from 'jszip';
import * as THREE from 'three';
import type {
  CameraData,
  ColliderData,
  ID,
  LightData,
  MaterialData,
  ObjectKind,
  PhysicsBodyType,
  PrimitiveKind,
  Project,
  RenderSettings,
  SceneObject,
  TextureAsset,
  Transform,
  Ui2DKind,
  Vec3,
} from '../../types';
import { baseObject, createEmptyProject, createMeshObject, defaultMaterial, uid } from '../../lib/utils';
import { bytesToBase64Async, createFrameBudget, yieldToMainThread } from '../../lib/asyncYield';
import { createPrimitive } from '../geometry/meshData';
import { importModelFiles } from './modelIO';

/* ------------------------------------------------------------------ */
/* Public Types                                                        */
/* ------------------------------------------------------------------ */

export interface PreservedProjectFile {
  path: string;
  kind: 'text' | 'image' | 'binary';
  text?: string;
  dataUrl?: string;
}

export interface ExternalProjectImportStats {
  projectName: string;
  mode: '2d' | '3d';
  scenesParsed: number;
  objectsImported: number;
  modelsImported: number;
  materialsImported: number;
  texturesImported: number;
  scriptsPreserved: number;
  filesPreserved: number;
  warnings: string[];
}

export interface ExternalProjectImportResult {
  project: Project;
  preservedFiles: PreservedProjectFile[];
  stats: ExternalProjectImportStats;
}

/* ------------------------------------------------------------------ */
/* File Detection Helpers                                              */
/* ------------------------------------------------------------------ */

const MAX_EXTRACTED_FILES = 2500;
const MAX_SINGLE_FILE_BYTES = 48 * 1024 * 1024;
const MAX_TEXT_SAVE_BYTES = 3 * 1024 * 1024;
const MAX_IMAGE_SAVE_BYTES = 24 * 1024 * 1024;
const MAX_BINARY_SAVE_BYTES = 40 * 1024 * 1024;

const MODEL_EXT_RE = /\.(glb|gltf|obj|fbx|stl|dae|ply|3mf)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg)$/i;
const AUDIO_EXT_RE = /\.(wav|ogg|mp3)$/i;
const FONT_EXT_RE = /\.(ttf|otf|woff2?)$/i;
const TEXT_PRESERVE_RE = /\.(tscn|tres|escn|gd|cs|gdshader|shader|cfg|json|txt|md|xml|yaml|yml|toml|ini|csv|luau|lua|glsl|wgsl|mtl|srt|gltf|obj|dae)$/i;
const SKIP_DIR_RE = /(?:^|\/)(?:\.godot|\.import|\.git|__MACOSX|node_modules)(?:\/|$)/i;

export function isZipFile(file: File): boolean {
  return /\.zip$/i.test(file.name);
}

export function isExternalSceneOrProjectFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return lower === 'project.godot' || lower.endsWith('.tscn') || lower.endsWith('.tres') || lower.endsWith('.escn') || lower.endsWith('.zip');
}

export function isExternalProjectBundle(files: File[]): boolean {
  return files.some((f) => {
    const lower = f.name.toLowerCase();
    return lower === 'project.godot' || lower.endsWith('.tscn') || lower.endsWith('.tres') || lower.endsWith('.escn');
  });
}

function normalizeSafePath(raw: string): string | null {
  const cleaned = raw
    .replace(/\\/g, '/')
    .replace(/^res:\/\//i, '')
    .replace(/^\/+/, '');
  const parts = cleaned.split('/').filter((s) => s && s !== '.');
  if (!parts.length) return null;
  if (parts.some((p) => p === '..' || p.includes('\0') || p.includes(':'))) return null;
  return parts.join('/');
}

function stripCommonRootPrefix(paths: string[]): string {
  if (!paths.length) return '';
  const hasProjectAtRoot = paths.some((p) => p.toLowerCase() === 'project.godot');
  if (hasProjectAtRoot) return '';
  const projectFile = paths.find((p) => p.toLowerCase().endsWith('/project.godot'));
  if (projectFile) {
    return projectFile.slice(0, projectFile.lastIndexOf('/') + 1);
  }
  const split = paths.map((p) => p.split('/'));
  if (split.every((s) => s.length > 1 && s[0] === split[0][0])) {
    return `${split[0][0]}/`;
  }
  return '';
}

function mimeForImagePath(p: string): string {
  const lower = p.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/jpeg';
}

function mimeForAudioPath(p: string): string {
  const lower = p.toLowerCase();
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  return 'audio/mpeg';
}

function mimeForBinaryPath(p: string): string {
  const lower = p.toLowerCase();
  if (lower.endsWith('.glb')) return 'model/gltf-binary';
  if (lower.endsWith('.ttf')) return 'font/ttf';
  if (lower.endsWith('.otf')) return 'font/otf';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  return 'application/octet-stream';
}

// Chunked base64 helper lives in src/lib/asyncYield.ts (bytesToBase64Async)

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) => {
    const c = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function resolveRelativeResPath(rawPath: string, baseDir: string): string {
  const s = rawPath.trim().replace(/^["']|["']$/g, '');
  if (/^res:\/\//i.test(s)) {
    return normalizeSafePath(s.replace(/^res:\/\//i, '')) ?? '';
  }
  const joined = baseDir ? `${baseDir}/${s}` : s;
  const parts = joined.replace(/\\/g, '/').split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

/* ------------------------------------------------------------------ */
/* INI / Value Parsers                                                 */
/* ------------------------------------------------------------------ */

interface SectionBlock {
  headerType: string;
  attrs: Record<string, string>;
  props: Record<string, string>;
}

function parseHeader(line: string): { headerType: string; attrs: Record<string, string> } | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null;
  const inner = trimmed.slice(1, -1).trim();
  const spaceIdx = inner.search(/\s/);
  if (spaceIdx === -1) return { headerType: inner, attrs: {} };
  const headerType = inner.slice(0, spaceIdx);
  const rest = inner.slice(spaceIdx + 1);
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z0-9_]+)\s*=\s*("([^"\\]|\\.)*"|'([^'\\]|\\.)*'|[^\s\]]+)/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(rest))) {
    const key = m[1];
    let val = m[2];
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
    attrs[key] = val;
  }
  return { headerType, attrs };
}

function parseResourceSections(text: string): SectionBlock[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: SectionBlock[] = [];
  let current: SectionBlock | null = null;
  let lastKey: string | null = null;
  let openDelimDepth = 0;

  const updateDepth = (s: string) => {
    let inStr = false;
    let esc = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (ch === '(' || ch === '{' || ch === '[') openDelimDepth++;
      else if (ch === ')' || ch === '}' || ch === ']') openDelimDepth = Math.max(0, openDelimDepth - 1);
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith(';')) continue;
    if (openDelimDepth === 0 && trimmed.startsWith('[') && trimmed.endsWith(']')) {
      const header = parseHeader(trimmed);
      if (header) {
        current = { headerType: header.headerType, attrs: header.attrs, props: {} };
        blocks.push(current);
        lastKey = null;
        continue;
      }
    }
    if (!current) continue;
    if (openDelimDepth > 0 && lastKey) {
      current.props[lastKey] += `\n${rawLine}`;
      updateDepth(rawLine);
      continue;
    }
    const eq = rawLine.indexOf('=');
    if (eq > 0) {
      const key = rawLine.slice(0, eq).trim();
      const val = rawLine.slice(eq + 1).trim();
      current.props[key] = val;
      lastKey = key;
      openDelimDepth = 0;
      updateDepth(val);
    } else if (lastKey) {
      current.props[lastKey] += `\n${rawLine}`;
      updateDepth(rawLine);
    }
  }
  return blocks;
}

function unquote(val?: string): string {
  if (!val) return '';
  const t = val.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return t;
}

function parseNumber(val?: string, fallback = 0): number {
  if (val === undefined) return fallback;
  const n = Number(val.trim());
  return Number.isFinite(n) ? n : fallback;
}

function parseBool(val?: string, fallback = false): boolean {
  if (val === undefined) return fallback;
  const t = val.trim().toLowerCase();
  if (t === 'true') return true;
  if (t === 'false') return false;
  return fallback;
}

function parseNumbersInCall(val: string | undefined, fnName: string): number[] | null {
  if (!val) return null;
  const re = new RegExp(`${fnName}\\s*\\(([^)]+)\\)`);
  const m = re.exec(val);
  if (!m) return null;
  const nums = m[1].split(',').map((s) => Number(s.trim()));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return nums;
}

function parseVec3(val?: string): Vec3 | null {
  if (!val) return null;
  const v3 = parseNumbersInCall(val, 'Vector3');
  if (v3 && v3.length >= 3) return [v3[0], v3[1], v3[2]];
  return null;
}

function parseVec2(val?: string): [number, number] | null {
  if (!val) return null;
  const v2 = parseNumbersInCall(val, 'Vector2');
  if (v2 && v2.length >= 2) return [v2[0], v2[1]];
  return null;
}

function parseColor(val?: string): { hex: string; alpha: number } | null {
  if (!val) return null;
  const c = parseNumbersInCall(val, 'Color');
  if (c && c.length >= 3) {
    return {
      hex: rgbToHex(c[0], c[1], c[2]),
      alpha: c.length >= 4 ? Math.max(0, Math.min(1, c[3])) : 1,
    };
  }
  const s = unquote(val);
  if (/^#[0-9a-f]{6}$/i.test(s)) return { hex: s, alpha: 1 };
  if (/^#[0-9a-f]{8}$/i.test(s)) {
    const a = parseInt(s.slice(7, 9), 16) / 255;
    return { hex: s.slice(0, 7), alpha: a };
  }
  return null;
}

function parseTransform3D(val?: string): Transform | null {
  if (!val) return null;
  const nums = parseNumbersInCall(val, 'Transform3D');
  if (!nums || nums.length < 12) return null;
  // Basis rows in engine text format: xx, xy, xz, yx, yy, yz, zx, zy, zz, tx, ty, tz
  // Three.js Matrix4.set takes row-major elements directly:
  const m = new THREE.Matrix4().set(
    nums[0], nums[3], nums[6], nums[9],
    nums[1], nums[4], nums[7], nums[10],
    nums[2], nums[5], nums[8], nums[11],
    0, 0, 0, 1,
  );
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  m.decompose(pos, quat, scl);
  const euler = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
  return {
    position: [pos.x, pos.y, pos.z],
    rotation: [euler.x, euler.y, euler.z],
    scale: [
      Math.abs(scl.x) < 1e-4 ? 1 : scl.x,
      Math.abs(scl.y) < 1e-4 ? 1 : scl.y,
      Math.abs(scl.z) < 1e-4 ? 1 : scl.z,
    ],
  };
}

function parseTransform2D(val?: string): Transform | null {
  if (!val) return null;
  const nums = parseNumbersInCall(val, 'Transform2D');
  if (!nums || nums.length < 6) return null;
  const [xx, xy, yx, yy, tx, ty] = nums;
  const sx = Math.hypot(xx, xy) || 1;
  const sy = Math.hypot(yx, yy) || 1;
  const rotZ = Math.atan2(xy, xx);
  return {
    position: [tx * 0.01, -ty * 0.01, 0],
    rotation: [0, 0, -rotZ],
    scale: [sx, sy, 1],
  };
}

function extractExtResourceId(val?: string): string | null {
  if (!val) return null;
  const m = /ExtResource\(\s*"?([^")\s]+)"?\s*\)/.exec(val);
  return m ? m[1] : null;
}

function extractSubResourceId(val?: string): string | null {
  if (!val) return null;
  const m = /SubResource\(\s*"?([^")\s]+)"?\s*\)/.exec(val);
  return m ? m[1] : null;
}

/* ------------------------------------------------------------------ */
/* Project Config Parser                                               */
/* ------------------------------------------------------------------ */

interface ParsedProjectConfig {
  name: string;
  mainScene: string | null;
  width: number;
  height: number;
  gravity: number;
  quality: RenderSettings['quality'];
  clearColor: string | null;
  inputActions: Record<string, string[]>;
}

function parseProjectConfig(text: string): ParsedProjectConfig {
  const sections = parseResourceSections(text);
  const byName = new Map<string, Record<string, string>>();
  for (const s of sections) {
    byName.set(s.headerType, { ...(byName.get(s.headerType) ?? {}), ...s.props });
  }
  const app = byName.get('application') ?? {};
  const display = byName.get('display') ?? {};
  const physics = byName.get('physics') ?? {};
  const rendering = byName.get('rendering') ?? {};
  const input = byName.get('input') ?? {};

  const method = unquote(rendering['renderer/rendering_method']).toLowerCase();
  let quality: RenderSettings['quality'] = 'boa';
  if (method.includes('forward_plus')) quality = 'final';
  else if (method.includes('compat')) quality = 'rascunho';

  const clearParsed = parseColor(rendering['environment/defaults/default_clear_color']);
  const mainRaw = unquote(app['run/main_scene']);
  const mainScene = mainRaw
    ? (/^uid:\/\//i.test(mainRaw) ? mainRaw : (normalizeSafePath(mainRaw.replace(/^res:\/\//i, '')) ?? null))
    : null;

  const inputActions: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(input)) {
    const keys: string[] = [];
    const keyRe = /"physical_keycode"\s*:\s*(\d+)|"keycode"\s*:\s*(\d+)/g;
    let km: RegExpExecArray | null;
    while ((km = keyRe.exec(v))) {
      const code = Number(km[1] || km[2]);
      if (code >= 65 && code <= 90) keys.push(`Key${String.fromCharCode(code)}`);
      else if (code >= 48 && code <= 57) keys.push(`Digit${String.fromCharCode(code)}`);
      else if (code === 32) keys.push('Space');
      else if (code === 4194320) keys.push('ArrowUp');
      else if (code === 4194322) keys.push('ArrowDown');
      else if (code === 4194319) keys.push('ArrowLeft');
      else if (code === 4194321) keys.push('ArrowRight');
      else if (code === 4194325) keys.push('ShiftLeft');
    }
    if (keys.length) inputActions[k] = Array.from(new Set(keys));
  }

  return {
    name: unquote(app['config/name']) || 'Projeto Importado',
    mainScene,
    width: Math.max(320, Math.round(parseNumber(display['window/size/viewport_width'], 1280))),
    height: Math.max(240, Math.round(parseNumber(display['window/size/viewport_height'], 720))),
    gravity: -Math.abs(parseNumber(physics['3d/default_gravity'], 9.8)),
    quality,
    clearColor: clearParsed?.hex ?? null,
    inputActions,
  };
}

/* ------------------------------------------------------------------ */
/* Resource & Scene Conversion Helpers                                 */
/* ------------------------------------------------------------------ */

interface VirtualFile {
  path: string; // normalized relative path without leading slash
  name: string;
  getBytes: () => Promise<Uint8Array>;
  size: number;
}

interface ParsedSubResource {
  id: string;
  type: string;
  props: Record<string, string>;
}

interface ParsedExtResource {
  id: string;
  type: string;
  path: string; // resolved relative path inside project
}

interface ParsedTresResource {
  type: string;
  uid?: string;
  extResources: Map<string, ParsedExtResource>;
  subResources: Map<string, ParsedSubResource>;
  props: Record<string, string>;
}

interface ParsedSceneDoc {
  path: string;
  uid?: string;
  extResources: Map<string, ParsedExtResource>;
  subResources: Map<string, ParsedSubResource>;
  nodes: SectionBlock[];
}

function parseTresText(text: string, filePath: string): ParsedTresResource {
  const baseDir = filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '';
  const sections = parseResourceSections(text);
  const extResources = new Map<string, ParsedExtResource>();
  const subResources = new Map<string, ParsedSubResource>();
  let type = '';
  let docUid: string | undefined;
  let props: Record<string, string> = {};

  for (const s of sections) {
    if (s.headerType === 'gd_resource') {
      type = s.attrs.type ?? '';
      docUid = s.attrs.uid;
    } else if (s.headerType === 'ext_resource') {
      const id = s.attrs.id ?? '';
      if (id) {
        extResources.set(id, {
          id,
          type: s.attrs.type ?? '',
          path: resolveRelativeResPath(s.attrs.path ?? '', baseDir),
        });
      }
    } else if (s.headerType === 'sub_resource') {
      const id = s.attrs.id ?? '';
      if (id) subResources.set(id, { id, type: s.attrs.type ?? '', props: s.props });
    } else if (s.headerType === 'resource') {
      props = s.props;
    }
  }
  return { type, uid: docUid, extResources, subResources, props };
}

function parseTscnText(text: string, filePath: string): ParsedSceneDoc {
  const baseDir = filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '';
  const sections = parseResourceSections(text);
  const extResources = new Map<string, ParsedExtResource>();
  const subResources = new Map<string, ParsedSubResource>();
  const nodes: SectionBlock[] = [];
  let docUid: string | undefined;

  for (const s of sections) {
    if (s.headerType === 'gd_scene') {
      docUid = s.attrs.uid;
    } else if (s.headerType === 'ext_resource') {
      const id = s.attrs.id ?? '';
      if (id) {
        extResources.set(id, {
          id,
          type: s.attrs.type ?? '',
          path: resolveRelativeResPath(s.attrs.path ?? '', baseDir),
        });
      }
    } else if (s.headerType === 'sub_resource') {
      const id = s.attrs.id ?? '';
      if (id) subResources.set(id, { id, type: s.attrs.type ?? '', props: s.props });
    } else if (s.headerType === 'node') {
      nodes.push(s);
    }
  }
  return { path: filePath, uid: docUid, extResources, subResources, nodes };
}

function detectModeFromScene(doc: ParsedSceneDoc | null, allScenes: ParsedSceneDoc[]): '2d' | '3d' {
  const checkDoc = (d: ParsedSceneDoc | null): '2d' | '3d' | null => {
    if (!d?.nodes.length) return null;
    let score2d = 0;
    let score3d = 0;
    for (const n of d.nodes) {
      const t = n.attrs.type ?? '';
      if (/3D$/.test(t) || /MeshInstance|DirectionalLight3D|OmniLight3D|SpotLight3D|Camera3D|WorldEnvironment/.test(t)) {
        score3d += 2;
      } else if (/2D$|^Control$|^CanvasLayer$|^Label$|^Button$|^Panel$|^TextureRect$|^ColorRect$|^ProgressBar$/.test(t)) {
        score2d += 1;
      }
    }
    if (score3d > 0) return '3d';
    if (score2d > 0) return '2d';
    return null;
  };
  return checkDoc(doc) ?? checkDoc(allScenes[0] ?? null) ?? '3d';
}

function mapMeshPrimitive(type: string, props: Record<string, string>): { primitive: PrimitiveKind; mesh: ReturnType<typeof createPrimitive>; sizeScale?: Vec3 } | null {
  switch (type) {
    case 'BoxMesh':
    case 'CSGBox3D': {
      const sz = parseVec3(props.size) ?? [1, 1, 1];
      return { primitive: 'cube', mesh: createPrimitive('cube', { size: 1 }), sizeScale: sz };
    }
    case 'SphereMesh':
    case 'CSGSphere3D': {
      const radius = parseNumber(props.radius, 0.5);
      const height = parseNumber(props.height, radius * 2);
      const sy = radius > 1e-4 ? height / (radius * 2) : 1;
      return { primitive: 'sphere', mesh: createPrimitive('sphere', { radius }), sizeScale: [1, sy, 1] };
    }
    case 'CylinderMesh':
    case 'CSGCylinder3D': {
      const topR = parseNumber(props.top_radius, parseNumber(props.radius, 0.5));
      const botR = parseNumber(props.bottom_radius, parseNumber(props.radius, 0.5));
      const height = parseNumber(props.height, 2);
      if (topR < 0.001) {
        return { primitive: 'cone', mesh: createPrimitive('cone', { radius: botR, height }) };
      }
      const radius = (topR + botR) * 0.5;
      return { primitive: 'cylinder', mesh: createPrimitive('cylinder', { radius, height }) };
    }
    case 'CapsuleMesh': {
      const radius = parseNumber(props.radius, 0.5);
      const height = parseNumber(props.height, 2);
      return { primitive: 'capsule', mesh: createPrimitive('capsule', { radius, height: Math.max(0.2, height - radius * 2) }) };
    }
    case 'PlaneMesh':
    case 'QuadMesh': {
      const sz = parseVec2(props.size) ?? [2, 2];
      return { primitive: 'plane', mesh: createPrimitive('plane', { size: 1 }), sizeScale: [sz[0], 1, sz[1]] };
    }
    case 'TorusMesh':
    case 'CSGTorus3D': {
      const innerR = parseNumber(props.inner_radius, 0.5);
      const outerR = parseNumber(props.outer_radius, 1.0);
      const radius = (innerR + outerR) * 0.5;
      const tube = Math.max(0.05, (outerR - innerR) * 0.5);
      return { primitive: 'torus', mesh: createPrimitive('torus', { radius, tube }) };
    }
    case 'PrismMesh': {
      const sz = parseVec3(props.size) ?? [1, 1, 1];
      return { primitive: 'cone', mesh: createPrimitive('cone', { radius: sz[0] * 0.5, height: sz[1], segments: 4 }), sizeScale: [1, 1, sz[2] / Math.max(0.01, sz[0])] };
    }
    default:
      return null;
  }
}

function mapColliderShape(type: string, props: Record<string, string>): ColliderData | null {
  switch (type) {
    case 'BoxShape3D': {
      const sz = parseVec3(props.size) ?? [1, 1, 1];
      return { shape: 'box', size: sz, enabled: true };
    }
    case 'SphereShape3D': {
      const radius = parseNumber(props.radius, 0.5);
      return { shape: 'sphere', radius, enabled: true };
    }
    case 'CapsuleShape3D': {
      return { shape: 'capsule', radius: parseNumber(props.radius, 0.5), height: parseNumber(props.height, 2), enabled: true };
    }
    case 'CylinderShape3D': {
      return { shape: 'cylinder', radius: parseNumber(props.radius, 0.5), height: parseNumber(props.height, 2), enabled: true };
    }
    case 'RectangleShape2D': {
      const sz = parseVec2(props.size) ?? [64, 64];
      return { shape: 'box', size: [sz[0] * 0.01, sz[1] * 0.01, 0.5], enabled: true };
    }
    case 'CircleShape2D': {
      const radius = parseNumber(props.radius, 32);
      return { shape: 'sphere', radius: radius * 0.01, enabled: true };
    }
    default:
      return null;
  }
}

function mapUi2DKind(type: string): Ui2DKind | null {
  switch (type) {
    case 'Label': return 'label';
    case 'Button': return 'button';
    case 'ProgressBar': return 'progress_bar';
    case 'TextureRect': return 'texture_rect';
    case 'ColorRect': return 'color_rect';
    case 'Panel':
    case 'PanelContainer': return 'panel';
    case 'VBoxContainer': return 'vbox';
    case 'HBoxContainer': return 'hbox';
    case 'GridContainer': return 'grid';
    case 'CenterContainer': return 'center';
    case 'MarginContainer': return 'margin';
    case 'LineEdit': return 'line_edit';
    case 'CheckBox': return 'check_box';
    case 'HSlider': return 'slider';
    default: return null;
  }
}

/* ------------------------------------------------------------------ */
/* Main Importer                                                       */
/* ------------------------------------------------------------------ */

export async function importExternalProjectFiles(
  inputFiles: File[],
  opts?: { onProgress?: (msg: string) => void },
): Promise<ExternalProjectImportResult> {
  const warnings: string[] = [];
  const report = (msg: string) => opts?.onProgress?.(msg);

  // 1. Collect all virtual files (from .zip archive or folder/multi-file list)
  const rawVirtual: VirtualFile[] = [];

  const budget = createFrameBudget(10);
  if (inputFiles.length === 1 && isZipFile(inputFiles[0])) {
    report('Extraindo arquivo compactado…');
    await yieldToMainThread();
    const zip = await JSZip.loadAsync(inputFiles[0]);
    const zipEntries = Object.values(zip.files).filter((e) => !e.dir);
    for (let i = 0; i < zipEntries.length; i++) {
      const entry = zipEntries[i];
      if ((i & 31) === 0) await budget();
      if (rawVirtual.length >= MAX_EXTRACTED_FILES) {
        warnings.push(`Limite de ${MAX_EXTRACTED_FILES} arquivos atingido; arquivos excedentes ignorados.`);
        break;
      }
      const norm = normalizeSafePath(entry.name);
      if (!norm || SKIP_DIR_RE.test(norm)) continue;
      const name = norm.split('/').pop() ?? norm;
      rawVirtual.push({
        path: norm,
        name,
        size: 0,
        getBytes: () => entry.async('uint8array'),
      });
    }
  } else {
    for (let i = 0; i < inputFiles.length; i++) {
      const file = inputFiles[i];
      if ((i & 15) === 0) await budget();
      if (rawVirtual.length >= MAX_EXTRACTED_FILES) {
        warnings.push(`Limite de ${MAX_EXTRACTED_FILES} arquivos atingido.`);
        break;
      }
      const rel = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replace(/\\/g, '/');
      const norm = normalizeSafePath(rel);
      if (!norm || SKIP_DIR_RE.test(norm)) continue;
      rawVirtual.push({
        path: norm,
        name: file.name,
        size: file.size,
        getBytes: async () => new Uint8Array(await file.arrayBuffer()),
      });
    }
  }

  if (!rawVirtual.length) {
    throw new Error('Nenhum arquivo compatível encontrado para importação.');
  }

  // Strip common outer directory prefix so project root sits at res://
  const rootPrefix = stripCommonRootPrefix(rawVirtual.map((f) => f.path));
  const vfs = new Map<string, VirtualFile>();
  for (const f of rawVirtual) {
    const rel = rootPrefix && f.path.startsWith(rootPrefix) ? f.path.slice(rootPrefix.length) : f.path;
    const clean = normalizeSafePath(rel);
    if (!clean || SKIP_DIR_RE.test(clean)) continue;
    vfs.set(clean, { ...f, path: clean, name: clean.split('/').pop() ?? clean });
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const textCache = new Map<string, string>();
  const bytesCache = new Map<string, Uint8Array>();

  const readBytes = async (relPath: string): Promise<Uint8Array | null> => {
    const cached = bytesCache.get(relPath);
    if (cached) return cached;
    const f = vfs.get(relPath);
    if (!f) return null;
    const bytes = await f.getBytes();
    if (bytes.byteLength > MAX_SINGLE_FILE_BYTES) {
      warnings.push(`Arquivo ignorado por tamanho: ${relPath}`);
      return null;
    }
    bytesCache.set(relPath, bytes);
    return bytes;
  };

  const readText = async (relPath: string): Promise<string | null> => {
    const cached = textCache.get(relPath);
    if (cached !== undefined) return cached;
    const bytes = await readBytes(relPath);
    if (!bytes) return null;
    const text = decoder.decode(bytes);
    textCache.set(relPath, text);
    return text;
  };

  // 2. Parse project configuration
  report('Lendo configuração do projeto…');
  const configText = vfs.has('project.godot') ? await readText('project.godot') : null;
  const fallbackName = rootPrefix
    ? rootPrefix.replace(/\/+$/, '').split('/').pop() || 'Projeto Importado'
    : (inputFiles[0]?.name.replace(/\.[^.]+$/, '') || 'Projeto Importado');
  const config: ParsedProjectConfig = configText
    ? parseProjectConfig(configText)
    : {
        name: fallbackName,
        mainScene: null,
        width: 1280,
        height: 720,
        gravity: -9.8,
        quality: 'boa',
        clearColor: null,
        inputActions: {},
      };

  // 3. Parse all .tres, .tscn, .escn, and uid mappings in memory
  report('Analisando cenas e recursos…');
  const tresMap = new Map<string, ParsedTresResource>();
  const sceneMap = new Map<string, ParsedSceneDoc>();
  const uidToPath = new Map<string, string>();

  for (const relPath of vfs.keys()) {
    await budget();
    const lower = relPath.toLowerCase();
    if (lower.endsWith('.tres')) {
      const txt = await readText(relPath);
      if (txt) {
        const parsed = parseTresText(txt, relPath);
        tresMap.set(relPath, parsed);
        if (parsed.uid) uidToPath.set(parsed.uid, relPath);
      }
    } else if (lower.endsWith('.tscn') || lower.endsWith('.escn')) {
      const txt = await readText(relPath);
      if (txt) {
        const parsed = parseTscnText(txt, relPath);
        sceneMap.set(relPath, parsed);
        if (parsed.uid) uidToPath.set(parsed.uid, relPath);
      }
    } else if (lower.endsWith('.import')) {
      const txt = await readText(relPath);
      if (txt) {
        const uidM = /uid="(uid:\/\/[^"]+)"/i.exec(txt);
        const srcM = /source_file="res:\/\/([^"]+)"/i.exec(txt);
        if (uidM && srcM) {
          const cleanSrc = normalizeSafePath(srcM[1]);
          if (cleanSrc) uidToPath.set(uidM[1], cleanSrc);
        }
      }
    }
  }

  const resolvedMainScenePath = config.mainScene
    ? (/^uid:\/\//i.test(config.mainScene) ? (uidToPath.get(config.mainScene) ?? null) : config.mainScene)
    : null;

  const mainSceneDoc =
    (resolvedMainScenePath && sceneMap.get(resolvedMainScenePath))
    || Array.from(sceneMap.values())[0]
    || null;
  const engineMode = detectModeFromScene(mainSceneDoc, Array.from(sceneMap.values()));

  // 4. Create real PRISM ENGINE Project
  const project = createEmptyProject(
    config.name,
    { width: config.width, height: config.height, quality: config.quality },
    engineMode,
  );
  project.physics.gravity = config.gravity;
  if (config.clearColor) {
    project.environment.background = 'solid';
    project.environment.colorA = config.clearColor;
  }
  project.collections = [];
  project.objects = [];
  project.materials = [];
  project.textures = [];
  project.audioClips = [];
  project.preserveOriginalFolders = true;

  // 5. Load all images, audio, models, fonts & preserve exact original folder hierarchy in res://
  report('Importando recursos e preservando estrutura de pastas…');
  const preservedFiles: PreservedProjectFile[] = [];
  const textureIdByPath = new Map<string, ID>();
  const textureAssetByPath = new Map<string, TextureAsset>();
  const folderSet = new Set<string>();
  let scriptsPreserved = 0;

  const ensureFolder = (p: string) => {
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i++) {
      folderSet.add(parts.slice(0, i).join('/'));
    }
  };

  let preservedCounter = 0;
  const totalVfs = vfs.size;
  for (const relPath of vfs.keys()) {
    preservedCounter++;
    if ((preservedCounter & 3) === 0) {
      await budget();
      report(`Preservando arquivos (${preservedCounter}/${totalVfs})…`);
    }
    const lower = relPath.toLowerCase();
    // Keep config contents at root Projeto.cfg without injecting phantom Config/ folders
    if (lower === 'project.godot') {
      if (configText !== null && configText.length <= MAX_TEXT_SAVE_BYTES) {
        preservedFiles.push({ path: 'Projeto.cfg', kind: 'text', text: configText });
      }
      continue;
    }
    if (lower.endsWith('.import')) continue;
    ensureFolder(relPath);

    if (IMAGE_EXT_RE.test(lower)) {
      const bytes = await readBytes(relPath);
      if (!bytes || bytes.byteLength > MAX_IMAGE_SAVE_BYTES) continue;
      const mime = mimeForImagePath(lower);
      const b64 = await bytesToBase64Async(bytes);
      const dataUrl = `data:${mime};base64,${b64}`;
      preservedFiles.push({ path: relPath, kind: 'image', dataUrl });
      const dims = await new Promise<{ w: number; h: number }>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth || img.width || 512, h: img.naturalHeight || img.height || 512 });
        img.onerror = () => resolve({ w: 512, h: 512 });
        img.src = dataUrl;
      });
      const texAsset: TextureAsset = {
        id: uid('tex_'),
        name: relPath.split('/').pop() ?? relPath,
        dataUrl,
        width: dims.w,
        height: dims.h,
      };
      project.textures.push(texAsset);
      textureIdByPath.set(relPath, texAsset.id);
      textureAssetByPath.set(relPath, texAsset);
    } else if (AUDIO_EXT_RE.test(lower)) {
      const bytes = await readBytes(relPath);
      if (!bytes || bytes.byteLength > MAX_BINARY_SAVE_BYTES) continue;
      const mime = mimeForAudioPath(lower);
      const b64 = await bytesToBase64Async(bytes);
      const dataUrl = `data:${mime};base64,${b64}`;
      preservedFiles.push({ path: relPath, kind: 'binary', dataUrl });
      project.audioClips.push({
        id: uid('aud_'),
        name: relPath.split('/').pop() ?? relPath,
        dataUrl,
        duration: 0,
        mimeType: mime,
        peaks: [],
        startFrame: 0,
        offsetSec: 0,
        volume: 1,
        muted: false,
        loop: false,
        track: 0,
        fadeIn: 0,
        fadeOut: 0,
        category: 'sfx',
      });
    } else if (TEXT_PRESERVE_RE.test(lower)) {
      const txt = await readText(relPath);
      if (txt !== null && txt.length <= MAX_TEXT_SAVE_BYTES) {
        preservedFiles.push({ path: relPath, kind: 'text', text: txt });
        if (/\.(gd|cs|gdshader|shader|luau|lua)$/i.test(lower)) {
          scriptsPreserved++;
        }
      }
    } else if (MODEL_EXT_RE.test(lower) || FONT_EXT_RE.test(lower)) {
      const bytes = await readBytes(relPath);
      if (bytes && bytes.byteLength <= MAX_BINARY_SAVE_BYTES) {
        const mime = mimeForBinaryPath(lower);
        const b64 = await bytesToBase64Async(bytes);
        const dataUrl = `data:${mime};base64,${b64}`;
        preservedFiles.push({ path: relPath, kind: 'binary', dataUrl });
      }
    }
  }

  // Save parsed input actions into root Input.cfg.json (preserving exact directory layout)
  if (Object.keys(config.inputActions).length > 0) {
    preservedFiles.push({
      path: 'Input.cfg.json',
      kind: 'text',
      text: JSON.stringify({ actions: config.inputActions }, null, 2),
    });
  }

  // 6. Material resolution cache
  const materialCache = new Map<string, ID>();

  const resolveMaterial = (
    name: string,
    props: Record<string, string>,
    extResources: Map<string, ParsedExtResource>,
    cacheKey?: string,
  ): ID => {
    if (cacheKey && materialCache.has(cacheKey)) return materialCache.get(cacheKey)!;
    const mat: MaterialData = defaultMaterial(name || 'Material');
    const col = parseColor(props.albedo_color);
    if (col) {
      mat.color = col.hex;
      if (col.alpha < 0.999) {
        mat.opacity = col.alpha;
        mat.transparent = true;
      }
    }
    if (props.metallic !== undefined) mat.metallic = Math.max(0, Math.min(1, parseNumber(props.metallic, 0)));
    if (props.roughness !== undefined) mat.roughness = Math.max(0, Math.min(1, parseNumber(props.roughness, 0.7)));
    if (parseBool(props.emission_enabled)) {
      const em = parseColor(props.emission);
      if (em) mat.emissive = em.hex;
      mat.emissiveIntensity = Math.max(0, parseNumber(props.emission_energy_multiplier, 1));
    }
    if (props.transparency && parseNumber(props.transparency, 0) > 0) {
      mat.transparent = true;
    }
    if (props.cull_mode && parseNumber(props.cull_mode, 0) === 2) {
      mat.doubleSided = true;
    }
    const albTexRef = extractExtResourceId(props.albedo_texture);
    if (albTexRef) {
      const ext = extResources.get(albTexRef);
      if (ext && textureIdByPath.has(ext.path)) {
        mat.textureId = textureIdByPath.get(ext.path)!;
      }
    }
    const nrmTexRef = extractExtResourceId(props.normal_texture);
    if (nrmTexRef) {
      const ext = extResources.get(nrmTexRef);
      if (ext && textureIdByPath.has(ext.path)) {
        mat.normalTextureId = textureIdByPath.get(ext.path)!;
      }
    }
    const rghTexRef = extractExtResourceId(props.roughness_texture);
    if (rghTexRef) {
      const ext = extResources.get(rghTexRef);
      if (ext && textureIdByPath.has(ext.path)) {
        mat.roughnessTextureId = textureIdByPath.get(ext.path)!;
      }
    }
    const metTexRef = extractExtResourceId(props.metallic_texture);
    if (metTexRef) {
      const ext = extResources.get(metTexRef);
      if (ext && textureIdByPath.has(ext.path)) {
        mat.metalnessTextureId = textureIdByPath.get(ext.path)!;
      }
    }
    const emTexRef = extractExtResourceId(props.emission_texture);
    if (emTexRef) {
      const ext = extResources.get(emTexRef);
      if (ext && textureIdByPath.has(ext.path)) {
        mat.emissiveTextureId = textureIdByPath.get(ext.path)!;
      }
    }
    project.materials.push(mat);
    if (cacheKey) materialCache.set(cacheKey, mat.id);
    return mat.id;
  };

  // 7. 3D model file importer cache (runs through PRISM ENGINE's real modelIO!)
  let modelsImported = 0;
  const importedModelPaths = new Set<string>();

  const buildFileForModel = async (modelPath: string): Promise<File[]> => {
    const out: File[] = [];
    const mainBytes = await readBytes(modelPath);
    if (!mainBytes) return out;
    const baseDir = modelPath.includes('/') ? modelPath.slice(0, modelPath.lastIndexOf('/')) : '';
    const name = modelPath.split('/').pop() ?? modelPath;
    out.push(new File([mainBytes.slice()], name));
    // Include companion .bin / .mtl / textures from the same folder for .gltf/.obj
    if (/\.(gltf|obj|dae)$/i.test(modelPath)) {
      for (const rel of vfs.keys()) {
        if (rel === modelPath) continue;
        const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        if (dir !== baseDir) continue;
        if (/\.(bin|mtl|png|jpe?g|webp)$/i.test(rel)) {
          const cb = await readBytes(rel);
          if (cb) out.push(new File([cb.slice()], rel.split('/').pop() ?? rel));
        }
      }
    }
    return out;
  };

  const instantiateModelIntoCollection = async (
    modelPath: string,
    colId: ID,
    parentId: ID | null,
    transform: Transform,
    overrideName?: string,
  ): Promise<SceneObject | null> => {
    try {
      const modelFiles = await buildFileForModel(modelPath);
      if (!modelFiles.length) return null;
      const imported = await importModelFiles(modelFiles, colId, {
        unitScale: 1,
        autoNormalizeScale: true,
        centerOrigin: false,
        placeOnFloor: false,
      });
      // Remap materials & textures
      for (const tex of imported.textures) {
        if (!project.textures.some((t) => t.id === tex.id)) project.textures.push(tex);
      }
      for (const mat of imported.materials) {
        if (!project.materials.some((m) => m.id === mat.id)) project.materials.push(mat);
      }
      for (const act of imported.actions) {
        if (!project.actions.some((a) => a.id === act.id)) project.actions.push(act);
      }
      const idSet = new Set(imported.objects.map((o) => o.id));
      const roots = imported.objects.filter((o) => !o.parentId || !idSet.has(o.parentId));
      const wrapper = baseObject('group', overrideName || modelPath.split('/').pop()?.replace(/\.[^.]+$/, '') || 'Modelo', colId);
      wrapper.parentId = parentId;
      wrapper.transform = transform;
      project.objects.push(wrapper);
      for (const o of imported.objects) {
        o.collectionId = colId;
        if (roots.includes(o)) o.parentId = wrapper.id;
        project.objects.push(o);
      }
      importedModelPaths.add(modelPath);
      modelsImported++;
      return wrapper;
    } catch (err) {
      warnings.push(`Falha ao importar modelo ${modelPath}: ${err instanceof Error ? err.message : 'erro desconhecido'}`);
      return null;
    }
  };

  // 8. Recursive Scene Builder
  const applyEnvironmentProps = (props: Record<string, string>, subResources: Map<string, ParsedSubResource>) => {
    const bgCol = parseColor(props.background_color);
    if (bgCol) {
      project.environment.background = 'solid';
      project.environment.colorA = bgCol.hex;
    }
    if (props.background_mode && parseNumber(props.background_mode, 0) === 2) {
      const skyRef = extractSubResourceId(props.sky);
      const skySub = skyRef ? subResources.get(skyRef) : null;
      const skyMatRef = skySub ? extractSubResourceId(skySub.props.sky_material) : null;
      const skyMat = skyMatRef ? subResources.get(skyMatRef) : null;
      if (skyMat) {
        const top = parseColor(skyMat.props.sky_top_color);
        const hor = parseColor(skyMat.props.sky_horizon_color);
        if (top && hor) {
          project.environment.background = 'gradient';
          project.environment.colorA = top.hex;
          project.environment.colorB = hor.hex;
        }
      }
    }
    if (parseBool(props.fog_enabled)) {
      project.environment.fogEnabled = true;
      const fc = parseColor(props.fog_light_color);
      if (fc) project.environment.fogColor = fc.hex;
    }
    if (props.tonemap_exposure !== undefined) {
      project.environment.exposure = Math.max(0.1, Math.min(4, parseNumber(props.tonemap_exposure, 1)));
    }
  };

  const buildSceneIntoCollection = async (
    doc: ParsedSceneDoc,
    colId: ID,
    attachParentId: ID | null,
    attachTransform: Transform | null,
    visited: Set<string>,
    depth: number,
  ): Promise<void> => {
    if (depth > 8 || visited.has(doc.path)) return;
    const nextVisited = new Set(visited).add(doc.path);
    const nodePathToId = new Map<string, ID>();
    const nodePathToObj = new Map<string, SceneObject>();

    for (let i = 0; i < doc.nodes.length; i++) {
      const n = doc.nodes[i];
      const name = n.attrs.name || `No_${i}`;
      const rawType = n.attrs.type ?? '';
      const rawParent = n.attrs.parent;
      const relKey = rawParent === undefined ? '.' : (rawParent === '.' ? name : `${rawParent}/${name}`);
      const parentObjId = rawParent === undefined
        ? attachParentId
        : (nodePathToId.get(rawParent) ?? attachParentId);
      const parentObj = rawParent !== undefined ? nodePathToObj.get(rawParent) : undefined;

      // Compute transform
      let transform: Transform = parseTransform3D(n.props.transform)
        ?? parseTransform2D(n.props.transform)
        ?? { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

      const pos3 = parseVec3(n.props.position);
      const pos2 = pos3 ? null : parseVec2(n.props.position);
      if (pos3) transform.position = pos3;
      else if (pos2) transform.position = [pos2[0] * 0.01, -pos2[1] * 0.01, 0];

      const rotDeg = parseVec3(n.props.rotation_degrees);
      const rotRad = parseVec3(n.props.rotation);
      if (rotDeg) {
        transform.rotation = [
          THREE.MathUtils.degToRad(rotDeg[0]),
          THREE.MathUtils.degToRad(rotDeg[1]),
          THREE.MathUtils.degToRad(rotDeg[2]),
        ];
      } else if (rotRad) {
        transform.rotation = rotRad;
      } else if (n.props.rotation !== undefined) {
        const r2 = parseNumber(n.props.rotation, 0);
        transform.rotation = [0, 0, -r2];
      }

      const scl3 = parseVec3(n.props.scale);
      const scl2 = scl3 ? null : parseVec2(n.props.scale);
      if (scl3) transform.scale = scl3;
      else if (scl2) transform.scale = [scl2[0], scl2[1], 1];

      if (i === 0 && attachTransform) {
        transform = attachTransform;
      }

      // Handle instanced external resource (sub-scene .tscn or 3D model .glb/.gltf/.obj/.fbx)
      const instRef = extractExtResourceId(n.attrs.instance);
      if (instRef) {
        const ext = doc.extResources.get(instRef);
        if (ext) {
          if (MODEL_EXT_RE.test(ext.path) && vfs.has(ext.path)) {
            const wrapper = await instantiateModelIntoCollection(ext.path, colId, parentObjId, transform, name);
            if (wrapper) {
              nodePathToId.set(relKey, wrapper.id);
              nodePathToObj.set(relKey, wrapper);
              continue;
            }
          }
          const subDoc = sceneMap.get(ext.path);
          if (subDoc) {
            await buildSceneIntoCollection(subDoc, colId, parentObjId, transform, nextVisited, depth + 1);
            continue;
          }
        }
      }

      // CollisionShape attaches directly to parent physics body!
      if (rawType === 'CollisionShape3D' || rawType === 'CollisionShape2D') {
        const shapeSubRef = extractSubResourceId(n.props.shape);
        const shapeSub = shapeSubRef ? doc.subResources.get(shapeSubRef) : null;
        const colData = shapeSub ? mapColliderShape(shapeSub.type, shapeSub.props) : null;
        if (colData && parentObj) {
          colData.id = uid('col_');
          colData.name = name;
          colData.center = [...transform.position];
          colData.rotation = [...transform.rotation];
          if (!parentObj.physics) {
            parentObj.physics = { enabled: true, bodyType: 'static', mass: 1, collider: colData, colliders: [colData] };
          } else {
            parentObj.physics.enabled = true;
            if (!parentObj.physics.collider) parentObj.physics.collider = colData;
            parentObj.physics.colliders = [...(parentObj.physics.colliders ?? []), colData];
          }
          continue;
        }
      }

      // WorldEnvironment applies scene atmosphere/background
      if (rawType === 'WorldEnvironment') {
        const envSubRef = extractSubResourceId(n.props.environment);
        if (envSubRef && doc.subResources.has(envSubRef)) {
          applyEnvironmentProps(doc.subResources.get(envSubRef)!.props, doc.subResources);
        } else {
          const envExtRef = extractExtResourceId(n.props.environment);
          const envExt = envExtRef ? doc.extResources.get(envExtRef) : null;
          const envTres = envExt ? tresMap.get(envExt.path) : null;
          if (envTres) applyEnvironmentProps(envTres.props, envTres.subResources);
        }
        continue;
      }

      // Resolve node type into real PRISM SceneObject
      let obj: SceneObject | null = null;

      // MeshInstance3D / MultiMeshInstance3D / CSG primitives / external 3D model mesh
      if (rawType === 'MeshInstance3D' || rawType === 'MultiMeshInstance3D' || /^CSG(Box|Sphere|Cylinder|Torus)3D$/.test(rawType)) {
        let meshSpec: ReturnType<typeof mapMeshPrimitive> = null;
        if (rawType.startsWith('CSG')) {
          meshSpec = mapMeshPrimitive(rawType, n.props);
        } else {
          const meshSubRef = extractSubResourceId(n.props.mesh);
          const meshSub = meshSubRef ? doc.subResources.get(meshSubRef) : null;
          if (meshSub) meshSpec = mapMeshPrimitive(meshSub.type, meshSub.props);
          else {
            const meshExtRef = extractExtResourceId(n.props.mesh);
            const meshExt = meshExtRef ? doc.extResources.get(meshExtRef) : null;
            if (meshExt && MODEL_EXT_RE.test(meshExt.path) && vfs.has(meshExt.path)) {
              const wrapper = await instantiateModelIntoCollection(meshExt.path, colId, parentObjId, transform, name);
              if (wrapper) {
                nodePathToId.set(relKey, wrapper.id);
                nodePathToObj.set(relKey, wrapper);
                continue;
              }
            } else if (meshExt && tresMap.has(meshExt.path)) {
              const tres = tresMap.get(meshExt.path)!;
              meshSpec = mapMeshPrimitive(tres.type, tres.props);
            }
          }
        }

        // Resolve material
        let matId: ID | null = null;
        const matProp = n.props['material_override'] ?? n.props['surface_material_override/0'] ?? n.props['material'];
        const matSubRef = extractSubResourceId(matProp);
        if (matSubRef && doc.subResources.has(matSubRef)) {
          const ms = doc.subResources.get(matSubRef)!;
          matId = resolveMaterial(name, ms.props, doc.extResources, `${doc.path}#${matSubRef}`);
        } else {
          const matExtRef = extractExtResourceId(matProp);
          const matExt = matExtRef ? doc.extResources.get(matExtRef) : null;
          const tres = matExt ? tresMap.get(matExt.path) : null;
          if (tres) {
            matId = resolveMaterial(matExt!.path.split('/').pop()?.replace(/\.tres$/i, '') ?? name, tres.props, tres.extResources, matExt!.path);
          }
        }

        if (meshSpec) {
          obj = createMeshObject({ ...meshSpec.mesh, primitive: meshSpec.primitive }, name, colId, matId);
          obj.parentId = parentObjId;
          if (meshSpec.sizeScale) {
            transform.scale = [
              transform.scale[0] * meshSpec.sizeScale[0],
              transform.scale[1] * meshSpec.sizeScale[1],
              transform.scale[2] * meshSpec.sizeScale[2],
            ];
          }
          obj.transform = transform;
        }
      }

      // Cameras
      if (!obj && (rawType === 'Camera3D' || rawType === 'Camera2D')) {
        obj = baseObject('camera', name, colId);
        obj.parentId = parentObjId;
        obj.transform = transform;
        const projInt = parseNumber(n.props.projection, 0);
        const cam: CameraData = {
          projection: rawType === 'Camera2D' || projInt === 1 ? 'orthographic' : 'perspective',
          fov: Math.max(10, Math.min(140, parseNumber(n.props.fov, 75))),
          near: Math.max(0.01, parseNumber(n.props.near, 0.05)),
          far: Math.max(1, parseNumber(n.props.far, 4000)),
          orthoSize: Math.max(0.2, parseNumber(n.props.size, 8)),
          dofEnabled: false,
          dofFocus: 10,
          dofAperture: 2.8,
        };
        obj.camera = cam;
        if (!project.activeCameraId || parseBool(n.props.current)) {
          project.activeCameraId = obj.id;
        }
      }

      // Lights
      if (!obj && (rawType === 'DirectionalLight3D' || rawType === 'OmniLight3D' || rawType === 'SpotLight3D' || rawType === 'DirectionalLight2D' || rawType === 'PointLight2D')) {
        obj = baseObject('light', name, colId);
        obj.parentId = parentObjId;
        obj.transform = transform;
        const col = parseColor(n.props.light_color ?? n.props.color)?.hex ?? '#ffffff';
        const energy = Math.max(0, parseNumber(n.props.light_energy ?? n.props.energy, 1));
        const type: LightData['type'] = rawType.startsWith('Directional')
          ? 'directional'
          : rawType === 'SpotLight3D'
            ? 'spot'
            : 'point';
        obj.light = {
          type,
          color: col,
          intensity: energy,
          distance: Math.max(1, parseNumber(n.props.omni_range ?? n.props.spot_range, 12)),
          decay: 2,
          angle: THREE.MathUtils.degToRad(parseNumber(n.props.spot_angle, 45)),
          penumbra: 0.25,
          castShadow: parseBool(n.props.shadow_enabled, type === 'directional'),
          width: 2,
          height: 2,
        };
      }

      // 2D / 3D Sprite
      if (!obj && (rawType === 'Sprite2D' || rawType === 'Sprite3D' || rawType === 'AnimatedSprite2D')) {
        const texRef = extractExtResourceId(n.props.texture);
        const texExt = texRef ? doc.extResources.get(texRef) : null;
        const texAsset = texExt ? textureAssetByPath.get(texExt.path) : null;
        const mat = defaultMaterial(name);
        mat.textureId = texAsset?.id ?? null;
        mat.textureWrap = 'clamp';
        mat.alphaTest = 0.02;
        mat.transparent = true;
        mat.doubleSided = true;
        project.materials.push(mat);
        const is3dSprite = rawType === 'Sprite3D';
        const pxSize = parseNumber(n.props.pixel_size, 0.01);
        const w = texAsset ? texAsset.width * (is3dSprite ? pxSize : 0.01) : 1;
        const h = texAsset ? texAsset.height * (is3dSprite ? pxSize : 0.01) : 1;
        const mesh = createPrimitive('plane', { size: 1 });
        obj = createMeshObject({ ...mesh, primitive: 'plane' }, name, colId, mat.id);
        obj.isSprite2d = !is3dSprite;
        obj.parentId = parentObjId;
        obj.transform = {
          position: transform.position,
          rotation: is3dSprite
            ? [transform.rotation[0] + Math.PI * 0.5, transform.rotation[1], transform.rotation[2]]
            : [Math.PI * 0.5, transform.rotation[1], transform.rotation[2]],
          scale: [transform.scale[0] * w, 1, transform.scale[1] * h],
        };
      }

      // 2D UI Controls
      const uiKind = !obj ? mapUi2DKind(rawType) : null;
      if (!obj && uiKind) {
        obj = baseObject('empty', name, colId);
        obj.parentId = parentObjId;
        obj.transform = transform;
        const left = parseNumber(n.props.offset_left, 0);
        const top = parseNumber(n.props.offset_top, 0);
        const right = parseNumber(n.props.offset_right, left + 180);
        const bottom = parseNumber(n.props.offset_bottom, top + 40);
        const text = unquote(n.props.text) || undefined;
        const tint = parseColor(n.props.color)?.hex;
        const texRef = extractExtResourceId(n.props.texture);
        const texExt = texRef ? doc.extResources.get(texRef) : null;
        obj.ui2d = {
          kind: uiKind,
          anchor: 'top_left',
          offsetX: Math.round(left),
          offsetY: Math.round(top),
          width: Math.max(20, Math.round(right - left)),
          height: Math.max(16, Math.round(bottom - top)),
          zIndex: 0,
          opacity: 1,
          text,
          bgColor: uiKind === 'texture_rect' ? (tint ?? 'transparent') : tint,
          borderColor: 'transparent',
          borderWidth: 0,
          borderRadius: 0,
          textureId: texExt ? (textureIdByPath.get(texExt.path) ?? null) : null,
          value: n.props.value !== undefined ? parseNumber(n.props.value, 50) : undefined,
          max: n.props.max_value !== undefined ? parseNumber(n.props.max_value, 100) : undefined,
        };
      }

      // Fallback structural node (Group / Physics body / Node3D / Node2D / Node)
      if (!obj) {
        const isPhysicsBody = /^(StaticBody|RigidBody|CharacterBody|AnimatableBody|VehicleBody|Area)(3D|2D)$/.test(rawType);
        const kind: ObjectKind = rawType.endsWith('3D') || rawType.endsWith('2D') ? 'group' : 'empty';
        obj = baseObject(kind, name, colId);
        obj.parentId = parentObjId;
        obj.transform = transform;
        if (isPhysicsBody) {
          const bodyType: PhysicsBodyType = rawType.startsWith('RigidBody') || rawType.startsWith('VehicleBody')
            ? 'dynamic'
            : rawType.startsWith('CharacterBody') || rawType.startsWith('AnimatableBody')
              ? 'kinematic'
              : 'static';
          obj.physics = {
            enabled: true,
            bodyType,
            mass: Math.max(0.1, parseNumber(n.props.mass, 1)),
            isStatic: bodyType === 'static',
            gravity: bodyType === 'dynamic',
          };
        }
      }

      if (n.attrs.groups) {
        try {
          const parsedGroups = JSON.parse(n.attrs.groups);
          if (Array.isArray(parsedGroups) && parsedGroups.length) {
            obj.tags = parsedGroups.map(String);
          }
        } catch { /* ignore malformed groups attribute */ }
      }

      obj.visible = parseBool(n.props.visible, true);
      project.objects.push(obj);
      nodePathToId.set(relKey, obj.id);
      nodePathToObj.set(relKey, obj);
    }
  };

  // 9. Build primary scene + secondary scenes as PRISM Collections
  const orderedScenes: ParsedSceneDoc[] = [];
  if (mainSceneDoc) orderedScenes.push(mainSceneDoc);
  for (const s of sceneMap.values()) {
    if (!mainSceneDoc || s.path !== mainSceneDoc.path) orderedScenes.push(s);
  }

  for (let i = 0; i < orderedScenes.length; i++) {
    await budget();
    const s = orderedScenes[i];
    const colName = s.path.split('/').pop()?.replace(/\.tscn$/i, '') || `Cena_${i + 1}`;
    const colId = uid('col_');
    project.collections.push({
      id: colId,
      name: colName,
      visible: i === 0,
      color: i === 0 ? '#38bdf8' : '#8b5cf6',
    });
    report(`Convertendo cena ${colName} (${i + 1}/${orderedScenes.length})…`);
    await buildSceneIntoCollection(s, colId, null, null, new Set(), 0);
  }

  if (!project.collections.length) {
    project.collections.push({ id: uid('col_'), name: 'Principal', visible: true, color: '#38bdf8' });
  }

  // 10. Import standalone 3D models inside the project that were not directly instanced in a scene
  const primaryColId = project.collections[0].id;
  for (const relPath of vfs.keys()) {
    await budget();
    if (!MODEL_EXT_RE.test(relPath) || importedModelPaths.has(relPath)) continue;
    report(`Importando modelo ${relPath.split('/').pop()}…`);
    await instantiateModelIntoCollection(relPath, primaryColId, null, {
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    });
  }

  // Ensure scene has basic camera/light if empty 3D scene imported
  if (engineMode === '3d' && !project.objects.some((o) => o.kind === 'light')) {
    const sun = baseObject('light', 'Sol_Padrao', primaryColId);
    sun.transform = { position: [12, 18, 10], rotation: [-0.75, 0.55, 0], scale: [1, 1, 1] };
    sun.light = {
      type: 'directional',
      color: '#fff6e5',
      intensity: 1.8,
      distance: 50,
      decay: 2,
      angle: 0.6,
      penumbra: 0.2,
      castShadow: true,
      width: 4,
      height: 4,
    };
    project.objects.push(sun);
  }

  project.projectFolders = Array.from(folderSet);
  project.updatedAt = Date.now();

  return {
    project,
    preservedFiles,
    stats: {
      projectName: project.name,
      mode: engineMode,
      scenesParsed: orderedScenes.length,
      objectsImported: project.objects.length,
      modelsImported,
      materialsImported: project.materials.length,
      texturesImported: project.textures.length,
      scriptsPreserved,
      filesPreserved: preservedFiles.length,
      warnings,
    },
  };
}
