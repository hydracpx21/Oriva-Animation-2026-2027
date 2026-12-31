import type { MaterialData, MeshData, Project, SceneObject, TextureAsset } from '../../types';
import { createMeshObject, defaultMaterial, uid } from '../../lib/utils';

export const CHECKER_GROUND_SIZE = 200;
export const CHECKER_GROUND_TILE_REPEAT = 100; // 2×2 tiles per repeat × 100 = 200 squares (1m × 1m each)
export const CHECKER_GROUND_NAME = 'Chão Quadriculado';

const CHECKER_TEX_NAME = 'Unity_Checker_Gray';
const CHECKER_LIGHT = '#8a8a8a';
const CHECKER_DARK = '#666666';
const CHECKER_SEAM = '#525252';

let cachedDataUrl: string | null = null;

/**
 * Generates a crisp procedural Unity-inspired alternating gray checkerboard texture
 * (2×2 tiles per UV repeat so repeating 100×100 on a 200m × 200m plane yields exact 1m × 1m squares).
 */
export function getUnityCheckerboardDataUrl(): string {
  if (cachedDataUrl) return cachedDataUrl;
  if (typeof document === 'undefined') return '';
  const size = 512;
  const half = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Base light gray
  ctx.fillStyle = CHECKER_LIGHT;
  ctx.fillRect(0, 0, size, size);

  // Alternating dark gray squares
  ctx.fillStyle = CHECKER_DARK;
  ctx.fillRect(0, 0, half, half);
  ctx.fillRect(half, half, half, half);

  // Subtle crisp tile border lines inspired by Unity prototype/reference floors
  ctx.strokeStyle = CHECKER_SEAM;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, size - 2, size - 2);
  ctx.beginPath();
  ctx.moveTo(half, 0);
  ctx.lineTo(half, size);
  ctx.moveTo(0, half);
  ctx.lineTo(size, half);
  ctx.stroke();

  cachedDataUrl = canvas.toDataURL('image/png');
  return cachedDataUrl;
}

/**
 * Ensures the project has a single reusable Unity gray checkerboard TextureAsset
 * without duplicating large PNG strings when multiple reference planes are added.
 */
export function ensureUnityCheckerboardTexture(project: Project): TextureAsset {
  const existing = project.textures.find((t) => t.name === CHECKER_TEX_NAME);
  if (existing) {
    if (!existing.dataUrl) existing.dataUrl = getUnityCheckerboardDataUrl();
    return existing;
  }
  const tex: TextureAsset = {
    id: uid('tex_'),
    name: CHECKER_TEX_NAME,
    dataUrl: getUnityCheckerboardDataUrl(),
    width: 512,
    height: 512,
    flipY: true,
  };
  project.textures.push(tex);
  return tex;
}

/**
 * Finite horizontal ground plane aligned to X/Z axes (Y-up normal) with exact [0..1] UVs.
 * Default size = 200m × 200m centered at the origin so it pairs cleanly with the infinite 3D grid.
 */
export function createCheckerGroundMesh(size = CHECKER_GROUND_SIZE, segments = 1): MeshData {
  const m: MeshData = { positions: [], faces: [], uvs: [] };
  const half = size / 2;
  const n = Math.max(1, segments);
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      m.positions.push(-half + (i / n) * size, 0, -half + (j / n) * size);
      m.uvs!.push(i / n, j / n);
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      // CCW when viewed from +Y so surface normal points straight up (+Y)
      m.faces.push([a, a + n + 1, a + n + 2, a + 1]);
    }
  }
  return m;
}

/**
 * Creates an independent, fully editable PBR material using the Unity gray checkerboard texture.
 * With size=200m and repeat=100 (2×2 tiles per repeat), each square measures exactly 1m × 1m.
 */
export function createCheckerGroundMaterial(
  project: Project,
  name: string,
  tileRepeat = CHECKER_GROUND_TILE_REPEAT,
): MaterialData {
  const tex = ensureUnityCheckerboardTexture(project);
  const mat: MaterialData = {
    ...defaultMaterial(name),
    color: '#ffffff',
    roughness: 0.88,
    metallic: 0,
    doubleSided: true,
    flatShading: false,
    textureId: tex.id,
    textureScale: tileRepeat,
    textureRepeat: [tileRepeat, tileRepeat],
    textureWrap: 'repeat',
  };
  project.materials.push(mat);
  return mat;
}

/**
 * Creates a finite, selectable, editable 200m × 200m Unity-style checkerboard ground SceneObject
 * with its own independent MaterialData so users can edit its texture, UV tiling, color, and transform.
 */
export function createCheckerGroundObject(
  project: Project,
  collectionId: string,
  name = CHECKER_GROUND_NAME,
  size = CHECKER_GROUND_SIZE,
  tileRepeat = CHECKER_GROUND_TILE_REPEAT,
): SceneObject {
  const mat = createCheckerGroundMaterial(project, `${name} Mat`, tileRepeat);
  const mesh = createCheckerGroundMesh(size, 1);
  const obj = createMeshObject({ ...mesh, primitive: 'plane' }, name, collectionId, mat.id);
  obj.transform.position = [0, 0, 0];
  obj.physics = {
    enabled: false,
    bodyType: 'static',
    mass: 0,
    gravity: false,
    isStatic: true,
  };
  return obj;
}
