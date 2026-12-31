import type { SceneObject, Vec3 } from '../../types';
import { detectAnimalSizeSpec } from './animalRealSizes';

/**
 * Canonical 3D world unit definition for PRISM ENGINE.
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

const EXPLICIT_ANTHRO_OR_HUMAN_RE =
  /(\bcharacter\b|personagem|humanoid|humanoide|\bhuman\b|mannequin|manequim|anthro|furry|catgirl|wolfman|sharkman|lizardman|batman|spiderman|\bman\b|\bwoman\b|\bgirl\b|\bboy\b|homem|mulher)/i;

const FEMALE_NAME_RE =
  /(\bgirl\b|\bwoman\b|\bwomen\b|\bfemale\b|\blady\b|\bqueen\b|\bprincess\b|\bwitch\b|\bnun\b|\bmaid\b|\bwife\b|\bmother\b|\bmom\b|\bdaughter\b|\bsister\b|\bheroine\b|\bgoddess\b|\bwaifu\b|\bmulher\b|\bmenina\b|\bgarota\b|\bfeminino\b|\bfeminina\b|\bdama\b|\brainha\b|\bprincesa\b|\bbruxa\b|\bdeusa\b|\bmae\b|\bmãe\b|\bfilha\b|\birma\b|\birmã\b|\besposa\b|\bmoca\b|\bmoça\b|\bquinn\b|\bf\s+avg\b|\bf\s+med\b|\bf\s+tal\b|\bgirl\d+\b|\bfemale\d+\b)/i;

const MALE_NAME_RE =
  /(\bboy\b|\bman\b|\bmen\b|\bmale\b|\bguy\b|\bking\b|\bprince\b|\bhusband\b|\bfather\b|\bdad\b|\bson\b|\bbrother\b|\bhomem\b|\bmenino\b|\bgaroto\b|\bmasculino\b|\bmasculina\b|\brei\b|\bprincipe\b|\bpríncipe\b|\bpai\b|\bfilho\b|\birmao\b|\birmão\b|\bmanny\b|\bm\s+avg\b|\bm\s+med\b|\bm\s+tal\b|\bboy\d+\b|\bmale\d+\b)/i;

const NON_HUMAN_RE =
  /(dragon|dragao|dragão|horse|cavalo|\bdog\b|cachorro|\bcat\b|\bgato\b|wolf|lobo|\bbear\b|urso|\bbird\b|passaro|pássaro|\bfish\b|peixe|spider|aranha|insect|inseto|shark|tubarao|tubarão|white\s*pointer|whitepointer|whale|baleia|orca|dolphin|golfinho|turtle|tartaruga|penguin|pinguim|octopus|polvo|squid|lula|jellyfish|crab|caranguejo|lobster|stingray|manta|seahorse|dinosaur|dinossauro|\bdino\b|tyrannosaurus|trex|t\s*rex|raptor|velociraptor|triceratops|brachiosaurus|diplodocus|stegosaurus|spinosaurus|ankylosaurus|pteranodon|pterodactyl|mosasaurus|plesiosaur|megalodon|elephant|elefante|giraffe|girafa|lion|leao|leão|tiger|tigre|gorilla|gorila|monkey|macaco|chimp|kangaroo|canguru|crocodile|crocodilo|alligator|jacare|jacaré|snake|cobra|serpente|lizard|lagarto|iguana|frog|sapo|rabbit|coelho|bunny|hamster|parrot|papagaio|eagle|aguia|águia|owl|coruja|deer|veado|cervo|fox|raposa|zebra|hippo|rhino|camel|camelo|cow|vaca|pig|porco|sheep|ovelha|goat|cabra|\btree\b|arvore|árvore|\bcar\b|carro|truck|caminhao|caminhão|building|predio|prédio|house|casa|\bmap\b|mapa|\broom\b|sala|\bcity\b|cidade|bridge|ponte|castle|castelo|tower|torre|arena|terrain|terreno|sword|espada|\bgun\b|\barma\b|rifle|pistol|pistola|\bbow\b|\barco\b|shield|escudo|\bhat\b|chapeu|chapéu|helmet|capacete|chair|cadeira|table|mesa|\bbox\b|caixa|chest|\bbau\b|\bbaú\b|door|porta|lamp|luminaria|prop)/i;

const ENVIRONMENT_RE =
  /(\bbuilding\b|\bpredio\b|\bprédio\b|\bhouse\b|\bcasa\b|\bmap\b|\bmapa\b|\broom\b|\bsala\b|\bcity\b|\bcidade\b|\bbridge\b|\bponte\b|\bcastle\b|\bcastelo\b|\btower\b|\btorre\b|\barena\b|\bterrain\b|\bterreno\b|\bstadium\b|\bestadio\b|\bestádio\b|\bgarage\b|\bgaragem\b|\bwarehouse\b|\bgalpao\b|\bgalpão\b|\bstreet\b|\brua\b|\broad\b|\bestrada\b|\bhighway\b|\btrack\b|\bpista\b|\bcircuit\b|\bcircuito\b|\btown\b|\bvila\b|\bvillage\b|\bworld\b|\bmundo\b|\bisland\b|\bilha\b|\bmountain\b|\bmontanha\b|\bforest\b|\bfloresta\b|\bpark\b|\bparque\b|\bdungeon\b|\blevel\b|\bfase\b|\bstage\b|\bcenario\b|\bcenário\b|\benvironment\b|\binterior\b|\bhall\b|\boffice\b|\bescritorio\b|\bkitchen\b|\bcozinha\b|\bbedroom\b|\bquarto\b|\bschool\b|\bescola\b|\bchurch\b|\bigreja\b|\btemple\b|\btemplo\b|\bhangar\b|\bstation\b|\bestacao\b|\bestação\b|\bshowroom\b|\bparking\b|\bestacionamento\b|\baquarium\b|\baquario\b|\baquário\b|\bzoo\b|\bterrarium\b|\bterrario\b|\bhabitat\b|\bmuseum\b|\bmuseu\b|\bdoghouse\b|\bkennel\b|\bstable\b|\bbarn\b)/i;

const TRUCK_RE =
  /(\btruck\b|\bcaminhao\b|\bcaminhão\b|\blorry\b|\bsemi\s*truck\b|\btractor\s*trailer\b|\bfire\s*truck\b|\bfiretruck\b|\bbombeiro\b|\bbus\b|\bonibus\b|\bônibus\b|\bdump\s*truck\b|\bmonster\s*truck\b|\btrailer\b|\bcarreta\b|\bpickup\s*truck\b|\btanker\b)/i;

const VAN_RE =
  /(\bvan\b|\bambulance\b|\bambulancia\b|\bambulância\b|\bminivan\b|\bminibus\b|\bmicroonibus\b|\bsprinter\b|\bcamper\b|\bkombi\b|\bfurgao\b|\bfurgão\b|\bdelivery\s*van\b)/i;

const MOTO_RE =
  /(\bmotorcycle\b|\bmotorbike\b|\bmotocicleta\b|\bmoto\b|\bscooter\b|\bvespa\b|\bbicycle\b|\bbike\b|\bbicicleta\b|\bharley\b|\bducati\b|\byamaha\b|\bkawasaki\b|\bsuzuki\b|\bquad\b|\batv\b|\bchopper\b)/i;

const CAR_RE =
  /(\bcar\b|\bcars\b|\bcarro\b|\bcarros\b|\bvehicle\b|\bvehicles\b|\bveiculo\b|\bveículo\b|\bautomovel\b|\bautomóvel\b|\bautomobile\b|\bsedan\b|\bsuv\b|\bcoupe\b|\bcoupé\b|\bhatchback\b|\bconvertible\b|\broadster\b|\bmuscle\s*car\b|\bsports?\s*car\b|\bsuper\s*car\b|\bhyper\s*car\b|\brace\s*car\b|\bdrift\s*car\b|\btaxi\b|\bpolice\s*car\b|\bviatura\b|\bjeep\b|\bpickup\b|\bpick\s*up\b|\bf1\b|\bformula\s*1?\b|\bkart\b|\bbuggy\b|\brover\b|\bferrari\b|\bporsche\b|\blamborghini\b|\blambo\b|\bbugatti\b|\bmclaren\b|\bbmw\b|\baudi\b|\bmercedes\b|\bamg\b|\bford\b|\bmustang\b|\bcamaro\b|\bcorvette\b|\bdodge\b|\bchallenger\b|\bcharger\b|\bchevrolet\b|\bchevy\b|\btoyota\b|\bsupra\b|\bnissan\b|\bgtr\b|\bskyline\b|\br32\b|\br33\b|\br34\b|\br35\b|\bhonda\b|\bcivic\b|\bnsx\b|\bmazda\b|\brx\s*7\b|\brx\s*8\b|\bmiata\b|\bsubaru\b|\bwrx\b|\bimpreza\b|\bmitsubishi\b|\bevo\b|\blancer\b|\bvolkswagen\b|\bvw\b|\bgolf\b|\bbeetle\b|\bfusca\b|\btesla\b|\bcybertruck\b|\bpagani\b|\bkoenigsegg\b|\baston\s*martin\b|\bbentley\b|\brolls\s*royce\b|\bjaguar\b|\bmaserati\b|\balfa\s*romeo\b|\bfiat\b|\bvolvo\b|\bhyundai\b|\bkia\b|\bpeugeot\b|\brenault\b|\bcitroen\b|\bshelby\b|\bviper\b|\bacura\b|\blexus\b|\binfiniti\b|\bcadillac\b|\bhummer\b|\bwrangler\b|\bbronco\b|\baventador\b|\bhuracan\b|\bchiron\b|\bveyron\b|\bsenna\b|\b911\b|\bgt3\b|\bgt40\b|\bopala\b|\bdelorean\b)/i;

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

const ANIMAL_UNIT_CANDIDATES: Array<{ factor: number; label: string }> = [
  { factor: 0.01, label: 'cm → m' },
  { factor: 0.001, label: 'mm → m' },
  { factor: 0.1, label: 'dm → m' },
  { factor: 0.0254, label: 'pol → m' },
  { factor: 0.3048, label: 'pés → m' },
  { factor: 10, label: '×10 → m' },
  { factor: 100, label: '×100 → m' },
  { factor: 1000, label: '×1000 → m' },
];

type VehicleSpec = { label: string; targetLength: number; minOk: number; maxOk: number };

function detectVehicleSpec(boundsSize: Vec3, options?: DetectImportUnitOptions): VehicleSpec | null {
  const fileText = tokenizeName(options?.fileName || '');
  const extraText = (options?.extraNames || []).map(tokenizeName).join(' ');
  const combined = `${fileText} ${extraText}`.trim();
  if (!combined) return null;

  // Never shrink a whole city/track/garage/environment down to a single car size.
  if (ENVIRONMENT_RE.test(fileText)) return null;

  // Reject clearly non-vehicle upright shapes (e.g. a skyscraper, wall, or gun named "M4").
  const sx = Math.abs(boundsSize[0] || 0);
  const sy = Math.abs(boundsSize[1] || 0);
  const sz = Math.abs(boundsSize[2] || 0);
  const maxHoriz = Math.max(sx, sz);
  if (maxHoriz <= 1e-4) return null;
  if (sy > maxHoriz * 1.35) return null;

  const matchIn = (text: string): VehicleSpec | null => {
    if (TRUCK_RE.test(text)) return { label: 'caminhão/ônibus', targetLength: 8.5, minOk: 5.2, maxOk: 15.0 };
    if (VAN_RE.test(text)) return { label: 'van', targetLength: 5.2, minOk: 3.8, maxOk: 7.2 };
    if (MOTO_RE.test(text)) return { label: 'moto/bicicleta', targetLength: 2.1, minOk: 1.4, maxOk: 3.0 };
    if (CAR_RE.test(text)) return { label: 'carro', targetLength: WORLD_SCALE_REF.carLength, minOk: 3.0, maxOk: 6.2 };
    return null;
  };

  const fromFile = matchIn(fileText);
  if (fromFile) return fromFile;

  // Only fall back to internal mesh/material names when not inside an environment file.
  if (!ENVIRONMENT_RE.test(extraText)) {
    const fromExtra = matchIn(extraText);
    if (fromExtra) return fromExtra;
  }
  return null;
}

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
  const explicitAnthro = EXPLICIT_ANTHRO_OR_HUMAN_RE.test(fileText);
  const isNonHumanFile = NON_HUMAN_RE.test(fileText);
  if (isNonHumanFile && !explicitAnthro) return false;

  if (!explicitAnthro && detectAnimalSizeSpec(boundsSize, {
    fileName: options?.fileName,
    extraNames: [...(options?.extraNames ?? []), ...(options?.boneNames ?? [])],
    boneCount,
    environmentRe: ENVIRONMENT_RE,
  })) {
    return false;
  }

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
 * normalizes imported assets to real-world metric scale (1 unit = 1 m):
 * - Humanoid characters: 1.85 m (male/default), 1.65 m (female)
 * - Animals (marine, pets, dinosaurs, wildlife, birds, reptiles, arthropods): real-world species meters
 * - Cars & vehicles: ~4.30 m (cars), ~5.20 m (vans), ~8.50 m (trucks/buses), ~2.10 m (bikes)
 * - Non-meter cm/mm exports across ALL 3D formats (GLB, glTF, FBX, OBJ, DAE, STL, 3MF, PLY)
 * Always uses a strictly uniform scale factor so geometry, proportions, and rigging stay intact.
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
  const maxHoriz = Math.max(sx, sz);
  const height = sy > 1e-4 ? sy : maxDim;
  const fileText = tokenizeName(options?.fileName || '');
  const explicitAnthro = EXPLICIT_ANTHRO_OR_HUMAN_RE.test(fileText);

  if (maxDim <= 1e-5) {
    const isHumanoidZero = isLikelyHumanoidCharacter(boundsSize, boneCount, options);
    return { scale: 1, unitLabel: 'm', reason: null, isHumanoid: isHumanoidZero, gender: isHumanoidZero ? 'male' : null };
  }

  // Real-world animals (marine life, pets, dinosaurs, land mammals, birds, reptiles, insects).
  if (!explicitAnthro) {
    const animalMatch = detectAnimalSizeSpec(boundsSize, {
      fileName: options?.fileName,
      extraNames: [...(options?.extraNames ?? []), ...(options?.boneNames ?? [])],
      boneCount,
      environmentRe: ENVIRONMENT_RE,
    });
    if (animalMatch) {
      const { spec, targetSize, minOk, maxOk, measured, axisLabel } = animalMatch;
      if (measured >= minOk && measured <= maxOk) {
        return { scale: 1, unitLabel: 'm', reason: null, isHumanoid: false, gender: null };
      }
      for (const u of ANIMAL_UNIT_CANDIDATES) {
        const scaled = measured * u.factor;
        if (scaled >= minOk && scaled <= maxOk) {
          return {
            scale: u.factor,
            unitLabel: u.label,
            reason: `Escala real de ${spec.label} (${axisLabel} ${u.label}): ${measured.toFixed(2)} → ${scaled.toFixed(2)} m`,
            isHumanoid: false,
            gender: null,
          };
        }
      }
      const factor = targetSize / measured;
      const targetStr = targetSize < 0.1
        ? `${(targetSize * 100).toFixed(1).replace('.', ',')} cm`
        : `${targetSize.toFixed(2).replace('.', ',')} m`;
      return {
        scale: factor,
        unitLabel: `auto → ${targetStr}`,
        reason: `Escala real de ${spec.label} ajustada (${axisLabel}: ${measured.toFixed(2)} un. → ${targetStr})`,
        isHumanoid: false,
        gender: null,
      };
    }
  }

  const isHumanoid = isLikelyHumanoidCharacter(boundsSize, boneCount, options);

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

  // Vehicles (cars, vans, trucks, buses, motorcycles) — always real-world metric length.
  const vehicleSpec = detectVehicleSpec(boundsSize, options);
  if (vehicleSpec) {
    if (maxHoriz >= vehicleSpec.minOk && maxHoriz <= vehicleSpec.maxOk) {
      return { scale: 1, unitLabel: 'm', reason: null, isHumanoid: false, gender: null };
    }
    // Prefer an exact standard unit conversion when it hits real-world vehicle range.
    for (const u of UNIT_CANDIDATES) {
      if (u.factor === 1) continue;
      const len = maxHoriz * u.factor;
      if (len >= vehicleSpec.minOk && len <= vehicleSpec.maxOk) {
        return {
          scale: u.factor,
          unitLabel: u.label,
          reason: `Escala real de ${vehicleSpec.label} (${u.label}): ${maxHoriz.toFixed(2)} → ${len.toFixed(2)} m`,
          isHumanoid: false,
          gender: null,
        };
      }
    }
    const factor = vehicleSpec.targetLength / maxHoriz;
    const targetStr = vehicleSpec.targetLength.toFixed(2).replace('.', ',');
    return {
      scale: factor,
      unitLabel: `auto → ${targetStr} m`,
      reason: `Escala real de ${vehicleSpec.label} ajustada para ${targetStr} m (original: ${maxHoriz.toFixed(2)} un.)`,
      isHumanoid: false,
      gender: null,
    };
  }

  // Non-humanoid rigged assets exported in mm / cm / decimeters / tiny 0.01/0.001 scale
  const hasBones = boneCount >= 4;
  if (hasBones && maxDim >= 1000 && maxDim < 50000) {
    return {
      scale: 0.001,
      unitLabel: 'mm → m',
      reason: `Rig detectado em milímetros (~${maxDim.toFixed(0)} mm → ${(maxDim * 0.001).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }
  if (hasBones && maxDim >= 25 && maxDim < 1000) {
    return {
      scale: 0.01,
      unitLabel: 'cm → m',
      reason: `Rig detectado em centímetros (~${maxDim.toFixed(0)} cm → ${(maxDim * 0.01).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }
  if (hasBones && maxDim > 1e-5 && maxDim <= 0.0045) {
    return {
      scale: 1000,
      unitLabel: '×1000 → m',
      reason: `Rig minúsculo detectado (${maxDim.toFixed(4)} → ${(maxDim * 1000).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }
  if (hasBones && maxDim > 0.0045 && maxDim <= 0.055) {
    return {
      scale: 100,
      unitLabel: '×100 → m',
      reason: `Rig muito pequeno (${maxDim.toFixed(3)} → ${(maxDim * 100).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }
  if (hasBones && maxDim > 0.055 && maxDim <= 0.12) {
    return {
      scale: 10,
      unitLabel: '×10 → m',
      reason: `Rig reduzido (${maxDim.toFixed(3)} → ${(maxDim * 10).toFixed(2)} m)`,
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

  const isEnv = ENVIRONMENT_RE.test(fileText);

  // Extreme non-meter millimeter exports (including large environments authored in mm)
  if (maxDim >= 50000) {
    return {
      scale: 0.001,
      unitLabel: 'mm → m',
      reason: `Escala extrema detectada (${maxDim.toFixed(0)} → ${(maxDim * 0.001).toFixed(1)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }

  // Environments explicitly named as maps/cities/buildings only downscale when absurdly oversized (cm export).
  if (isEnv) {
    if (maxDim >= 5000) {
      return {
        scale: 0.01,
        unitLabel: 'cm → m',
        reason: `Cenário grande detectado em centímetros (${maxDim.toFixed(0)} → ${(maxDim * 0.01).toFixed(1)} m)`,
        isHumanoid: false,
        gender: null,
      };
    }
    return { scale: 1, unitLabel: 'm', reason: null, isHumanoid: false, gender: null };
  }

  // Generic non-environment 3D models (GLB, glTF, FBX, OBJ, DAE, PLY) exported in mm, cm, or tiny 0.01/0.001 scale
  if (maxDim > 1e-5 && maxDim <= 0.0045) {
    return {
      scale: 1000,
      unitLabel: '×1000 → m',
      reason: `Modelo minúsculo detectado (${maxDim.toFixed(4)} → ${(maxDim * 1000).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }
  if (maxDim > 0.0045 && maxDim <= 0.045) {
    return {
      scale: 100,
      unitLabel: '×100 → m',
      reason: `Modelo muito pequeno (${maxDim.toFixed(3)} → ${(maxDim * 100).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }
  if (maxDim >= 2000 && maxDim < 50000) {
    return {
      scale: 0.001,
      unitLabel: 'mm → m',
      reason: `Modelo detectado em milímetros (${maxDim.toFixed(0)} mm → ${(maxDim * 0.001).toFixed(2)} m)`,
      isHumanoid: false,
      gender: null,
    };
  }
  if (maxDim >= 40 && maxDim < 2000) {
    return {
      scale: 0.01,
      unitLabel: 'cm → m',
      reason: `Modelo detectado em centímetros (${maxDim.toFixed(0)} cm → ${(maxDim * 0.01).toFixed(2)} m)`,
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
