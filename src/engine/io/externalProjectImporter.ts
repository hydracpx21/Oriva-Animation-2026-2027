import JSZip from 'jszip';
import * as THREE from 'three';
import type {
  ActionData,
  CameraData,
  ColliderData,
  ID,
  Interpolation,
  Keyframe,
  LightData,
  MaterialData,
  ObjectKind,
  PhysicsBodyType,
  PostProcessingSettings,
  PrimitiveKind,
  Project,
  RenderSettings,
  SceneObject,
  TextureAsset,
  Track,
  Transform,
  Ui2DKind,
  Vec3,
} from '../../types';
import { baseObject, createEmptyProject, createMeshObject, defaultMaterial, uid } from '../../lib/utils';
import { bytesToBase64Async, createFrameBudget, yieldToMainThread } from '../../lib/asyncYield';
import { createPrimitive } from '../geometry/meshData';
import { defaultMaterialStyle } from '../style/animationStyle';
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
  engineDetected?: string;
  scenesParsed: number;
  objectsImported: number;
  modelsImported: number;
  materialsImported: number;
  texturesImported: number;
  animationsImported: number;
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
/* File Detection & Limits                                             */
/* ------------------------------------------------------------------ */

const MAX_EXTRACTED_FILES = 2500;
const MAX_SINGLE_FILE_BYTES = 48 * 1024 * 1024;
const MAX_TEXT_SAVE_BYTES = 3 * 1024 * 1024;
const MAX_IMAGE_SAVE_BYTES = 24 * 1024 * 1024;
const MAX_BINARY_SAVE_BYTES = 40 * 1024 * 1024;
const MAX_BYTES_CACHE_TOTAL = 64 * 1024 * 1024;

const MODEL_EXT_RE = /\.(glb|gltf|obj|fbx|stl|dae|ply|3mf)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg)$/i;
const AUDIO_EXT_RE = /\.(wav|ogg|mp3)$/i;
const FONT_EXT_RE = /\.(ttf|otf|woff2?)$/i;
const TEXT_PRESERVE_RE = /\.(tscn|tres|escn|gd|cs|gdshader|shader|cfg|json|txt|md|xml|yaml|yml|toml|ini|csv|luau|lua|glsl|wgsl|mtl|srt|gltf|obj|dae)$/i;
const SKIP_DIR_RE = /(?:^|\/)(?:\.godot|\.import|\.git|__MACOSX|node_modules|DerivedDataCache|Intermediate|\.vs|\.idea|__pycache__)(?:\/|$)/i;
const ROOT_CACHE_DIR_RE = /^(?:Library|Temp|Logs|Obj|Saved|Binaries|Build)(?:\/|$)/i;
const SKIP_JUNK_FILE_RE = /\.(meta|uid|DS_Store|tmp|bak|cache)$/i;

function shouldSkipArchivePath(normPath: string, isEngineProjectArchive: boolean): boolean {
  if (!normPath || SKIP_DIR_RE.test(normPath) || SKIP_JUNK_FILE_RE.test(normPath)) return true;
  if (isEngineProjectArchive && ROOT_CACHE_DIR_RE.test(normPath)) return true;
  return false;
}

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

function dirOf(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx >= 0 ? p.slice(0, idx) : '';
}

function baseNameOf(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx >= 0 ? p.slice(idx + 1) : p;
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

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) => {
    const c = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function resolveRelativeResPath(rawPath: string, baseDir: string): string {
  const s = rawPath.trim().replace(/^["']|["']$/g, '');
  if (!s) return '';
  if (/^uid:\/\//i.test(s)) return s;
  if (/^res:\/\//i.test(s)) {
    return normalizeSafePath(s.replace(/^res:\/\//i, '')) ?? '';
  }
  let decoded = s;
  try {
    decoded = decodeURIComponent(s);
  } catch { /* keep raw */ }
  const joined = baseDir ? `${baseDir}/${decoded}` : decoded;
  const parts = joined.replace(/\\/g, '/').split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

function safeJoinNodePath(baseNodePath: string, rel: string): string {
  const cleaned = rel.trim().replace(/\\/g, '/');
  if (!cleaned || cleaned === '.') return baseNodePath || '.';
  const stack = (baseNodePath && baseNodePath !== '.') ? baseNodePath.split('/') : [];
  for (const part of cleaned.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.length ? stack.join('/') : '.';
}

function detectEngineLabel(paths: string[]): string {
  const lower = paths.map((p) => p.toLowerCase());
  if (lower.some((p) => p === 'project.godot' || p.endsWith('.tscn') || p.endsWith('.tres') || p.endsWith('.escn'))) {
    return 'Godot';
  }
  if (lower.some((p) => p.endsWith('.uproject') || p.endsWith('.umap') || p.endsWith('.uasset'))) {
    return 'Unreal Engine';
  }
  if (lower.some((p) => p.endsWith('.unity') || p.endsWith('.prefab') || p.startsWith('projectsettings/'))) {
    return 'Unity';
  }
  if (lower.some((p) => p.endsWith('.blend'))) {
    return 'Blender';
  }
  return 'Pacote 3D';
}

function textureFingerprint(bytes: Uint8Array): string {
  const len = bytes.byteLength;
  const sample = (pos: number) => {
    let h = 2166136261;
    const end = Math.min(len, pos + 32);
    for (let i = Math.max(0, pos); i < end; i++) {
      h ^= bytes[i];
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  };
  return `${len}:${sample(0)}:${sample(len >> 1)}:${sample(Math.max(0, len - 32))}`;
}

function dataUrlFingerprint(dataUrl: string): string {
  const len = dataUrl.length;
  return `${len}:${dataUrl.slice(0, 64)}:${dataUrl.slice(len >> 1, (len >> 1) + 48)}:${dataUrl.slice(-48)}`;
}

/* ------------------------------------------------------------------ */
/* INI / Resource Text Parsers                                         */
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

function extractFloatArray(src: string, key: string): number[] | null {
  const re = new RegExp(`"${key}"\\s*:\\s*PackedFloat(?:32|64)Array\\(([^)]*)\\)|"${key}"\\s*:\\s*\\[([^\\]]*)\\]`);
  const m = re.exec(src);
  if (!m) return null;
  const body = (m[1] ?? m[2] ?? '').trim();
  if (!body) return [];
  const nums = body.split(',').map((s) => Number(s.trim()));
  return nums.some((n) => !Number.isFinite(n)) ? null : nums;
}

function extractTopLevelArrayItems(src: string, key: string): string[] | null {
  const keyRe = new RegExp(`"${key}"\\s*:\\s*\\[`);
  const m = keyRe.exec(src);
  if (!m) return null;
  let i = m.index + m[0].length;
  let depth = 0;
  let inStr = false;
  let esc = false;
  let start = i;
  const items: string[] = [];
  for (; i < src.length; i++) {
    const ch = src[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === '(' || ch === '{' || ch === '[') depth++;
    else if (ch === ')' || ch === '}' || ch === ']') {
      if (depth === 0) {
        const last = src.slice(start, i).trim();
        if (last) items.push(last);
        return items;
      }
      depth--;
    } else if (ch === ',' && depth === 0) {
      const part = src.slice(start, i).trim();
      if (part) items.push(part);
      start = i + 1;
    }
  }
  return items.length ? items : null;
}

/* ------------------------------------------------------------------ */
/* Project Config Parser                                               */
/* ------------------------------------------------------------------ */

interface ParsedProjectConfig {
  name: string;
  mainScene: string | null;
  defaultEnvironment: string | null;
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
  let quality: RenderSettings['quality'] = 'final';
  if (method.includes('compat')) quality = 'rascunho';
  else if (method.includes('mobile')) quality = 'boa';

  const clearParsed = parseColor(rendering['environment/defaults/default_clear_color']);
  const mainRaw = unquote(app['run/main_scene']);
  const mainScene = mainRaw
    ? (/^uid:\/\//i.test(mainRaw) ? mainRaw : (normalizeSafePath(mainRaw.replace(/^res:\/\//i, '')) ?? null))
    : null;

  const envRaw = unquote(rendering['environment/defaults/default_environment']);
  const defaultEnvironment = envRaw
    ? (/^uid:\/\//i.test(envRaw) ? envRaw : (normalizeSafePath(envRaw.replace(/^res:\/\//i, '')) ?? null))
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
    defaultEnvironment,
    width: Math.max(320, Math.round(parseNumber(display['window/size/viewport_width'], 1280))),
    height: Math.max(240, Math.round(parseNumber(display['window/size/viewport_height'], 720))),
    gravity: -Math.abs(parseNumber(physics['3d/default_gravity'], 9.8)),
    quality,
    clearColor: clearParsed?.hex ?? null,
    inputActions,
  };
}

/* ------------------------------------------------------------------ */
/* Resource & Scene Doc Types                                          */
/* ------------------------------------------------------------------ */

interface VirtualFile {
  path: string;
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
  path: string;
  uid?: string;
}

interface ParsedTresResource {
  path: string;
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
  const baseDir = dirOf(filePath);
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
          uid: s.attrs.uid,
        });
      }
    } else if (s.headerType === 'sub_resource') {
      const id = s.attrs.id ?? '';
      if (id) subResources.set(id, { id, type: s.attrs.type ?? '', props: s.props });
    } else if (s.headerType === 'resource') {
      props = s.props;
    }
  }
  return { path: filePath, type, uid: docUid, extResources, subResources, props };
}

function parseTscnText(text: string, filePath: string): ParsedSceneDoc {
  const baseDir = dirOf(filePath);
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
          uid: s.attrs.uid,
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

/* ------------------------------------------------------------------ */
/* Geometry / Collider / UI Mapping                                    */
/* ------------------------------------------------------------------ */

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
/* Instance Cloning (shared materials/textures, unique rig/object IDs) */
/* ------------------------------------------------------------------ */

interface ModelTemplate {
  objects: SceneObject[];
  materials: MaterialData[];
  textures: TextureAsset[];
  actions: ActionData[];
  actionsEmitted: boolean;
}

function cloneModelInstance(
  template: ModelTemplate,
  colId: ID,
  parentId: ID | null,
  transform: Transform,
  overrideName: string,
  emitActions: boolean,
): { wrapper: SceneObject; objects: SceneObject[]; actions: ActionData[] } {
  const objIdMap = new Map<ID, ID>();
  const boneIdMap = new Map<ID, ID>();

  for (const o of template.objects) {
    objIdMap.set(o.id, uid('obj_'));
    if (o.armature) {
      for (const b of o.armature.bones) {
        boneIdMap.set(b.id, uid('bone_'));
      }
    }
  }

  const origIdSet = new Set(template.objects.map((o) => o.id));
  const wrapper = baseObject('group', overrideName, colId);
  wrapper.parentId = parentId;
  wrapper.transform = {
    position: [...transform.position],
    rotation: [...transform.rotation],
    scale: [...transform.scale],
  };

  const clonedObjects: SceneObject[] = [];
  for (const o of template.objects) {
    const newId = objIdMap.get(o.id)!;
    const isRoot = !o.parentId || !origIdSet.has(o.parentId);
    const clone: SceneObject = {
      ...o,
      id: newId,
      collectionId: colId,
      parentId: isRoot ? wrapper.id : (objIdMap.get(o.parentId!) ?? wrapper.id),
      transform: {
        position: [...o.transform.position],
        rotation: [...o.transform.rotation],
        scale: [...o.transform.scale],
      },
      tags: o.tags ? [...o.tags] : undefined,
    };

    if (o.mesh) {
      // Share immutable geometry typed-like arrays across instances for low RAM on Android
      clone.mesh = {
        ...o.mesh,
        skinBoneIds: o.mesh.skinBoneIds ? o.mesh.skinBoneIds.map((bid) => boneIdMap.get(bid) ?? bid) : undefined,
      };
    }

    if (o.armature) {
      const nextPose: Record<ID, Vec3> = {};
      for (const [bid, val] of Object.entries(o.armature.pose)) {
        nextPose[boneIdMap.get(bid) ?? bid] = [...val];
      }
      clone.armature = {
        display: o.armature.display,
        bones: o.armature.bones.map((b) => ({
          ...b,
          id: boneIdMap.get(b.id) ?? b.id,
          parentId: b.parentId ? (boneIdMap.get(b.parentId) ?? b.parentId) : null,
          head: [...b.head],
          tail: [...b.tail],
          rest: [...b.rest],
          restLocalPos: b.restLocalPos ? [...b.restLocalPos] : undefined,
          restLocalQuat: b.restLocalQuat ? [...b.restLocalQuat] : undefined,
          restLocalScale: b.restLocalScale ? [...b.restLocalScale] : undefined,
        })),
        pose: nextPose,
      };
    }

    if (o.skin) {
      clone.skin = {
        ...o.skin,
        armatureId: objIdMap.get(o.skin.armatureId) ?? o.skin.armatureId,
      };
    }

    if (o.boneAttachment) {
      clone.boneAttachment = {
        armatureId: objIdMap.get(o.boneAttachment.armatureId) ?? o.boneAttachment.armatureId,
        boneId: boneIdMap.get(o.boneAttachment.boneId) ?? o.boneAttachment.boneId,
      };
    }

    clonedObjects.push(clone);
  }

  const remappedActions: ActionData[] = [];
  if (emitActions && template.actions.length > 0) {
    for (const act of template.actions) {
      const tracks: Track[] = act.tracks.map((tr) => {
        let nextPath = tr.path;
        if (nextPath.startsWith('bone.')) {
          const rest = nextPath.slice(5);
          const dotIdx = rest.indexOf('.');
          if (dotIdx > 0) {
            const oldBid = rest.slice(0, dotIdx);
            const prop = rest.slice(dotIdx + 1);
            nextPath = `bone.${boneIdMap.get(oldBid) ?? oldBid}.${prop}`;
          }
        }
        return {
          id: uid('trk_'),
          targetId: objIdMap.get(tr.targetId) ?? tr.targetId,
          path: nextPath,
          keys: tr.keys.map((k) => ({
            ...k,
            id: uid('kf_'),
            value: [...k.value],
            handleIn: [...k.handleIn],
            handleOut: [...k.handleOut],
          })),
        };
      });
      remappedActions.push({
        ...act,
        id: uid('act_'),
        tracks,
      });
    }
  }

  return { wrapper, objects: clonedObjects, actions: remappedActions };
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
    const hasEngineRootMarkers = zipEntries.some((e) => /(?:^|\/)(?:ProjectSettings\/|Assets\/.*\.meta$|\.uproject$)/i.test(e.name.replace(/\\/g, '/')));
    for (let i = 0; i < zipEntries.length; i++) {
      const entry = zipEntries[i];
      if ((i & 31) === 0) await budget();
      if (rawVirtual.length >= MAX_EXTRACTED_FILES) {
        warnings.push(`Limite de ${MAX_EXTRACTED_FILES} arquivos atingido; arquivos excedentes ignorados.`);
        break;
      }
      const norm = normalizeSafePath(entry.name);
      if (!norm || shouldSkipArchivePath(norm, hasEngineRootMarkers)) continue;
      const name = baseNameOf(norm);
      rawVirtual.push({
        path: norm,
        name,
        size: 0,
        getBytes: () => entry.async('uint8array'),
      });
    }
  } else {
    const hasEngineRootMarkers = inputFiles.some((f) => {
      const rel = ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name).replace(/\\/g, '/');
      return /(?:^|\/)(?:ProjectSettings\/|Assets\/.*\.meta$|\.uproject$)/i.test(rel);
    });
    for (let i = 0; i < inputFiles.length; i++) {
      const file = inputFiles[i];
      if ((i & 15) === 0) await budget();
      if (rawVirtual.length >= MAX_EXTRACTED_FILES) {
        warnings.push(`Limite de ${MAX_EXTRACTED_FILES} arquivos atingido.`);
        break;
      }
      const rel = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replace(/\\/g, '/');
      const norm = normalizeSafePath(rel);
      if (!norm || shouldSkipArchivePath(norm, hasEngineRootMarkers)) continue;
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
  const isRootEngineProject = rawVirtual.some((f) => {
    const rel = rootPrefix && f.path.startsWith(rootPrefix) ? f.path.slice(rootPrefix.length) : f.path;
    return /^(?:ProjectSettings\/|project\.godot$|.*\.uproject$)/i.test(rel);
  });
  const vfs = new Map<string, VirtualFile>();
  const lowerToPath = new Map<string, string>();
  const basenameToPaths = new Map<string, string[]>();

  for (const f of rawVirtual) {
    const rel = rootPrefix && f.path.startsWith(rootPrefix) ? f.path.slice(rootPrefix.length) : f.path;
    const clean = normalizeSafePath(rel);
    if (!clean || shouldSkipArchivePath(clean, isRootEngineProject)) continue;
    const name = baseNameOf(clean);
    vfs.set(clean, { ...f, path: clean, name });
    lowerToPath.set(clean.toLowerCase(), clean);
    const bl = name.toLowerCase();
    const list = basenameToPaths.get(bl);
    if (list) list.push(clean);
    else basenameToPaths.set(bl, [clean]);
  }

  const engineDetected = detectEngineLabel(Array.from(vfs.keys()));
  const uidToPath = new Map<string, string>();

  const resolveAssetPath = (rawPath: string | undefined, baseDir = '', resUid?: string): string | null => {
    if (resUid && uidToPath.has(resUid)) {
      const mapped = uidToPath.get(resUid)!;
      if (vfs.has(mapped)) return mapped;
      const lm = lowerToPath.get(mapped.toLowerCase());
      if (lm) return lm;
    }
    if (!rawPath) return null;
    const trimmed = rawPath.trim().replace(/^["']|["']$/g, '');
    if (!trimmed || /^data:/i.test(trimmed)) return null;
    if (/^uid:\/\//i.test(trimmed)) {
      const mapped = uidToPath.get(trimmed);
      if (!mapped) return null;
      return vfs.has(mapped) ? mapped : (lowerToPath.get(mapped.toLowerCase()) ?? null);
    }

    const candidate = resolveRelativeResPath(trimmed, baseDir);
    if (candidate) {
      if (vfs.has(candidate)) return candidate;
      const exactLower = lowerToPath.get(candidate.toLowerCase());
      if (exactLower) return exactLower;
    }
    const direct = normalizeSafePath(trimmed);
    if (direct) {
      if (vfs.has(direct)) return direct;
      const directLower = lowerToPath.get(direct.toLowerCase());
      if (directLower) return directLower;
    }

    // Basename fallback (handles Unity/Blender/Unreal moved textures or wrong relative subfolders)
    const bn = baseNameOf(candidate || direct || trimmed).toLowerCase();
    const matches = basenameToPaths.get(bn);
    if (!matches?.length) return null;
    if (matches.length === 1) return matches[0];
    if (baseDir) {
      const lowerBase = baseDir.toLowerCase();
      const sameSub = matches.find((m) => m.toLowerCase().startsWith(`${lowerBase}/`));
      if (sameSub) return sameSub;
      const parentDir = dirOf(baseDir).toLowerCase();
      if (parentDir) {
        const sibling = matches.find((m) => m.toLowerCase().startsWith(`${parentDir}/`));
        if (sibling) return sibling;
      }
    }
    return matches[0];
  };

  // Bounded LRU-like byte cache to prevent mobile OOM on large ZIPs
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const textCache = new Map<string, string>();
  const bytesCache = new Map<string, Uint8Array>();
  let bytesCacheTotal = 0;

  const evictBytesIfNeeded = (needed: number) => {
    if (bytesCacheTotal + needed <= MAX_BYTES_CACHE_TOTAL) return;
    for (const [k, buf] of bytesCache.entries()) {
      // Keep text configs & scene files out of eviction concerns (they stay in textCache)
      bytesCache.delete(k);
      bytesCacheTotal -= buf.byteLength;
      if (bytesCacheTotal + needed <= MAX_BYTES_CACHE_TOTAL * 0.7) break;
    }
  };

  const readBytes = async (relPath: string): Promise<Uint8Array | null> => {
    const resolved = vfs.has(relPath) ? relPath : (lowerToPath.get(relPath.toLowerCase()) ?? relPath);
    const cached = bytesCache.get(resolved);
    if (cached) return cached;
    const f = vfs.get(resolved);
    if (!f) return null;
    const bytes = await f.getBytes();
    if (bytes.byteLength > MAX_SINGLE_FILE_BYTES) {
      warnings.push(`Arquivo ignorado por tamanho: ${resolved}`);
      return null;
    }
    evictBytesIfNeeded(bytes.byteLength);
    bytesCache.set(resolved, bytes);
    bytesCacheTotal += bytes.byteLength;
    return bytes;
  };

  const readText = async (relPath: string): Promise<string | null> => {
    const resolved = vfs.has(relPath) ? relPath : (lowerToPath.get(relPath.toLowerCase()) ?? relPath);
    const cached = textCache.get(resolved);
    if (cached !== undefined) return cached;
    const bytes = await readBytes(resolved);
    if (!bytes) return null;
    const text = decoder.decode(bytes);
    textCache.set(resolved, text);
    return text;
  };

  // 2. Parse project configuration
  report('Lendo configuração do projeto…');
  const projectGodotPath = lowerToPath.get('project.godot') ?? null;
  const configText = projectGodotPath ? await readText(projectGodotPath) : null;
  const fallbackName = rootPrefix
    ? rootPrefix.replace(/\/+$/, '').split('/').pop() || 'Projeto Importado'
    : (inputFiles[0]?.name.replace(/\.[^.]+$/, '') || 'Projeto Importado');
  const config: ParsedProjectConfig = configText
    ? parseProjectConfig(configText)
    : {
        name: fallbackName,
        mainScene: null,
        defaultEnvironment: null,
        width: 1280,
        height: 720,
        gravity: -9.8,
        quality: 'final',
        clearColor: null,
        inputActions: {},
      };

  // 3. Parse all .tres, .tscn, .escn, and .import uid mappings
  report('Analisando cenas e recursos…');
  const tresMap = new Map<string, ParsedTresResource>();
  const sceneMap = new Map<string, ParsedSceneDoc>();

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
          if (cleanSrc) {
            const actual = vfs.has(cleanSrc) ? cleanSrc : (lowerToPath.get(cleanSrc.toLowerCase()) ?? cleanSrc);
            uidToPath.set(uidM[1], actual);
          }
        }
      }
    }
  }

  const findTres = (path: string | null): ParsedTresResource | null => {
    if (!path) return null;
    return tresMap.get(path) ?? tresMap.get(lowerToPath.get(path.toLowerCase()) ?? '') ?? null;
  };
  const findScene = (path: string | null): ParsedSceneDoc | null => {
    if (!path) return null;
    return sceneMap.get(path) ?? sceneMap.get(lowerToPath.get(path.toLowerCase()) ?? '') ?? null;
  };

  const resolvedMainScenePath = config.mainScene ? resolveAssetPath(config.mainScene) : null;
  const mainSceneDoc = findScene(resolvedMainScenePath) || Array.from(sceneMap.values())[0] || null;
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
    project.environment.colorB = config.clearColor;
  }
  const postProcessing: PostProcessingSettings = {
    bloomEnabled: false,
    bloomStrength: 0.22,
    bloomRadius: 0.35,
    bloomThreshold: 1.05,
    toneMapping: 'aces',
    exposureBoost: 1,
    contrastBoost: 1,
    saturationBoost: 1,
  };
  project.postProcessing = postProcessing;
  project.collections = [];
  project.objects = [];
  project.materials = [];
  project.textures = [];
  project.audioClips = [];
  project.preserveOriginalFolders = true;

  // Keep placeholder action aside so real imported animations become active immediately
  const placeholderAction = project.actions[0] ?? null;

  // 5. Preserve original folder hierarchy & register deduplicated textures/audio
  report('Importando recursos e preservando estrutura de pastas…');
  const preservedFiles: PreservedProjectFile[] = [];
  const textureIdByPath = new Map<string, ID>();
  const textureAssetByPath = new Map<string, TextureAsset>();
  const textureIdByFingerprint = new Map<string, ID>();
  const folderSet = new Set<string>();
  let scriptsPreserved = 0;

  const ensureFolder = (p: string) => {
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i++) {
      folderSet.add(parts.slice(0, i).join('/'));
    }
  };

  const resolveTextureAsset = (ext?: ParsedExtResource | null): TextureAsset | null => {
    if (!ext) return null;
    const resolved = resolveAssetPath(ext.path, '', ext.uid);
    if (!resolved) return null;
    return textureAssetByPath.get(resolved) ?? null;
  };

  const resolveTextureId = (ext?: ParsedExtResource | null): ID | null => {
    return resolveTextureAsset(ext)?.id ?? null;
  };

  const registerTextureUnique = (tex: TextureAsset, fp?: string): ID => {
    const key = fp ?? dataUrlFingerprint(tex.dataUrl);
    const existing = textureIdByFingerprint.get(key);
    if (existing) return existing;
    if (!project.textures.some((t) => t.id === tex.id)) {
      project.textures.push(tex);
    }
    textureIdByFingerprint.set(key, tex.id);
    return tex.id;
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

      const fp = textureFingerprint(bytes);
      const dupId = textureIdByFingerprint.get(fp);
      if (dupId) {
        const dupAsset = project.textures.find((t) => t.id === dupId);
        textureIdByPath.set(relPath, dupId);
        if (dupAsset) textureAssetByPath.set(relPath, dupAsset);
        continue;
      }

      const dims = await new Promise<{ w: number; h: number }>((resolve) => {
        if (typeof Image === 'undefined') {
          resolve({ w: 512, h: 512 });
          return;
        }
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth || img.width || 512, h: img.naturalHeight || img.height || 512 });
        img.onerror = () => resolve({ w: 512, h: 512 });
        img.src = dataUrl;
      });
      const texAsset: TextureAsset = {
        id: uid('tex_'),
        name: baseNameOf(relPath),
        dataUrl,
        width: dims.w,
        height: dims.h,
      };
      registerTextureUnique(texAsset, fp);
      textureIdByPath.set(relPath, texAsset.id);
      textureAssetByPath.set(relPath, texAsset);
    } else if (AUDIO_EXT_RE.test(lower)) {
      const bytes = await readBytes(relPath);
      if (!bytes || bytes.byteLength > MAX_BINARY_SAVE_BYTES) continue;
      const mime = mimeForAudioPath(lower);
      const b64 = await bytesToBase64Async(bytes);
      const dataUrl = `data:${mime};base64,${b64}`;
      preservedFiles.push({ path: relPath, kind: 'binary', dataUrl });
      project.audioClips!.push({
        id: uid('aud_'),
        name: baseNameOf(relPath),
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

  if (Object.keys(config.inputActions).length > 0) {
    preservedFiles.push({
      path: 'Input.cfg.json',
      kind: 'text',
      text: JSON.stringify({ actions: config.inputActions }, null, 2),
    });
  }

  // 6. Full Material & Visual Style Resolution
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
    if (props.metallic_specular !== undefined) {
      mat.specularIntensity = Math.max(0, Math.min(1, parseNumber(props.metallic_specular, 0.5) * 2));
    }
    if (props.normal_scale !== undefined) {
      mat.normalScale = Math.max(0, Math.min(4, parseNumber(props.normal_scale, 1)));
    }
    if (parseBool(props.emission_enabled)) {
      const em = parseColor(props.emission);
      if (em) mat.emissive = em.hex;
      mat.emissiveIntensity = Math.max(0, parseNumber(props.emission_energy_multiplier, 1));
    }
    if (props.transparency !== undefined) {
      const trMode = parseNumber(props.transparency, 0);
      if (trMode === 2 || trMode === 3) {
        // Alpha scissor / hash
        mat.alphaTest = Math.max(0.01, Math.min(0.99, parseNumber(props.alpha_scissor_threshold, 0.5)));
      } else if (trMode > 0) {
        mat.transparent = true;
      }
    }
    if (props.cull_mode !== undefined && parseNumber(props.cull_mode, 0) === 2) {
      mat.doubleSided = true;
    }
    if (parseBool(props.vertex_color_use_as_albedo)) {
      mat.vertexColors = true;
    }
    const uvScale = parseVec3(props.uv1_scale);
    if (uvScale) mat.textureRepeat = [uvScale[0], uvScale[1]];
    const uvOffset = parseVec3(props.uv1_offset);
    if (uvOffset) mat.textureOffset = [uvOffset[0], uvOffset[1]];

    const bindTex = (propName: string): ID | null => {
      const ref = extractExtResourceId(props[propName]);
      if (!ref) return null;
      return resolveTextureId(extResources.get(ref));
    };
    const albId = bindTex('albedo_texture');
    if (albId) mat.textureId = albId;
    const nrmId = bindTex('normal_texture');
    if (nrmId) mat.normalTextureId = nrmId;
    const rghId = bindTex('roughness_texture');
    if (rghId) mat.roughnessTextureId = rghId;
    const metId = bindTex('metallic_texture');
    if (metId) mat.metalnessTextureId = metId;
    const emId = bindTex('emission_texture');
    if (emId) mat.emissiveTextureId = emId;
    const aoId = bindTex('ao_texture');
    if (aoId) mat.aoTextureId = aoId;

    // Godot 4 ORMMaterial3D packed map fallback (R=AO, G=Roughness, B=Metallic)
    const ormId = bindTex('orm_texture');
    if (ormId) {
      if (!mat.aoTextureId) mat.aoTextureId = ormId;
      if (!mat.roughnessTextureId) mat.roughnessTextureId = ormId;
      if (!mat.metalnessTextureId) mat.metalnessTextureId = ormId;
    }

    // Avoid pure blinding white untextured meshes when albedo_texture is missing/unconverted
    if (!mat.textureId && mat.color.toLowerCase() === '#ffffff' && !mat.emissiveIntensity) {
      mat.color = '#b8bfcc';
    }

    // Preserve engine shader / cartoon style (avoid flat2d white silhouette when untextured)
    if (props.shading_mode !== undefined && parseNumber(props.shading_mode, 1) === 0 && (mat.textureId || col)) {
      mat.style = { ...defaultMaterialStyle(), shaderModel: 'flat2d' };
    } else if (props.diffuse_mode !== undefined && parseNumber(props.diffuse_mode, 0) === 3) {
      // DIFFUSE_TOON
      mat.style = { ...defaultMaterialStyle(), shaderModel: 'cel', toonBands: 3 };
    }

    project.materials.push(mat);
    if (cacheKey) materialCache.set(cacheKey, mat.id);
    return mat.id;
  };

  // 7. Environment, Sky, Skybox, Fog, Tonemapping & Glow/Bloom
  const applyEnvironmentProps = (
    props: Record<string, string>,
    subResources: Map<string, ParsedSubResource>,
    extResources: Map<string, ParsedExtResource>,
  ) => {
    const env = project.environment;
    const bgMode = props.background_mode !== undefined ? parseNumber(props.background_mode, 0) : -1;
    const bgCol = parseColor(props.background_color);
    if (bgCol && (bgMode === 1 || bgMode === -1)) {
      env.background = 'solid';
      env.colorA = bgCol.hex;
      env.colorB = bgCol.hex;
    }

    if (bgMode === 2) {
      let skyProps: Record<string, string> | null = null;
      let skySubs = subResources;
      let skyExts = extResources;
      const skySubRef = extractSubResourceId(props.sky);
      const skyExtRef = !skySubRef ? extractExtResourceId(props.sky) : null;
      if (skySubRef && subResources.has(skySubRef)) {
        skyProps = subResources.get(skySubRef)!.props;
      } else if (skyExtRef) {
        const ext = extResources.get(skyExtRef);
        const skyTres = ext ? findTres(resolveAssetPath(ext.path, '', ext.uid)) : null;
        if (skyTres) {
          skyProps = skyTres.props;
          skySubs = skyTres.subResources;
          skyExts = skyTres.extResources;
        }
      }

      if (skyProps) {
        let skyMatType = '';
        let skyMatProps: Record<string, string> | null = null;
        let skyMatExts = skyExts;
        const smSubRef = extractSubResourceId(skyProps.sky_material);
        const smExtRef = !smSubRef ? extractExtResourceId(skyProps.sky_material) : null;
        if (smSubRef && skySubs.has(smSubRef)) {
          const sm = skySubs.get(smSubRef)!;
          skyMatType = sm.type;
          skyMatProps = sm.props;
        } else if (smExtRef) {
          const ext = skyExts.get(smExtRef);
          const smTres = ext ? findTres(resolveAssetPath(ext.path, '', ext.uid)) : null;
          if (smTres) {
            skyMatType = smTres.type;
            skyMatProps = smTres.props;
            skyMatExts = smTres.extResources;
          }
        }

        if (skyMatProps) {
          if (skyMatType === 'PanoramaSkyMaterial') {
            const panoRef = extractExtResourceId(skyMatProps.panorama);
            const panoAsset = panoRef ? resolveTextureAsset(skyMatExts.get(panoRef)) : null;
            if (panoAsset) {
              env.background = 'skybox';
              env.skybox = {
                kind: 'image',
                name: panoAsset.name,
                format: panoAsset.name.split('.').pop()?.toLowerCase() || 'png',
                dataUrl: panoAsset.dataUrl,
                rotation: 0,
                intensity: Math.max(0.2, Math.min(1.35, parseNumber(skyMatProps.energy_multiplier, 1))),
                blur: 0,
                scale: 1,
              };
            }
          } else if (skyMatType === 'PhysicalSkyMaterial') {
            env.background = 'sky';
          } else {
            const top = parseColor(skyMatProps.sky_top_color);
            const hor = parseColor(skyMatProps.sky_horizon_color);
            if (top && hor) {
              env.background = 'gradient';
              env.colorA = top.hex;
              env.colorB = hor.hex;
            } else {
              env.background = 'sky';
            }
          }
        }
      }
    }

    const ambCol = parseColor(props.ambient_light_color);
    if (ambCol) env.ambientColor = ambCol.hex;
    if (props.ambient_light_energy !== undefined) {
      // Clamp ambient energy so it never stacks with Three.js hemi/key/IBL into blinding white
      env.ambientIntensity = Math.max(0.15, Math.min(0.95, parseNumber(props.ambient_light_energy, env.ambientIntensity)));
      env.giIntensity = Math.min(env.giIntensity ?? 0.65, 0.5);
    }

    if (parseBool(props.fog_enabled)) {
      const density = parseNumber(props.fog_density, 0.01);
      // Very dense Godot exponential fog converts into an opaque white wall in linear Three.js fog
      if (density > 0 && density <= 0.15) {
        env.fogEnabled = true;
        const fc = parseColor(props.fog_light_color);
        if (fc) env.fogColor = fc.hex;
        env.fogFar = Math.max(80, Math.min(450, Math.round(4.5 / Math.max(density, 0.005))));
        env.fogNear = Math.max(20, Math.min(env.fogFar * 0.45, Math.round(env.fogFar * 0.28)));
      }
    }

    if (props.tonemap_mode !== undefined) {
      const tm = parseNumber(props.tonemap_mode, 2);
      // Avoid raw linear tone mapping which clips bright scenes straight to pure white
      postProcessing.toneMapping =
        tm === 1 ? 'reinhard' : tm === 4 ? 'agx' : 'aces';
    }
    if (props.tonemap_exposure !== undefined) {
      env.exposure = Math.max(0.65, Math.min(1.35, parseNumber(props.tonemap_exposure, 1.05)));
    }

    if (parseBool(props.glow_enabled)) {
      const rawThreshold = props.glow_hdr_threshold !== undefined ? parseNumber(props.glow_hdr_threshold, 1.05) : 1.05;
      const rawIntensity = props.glow_intensity !== undefined ? parseNumber(props.glow_intensity, 0.5) : 0.5;
      postProcessing.bloomEnabled = true;
      postProcessing.bloomStrength = Math.max(0.05, Math.min(0.38, rawIntensity * 0.25));
      postProcessing.bloomRadius = 0.35;
      // Enforce HDR bloom threshold >= 0.95 so normal surfaces never bloom into a white screen
      postProcessing.bloomThreshold = Math.max(0.95, Math.min(2.5, rawThreshold < 0.7 ? 1.05 : rawThreshold));
    }

    if (parseBool(props.adjustment_enabled)) {
      if (props.adjustment_brightness !== undefined) {
        postProcessing.exposureBoost = Math.max(0.75, Math.min(1.2, parseNumber(props.adjustment_brightness, 1)));
      }
      if (props.adjustment_contrast !== undefined) {
        postProcessing.contrastBoost = Math.max(0.7, Math.min(1.35, parseNumber(props.adjustment_contrast, 1)));
      }
      if (props.adjustment_saturation !== undefined) {
        postProcessing.saturationBoost = Math.max(0, Math.min(1.6, parseNumber(props.adjustment_saturation, 1)));
      }
    }
  };

  // Apply project-level default environment if configured in project.godot
  if (config.defaultEnvironment) {
    const defaultEnvPath = resolveAssetPath(config.defaultEnvironment);
    const defaultEnvTres = findTres(defaultEnvPath);
    if (defaultEnvTres) {
      applyEnvironmentProps(defaultEnvTres.props, defaultEnvTres.subResources, defaultEnvTres.extResources);
    }
  }

  // 8. Smart Companion File Gathering & Cached 3D Model Importer
  let modelsImported = 0;
  const importedModelPaths = new Set<string>();
  const modelTemplateCache = new Map<string, ModelTemplate>();

  const collectCompanionPaths = async (modelPath: string): Promise<string[]> => {
    const seen = new Set<string>([modelPath]);
    const baseDir = dirOf(modelPath);
    const lower = modelPath.toLowerCase();

    const addResolved = (raw: string | undefined, fromDir: string) => {
      const r = resolveAssetPath(raw, fromDir);
      if (r && !seen.has(r)) seen.add(r);
      return r;
    };

    if (lower.endsWith('.gltf')) {
      const txt = await readText(modelPath);
      if (txt) {
        try {
          const json = JSON.parse(txt) as {
            buffers?: Array<{ uri?: string }>;
            images?: Array<{ uri?: string }>;
          };
          for (const b of json.buffers ?? []) addResolved(b.uri, baseDir);
          for (const img of json.images ?? []) addResolved(img.uri, baseDir);
        } catch { /* fallback below */ }
      }
    } else if (lower.endsWith('.obj')) {
      const txt = await readText(modelPath);
      if (txt) {
        const mtlPaths: string[] = [];
        const lines = txt.split(/\r?\n/);
        for (const line of lines) {
          const m = /^\s*mtllib\s+(.+)$/i.exec(line);
          if (!m) continue;
          const mtlPath = addResolved(m[1].trim(), baseDir);
          if (mtlPath) mtlPaths.push(mtlPath);
        }
        for (const mtlPath of mtlPaths) {
          const mtlTxt = await readText(mtlPath);
          if (!mtlTxt) continue;
          const mtlDir = dirOf(mtlPath);
          for (const line of mtlTxt.split(/\r?\n/)) {
            const tm = /^\s*(?:map_Kd|map_Ka|map_Ks|map_Ke|map_d|map_Ns|map_Bump|bump|norm|map_Roughness|map_Metallic)\s+(.+)$/i.exec(line);
            if (!tm) continue;
            // Strip MTL options such as -s u v w, -o u v w, -bm val, -clamp on
            const cleaned = tm[1].trim()
              .replace(/(?:-[so]\s+[+-]?\d*\.?\d+(?:\s+[+-]?\d*\.?\d+){0,2}|-t\s+[+-]?\d*\.?\d+(?:\s+[+-]?\d*\.?\d+){0,2}|-mm\s+[+-]?\d*\.?\d+\s+[+-]?\d*\.?\d+|-(?:bm|boost|texres)\s+[+-]?\d*\.?\d+|-(?:blendu|blendv|cc|clamp|imfchan)\s+\S+)\s+/gi, '')
              .trim();
            if (cleaned) addResolved(cleaned, mtlDir);
          }
        }
      }
    } else if (lower.endsWith('.fbx') || lower.endsWith('.dae')) {
      // Gather textures inside the same folder or dedicated sibling textures/maps folders
      const parentDir = dirOf(baseDir);
      const texFolderRe = /(?:^|\/)(?:textures|texture|maps|materials)(?:\/|$)/i;
      for (const rel of vfs.keys()) {
        if (seen.has(rel) || !IMAGE_EXT_RE.test(rel)) continue;
        const rDir = dirOf(rel);
        const sameFolder = rDir === baseDir;
        const inTexSub = baseDir
          ? rDir.toLowerCase().startsWith(`${baseDir.toLowerCase()}/`) && texFolderRe.test(rDir)
          : texFolderRe.test(rDir);
        const inSiblingTex = parentDir
          && rDir.toLowerCase().startsWith(`${parentDir.toLowerCase()}/`)
          && texFolderRe.test(rDir);
        if (sameFolder || inTexSub || inSiblingTex) {
          seen.add(rel);
        }
      }
    }

    // Always include direct sibling .bin/.mtl/.png fallback only if no companions were discovered for gltf/obj
    if (seen.size === 1 && /\.(gltf|obj|dae)$/i.test(lower)) {
      for (const rel of vfs.keys()) {
        if (rel === modelPath) continue;
        if (dirOf(rel) !== baseDir) continue;
        if (/\.(bin|mtl|png|jpe?g|webp)$/i.test(rel)) seen.add(rel);
      }
    }

    return Array.from(seen);
  };

  const buildFileForModel = async (modelPath: string): Promise<File[]> => {
    const paths = await collectCompanionPaths(modelPath);
    const out: File[] = [];
    for (const p of paths) {
      const bytes = await readBytes(p);
      if (!bytes) continue;
      out.push(new File([bytes.slice()], baseNameOf(p)));
    }
    return out;
  };

  const instantiateModelIntoCollection = async (
    modelPath: string,
    colId: ID,
    parentId: ID | null,
    transform: Transform,
    overrideName: string | undefined,
    autoNormalizeScale: boolean,
    materialOverrideId?: ID | null,
  ): Promise<SceneObject | null> => {
    try {
      let template = modelTemplateCache.get(modelPath);
      if (!template) {
        const modelFiles = await buildFileForModel(modelPath);
        if (!modelFiles.length) return null;
        const imported = await importModelFiles(modelFiles, colId, {
          unitScale: 1,
          autoNormalizeScale,
          centerOrigin: false,
          placeOnFloor: false,
        });

        // Deduplicate & register textures once per unique content
        const texIdRemap = new Map<ID, ID>();
        for (const tex of imported.textures) {
          const finalId = registerTextureUnique(tex);
          texIdRemap.set(tex.id, finalId);
        }
        for (const mat of imported.materials) {
          if (mat.textureId && texIdRemap.has(mat.textureId)) mat.textureId = texIdRemap.get(mat.textureId)!;
          if (mat.normalTextureId && texIdRemap.has(mat.normalTextureId)) mat.normalTextureId = texIdRemap.get(mat.normalTextureId)!;
          if (mat.roughnessTextureId && texIdRemap.has(mat.roughnessTextureId)) mat.roughnessTextureId = texIdRemap.get(mat.roughnessTextureId)!;
          if (mat.metalnessTextureId && texIdRemap.has(mat.metalnessTextureId)) mat.metalnessTextureId = texIdRemap.get(mat.metalnessTextureId)!;
          if (mat.emissiveTextureId && texIdRemap.has(mat.emissiveTextureId)) mat.emissiveTextureId = texIdRemap.get(mat.emissiveTextureId)!;
          if (mat.alphaTextureId && texIdRemap.has(mat.alphaTextureId)) mat.alphaTextureId = texIdRemap.get(mat.alphaTextureId)!;
          if (mat.aoTextureId && texIdRemap.has(mat.aoTextureId)) mat.aoTextureId = texIdRemap.get(mat.aoTextureId)!;
          if (!project.materials.some((m) => m.id === mat.id)) project.materials.push(mat);
        }

        template = {
          objects: imported.objects,
          materials: imported.materials,
          textures: imported.textures,
          actions: imported.actions,
          actionsEmitted: false,
        };
        modelTemplateCache.set(modelPath, template);
      }

      const label = overrideName || baseNameOf(modelPath).replace(/\.[^.]+$/, '') || 'Modelo';
      const emitActions = !template.actionsEmitted;
      const cloned = cloneModelInstance(template, colId, parentId, transform, label, emitActions);
      if (emitActions) template.actionsEmitted = true;

      if (materialOverrideId) {
        for (const co of cloned.objects) {
          if (co.mesh) co.mesh.materialId = materialOverrideId;
        }
      }

      project.objects.push(cloned.wrapper);
      for (const co of cloned.objects) project.objects.push(co);
      for (const act of cloned.actions) project.actions.push(act);

      importedModelPaths.add(modelPath);
      modelsImported++;
      return cloned.wrapper;
    } catch (err) {
      warnings.push(`Falha ao importar modelo ${modelPath}: ${err instanceof Error ? err.message : 'erro desconhecido'}`);
      return null;
    }
  };

  // 9. AnimationPlayer / Animation SubResource Parser
  const convertGodotAnimation = (
    animId: string,
    animProps: Record<string, string>,
    rootNodePath: string,
    nodePathToId: Map<string, ID>,
    fps: number,
  ): ActionData | null => {
    const lengthSec = Math.max(0.05, parseNumber(animProps.length, 1));
    const loopMode = parseNumber(animProps.loop_mode, 0);
    const loop = loopMode > 0 || parseBool(animProps.loop);
    const animName = unquote(animProps.resource_name) || animId.replace(/^Animation_/i, 'Anim_') || 'Animacao';

    const trackIndices = new Set<number>();
    for (const k of Object.keys(animProps)) {
      const m = /^tracks\/(\d+)\//.exec(k);
      if (m) trackIndices.add(Number(m[1]));
    }

    const tracks: Track[] = [];
    for (const idx of Array.from(trackIndices).sort((a, b) => a - b)) {
      const trackType = unquote(animProps[`tracks/${idx}/type`]).toLowerCase();
      const rawPathVal = (animProps[`tracks/${idx}/path`] ?? '').trim();
      const npMatch = /NodePath\(\s*["']([^"']+)["']\s*\)/.exec(rawPathVal);
      const rawPath = npMatch ? npMatch[1] : unquote(rawPathVal);
      const keysRaw = animProps[`tracks/${idx}/keys`];
      if (!rawPath || !keysRaw) continue;

      const colonIdx = rawPath.indexOf(':');
      const relNode = colonIdx === -1 ? rawPath : rawPath.slice(0, colonIdx);
      const propPath = colonIdx === -1 ? '' : rawPath.slice(colonIdx + 1);
      const resolvedNodePath = safeJoinNodePath(rootNodePath, relNode);
      const targetId = nodePathToId.get(resolvedNodePath) ?? nodePathToId.get(relNode);
      if (!targetId) continue;

      let prismPath: string | null = null;
      let isDeg = false;
      if (trackType === 'position_3d' || propPath === 'position') prismPath = 'position';
      else if (trackType === 'scale_3d' || propPath === 'scale') prismPath = 'scale';
      else if (trackType === 'rotation_3d' || propPath === 'rotation') prismPath = 'rotation';
      else if (propPath === 'rotation_degrees') { prismPath = 'rotation'; isDeg = true; }
      else if (propPath === 'visible') prismPath = 'visible';
      if (!prismPath) continue;

      const interpRaw = parseNumber(animProps[`tracks/${idx}/interp`], 1);
      const interp: Interpolation = interpRaw === 0 ? 'constant' : interpRaw === 2 ? 'bezier' : 'linear';
      const keyframes: Keyframe[] = [];

      // Godot 4 compact PackedFloat32Array format for position_3d/scale_3d/rotation_3d
      const packedMatch = /^PackedFloat(?:32|64)Array\(([^)]*)\)/.exec(keysRaw.trim());
      if (packedMatch && (trackType === 'position_3d' || trackType === 'scale_3d' || trackType === 'rotation_3d')) {
        const nums = packedMatch[1].trim()
          ? packedMatch[1].split(',').map((s) => Number(s.trim()))
          : [];
        const stride = trackType === 'rotation_3d' ? 6 : 5;
        if (!nums.some((n) => !Number.isFinite(n))) {
          for (let j = 0; j + stride - 1 < nums.length; j += stride) {
            const frame = Math.max(0, Math.round(nums[j] * fps));
            let vec: number[];
            if (trackType === 'rotation_3d') {
              const e = new THREE.Euler().setFromQuaternion(
                new THREE.Quaternion(nums[j + 2], nums[j + 3], nums[j + 4], nums[j + 5]),
                'XYZ',
              );
              vec = [e.x, e.y, e.z];
            } else {
              vec = [nums[j + 2], nums[j + 3], nums[j + 4]];
            }
            keyframes.push({
              id: uid('kf_'),
              frame,
              value: vec,
              interp,
              handleIn: [-4, 0],
              handleOut: [4, 0],
            });
          }
        }
      } else {
        const times = extractFloatArray(keysRaw, 'times');
        const values = extractTopLevelArrayItems(keysRaw, 'values');
        if (!times || !values || !times.length) continue;

        const count = Math.min(times.length, values.length);
        for (let ki = 0; ki < count; ki++) {
          const frame = Math.max(0, Math.round(times[ki] * fps));
          const rawVal = values[ki];
          let vec: number[] | null = null;

          const v3 = parseVec3(rawVal);
          if (v3) {
            vec = isDeg
              ? [THREE.MathUtils.degToRad(v3[0]), THREE.MathUtils.degToRad(v3[1]), THREE.MathUtils.degToRad(v3[2])]
              : v3;
          } else {
            const q = parseNumbersInCall(rawVal, 'Quaternion');
            if (q && q.length >= 4 && prismPath === 'rotation') {
              const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q[0], q[1], q[2], q[3]), 'XYZ');
              vec = [e.x, e.y, e.z];
            } else {
              const v2 = parseVec2(rawVal);
              if (v2) {
                vec = prismPath === 'position'
                  ? [v2[0] * 0.01, -v2[1] * 0.01, 0]
                  : [v2[0], v2[1], 1];
              } else if (prismPath === 'visible') {
                vec = [parseBool(rawVal, true) ? 1 : 0];
              } else {
                const scalar = parseNumber(rawVal, Number.NaN);
                if (Number.isFinite(scalar)) {
                  vec = isDeg ? [0, 0, -THREE.MathUtils.degToRad(scalar)] : [0, 0, -scalar];
                }
              }
            }
          }
          if (!vec) continue;
          keyframes.push({
            id: uid('kf_'),
            frame,
            value: vec,
            interp,
            handleIn: [-4, 0],
            handleOut: [4, 0],
          });
        }
      }

      if (keyframes.length > 0) {
        tracks.push({
          id: uid('trk_'),
          targetId,
          path: prismPath,
          keys: keyframes,
        });
      }
    }

    if (!tracks.length) return null;
    const frameEnd = Math.max(1, Math.round(lengthSec * fps));
    return {
      id: uid('act_'),
      name: animName,
      tracks,
      frameStart: 0,
      frameEnd,
      loop,
    };
  };

  // 10. Recursive Scene Builder
  const resolveNodeMaterial = (
    nodeName: string,
    props: Record<string, string>,
    doc: ParsedSceneDoc,
    forExternalModel = false,
  ): ID | null => {
    const matProp = props['material_override'] ?? props['surface_material_override/0'] ?? props['material'];
    if (!matProp) return null;

    const isSupportedMat = (type: string) =>
      !type || /StandardMaterial3D|ORMMaterial3D|BaseMaterial3D|SpatialMaterial/i.test(type);
    const hasMeaningfulOverride = (p: Record<string, string>) =>
      Boolean(
        p.albedo_texture
        || p.orm_texture
        || p.albedo_color
        || p.emission_enabled
        || (p.diffuse_mode !== undefined && parseNumber(p.diffuse_mode, 0) === 3),
      );

    const matSubRef = extractSubResourceId(matProp);
    if (matSubRef && doc.subResources.has(matSubRef)) {
      const ms = doc.subResources.get(matSubRef)!;
      if (forExternalModel && (!isSupportedMat(ms.type) || !hasMeaningfulOverride(ms.props))) return null;
      return resolveMaterial(nodeName, ms.props, doc.extResources, `${doc.path}#${matSubRef}`);
    }
    const matExtRef = extractExtResourceId(matProp);
    const matExt = matExtRef ? doc.extResources.get(matExtRef) : null;
    const resolved = matExt ? resolveAssetPath(matExt.path, '', matExt.uid) : null;
    const tres = findTres(resolved);
    if (tres) {
      if (forExternalModel && (!isSupportedMat(tres.type) || !hasMeaningfulOverride(tres.props))) return null;
      return resolveMaterial(baseNameOf(tres.path).replace(/\.tres$/i, '') || nodeName, tres.props, tres.extResources, tres.path);
    }
    return null;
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
    const pendingAnimPlayers: Array<{ node: SectionBlock; relKey: string }> = [];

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

      // Defer AnimationPlayer until all sibling nodes have IDs
      if (rawType === 'AnimationPlayer') {
        pendingAnimPlayers.push({ node: n, relKey });
        continue;
      }

      // Handle instanced external resource (sub-scene .tscn or 3D model .glb/.gltf/.obj/.fbx)
      const instRef = extractExtResourceId(n.attrs.instance);
      if (instRef) {
        const ext = doc.extResources.get(instRef);
        const resolvedInst = ext ? resolveAssetPath(ext.path, '', ext.uid) : null;
        if (resolvedInst) {
          if (MODEL_EXT_RE.test(resolvedInst)) {
            const matOverride = resolveNodeMaterial(name, n.props, doc, true);
            const wrapper = await instantiateModelIntoCollection(
              resolvedInst, colId, parentObjId, transform, name, false, matOverride,
            );
            if (wrapper) {
              nodePathToId.set(relKey, wrapper.id);
              nodePathToObj.set(relKey, wrapper);
              continue;
            }
          }
          const subDoc = findScene(resolvedInst);
          if (subDoc) {
            await buildSceneIntoCollection(subDoc, colId, parentObjId, transform, nextVisited, depth + 1);
            continue;
          }
        }
      }

      // CollisionShape attaches directly to parent physics body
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

      // WorldEnvironment applies scene atmosphere, skybox, bloom, fog & tonemapping
      if (rawType === 'WorldEnvironment') {
        const envSubRef = extractSubResourceId(n.props.environment);
        if (envSubRef && doc.subResources.has(envSubRef)) {
          applyEnvironmentProps(doc.subResources.get(envSubRef)!.props, doc.subResources, doc.extResources);
        } else {
          const envExtRef = extractExtResourceId(n.props.environment);
          const envExt = envExtRef ? doc.extResources.get(envExtRef) : null;
          const envTres = envExt ? findTres(resolveAssetPath(envExt.path, '', envExt.uid)) : null;
          if (envTres) applyEnvironmentProps(envTres.props, envTres.subResources, envTres.extResources);
        }
        continue;
      }

      let obj: SceneObject | null = null;

      // MeshInstance3D / MultiMeshInstance3D / CSG primitives / external 3D model mesh
      if (rawType === 'MeshInstance3D' || rawType === 'MultiMeshInstance3D' || /^CSG(Box|Sphere|Cylinder|Torus)3D$/.test(rawType)) {
        let meshSpec: ReturnType<typeof mapMeshPrimitive> = null;
        if (rawType.startsWith('CSG')) {
          meshSpec = mapMeshPrimitive(rawType, n.props);
        } else {
          const meshSubRef = extractSubResourceId(n.props.mesh);
          const meshSub = meshSubRef ? doc.subResources.get(meshSubRef) : null;
          if (meshSub) {
            meshSpec = mapMeshPrimitive(meshSub.type, meshSub.props);
          } else {
            const meshExtRef = extractExtResourceId(n.props.mesh);
            const meshExt = meshExtRef ? doc.extResources.get(meshExtRef) : null;
            const resolvedMesh = meshExt ? resolveAssetPath(meshExt.path, '', meshExt.uid) : null;
            if (resolvedMesh && MODEL_EXT_RE.test(resolvedMesh)) {
              const extMatId = resolveNodeMaterial(name, n.props, doc, true);
              const wrapper = await instantiateModelIntoCollection(
                resolvedMesh, colId, parentObjId, transform, name, false, extMatId,
              );
              if (wrapper) {
                nodePathToId.set(relKey, wrapper.id);
                nodePathToObj.set(relKey, wrapper);
                continue;
              }
            } else if (resolvedMesh) {
              const tres = findTres(resolvedMesh);
              if (tres) meshSpec = mapMeshPrimitive(tres.type, tres.props);
            }
          }
        }
        const matId = meshSpec ? resolveNodeMaterial(name, n.props, doc, false) : null;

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
        const texAsset = texRef ? resolveTextureAsset(doc.extResources.get(texRef)) : null;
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
        const texId = texRef ? resolveTextureId(doc.extResources.get(texRef)) : null;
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
          textureId: texId,
          value: n.props.value !== undefined ? parseNumber(n.props.value, 50) : undefined,
          max: n.props.max_value !== undefined ? parseNumber(n.props.max_value, 100) : undefined,
        };
      }

      // Fallback structural node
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

    // Parse AnimationPlayers now that all scene nodes exist
    const fps = project.render.fps || 60;
    for (const { node, relKey } of pendingAnimPlayers) {
      const parentKey = node.attrs.parent ?? '.';
      const rootNodeProp = unquote(node.props.root_node || '..');
      const rootNodePath = rootNodeProp === '..'
        ? parentKey
        : safeJoinNodePath(relKey, rootNodeProp);

      const libRaw = node.props.libraries ?? '';
      const libRefs: Array<{ id: string; kind: 'sub' | 'ext' }> = [];
      const subRe = /SubResource\(\s*"?([^")\s]+)"?\s*\)/g;
      const extRe = /ExtResource\(\s*"?([^")\s]+)"?\s*\)/g;
      let m: RegExpExecArray | null;
      while ((m = subRe.exec(libRaw))) libRefs.push({ id: m[1], kind: 'sub' });
      while ((m = extRe.exec(libRaw))) libRefs.push({ id: m[1], kind: 'ext' });

      const visitAnimLibrary = (libProps: Record<string, string>, subs: Map<string, ParsedSubResource>, exts: Map<string, ParsedExtResource>) => {
        const dataRaw = libProps._data ?? '';
        const entryRe = /"([^"]+)"\s*:\s*(SubResource|ExtResource)\(\s*"?([^")\s]+)"?\s*\)/g;
        let em: RegExpExecArray | null;
        while ((em = entryRe.exec(dataRaw))) {
          const entryName = em[1];
          const refKind = em[2];
          const refId = em[3];
          if (refKind === 'SubResource') {
            const animSub = subs.get(refId);
            if (animSub && animSub.type === 'Animation') {
              const act = convertGodotAnimation(entryName, animSub.props, rootNodePath, nodePathToId, fps);
              if (act) project.actions.push(act);
            }
          } else {
            const ext = exts.get(refId);
            const tres = ext ? findTres(resolveAssetPath(ext.path, '', ext.uid)) : null;
            if (tres && tres.type === 'Animation') {
              const act = convertGodotAnimation(entryName, tres.props, rootNodePath, nodePathToId, fps);
              if (act) project.actions.push(act);
            }
          }
        }
      };

      if (libRefs.length > 0) {
        for (const ref of libRefs) {
          if (ref.kind === 'sub') {
            const libSub = doc.subResources.get(ref.id);
            if (libSub && libSub.type === 'AnimationLibrary') {
              visitAnimLibrary(libSub.props, doc.subResources, doc.extResources);
            }
          } else {
            const ext = doc.extResources.get(ref.id);
            const libTres = ext ? findTres(resolveAssetPath(ext.path, '', ext.uid)) : null;
            if (libTres && libTres.type === 'AnimationLibrary') {
              visitAnimLibrary(libTres.props, libTres.subResources, libTres.extResources);
            }
          }
        }
      } else {
        // Legacy Godot 3 inline anims/*
        for (const [k, v] of Object.entries(node.props)) {
          if (!k.startsWith('anims/')) continue;
          const aName = k.slice(6);
          const subId = extractSubResourceId(v);
          const animSub = subId ? doc.subResources.get(subId) : null;
          if (animSub && animSub.type === 'Animation') {
            const act = convertGodotAnimation(aName, animSub.props, rootNodePath, nodePathToId, fps);
            if (act) project.actions.push(act);
          }
        }
      }
    }
  };

  // 11. Build primary scene + secondary scenes as PRISM Collections
  const orderedScenes: ParsedSceneDoc[] = [];
  if (mainSceneDoc) orderedScenes.push(mainSceneDoc);
  for (const s of sceneMap.values()) {
    if (!mainSceneDoc || s.path !== mainSceneDoc.path) orderedScenes.push(s);
  }

  for (let i = 0; i < orderedScenes.length; i++) {
    await budget();
    const s = orderedScenes[i];
    const colName = baseNameOf(s.path).replace(/\.(tscn|escn)$/i, '') || `Cena_${i + 1}`;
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

  const hasSceneObjects = orderedScenes.length > 0 && project.objects.length > 0;
  if (!project.collections.length) {
    project.collections.push({ id: uid('col_'), name: 'Principal', visible: true, color: '#38bdf8' });
  }

  // 12. Import standalone 3D models not instanced directly inside a .tscn scene
  const uninstancedModels = Array.from(vfs.keys()).filter((p) => MODEL_EXT_RE.test(p) && !importedModelPaths.has(p));
  if (uninstancedModels.length > 0) {
    let targetColId = project.collections[0].id;
    if (hasSceneObjects) {
      // Keep extras hidden in their own collection so they never overlap the real scene at [0,0,0]
      targetColId = uid('col_');
      project.collections.push({
        id: targetColId,
        name: 'Modelos Extras',
        visible: false,
        color: '#f59e0b',
      });
    }

    const cols = Math.max(1, Math.ceil(Math.sqrt(uninstancedModels.length)));
    const spacing = 4.5;
    for (let i = 0; i < uninstancedModels.length; i++) {
      await budget();
      const relPath = uninstancedModels[i];
      report(`Importando modelo ${baseNameOf(relPath)} (${i + 1}/${uninstancedModels.length})…`);
      const gridX = uninstancedModels.length > 1 ? ((i % cols) - (cols - 1) * 0.5) * spacing : 0;
      const gridZ = uninstancedModels.length > 1 ? (Math.floor(i / cols) - (Math.ceil(uninstancedModels.length / cols) - 1) * 0.5) * spacing : 0;
      await instantiateModelIntoCollection(
        relPath,
        targetColId,
        null,
        { position: [gridX, 0, gridZ], rotation: [0, 0, 0], scale: [1, 1, 1] },
        undefined,
        !hasSceneObjects,
      );
    }
  }

  // 13. Ensure sensible active animation, lighting & camera framing
  const realActions = placeholderAction
    ? project.actions.filter((a) => a.id !== placeholderAction.id)
    : project.actions;
  if (realActions.length > 0) {
    if (placeholderAction && placeholderAction.tracks.length === 0) {
      project.actions = realActions;
    }
    project.activeActionId = realActions[0].id;
    const maxEnd = Math.max(...realActions.map((a) => a.frameEnd));
    if (maxEnd > project.render.frameEnd) project.render.frameEnd = maxEnd;
  }

  const primaryColId = project.collections[0].id;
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

  if (engineMode === '3d' && !project.activeCameraId) {
    const camObj = baseObject('camera', 'Camera_Principal', primaryColId);
    const spread = Math.max(6, Math.min(28, 4 + Math.sqrt(Math.max(1, uninstancedModels.length)) * 3.2));
    camObj.transform = {
      position: [spread * 0.85, spread * 0.6, spread],
      rotation: [-0.42, 0.68, 0],
      scale: [1, 1, 1],
    };
    camObj.camera = {
      projection: 'perspective',
      fov: 60,
      near: 0.05,
      far: 2000,
      orthoSize: 8,
      dofEnabled: false,
      dofFocus: 10,
      dofAperture: 2.8,
    };
    project.objects.push(camObj);
    project.activeCameraId = camObj.id;
  }

  // Free raw byte cache immediately after import
  bytesCache.clear();
  bytesCacheTotal = 0;

  project.projectFolders = Array.from(folderSet);
  project.updatedAt = Date.now();

  return {
    project,
    preservedFiles,
    stats: {
      projectName: project.name,
      mode: engineMode,
      engineDetected,
      scenesParsed: orderedScenes.length,
      objectsImported: project.objects.length,
      modelsImported,
      materialsImported: project.materials.length,
      texturesImported: project.textures.length,
      animationsImported: realActions.length,
      scriptsPreserved,
      filesPreserved: preservedFiles.length,
      warnings,
    },
  };
}
