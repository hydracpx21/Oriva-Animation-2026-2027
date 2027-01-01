import type { Project } from '../types';
import { useAuthStore } from '../store/authStore';
import { isStandaloneApp } from '../lib/appRuntime';

export interface PrismFsEntry {
  name: string;
  path: string;
  kind: 'file' | 'folder';
  size: number;
  mtimeMs: number;
  ext: string;
  protected: boolean;
  children?: PrismFsEntry[];
}

export type OrviaFsEntry = PrismFsEntry;

export interface PrismProjectManifest {
  format: '.prism' | '.orvia';
  version: 1;
  engine: 'PRISM ENGINE' | 'ORVIA ENGINE';
  id: string;
  name: string;
  engineMode: '2d' | '3d';
  mainScene: string;
  createdAt: number;
  updatedAt: number;
  ownerId?: string | null;
  folders: string[];
}

export type OrviaProjectManifest = PrismProjectManifest;

export interface PrismTreeResponse {
  exists: boolean;
  projectId: string;
  manifest?: PrismProjectManifest | null;
  entries: PrismFsEntry[];
}

export type OrviaTreeResponse = PrismTreeResponse;

export interface PrismFileReadResponse {
  path: string;
  name: string;
  ext: string;
  size: number;
  binary: boolean;
  content: string;
}

export type OrviaFileReadResponse = PrismFileReadResponse;

type TreeListener = (projectId: string, entries: PrismFsEntry[]) => void;
const listeners = new Set<TreeListener>();

export function subscribeProjectFs(fn: TreeListener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function emitTree(projectId: string, entries: PrismFsEntry[]) {
  listeners.forEach((fn) => {
    try { fn(projectId, entries); } catch { /* ignore */ }
  });
}

function headers(includeJson = false): HeadersInit {
  const token = useAuthStore.getState().token;
  const h: Record<string, string> = { 'X-Requested-With': 'Prism' };
  if (includeJson) h['Content-Type'] = 'application/json';
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
}

async function parseJson<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json') && !contentType.includes('+json')) {
    throw new Error(`Resposta inesperada do servidor (${res.status}).`);
  }
  const data = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Falha no sistema de arquivos (${res.status}).`);
  }
  return data;
}

export function countFsEntries(entries: OrviaFsEntry[]): number {
  let total = 0;
  for (const e of entries) {
    total += 1;
    if (e.children?.length) total += countFsEntries(e.children);
  }
  return total;
}

export function collectFolders(entries: OrviaFsEntry[]): string[] {
  const out: string[] = [];
  const walk = (list: OrviaFsEntry[]) => {
    for (const e of list) {
      if (e.kind === 'folder') {
        out.push(e.path);
        if (e.children?.length) walk(e.children);
      }
    }
  };
  walk(entries);
  return out;
}

// ---------------------------------------------------------------------------
// Local IndexedDB .prism Virtual Filesystem (used in APK/offline or server fallback)
// ---------------------------------------------------------------------------

const FS_DB_NAME = 'prism-project-fs';
const LEGACY_FS_DB_NAME = 'orvia-project-fs';
const FS_DB_VERSION = 1;
const FS_STORE = 'trees';
const MANIFEST_FILE = 'Projeto.prism';
const LEGACY_MANIFEST_FILE = 'Projeto.orvia';
const isManifestFile = (rel: string) => rel === MANIFEST_FILE || rel === LEGACY_MANIFEST_FILE;

interface LocalFsFileRecord {
  content: string;
  binary: boolean;
  size: number;
  mtimeMs: number;
}

interface LocalFsProjectRecord {
  projectId: string;
  manifest: OrviaProjectManifest;
  folders: string[];
  files: Record<string, LocalFsFileRecord>;
}

const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.glb', '.fbx', '.stl', '.mp3', '.wav', '.ogg', '.ttf', '.otf', '.woff', '.woff2']);

function openFsDb(dbName = FS_DB_NAME): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, FS_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FS_STORE)) {
        db.createObjectStore(FS_STORE, { keyPath: 'projectId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getRecordFromDb(dbName: string, projectId: string): Promise<LocalFsProjectRecord | null> {
  try {
    const db = await openFsDb(dbName);
    return await new Promise<LocalFsProjectRecord | null>((resolve, reject) => {
      const t = db.transaction(FS_STORE, 'readonly');
      const req = t.objectStore(FS_STORE).get(projectId);
      req.onsuccess = () => resolve((req.result as LocalFsProjectRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function getLocalFsRecord(projectId: string): Promise<LocalFsProjectRecord | null> {
  const current = await getRecordFromDb(FS_DB_NAME, projectId);
  if (current) return current;
  return getRecordFromDb(LEGACY_FS_DB_NAME, projectId);
}

async function putLocalFsRecord(record: LocalFsProjectRecord): Promise<void> {
  const db = await openFsDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(FS_STORE, 'readwrite');
    const req = t.objectStore(FS_STORE).put(record);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function deleteLocalFsRecord(projectId: string): Promise<void> {
  try {
    const db = await openFsDb();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(FS_STORE, 'readwrite');
      const req = t.objectStore(FS_STORE).delete(projectId);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch { /* ignore */ }
}

function sanitizeSlug(raw: string, fallback = 'item'): string {
  const s = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return s || fallback;
}

function normalizeRelPath(raw: string): string {
  const clean = raw
    .replace(/\\/g, '/')
    .replace(/^res:\/\//i, '')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/');
  return clean;
}

function extOf(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(idx).toLowerCase() : '';
}

function ensureParentFolders(foldersSet: Set<string>, relPath: string) {
  const parts = relPath.split('/').filter(Boolean);
  for (let i = 1; i < parts.length; i++) {
    foldersSet.add(parts.slice(0, i).join('/'));
  }
}

function buildLocalTree(record: LocalFsProjectRecord): OrviaFsEntry[] {
  interface MutableFolder {
    entry: OrviaFsEntry;
    folderChildren: Map<string, MutableFolder>;
    fileChildren: Map<string, OrviaFsEntry>;
  }

  const root: MutableFolder = {
    entry: { name: '', path: '', kind: 'folder', size: 0, mtimeMs: 0, ext: '', protected: false, children: [] },
    folderChildren: new Map(),
    fileChildren: new Map(),
  };

  const ensureFolderNode = (relFolder: string): MutableFolder => {
    const clean = normalizeRelPath(relFolder);
    if (!clean) return root;
    const parts = clean.split('/');
    let cur = root;
    let acc = '';
    for (const seg of parts) {
      acc = acc ? `${acc}/${seg}` : seg;
      const key = seg.toLowerCase();
      let next = cur.folderChildren.get(key);
      if (!next) {
        next = {
          entry: {
            name: seg,
            path: acc,
            kind: 'folder',
            size: 0,
            mtimeMs: record.manifest.updatedAt || Date.now(),
            ext: '',
            protected: false,
            children: [],
          },
          folderChildren: new Map(),
          fileChildren: new Map(),
        };
        cur.folderChildren.set(key, next);
      }
      cur = next;
    }
    return cur;
  };

  for (const folder of record.folders) {
    ensureFolderNode(folder);
  }

  for (const [rawPath, file] of Object.entries(record.files)) {
    const clean = normalizeRelPath(rawPath);
    if (!clean) continue;
    const slash = clean.lastIndexOf('/');
    const dir = slash === -1 ? '' : clean.slice(0, slash);
    const name = slash === -1 ? clean : clean.slice(slash + 1);
    const parent = ensureFolderNode(dir);
    parent.fileChildren.set(name.toLowerCase(), {
      name,
      path: clean,
      kind: 'file',
      size: file.size,
      mtimeMs: file.mtimeMs,
      ext: extOf(name),
      protected: isManifestFile(clean),
    });
  }

  const finalize = (node: MutableFolder): PrismFsEntry[] => {
    const folders = Array.from(node.folderChildren.values()).map((child) => ({
      ...child.entry,
      children: finalize(child),
    }));
    const files = Array.from(node.fileChildren.values());
    const combined = [...folders, ...files];
    combined.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      if (isManifestFile(a.name)) return -1;
      if (isManifestFile(b.name)) return 1;
      return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
    });
    return combined;
  };

  return finalize(root);
}

function materializeLocalProject(
  project: Project,
  existing: LocalFsProjectRecord | null,
): LocalFsProjectRecord {
  const engineMode: '2d' | '3d' = project.engineMode === '2d' ? '2d' : '3d';
  const preserveOriginal = Boolean(project.preserveOriginalFolders);
  const emptyRoot = Boolean(project.emptyRoot);
  const now = project.updatedAt || Date.now();
  const foldersSet = new Set<string>(existing?.folders ?? []);
  for (const f of project.projectFolders ?? []) {
    const clean = normalizeRelPath(f);
    if (clean) foldersSet.add(clean);
  }

  const files: Record<string, LocalFsFileRecord> = { ...(existing?.files ?? {}) };
  const putText = (rel: string, content: string) => {
    const clean = normalizeRelPath(rel);
    ensureParentFolders(foldersSet, clean);
    files[clean] = { content, binary: false, size: content.length, mtimeMs: now };
  };

  const collections = Array.isArray(project.collections) ? project.collections : [];
  const objects = Array.isArray(project.objects) ? project.objects : [];
  const materials = Array.isArray(project.materials) ? project.materials : [];
  const blueprints = Array.isArray(project.blueprints) ? project.blueprints : [];
  const textures = Array.isArray(project.textures) ? project.textures : [];
  const audioClips = Array.isArray(project.audioClips) ? project.audioClips : [];

  const writtenScenes: string[] = [];
  const hasRealContent =
    objects.length > 0
    || materials.length > 0
    || textures.length > 0
    || blueprints.length > 0
    || audioClips.length > 0;

  if (!preserveOriginal && !emptyRoot && hasRealContent) {
    for (const col of collections) {
      const colName = sanitizeSlug(col.name || 'Principal', 'Principal');
      const sceneObjects = objects.filter((o) => o.collectionId === col.id);
      if (sceneObjects.length === 0 && collections.length <= 1) continue;
      const rel = `Scenes/${colName}.pscene`;
      putText(rel, JSON.stringify({
        format: '.pscene',
        version: 1,
        id: col.id,
        name: col.name ?? colName,
        visible: col.visible !== false,
        objectCount: sceneObjects.length,
        objects: sceneObjects.map((o) => ({
          id: o.id,
          name: o.name,
          kind: o.kind,
          materialId: o.mesh?.materialId ?? null,
          hasBlueprint: Boolean(o.blueprint),
        })),
      }, null, 2));
      writtenScenes.push(`res://${rel}`);
    }

    for (const obj of objects) {
      const objName = sanitizeSlug(obj.name || obj.id || 'Objeto', 'Objeto');
      if (obj.kind === 'vfx' && obj.vfx) {
        putText(`VFX/${objName}.pvfx`, JSON.stringify({ format: '.pvfx', version: 1, ...obj.vfx }, null, 2));
      } else if (obj.isSprite2d) {
        putText(`Sprites/${objName}.psprite`, JSON.stringify({
          format: '.psprite',
          version: 1,
          id: obj.id,
          name: obj.name,
          transform: obj.transform,
          materialId: obj.mesh?.materialId ?? null,
          ui2d: obj.ui2d ?? null,
          visible: obj.visible !== false,
        }, null, 2));
      } else if (obj.kind === 'mesh' || obj.kind === 'armature' || obj.kind === 'group') {
        putText(`Models/${objName}.pmodel`, JSON.stringify({
          format: '.pmodel',
          version: 1,
          id: obj.id,
          name: obj.name,
          kind: obj.kind,
          primitive: obj.mesh?.primitive ?? null,
          transform: obj.transform,
          materialId: obj.mesh?.materialId ?? null,
          vertexCount: obj.mesh?.positions ? Math.floor(obj.mesh.positions.length / 3) : 0,
        }, null, 2));
      }
      if (obj.blueprint) {
        const bpName = sanitizeSlug(obj.blueprint.name || `BP_${objName}`, 'Blueprint');
        putText(`Blueprints/${bpName}.pbp`, JSON.stringify({
          format: '.pbp',
          version: 1,
          scope: 'object',
          objectId: obj.id,
          ...obj.blueprint,
        }, null, 2));
      }
    }

    for (const mat of materials) {
      const matName = sanitizeSlug(mat.name || mat.id || 'Material', 'Material');
      putText(`Materials/${matName}.pmat`, JSON.stringify({ format: '.pmat', version: 1, ...mat }, null, 2));
    }

    for (const bp of blueprints) {
      const bpName = sanitizeSlug(bp.name || bp.id || 'Blueprint', 'Blueprint');
      putText(`Blueprints/${bpName}.pbp`, JSON.stringify({ format: '.pbp', version: 1, scope: 'project', ...bp }, null, 2));
    }

    for (const tex of textures) {
      const texName = sanitizeSlug(tex.name || tex.id || 'Textura', 'Textura');
      const dataUrl = typeof tex.dataUrl === 'string' ? tex.dataUrl : '';
      const extMatch = /^data:image\/(png|jpeg|jpg|webp|gif);base64,/.exec(dataUrl);
      if (extMatch) {
        const ext = extMatch[1] === 'jpeg' ? 'jpg' : extMatch[1];
        const base = texName.replace(/\.(png|jpg|jpeg|webp|gif)$/i, '');
        const rel = `Textures/${base}.${ext}`;
        ensureParentFolders(foldersSet, rel);
        files[rel] = { content: dataUrl, binary: true, size: Math.floor(dataUrl.length * 0.75), mtimeMs: now };
      } else {
        putText(`Textures/${texName}.ptex`, JSON.stringify({
          format: '.ptex',
          version: 1,
          id: tex.id,
          name: tex.name,
          width: tex.width,
          height: tex.height,
        }, null, 2));
      }
    }

    for (const clip of audioClips) {
      const clipName = sanitizeSlug(clip.name || clip.id || 'Audio', 'Audio');
      putText(`Audio/${clipName}.paudio`, JSON.stringify({
        format: '.paudio',
        version: 1,
        id: clip.id,
        name: clip.name,
        duration: clip.duration ?? 0,
        volume: clip.volume ?? 1,
      }, null, 2));
    }
  }

  // Sync only user-placed .ps scripts that already carry a real filePath
  const scriptsToSync = [
    ...(Array.isArray(project.prismScripts) ? project.prismScripts : []),
    ...objects.flatMap((o) => (Array.isArray(o.prismScripts) ? o.prismScripts : [])),
  ];
  for (const sc of scriptsToSync) {
    const rel = typeof sc.filePath === 'string' ? normalizeRelPath(sc.filePath) : '';
    if (rel && !files[rel] && typeof sc.source === 'string') {
      putText(rel, sc.source);
    }
  }

  delete files[LEGACY_MANIFEST_FILE];
  const hasVisibleManifest = Boolean(files[MANIFEST_FILE]);
  const manifest: PrismProjectManifest = {
    format: '.prism',
    version: 1,
    engine: 'PRISM ENGINE',
    id: project.id,
    name: project.name || 'Novo Projeto',
    engineMode,
    mainScene: writtenScenes[0] ?? (emptyRoot && !hasVisibleManifest ? 'res://' : `res://${MANIFEST_FILE}`),
    createdAt: project.createdAt || now,
    updatedAt: now,
    ownerId: existing?.manifest?.ownerId ?? null,
    folders: Array.from(foldersSet),
  };
  if (!emptyRoot || hasVisibleManifest) {
    putText(MANIFEST_FILE, JSON.stringify(manifest, null, 2));
  }

  return {
    projectId: project.id,
    manifest,
    folders: Array.from(foldersSet),
    files,
  };
}

async function ensureLocalRecord(projectId: string): Promise<LocalFsProjectRecord> {
  const existing = await getLocalFsRecord(projectId);
  if (existing) return existing;
  const now = Date.now();
  const manifest: PrismProjectManifest = {
    format: '.prism',
    version: 1,
    engine: 'PRISM ENGINE',
    id: projectId,
    name: 'Projeto',
    engineMode: '3d',
    mainScene: `res://${MANIFEST_FILE}`,
    createdAt: now,
    updatedAt: now,
    ownerId: null,
    folders: [],
  };
  const record: LocalFsProjectRecord = {
    projectId,
    manifest,
    folders: [],
    files: {
      [MANIFEST_FILE]: { content: JSON.stringify(manifest, null, 2), binary: false, size: 120, mtimeMs: now },
    },
  };
  await putLocalFsRecord(record);
  return record;
}

// ---------------------------------------------------------------------------
// Public API (Server + Seamless Local IndexedDB Fallback)
// ---------------------------------------------------------------------------

export async function syncProjectToDisk(
  project: Project,
  thumbnail?: string,
  icon?: string,
): Promise<{ manifest: OrviaProjectManifest; entries: OrviaFsEntry[] }> {
  const localSync = async () => {
    const existing = await getLocalFsRecord(project.id);
    const next = materializeLocalProject(project, existing);
    await putLocalFsRecord(next);
    const entries = buildLocalTree(next);
    emitTree(project.id, entries);
    return { manifest: next.manifest, entries };
  };

  if (isStandaloneApp()) {
    return localSync();
  }

  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/sync`, {
      method: 'POST',
      credentials: 'include',
      headers: headers(true),
      body: JSON.stringify({ project, thumbnail, icon }),
    });
    const data = await parseJson<{ manifest: OrviaProjectManifest; entries: OrviaFsEntry[] }>(res);
    // Keep local IndexedDB mirror updated too
    void localSync().catch(() => {});
    emitTree(project.id, data.entries);
    return data;
  } catch {
    return localSync();
  }
}

export async function uploadDiskBinary(
  projectId: string,
  relPath: string,
  dataUrl: string,
): Promise<{ path: string; entries: OrviaFsEntry[] }> {
  const clean = normalizeRelPath(relPath);
  if (!clean) throw new Error('Caminho inválido.');

  const localUpload = async () => {
    const rec = await ensureLocalRecord(projectId);
    const set = new Set(rec.folders);
    ensureParentFolders(set, clean);
    rec.folders = Array.from(set);
    rec.files[clean] = {
      content: dataUrl,
      binary: true,
      size: Math.floor(dataUrl.length * 0.75),
      mtimeMs: Date.now(),
    };
    rec.manifest.updatedAt = Date.now();
    await putLocalFsRecord(rec);
    const entries = buildLocalTree(rec);
    emitTree(projectId, entries);
    return { path: clean, entries };
  };

  if (isStandaloneApp()) return localUpload();

  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/upload-binary`, {
      method: 'POST',
      credentials: 'include',
      headers: headers(true),
      body: JSON.stringify({ path: clean, dataUrl }),
    });
    const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
    // Keep IndexedDB mirror populated for offline thumbnails/reads
    await localUpload().catch(() => {});
    emitTree(projectId, data.entries);
    return data;
  } catch {
    return localUpload();
  }
}

export async function readDiskBinaryUrl(projectId: string, relPath: string): Promise<string | null> {
  const clean = normalizeRelPath(relPath);
  if (!clean) return null;
  const rec = await getLocalFsRecord(projectId);
  const local = rec?.files[clean];
  if (local?.content && local.content.startsWith('data:')) {
    return local.content;
  }
  if (!isStandaloneApp()) {
    return `/api/projects/${encodeURIComponent(projectId)}/raw?path=${encodeURIComponent(clean)}`;
  }
  return null;
}

export async function readDiskBinaryArrayBuffer(projectId: string, relPath: string): Promise<ArrayBuffer | null> {
  const clean = normalizeRelPath(relPath);
  if (!clean) return null;
  const rec = await getLocalFsRecord(projectId);
  const local = rec?.files[clean];
  if (local?.content && local.content.startsWith('data:')) {
    const comma = local.content.indexOf(',');
    if (comma >= 0) {
      const raw = atob(local.content.slice(comma + 1));
      const arr = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
      return arr.buffer;
    }
  }
  if (!isStandaloneApp()) {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/raw?path=${encodeURIComponent(clean)}`, {
      credentials: 'include',
      headers: headers(false),
    });
    if (res.ok) return res.arrayBuffer();
  }
  return null;
}

/**
 * Batch-persists imported external project files at their exact relative `res://` paths
 * in the PRISM ENGINE virtual filesystem (IndexedDB + server disk sync), yielding
 * cooperatively so large projects never freeze PC or mobile.
 */
export interface PreservedFsFile {
  path: string;
  kind: 'text' | 'image' | 'binary';
  text?: string;
  dataUrl?: string;
}

export async function preserveImportedProjectFiles(
  projectId: string,
  project: Project,
  files: PreservedFsFile[],
  onProgress?: (done: number, total: number) => void,
): Promise<OrviaFsEntry[]> {
  project.preserveOriginalFolders = true;
  await syncProjectToDisk(project);
  const rec = await ensureLocalRecord(projectId);
  const foldersSet = new Set<string>(rec.folders);
  const now = Date.now();

  const cleanList: Array<{ rel: string; file: PreservedFsFile }> = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const rel = normalizeRelPath(file.path);
    if (!rel || isManifestFile(rel)) continue;
    ensureParentFolders(foldersSet, rel);
    if ((file.kind === 'image' || file.kind === 'binary') && file.dataUrl) {
      rec.files[rel] = {
        content: file.dataUrl,
        binary: true,
        size: Math.floor(file.dataUrl.length * 0.75),
        mtimeMs: now,
      };
      cleanList.push({ rel, file });
    } else if (file.kind === 'text' && typeof file.text === 'string') {
      rec.files[rel] = {
        content: file.text,
        binary: false,
        size: file.text.length,
        mtimeMs: now,
      };
      cleanList.push({ rel, file });
    }
    if (i % 40 === 39) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  rec.folders = Array.from(foldersSet);
  rec.manifest.updatedAt = now;
  await putLocalFsRecord(rec);
  const entries = buildLocalTree(rec);
  emitTree(projectId, entries);

  if (!isStandaloneApp() && cleanList.length > 0) {
    const concurrency = 4;
    let done = 0;
    for (let i = 0; i < cleanList.length; i += concurrency) {
      const batch = cleanList.slice(i, i + concurrency);
      await Promise.allSettled(
        batch.map(async ({ rel, file }) => {
          if ((file.kind === 'image' || file.kind === 'binary') && file.dataUrl) {
            await uploadDiskBinary(projectId, rel, file.dataUrl);
          } else if (file.kind === 'text' && typeof file.text === 'string') {
            await writeDiskFile(projectId, rel, file.text);
          }
          done++;
        }),
      );
      onProgress?.(Math.min(cleanList.length, done), cleanList.length);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  return entries;
}


export interface PrismProjectListItem extends PrismProjectManifest {
  objectCount?: number;
  thumbnail?: string;
  icon?: string;
}

export type OrviaProjectListItem = PrismProjectListItem;

export interface PrismDiskProjectResponse {
  project: Project;
  manifest: PrismProjectManifest | null;
  thumbnail?: string;
  icon?: string;
}

export type OrviaDiskProjectResponse = PrismDiskProjectResponse;

export async function fetchDiskProjects(): Promise<OrviaProjectListItem[]> {
  if (isStandaloneApp()) return [];
  const res = await fetch('/api/projects', {
    method: 'GET',
    credentials: 'include',
    headers: headers(false),
  });
  const data = await parseJson<{ projects: OrviaProjectListItem[] }>(res);
  return Array.isArray(data.projects) ? data.projects : [];
}

export async function loadDiskProject(projectId: string): Promise<OrviaDiskProjectResponse | null> {
  if (isStandaloneApp()) return null;
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'GET',
    credentials: 'include',
    headers: headers(false),
  });
  if (res.status === 404) return null;
  return parseJson<OrviaDiskProjectResponse>(res);
}

export async function fetchDiskSettings<T = Record<string, unknown>>(): Promise<T | null> {
  if (isStandaloneApp()) return null;
  const res = await fetch('/api/settings', {
    method: 'GET',
    credentials: 'include',
    headers: headers(false),
  });
  const data = await parseJson<{ settings: T | null }>(res);
  return data.settings ?? null;
}

export async function saveDiskSettings<T extends Record<string, unknown>>(settings: T): Promise<T> {
  if (isStandaloneApp()) return settings;
  const res = await fetch('/api/settings', {
    method: 'PUT',
    credentials: 'include',
    headers: headers(true),
    body: JSON.stringify({ settings }),
  });
  const data = await parseJson<{ ok: boolean; settings: T }>(res);
  return data.settings;
}

export async function fetchProjectTree(projectId: string): Promise<OrviaTreeResponse> {
  const localTree = async (): Promise<OrviaTreeResponse> => {
    const rec = await getLocalFsRecord(projectId);
    if (!rec) return { exists: false, projectId, entries: [] };
    return { exists: true, projectId, manifest: rec.manifest, entries: buildLocalTree(rec) };
  };

  if (isStandaloneApp()) {
    return localTree();
  }

  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/tree`, {
      method: 'GET',
      credentials: 'include',
      headers: headers(false),
    });
    return await parseJson<OrviaTreeResponse>(res);
  } catch {
    return localTree();
  }
}

export async function createDiskFolder(projectId: string, folderPath: string): Promise<OrviaFsEntry[]> {
  const localCreate = async () => {
    const clean = normalizeRelPath(folderPath);
    if (!clean) throw new Error('Nome de pasta inválido.');
    const rec = await ensureLocalRecord(projectId);
    const set = new Set(rec.folders);
    const parts = clean.split('/');
    let acc = '';
    for (const p of parts) {
      acc = acc ? `${acc}/${p}` : p;
      set.add(acc);
    }
    rec.folders = Array.from(set);
    rec.manifest.updatedAt = Date.now();
    await putLocalFsRecord(rec);
    const entries = buildLocalTree(rec);
    emitTree(projectId, entries);
    return entries;
  };

  if (isStandaloneApp()) return localCreate();

  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/mkdir`, {
      method: 'POST',
      credentials: 'include',
      headers: headers(true),
      body: JSON.stringify({ path: folderPath }),
    });
    const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
    emitTree(projectId, data.entries);
    return data.entries;
  } catch (err) {
    if (err instanceof TypeError || /Resposta inesperada/i.test(String(err))) {
      return localCreate();
    }
    throw err;
  }
}

export async function createDiskFile(projectId: string, filePath: string, content = ''): Promise<OrviaFsEntry[]> {
  const localCreateFile = async () => {
    const clean = normalizeRelPath(filePath);
    if (!clean) throw new Error('Nome de arquivo inválido.');
    const rec = await ensureLocalRecord(projectId);
    if (rec.files[clean]) throw new Error('Já existe um arquivo com esse nome.');
    const set = new Set(rec.folders);
    ensureParentFolders(set, clean);
    rec.folders = Array.from(set);
    rec.files[clean] = {
      content,
      binary: BINARY_EXTS.has(extOf(clean)),
      size: content.length,
      mtimeMs: Date.now(),
    };
    rec.manifest.updatedAt = Date.now();
    await putLocalFsRecord(rec);
    const entries = buildLocalTree(rec);
    emitTree(projectId, entries);
    return entries;
  };

  if (isStandaloneApp()) return localCreateFile();

  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/file`, {
      method: 'POST',
      credentials: 'include',
      headers: headers(true),
      body: JSON.stringify({ path: filePath, content }),
    });
    const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
    emitTree(projectId, data.entries);
    return data.entries;
  } catch (err) {
    if (err instanceof TypeError || /Resposta inesperada/i.test(String(err))) {
      return localCreateFile();
    }
    throw err;
  }
}

export async function readDiskFile(projectId: string, filePath: string): Promise<OrviaFileReadResponse> {
  const localRead = async (): Promise<OrviaFileReadResponse> => {
    const clean = normalizeRelPath(filePath);
    if (isManifestFile(clean)) {
      throw new Error('Projeto.prism está bloqueado pelo sistema e não pode ser aberto ou editado manualmente.');
    }
    const rec = await ensureLocalRecord(projectId);
    const file = rec.files[clean];
    if (!file) throw new Error('Arquivo não encontrado.');
    const name = clean.split('/').pop() ?? clean;
    const ext = extOf(name);
    return {
      path: clean,
      name,
      ext,
      size: file.size,
      binary: file.binary,
      content: file.binary ? '' : file.content,
    };
  };

  if (isStandaloneApp()) return localRead();

  try {
    const res = await fetch(
      `/api/projects/${encodeURIComponent(projectId)}/file?path=${encodeURIComponent(filePath)}`,
      {
        method: 'GET',
        credentials: 'include',
        headers: headers(false),
      },
    );
    return await parseJson<OrviaFileReadResponse>(res);
  } catch (err) {
    if (err instanceof TypeError || /Resposta inesperada/i.test(String(err))) {
      return localRead();
    }
    throw err;
  }
}

export async function writeDiskFile(projectId: string, filePath: string, content: string): Promise<OrviaFsEntry[]> {
  const localWrite = async () => {
    const clean = normalizeRelPath(filePath);
    if (!clean || isManifestFile(clean)) {
      throw new Error('Este arquivo não pode ser editado manualmente.');
    }
    const rec = await ensureLocalRecord(projectId);
    const set = new Set(rec.folders);
    ensureParentFolders(set, clean);
    rec.folders = Array.from(set);
    rec.files[clean] = {
      content,
      binary: false,
      size: content.length,
      mtimeMs: Date.now(),
    };
    rec.manifest.updatedAt = Date.now();
    await putLocalFsRecord(rec);
    const entries = buildLocalTree(rec);
    emitTree(projectId, entries);
    return entries;
  };

  if (isStandaloneApp()) return localWrite();

  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/file`, {
      method: 'PUT',
      credentials: 'include',
      headers: headers(true),
      body: JSON.stringify({ path: filePath, content }),
    });
    const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
    emitTree(projectId, data.entries);
    return data.entries;
  } catch (err) {
    if (err instanceof TypeError || /Resposta inesperada/i.test(String(err))) {
      return localWrite();
    }
    throw err;
  }
}

export async function uploadDiskImage(
  projectId: string,
  name: string,
  dataUrl: string,
  folder = '',
): Promise<{ path: string; entries: OrviaFsEntry[] }> {
  const localUpload = async () => {
    const cleanFolder = normalizeRelPath(folder);
    const cleanName = sanitizeSlug(name, 'imagem.png');
    const rel = cleanFolder ? `${cleanFolder}/${cleanName}` : cleanName;
    const rec = await ensureLocalRecord(projectId);
    const set = new Set(rec.folders);
    ensureParentFolders(set, rel);
    if (cleanFolder) set.add(cleanFolder);
    rec.folders = Array.from(set);
    rec.files[rel] = {
      content: dataUrl,
      binary: true,
      size: Math.floor(dataUrl.length * 0.75),
      mtimeMs: Date.now(),
    };
    rec.manifest.updatedAt = Date.now();
    await putLocalFsRecord(rec);
    const entries = buildLocalTree(rec);
    emitTree(projectId, entries);
    return { path: rel, entries };
  };

  if (isStandaloneApp()) return localUpload();

  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/upload-image`, {
      method: 'POST',
      credentials: 'include',
      headers: headers(true),
      body: JSON.stringify({ name, dataUrl, folder }),
    });
    const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
    emitTree(projectId, data.entries);
    return data;
  } catch (err) {
    if (err instanceof TypeError || /Resposta inesperada/i.test(String(err))) {
      return localUpload();
    }
    throw err;
  }
}

export async function renameDiskEntry(projectId: string, entryPath: string, newName: string): Promise<OrviaFsEntry[]> {
  const localRename = async () => {
    const from = normalizeRelPath(entryPath);
    if (!from || isManifestFile(from)) throw new Error('Este item não pode ser renomeado.');
    const safeNew = newName.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim();
    if (!safeNew || safeNew === '.' || safeNew === '..') throw new Error('Nome inválido.');
    const parent = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
    const to = parent ? `${parent}/${safeNew}` : safeNew;
    const rec = await ensureLocalRecord(projectId);

    const nextFolders = rec.folders.map((f) => {
      if (f === from) return to;
      if (f.startsWith(`${from}/`)) return `${to}${f.slice(from.length)}`;
      return f;
    });
    const nextFiles: Record<string, LocalFsFileRecord> = {};
    for (const [k, v] of Object.entries(rec.files)) {
      if (k === from) nextFiles[to] = v;
      else if (k.startsWith(`${from}/`)) nextFiles[`${to}${k.slice(from.length)}`] = v;
      else nextFiles[k] = v;
    }
    rec.folders = nextFolders;
    rec.files = nextFiles;
    rec.manifest.updatedAt = Date.now();
    await putLocalFsRecord(rec);
    const entries = buildLocalTree(rec);
    emitTree(projectId, entries);
    return entries;
  };

  if (isStandaloneApp()) return localRename();

  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/rename`, {
      method: 'POST',
      credentials: 'include',
      headers: headers(true),
      body: JSON.stringify({ path: entryPath, newName }),
    });
    const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
    emitTree(projectId, data.entries);
    return data.entries;
  } catch (err) {
    if (err instanceof TypeError || /Resposta inesperada/i.test(String(err))) {
      return localRename();
    }
    throw err;
  }
}

export async function moveDiskEntry(
  projectId: string,
  fromPath: string,
  targetFolder: string,
): Promise<OrviaFsEntry[]> {
  const localMove = async () => {
    const from = normalizeRelPath(fromPath);
    const dest = normalizeRelPath(targetFolder);
    if (!from || isManifestFile(from)) throw new Error('Este item não pode ser movido.');
    const base = from.split('/').pop() ?? from;
    const to = dest ? `${dest}/${base}` : base;
    const rec = await ensureLocalRecord(projectId);
    const foldersSet = new Set(
      rec.folders.map((f) => {
        if (f === from) return to;
        if (f.startsWith(`${from}/`)) return `${to}${f.slice(from.length)}`;
        return f;
      }),
    );
    if (dest) foldersSet.add(dest);

    const nextFiles: Record<string, LocalFsFileRecord> = {};
    for (const [k, v] of Object.entries(rec.files)) {
      if (k === from) nextFiles[to] = v;
      else if (k.startsWith(`${from}/`)) nextFiles[`${to}${k.slice(from.length)}`] = v;
      else nextFiles[k] = v;
    }
    rec.folders = Array.from(foldersSet);
    rec.files = nextFiles;
    rec.manifest.updatedAt = Date.now();
    await putLocalFsRecord(rec);
    const entries = buildLocalTree(rec);
    emitTree(projectId, entries);
    return entries;
  };

  if (isStandaloneApp()) return localMove();

  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/move`, {
      method: 'POST',
      credentials: 'include',
      headers: headers(true),
      body: JSON.stringify({ fromPath, targetFolder }),
    });
    const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
    emitTree(projectId, data.entries);
    return data.entries;
  } catch (err) {
    if (err instanceof TypeError || /Resposta inesperada/i.test(String(err))) {
      return localMove();
    }
    throw err;
  }
}

export async function deleteDiskEntry(projectId: string, entryPath: string): Promise<OrviaFsEntry[]> {
  const localDelete = async () => {
    const target = normalizeRelPath(entryPath);
    if (!target || isManifestFile(target)) throw new Error('Projeto.prism não pode ser excluído.');
    const rec = await ensureLocalRecord(projectId);
    rec.folders = rec.folders.filter((f) => f !== target && !f.startsWith(`${target}/`));
    const nextFiles: Record<string, LocalFsFileRecord> = {};
    for (const [k, v] of Object.entries(rec.files)) {
      if (k !== target && !k.startsWith(`${target}/`)) {
        nextFiles[k] = v;
      }
    }
    rec.files = nextFiles;
    rec.manifest.updatedAt = Date.now();
    await putLocalFsRecord(rec);
    const entries = buildLocalTree(rec);
    emitTree(projectId, entries);
    return entries;
  };

  if (isStandaloneApp()) return localDelete();

  try {
    const res = await fetch(
      `/api/projects/${encodeURIComponent(projectId)}/entry?path=${encodeURIComponent(entryPath)}`,
      {
        method: 'DELETE',
        credentials: 'include',
        headers: headers(false),
      },
    );
    const data = await parseJson<{ ok: boolean; entries: OrviaFsEntry[] }>(res);
    emitTree(projectId, data.entries);
    return data.entries;
  } catch (err) {
    if (err instanceof TypeError || /Resposta inesperada/i.test(String(err))) {
      return localDelete();
    }
    throw err;
  }
}

export async function deleteDiskProject(projectId: string): Promise<void> {
  await deleteLocalFsRecord(projectId);
  if (isStandaloneApp()) return;
  await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: headers(false),
  }).catch(() => undefined);
}

export function formatFsSize(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function defaultTemplateForExtension(name: string): string {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '';
  const base = name.replace(/\.[^.]+$/, '');
  if (ext === '.ps') {
    return `// PRISM Script (PS) — ${base || 'Script'}\n\nfn Start() {\n  \n}\n\nfn Update(dt: number) {\n  \n}\n`;
  }
  if (ext === '.pscene' || ext === '.oscene') {
    return JSON.stringify({ format: '.pscene', version: 1, name: base, objects: [] }, null, 2);
  }
  if (ext === '.pvfx' || ext === '.ovfx') {
    return JSON.stringify({
      format: '.pvfx',
      version: 1,
      id: `vfx_${Date.now()}`,
      name: base || 'Novo VFX',
      playing: true,
      loop: true,
      duration: 2.5,
      playbackSpeed: 1,
      layers: [],
      bursts: [],
      tracks: [],
    }, null, 2);
  }
  if (ext === '.pmat' || ext === '.omat') {
    return JSON.stringify({ format: '.pmat', version: 1, name: base, color: '#cbd5e1', metallic: 0.1, roughness: 0.6 }, null, 2);
  }
  if (ext === '.pbp' || ext === '.obp') {
    return JSON.stringify({ format: '.pbp', version: 1, name: base, enabled: true, nodes: [], links: [], variables: [], functions: [] }, null, 2);
  }
  if (ext === '.json' || ext === '.cfg') {
    return JSON.stringify({ name: base }, null, 2);
  }
  return '';
}
