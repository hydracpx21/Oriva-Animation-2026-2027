import JSZip from 'jszip';
import { createDiskFile, uploadDiskBinary, writeDiskFile } from '../../storage/orviaFsClient';

export type PackageAssetCategory =
  | 'Models'
  | 'Textures'
  | 'Materials'
  | 'Audio'
  | 'Blueprints'
  | 'Scripts'
  | 'Scenes'
  | 'Animations'
  | 'Outros';

export interface ExpandedPackageFile {
  file: File;
  sourcePath: string;
  fromZip: boolean;
}

export interface ExpandedPackageResult {
  items: ExpandedPackageFile[];
  files: File[];
  packageName: string | null;
  hasZip: boolean;
  zipCount: number;
}

export interface PackageImportPlanItem {
  file: File;
  sourcePath: string;
  category: PackageAssetCategory;
  relPath: string;
  isText: boolean;
}

export interface PackageImportPlan {
  isPackage: boolean;
  packageFolder: string;
  rootFolder: string;
  items: PackageImportPlanItem[];
  folderCounts: Partial<Record<PackageAssetCategory, number>>;
  foldersToExpand: string[];
}

export const PRIMARY_MODEL_EXTS = new Set([
  'glb', 'gltf', 'fbx', 'obj', 'dae', 'stl', 'ply', '3mf', '3ds',
]);

const MODEL_FOLDER_EXTS = new Set([...PRIMARY_MODEL_EXTS, 'bin']);
const MATERIAL_EXTS = new Set(['mtl', 'pmat', 'omat', 'mat', 'tres', 'material']);
const TEXTURE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'tga', 'bmp', 'tif', 'tiff',
  'ktx2', 'dds', 'hdr', 'exr', 'ptex', 'otex',
]);
const AUDIO_EXTS = new Set([
  'mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'paudio', 'oaudio',
]);
const BLUEPRINT_EXTS = new Set(['pbp', 'obp']);
const SCRIPT_EXTS = new Set(['ps', 'js', 'ts', 'glsl', 'wgsl']);
const SCENE_EXTS = new Set(['pscene', 'oscene', 'tscn', 'escn']);
const ANIM_EXTS = new Set(['anim', 'bvh']);
const TEXT_EXTS = new Set([
  'mtl', 'pmat', 'omat', 'pbp', 'obp', 'pscene', 'oscene', 'ptex', 'otex',
  'paudio', 'oaudio', 'pvfx', 'ovfx', 'pmodel', 'omodel', 'psprite', 'osprite',
  'ps', 'json', 'cfg', 'txt', 'md', 'glsl', 'wgsl', 'srt', 'csv',
  'xml', 'yaml', 'yml', 'ini', 'toml', 'js', 'ts', 'css', 'html', 'tscn',
  'tres', 'escn', 'material',
]);

const SKIP_ZIP_PATH_RE = /(^|\/)(__MACOSX|\.git|node_modules)(\/|$)|(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i;

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  hdr: 'application/octet-stream',
  exr: 'application/octet-stream',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  aac: 'audio/aac',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  fbx: 'application/octet-stream',
  obj: 'text/plain',
  mtl: 'text/plain',
  stl: 'model/stl',
  dae: 'model/vnd.collada+xml',
  ply: 'application/octet-stream',
  '3mf': 'model/3mf',
  bin: 'application/octet-stream',
  json: 'application/json',
  txt: 'text/plain',
  md: 'text/markdown',
  xml: 'application/xml',
  csv: 'text/csv',
  ps: 'text/plain',
};

function getExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function getBaseName(rawPath: string): string {
  const clean = rawPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? clean;
}

function normalizeSafeZipPath(raw: string): string | null {
  const clean = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = clean.split('/').filter((s) => s && s !== '.');
  if (!parts.length) return null;
  if (parts.some((p) => p === '..' || p.includes('\0') || p.includes(':'))) return null;
  return parts.join('/');
}

export function isZipArchiveFile(file: File): boolean {
  return /\.zip$/i.test(file.name) || file.type === 'application/zip' || file.type === 'application/x-zip-compressed';
}

export function isTextPackageFile(fileName: string): boolean {
  return TEXT_EXTS.has(getExt(fileName));
}

export function isPrimaryModelFile(fileName: string): boolean {
  return PRIMARY_MODEL_EXTS.has(getExt(fileName));
}

export function sanitizePackageFolderName(rawName: string): string {
  const withoutExt = rawName.replace(/\.(zip|glb|gltf|fbx|obj|dae|stl|ply|3mf|3ds)$/i, '');
  const cleaned = withoutExt
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._\-\s]+|[._\-\s]+$/g, '')
    .slice(0, 60);
  return cleaned || 'Pacote_Importado';
}

export function categorizePackageAsset(fileName: string, mimeType = ''): PackageAssetCategory {
  const ext = getExt(fileName);
  if (MODEL_FOLDER_EXTS.has(ext)) return 'Models';
  if (MATERIAL_EXTS.has(ext)) return 'Materials';
  if (TEXTURE_EXTS.has(ext) || mimeType.startsWith('image/')) return 'Textures';
  if (AUDIO_EXTS.has(ext) || mimeType.startsWith('audio/')) return 'Audio';
  if (BLUEPRINT_EXTS.has(ext)) return 'Blueprints';
  if (SCRIPT_EXTS.has(ext)) return 'Scripts';
  if (SCENE_EXTS.has(ext)) return 'Scenes';
  if (ANIM_EXTS.has(ext)) return 'Animations';
  return 'Outros';
}

function inferPackageNameFromItems(items: ExpandedPackageFile[], fallbackZipName: string | null): string {
  if (fallbackZipName) return sanitizePackageFolderName(fallbackZipName);

  // Common root folder from directory selection (webkitRelativePath)
  const relRoots = new Set<string>();
  for (const item of items) {
    const parts = item.sourcePath.replace(/\\/g, '/').split('/').filter(Boolean);
    if (parts.length > 1) relRoots.add(parts[0]);
  }
  if (relRoots.size === 1) {
    const only = Array.from(relRoots)[0];
    if (only && !/^(models?|modelos?|textures?|texturas?|materials?|materiais?|audio|assets?)$/i.test(only)) {
      return sanitizePackageFolderName(only);
    }
  }

  // Prefer the primary 3D model filename when importing a model + companion textures/MTL
  const primaryModel = items.find((i) => isPrimaryModelFile(i.file.name));
  if (primaryModel) return sanitizePackageFolderName(primaryModel.file.name);

  if (items.length === 1) return sanitizePackageFolderName(items[0].file.name);
  return 'Pacote_Importado';
}

function ensureUniqueName(fileName: string, usedLower: Set<string>): string {
  const lower = fileName.toLowerCase();
  if (!usedLower.has(lower)) {
    usedLower.add(lower);
    return fileName;
  }
  const dot = fileName.lastIndexOf('.');
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot) : '';
  let n = 2;
  while (usedLower.has(`${stem}_${n}${ext}`.toLowerCase())) n++;
  const candidate = `${stem}_${n}${ext}`;
  usedLower.add(candidate.toLowerCase());
  return candidate;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Falha ao ler "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

/**
 * Expands any `.zip` archives inside `inputFiles` into real `File` objects,
 * skipping OS metadata junk (`__MACOSX`, `.DS_Store`, `Thumbs.db`).
 */
export async function expandPackageFiles(inputFiles: File[]): Promise<ExpandedPackageResult> {
  const items: ExpandedPackageFile[] = [];
  let hasZip = false;
  let zipCount = 0;
  let firstZipName: string | null = null;

  for (const rawFile of inputFiles) {
    if (isZipArchiveFile(rawFile)) {
      hasZip = true;
      zipCount += 1;
      if (!firstZipName) firstZipName = rawFile.name;
      const zip = await JSZip.loadAsync(rawFile);
      const entries = Object.values(zip.files).filter((e) => !e.dir);
      for (const entry of entries) {
        const safePath = normalizeSafeZipPath(entry.name);
        if (!safePath || SKIP_ZIP_PATH_RE.test(safePath)) continue;
        const baseName = getBaseName(safePath);
        if (!baseName) continue;
        const blob = await entry.async('blob');
        const ext = getExt(baseName);
        const type = MIME_BY_EXT[ext] ?? (blob.type || '');
        const extracted = new File([blob], baseName, { type });
        items.push({ file: extracted, sourcePath: safePath, fromZip: true });
      }
      continue;
    }
    const rel = ((rawFile as File & { webkitRelativePath?: string }).webkitRelativePath || rawFile.name).replace(/\\/g, '/');
    if (SKIP_ZIP_PATH_RE.test(rel)) continue;
    items.push({ file: rawFile, sourcePath: rel, fromZip: false });
  }

  return {
    items,
    files: items.map((i) => i.file),
    packageName: firstZipName ? sanitizePackageFolderName(firstZipName) : null,
    hasZip,
    zipCount,
  };
}

/**
 * Organizes imported files into a dedicated package folder separated by category
 * (`<Pacote>/Models`, `<Pacote>/Textures`, `<Pacote>/Materials`, `<Pacote>/Audio`, etc.)
 * whenever importing a `.zip` package or selecting multiple files at once.
 */
export function buildPackageImportPlan(
  expanded: ExpandedPackageFile[],
  options?: {
    destFolder?: string;
    packageName?: string | null;
    hasZip?: boolean;
    forcePackageFolder?: boolean;
  },
): PackageImportPlan {
  const cleanDest = (options?.destFolder ?? '').replace(/^\/+|\/+$/g, '');
  const isPackage = Boolean(options?.hasZip || expanded.length > 1 || options?.forcePackageFolder);
  const packageFolder = isPackage
    ? inferPackageNameFromItems(expanded, options?.packageName ?? null)
    : '';
  const rootFolder = isPackage
    ? (cleanDest ? `${cleanDest}/${packageFolder}` : packageFolder)
    : cleanDest;

  const usedByFolder = new Map<string, Set<string>>();
  const folderCounts: Partial<Record<PackageAssetCategory, number>> = {};
  const expandSet = new Set<string>();
  const items: PackageImportPlanItem[] = [];

  if (cleanDest) expandSet.add(cleanDest);
  if (rootFolder) expandSet.add(rootFolder);

  for (const entry of expanded) {
    const category = categorizePackageAsset(entry.file.name, entry.file.type);
    const targetDir = isPackage
      ? `${rootFolder}/${category}`
      : (cleanDest || category);

    let used = usedByFolder.get(targetDir);
    if (!used) {
      used = new Set<string>();
      usedByFolder.set(targetDir, used);
    }
    const baseName = getBaseName(entry.file.name);
    const uniqueName = ensureUniqueName(baseName, used);
    const relPath = targetDir ? `${targetDir}/${uniqueName}` : uniqueName;

    folderCounts[category] = (folderCounts[category] ?? 0) + 1;
    if (targetDir) expandSet.add(targetDir);

    items.push({
      file: entry.file,
      sourcePath: entry.sourcePath,
      category,
      relPath,
      isText: isTextPackageFile(uniqueName),
    });
  }

  return {
    isPackage,
    packageFolder,
    rootFolder,
    items,
    folderCounts,
    foldersToExpand: Array.from(expandSet),
  };
}

/**
 * Formats a concise Portuguese breakdown of saved folders (e.g. `Models: 1 · Textures: 4`).
 */
export function formatPackageFolderCounts(counts: Partial<Record<PackageAssetCategory, number>>): string {
  const order: PackageAssetCategory[] = [
    'Models', 'Textures', 'Materials', 'Audio', 'Blueprints', 'Scripts', 'Scenes', 'Animations', 'Outros',
  ];
  const parts: string[] = [];
  for (const cat of order) {
    const n = counts[cat];
    if (n && n > 0) parts.push(`${cat}: ${n}`);
  }
  return parts.join(' · ');
}

/**
 * Writes every file in a `PackageImportPlan` into the project's `res://` filesystem.
 */
export async function persistPackagePlanToProjectFs(
  projectId: string,
  plan: PackageImportPlan,
): Promise<{ savedCount: number; summaryText: string }> {
  let savedCount = 0;
  for (const item of plan.items) {
    if (item.isText) {
      const text = await item.file.text();
      try {
        await createDiskFile(projectId, item.relPath, text);
      } catch {
        await writeDiskFile(projectId, item.relPath, text);
      }
    } else {
      const dataUrl = await fileToDataUrl(item.file);
      await uploadDiskBinary(projectId, item.relPath, dataUrl);
    }
    savedCount += 1;
  }
  return {
    savedCount,
    summaryText: formatPackageFolderCounts(plan.folderCounts),
  };
}

/**
 * Convenience helper used by model import entry points (Studio, MobileStudio, Viewport,
 * PrismAssetStore) so importing a `.zip` or multi-file model batch automatically organizes
 * all files into `res://<Pacote>/Models`, `Textures`, `Materials`, etc.
 */
export async function organizeImportedFilesInProjectFs(
  projectId: string,
  expanded: ExpandedPackageResult,
  destFolder?: string,
): Promise<PackageImportPlan & { summaryText: string }> {
  const plan = buildPackageImportPlan(expanded.items, {
    destFolder,
    packageName: expanded.packageName,
    hasZip: expanded.hasZip,
    forcePackageFolder: expanded.hasZip || expanded.items.length > 1,
  });
  const { summaryText } = await persistPackagePlanToProjectFs(projectId, plan);
  return { ...plan, summaryText };
}

/**
 * Splits a multi-file batch into one load group per primary 3D model when several
 * independent models are selected together, sharing companion textures/MTL/BIN files.
 */
export function splitModelImportGroups(files: File[]): File[][] {
  const primaries = files.filter((f) => isPrimaryModelFile(f.name));
  if (primaries.length <= 1) return [files];
  const companions = files.filter((f) => !isPrimaryModelFile(f.name));
  return primaries.map((primary) => [primary, ...companions]);
}
