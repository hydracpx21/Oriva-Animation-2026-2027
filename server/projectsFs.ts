import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';
import { getAuthenticatedUser, type PublicUser } from './auth.ts';

export interface PrismFsEntry {
  name: string;
  path: string; // relative POSIX path inside project root (e.g. "Scenes/Principal.pscene")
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
  diskPath?: string;
  vcs?: 'git' | 'none';
  createdAt: number;
  updatedAt: number;
  ownerId?: string | null;
  objectCount?: number;
  render?: Record<string, unknown>;
  environment?: Record<string, unknown>;
  physics?: Record<string, unknown>;
  folders: string[];
  emptyRoot?: boolean;
}

export type OrviaProjectManifest = PrismProjectManifest;

export interface PrismProjectListItem extends PrismProjectManifest {
  thumbnail?: string;
  icon?: string;
  recovered?: boolean;
}

export type OrviaProjectListItem = PrismProjectListItem;

const DATA_ROOT = path.resolve(process.env['DATA_DIR']?.trim() || path.join(process.cwd(), 'data'));
const PROJECTS_ROOT = path.resolve(DATA_ROOT, 'projects');
const SETTINGS_DIR = path.resolve(DATA_ROOT, 'settings');
const SETTINGS_FILE = path.resolve(DATA_ROOT, 'settings.json');
const PROJECT_CACHE_DIR = '.prism-cache';
const LEGACY_CACHE_DIR = '.orvia-cache';
const PROJECT_FULL_CACHE_REL = `${PROJECT_CACHE_DIR}/project.full.json`;
const PROJECT_BACKUP_CACHE_REL = `${PROJECT_CACHE_DIR}/project.backup.json`;
const LEGACY_FULL_CACHE_REL = `${LEGACY_CACHE_DIR}/project.full.json`;
const INTERNAL_MANIFEST_REL = `${PROJECT_CACHE_DIR}/manifest.json`;
const MANIFEST_FILE_NAME = 'Projeto.prism';
const LEGACY_MANIFEST_FILE_NAME = 'Projeto.orvia';

const LEGACY_SCAFFOLD_REMOVED = true;
void LEGACY_SCAFFOLD_REMOVED;

const PROTECTED_ROOT_FILES = new Set([MANIFEST_FILE_NAME, LEGACY_MANIFEST_FILE_NAME]);

// Legacy lowercase aliases from older virtual storage — never duplicate them alongside canonical folders.
const LEGACY_FOLDER_MAP: Record<string, string> = {
  cenas: 'Scenes',
  modelos: 'Models',
  sprites: 'Sprites',
  blueprints: 'Blueprints',
  texturas: 'Textures',
  audio: 'Audio',
  scripts: 'Blueprints',
};
const LEGACY_FOLDER_ALIASES = new Set(Object.keys(LEGACY_FOLDER_MAP));

function isLegacyAliasPath(relPath: string): boolean {
  const first = relPath.replace(/\\/g, '/').split('/').filter(Boolean)[0]?.toLowerCase() ?? '';
  return LEGACY_FOLDER_ALIASES.has(first);
}

function mergeDirContents(srcDir: string, dstDir: string): void {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const item of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.resolve(srcDir, item.name);
    const dst = path.resolve(dstDir, item.name);
    if (item.isDirectory()) {
      mergeDirContents(src, dst);
      try { fs.rmdirSync(src); } catch { /* ignore */ }
    } else if (!fs.existsSync(dst)) {
      fs.renameSync(src, dst);
    } else {
      // Destination already exists; remove redundant duplicate source file
      try { fs.unlinkSync(src); } catch { /* ignore */ }
    }
  }
}

function pruneEmptyLegacyFolders(projectDir: string): void {
  if (!fs.existsSync(projectDir)) return;
  for (const d of fs.readdirSync(projectDir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const canonical = LEGACY_FOLDER_MAP[d.name];
    // Only consolidate exact lowercase legacy alias directories
    if (!canonical || canonical === d.name) continue;
    const full = path.resolve(projectDir, d.name);
    const dst = path.resolve(projectDir, canonical);
    if (!full.startsWith(projectDir + path.sep) || !dst.startsWith(projectDir + path.sep)) continue;
    try {
      const items = fs.readdirSync(full);
      if (items.length === 0) {
        fs.rmdirSync(full);
      } else if (fs.existsSync(dst)) {
        mergeDirContents(full, dst);
        try { fs.rmdirSync(full); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }
}

function stripLargeDataUrls(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v === 'string' && v.startsWith('data:') && v.length > 2048) {
      out[k] = '[stored-in-project-cache]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = stripLargeDataUrls(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function isValidCsrfOrigin(req: Request): boolean {
  const reqWith = req.headers['x-requested-with'];
  if (reqWith === 'Prism' || reqWith === 'Orvia') return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const forwardedHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim();
    if (!forwardedHost) return false;
    return parsed.host.toLowerCase() === forwardedHost.toLowerCase();
  } catch {
    return false;
  }
}

function isValidProjectId(raw: string): boolean {
  return /^[a-zA-Z0-9_-]{3,80}$/.test(raw);
}

function isValidUserId(raw: string): boolean {
  return /^usr_[a-zA-Z0-9_-]{4,64}$/.test(raw);
}

function requireAuth(req: Request, res: Response): PublicUser | null {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Autenticação necessária. Entre na sua conta para acessar seus projetos.' });
    return null;
  }
  return user;
}

function getUserSettingsFile(userId: string): string {
  if (!isValidUserId(userId)) {
    throw new Error('Identificador de usuário inválido.');
  }
  const target = path.resolve(SETTINGS_DIR, `${userId}.json`);
  if (!target.startsWith(SETTINGS_DIR + path.sep)) {
    throw new Error('Caminho de configurações inválido.');
  }
  return target;
}

function resolveAuthorizedProject(
  req: Request,
  res: Response,
  rawProjectId: string,
  options?: { allowCreate?: boolean },
): { user: PublicUser; projectId: string; projectDir: string } | null {
  const user = requireAuth(req, res);
  if (!user) return null;
  const projectId = String(rawProjectId ?? '');
  let projectDir: string;
  try {
    projectDir = getProjectDir(projectId);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Identificador de projeto inválido.' });
    return null;
  }
  if (fs.existsSync(projectDir)) {
    const manifest = readManifestFromDir(projectDir);
    if (manifest?.ownerId) {
      if (manifest.ownerId !== user.id) {
        res.status(403).json({ error: 'Acesso negado: este projeto pertence a outra conta.' });
        return null;
      }
    } else if (!options?.allowCreate || manifest !== null) {
      res.status(403).json({ error: 'Acesso negado: projeto sem vínculo com a conta autenticada.' });
      return null;
    }
  } else if (!options?.allowCreate) {
    return { user, projectId, projectDir };
  }
  return { user, projectId, projectDir };
}

function getProjectDir(projectId: string): string {
  if (!isValidProjectId(projectId)) {
    throw new Error('Identificador de projeto inválido.');
  }
  const dir = path.resolve(PROJECTS_ROOT, projectId);
  if (!dir.startsWith(PROJECTS_ROOT + path.sep)) {
    throw new Error('Caminho de projeto fora do armazenamento permitido.');
  }
  return dir;
}

function toPosixRelative(projectDir: string, absolutePath: string): string {
  return path.relative(projectDir, absolutePath).split(path.sep).join('/');
}

function sanitizeSegment(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/^\.+$/, '_')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Nome de arquivo ou pasta inválido.');
  }
  if (cleaned.length > 120) {
    throw new Error('Nome muito longo (máximo de 120 caracteres).');
  }
  return cleaned;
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

function resolveInsideProject(projectDir: string, relPath: string, allowRoot = false): string {
  if (typeof relPath !== 'string') throw new Error('Caminho inválido.');
  if (relPath.includes('\0')) throw new Error('Caminho inválido.');
  const normalizedInput = relPath.replace(/\\/g, '/').replace(/^res:\/\//i, '').replace(/^\/+/, '').trim();
  if (!normalizedInput) {
    if (allowRoot) return projectDir;
    throw new Error('Caminho não informado.');
  }
  const segments = normalizedInput.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      throw new Error('Navegação fora da pasta do projeto não permitida.');
    }
  }
  const resolved = path.resolve(projectDir, ...segments);
  if (resolved !== projectDir && !resolved.startsWith(projectDir + path.sep)) {
    throw new Error('Caminho fora do diretório do projeto.');
  }
  return resolved;
}

function isBlockedSystemSegment(seg: string): boolean {
  const lower = seg.trim().toLowerCase();
  return (
    lower === PROJECT_CACHE_DIR ||
    lower === LEGACY_CACHE_DIR ||
    lower === 'projeto.prism' ||
    lower === 'projeto.orvia'
  );
}

function isProtectedPath(projectDir: string, target: string): boolean {
  if (target === projectDir) return true;
  const rel = toPosixRelative(projectDir, target);
  const segments = rel.split('/').filter(Boolean);
  return segments.some(isBlockedSystemSegment);
}

function writeFileAtomic(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.resolve(dir, `.${path.basename(targetPath)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o644 });
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    throw err;
  }
}

function writeBinaryAtomic(targetPath: string, buf: Buffer): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.resolve(dir, `.${path.basename(targetPath)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmpPath, buf, { mode: 0o644 });
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    throw err;
  }
}

function ensureFileWritten(targetPath: string, content: string): void {
  writeFileAtomic(targetPath, content);
}

function writeBinaryDataUrl(targetPath: string, dataUrl: string): boolean {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return false;
  try {
    const buf = Buffer.from(match[2], 'base64');
    writeBinaryAtomic(targetPath, buf);
    return true;
  } catch {
    return false;
  }
}

function readCachedImageDataUrl(projectDir: string, kind: 'cover' | 'icon'): string | undefined {
  const candidates = kind === 'cover'
    ? [
        { rel: `${PROJECT_CACHE_DIR}/cover.png`, mime: 'image/png' },
        { rel: `${PROJECT_CACHE_DIR}/cover.jpg`, mime: 'image/jpeg' },
        { rel: `${LEGACY_CACHE_DIR}/cover.png`, mime: 'image/png' },
        { rel: `${LEGACY_CACHE_DIR}/cover.jpg`, mime: 'image/jpeg' },
      ]
    : [
        { rel: `${PROJECT_CACHE_DIR}/icon.png`, mime: 'image/png' },
        { rel: `${LEGACY_CACHE_DIR}/icon.png`, mime: 'image/png' },
      ];
  let best: { dataUrl: string; mtimeMs: number } | undefined;
  for (const c of candidates) {
    const full = resolveInsideProject(projectDir, c.rel);
    if (!fs.existsSync(full)) continue;
    try {
      const stat = fs.statSync(full);
      if (!best || stat.mtimeMs > best.mtimeMs) {
        const buf = fs.readFileSync(full);
        best = { dataUrl: `data:${c.mime};base64,${buf.toString('base64')}`, mtimeMs: stat.mtimeMs };
      }
    } catch { /* ignore unreadable cache */ }
  }
  return best?.dataUrl;
}

function findManifestPath(projectDir: string): string | null {
  const internalPath = resolveInsideProject(projectDir, INTERNAL_MANIFEST_REL);
  if (fs.existsSync(internalPath)) return internalPath;
  const prismPath = resolveInsideProject(projectDir, MANIFEST_FILE_NAME);
  if (fs.existsSync(prismPath)) return prismPath;
  const legacyPath = resolveInsideProject(projectDir, LEGACY_MANIFEST_FILE_NAME);
  if (fs.existsSync(legacyPath)) return legacyPath;
  return null;
}

function findFullCachePath(projectDir: string): string | null {
  const prismPath = resolveInsideProject(projectDir, PROJECT_FULL_CACHE_REL);
  if (fs.existsSync(prismPath)) return prismPath;
  const legacyPath = resolveInsideProject(projectDir, LEGACY_FULL_CACHE_REL);
  if (fs.existsSync(legacyPath)) return legacyPath;
  return null;
}

function relativeDiskPath(projectId: string): string {
  return `data/projects/${projectId}`;
}

function listProjectFolders(projectDir: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      if (isBlockedSystemSegment(d.name)) continue;
      const full = path.resolve(dir, d.name);
      if (!full.startsWith(projectDir + path.sep)) continue;
      try {
        if (fs.lstatSync(full).isSymbolicLink()) continue;
      } catch {
        continue;
      }
      out.push(toPosixRelative(projectDir, full));
      walk(full);
    }
  };
  walk(projectDir);
  out.sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
  return out;
}

function removeRootManifestFiles(projectDir: string): void {
  for (const name of [MANIFEST_FILE_NAME, LEGACY_MANIFEST_FILE_NAME]) {
    const p = resolveInsideProject(projectDir, name);
    if (fs.existsSync(p)) {
      try { fs.unlinkSync(p); } catch { /* ignore */ }
    }
  }
}

function readManifestFromDir(projectDir: string): PrismProjectManifest | null {
  const manifestPath = findManifestPath(projectDir);
  if (!manifestPath || !fs.existsSync(manifestPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PrismProjectManifest;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

function promoteManifestToRoot(projectDir: string): PrismProjectManifest | null {
  const internalPath = resolveInsideProject(projectDir, INTERNAL_MANIFEST_REL);
  const source = readManifestFromDir(projectDir);
  if (!source) {
    removeRootManifestFiles(projectDir);
    return null;
  }
  const normalized: PrismProjectManifest = {
    ...source,
    format: '.prism',
    engine: 'PRISM ENGINE',
    mainScene: typeof source.mainScene === 'string' && source.mainScene.startsWith('res://') && !/Projeto\.(prism|orvia)$/i.test(source.mainScene)
      ? source.mainScene
      : 'res://',
    diskPath: source.diskPath || relativeDiskPath(path.basename(projectDir)),
    folders: listProjectFolders(projectDir),
  };
  if (!fs.existsSync(internalPath)) {
    writeFileAtomic(internalPath, JSON.stringify(normalized, null, 2));
  }
  removeRootManifestFiles(projectDir);
  return normalized;
}

function syncManifestMetadata(projectDir: string, patch?: Partial<PrismProjectManifest>): void {
  try {
    const internalPath = resolveInsideProject(projectDir, INTERNAL_MANIFEST_REL);
    const prev = readManifestFromDir(projectDir);
    if (!prev) {
      removeRootManifestFiles(projectDir);
      return;
    }
    const next: PrismProjectManifest = {
      ...prev,
      ...patch,
      format: '.prism',
      engine: 'PRISM ENGINE',
      mainScene: typeof prev.mainScene === 'string' && prev.mainScene.startsWith('res://') && !/Projeto\.(prism|orvia)$/i.test(prev.mainScene)
        ? prev.mainScene
        : 'res://',
      diskPath: relativeDiskPath(path.basename(projectDir)),
      folders: listProjectFolders(projectDir),
      updatedAt: Date.now(),
    };
    writeFileAtomic(internalPath, JSON.stringify(next, null, 2));
    removeRootManifestFiles(projectDir);
  } catch { /* ignore */ }
}

function touchManifestUpdatedAt(projectDir: string): void {
  syncManifestMetadata(projectDir);
}

function writeSnapshotWithBackup(projectDir: string, serialized: string): void {
  const fullPath = resolveInsideProject(projectDir, PROJECT_FULL_CACHE_REL);
  const backupPath = resolveInsideProject(projectDir, PROJECT_BACKUP_CACHE_REL);
  if (fs.existsSync(fullPath)) {
    try {
      const prev = fs.readFileSync(fullPath, 'utf8');
      if (prev.trim().startsWith('{')) {
        JSON.parse(prev);
        writeFileAtomic(backupPath, prev);
      }
    } catch { /* keep previous valid backup intact */ }
  }
  writeFileAtomic(fullPath, serialized);
  if (!fs.existsSync(backupPath)) {
    writeFileAtomic(backupPath, serialized);
  }
}

function reconstructProjectFromDisk(
  projectDir: string,
  projectId: string,
  manifest: PrismProjectManifest,
): Record<string, unknown> {
  const now = manifest.updatedAt || Date.now();
  const mode: '2d' | '3d' = manifest.engineMode === '2d' ? '2d' : '3d';
  const materials: Array<Record<string, unknown>> = [];
  const blueprints: Array<Record<string, unknown>> = [];
  const collections: Array<Record<string, unknown>> = [];
  const objects: Array<Record<string, unknown>> = [];
  const prismScripts: Array<Record<string, unknown>> = [];

  const scanAssets = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (isBlockedSystemSegment(d.name)) continue;
      const full = path.resolve(dir, d.name);
      if (!full.startsWith(projectDir + path.sep)) continue;
      try {
        if (fs.lstatSync(full).isSymbolicLink()) continue;
      } catch {
        continue;
      }
      if (d.isDirectory()) {
        scanAssets(full);
        continue;
      }
      if (!d.isFile()) continue;
      const ext = path.extname(d.name).toLowerCase();
      const rel = toPosixRelative(projectDir, full);
      if (ext === '.ps') {
        try {
          const stat = fs.statSync(full);
          if (stat.size <= 512 * 1024) {
            prismScripts.push({
              id: `ps_${sanitizeSlug(rel)}`,
              name: d.name.replace(/\.ps$/i, ''),
              filePath: rel,
              source: fs.readFileSync(full, 'utf8'),
              enabled: true,
              updatedAt: stat.mtimeMs,
            });
          }
        } catch { /* ignore unreadable script */ }
      } else if (ext === '.pscene' || ext === '.pmat' || ext === '.pbp') {
        try {
          const raw = fs.readFileSync(full, 'utf8');
          if (raw.length > 4 * 1024 * 1024) continue;
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (ext === '.pscene') {
            const colId = typeof parsed.id === 'string' ? parsed.id : `col_${sanitizeSlug(d.name)}`;
            collections.push({
              id: colId,
              name: typeof parsed.name === 'string' ? parsed.name : d.name.replace(/\.pscene$/i, ''),
              visible: parsed.visible !== false,
              locked: Boolean(parsed.locked),
              color: typeof parsed.color === 'string' ? parsed.color : (mode === '2d' ? '#35d6c8' : '#8b7cff'),
            });
            if (Array.isArray(parsed.objects)) {
              for (const o of parsed.objects) {
                if (o && typeof o === 'object') {
                  objects.push({ ...(o as Record<string, unknown>), collectionId: colId });
                }
              }
            }
          } else if (ext === '.pmat' && typeof parsed.id === 'string') {
            materials.push(parsed);
          } else if (ext === '.pbp' && typeof parsed.id === 'string') {
            blueprints.push(parsed);
          }
        } catch { /* ignore malformed asset */ }
      }
    }
  };
  scanAssets(projectDir);

  if (collections.length === 0) {
    collections.push({
      id: 'col_default',
      name: 'Cena',
      visible: true,
      color: mode === '2d' ? '#35d6c8' : '#8b7cff',
    });
  }

  return {
    id: projectId,
    name: manifest.name || projectId,
    engineMode: mode,
    createdAt: manifest.createdAt || now,
    updatedAt: now,
    objects,
    collections,
    materials,
    textures: [],
    actions: [{ id: 'act_default', name: 'Ação 1', tracks: [], frameStart: 0, frameEnd: 120, loop: true }],
    activeActionId: 'act_default',
    activeCameraId: null,
    environment: manifest.environment ?? undefined,
    physics: manifest.physics ?? undefined,
    render: manifest.render ?? undefined,
    audioClips: [],
    dialogues: [],
    blueprints,
    prismScripts,
    vcs: manifest.vcs === 'none' ? 'none' : 'git',
    projectPath: manifest.diskPath || relativeDiskPath(projectId),
    projectFolders: listProjectFolders(projectDir),
    emptyRoot: true,
  };
}

function loadProjectSnapshotWithRecovery(
  projectDir: string,
  projectId: string,
): {
  project: Record<string, unknown>;
  manifest: PrismProjectManifest | null;
  recovered: boolean;
  recoverySource: 'primary' | 'backup' | 'manifest';
} | null {
  const manifest = promoteManifestToRoot(projectDir);
  const candidates: Array<{ rel: string; source: 'primary' | 'backup' }> = [
    { rel: PROJECT_FULL_CACHE_REL, source: 'primary' },
    { rel: PROJECT_BACKUP_CACHE_REL, source: 'backup' },
    { rel: LEGACY_FULL_CACHE_REL, source: 'backup' },
  ];

  for (const c of candidates) {
    const full = resolveInsideProject(projectDir, c.rel);
    if (!fs.existsSync(full)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object') continue;
      if (c.source === 'backup') {
        writeFileAtomic(resolveInsideProject(projectDir, PROJECT_FULL_CACHE_REL), JSON.stringify(parsed));
      }
      return {
        project: { ...parsed, id: projectId },
        manifest,
        recovered: c.source !== 'primary',
        recoverySource: c.source,
      };
    } catch {
      // Try next valid recovery candidate
    }
  }

  if (manifest) {
    const rebuilt = reconstructProjectFromDisk(projectDir, projectId, manifest);
    writeSnapshotWithBackup(projectDir, JSON.stringify(rebuilt));
    return {
      project: rebuilt,
      manifest,
      recovered: true,
      recoverySource: 'manifest',
    };
  }

  return null;
}

function scanTree(projectDir: string, currentDir: string): PrismFsEntry[] {
  if (!fs.existsSync(currentDir)) return [];
  const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
  const entries: PrismFsEntry[] = [];
  const seenFolders = new Map<string, PrismFsEntry>();
  const seenFiles = new Set<string>();

  for (const d of dirents) {
    if (isBlockedSystemSegment(d.name)) continue;
    const full = path.resolve(currentDir, d.name);
    if (!full.startsWith(projectDir + path.sep)) continue;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(full);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    const rel = toPosixRelative(projectDir, full);
    if (d.isDirectory()) {
      const key = d.name.toLowerCase();
      const children = scanTree(projectDir, full);
      const existing = seenFolders.get(key);
      if (existing) {
        // Merge duplicate case-variant folder children without duplicating rows
        const existingChildPaths = new Set((existing.children ?? []).map((c) => `${c.kind}:${c.name.toLowerCase()}`));
        for (const ch of children) {
          const ck = `${ch.kind}:${ch.name.toLowerCase()}`;
          if (!existingChildPaths.has(ck)) {
            existing.children = [...(existing.children ?? []), ch];
            existingChildPaths.add(ck);
          }
        }
        continue;
      }
      const folderEntry: PrismFsEntry = {
        name: d.name,
        path: rel,
        kind: 'folder',
        size: 0,
        mtimeMs: stat.mtimeMs,
        ext: '',
        protected: false,
        children,
      };
      seenFolders.set(key, folderEntry);
      entries.push(folderEntry);
    } else if (d.isFile()) {
      const fk = d.name.toLowerCase();
      if (seenFiles.has(fk)) continue;
      seenFiles.add(fk);
      entries.push({
        name: d.name,
        path: rel,
        kind: 'file',
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        ext: path.extname(d.name).toLowerCase(),
        protected: PROTECTED_ROOT_FILES.has(rel),
      });
    }
  }

  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    if (a.name === MANIFEST_FILE_NAME || a.name === LEGACY_MANIFEST_FILE_NAME) return -1;
    if (b.name === MANIFEST_FILE_NAME || b.name === LEGACY_MANIFEST_FILE_NAME) return 1;
    return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
  });
  return entries;
}

function materializeProject(
  projectDir: string,
  project: Record<string, unknown>,
  options: { thumbnail?: string; icon?: string; ownerId?: string | null },
): PrismProjectManifest {
  const projectId = String(project.id);
  const engineMode: '2d' | '3d' = project.engineMode === '2d' ? '2d' : '3d';
  const preserveOriginal = Boolean(project.preserveOriginalFolders);

  // Always create the real project root directory on disk.
  // Never auto-generate synthetic subfolders (Scenes, Models, Textures, etc.) —
  // folders are created strictly when requested by the user or imported from a package.
  fs.mkdirSync(projectDir, { recursive: true });

  const customFolders = Array.isArray(project.projectFolders) ? project.projectFolders : [];
  for (const f of customFolders) {
    if (typeof f === 'string' && f.trim()) {
      if (!preserveOriginal && isLegacyAliasPath(f)) continue;
      try {
        const cleanParts = f.replace(/\\/g, '/').split('/').filter(Boolean).map(sanitizeSegment);
        if (cleanParts.length) {
          fs.mkdirSync(resolveInsideProject(projectDir, cleanParts.join('/')), { recursive: true });
        }
      } catch { /* skip invalid folder names */ }
    }
  }

  const objects = Array.isArray(project.objects) ? project.objects as Array<Record<string, unknown>> : [];
  const prismScripts = Array.isArray(project.prismScripts) ? project.prismScripts as Array<Record<string, unknown>> : [];

  // Cache full authoritative project snapshot (with rolling backup) + cover/icon inside .prism-cache
  const updatedAt = typeof project.updatedAt === 'number' && Number.isFinite(project.updatedAt)
    ? project.updatedAt
    : Date.now();
  const fullProjectSnapshot = { ...project, updatedAt, emptyRoot: true };
  writeSnapshotWithBackup(projectDir, JSON.stringify(fullProjectSnapshot));

  if (typeof options.thumbnail === 'string' && options.thumbnail.startsWith('data:image/')) {
    const ext = options.thumbnail.startsWith('data:image/png') ? 'png' : 'jpg';
    const other = ext === 'png' ? 'jpg' : 'png';
    const otherPath = resolveInsideProject(projectDir, `${PROJECT_CACHE_DIR}/cover.${other}`);
    if (fs.existsSync(otherPath)) {
      try { fs.unlinkSync(otherPath); } catch { /* ignore */ }
    }
    writeBinaryDataUrl(resolveInsideProject(projectDir, `${PROJECT_CACHE_DIR}/cover.${ext}`), options.thumbnail);
  }
  if (typeof options.icon === 'string' && options.icon.startsWith('data:image/')) {
    writeBinaryDataUrl(resolveInsideProject(projectDir, `${PROJECT_CACHE_DIR}/icon.png`), options.icon);
  }

  // Sync only user-placed .ps scripts that carry an explicit filePath inside the project root
  const allScriptsToSync: Array<Record<string, unknown>> = [...prismScripts];
  for (const obj of objects) {
    if (Array.isArray(obj.prismScripts)) {
      allScriptsToSync.push(...(obj.prismScripts as Array<Record<string, unknown>>));
    }
  }
  for (const sc of allScriptsToSync) {
    const relRaw = typeof sc.filePath === 'string' ? sc.filePath.trim() : '';
    if (!relRaw) continue;
    try {
      const target = resolveInsideProject(projectDir, relRaw);
      if (!fs.existsSync(target) && typeof sc.source === 'string') {
        ensureFileWritten(target, sc.source);
      }
    } catch { /* skip invalid script path */ }
  }

  // Preserve ownerId & createdAt if a manifest already exists
  const internalManifestPath = resolveInsideProject(projectDir, INTERNAL_MANIFEST_REL);
  const prevManifest = readManifestFromDir(projectDir);
  const existingOwner = prevManifest?.ownerId ?? options.ownerId ?? null;
  const createdAt = typeof project.createdAt === 'number'
    ? project.createdAt
    : (prevManifest?.createdAt ?? updatedAt);

  const persistedFolders = listProjectFolders(projectDir);

  const manifest: PrismProjectManifest = {
    format: '.prism',
    version: 1,
    engine: 'PRISM ENGINE',
    id: projectId,
    name: String(project.name ?? prevManifest?.name ?? 'Novo Projeto'),
    engineMode,
    mainScene: typeof prevManifest?.mainScene === 'string' && prevManifest.mainScene.startsWith('res://') && !/Projeto\.(prism|orvia)$/i.test(prevManifest.mainScene)
      ? prevManifest.mainScene
      : 'res://',
    diskPath: relativeDiskPath(projectId),
    vcs: project.vcs === 'none' ? 'none' : 'git',
    createdAt,
    updatedAt,
    ownerId: existingOwner,
    objectCount: objects.length,
    render: stripLargeDataUrls(project.render),
    environment: stripLargeDataUrls(project.environment),
    physics: stripLargeDataUrls(project.physics),
    folders: persistedFolders,
    emptyRoot: true,
  };

  // Store internal manifest solely inside .prism-cache and remove Projeto.prism from the visible filesystem.
  ensureFileWritten(internalManifestPath, JSON.stringify(manifest, null, 2));
  removeRootManifestFiles(projectDir);
  return manifest;
}

// ---------------------------------------------------------------------------
// Real-time filesystem watcher hub (SSE /api/projects/:id/watch)
// ---------------------------------------------------------------------------

interface ProjectWatchChannel {
  projectDir: string;
  clients: Set<Response>;
  watcher: fs.FSWatcher | null;
  pollTimer: ReturnType<typeof setInterval> | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  lastSignature: string;
}

const MAX_WATCH_CLIENTS_PER_PROJECT = 16;
const watchChannels = new Map<string, ProjectWatchChannel>();

function computeTreeSignature(entries: PrismFsEntry[]): string {
  const parts: string[] = [];
  const walk = (list: PrismFsEntry[]) => {
    for (const e of list) {
      parts.push(`${e.kind}:${e.path}:${e.size}:${Math.floor(e.mtimeMs)}`);
      if (e.children?.length) walk(e.children);
    }
  };
  walk(entries);
  return parts.join('|');
}

function sendSse(res: Response, event: string, data: unknown): void {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // Client closed stream
  }
}

function broadcastProjectTree(projectId: string, projectDir: string, changedPath?: string): PrismFsEntry[] {
  const entries = fs.existsSync(projectDir) ? scanTree(projectDir, projectDir) : [];
  const manifest = fs.existsSync(projectDir) ? readManifestFromDir(projectDir) : null;
  const ch = watchChannels.get(projectId);
  if (ch && ch.clients.size > 0) {
    ch.lastSignature = computeTreeSignature(entries);
    const payload = {
      type: 'tree',
      projectId,
      entries,
      manifest,
      changedPath: changedPath || undefined,
      ts: Date.now(),
    };
    for (const client of ch.clients) {
      sendSse(client, 'tree', payload);
    }
  }
  return entries;
}

function scheduleWatcherBroadcast(projectId: string, ch: ProjectWatchChannel, changedPath?: string): void {
  if (ch.debounceTimer) clearTimeout(ch.debounceTimer);
  ch.debounceTimer = setTimeout(() => {
    ch.debounceTimer = null;
    if (ch.clients.size === 0) return;
    if (!fs.existsSync(ch.projectDir)) {
      for (const client of ch.clients) {
        sendSse(client, 'deleted', { projectId, ts: Date.now() });
      }
      return;
    }
    const entries = scanTree(ch.projectDir, ch.projectDir);
    const sig = computeTreeSignature(entries);
    if (sig === ch.lastSignature) return;
    ch.lastSignature = sig;
    const manifest = readManifestFromDir(ch.projectDir);
    const payload = {
      type: 'tree',
      projectId,
      entries,
      manifest,
      changedPath: changedPath || undefined,
      ts: Date.now(),
    };
    for (const client of ch.clients) {
      sendSse(client, 'tree', payload);
    }
  }, 140);
}

function isIgnoredWatchFilename(raw?: string | Buffer | null): boolean {
  if (!raw) return false;
  const normalized = String(raw).replace(/\\/g, '/');
  if (normalized.split('/').some(isBlockedSystemSegment)) return true;
  const base = normalized.split('/').pop() ?? '';
  if (base.startsWith('.') && base.endsWith('.tmp')) return true;
  return false;
}

function attachWatchClient(projectId: string, projectDir: string, res: Response): () => void {
  let ch = watchChannels.get(projectId);
  if (!ch) {
    const initialEntries = fs.existsSync(projectDir) ? scanTree(projectDir, projectDir) : [];
    ch = {
      projectDir,
      clients: new Set(),
      watcher: null,
      pollTimer: null,
      debounceTimer: null,
      lastSignature: computeTreeSignature(initialEntries),
    };
    if (fs.existsSync(projectDir)) {
      try {
        ch.watcher = fs.watch(projectDir, { recursive: true }, (_eventType, filename) => {
          if (isIgnoredWatchFilename(filename)) return;
          scheduleWatcherBroadcast(projectId, ch!, filename ? String(filename).replace(/\\/g, '/') : undefined);
        });
        ch.watcher.on('error', () => {
          try { ch!.watcher?.close(); } catch { /* ignore */ }
          ch!.watcher = null;
        });
      } catch {
        ch.watcher = null;
      }
    }
    // Lightweight safety poll for environments where recursive fs.watch misses nested changes
    ch.pollTimer = setInterval(() => {
      if (ch!.clients.size === 0) return;
      scheduleWatcherBroadcast(projectId, ch!);
    }, ch.watcher ? 4000 : 1500);
    watchChannels.set(projectId, ch);
  }

  ch.clients.add(res);
  return () => {
    const active = watchChannels.get(projectId);
    if (!active) return;
    active.clients.delete(res);
    if (active.clients.size === 0) {
      if (active.debounceTimer) clearTimeout(active.debounceTimer);
      if (active.pollTimer) clearInterval(active.pollTimer);
      try { active.watcher?.close(); } catch { /* ignore */ }
      watchChannels.delete(projectId);
    }
  };
}

function disposeProjectWatcher(projectId: string): void {
  const ch = watchChannels.get(projectId);
  if (!ch) return;
  if (ch.debounceTimer) clearTimeout(ch.debounceTimer);
  if (ch.pollTimer) clearInterval(ch.pollTimer);
  try { ch.watcher?.close(); } catch { /* ignore */ }
  for (const client of ch.clients) {
    sendSse(client, 'deleted', { projectId, ts: Date.now() });
    try { client.end(); } catch { /* ignore */ }
  }
  watchChannels.delete(projectId);
}

export function createProjectsFsRouter(): Router {
  const router = express.Router();
  router.use(express.json({ limit: '512mb' }));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // List real .prism projects owned by the authenticated account
  router.get('/', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    try {
      if (!fs.existsSync(PROJECTS_ROOT)) {
        res.json({ projects: [] });
        return;
      }
      const list: PrismProjectListItem[] = [];
      for (const entry of fs.readdirSync(PROJECTS_ROOT, { withFileTypes: true })) {
        if (!entry.isDirectory() || !isValidProjectId(entry.name)) continue;
        const projectDir = path.resolve(PROJECTS_ROOT, entry.name);
        if (!projectDir.startsWith(PROJECTS_ROOT + path.sep)) continue;
        const manifest = promoteManifestToRoot(projectDir);
        if (!manifest || manifest.ownerId !== user.id) continue;
        list.push({
          ...manifest,
          id: entry.name,
          format: '.prism',
          engine: 'PRISM ENGINE',
          diskPath: relativeDiskPath(entry.name),
          folders: listProjectFolders(projectDir),
          thumbnail: readCachedImageDataUrl(projectDir, 'cover'),
          icon: readCachedImageDataUrl(projectDir, 'icon'),
        });
      }
      list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      res.json({ projects: list });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao listar projetos.' });
    }
  });

  // Scan & recover all real project folders owned by the authenticated account
  router.post('/recover', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireAuth(req, res);
    if (!user) return;
    try {
      fs.mkdirSync(PROJECTS_ROOT, { recursive: true });
      const list: PrismProjectListItem[] = [];
      let totalScanned = 0;
      let recoveredCount = 0;
      for (const entry of fs.readdirSync(PROJECTS_ROOT, { withFileTypes: true })) {
        if (!entry.isDirectory() || !isValidProjectId(entry.name)) continue;
        const projectDir = path.resolve(PROJECTS_ROOT, entry.name);
        if (!projectDir.startsWith(PROJECTS_ROOT + path.sep)) continue;
        const existingManifest = readManifestFromDir(projectDir);
        if (!existingManifest || existingManifest.ownerId !== user.id) continue;
        totalScanned += 1;
        const loaded = loadProjectSnapshotWithRecovery(projectDir, entry.name);
        if (!loaded) continue;
        if (loaded.recovered) recoveredCount += 1;
        const manifest = loaded.manifest ?? promoteManifestToRoot(projectDir);
        if (!manifest || manifest.ownerId !== user.id) continue;
        list.push({
          ...manifest,
          id: entry.name,
          format: '.prism',
          engine: 'PRISM ENGINE',
          diskPath: relativeDiskPath(entry.name),
          folders: listProjectFolders(projectDir),
          recovered: loaded.recovered,
          thumbnail: readCachedImageDataUrl(projectDir, 'cover'),
          icon: readCachedImageDataUrl(projectDir, 'icon'),
        });
      }
      list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      res.json({ projects: list, totalScanned, recoveredCount });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao recuperar projetos do disco.' });
    }
  });

  // Real-time SSE file watcher stream for a project directory
  router.get('/:id/watch', (req: Request, res: Response) => {
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectId, projectDir } = auth;
      const existingChannel = watchChannels.get(projectId);
      if (existingChannel && existingChannel.clients.size >= MAX_WATCH_CLIENTS_PER_PROJECT) {
        res.status(429).json({ error: 'Limite de conexões de monitoramento atingido para este projeto.' });
        return;
      }
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const detach = attachWatchClient(projectId, projectDir, res);
      const exists = fs.existsSync(projectDir);
      const entries = exists ? scanTree(projectDir, projectDir) : [];
      const manifest = exists ? readManifestFromDir(projectDir) : null;
      sendSse(res, 'tree', {
        type: 'tree',
        projectId,
        exists,
        entries,
        manifest,
        ts: Date.now(),
      });

      const heartbeat = setInterval(() => {
        try { res.write(': keepalive\n\n'); } catch { /* ignore */ }
      }, 20000);

      req.on('close', () => {
        clearInterval(heartbeat);
        detach();
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao iniciar monitoramento.' });
    }
  });

  // Permanently block direct access to Projeto.prism manifest endpoint
  router.get('/:id/manifest', (_req: Request, res: Response) => {
    res.status(403).json({
      error: 'Projeto.prism está bloqueado permanentemente pelo sistema e não pode ser acessado.',
    });
  });

  // Load full saved project JSON from disk (with automatic backup/manifest recovery)
  router.get('/:id', (req: Request, res: Response) => {
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectId, projectDir } = auth;
      if (!fs.existsSync(projectDir)) {
        res.status(404).json({ error: 'Projeto não encontrado no disco.' });
        return;
      }
      const loaded = loadProjectSnapshotWithRecovery(projectDir, projectId);
      if (!loaded) {
        res.status(404).json({ error: 'Snapshot completo do projeto não encontrado.' });
        return;
      }
      res.json({
        project: loaded.project,
        manifest: loaded.manifest,
        recovered: loaded.recovered,
        recoverySource: loaded.recoverySource,
        thumbnail: readCachedImageDataUrl(projectDir, 'cover'),
        icon: readCachedImageDataUrl(projectDir, 'icon'),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao carregar projeto do disco.' });
    }
  });

  // Synchronize real project folder + root Projeto.prism + atomic backup snapshot on disk
  router.post('/:id/sync', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''), { allowCreate: true });
    if (!auth) return;
    try {
      const { user, projectId, projectDir } = auth;
      const body = req.body as { project?: Record<string, unknown>; thumbnail?: string; icon?: string };
      if (!body?.project || typeof body.project !== 'object') {
        res.status(400).json({ error: 'Dados do projeto não fornecidos.' });
        return;
      }
      const manifest = materializeProject(
        projectDir,
        { ...body.project, id: projectId },
        { thumbnail: body.thumbnail, icon: body.icon, ownerId: user.id },
      );
      const entries = broadcastProjectTree(projectId, projectDir, MANIFEST_FILE_NAME);
      res.json({ manifest, entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao sincronizar projeto.' });
    }
  });

  // Return real recursive directory tree from disk
  router.get('/:id/tree', (req: Request, res: Response) => {
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectId, projectDir } = auth;
      if (!fs.existsSync(projectDir)) {
        res.json({ exists: false, projectId, entries: [] });
        return;
      }
      const manifest = promoteManifestToRoot(projectDir);
      const entries = scanTree(projectDir, projectDir);
      res.json({ exists: true, projectId, manifest, entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao ler estrutura do projeto.' });
    }
  });

  // Create real directory on disk
  router.post('/:id/mkdir', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectDir } = auth;
      const rawPath = String(req.body?.path ?? '').trim();
      const target = resolveInsideProject(projectDir, rawPath);
      if (isProtectedPath(projectDir, target)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado permanentemente pelo sistema e não pode ser acessado.' });
        return;
      }
      const parentDir = path.dirname(target);
      const baseLower = path.basename(target).toLowerCase();
      if (fs.existsSync(parentDir)) {
        const collision = fs.readdirSync(parentDir).find((n) => n.toLowerCase() === baseLower);
        if (collision) {
          res.status(409).json({ error: 'Já existe um arquivo ou pasta com esse nome.' });
          return;
        }
      }
      if (fs.existsSync(target)) {
        res.status(409).json({ error: 'Já existe um arquivo ou pasta com esse nome.' });
        return;
      }
      fs.mkdirSync(target, { recursive: true });
      const projectId = String(req.params.id ?? '');
      const rel = toPosixRelative(projectDir, target);
      syncManifestMetadata(projectDir);
      const entries = broadcastProjectTree(projectId, projectDir, rel);
      res.status(201).json({ path: rel, entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao criar pasta.' });
    }
  });

  // Upload real image binary file into project Textures/, Sprites/, or selected folder
  router.post('/:id/upload-image', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectDir } = auth;
      const rawName = String(req.body?.name ?? '').trim();
      const dataUrl = String(req.body?.dataUrl ?? '');
      const folder = String(req.body?.folder ?? '').trim();
      const match = /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,(.+)$/i.exec(dataUrl);
      if (!match) {
        res.status(400).json({ error: 'Formato de imagem inválido (use PNG, JPG, WebP, GIF ou SVG).' });
        return;
      }
      const mimeSubtype = match[1].toLowerCase();
      const fallbackExt = mimeSubtype === 'jpeg' ? 'jpg' : mimeSubtype === 'svg+xml' ? 'svg' : mimeSubtype;
      const safeName = sanitizeSegment(rawName || `imagem.${fallbackExt}`);
      const hasValidExt = /\.(png|jpe?g|webp|gif|svg)$/i.test(safeName);
      const finalFileName = hasValidExt ? safeName : `${safeName}.${fallbackExt}`;
      const folderDir = resolveInsideProject(projectDir, folder, true);
      const target = path.resolve(folderDir, finalFileName);
      if (!target.startsWith(projectDir + path.sep)) {
        res.status(400).json({ error: 'Destino fora do projeto.' });
        return;
      }
      if (isProtectedPath(projectDir, target)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado permanentemente pelo sistema e não pode ser acessado.' });
        return;
      }
      fs.mkdirSync(folderDir, { recursive: true });
      const buf = Buffer.from(match[2], 'base64');
      fs.writeFileSync(target, buf, { mode: 0o644 });
      const projectId = String(req.params.id ?? '');
      const rel = toPosixRelative(projectDir, target);
      syncManifestMetadata(projectDir);
      const entries = broadcastProjectTree(projectId, projectDir, rel);
      res.status(201).json({
        path: rel,
        entries,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao salvar imagem no projeto.' });
    }
  });

  // Upload any binary asset (3D models, audio, images, fonts) preserving exact path
  router.post('/:id/upload-binary', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectDir } = auth;
      const rawPath = String(req.body?.path ?? '').trim();
      const dataUrl = String(req.body?.dataUrl ?? '');
      if (!rawPath) {
        res.status(400).json({ error: 'Caminho de destino obrigatório.' });
        return;
      }
      const target = resolveInsideProject(projectDir, rawPath);
      if (isProtectedPath(projectDir, target)) {
        res.status(403).json({ error: 'Este caminho está protegido pelo sistema.' });
        return;
      }
      const comma = dataUrl.indexOf(',');
      const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
      const buf = Buffer.from(b64, 'base64');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buf, { mode: 0o644 });
      const projectId = String(req.params.id ?? '');
      const rel = toPosixRelative(projectDir, target);
      syncManifestMetadata(projectDir);
      const entries = broadcastProjectTree(projectId, projectDir, rel);
      res.status(201).json({
        path: rel,
        size: buf.length,
        entries,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao salvar arquivo binário.' });
    }
  });

  // Serve raw binary/asset bytes directly from disk for thumbnails & previews
  router.get('/:id/raw', (req: Request, res: Response) => {
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectDir } = auth;
      const rawPath = String(req.query.path ?? '');
      const target = resolveInsideProject(projectDir, rawPath);
      if (isProtectedPath(projectDir, target)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado permanentemente pelo sistema e não pode ser acessado.' });
        return;
      }
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        res.status(404).end();
        return;
      }
      const ext = path.extname(target).toLowerCase();
      const mimeMap: Record<string, string> = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.tga': 'image/x-tga',
        '.tif': 'image/tiff',
        '.tiff': 'image/tiff',
        '.glb': 'model/gltf-binary',
        '.gltf': 'model/gltf+json',
        '.fbx': 'application/octet-stream',
        '.obj': 'text/plain',
        '.mtl': 'text/plain',
        '.stl': 'model/stl',
        '.dae': 'model/vnd.collada+xml',
        '.ply': 'application/octet-stream',
        '.3mf': 'model/3mf',
        '.bin': 'application/octet-stream',
        '.hdr': 'application/octet-stream',
        '.exr': 'application/octet-stream',
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.ogg': 'audio/ogg',
        '.flac': 'audio/flac',
        '.m4a': 'audio/mp4',
      };
      res.setHeader('Content-Type', mimeMap[ext] ?? 'application/octet-stream');
      res.sendFile(target);
    } catch {
      res.status(400).end();
    }
  });

  // Create real file on disk
  router.post('/:id/file', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectDir } = auth;
      const rawPath = String(req.body?.path ?? '').trim();
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const target = resolveInsideProject(projectDir, rawPath);
      if (isProtectedPath(projectDir, target)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado permanentemente pelo sistema e não pode ser acessado.' });
        return;
      }
      if (fs.existsSync(target)) {
        res.status(409).json({ error: 'Já existe um arquivo com esse nome.' });
        return;
      }
      ensureFileWritten(target, content);
      const projectId = String(req.params.id ?? '');
      const rel = toPosixRelative(projectDir, target);
      syncManifestMetadata(projectDir);
      const entries = broadcastProjectTree(projectId, projectDir, rel);
      res.status(201).json({ path: rel, entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao criar arquivo.' });
    }
  });

  // Read real file contents from disk
  router.get('/:id/file', (req: Request, res: Response) => {
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectDir } = auth;
      const rawPath = String(req.query.path ?? '');
      const target = resolveInsideProject(projectDir, rawPath);
      if (isProtectedPath(projectDir, target)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado pelo sistema e não pode ser aberto ou editado manualmente.' });
        return;
      }
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        res.status(404).json({ error: 'Arquivo não encontrado.' });
        return;
      }
      const stat = fs.statSync(target);
      const ext = path.extname(target).toLowerCase();
      const binaryExts = new Set([
        '.png', '.jpg', '.jpeg', '.webp', '.gif', '.tga', '.tif', '.tiff', '.ktx2', '.dds', '.hdr', '.exr',
        '.glb', '.fbx', '.stl', '.ply', '.3mf', '.bin',
        '.mp3', '.wav', '.ogg', '.flac', '.m4a',
      ]);
      if (binaryExts.has(ext)) {
        res.json({
          path: toPosixRelative(projectDir, target),
          name: path.basename(target),
          ext,
          size: stat.size,
          binary: true,
          content: '',
        });
        return;
      }
      if (stat.size > 2 * 1024 * 1024) {
        res.status(413).json({ error: 'Arquivo grande demais para visualização direta.' });
        return;
      }
      const content = fs.readFileSync(target, 'utf8');
      res.json({
        path: toPosixRelative(projectDir, target),
        name: path.basename(target),
        ext,
        size: stat.size,
        binary: false,
        content,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao ler arquivo.' });
    }
  });

  // Save/update real file contents on disk
  router.put('/:id/file', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectDir } = auth;
      const rawPath = String(req.body?.path ?? '').trim();
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const target = resolveInsideProject(projectDir, rawPath);
      if (isProtectedPath(projectDir, target)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado pelo sistema e não pode ser editado manualmente.' });
        return;
      }
      ensureFileWritten(target, content);
      const projectId = String(req.params.id ?? '');
      const rel = toPosixRelative(projectDir, target);
      syncManifestMetadata(projectDir);
      const entries = broadcastProjectTree(projectId, projectDir, rel);
      res.json({ path: rel, entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao salvar arquivo.' });
    }
  });

  // Rename real file or folder on disk
  router.post('/:id/rename', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectDir } = auth;
      const from = resolveInsideProject(projectDir, String(req.body?.path ?? ''));
      if (isProtectedPath(projectDir, from)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado permanentemente pelo sistema e não pode ser acessado.' });
        return;
      }
      if (!fs.existsSync(from)) {
        res.status(404).json({ error: 'Item não encontrado.' });
        return;
      }
      const nextName = sanitizeSegment(String(req.body?.newName ?? ''));
      const to = path.resolve(path.dirname(from), nextName);
      if (!to.startsWith(projectDir + path.sep)) {
        res.status(400).json({ error: 'Caminho de destino inválido.' });
        return;
      }
      if (isProtectedPath(projectDir, to)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado permanentemente pelo sistema e não pode ser acessado.' });
        return;
      }
      if (from !== to && fs.existsSync(to)) {
        res.status(409).json({ error: 'Já existe um item com esse nome nesta pasta.' });
        return;
      }
      fs.renameSync(from, to);
      const projectId = String(req.params.id ?? '');
      const rel = toPosixRelative(projectDir, to);
      syncManifestMetadata(projectDir);
      const entries = broadcastProjectTree(projectId, projectDir, rel);
      res.json({ path: rel, entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao renomear item.' });
    }
  });

  // Move real file or folder into another folder on disk
  router.post('/:id/move', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectDir } = auth;
      const from = resolveInsideProject(projectDir, String(req.body?.fromPath ?? ''));
      if (isProtectedPath(projectDir, from)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado permanentemente pelo sistema e não pode ser acessado.' });
        return;
      }
      if (!fs.existsSync(from)) {
        res.status(404).json({ error: 'Item de origem não encontrado.' });
        return;
      }
      const destDir = resolveInsideProject(projectDir, String(req.body?.targetFolder ?? ''), true);
      if (destDir !== projectDir && isProtectedPath(projectDir, destDir)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado permanentemente pelo sistema e não pode ser acessado.' });
        return;
      }
      fs.mkdirSync(destDir, { recursive: true });
      if (!fs.statSync(destDir).isDirectory()) {
        res.status(400).json({ error: 'O destino precisa ser uma pasta.' });
        return;
      }
      if (destDir === from || destDir.startsWith(from + path.sep)) {
        res.status(400).json({ error: 'Não é possível mover uma pasta para dentro dela mesma.' });
        return;
      }
      const to = path.resolve(destDir, path.basename(from));
      if (!to.startsWith(projectDir + path.sep)) {
        res.status(400).json({ error: 'Destino fora do projeto.' });
        return;
      }
      if (isProtectedPath(projectDir, to)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado permanentemente pelo sistema e não pode ser acessado.' });
        return;
      }
      if (from !== to && fs.existsSync(to)) {
        res.status(409).json({ error: 'Já existe um item com esse nome na pasta de destino.' });
        return;
      }
      fs.renameSync(from, to);
      const projectId = String(req.params.id ?? '');
      const rel = toPosixRelative(projectDir, to);
      syncManifestMetadata(projectDir);
      const entries = broadcastProjectTree(projectId, projectDir, rel);
      res.json({ path: rel, entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao mover item.' });
    }
  });

  // Delete real file or folder from disk
  router.delete('/:id/entry', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectDir } = auth;
      const target = resolveInsideProject(projectDir, String(req.query.path ?? ''));
      if (isProtectedPath(projectDir, target)) {
        res.status(403).json({ error: 'Projeto.prism não pode ser excluído.' });
        return;
      }
      if (!fs.existsSync(target)) {
        res.status(404).json({ error: 'Item não encontrado.' });
        return;
      }
      fs.rmSync(target, { recursive: true, force: true });
      const projectId = String(req.params.id ?? '');
      const rel = toPosixRelative(projectDir, target);
      syncManifestMetadata(projectDir);
      const entries = broadcastProjectTree(projectId, projectDir, rel);
      res.json({ ok: true, entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao excluir item.' });
    }
  });

  // Remove entire project directory when a project is deleted from ProjectManager
  router.delete('/:id', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const auth = resolveAuthorizedProject(req, res, String(req.params.id ?? ''));
    if (!auth) return;
    try {
      const { projectId, projectDir } = auth;
      if (fs.existsSync(projectDir)) {
        fs.rmSync(projectDir, { recursive: true, force: true });
      }
      disposeProjectWatcher(projectId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao remover pasta do projeto.' });
    }
  });

  return router;
}

const VALID_THEMES = new Set(['dark', 'midnight', 'graphite', 'light', 'system']);
const VALID_DENSITIES = new Set(['comfortable', 'compact']);
const VALID_ACCENTS = new Set(['black', 'violet', 'blue', 'cyan', 'emerald', 'amber', 'rose', 'custom']);
const VALID_LANGUAGES = new Set(['pt', 'en', 'es', 'fr', 'de', 'ja', 'ko', 'zh']);
const VALID_ENGINE_VERSIONS = new Set(['2026.1.0-lts']);

function sanitizeEngineSettings(raw: unknown): Record<string, unknown> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (typeof input.engineVersion === 'string' && VALID_ENGINE_VERSIONS.has(input.engineVersion)) {
    out.engineVersion = input.engineVersion;
  }
  if (typeof input.theme === 'string' && VALID_THEMES.has(input.theme)) {
    out.theme = input.theme;
  }
  if (typeof input.accent === 'string' && VALID_ACCENTS.has(input.accent)) {
    out.accent = input.accent;
  }
  if (typeof input.customColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(input.customColor.trim())) {
    out.customColor = input.customColor.trim();
  }
  if (typeof input.density === 'string' && VALID_DENSITIES.has(input.density)) {
    out.density = input.density;
  }
  if (typeof input.language === 'string' && VALID_LANGUAGES.has(input.language)) {
    out.language = input.language;
  }
  if (typeof input.reduceMotion === 'boolean') {
    out.reduceMotion = input.reduceMotion;
  }
  if (input.editor && typeof input.editor === 'object') {
    const ed = input.editor as Record<string, unknown>;
    const uiScale = Number(ed.uiScale);
    if (Number.isFinite(uiScale)) {
      out.editor = { uiScale: Math.max(0.85, Math.min(1.25, uiScale)) };
    }
  }
  if (input.network && typeof input.network === 'object') {
    const net = input.network as Record<string, unknown>;
    const netOut: Record<string, unknown> = {};
    const timeout = Number(net.requestTimeoutMs);
    if (Number.isFinite(timeout)) {
      netOut.requestTimeoutMs = Math.max(2000, Math.min(30000, Math.round(timeout)));
    }
    if (typeof net.autoReconnectCollab === 'boolean') netOut.autoReconnectCollab = net.autoReconnectCollab;
    if (typeof net.offlineMode === 'boolean') netOut.offlineMode = net.offlineMode;
    if (typeof net.collabServerUrl === 'string') {
      netOut.collabServerUrl = net.collabServerUrl.trim().slice(0, 240);
    }
    if (Object.keys(netOut).length > 0) out.network = netOut;
  }
  return out;
}

export function createSettingsRouter(): Router {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    try {
      const userFile = getUserSettingsFile(user.id);
      const sourceFile = fs.existsSync(userFile) ? userFile : (fs.existsSync(SETTINGS_FILE) ? SETTINGS_FILE : null);
      if (!sourceFile) {
        res.json({ settings: null });
        return;
      }
      // Do not share legacy global settings file across multiple accounts once user-scoped settings exist.
      if (sourceFile === SETTINGS_FILE && fs.existsSync(SETTINGS_DIR)) {
        const existingFiles = fs.readdirSync(SETTINGS_DIR).filter((f) => f.endsWith('.json'));
        if (existingFiles.length > 0) {
          res.json({ settings: null });
          return;
        }
      }
      const parsed = JSON.parse(fs.readFileSync(sourceFile, 'utf8')) as {
        settings?: unknown;
        updatedAt?: number;
      };
      res.json({
        settings: sanitizeEngineSettings(parsed?.settings ?? parsed),
        updatedAt: typeof parsed?.updatedAt === 'number' ? parsed.updatedAt : null,
      });
    } catch {
      res.json({ settings: null });
    }
  });

  router.put('/', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    const user = requireAuth(req, res);
    if (!user) return;
    try {
      const userFile = getUserSettingsFile(user.id);
      fs.mkdirSync(SETTINGS_DIR, { recursive: true });
      const sanitized = sanitizeEngineSettings(req.body?.settings ?? req.body);
      const updatedAt = Date.now();
      writeFileAtomic(userFile, JSON.stringify({ settings: sanitized, updatedAt }, null, 2));
      res.json({ ok: true, settings: sanitized, updatedAt });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao salvar configurações.' });
    }
  });

  return router;
}
