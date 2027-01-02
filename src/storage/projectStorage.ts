import type { CollectionData, Project, ProjectMeta } from '../types';
import { safeFileName, uid } from '../lib/utils';
import { resolveCamera } from '../engine/camera/cinematic';
import { normalizeLightData } from '../engine/render/lightingUtils';
import { normalizeMaterialStyle, normalizeObjectMotionStyle, normalizeProjectStyle } from '../engine/style/animationStyle';
import { syncUi2DToTransform, UI2D_DEFAULT_VIEW } from '../engine/scene/ui2dSync';
import { deleteDiskProject, fetchDiskProjects, loadDiskProject, syncProjectToDisk } from './orviaFsClient';
import { isStandaloneApp } from '../lib/appRuntime';
import { notify } from '../store/toastStore';
import { useAuthStore } from '../store/authStore';
import { useSyncStore } from './syncStore';

const DB_NAME = 'over-studio-animation';
const DB_VERSION = 1;

interface StoredProject {
  id: string;
  meta: ProjectMeta;
  json: string;
  thumb: string;
  icon?: string;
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

export interface FallbackFolderFile {
  path: string;
  name: string;
  size: number;
  lastModified: number;
  text?: string;
}

export interface FallbackFolderData {
  name: string;
  connectedAt: number;
  files: FallbackFolderFile[];
}

export function isInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function supportsFolderPicker(): boolean {
  return typeof (window as any).showDirectoryPicker === 'function' && !isInIframe();
}

export async function getFallbackStorageFolder(): Promise<FallbackFolderData | null> {
  try {
    const data = await settingsGet<FallbackFolderData>('fallbackFolder');
    if (data && typeof data.name === 'string' && data.name.trim()) {
      return {
        name: data.name,
        connectedAt: data.connectedAt || Date.now(),
        files: Array.isArray(data.files) ? data.files : [],
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveFallbackStorageFolder(name: string, files: FallbackFolderFile[]): Promise<FallbackFolderData> {
  const payload: FallbackFolderData = {
    name: name.trim() || 'Pasta Local',
    connectedAt: Date.now(),
    files,
  };
  await settingsSet('fallbackFolder', payload);
  return payload;
}

export async function clearFallbackStorageFolder(): Promise<void> {
  try {
    await tx('settings', 'readwrite', (s) => s.delete('fallbackFolder'));
  } catch { /* ignore */ }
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
  if (handle?.name) return handle.name;
  const fb = await getFallbackStorageFolder();
  return fb?.name ?? null;
}

export async function chooseStorageFolder(): Promise<string | null> {
  const picker = (window as any).showDirectoryPicker;
  if (!picker || isInIframe()) {
    throw new Error('Este navegador não oferece acesso direto a pastas neste contexto.');
  }
  const handle: FileSystemDirectoryHandle = await picker({ mode: 'readwrite', id: 'over-studio' });
  const perm = await (handle as any).requestPermission?.({ mode: 'readwrite' });
  if (perm && perm !== 'granted') throw new Error('Permissão de escrita negada.');
  await settingsSet('dir', handle);
  await clearFallbackStorageFolder();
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

export async function saveProject(project: Project, thumbnail?: string, icon?: string): Promise<ProjectMeta> {
  const existing = await tx<StoredProject | undefined>('projects', 'readonly', (s) => s.get(project.id));
  const nextThumb = thumbnail ?? existing?.thumb ?? '';
  const nextIcon = icon ?? existing?.icon ?? existing?.meta?.icon ?? '';
  const updatedAt = Date.now();
  const activeUserId = useAuthStore.getState().user?.id ?? null;
  const projectToSave: Project = { ...project, updatedAt };
  const meta: ProjectMeta = {
    id: projectToSave.id,
    name: projectToSave.name,
    createdAt: projectToSave.createdAt,
    updatedAt,
    thumbnail: nextThumb || undefined,
    icon: nextIcon || undefined,
    storage: 'local',
    objectCount: projectToSave.objects.length,
    engineMode: projectToSave.engineMode === '2d' ? '2d' : '3d',
    ownerId: activeUserId,
    pendingSync: false,
  };
  const json = JSON.stringify(projectToSave);
  const record: StoredProject = { id: projectToSave.id, meta, json, thumb: nextThumb, icon: nextIcon };

  // Always persist real .prism project directory, Projeto.prism, full snapshot, and resources on server.
  // Propagate real server/auth errors so the UI never fakes a successful save.
  // When offline (TypeError), persist locally and queue for automatic cloud sync upon reconnection.
  if (!isStandaloneApp()) {
    useSyncStore.getState().bindUser(activeUserId);
    useSyncStore.getState().setStatus('syncing');
    try {
      const synced = await syncProjectToDisk(projectToSave, nextThumb || undefined, nextIcon || undefined);
      if (synced.offlineFallback) {
        meta.storage = 'local';
        meta.pendingSync = true;
        useSyncStore.getState().markPending(projectToSave.id, activeUserId);
        useSyncStore.getState().setStatus('offline', 'Salvo localmente. Será sincronizado quando voltar online.');
      } else {
        meta.storage = 'disk';
        meta.path = synced.manifest.diskPath || `data/projects/${projectToSave.id}`;
        meta.ownerId = synced.manifest.ownerId ?? activeUserId;
        meta.pendingSync = false;
        useSyncStore.getState().clearPending(projectToSave.id, activeUserId);
        useSyncStore.getState().markSynced(updatedAt);
      }
      record.meta = meta;
    } catch (err) {
      useSyncStore.getState().setStatus('error', err instanceof Error ? err.message : 'Falha ao sincronizar projeto.');
      throw err;
    }
  }

  await tx('projects', 'readwrite', (s) => s.put(record));

  const dir = await getStorageFolder();
  if (dir) {
    const perm = await (dir as any).queryPermission?.({ mode: 'readwrite' });
    if (perm === 'granted') {
      const base = safeFileName(projectToSave.name);
      await writeFile(dir, `${base}.over.json`, json);
      if (nextThumb) await writeFile(dir, `${base}.thumb.png`, base64ToBlob(nextThumb));
      if (nextIcon) await writeFile(dir, `${base}.icon.png`, base64ToBlob(nextIcon));
      meta.storage = 'folder';
      meta.path = `${dir.name}/${base}.over.json`;
      record.meta = meta;
      await tx('projects', 'readwrite', (s) => s.put(record));
    }
  }
  return meta;
}

export async function updateProjectAppearance(
  id: string,
  patch: { name?: string; thumbnail?: string | null; icon?: string | null },
): Promise<ProjectMeta | null> {
  const rec = await tx<StoredProject | undefined>('projects', 'readonly', (s) => s.get(id));
  let project: Project | null = null;
  let prevName = '';
  let baseThumb = '';
  let baseIcon = '';
  let baseMeta: Partial<ProjectMeta> = {};

  if (rec) {
    try {
      project = normalizeProject(JSON.parse(rec.json));
      prevName = rec.meta.name;
      baseThumb = rec.thumb || rec.meta.thumbnail || '';
      baseIcon = rec.icon || rec.meta.icon || '';
      baseMeta = rec.meta;
    } catch {
      project = null;
    }
  }
  if (!project) {
    const remote = await loadDiskProject(id).catch(() => null);
    if (!remote?.project) return null;
    project = normalizeProject(remote.project);
    prevName = project.name;
    baseThumb = remote.thumbnail ?? '';
    baseIcon = remote.icon ?? '';
    baseMeta = {
      id: project.id,
      name: project.name,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      storage: 'local',
    };
  }

  const prevBase = safeFileName(prevName);
  const nextName = patch.name?.trim() || project.name;
  project.name = nextName;
  project.updatedAt = Date.now();

  const nextThumb = patch.thumbnail === undefined ? baseThumb : (patch.thumbnail ?? '');
  const nextIcon = patch.icon === undefined ? baseIcon : (patch.icon ?? '');

  const activeUserId = useAuthStore.getState().user?.id ?? baseMeta.ownerId ?? null;
  const meta: ProjectMeta = {
    id: project.id,
    createdAt: baseMeta.createdAt ?? project.createdAt,
    storage: baseMeta.storage ?? 'local',
    path: baseMeta.path,
    name: nextName,
    updatedAt: project.updatedAt,
    thumbnail: nextThumb || undefined,
    icon: nextIcon || undefined,
    objectCount: project.objects.length,
    engineMode: project.engineMode === '2d' ? '2d' : '3d',
    ownerId: activeUserId,
    pendingSync: false,
  };
  const json = JSON.stringify(project);
  const record: StoredProject = { id: project.id, meta, json, thumb: nextThumb, icon: nextIcon };
  if (!isStandaloneApp()) {
    useSyncStore.getState().bindUser(activeUserId);
    const synced = await syncProjectToDisk(project, nextThumb || undefined, nextIcon || undefined);
    if (synced.offlineFallback) {
      meta.pendingSync = true;
      useSyncStore.getState().markPending(project.id, activeUserId);
      useSyncStore.getState().setStatus('offline', 'Alteração salva localmente; aguardando conexão.');
    } else {
      if (meta.storage !== 'folder') {
        meta.storage = 'disk';
        meta.path = synced.manifest.diskPath || `data/projects/${project.id}`;
      }
      meta.ownerId = synced.manifest.ownerId ?? activeUserId;
      meta.pendingSync = false;
      useSyncStore.getState().clearPending(project.id, activeUserId);
      useSyncStore.getState().markSynced(project.updatedAt);
    }
    record.meta = meta;
  }
  await tx('projects', 'readwrite', (s) => s.put(record));

  const dir = await getStorageFolder();
  if (dir) {
    const perm = await (dir as any).queryPermission?.({ mode: 'readwrite' });
    if (perm === 'granted') {
      const nextBase = safeFileName(nextName);
      if (prevBase !== nextBase) {
        await removeFile(dir, `${prevBase}.over.json`);
        await removeFile(dir, `${prevBase}.thumb.png`);
        await removeFile(dir, `${prevBase}.icon.png`);
      }
      await writeFile(dir, `${nextBase}.over.json`, json);
      if (nextThumb) await writeFile(dir, `${nextBase}.thumb.png`, base64ToBlob(nextThumb));
      else await removeFile(dir, `${nextBase}.thumb.png`);
      if (nextIcon) await writeFile(dir, `${nextBase}.icon.png`, base64ToBlob(nextIcon));
      else await removeFile(dir, `${nextBase}.icon.png`);
      meta.storage = 'folder';
      meta.path = `${dir.name}/${nextBase}.over.json`;
      record.meta = meta;
      await tx('projects', 'readwrite', (s) => s.put(record));
    }
  }
  return meta;
}

export async function processHdProjectImage(file: File, kind: 'cover' | 'icon'): Promise<string> {
  const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  if (!allowed.includes(file.type)) {
    throw new Error('Formato inválido. Envie PNG, JPG, WebP ou GIF.');
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('Arquivo muito grande (limite de 20 MB).');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
      el.src = objectUrl;
    });
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    if (!sw || !sh) throw new Error('Dimensões da imagem inválidas.');

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponível neste navegador.');

    if (kind === 'cover') {
      // Preserve crisp HD 16:9 (1920x1080 when source supports it, otherwise 1280x720)
      const hd = sw >= 1920 && sh >= 1080;
      const tw = hd ? 1920 : 1280;
      const th = hd ? 1080 : 720;
      canvas.width = tw;
      canvas.height = th;
      const targetRatio = tw / th;
      const srcRatio = sw / sh;
      let sx = 0; let sy = 0; let cropW = sw; let cropH = sh;
      if (srcRatio > targetRatio) {
        cropW = sh * targetRatio;
        sx = (sw - cropW) / 2;
      } else {
        cropH = sw / targetRatio;
        sy = (sh - cropH) / 2;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, tw, th);
      return canvas.toDataURL('image/jpeg', 0.92);
    }

    // Crisp square 512x512 PNG icon preserving transparency
    const size = 512;
    canvas.width = size;
    canvas.height = size;
    const minSide = Math.min(sw, sh);
    const sx = (sw - minSide) / 2;
    const sy = (sh - minSide) / 2;
    ctx.clearRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function belongsToActiveUser(meta: ProjectMeta, activeUserId: string | null): boolean {
  if (!activeUserId) return true;
  // Never leak another account's cached projects when switching users on the same browser.
  if (meta.ownerId && meta.ownerId !== activeUserId) return false;
  // Legacy records without ownerId are kept only if explicitly linked to a local folder or pending offline.
  if (!meta.ownerId) return meta.storage === 'folder' || Boolean(meta.pendingSync);
  return true;
}

export async function flushPendingProjects(): Promise<{ pushed: number; failed: number }> {
  if (isStandaloneApp()) return { pushed: 0, failed: 0 };
  const activeUserId = useAuthStore.getState().user?.id ?? null;
  if (!activeUserId) return { pushed: 0, failed: 0 };
  useSyncStore.getState().bindUser(activeUserId);

  const pendingSet = new Set(useSyncStore.getState().pendingIds);
  const cachedRecords = await getAll<StoredProject>('projects').catch(() => [] as StoredProject[]);
  const toPush = cachedRecords.filter(
    (rec) =>
      (rec.meta.pendingSync || pendingSet.has(rec.id)) &&
      (!rec.meta.ownerId || rec.meta.ownerId === activeUserId),
  );

  let pushed = 0;
  let failed = 0;
  for (const rec of toPush) {
    try {
      const parsed = normalizeProject(JSON.parse(rec.json));
      const res = await syncProjectToDisk(parsed, rec.thumb || undefined, rec.icon || undefined);
      if (res.offlineFallback) {
        failed += 1;
        break;
      }
      const updatedMeta: ProjectMeta = {
        ...rec.meta,
        storage: rec.meta.storage === 'folder' ? 'folder' : 'disk',
        path: rec.meta.storage === 'folder' ? rec.meta.path : (res.manifest.diskPath || `data/projects/${rec.id}`),
        ownerId: res.manifest.ownerId ?? activeUserId,
        pendingSync: false,
      };
      await tx('projects', 'readwrite', (s) => s.put({ ...rec, meta: updatedMeta })).catch(() => undefined);
      useSyncStore.getState().clearPending(rec.id, activeUserId);
      pushed += 1;
    } catch {
      failed += 1;
    }
  }
  return { pushed, failed };
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const activeUserId = useAuthStore.getState().user?.id ?? null;
  useSyncStore.getState().bindUser(activeUserId);
  const pendingSet = new Set(useSyncStore.getState().pendingIds);
  const cachedRecords = await getAll<StoredProject>('projects').catch(() => [] as StoredProject[]);
  const cachedById = new Map<string, StoredProject>();
  for (const rec of cachedRecords) cachedById.set(rec.id, rec);

  if (!isStandaloneApp() && activeUserId) {
    try {
      const diskProjects = await fetchDiskProjects();
      const diskIds = new Set(diskProjects.map((dp) => dp.id));
      const result: ProjectMeta[] = [];

      // Server disk is the authoritative source of truth for the signed-in account.
      for (const dp of diskProjects) {
        const cached = cachedById.get(dp.id);
        const isPending = Boolean(cached?.meta?.pendingSync || pendingSet.has(dp.id));
        const diskPath = dp.diskPath || `data/projects/${dp.id}`;
        const meta: ProjectMeta = {
          id: dp.id,
          name: dp.name,
          createdAt: dp.createdAt || dp.updatedAt || Date.now(),
          updatedAt: dp.updatedAt || dp.createdAt || Date.now(),
          thumbnail: dp.thumbnail || cached?.thumb || cached?.meta?.thumbnail,
          icon: dp.icon || cached?.icon || cached?.meta?.icon,
          storage: cached?.meta?.storage === 'folder' ? 'folder' : 'disk',
          path: cached?.meta?.storage === 'folder' ? cached.meta.path : diskPath,
          objectCount: typeof dp.objectCount === 'number' ? dp.objectCount : (cached?.meta?.objectCount ?? 0),
          engineMode: dp.engineMode === '2d' ? '2d' : '3d',
          ownerId: dp.ownerId ?? activeUserId,
          pendingSync: isPending,
        };
        result.push(meta);
      }

      // Preserve explicitly connected folder-handle projects AND offline-pending projects owned by this account.
      for (const rec of cachedRecords) {
        if (diskIds.has(rec.id)) continue;
        if (rec.meta.ownerId && rec.meta.ownerId !== activeUserId) continue;
        const isPending = Boolean(rec.meta.pendingSync || pendingSet.has(rec.id));
        if (rec.meta.storage === 'folder' || isPending) {
          result.push({
            ...rec.meta,
            ownerId: rec.meta.ownerId ?? activeUserId,
            pendingSync: isPending,
            thumbnail: rec.thumb || rec.meta.thumbnail,
            icon: rec.icon || rec.meta.icon,
          });
        } else if (rec.meta.ownerId === activeUserId) {
          // Prune stale server-backed cache entries that were removed on another device.
          void tx('projects', 'readwrite', (s) => s.delete(rec.id)).catch(() => undefined);
        }
      }

      useSyncStore.getState().markSynced(Date.now());
      return result.sort((a, b) => b.updatedAt - a.updatedAt);
    } catch (err) {
      if (err instanceof TypeError) {
        useSyncStore.getState().setStatus('offline', 'Sem conexão com o servidor. Exibindo projetos locais.');
      } else {
        useSyncStore.getState().setStatus('error', err instanceof Error ? err.message : 'Falha ao listar projetos da conta.');
      }
    }
  }

  return cachedRecords
    .filter((p) => belongsToActiveUser(p.meta, activeUserId))
    .map((p) => ({
      ...p.meta,
      pendingSync: Boolean(p.meta.pendingSync || pendingSet.has(p.id)),
      thumbnail: p.thumb || p.meta.thumbnail,
      icon: p.icon || p.meta.icon,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function syncAllProjectsNow(): Promise<{
  ok: boolean;
  pushed: number;
  projects: ProjectMeta[];
  error?: string;
}> {
  const activeUserId = useAuthStore.getState().user?.id ?? null;
  if (!activeUserId || isStandaloneApp()) {
    const projects = await listProjects();
    return { ok: false, pushed: 0, projects, error: 'Entre na sua conta para sincronizar com a nuvem.' };
  }

  useSyncStore.getState().bindUser(activeUserId);
  useSyncStore.getState().setStatus('syncing');

  try {
    const ping = await useSyncStore.getState().pingServer();
    if (!ping.online) {
      const projects = await listProjects();
      return { ok: false, pushed: 0, projects, error: 'Servidor inacessível no momento.' };
    }

    const { pushed } = await flushPendingProjects();
    const { hydrateSettingsFromServer } = await import('../settings/settingsStore');
    await hydrateSettingsFromServer().catch(() => undefined);
    const projects = await listProjects();
    useSyncStore.getState().markSynced(Date.now());
    return { ok: true, pushed, projects };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Falha ao sincronizar projetos.';
    useSyncStore.getState().setStatus('error', message);
    const projects = await listProjects();
    return { ok: false, pushed: 0, projects, error: message };
  }
}

export async function loadProject(id: string): Promise<Project | null> {
  const rec = await tx<StoredProject | undefined>('projects', 'readonly', (s) => s.get(id)).catch(() => undefined);
  let localProject: Project | null = null;
  if (rec) {
    try { localProject = normalizeProject(JSON.parse(rec.json)); } catch { localProject = null; }
  }

  let remoteProject: Project | null = null;
  let remoteThumb = '';
  let remoteIcon = '';
  let remoteDiskPath = `data/projects/${id}`;
  let diskReachable = false;
  if (!isStandaloneApp()) {
    try {
      const remote = await loadDiskProject(id);
      diskReachable = true;
      if (remote?.project) {
        remoteProject = normalizeProject(remote.project);
        remoteThumb = remote.thumbnail ?? '';
        remoteIcon = remote.icon ?? '';
        if (remote.manifest?.diskPath) {
          remoteDiskPath = remote.manifest.diskPath;
        }
        if (remote.recovered) {
          const sourceLabel = remote.recoverySource === 'backup' ? 'backup automático' : 'armazenamento interno';
          notify(`Projeto “${remoteProject.name}” recuperado automaticamente via ${sourceLabel}.`, {
            title: 'Projeto recuperado',
            variant: 'warning',
            duration: 5000,
          });
        }
      }
    } catch (err) {
      if (!(err instanceof TypeError)) {
        // Real server error while trying to load from disk
        diskReachable = true;
      }
    }
  }

  if (!localProject && !remoteProject) return null;
  if (remoteProject && (diskReachable || !localProject || (remoteProject.updatedAt || 0) >= (localProject.updatedAt || 0))) {
    const thumb = remoteThumb || rec?.thumb || rec?.meta?.thumbnail || '';
    const icon = remoteIcon || rec?.icon || rec?.meta?.icon || '';
    const meta: ProjectMeta = {
      id: remoteProject.id,
      name: remoteProject.name,
      createdAt: remoteProject.createdAt,
      updatedAt: remoteProject.updatedAt,
      thumbnail: thumb || undefined,
      icon: icon || undefined,
      storage: rec?.meta?.storage === 'folder' ? 'folder' : 'disk',
      path: rec?.meta?.storage === 'folder' ? rec.meta.path : remoteDiskPath,
      objectCount: remoteProject.objects.length,
      engineMode: remoteProject.engineMode === '2d' ? '2d' : '3d',
    };
    await tx('projects', 'readwrite', (s) => s.put({
      id: remoteProject!.id,
      meta,
      json: JSON.stringify(remoteProject),
      thumb,
      icon,
    })).catch(() => undefined);
    return remoteProject;
  }
  return localProject;
}

export async function deleteProject(id: string): Promise<void> {
  const rec = await tx<StoredProject | undefined>('projects', 'readonly', (s) => s.get(id));
  const activeUserId = useAuthStore.getState().user?.id ?? null;
  if (!isStandaloneApp()) {
    await deleteDiskProject(id);
  }
  useSyncStore.getState().clearPending(id, activeUserId);
  await tx('projects', 'readwrite', (s) => s.delete(id));
  if (rec) {
    const dir = await getStorageFolder();
    if (dir) {
      const base = safeFileName(rec.meta.name);
      await removeFile(dir, `${base}.over.json`);
      await removeFile(dir, `${base}.thumb.png`);
      await removeFile(dir, `${base}.icon.png`);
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
      let icon = '';
      try {
        const tf = await (await dir.getFileHandle(entry.name.replace('.over.json', '.thumb.png'))).getFile();
        thumb = await blobToDataUrl(tf);
      } catch { /* no thumbnail */ }
      try {
        const icf = await (await dir.getFileHandle(entry.name.replace('.over.json', '.icon.png'))).getFile();
        icon = await blobToDataUrl(icf);
      } catch { /* no icon */ }
      const meta: ProjectMeta = {
        id: project.id, name: project.name, createdAt: project.createdAt, updatedAt: project.updatedAt,
        thumbnail: thumb || undefined, icon: icon || undefined, storage: 'folder', path: `${dir.name}/${entry.name}`, objectCount: project.objects.length,
        engineMode: project.engineMode === '2d' ? '2d' : '3d',
      };
      await tx('projects', 'readwrite', (s) => s.put({ id: project.id, meta, json: text, thumb, icon }));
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
        groundVisible: false,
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
    engineMode: raw.engineMode === '2d' ? '2d' : '3d',
    hudSceneId: typeof raw.hudSceneId === 'string' ? raw.hudSceneId : (raw.hudSceneId === null ? null : undefined),
    hudEnabled: typeof raw.hudEnabled === 'boolean' ? raw.hudEnabled : true,
    blueprints: Array.isArray(raw.blueprints) ? raw.blueprints : [],
    prismScripts: Array.isArray(raw.prismScripts) ? raw.prismScripts : undefined,
    exportPresets: Array.isArray(raw.exportPresets) ? raw.exportPresets : undefined,
    vcs: raw.vcs === 'none' ? 'none' : 'git',
    projectPath: typeof raw.projectPath === 'string' ? raw.projectPath : undefined,
    preserveOriginalFolders: Boolean(raw.preserveOriginalFolders),
    emptyRoot: typeof raw.emptyRoot === 'boolean' ? raw.emptyRoot : false,
    projectFolders: Array.isArray(raw.projectFolders)
      ? (raw.preserveOriginalFolders || raw.emptyRoot
          ? raw.projectFolders.map((f: string) => String(f)).filter(Boolean)
          : raw.projectFolders.filter((f: string) => {
              const head = String(f).replace(/\\/g, '/').split('/').filter(Boolean)[0]?.toLowerCase() ?? '';
              return !['scripts', 'cenas', 'modelos', 'sprites', 'blueprints', 'texturas', 'audio'].includes(head);
            }))
      : [],
  };
  for (const m of p.materials) {
    m.style = normalizeMaterialStyle(m.style);
  }
  const normalizeSceneObjects = (objs: any[], cols: CollectionData[]) => {
    for (const o of objs) {
      if ((o as any).script !== undefined) delete (o as any).script;
      if (!o.transform) o.transform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
      if (!o.modifiers) o.modifiers = [];
      if (cols.length && !cols.find((c) => c.id === o.collectionId)) o.collectionId = cols[0].id;
      if (o.kind === 'camera') o.camera = resolveCamera(o.camera);
      if (o.kind === 'light') o.light = normalizeLightData(o.light);
      if (o.motionStyle) o.motionStyle = normalizeObjectMotionStyle(o.motionStyle);
    }
    for (const o of objs) {
      if (!o.ui2d) continue;
      const [px, py, pz] = o.transform.position;
      const isUnsetPos = Math.abs(px) < 1e-5 && Math.abs(py) < 1e-5 && Math.abs(pz) < 1e-5;
      const hasNonOriginUi = o.ui2d.anchor !== 'center' || (o.ui2d.offsetX ?? 0) !== 0 || (o.ui2d.offsetY ?? 0) !== 0;
      if (isUnsetPos && hasNonOriginUi) {
        syncUi2DToTransform(o, objs, UI2D_DEFAULT_VIEW, true);
      }
    }
  };
  normalizeSceneObjects(p.objects, p.collections);
  if (Array.isArray(p.scenes)) {
    for (const sc of p.scenes) {
      sc.engineMode = sc.engineMode === '2d' ? '2d' : '3d';
      sc.hudEnabled = typeof sc.hudEnabled === 'boolean' ? sc.hudEnabled : true;
      if (sc.hudSceneId !== null && typeof sc.hudSceneId !== 'string') {
        sc.hudSceneId = undefined;
      }
      if (!Array.isArray(sc.objects)) sc.objects = [];
      if (!Array.isArray(sc.collections) || !sc.collections.length) {
        sc.collections = [{ id: uid('col_'), name: 'Cena', visible: true, color: sc.engineMode === '2d' ? '#35d6c8' : '#8b7cff' }];
      }
      normalizeSceneObjects(sc.objects, sc.collections);
    }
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
  g.fillText(`PRISM ENGINE · ${is2d ? '2D' : '3D'}`, 28, 36);
  return c.toDataURL('image/png');
}
