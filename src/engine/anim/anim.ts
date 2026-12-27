import type { ActionData, Interpolation, Keyframe, SceneObject, Track } from '../../types';
import { uid } from '../../lib/utils';

export const CHANNEL_LABELS: Record<string, string> = {
  position: 'Posição',
  rotation: 'Rotação',
  scale: 'Escala',
  'material.color': 'Cor do material',
  'material.roughness': 'Rugosidade',
  'material.metallic': 'Metalicidade',
  'light.intensity': 'Intensidade',
  'light.color': 'Cor da luz',
  'light.distance': 'Alcance da luz',
  'light.angle': 'Ângulo do spot',
  'light.penumbra': 'Penumbra do spot',
  'light.temperature': 'Temperatura (K)',
  'camera.fov': 'Campo de visão / zoom',
  'camera.focusDistance': 'Distância de foco',
  'camera.aperture': 'Abertura (f-stop)',
  'camera.iso': 'ISO',
  'camera.shutter': 'Velocidade do obturador',
  'camera.exposure': 'Compensação de exposição',
  visible: 'Visibilidade',
};

export function channelLabel(path: string): string {
  if (CHANNEL_LABELS[path]) return CHANNEL_LABELS[path];
  if (path.startsWith('bone.')) {
    const parts = path.split('.');
    const id = parts[1] ?? '';
    const prop = parts[2] ?? 'rotation';
    const propLabel = prop === 'position' ? 'pos' : prop === 'scale' ? 'esc' : 'rot';
    return `Osso ${id.replace('bone_', '').replace(/_/g, '.')} (${propLabel})`;
  }
  if (path.startsWith('expression.')) {
    const k = path.split('.')[1];
    const map: Record<string, string> = {
      smile: 'Sorriso', frown: 'Tristeza', blink: 'Piscar', jawOpen: 'Abrir boca',
      browRaise: 'Sobrancelhas', squint: 'Olhos semicerrados',
    };
    return `Expressão · ${map[k] ?? k}`;
  }
  return path;
}

export function channelSize(path: string): number {
  if (path === 'visible' || path.endsWith('.intensity') || path.endsWith('.roughness')
    || path.endsWith('.metallic') || path.endsWith('.distance') || path.endsWith('.angle')
    || path.endsWith('.penumbra') || path.endsWith('.temperature')
    || path.endsWith('.fov') || path.startsWith('camera.')
    || path.startsWith('expression.')) return 1;
  return 3;
}

export function objectChannels(obj: SceneObject): string[] {
  const out: string[] = ['position', 'rotation', 'scale'];
  if (obj.kind === 'mesh') out.push('material.color', 'material.roughness', 'material.metallic');
  if (obj.kind === 'light') {
    out.push('light.intensity', 'light.color', 'light.distance', 'light.angle', 'light.penumbra', 'light.temperature');
  }
  if (obj.kind === 'camera') {
    out.push('camera.fov', 'camera.focusDistance', 'camera.aperture', 'camera.iso', 'camera.shutter', 'camera.exposure');
  }
  if (obj.kind === 'mesh' && obj.skin) {
    out.push('expression.smile', 'expression.frown', 'expression.blink', 'expression.jawOpen', 'expression.browRaise', 'expression.squint');
  }
  return out;
}

export function newTrack(targetId: string, path: string): Track {
  return { id: uid('trk_'), targetId, path, keys: [] };
}

export function newKeyframe(frame: number, value: number[], interp: Interpolation = 'bezier'): Keyframe {
  return {
    id: uid('key_'),
    frame,
    value: [...value],
    interp,
    handleIn: [0, 0],
    handleOut: [0, 0],
  };
}

export function findTrack(action: ActionData, targetId: string, path: string): Track | undefined {
  return action.tracks.find((t) => t.targetId === targetId && t.path === path);
}

export function ensureTrack(action: ActionData, targetId: string, path: string): Track {
  let t = findTrack(action, targetId, path);
  if (!t) { t = newTrack(targetId, path); action.tracks.push(t); }
  return t;
}

export function setKeyframe(
  action: ActionData, targetId: string, path: string, frame: number, value: number[],
  interp: Interpolation = 'bezier',
): Keyframe {
  const track = ensureTrack(action, targetId, path);
  const f = Math.round(frame);
  const existing = track.keys.find((k) => k.frame === f);
  if (existing) {
    existing.value = [...value];
    existing.interp = interp;
    return existing;
  }
  const key = newKeyframe(f, value, interp);
  track.keys.push(key);
  track.keys.sort((a, b) => a.frame - b.frame);
  return key;
}

export function removeKeyframe(action: ActionData, trackId: string, keyId: string) {
  const track = action.tracks.find((t) => t.id === trackId);
  if (!track) return;
  track.keys = track.keys.filter((k) => k.id !== keyId);
  if (!track.keys.length) action.tracks = action.tracks.filter((t) => t.id !== trackId);
}

export function removeTrack(action: ActionData, trackId: string) {
  action.tracks = action.tracks.filter((t) => t.id !== trackId);
}

function keySlope(keys: Keyframe[], i: number, component: number): number {
  const cur = keys[i];
  const prev = keys[i - 1];
  const next = keys[i + 1];
  if (prev && next) {
    const dt = next.frame - prev.frame;
    if (dt <= 0) return 0;
    return (next.value[component] - prev.value[component]) / dt;
  }
  const other = next ?? prev;
  if (!other) return 0;
  const dt = other.frame - cur.frame;
  if (dt === 0) return 0;
  return (other.value[component] - cur.value[component]) / dt;
}

function handlesFor(keys: Keyframe[], i: number, component: number): { out: [number, number]; in: [number, number] } {
  const cur = keys[i];
  const prev = keys[i - 1];
  const next = keys[i + 1];
  const slope = keySlope(keys, i, component);
  const dtOut = next ? next.frame - cur.frame : 1;
  const dtIn = prev ? cur.frame - prev.frame : 1;
  const autoOut: [number, number] = [dtOut / 3, (slope * dtOut) / 3];
  const autoIn: [number, number] = [-dtIn / 3, (-slope * dtIn) / 3];
  const out: [number, number] = (cur.handleOut[0] === 0 && cur.handleOut[1] === 0) ? autoOut : cur.handleOut;
  const inn: [number, number] = (cur.handleIn[0] === 0 && cur.handleIn[1] === 0) ? autoIn : cur.handleIn;
  return { out, in: inn };
}

function cubicBezierAt(x: number, p0: number, p1: number, p2: number, p3: number): number {
  // solve for t where bezierX(t) = x, then return bezierY(t)
  let lo = 0, hi = 1;
  const bx = (t: number) => {
    const mt = 1 - t;
    return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
  };
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (bx(mid) < x) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

export function evaluateTrack(track: Track, frame: number): number[] | null {
  const keys = track.keys;
  if (!keys.length) return null;
  if (keys.length === 1 || frame <= keys[0].frame) return [...keys[0].value];
  if (frame >= keys[keys.length - 1].frame) return [...keys[keys.length - 1].value];
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].frame <= frame) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const span = b.frame - a.frame || 1;
  const t = (frame - a.frame) / span;
  if (a.interp === 'constant') return [...a.value];
  if (a.interp === 'linear') {
    return a.value.map((v, c) => v + ((b.value[c] ?? v) - v) * t);
  }
  const out: number[] = [];
  for (let c = 0; c < a.value.length; c++) {
    const ha = handlesFor(keys, i, c).out;
    const hb = handlesFor(keys, i + 1, c).in;
    const p0 = a.value[c];
    const p3 = b.value[c] ?? p0;
    const p1 = p0 + ha[1];
    const p2 = p3 + hb[1];
    const tt = cubicBezierAt(t, 0, ha[0] / span, 1 + hb[0] / span, 1);
    const mt = 1 - tt;
    out.push(mt * mt * mt * p0 + 3 * mt * mt * tt * p1 + 3 * mt * tt * tt * p2 + tt * tt * tt * p3);
  }
  return out;
}

export type SampledTracks = Map<string, Map<string, number[]>>;

export function sampleAction(action: ActionData, frame: number): SampledTracks {
  const map: SampledTracks = new Map();
  for (const track of action.tracks) {
    const v = evaluateTrack(track, frame);
    if (!v) continue;
    let byPath = map.get(track.targetId);
    if (!byPath) { byPath = new Map(); map.set(track.targetId, byPath); }
    byPath.set(track.path, v);
  }
  return map;
}

export function autoSmooth(track: Track) {
  for (const k of track.keys) { k.handleIn = [0, 0]; k.handleOut = [0, 0]; }
}

export function setInterpolation(track: Track, interp: Interpolation) {
  for (const k of track.keys) k.interp = interp;
}

export function trackValueAt(track: Track, frame: number): number[] | null {
  return evaluateTrack(track, frame);
}

export function keyRange(action: ActionData): { start: number; end: number } {
  let start = Infinity, end = -Infinity;
  for (const t of action.tracks) {
    for (const k of t.keys) { start = Math.min(start, k.frame); end = Math.max(end, k.frame); }
  }
  if (!isFinite(start)) return { start: action.frameStart, end: action.frameEnd };
  return { start, end };
}

export function duplicateAction(action: ActionData): ActionData {
  const copy = structuredClone(action);
  copy.id = uid('act_');
  copy.name = `${action.name} cópia`;
  for (const t of copy.tracks) {
    t.id = uid('trk_');
    for (const k of t.keys) k.id = uid('key_');
  }
  return copy;
}
