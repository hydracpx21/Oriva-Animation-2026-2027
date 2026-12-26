import type { Project, ProjectMeta } from '../types';
import { safeFileName } from '../lib/utils';
import { resolveCamera } from '../engine/camera/cinematic';
import { normalizeLightData } from '../engine/render/lightingUtils';
import { normalizeMaterialStyle, normalizeObjectMotionStyle, normalizeProjectStyle } from '../engine/style/animationStyle';

const DB_NAME = 'over-studio-animation';
const DB_VERSION = 1;

interface StoredProject {
  id: string;
  meta: ProjectMeta;
  json: string;
  thumb: string;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

function getAll<T>(store: string): Promise<T[]> {
  return openDB().then((db) => new Promise<T[]>((resolve, reject) => {
    const t = db.transaction(store, 'readonly');
    const req = t.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  }));
}

const settingsGet = <T>(key: string) => tx<any>('settings', 'readonly', (s) => s.get(key)).then((r) => r?.value as T | undefined);
const settingsSet = (key: string, value: unknown) => tx('settings', 'readwrite', (s) => s.put({ key, value }));

export function supportsFolderPicker(): boolean {
  return typeof (window as any).showDirectoryPicker === 'function';
}

export async function getStorageFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const handle = await settingsGet<FileSystemDirectoryHandle>('dir');
    if (!handle) return null;
    const perm = await (handle as any).queryPermission?.({ mode: 'readwrite' });
    if (perm === 'granted') return handle;
    return handle;
  } catch {
    return null;
  }
}

export async function getStorageFolderName(): Promise<string | null> {
  const handle = await getStorageFolder();
  return handle?.name ?? null;
}

export async function chooseStorageFolder(): Promise<string | null> {
  const picker = (window as any).showDirectoryPicker;
  if (!picker) throw new Error('Este navegador não oferece acesso a pastas. Use Chrome ou Edge.');
  const handle: FileSystemDirectoryHandle = await picker({ mode: 'readwrite', id: 'over-studio' });
  const perm = await (handle as any).requestPermission?.({ mode: 'readwrite' });
  if (perm && perm !== 'granted') throw new Error('Permissão de escrita negada.');
  await settingsSet('dir', handle);
  await syncFolderProjects();
  return handle.name;
}

async function writeFile(dir: FileSystemDirectoryHandle, name: string, data: BlobPart) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(data);
  await w.close();
}

async function removeFile(dir: FileSystemDirectoryHandle, name: string) {
  try { await dir.removeEntry(name); } catch { /* ignore */ }
}

function base64ToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(',');
  const mime = /:(.*?);/.exec(head)?.[1] ?? 'image/png';
  const bin = atob(body);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export async function saveProject(project: Project, thumbnail?: string): Promise<ProjectMeta> {
  const meta: ProjectMeta = {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: Date.now(),
    thumbnail,
    storage: 'local',
    objectCount: project.objects.length,
    engineMode: project.engineMode === '2d' ? '2d' : '3d',
  };
  const json = JSON.stringify(project);
  const existing = await tx<StoredProject | undefined>('projects', 'readonly', (s) => s.get(project.id));
  const record: StoredProject = { id: project.id, meta, json, thumb: thumbnail ?? existing?.thumb ?? '' };
  await tx('projects', 'readwrite', (s) => s.put(record));

  const dir = await getStorageFolder();
  if (dir) {
    const perm = await (dir as any).queryPermission?.({ mode: 'readwrite' });
    if (perm === 'granted') {
      const base = safeFileName(project.name);
      await writeFile(dir, `${base}.over.json`, json);
      if (thumbnail) await writeFile(dir, `${base}.thumb.png`, base64ToBlob(thumbnail));
      meta.storage = 'folder';
      meta.path = `${dir.name}/${base}.over.json`;
      record.meta = meta;
      await tx('projects', 'readwrite', (s) => s.put(record));
    }
  }
  return meta;
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const all = await getAll<StoredProject>('projects');
  return all.map((p) => ({ ...p.meta, thumbnail: p.thumb || p.meta.thumbnail })).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function loadProject(id: string): Promise<Project | null> {
  const rec = await tx<StoredProject | undefined>('projects', 'readonly', (s) => s.get(id));
  if (!rec) return null;
  try { return normalizeProject(JSON.parse(rec.json)); } catch { return null; }
}

export async function deleteProject(id: string): Promise<void> {
  const rec = await tx<StoredProject | undefined>('projects', 'readonly', (s) => s.get(id));
  await tx('projects', 'readwrite', (s) => s.delete(id));
  if (rec) {
    const dir = await getStorageFolder();
    if (dir) {
      const base = safeFileName(rec.meta.name);
      await removeFile(dir, `${base}.over.json`);
      await removeFile(dir, `${base}.thumb.png`);
    }
  }
}

export async function duplicateProject(id: string): Promise<ProjectMeta | null> {
  const project = await loadProject(id);
  if (!project) return null;
  const copy: Project = {
    ...project,
    id: `prj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: `${project.name} cópia`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  return saveProject(copy);
}

export async function syncFolderProjects(): Promise<number> {
  const dir = await getStorageFolder();
  if (!dir) return 0;
  const perm = await (dir as any).queryPermission?.({ mode: 'readwrite' });
  if (perm !== 'granted') return 0;
  let count = 0;
  const known = new Set((await getAll<StoredProject>('projects')).map((p) => p.id));
  for await (const entry of (dir as any).values()) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.over.json')) continue;
    try {
      const file = await entry.getFile();
      const text = await file.text();
      const project = normalizeProject(JSON.parse(text));
      if (known.has(project.id)) continue;
      let thumb = '';
      try {
        const tf = await (await dir.getFileHandle(entry.name.replace('.over.json', '.thumb.png'))).getFile();
        thumb = await blobToDataUrl(tf);
      } catch { /* no thumbnail */ }
      const meta: ProjectMeta = {
        id: project.id, name: project.name, createdAt: project.createdAt, updatedAt: project.updatedAt,
        thumbnail: thumb, storage: 'folder', path: `${dir.name}/${entry.name}`, objectCount: project.objects.length,
        engineMode: project.engineMode === '2d' ? '2d' : '3d',
      };
      await tx('projects', 'readwrite', (s) => s.put({ id: project.id, meta, json: text, thumb }));
      count++;
    } catch { /* skip malformed */ }
  }
  return count;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export function downloadText(text: string, filename: string, type = 'application/json') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function exportProjectFile(project: Project) {
  downloadText(JSON.stringify(project, null, 2), `${safeFileName(project.name)}.over.json`);
}

export async function importProjectFile(file: File): Promise<ProjectMeta> {
  const text = await file.text();
  const project = normalizeProject(JSON.parse(text));
  if (await tx('projects', 'readonly', (s) => s.get(project.id))) {
    project.id = `prj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    project.name = `${project.name} importado`;
  }
  return saveProject(project);
}

export function normalizeProject(raw: any): Project {
  const p: Project = {
    id: raw.id ?? `prj_${Date.now().toString(36)}`,
    name: raw.name ?? 'Projeto sem nome',
    createdAt: raw.createdAt ?? Date.now(),
    updatedAt: raw.updatedAt ?? Date.now(),
    objects: Array.isArray(raw.objects) ? raw.objects : [],
    collections: Array.isArray(raw.collections) && raw.collections.length
      ? raw.collections
      : [{ id: 'col_default', name: 'Cena', visible: true, color: '#8b7cff' }],
    materials: Array.isArray(raw.materials) ? raw.materials : [],
    textures: Array.isArray(raw.textures) ? raw.textures : [],
    actions: Array.isArray(raw.actions) && raw.actions.length ? raw.actions : [{
      id: 'act_default', name: 'Ação 1', tracks: [], frameStart: 0, frameEnd: 120, loop: true,
    }],
    activeActionId: raw.activeActionId ?? 'act_default',
    activeCameraId: raw.activeCameraId ?? null,
    environment: (() => {
      const env = {
        background: 'gradient' as const,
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
        studioLightMode: 'auto' as const,
        giEnabled: true,
        giIntensity: 0.65,
        giGroundColor: '#3d414a',
        reflectionIntensity: 0.75,
        realtimeReflections: true,
        shadowsEnabled: true,
        exposure: 1.05,
        ...(raw.environment ?? {}),
      };
      const legacyTop = new Set(['#10141d', '#161d29']);
      const legacyBottom = new Set(['#05070a', '#070a10']);
      const legacyGround = new Set(['#0d1016', '#11161f']);
      if (legacyTop.has(env.colorA.toLowerCase()) && legacyBottom.has(env.colorB.toLowerCase())) {
        env.colorA = '#5c6066';
        env.colorB = '#3c3f44';
      }
      if (legacyGround.has(env.groundColor.toLowerCase())) env.groundColor = '#484b52';
      if (env.fogColor.toLowerCase() === '#0b0f16') env.fogColor = '#4f5359';
      if (env.ambientColor.toLowerCase() === '#9fb4ff') env.ambientColor = '#f0f2f5';
      if (env.ambientIntensity <= 0.56) env.ambientIntensity = 0.78;
      return env;
    })(),
    physics: { enabled: false, gravity: 9.81, groundY: 0, restitution: 0.35, friction: 0.6, ...(raw.physics ?? {}) },
    render: {
      width: 1920, height: 1080, fps: 30, frameStart: 0, frameEnd: 120,
      transparent: false, quality: 'boa', ...(raw.render ?? {}),
    },
    style: normalizeProjectStyle(raw.style),
    audioClips: Array.isArray(raw.audioClips) ? raw.audioClips : [],
    dialogues: Array.isArray(raw.dialogues) ? raw.dialogues : [],
    crowdGroups: Array.isArray(raw.crowdGroups) ? raw.crowdGroups : undefined,
    expressionSlots: Array.isArray(raw.expressionSlots) ? raw.expressionSlots : undefined,
    compositor: raw.compositor ?? undefined,
    systemGraph: raw.systemGraph ?? undefined,
    engineMode: raw.engineMode === '2d' ? '2d' : '3d',
    scripts: Array.isArray(raw.scripts) ? raw.scripts : [],
    exportPresets: Array.isArray(raw.exportPresets) ? raw.exportPresets : undefined,
    vcs: raw.vcs === 'none' ? 'none' : 'git',
    projectPath: typeof raw.projectPath === 'string' ? raw.projectPath : undefined,
    projectFolders: Array.isArray(raw.projectFolders) && raw.projectFolders.length
      ? raw.projectFolders
      : ['cenas', 'modelos', 'sprites', 'scripts', 'texturas', 'audio'],
  };
  for (const m of p.materials) {
    m.style = normalizeMaterialStyle(m.style);
  }
  for (const o of p.objects) {
    if (!o.transform) o.transform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    if (!o.modifiers) o.modifiers = [];
    if (!p.collections.find((c) => c.id === o.collectionId)) o.collectionId = p.collections[0].id;
    if (o.kind === 'camera') o.camera = resolveCamera(o.camera);
    if (o.kind === 'light') o.light = normalizeLightData(o.light);
    if (o.motionStyle) o.motionStyle = normalizeObjectMotionStyle(o.motionStyle);
  }
  if (!p.objects.find((o) => o.id === p.activeCameraId && o.kind === 'camera')) {
    p.activeCameraId = p.objects.find((o) => o.kind === 'camera')?.id ?? null;
  }
  if (!p.actions.find((a) => a.id === p.activeActionId)) p.activeActionId = p.actions[0].id;
  return p;
}

export function placeholderThumbnail(name: string, engineMode: '2d' | '3d' = '3d'): string {
  const is2d = engineMode === '2d';
  const c = document.createElement('canvas');
  c.width = 640; c.height = 360;
  const g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, 640, 360);
  bg.addColorStop(0, is2d ? '#101920' : '#141827');
  bg.addColorStop(1, '#080a10');
  g.fillStyle = bg;
  g.fillRect(0, 0, 640, 360);
  g.strokeStyle = is2d ? 'rgba(53,214,200,0.12)' : 'rgba(139,124,255,0.14)';
  g.lineWidth = 1;
  if (is2d) {
    for (let x = 0; x <= 640; x += 32) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 360); g.stroke();
    }
    for (let y = 0; y <= 360; y += 32) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(640, y); g.stroke();
    }
    g.strokeStyle = 'rgba(53,214,200,0.55)';
    g.lineWidth = 2;
    g.strokeRect(272, 132, 96, 96);
  } else {
    for (let x = -360; x < 640; x += 32) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 360, 360); g.stroke();
    }
    g.strokeStyle = 'rgba(139,124,255,0.35)';
    g.lineWidth = 1.5;
    g.beginPath(); g.arc(320, 180, 68, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(320, 180, 42, 0, Math.PI * 2); g.stroke();
    g.fillStyle = 'rgba(139,124,255,0.85)';
    g.beginPath(); g.arc(320, 180, 6, 0, Math.PI * 2); g.fill();
  }
  g.fillStyle = '#eef1f7';
  g.font = '600 22px ui-sans-serif, system-ui, sans-serif';
  g.fillText(name, 28, 330);
  g.fillStyle = is2d ? '#5eead4' : '#a5b4fc';
  g.font = '600 11px ui-monospace, monospace';
  g.fillText(`ORVIA ENGINE · ${is2d ? '2D' : '3D'}`, 28, 36);
  return c.toDataURL('image/png');
}
