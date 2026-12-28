import type { Project } from '../types';
import { useAuthStore } from '../store/authStore';

export interface OrviaFsEntry {
  name: string;
  path: string;
  kind: 'file' | 'folder';
  size: number;
  mtimeMs: number;
  ext: string;
  protected: boolean;
  children?: OrviaFsEntry[];
}

export interface OrviaProjectManifest {
  format: '.orvia';
  version: 1;
  engine: 'Orvia Engine';
  id: string;
  name: string;
  engineMode: '2d' | '3d';
  mainScene: string;
  createdAt: number;
  updatedAt: number;
  ownerId?: string | null;
  folders: string[];
}

export interface OrviaTreeResponse {
  exists: boolean;
  projectId: string;
  manifest?: OrviaProjectManifest | null;
  entries: OrviaFsEntry[];
}

export interface OrviaFileReadResponse {
  path: string;
  name: string;
  ext: string;
  size: number;
  binary: boolean;
  content: string;
}

type TreeListener = (projectId: string, entries: OrviaFsEntry[]) => void;
const listeners = new Set<TreeListener>();

export function subscribeProjectFs(fn: TreeListener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function emitTree(projectId: string, entries: OrviaFsEntry[]) {
  listeners.forEach((fn) => {
    try { fn(projectId, entries); } catch { /* ignore */ }
  });
}

function headers(includeJson = false): HeadersInit {
  const token = useAuthStore.getState().token;
  const h: Record<string, string> = { 'X-Requested-With': 'Orvia' };
  if (includeJson) h['Content-Type'] = 'application/json';
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
}

async function parseJson<T>(res: Response): Promise<T> {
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

export async function syncProjectToDisk(
  project: Project,
  thumbnail?: string,
  icon?: string,
): Promise<{ manifest: OrviaProjectManifest; entries: OrviaFsEntry[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/sync`, {
    method: 'POST',
    credentials: 'include',
    headers: headers(true),
    body: JSON.stringify({ project, thumbnail, icon }),
  });
  const data = await parseJson<{ manifest: OrviaProjectManifest; entries: OrviaFsEntry[] }>(res);
  emitTree(project.id, data.entries);
  return data;
}

export interface OrviaProjectListItem extends OrviaProjectManifest {
  objectCount?: number;
  thumbnail?: string;
  icon?: string;
}

export interface OrviaDiskProjectResponse {
  project: Project;
  manifest: OrviaProjectManifest | null;
  thumbnail?: string;
  icon?: string;
}

export async function fetchDiskProjects(): Promise<OrviaProjectListItem[]> {
  const res = await fetch('/api/projects', {
    method: 'GET',
    credentials: 'include',
    headers: headers(false),
  });
  const data = await parseJson<{ projects: OrviaProjectListItem[] }>(res);
  return Array.isArray(data.projects) ? data.projects : [];
}

export async function loadDiskProject(projectId: string): Promise<OrviaDiskProjectResponse | null> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'GET',
    credentials: 'include',
    headers: headers(false),
  });
  if (res.status === 404) return null;
  return parseJson<OrviaDiskProjectResponse>(res);
}

export async function fetchDiskSettings<T = Record<string, unknown>>(): Promise<T | null> {
  const res = await fetch('/api/settings', {
    method: 'GET',
    credentials: 'include',
    headers: headers(false),
  });
  const data = await parseJson<{ settings: T | null }>(res);
  return data.settings ?? null;
}

export async function saveDiskSettings<T extends Record<string, unknown>>(settings: T): Promise<T> {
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
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/tree`, {
    method: 'GET',
    credentials: 'include',
    headers: headers(false),
  });
  return parseJson<OrviaTreeResponse>(res);
}

export async function createDiskFolder(projectId: string, folderPath: string): Promise<OrviaFsEntry[]> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/mkdir`, {
    method: 'POST',
    credentials: 'include',
    headers: headers(true),
    body: JSON.stringify({ path: folderPath }),
  });
  const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
  emitTree(projectId, data.entries);
  return data.entries;
}

export async function createDiskFile(projectId: string, filePath: string, content = ''): Promise<OrviaFsEntry[]> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/file`, {
    method: 'POST',
    credentials: 'include',
    headers: headers(true),
    body: JSON.stringify({ path: filePath, content }),
  });
  const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
  emitTree(projectId, data.entries);
  return data.entries;
}

export async function readDiskFile(projectId: string, filePath: string): Promise<OrviaFileReadResponse> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/file?path=${encodeURIComponent(filePath)}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: headers(false),
    },
  );
  return parseJson<OrviaFileReadResponse>(res);
}

export async function writeDiskFile(projectId: string, filePath: string, content: string): Promise<OrviaFsEntry[]> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/file`, {
    method: 'PUT',
    credentials: 'include',
    headers: headers(true),
    body: JSON.stringify({ path: filePath, content }),
  });
  const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
  emitTree(projectId, data.entries);
  return data.entries;
}

export async function uploadDiskImage(
  projectId: string,
  name: string,
  dataUrl: string,
  folder = 'Textures',
): Promise<{ path: string; entries: OrviaFsEntry[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/upload-image`, {
    method: 'POST',
    credentials: 'include',
    headers: headers(true),
    body: JSON.stringify({ name, dataUrl, folder }),
  });
  const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
  emitTree(projectId, data.entries);
  return data;
}

export async function renameDiskEntry(projectId: string, entryPath: string, newName: string): Promise<OrviaFsEntry[]> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/rename`, {
    method: 'POST',
    credentials: 'include',
    headers: headers(true),
    body: JSON.stringify({ path: entryPath, newName }),
  });
  const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
  emitTree(projectId, data.entries);
  return data.entries;
}

export async function moveDiskEntry(
  projectId: string,
  fromPath: string,
  targetFolder: string,
): Promise<OrviaFsEntry[]> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/move`, {
    method: 'POST',
    credentials: 'include',
    headers: headers(true),
    body: JSON.stringify({ fromPath, targetFolder }),
  });
  const data = await parseJson<{ path: string; entries: OrviaFsEntry[] }>(res);
  emitTree(projectId, data.entries);
  return data.entries;
}

export async function deleteDiskEntry(projectId: string, entryPath: string): Promise<OrviaFsEntry[]> {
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
}

export async function deleteDiskProject(projectId: string): Promise<void> {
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
  if (ext === '.oscene') {
    return JSON.stringify({ format: '.oscene', version: 1, name: base, objects: [] }, null, 2);
  }
  if (ext === '.omat') {
    return JSON.stringify({ format: '.omat', version: 1, name: base, color: '#cbd5e1', metalness: 0.1, roughness: 0.6 }, null, 2);
  }
  if (ext === '.obp') {
    return JSON.stringify({ format: '.obp', version: 1, name: base, enabled: true, nodes: [], links: [], variables: [], functions: [] }, null, 2);
  }
  if (ext === '.json' || ext === '.cfg') {
    return JSON.stringify({ name: base }, null, 2);
  }
  return '';
}
