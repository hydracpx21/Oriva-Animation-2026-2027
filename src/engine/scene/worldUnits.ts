import type { SceneObject, Vec3 } from '../../types';

/**
 * Canonical 3D world unit definition for ORVIA ENGINE.
 * Every 1.0 unit along X, Y, Z corresponds strictly to 1.0 meter (m).
 */
export const METERS_PER_UNIT = 1;
export const WORLD_UNIT_LABEL = 'm';

export const WORLD_SCALE_REF = {
  humanMaleHeight: 1.85,
  humanFemaleHeight: 1.65,
  humanHeight: 1.85,
  humanMinHeight: 1.60,
  humanMaxHeight: 1.85,
  doorWidth: 0.90,
  doorHeight: 2.10,
  ceilingHeight: 2.80,
  storyHeight: 3.00,
  tableHeight: 0.75,
  chairSeatHeight: 0.45,
  carWidth: 1.85,
  carHeight: 1.40,
  carLength: 4.30,
  treeHeight: 5.20,
} as const;

export type HumanoidGender = 'male' | 'female';

export interface ImportUnitDetection {
  scale: number;
  unitLabel: string;
  reason: string | null;
  isHumanoid: boolean;
  gender: HumanoidGender | null;
}

export interface DetectImportUnitOptions {
  boneNames?: string[];
  fileName?: string;
  extraNames?: string[];
}

const CHARACTER_NAME_RE =
  /(character|personagem|humanoid|humanoide|\bhuman\b|avatar|mannequin|manequim|\bplayer\b|jogador|\bnpc\b|\bhero\b|heroi|herói|warrior|guerreiro|soldier|soldado|knight|cavaleiro|\bguard\b|guarda|zombie|zumbi|skeleton|esqueleto|\brobot\b|\brobo\b|\brobô\b|android|androide|cyborg|ciborgue|ninja|samurai|\bmage\b|\bmago\b|wizard|archer|arqueiro|assassin|assassino|\bmale\b|female|\bman\b|\bwoman\b|homem|mulher|\bboy\b|\bgirl\b|menino|menina|garota|garoto|waifu|lady|queen|princess|witch|maid|\bperson\b|pessoa|mixamo|rigify|readyplayer|metahuman|\bvrm\b|sk_mannequin|skm_manny|skm_quinn|character\d+)/i;

const FEMALE_NAME_RE =
  /(\bgirl\b|\bwoman\b|\bwomen\b|\bfemale\b|\blady\b|\bqueen\b|\bprincess\b|\bwitch\b|\bnun\b|\bmaid\b|\bwife\b|\bmother\b|\bmom\b|\bdaughter\b|\bsister\b|\bheroine\b|\bgoddess\b|\bwaifu\b|\bmulher\b|\bmenina\b|\bgarota\b|\bfeminino\b|\bfeminina\b|\bdama\b|\brainha\b|\bprincesa\b|\bbruxa\b|\bdeusa\b|\bmae\b|\bmãe\b|\bfilha\b|\birma\b|\birmã\b|\besposa\b|\bmoca\b|\bmoça\b|\bquinn\b|\bf\s+avg\b|\bf\s+med\b|\bf\s+tal\b|\bgirl\d+\b|\bfemale\d+\b)/i;

const MALE_NAME_RE =
  /(\bboy\b|\bman\b|\bmen\b|\bmale\b|\bguy\b|\bking\b|\bprince\b|\bhusband\b|\bfather\b|\bdad\b|\bson\b|\bbrother\b|\bhomem\b|\bmenino\b|\bgaroto\b|\bmasculino\b|\bmasculina\b|\brei\b|\bprincipe\b|\bpríncipe\b|\bpai\b|\bfilho\b|\birmao\b|\birmão\b|\bmanny\b|\bm\s+avg\b|\bm\s+med\b|\bm\s+tal\b|\bboy\d+\b|\bmale\d+\b)/i;

const NON_HUMAN_RE =
  /(dragon|dragao|dragão|horse|cavalo|\bdog\b|cachorro|\bcat\b|\bgato\b|wolf|lobo|\bbear\b|urso|\bbird\b|passaro|pássaro|\bfish\b|peixe|spider|aranha|insect|inseto|\btree\b|arvore|árvore|\bcar\b|carro|truck|caminhao|caminhão|building|predio|prédio|house|casa|\bmap\b|mapa|\broom\b|sala|\bcity\b|cidade|bridge|ponte|castle|castelo|tower|torre|arena|terrain|terreno|sword|espada|\bgun\b|\barma\b|rifle|pistol|pistola|\bbow\b|\barco\b|shield|escudo|\bhat\b|chapeu|chapéu|helmet|capacete|chair|cadeira|table|mesa|\bbox\b|caixa|chest|\bbau\b|\bbaú\b|door|porta|lamp|luminaria|prop)/i;

const UNIT_CANDIDATES: Array<{ factor: number; label: string }> = [
  { factor: 1, label: 'm' },
  { factor: 0.01, label: 'cm → m' },
  { factor: 0.001, label: 'mm → m' },
  { factor: 0.0254, label: 'pol → m' },
  { factor: 0.1, label: 'dm → m' },
  { factor: 0.3048, label: 'pés → m' },
  { factor: 10, label: '×10 → m' },
  { factor: 100, label: '×100 → m' },
  { factor: 1000, label: '×1000 → m' },
];

function tokenizeName(raw: string): string {
  return (raw || '')
    .replace(/\.[^.]+$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_\-./\\:|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function collectSearchText(options?: DetectImportUnitOptions): string {
  const parts: string[] = [];
  if (options?.fileName) parts.push(tokenizeName(options.fileName));
  if (options?.extraNames?.length) {
    for (const n of options.extraNames) {
      if (n) parts.push(tokenizeName(n));
    }
  }
  return parts.join(' ');
}

export function formatMeters(value: number, decimals = 2): string {
  const v = Number.isFinite(value) ? value : 0;
  return `${v.toFixed(decimals)} ${WORLD_UNIT_LABEL}`;
}

export function formatDimensionsMeters(size: Vec3, decimals = 2): string {
  const fmt = (n: number) => (Number.isFinite(n) ? Math.abs(n) : 0).toFixed(decimals);
  return `${fmt(size[0])} × ${fmt(size[1])} × ${fmt(size[2])} ${WORLD_UNIT_LABEL}`;
}

/**
 * Computes a strictly uniform scale multiplier so an asset reaches `targetHeight`
 * along Y without deforming X, Y, or Z proportions.
 */
export function uniformScaleForTargetHeight(currentHeight: number, targetHeight: number): number {
  if (!Number.isFinite(currentHeight) || currentHeight <= 1e-5) return 1;
  if (!Number.isFinite(targetHeight) || targetHeight <= 1e-5) return 1;
  return targetHeight / currentHeight;
}

/** Applies one uniform factor to all 3 axes to guarantee zero deformation. */
export function applyUniformScale(scale: Vec3, factor: number): Vec3 {
  const f = Number.isFinite(factor) && factor > 1e-6 ? factor : 1;
  return [scale[0] * f, scale[1] * f, scale[2] * f];
}

/**
 * Detects whether a humanoid character is female or male based on filename,
 * mesh names, material names, and bone names. Defaults to 'male' (1.85 m).
 */
export function detectHumanoidGender(options?: DetectImportUnitOptions): HumanoidGender {
  const fileText = tokenizeName(options?.fileName || '');
  const extraText = (options?.extraNames || []).map(tokenizeName).join(' ');
  const boneText = (options?.boneNames || []).map(tokenizeName).join(' ');

  if (FEMALE_NAME_RE.test(fileText)) return 'female';
  if (MALE_NAME_RE.test(fileText)) return 'male';

  if (FEMALE_NAME_RE.test(extraText)) return 'female';
  if (MALE_NAME_RE.test(extraText)) return 'male';

  if (FEMALE_NAME_RE.test(boneText)) return 'female';
  return 'male';
}

/**
 * Checks whether bone names follow recognizable humanoid rig anatomy
 * (Mixamo, Rigify, Unreal, Unity Humanoid, VRM, ReadyPlayerMe, Godot).
 */
export function hasHumanoidBoneNames(boneNames?: string[]): boolean {
  if (!boneNames || boneNames.length < 4) return false;
  let hasCore = false;
  let hasHead = false;
  let hasArm = false;
  let hasLeg = false;
  for (const raw of boneNames) {
    const n = tokenizeName(raw || '').toLowerCase();
    if (!hasCore && /(hip|pelvis|spine|torso|chest|quadril|coluna|peito)/.test(n)) hasCore = true;
    if (!hasHead && /(head|neck|cabeca|cabeça|pescoco|pescoço)/.test(n)) hasHead = true;
    if (!hasArm && /(shoulder|clavicle|upper\s*arm|fore\s*arm|lower\s*arm|hand|ombro|braco|braço|mao|mão)/.test(n)) hasArm = true;
    if (!hasLeg && /(thigh|up\s*leg|shin|calf|foot|toebase|coxa|canela|panturrilha|\bpe\b|\bpé\b)/.test(n)) hasLeg = true;
  }
  const groups = (hasCore ? 1 : 0) + (hasHead ? 1 : 0) + (hasArm ? 1 : 0) + (hasLeg ? 1 : 0);
  return groups >= 3 || (hasCore && hasLeg && hasHead);
}

/**
 * Identifies whether an imported 3D asset is a humanoid character (rigged or static)
 * while strictly excluding buildings, maps, vehicles, furniture, weapons, and animals.
 */
export function isLikelyHumanoidCharacter(
  boundsSize: Vec3,
  boneCount: number,
  options?: DetectImportUnitOptions,
): boolean {
  const sx = Math.abs(boundsSize[0] || 0);
  const sy = Math.abs(boundsSize[1] || 0);
  const sz = Math.abs(boundsSize[2] || 0);
  if (sy <= 1e-5) return false;

  const fileText = tokenizeName(options?.fileName || '');
  const searchText = collectSearchText(options);
  const explicitChar = CHARACTER_NAME_RE.test(searchText) || FEMALE_NAME_RE.test(searchText) || MALE_NAME_RE.test(searchText);
  const isNonHumanFile = NON_HUMAN_RE.test(fileText);
  if (isNonHumanFile && !CHARACTER_NAME_RE.test(fileText)) return false;

  // Reject clearly flat or ultra-elongated non-human shapes (e.g. roads, carpets, snakes).
  const plausibleProportions = sx <= sy * 2.6 && sz <= sy * 2.0 && sy >= Math.max(sx, sz) * 0.38;

  if (boneCount >= 6) {
    if (options?.boneNames?.length) {
      return hasHumanoidBoneNames(options.boneNames) && plausibleProportions;
    }
    return plausibleProportions;
  }

  return explicitChar && plausibleProportions;
}

/**
 * Detects non-meter export units (cm, mm, inches, dm, feet) and automatically
 * normalizes humanoid characters to exact natural adult heights:
 * - Male / default humanoid: 1.85 m
 * - Female humanoid: 1.65 m
 * Uses a strictly uniform scale factor so geometry, proportions, and rigging stay intact.
 * Non-character assets (buildings, maps, props, vehicles) preserve real meter dimensions.
 */
export function detectImportUnitScale(
  boundsSize: Vec3,
  format: string,
  boneCount: number,
  options?: DetectImportUnitOptions,
): ImportUnitDetection {
  const fmt = (format || '').trim().toLowerCase().replace(/^\./, '');
  const sx = Math.abs(boundsSize[0] || 0);
  const sy = Math.abs(boundsSize[1] || 0);
  const sz = Math.abs(boundsSize[2] || 0);
  const maxDim = Math.max(sx, sy, sz);
  const height = sy > 1e-4 ? sy : maxDim;
  const isHumanoid = isLikelyHumanoidCharacter(boundsSize, boneCount, options);

  if (maxDim <= 1e-5) {
    return { scale: 1, unitLabel: 'm', reason: null, isHumanoid, gender: isHumanoid ? 'male' : null };
  }

  if (isHumanoid) {
    const gender = detectHumanoidGender(options);
    const target = gender === 'female' ? WORLD_SCALE_REF.humanFemaleHeight : WORLD_SCALE_REF.humanMaleHeight;
    const genderLabel = gender === 'female' ? 'feminino' : 'masculino';

    // Keep exact standard unit factor when it already hits the target height within 1.5%.
    for (const u of UNIT_CANDIDATES) {
      const h = height * u.factor;
      if (Math.abs(h - target) / target <= 0.015) {
        if (u.factor === 1) {
          return { scale: 1, unitLabel: 'm', reason: null, isHumanoid: true, gender };
        }
        return {
          scale: u.factor,
          unitLabel: u.label,
          reason: `Personagem ${genderLabel} convertido (${u.label}): ${height.toFixed(2)} → ${h.toFixed(2)} m`,
          isHumanoid: true,
          gender,
        };
      }
    }

    const factor = uniformScaleForTargetHeight(height, target);
    const targetStr = target.toFixed(2).replace('.', ',');
    return {
      scale: factor,
      unitLabel: `auto → ${targetStr} m`,
      reason: `Personagem ${genderLabel} ajustado automaticamente para ${targetStr} m (original: ${height.toFixed(2)} un.)`,
      isHumanoid: true,
      gender,
    };
  }

  // Non-humanoid rigged assets exported in mm / cm / tiny scale
  const hasBones = boneCount >= 6;
  if (hasBones && height >= 1000 && height <= 5000) {
    return {
      scale: 0.001,
      unitLabel: 'mm → m',
      reason: `Rig detectado em milímetros (~${height.toFixed(0)} mm → ${(height * 0.001).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }
  if (hasBones && height >= 80 && height <= 400) {
    return {
      scale: 0.01,
      unitLabel: 'cm → m',
      reason: `Rig detectado em centímetros (~${height.toFixed(0)} cm → ${(height * 0.01).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }
  if (hasBones && height >= 0.005 && height <= 0.04) {
    return {
      scale: 100,
      unitLabel: '×100 → m',
      reason: `Rig muito pequeno (${height.toFixed(3)} → ${(height * 100).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }

  // STL / 3MF CAD formats are almost universally authored in millimeters
  if ((fmt === 'stl' || fmt === '3mf') && maxDim >= 250) {
    return {
      scale: 0.001,
      unitLabel: 'mm → m',
      reason: `Arquivo .${fmt.toUpperCase()} grande detectado em milímetros (${maxDim.toFixed(0)} mm → ${(maxDim * 0.001).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }

  // FBX non-rigged assets exported in cm (common in Maya/3dsMax/Blender FBX exports)
  // Keep normal large maps (> 5000) untouched.
  if (fmt === 'fbx' && !hasBones && maxDim >= 250 && maxDim <= 5000) {
    return {
      scale: 0.01,
      unitLabel: 'cm → m',
      reason: `FBX detectado provavelmente em centímetros (${maxDim.toFixed(0)} → ${(maxDim * 0.01).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }

  // Extreme non-meter millimeter exports for ordinary props/models
  if (maxDim >= 50000) {
    return {
      scale: 0.001,
      unitLabel: 'mm → m',
      reason: `Escala extrema detectada (${maxDim.toFixed(0)} → ${(maxDim * 0.001).toFixed(1)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }

  return { scale: 1, unitLabel: 'm', reason: null, isHumanoid: false, gender: null };
}

/**
 * Returns the full subtree (object + all descendants / bone-attached children) so
 * real-world metric dimensions of armatures, buildings, and groups reflect all meshes inside.
 */
export function collectObjectSubtree(objects: SceneObject[], rootId: string): SceneObject[] {
  const included = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const o of objects) {
      if (included.has(o.id)) continue;
      if (
        (o.parentId && included.has(o.parentId))
        || (o.boneAttachment && included.has(o.boneAttachment.armatureId))
      ) {
        included.add(o.id);
        changed = true;
      }
    }
  }
  return objects.filter((o) => included.has(o.id));
}
