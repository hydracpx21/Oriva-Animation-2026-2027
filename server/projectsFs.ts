import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';
import { getAuthenticatedUser } from './auth';

export interface OrviaFsEntry {
  name: string;
  path: string; // relative POSIX path inside project root (e.g. "Scenes/Principal.oscene")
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
  engine: 'ORVIA ENGINE';
  id: string;
  name: string;
  engineMode: '2d' | '3d';
  mainScene: string;
  createdAt: number;
  updatedAt: number;
  ownerId?: string | null;
  render?: Record<string, unknown>;
  environment?: Record<string, unknown>;
  folders: string[];
}

const PROJECTS_ROOT = path.resolve(process.cwd(), 'data', 'projects');

const DEFAULT_FOLDERS_3D = [
  'Scenes',
  'Models',
  'Materials',
  'Blueprints',
  'Textures',
  'Audio',
  'Prefabs',
  'Config',
];

const DEFAULT_FOLDERS_2D = [
  'Scenes',
  'Sprites',
  'Materials',
  'Blueprints',
  'Textures',
  'Audio',
  'Prefabs',
  'Config',
];

const PROTECTED_ROOT_FILES = new Set(['Projeto.orvia']);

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
  if (req.headers['x-requested-with'] === 'Orvia') return true;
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

function ensureFileWritten(targetPath: string, content: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, content, { encoding: 'utf8', mode: 0o644 });
}

function writeBinaryDataUrl(targetPath: string, dataUrl: string): boolean {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return false;
  try {
    const buf = Buffer.from(match[2], 'base64');
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, buf, { mode: 0o644 });
    return true;
  } catch {
    return false;
  }
}

function scanTree(projectDir: string, currentDir: string): OrviaFsEntry[] {
  if (!fs.existsSync(currentDir)) return [];
  const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
  const entries: OrviaFsEntry[] = [];
  const seenFolders = new Map<string, OrviaFsEntry>();
  const seenFiles = new Set<string>();

  for (const d of dirents) {
    if (d.name === '.orvia-cache') continue;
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
      const folderEntry: OrviaFsEntry = {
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
    if (a.name === 'Projeto.orvia') return -1;
    if (b.name === 'Projeto.orvia') return 1;
    return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
  });
  return entries;
}

function materializeProject(
  projectDir: string,
  project: Record<string, unknown>,
  options: { thumbnail?: string; icon?: string; ownerId?: string | null },
): OrviaProjectManifest {
  const engineMode: '2d' | '3d' = project.engineMode === '2d' ? '2d' : '3d';
  const defaultFolders = engineMode === '2d' ? DEFAULT_FOLDERS_2D : DEFAULT_FOLDERS_3D;

  fs.mkdirSync(projectDir, { recursive: true });
  for (const folder of defaultFolders) {
    fs.mkdirSync(resolveInsideProject(projectDir, folder), { recursive: true });
  }

  // Also ensure any non-legacy custom projectFolders exist physically on disk
  pruneEmptyLegacyFolders(projectDir);
  const customFolders = Array.isArray(project.projectFolders) ? project.projectFolders : [];
  for (const f of customFolders) {
    if (typeof f === 'string' && f.trim()) {
      if (isLegacyAliasPath(f)) continue;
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

  // 1. Write real scene files (.oscene)
  const writtenScenes: string[] = [];
  for (const col of collections) {
    const colId = String(col.id ?? '');
    const colName = sanitizeSlug(String(col.name ?? 'Principal'), 'Principal');
    const rel = `Scenes/${colName}.oscene`;
    const sceneObjects = objects.filter((o) => o.collectionId === colId);
    const payload = {
      format: '.oscene',
      version: 1,
      id: colId,
      name: col.name ?? colName,
      visible: col.visible !== false,
      locked: Boolean(col.locked),
      objectCount: sceneObjects.length,
      objects: sceneObjects.map((o) => ({
        id: o.id,
        name: o.name,
        kind: o.kind,
        isSprite2d: Boolean(o.isSprite2d),
        ui2d: o.ui2d ?? null,
        transform: o.transform,
        visible: o.visible !== false,
        materialId: o.materialId ?? null,
        hasBlueprint: Boolean(o.blueprint),
      })),
    };
    ensureFileWritten(resolveInsideProject(projectDir, rel), JSON.stringify(payload, null, 2));
    writtenScenes.push(`res://${rel}`);
  }
  if (writtenScenes.length === 0) {
    const rel = 'Scenes/Principal.oscene';
    ensureFileWritten(
      resolveInsideProject(projectDir, rel),
      JSON.stringify({ format: '.oscene', version: 1, name: 'Principal', objects: [] }, null, 2),
    );
    writtenScenes.push(`res://${rel}`);
  }

  // 2. Write real model / sprite files (.omodel / .osprite)
  for (const obj of objects) {
    const objName = sanitizeSlug(String(obj.name ?? obj.id ?? 'Objeto'), 'Objeto');
    if (obj.isSprite2d) {
      const rel = `Sprites/${objName}.osprite`;
      ensureFileWritten(
        resolveInsideProject(projectDir, rel),
        JSON.stringify({
          format: '.osprite',
          version: 1,
          id: obj.id,
          name: obj.name,
          transform: obj.transform,
          sprite: obj.sprite ?? null,
        }, null, 2),
      );
    } else if (obj.kind === 'mesh' || obj.kind === 'armature' || obj.kind === 'group') {
      const rel = `Models/${objName}.omodel`;
      ensureFileWritten(
        resolveInsideProject(projectDir, rel),
        JSON.stringify({
          format: '.omodel',
          version: 1,
          id: obj.id,
          name: obj.name,
          kind: obj.kind,
          primitive: obj.primitive ?? null,
          transform: obj.transform,
          materialId: obj.materialId ?? null,
          vertexCount: Array.isArray((obj.mesh as { positions?: unknown[] } | undefined)?.positions)
            ? Math.floor(((obj.mesh as { positions: unknown[] }).positions.length) / 3)
            : 0,
        }, null, 2),
      );
    }
    if (obj.blueprint && typeof obj.blueprint === 'object') {
      const bp = obj.blueprint as Record<string, unknown>;
      const bpName = sanitizeSlug(String(bp.name ?? `BP_${objName}`), 'Blueprint');
      const rel = `Blueprints/${bpName}.obp`;
      ensureFileWritten(
        resolveInsideProject(projectDir, rel),
        JSON.stringify({ format: '.obp', version: 1, scope: 'object', objectId: obj.id, ...bp }, null, 2),
      );
    }
  }

  // 3. Write real material files (.omat)
  for (const mat of materials) {
    const matName = sanitizeSlug(String(mat.name ?? mat.id ?? 'Material'), 'Material');
    const rel = `Materials/${matName}.omat`;
    ensureFileWritten(
      resolveInsideProject(projectDir, rel),
      JSON.stringify({ format: '.omat', version: 1, ...mat }, null, 2),
    );
  }

  // 4. Write real visual scripting Blueprint files (.obp)
  for (const bp of blueprints) {
    const bpName = sanitizeSlug(String(bp.name ?? bp.id ?? 'Blueprint'), 'Blueprint');
    const rel = `Blueprints/${bpName}.obp`;
    ensureFileWritten(
      resolveInsideProject(projectDir, rel),
      JSON.stringify({ format: '.obp', version: 1, scope: 'project', ...bp }, null, 2),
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
        resolveInsideProject(projectDir, `Textures/${texName}.otex`),
        JSON.stringify({ format: '.otex', version: 1, id: tex.id, name: tex.name, width: tex.width, height: tex.height }, null, 2),
      );
    }
  }

  // 6. Write real audio clip descriptor files
  for (const clip of audioClips) {
    const clipName = sanitizeSlug(String(clip.name ?? clip.id ?? 'Audio'), 'Audio');
    ensureFileWritten(
      resolveInsideProject(projectDir, `Audio/${clipName}.oaudio`),
      JSON.stringify({
        format: '.oaudio',
        version: 1,
        id: clip.id,
        name: clip.name,
        duration: clip.duration ?? 0,
        volume: clip.volume ?? 1,
      }, null, 2),
    );
  }

  // 7. Write real configuration files
  const engineCfgPath = resolveInsideProject(projectDir, 'Config/Engine.cfg.json');
  ensureFileWritten(
    engineCfgPath,
    JSON.stringify({
      engine: 'ORVIA ENGINE',
      format: '.orvia',
      mode: engineMode,
      render: project.render ?? {},
      environment: project.environment ?? {},
      fps: project.fps ?? 60,
      updatedAt: Date.now(),
    }, null, 2),
  );

  const inputCfgPath = resolveInsideProject(projectDir, 'Config/Input.cfg.json');
  if (!fs.existsSync(inputCfgPath)) {
    ensureFileWritten(
      inputCfgPath,
      JSON.stringify({
        actions: {
          move_forward: ['KeyW', 'ArrowUp'],
          move_back: ['KeyS', 'ArrowDown'],
          move_left: ['KeyA', 'ArrowLeft'],
          move_right: ['KeyD', 'ArrowRight'],
          jump: ['Space'],
          interact: ['KeyE'],
          sprint: ['ShiftLeft'],
        },
      }, null, 2),
    );
  }

  // 8. Cache cover / icon images physically inside .orvia-cache
  if (typeof options.thumbnail === 'string' && options.thumbnail.startsWith('data:image/')) {
    const ext = options.thumbnail.startsWith('data:image/png') ? 'png' : 'jpg';
    writeBinaryDataUrl(resolveInsideProject(projectDir, `.orvia-cache/cover.${ext}`), options.thumbnail);
  }
  if (typeof options.icon === 'string' && options.icon.startsWith('data:image/')) {
    writeBinaryDataUrl(resolveInsideProject(projectDir, '.orvia-cache/icon.png'), options.icon);
  }

  // 9. Preserve ownerId if manifest already exists
  const manifestPath = resolveInsideProject(projectDir, 'Projeto.orvia');
  let existingOwner: string | null | undefined = options.ownerId;
  if (fs.existsSync(manifestPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<OrviaProjectManifest>;
      if (prev.ownerId) existingOwner = prev.ownerId;
    } catch { /* overwrite malformed */ }
  }

  const manifest: OrviaProjectManifest = {
    format: '.orvia',
    version: 1,
    engine: 'ORVIA ENGINE',
    id: String(project.id),
    name: String(project.name ?? 'Novo Projeto'),
    engineMode,
    mainScene: writtenScenes[0],
    createdAt: typeof project.createdAt === 'number' ? project.createdAt : Date.now(),
    updatedAt: Date.now(),
    ownerId: existingOwner ?? null,
    render: stripLargeDataUrls(project.render),
    environment: stripLargeDataUrls(project.environment),
    folders: defaultFolders,
  };
  ensureFileWritten(manifestPath, JSON.stringify(manifest, null, 2));
  return manifest;
}

export function createProjectsFsRouter(): Router {
  const router = express.Router();
  router.use(express.json({ limit: '16mb' }));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // List real .orvia projects physically stored on disk
  router.get('/', (_req: Request, res: Response) => {
    try {
      if (!fs.existsSync(PROJECTS_ROOT)) {
        res.json({ projects: [] });
        return;
      }
      const list: OrviaProjectManifest[] = [];
      for (const entry of fs.readdirSync(PROJECTS_ROOT, { withFileTypes: true })) {
        if (!entry.isDirectory() || !isValidProjectId(entry.name)) continue;
        const manifestPath = path.resolve(PROJECTS_ROOT, entry.name, 'Projeto.orvia');
        if (!manifestPath.startsWith(PROJECTS_ROOT + path.sep) || !fs.existsSync(manifestPath)) continue;
        try {
          list.push(JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as OrviaProjectManifest);
        } catch { /* skip broken manifest */ }
      }
      list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      res.json({ projects: list });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao listar projetos.' });
    }
  });

  // Synchronize & scaffold real .orvia directory tree + Projeto.orvia + assets on disk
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
      pruneEmptyLegacyFolders(projectDir);
      const entries = scanTree(projectDir, projectDir);
      let manifest: OrviaProjectManifest | null = null;
      const manifestPath = resolveInsideProject(projectDir, 'Projeto.orvia');
      if (fs.existsSync(manifestPath)) {
        try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as OrviaProjectManifest; } catch { /* ignore */ }
      }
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
      const folder = String(req.body?.folder ?? 'Textures').trim() || 'Textures';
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
        res.status(403).json({ error: 'Projeto.orvia está bloqueado pelo sistema e não pode ser aberto ou editado manualmente.' });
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
        res.status(403).json({ error: 'Projeto.orvia está bloqueado pelo sistema e não pode ser editado manualmente.' });
        return;
      }
      ensureFileWritten(target, content);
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
        res.status(403).json({ error: 'Projeto.orvia não pode ser excluído.' });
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
