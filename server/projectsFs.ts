import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';
import { getAuthenticatedUser } from './auth';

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
  createdAt: number;
  updatedAt: number;
  ownerId?: string | null;
  objectCount?: number;
  render?: Record<string, unknown>;
  environment?: Record<string, unknown>;
  folders: string[];
  emptyRoot?: boolean;
}

export type OrviaProjectManifest = PrismProjectManifest;

export interface PrismProjectListItem extends PrismProjectManifest {
  thumbnail?: string;
  icon?: string;
}

export type OrviaProjectListItem = PrismProjectListItem;

const DATA_ROOT = path.resolve(process.cwd(), 'data');
const PROJECTS_ROOT = path.resolve(DATA_ROOT, 'projects');
const SETTINGS_FILE = path.resolve(DATA_ROOT, 'settings.json');
const PROJECT_CACHE_DIR = '.prism-cache';
const LEGACY_CACHE_DIR = '.orvia-cache';
const PROJECT_FULL_CACHE_REL = `${PROJECT_CACHE_DIR}/project.full.json`;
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

function isProtectedPath(projectDir: string, target: string): boolean {
  if (target === projectDir) return true;
  const rel = toPosixRelative(projectDir, target);
  return PROTECTED_ROOT_FILES.has(rel);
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
  const prismPath = resolveInsideProject(projectDir, MANIFEST_FILE_NAME);
  if (fs.existsSync(prismPath)) return prismPath;
  const legacyPath = resolveInsideProject(projectDir, LEGACY_MANIFEST_FILE_NAME);
  if (fs.existsSync(legacyPath)) return legacyPath;
  const internalPath = resolveInsideProject(projectDir, INTERNAL_MANIFEST_REL);
  if (fs.existsSync(internalPath)) return internalPath;
  return null;
}

function findFullCachePath(projectDir: string): string | null {
  const prismPath = resolveInsideProject(projectDir, PROJECT_FULL_CACHE_REL);
  if (fs.existsSync(prismPath)) return prismPath;
  const legacyPath = resolveInsideProject(projectDir, LEGACY_FULL_CACHE_REL);
  if (fs.existsSync(legacyPath)) return legacyPath;
  return null;
}

function touchManifestUpdatedAt(projectDir: string): void {
  try {
    const manifestPath = findManifestPath(projectDir);
    if (!manifestPath) return;
    const prev = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PrismProjectManifest;
    prev.updatedAt = Date.now();
    writeFileAtomic(manifestPath, JSON.stringify(prev, null, 2));
  } catch { /* ignore */ }
}

function scanTree(projectDir: string, currentDir: string): PrismFsEntry[] {
  if (!fs.existsSync(currentDir)) return [];
  const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
  const entries: PrismFsEntry[] = [];
  const seenFolders = new Map<string, PrismFsEntry>();
  const seenFiles = new Set<string>();

  for (const d of dirents) {
    if (d.name === PROJECT_CACHE_DIR || d.name === LEGACY_CACHE_DIR) continue;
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
  const engineMode: '2d' | '3d' = project.engineMode === '2d' ? '2d' : '3d';
  const preserveOriginal = Boolean(project.preserveOriginalFolders);
  const emptyRoot = Boolean(project.emptyRoot);

  fs.mkdirSync(projectDir, { recursive: true });

  const customFolders = Array.isArray(project.projectFolders) ? project.projectFolders : [];
  for (const f of customFolders) {
    if (typeof f === 'string' && f.trim()) {
      if (!preserveOriginal && !emptyRoot && isLegacyAliasPath(f)) continue;
      try {
        const cleanParts = f.replace(/\\/g, '/').split('/').filter(Boolean).map(sanitizeSegment);
        if (cleanParts.length) {
          fs.mkdirSync(resolveInsideProject(projectDir, cleanParts.join('/')), { recursive: true });
        }
      } catch { /* skip invalid folder names */ }
    }
  }

  const collections = Array.isArray(project.collections) ? project.collections as Array<Record<string, unknown>> : [];
  const objects = Array.isArray(project.objects) ? project.objects as Array<Record<string, unknown>> : [];
  const materials = Array.isArray(project.materials) ? project.materials as Array<Record<string, unknown>> : [];
  const blueprints = Array.isArray(project.blueprints) ? project.blueprints as Array<Record<string, unknown>> : [];
  const textures = Array.isArray(project.textures) ? project.textures as Array<Record<string, unknown>> : [];
  const audioClips = Array.isArray(project.audioClips) ? project.audioClips as Array<Record<string, unknown>> : [];
  const prismScripts = Array.isArray(project.prismScripts) ? project.prismScripts as Array<Record<string, unknown>> : [];

  const writtenScenes: string[] = [];

  // Only materialize synthetic internal folders when NOT preserving an imported tree
  // and NOT using an empty-root project.
  const hasRealContent =
    objects.length > 0
    || materials.length > 0
    || textures.length > 0
    || blueprints.length > 0
    || audioClips.length > 0;

  if (!preserveOriginal && !emptyRoot && hasRealContent) {
    pruneEmptyLegacyFolders(projectDir);

    // 1. Write scene files (.pscene) when scene has objects or multiple collections
    for (const col of collections) {
      const colId = String(col.id ?? '');
      const colName = sanitizeSlug(String(col.name ?? 'Principal'), 'Principal');
      const sceneObjects = objects.filter((o) => o.collectionId === colId);
      if (sceneObjects.length === 0 && collections.length <= 1) continue;
      const rel = `Scenes/${colName}.pscene`;
      const payload = {
        format: '.pscene',
        version: 1,
        id: colId,
        name: col.name ?? colName,
        visible: col.visible !== false,
        locked: Boolean(col.locked),
        color: col.color ?? null,
        objectCount: sceneObjects.length,
        objects: sceneObjects.map((o) => ({
          ...o,
          materialId: o.materialId ?? null,
          hasBlueprint: Boolean(o.blueprint),
        })),
      };
      ensureFileWritten(resolveInsideProject(projectDir, rel), JSON.stringify(payload, null, 2));
      writtenScenes.push(`res://${rel}`);
    }

    // 2. Write model / sprite / vfx / blueprint files
    for (const obj of objects) {
      const objName = sanitizeSlug(String(obj.name ?? obj.id ?? 'Objeto'), 'Objeto');
      if (obj.kind === 'vfx' && obj.vfx) {
        const rel = `VFX/${objName}.pvfx`;
        ensureFileWritten(
          resolveInsideProject(projectDir, rel),
          JSON.stringify({ format: '.pvfx', version: 1, ...(obj.vfx as Record<string, unknown>) }, null, 2),
        );
      } else if (obj.isSprite2d) {
        const rel = `Sprites/${objName}.psprite`;
        ensureFileWritten(
          resolveInsideProject(projectDir, rel),
          JSON.stringify({
            format: '.psprite',
            version: 1,
            id: obj.id,
            name: obj.name,
            transform: obj.transform,
            sprite: obj.sprite ?? null,
            visible: obj.visible !== false,
            tags: obj.tags ?? [],
            physics: obj.physics ?? null,
            collider: obj.collider ?? null,
            colliders: obj.colliders ?? null,
          }, null, 2),
        );
      } else if (obj.kind === 'mesh' || obj.kind === 'armature' || obj.kind === 'group') {
        const rel = `Models/${objName}.pmodel`;
        ensureFileWritten(
          resolveInsideProject(projectDir, rel),
          JSON.stringify({
            format: '.pmodel',
            version: 1,
            id: obj.id,
            name: obj.name,
            kind: obj.kind,
            primitive: obj.primitive ?? null,
            transform: obj.transform,
            materialId: obj.materialId ?? null,
            mesh: obj.mesh ?? null,
            armature: obj.armature ?? null,
            modifiers: obj.modifiers ?? [],
            physics: obj.physics ?? null,
            collider: obj.collider ?? null,
            colliders: obj.colliders ?? null,
            tags: obj.tags ?? [],
            vertexCount: Array.isArray((obj.mesh as { positions?: unknown[] } | undefined)?.positions)
              ? Math.floor(((obj.mesh as { positions: unknown[] }).positions.length) / 3)
              : 0,
          }, null, 2),
        );
      }
      if (obj.blueprint && typeof obj.blueprint === 'object') {
        const bp = obj.blueprint as Record<string, unknown>;
        const bpName = sanitizeSlug(String(bp.name ?? `BP_${objName}`), 'Blueprint');
        const rel = `Blueprints/${bpName}.pbp`;
        ensureFileWritten(
          resolveInsideProject(projectDir, rel),
          JSON.stringify({ format: '.pbp', version: 1, scope: 'object', objectId: obj.id, ...bp }, null, 2),
        );
      }
    }

    // 3. Write real material files (.pmat)
    for (const mat of materials) {
      const matName = sanitizeSlug(String(mat.name ?? mat.id ?? 'Material'), 'Material');
      const rel = `Materials/${matName}.pmat`;
      ensureFileWritten(
        resolveInsideProject(projectDir, rel),
        JSON.stringify({ format: '.pmat', version: 1, ...mat }, null, 2),
      );
    }

    // 4. Write real visual scripting Blueprint files (.pbp)
    for (const bp of blueprints) {
      const bpName = sanitizeSlug(String(bp.name ?? bp.id ?? 'Blueprint'), 'Blueprint');
      const rel = `Blueprints/${bpName}.pbp`;
      ensureFileWritten(
        resolveInsideProject(projectDir, rel),
        JSON.stringify({ format: '.pbp', version: 1, scope: 'project', ...bp }, null, 2),
      );
    }

    // 5. Write real texture metadata / image files
    for (const tex of textures) {
      const texName = sanitizeSlug(String(tex.name ?? tex.id ?? 'Textura'), 'Textura');
      const dataUrl = typeof tex.dataUrl === 'string' ? tex.dataUrl : '';
      const extMatch = /^data:image\/(png|jpeg|jpg|webp|gif);base64,/.exec(dataUrl);
      if (extMatch) {
        const ext = extMatch[1] === 'jpeg' ? 'jpg' : extMatch[1];
        const base = texName.replace(/\.(png|jpg|jpeg|webp|gif)$/i, '');
        writeBinaryDataUrl(resolveInsideProject(projectDir, `Textures/${base}.${ext}`), dataUrl);
      } else {
        ensureFileWritten(
          resolveInsideProject(projectDir, `Textures/${texName}.ptex`),
          JSON.stringify({ format: '.ptex', version: 1, id: tex.id, name: tex.name, width: tex.width, height: tex.height }, null, 2),
        );
      }
    }

    // 6. Write real audio clip descriptor files
    for (const clip of audioClips) {
      const clipName = sanitizeSlug(String(clip.name ?? clip.id ?? 'Audio'), 'Audio');
      ensureFileWritten(
        resolveInsideProject(projectDir, `Audio/${clipName}.paudio`),
        JSON.stringify({
          format: '.paudio',
          version: 1,
          id: clip.id,
          name: clip.name,
          duration: clip.duration ?? 0,
          volume: clip.volume ?? 1,
        }, null, 2),
      );
    }
  }

  // 7. Cache full authoritative project snapshot + cover / icon images inside .prism-cache (hidden from user file tree)
  const updatedAt = typeof project.updatedAt === 'number' && Number.isFinite(project.updatedAt)
    ? project.updatedAt
    : Date.now();
  const fullProjectSnapshot = { ...project, updatedAt };
  ensureFileWritten(
    resolveInsideProject(projectDir, PROJECT_FULL_CACHE_REL),
    JSON.stringify(fullProjectSnapshot),
  );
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

  // Sync only user-placed .ps scripts that carry an explicit filePath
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

  // 8. Preserve ownerId if manifest already exists (including legacy Projeto.orvia)
  const manifestPath = resolveInsideProject(projectDir, MANIFEST_FILE_NAME);
  const legacyManifestPath = resolveInsideProject(projectDir, LEGACY_MANIFEST_FILE_NAME);
  const internalManifestPath = resolveInsideProject(projectDir, INTERNAL_MANIFEST_REL);
  const prevManifestPath = findManifestPath(projectDir);
  let existingOwner: string | null | undefined = options.ownerId;
  if (prevManifestPath && fs.existsSync(prevManifestPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(prevManifestPath, 'utf8')) as Partial<PrismProjectManifest>;
      if (prev.ownerId) existingOwner = prev.ownerId;
    } catch { /* overwrite malformed */ }
  }

  const persistedFolders = scanTree(projectDir, projectDir)
    .filter((e) => e.kind === 'folder')
    .map((e) => e.path);

  const hasVisibleManifest = fs.existsSync(manifestPath) || fs.existsSync(legacyManifestPath);

  const manifest: PrismProjectManifest = {
    format: '.prism',
    version: 1,
    engine: 'PRISM ENGINE',
    id: String(project.id),
    name: String(project.name ?? 'Novo Projeto'),
    engineMode,
    mainScene: writtenScenes[0] ?? (emptyRoot && !hasVisibleManifest ? 'res://' : `res://${MANIFEST_FILE_NAME}`),
    createdAt: typeof project.createdAt === 'number' ? project.createdAt : updatedAt,
    updatedAt,
    ownerId: existingOwner ?? null,
    objectCount: objects.length,
    render: stripLargeDataUrls(project.render),
    environment: stripLargeDataUrls(project.environment),
    folders: persistedFolders,
    emptyRoot,
  };

  if (emptyRoot && !hasVisibleManifest) {
    ensureFileWritten(internalManifestPath, JSON.stringify(manifest, null, 2));
  } else {
    if (fs.existsSync(legacyManifestPath)) {
      try { fs.unlinkSync(legacyManifestPath); } catch { /* ignore */ }
    }
    ensureFileWritten(manifestPath, JSON.stringify(manifest, null, 2));
  }
  return manifest;
}

export function createProjectsFsRouter(): Router {
  const router = express.Router();
  router.use(express.json({ limit: '64mb' }));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // List real .prism (and legacy .orvia) projects physically stored on disk (including cached cover/icon)
  router.get('/', (_req: Request, res: Response) => {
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
        const manifestPath = findManifestPath(projectDir);
        if (!manifestPath || !fs.existsSync(manifestPath)) continue;
        try {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PrismProjectManifest;
          list.push({
            ...manifest,
            format: '.prism',
            engine: 'PRISM ENGINE',
            thumbnail: readCachedImageDataUrl(projectDir, 'cover'),
            icon: readCachedImageDataUrl(projectDir, 'icon'),
          });
        } catch { /* skip broken manifest */ }
      }
      list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      res.json({ projects: list });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao listar projetos.' });
    }
  });

  // Load full saved project JSON from disk for real recovery across reloads/sessions
  router.get('/:id', (req: Request, res: Response) => {
    try {
      const projectId = String(req.params.id ?? '');
      const projectDir = getProjectDir(projectId);
      if (!fs.existsSync(projectDir)) {
        res.status(404).json({ error: 'Projeto não encontrado no disco.' });
        return;
      }
      const manifestPath = findManifestPath(projectDir);
      const fullPath = findFullCachePath(projectDir);
      let manifest: PrismProjectManifest | null = null;
      if (manifestPath && fs.existsSync(manifestPath)) {
        try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PrismProjectManifest; } catch { /* ignore */ }
      }
      if (!fullPath || !fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'Snapshot completo do projeto não encontrado.' });
        return;
      }
      const project = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Record<string, unknown>;
      res.json({
        project,
        manifest,
        thumbnail: readCachedImageDataUrl(projectDir, 'cover'),
        icon: readCachedImageDataUrl(projectDir, 'icon'),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao carregar projeto do disco.' });
    }
  });

  // Synchronize & scaffold real .prism directory tree + Projeto.prism + assets on disk
  router.post('/:id/sync', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem inválida.' });
      return;
    }
    try {
      const projectId = String(req.params.id ?? '');
      const projectDir = getProjectDir(projectId);
      const body = req.body as { project?: Record<string, unknown>; thumbnail?: string; icon?: string };
      if (!body?.project || typeof body.project !== 'object') {
        res.status(400).json({ error: 'Dados do projeto não fornecidos.' });
        return;
      }
      const user = getAuthenticatedUser(req);
      const manifest = materializeProject(
        projectDir,
        { ...body.project, id: projectId },
        { thumbnail: body.thumbnail, icon: body.icon, ownerId: user?.id ?? null },
      );
      const entries = scanTree(projectDir, projectDir);
      res.json({ manifest, entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao sincronizar projeto.' });
    }
  });

  // Return real recursive directory tree from disk
  router.get('/:id/tree', (req: Request, res: Response) => {
    try {
      const projectId = String(req.params.id ?? '');
      const projectDir = getProjectDir(projectId);
      if (!fs.existsSync(projectDir)) {
        res.json({ exists: false, projectId, entries: [] });
        return;
      }
      let manifest: PrismProjectManifest | null = null;
      const manifestPath = findManifestPath(projectDir);
      if (manifestPath && fs.existsSync(manifestPath)) {
        try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PrismProjectManifest; } catch { /* ignore */ }
      }
      if (!manifest?.emptyRoot) {
        pruneEmptyLegacyFolders(projectDir);
      }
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
    try {
      const projectDir = getProjectDir(String(req.params.id ?? ''));
      const rawPath = String(req.body?.path ?? '').trim();
      const target = resolveInsideProject(projectDir, rawPath);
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
      res.status(201).json({ path: toPosixRelative(projectDir, target), entries: scanTree(projectDir, projectDir) });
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
    try {
      const projectDir = getProjectDir(String(req.params.id ?? ''));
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
      fs.mkdirSync(folderDir, { recursive: true });
      const target = path.resolve(folderDir, finalFileName);
      if (!target.startsWith(projectDir + path.sep)) {
        res.status(400).json({ error: 'Destino fora do projeto.' });
        return;
      }
      const buf = Buffer.from(match[2], 'base64');
      if (buf.length > 15 * 1024 * 1024) {
        res.status(413).json({ error: 'Imagem muito grande (máximo de 15 MB).' });
        return;
      }
      fs.writeFileSync(target, buf, { mode: 0o644 });
      res.status(201).json({
        path: toPosixRelative(projectDir, target),
        entries: scanTree(projectDir, projectDir),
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
    try {
      const projectDir = getProjectDir(String(req.params.id ?? ''));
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
      if (buf.length > 48 * 1024 * 1024) {
        res.status(413).json({ error: 'Arquivo binário excede o limite de 48 MB.' });
        return;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buf, { mode: 0o644 });
      res.status(201).json({
        path: toPosixRelative(projectDir, target),
        size: buf.length,
        entries: scanTree(projectDir, projectDir),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao salvar arquivo binário.' });
    }
  });

  // Serve raw binary/asset bytes directly from disk for thumbnails & previews
  router.get('/:id/raw', (req: Request, res: Response) => {
    try {
      const projectDir = getProjectDir(String(req.params.id ?? ''));
      const rawPath = String(req.query.path ?? '');
      const target = resolveInsideProject(projectDir, rawPath);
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
        '.glb': 'model/gltf-binary',
        '.gltf': 'model/gltf+json',
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.ogg': 'audio/ogg',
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
    try {
      const projectDir = getProjectDir(String(req.params.id ?? ''));
      const rawPath = String(req.body?.path ?? '').trim();
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const target = resolveInsideProject(projectDir, rawPath);
      if (fs.existsSync(target)) {
        res.status(409).json({ error: 'Já existe um arquivo com esse nome.' });
        return;
      }
      ensureFileWritten(target, content);
      res.status(201).json({ path: toPosixRelative(projectDir, target), entries: scanTree(projectDir, projectDir) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao criar arquivo.' });
    }
  });

  // Read real file contents from disk
  router.get('/:id/file', (req: Request, res: Response) => {
    try {
      const projectDir = getProjectDir(String(req.params.id ?? ''));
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
      const binaryExts = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.glb', '.fbx', '.mp3', '.wav', '.ogg']);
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
    try {
      const projectDir = getProjectDir(String(req.params.id ?? ''));
      const rawPath = String(req.body?.path ?? '').trim();
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const target = resolveInsideProject(projectDir, rawPath);
      if (isProtectedPath(projectDir, target)) {
        res.status(403).json({ error: 'Projeto.prism está bloqueado pelo sistema e não pode ser editado manualmente.' });
        return;
      }
      ensureFileWritten(target, content);
      touchManifestUpdatedAt(projectDir);
      res.json({ path: toPosixRelative(projectDir, target), entries: scanTree(projectDir, projectDir) });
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
    try {
      const projectDir = getProjectDir(String(req.params.id ?? ''));
      const from = resolveInsideProject(projectDir, String(req.body?.path ?? ''));
      if (isProtectedPath(projectDir, from)) {
        res.status(403).json({ error: 'Este item principal do projeto não pode ser renomeado.' });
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
      if (from !== to && fs.existsSync(to)) {
        res.status(409).json({ error: 'Já existe um item com esse nome nesta pasta.' });
        return;
      }
      fs.renameSync(from, to);
      res.json({ path: toPosixRelative(projectDir, to), entries: scanTree(projectDir, projectDir) });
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
    try {
      const projectDir = getProjectDir(String(req.params.id ?? ''));
      const from = resolveInsideProject(projectDir, String(req.body?.fromPath ?? ''));
      if (isProtectedPath(projectDir, from)) {
        res.status(403).json({ error: 'Este item principal do projeto não pode ser movido.' });
        return;
      }
      if (!fs.existsSync(from)) {
        res.status(404).json({ error: 'Item de origem não encontrado.' });
        return;
      }
      const destDir = resolveInsideProject(projectDir, String(req.body?.targetFolder ?? ''), true);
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
      if (from !== to && fs.existsSync(to)) {
        res.status(409).json({ error: 'Já existe um item com esse nome na pasta de destino.' });
        return;
      }
      fs.renameSync(from, to);
      res.json({ path: toPosixRelative(projectDir, to), entries: scanTree(projectDir, projectDir) });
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
    try {
      const projectDir = getProjectDir(String(req.params.id ?? ''));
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
      res.json({ ok: true, entries: scanTree(projectDir, projectDir) });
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
    try {
      const projectDir = getProjectDir(String(req.params.id ?? ''));
      if (fs.existsSync(projectDir)) {
        fs.rmSync(projectDir, { recursive: true, force: true });
      }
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
  return out;
}

export function createSettingsRouter(): Router {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/', (_req: Request, res: Response) => {
    try {
      if (!fs.existsSync(SETTINGS_FILE)) {
        res.json({ settings: null });
        return;
      }
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) as {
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
    try {
      const sanitized = sanitizeEngineSettings(req.body?.settings ?? req.body);
      const updatedAt = Date.now();
      writeFileAtomic(SETTINGS_FILE, JSON.stringify({ settings: sanitized, updatedAt }, null, 2));
      res.json({ ok: true, settings: sanitized, updatedAt });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao salvar configurações.' });
    }
  });

  return router;
}
