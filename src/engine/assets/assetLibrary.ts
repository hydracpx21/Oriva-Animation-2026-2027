import type {
  ActionData, AssetCategory, AssetLibraryItem, ID, MaterialData, MeshData, Project, SceneObject, TextureAsset, Track, Vec3,
} from '../../types';
import {
  cone, cube, cylinder, icosphere, mergeMeshes, torus, transformMesh, uvSphere,
} from '../geometry/meshData';
import {
  boneId, createHumanoidArmature, createMannequinMesh, skinBinding,
} from '../rig/humanoid';
import { baseObject, cloneObjectDeep, defaultMaterial, uid } from '../../lib/utils';

function makeMat(name: string, color: string, roughness = 0.45, metallic = 0.08, emissive = '#000000', emissiveIntensity = 0): MaterialData {
  const mat = defaultMaterial(name);
  mat.color = color;
  mat.roughness = roughness;
  mat.metallic = metallic;
  mat.emissive = emissive;
  mat.emissiveIntensity = emissiveIntensity;
  return mat;
}

function makeMeshObj(
  id: string,
  name: string,
  mesh: MeshData,
  materialId: string,
  pos: Vec3 = [0, 0, 0],
  rot: Vec3 = [0, 0, 0],
  scale: Vec3 = [1, 1, 1],
  parentId: string | null = null,
): SceneObject {
  const obj = baseObject('mesh', name, 'col_default');
  obj.id = id;
  obj.parentId = parentId;
  obj.transform = { position: pos, rotation: rot, scale };
  obj.mesh = { ...mesh, primitive: 'custom', materialId };
  return obj;
}

function statsFor(objects: SceneObject[], actions: ActionData[] = []): AssetLibraryItem['stats'] {
  let verts = 0;
  let faces = 0;
  let bones = 0;
  for (const o of objects) {
    if (o.mesh) {
      verts += Math.floor(o.mesh.positions.length / 3);
      faces += o.mesh.faces.length;
    }
    if (o.armature) bones += o.armature.bones.length;
  }
  return { objects: objects.length, verts, faces, bones, clips: actions.length };
}

function buildCapMesh(): MeshData {
  const crown = transformMesh(uvSphere(0.125, 18, 12), [0, 0.03, -0.01], [0, 0, 0], [1, 0.72, 1.05]);
  const brim = transformMesh(cylinder(0.12, 0.125, 0.014, 16, 1, true), [0, 0.006, 0.085], [0.08, 0, 0], [1, 1, 0.85]);
  const button = transformMesh(uvSphere(0.014, 8, 6), [0, 0.118, -0.01], [0, 0, 0], [1, 1, 1]);
  return mergeMeshes([{ mesh: crown }, { mesh: brim }, { mesh: button }]);
}

function buildVisorMesh(): MeshData {
  const glass = transformMesh(cube(0.175, 1), [0, 0.01, 0.108], [0, 0, 0], [1, 0.28, 0.18]);
  const strap = transformMesh(torus(0.115, 0.012, 16, 8), [0, 0.01, 0.0], [Math.PI / 2, 0, 0], [1.02, 1.0, 1.0]);
  return mergeMeshes([{ mesh: glass }, { mesh: strap }]);
}

function buildCrownMesh(): MeshData {
  const band = transformMesh(cylinder(0.112, 0.105, 0.045, 16, 1, true), [0, 0.02, 0], [0, 0, 0], [1, 1, 1]);
  const spikes: Array<{ mesh: MeshData; pos: Vec3 }> = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    spikes.push({
      mesh: cone(0.024, 0.075, 8),
      pos: [Math.cos(a) * 0.104, 0.07, Math.sin(a) * 0.104],
    });
  }
  return mergeMeshes([{ mesh: band }, ...spikes]);
}

function buildHeadphonesMesh(): MeshData {
  const arc = transformMesh(torus(0.135, 0.015, 20, 8), [0, 0.04, 0], [0, 0, 0], [1, 1.05, 0.7]);
  const earL = transformMesh(cylinder(0.046, 0.046, 0.032, 14, 1, true), [0.128, 0.01, 0], [0, 0, Math.PI / 2], [1, 1, 1]);
  const earR = transformMesh(cylinder(0.046, 0.046, 0.032, 14, 1, true), [-0.128, 0.01, 0], [0, 0, Math.PI / 2], [1, 1, 1]);
  return mergeMeshes([{ mesh: arc }, { mesh: earL }, { mesh: earR }]);
}

function buildSwordMesh(): MeshData {
  const blade = transformMesh(cube(0.055, 1), [0, 0.44, 0], [0, 0, 0], [1, 13.5, 0.28]);
  const guard = transformMesh(cube(0.22, 1), [0, 0.07, 0], [0, 0, 0], [1, 0.12, 0.24]);
  const grip = transformMesh(cylinder(0.018, 0.016, 0.17, 10, 1, true), [0, -0.02, 0], [0, 0, 0], [1, 1, 1]);
  const pommel = transformMesh(uvSphere(0.028, 10, 8), [0, -0.115, 0], [0, 0, 0], [1, 1, 1]);
  return mergeMeshes([{ mesh: blade }, { mesh: guard }, { mesh: grip }, { mesh: pommel }]);
}

function buildShieldMesh(): MeshData {
  const body = transformMesh(cylinder(0.26, 0.24, 0.04, 12, 1, true), [0, 0, 0], [Math.PI / 2, 0, 0], [0.85, 1, 1.15]);
  const boss = transformMesh(uvSphere(0.075, 12, 8), [0, 0, 0.025], [0, 0, 0], [1, 1, 0.55]);
  return mergeMeshes([{ mesh: body }, { mesh: boss }]);
}

function buildBackpackMesh(): MeshData {
  const main = transformMesh(cube(0.24, 1), [0, 0.04, -0.16], [0, 0, 0], [1, 1.35, 0.55]);
  const pocket = transformMesh(cube(0.18, 1), [0, -0.02, -0.235], [0, 0, 0], [1, 0.72, 0.35]);
  const strapL = transformMesh(cube(0.036, 1), [0.085, 0.05, -0.05], [0, 0, 0], [1, 1.2, 0.7]);
  const strapR = transformMesh(cube(0.036, 1), [-0.085, 0.05, -0.05], [0, 0, 0], [1, 1.2, 0.7]);
  return mergeMeshes([{ mesh: main }, { mesh: pocket }, { mesh: strapL }, { mesh: strapR }]);
}

function buildArmorChestMesh(): MeshData {
  const front = transformMesh(cube(0.32, 1), [0, 0.07, 0.09], [0, 0, 0], [1, 0.92, 0.22]);
  const back = transformMesh(cube(0.30, 1), [0, 0.07, -0.09], [0, 0, 0], [1, 0.88, 0.2]);
  const padL = transformMesh(uvSphere(0.09, 12, 8), [0.22, 0.16, 0], [0, 0, -0.25], [1.1, 0.55, 0.95]);
  const padR = transformMesh(uvSphere(0.09, 12, 8), [-0.22, 0.16, 0], [0, 0, 0.25], [1.1, 0.55, 0.95]);
  return mergeMeshes([{ mesh: front }, { mesh: back }, { mesh: padL }, { mesh: padR }]);
}

function buildTableMesh(): MeshData {
  const top = transformMesh(cube(1.4, 1), [0, 0.73, 0], [0, 0, 0], [1, 0.0285, 0.68]);
  const leg = (x: number, z: number) => ({
    mesh: transformMesh(cylinder(0.032, 0.025, 0.71, 10, 1, true), [x, 0.355, z], [0, 0, 0], [1, 1, 1]),
  });
  return mergeMeshes([{ mesh: top }, leg(0.58, 0.38), leg(-0.58, 0.38), leg(0.58, -0.38), leg(-0.58, -0.38)]);
}

function buildChairMesh(): MeshData {
  const seat = transformMesh(cube(0.5, 1), [0, 0.45, 0], [0, 0, 0], [1, 0.12, 1]);
  const back = transformMesh(cube(0.48, 1), [0, 0.74, -0.22], [0, 0, 0], [1, 1.05, 0.12]);
  const leg = (x: number, z: number) => ({
    mesh: transformMesh(cylinder(0.024, 0.018, 0.44, 8, 1, true), [x, 0.22, z], [0, 0, 0], [1, 1, 1]),
  });
  return mergeMeshes([{ mesh: seat }, { mesh: back }, leg(0.2, 0.2), leg(-0.2, 0.2), leg(0.2, -0.2), leg(-0.2, -0.2)]);
}

function buildTreeMesh(): MeshData {
  const trunk = transformMesh(cylinder(0.18, 0.28, 2.2, 8, 1, true), [0, 1.1, 0], [0, 0, 0], [1, 1, 1]);
  const c1 = transformMesh(cone(1.45, 2.1, 9), [0, 2.7, 0], [0, 0, 0], [1, 1, 1]);
  const c2 = transformMesh(cone(1.12, 1.85, 9), [0, 3.7, 0], [0, 0, 0], [1, 1, 1]);
  const c3 = transformMesh(cone(0.75, 1.4, 9), [0, 4.5, 0], [0, 0, 0], [1, 1, 1]);
  return mergeMeshes([{ mesh: trunk }, { mesh: c1 }, { mesh: c2 }, { mesh: c3 }]);
}

function buildCrateMesh(): MeshData {
  const core = cube(1, 1);
  const frameX = transformMesh(cube(1.06, 1), [0, 0.44, 0], [0, 0, 0], [1, 0.12, 1.06]);
  const frameB = transformMesh(cube(1.06, 1), [0, -0.44, 0], [0, 0, 0], [1, 0.12, 1.06]);
  return mergeMeshes([{ mesh: core }, { mesh: frameX }, { mesh: frameB }]);
}

function buildCharacterAsset(withGear: boolean): AssetLibraryItem {
  const armId = withGear ? 'lib_char_hero_arm' : 'lib_char_base_arm';
  const bodyMat = makeMat(withGear ? 'Traje Herói' : 'Manequim Studio', withGear ? '#39465e' : '#cfd5e2', 0.42, 0.12);
  const armObj: SceneObject = {
    ...baseObject('armature', withGear ? 'Personagem Equipado' : 'Personagem Base', 'col_default'),
    id: armId,
    armature: createHumanoidArmature(),
  };
  const bodyObj: SceneObject = {
    ...baseObject('mesh', 'Corpo Principal', 'col_default'),
    id: `${armId}_body`,
    parentId: armId,
    mesh: { ...createMannequinMesh(), primitive: 'mannequin', materialId: bodyMat.id },
    skin: skinBinding(armId, 4),
  };

  const objects: SceneObject[] = [armObj, bodyObj];
  const materials: MaterialData[] = [bodyMat];

  if (withGear) {
    const visorMat = makeMat('Visor Ciano', '#35d6c8', 0.12, 0.85, '#19988d', 0.7);
    const packMat = makeMat('Mochila Laranja', '#d97736', 0.55, 0.08);
    const bladeMat = makeMat('Aço Energia', '#dbe4ff', 0.18, 0.9, '#8b7cff', 0.35);
    materials.push(visorMat, packMat, bladeMat);

    const visorObj = makeMeshObj(`${armId}_visor`, 'Óculos Visor', buildVisorMesh(), visorMat.id, [0, 0.135, 0], [0, 0, 0], [1, 1, 1], armId);
    visorObj.boneAttachment = { armatureId: armId, boneId: boneId('head') };

    const packObj = makeMeshObj(`${armId}_pack`, 'Mochila Tática', buildBackpackMesh(), packMat.id, [0, 0.09, 0], [0, 0, 0], [1, 1, 1], armId);
    packObj.boneAttachment = { armatureId: armId, boneId: boneId('chest') };

    const swordObj = makeMeshObj(`${armId}_sword`, 'Espada Longa', buildSwordMesh(), bladeMat.id, [0, 0.08, 0.03], [Math.PI / 2, 0, 0], [0.85, 0.85, 0.85], armId);
    swordObj.boneAttachment = { armatureId: armId, boneId: boneId('hand.R') };

    objects.push(visorObj, packObj, swordObj);
  }

  return {
    id: withGear ? 'builtin_char_hero' : 'builtin_char_base',
    name: withGear ? 'Personagem Modular + Equipamentos' : 'Personagem Humanoide (Rig)',
    category: 'characters',
    description: withGear
      ? 'Esqueleto humanoide completo com malha skinned + visor, mochila e espada acoplados aos ossos.'
      : 'Esqueleto humanoide completo de 48 ossos pronto para animar e acoplar componentes.',
    tags: ['personagem', 'rig', 'humanoide', 'esqueleto'],
    builtin: true,
    objects,
    materials,
    textures: [],
    actions: [],
    stats: statsFor(objects),
    createdAt: 1,
  };
}

let cachedBuiltins: AssetLibraryItem[] | null = null;

export function getBuiltinAssetLibrary(): AssetLibraryItem[] {
  if (cachedBuiltins) return cachedBuiltins;

  const singleAsset = (
    id: string,
    name: string,
    category: AssetCategory,
    description: string,
    tags: string[],
    mesh: MeshData,
    mat: MaterialData,
    suggestedBone?: ID,
    pos: Vec3 = [0, 0, 0],
  ): AssetLibraryItem => {
    const obj = makeMeshObj(`${id}_obj`, name, mesh, mat.id, pos);
    const objects = [obj];
    return {
      id,
      name,
      category,
      description,
      tags,
      builtin: true,
      suggestedBone,
      objects,
      materials: [mat],
      textures: [],
      actions: [],
      stats: statsFor(objects),
      createdAt: 1,
    };
  };

  cachedBuiltins = [
    buildCharacterAsset(true),
    buildCharacterAsset(false),
    singleAsset(
      'builtin_acc_cap',
      'Boné Urbano',
      'accessories',
      'Aba frontal curvada pronta para encaixe na cabeça.',
      ['cabeça', 'chapéu', 'boné'],
      buildCapMesh(),
      makeMat('Tecido Boné', '#e15b4f', 0.72, 0.02),
      boneId('head'),
      [0, 0.19, 0],
    ),
    singleAsset(
      'builtin_acc_visor',
      'Óculos Visor',
      'accessories',
      'Visor futurista com haste envolvente.',
      ['óculos', 'visor', 'cabeça'],
      buildVisorMesh(),
      makeMat('Visor Ciano', '#35d6c8', 0.12, 0.85, '#19988d', 0.65),
      boneId('head'),
      [0, 0.13, 0],
    ),
    singleAsset(
      'builtin_acc_crown',
      'Coroa Real',
      'accessories',
      'Coroa metálica polida para cabeça.',
      ['coroa', 'ouro', 'cabeça'],
      buildCrownMesh(),
      makeMat('Ouro Polido', '#f3c14b', 0.2, 0.92),
      boneId('head'),
      [0, 0.22, 0],
    ),
    singleAsset(
      'builtin_acc_headphones',
      'Fone Studio',
      'accessories',
      'Headphone acústico encaixado sobre o crânio.',
      ['fone', 'áudio', 'cabeça'],
      buildHeadphonesMesh(),
      makeMat('Grafite Fone', '#283044', 0.35, 0.45),
      boneId('head'),
      [0, 0.14, 0],
    ),
    singleAsset(
      'builtin_acc_sword',
      'Espada Longa',
      'accessories',
      'Lâmina estilizada alinhada para empunhadura na mão direita.',
      ['espada', 'arma', 'mão'],
      buildSwordMesh(),
      makeMat('Lâmina Aço', '#dfe6f5', 0.18, 0.92),
      boneId('hand.R'),
      [0, 0.08, 0.03],
    ),
    singleAsset(
      'builtin_acc_shield',
      'Escudo Tático',
      'accessories',
      'Escudo compacto para antebraço ou mão esquerda.',
      ['escudo', 'defesa', 'mão'],
      buildShieldMesh(),
      makeMat('Liga Escudo', '#4c7be8', 0.32, 0.65),
      boneId('hand.L'),
      [0.08, 0.02, 0.05],
    ),
    singleAsset(
      'builtin_cloth_backpack',
      'Mochila Aventura',
      'clothing',
      'Mochila com bolso frontal e alças para encaixe no tórax.',
      ['mochila', 'roupa', 'peito'],
      buildBackpackMesh(),
      makeMat('Lona Mochila', '#d97736', 0.65, 0.04),
      boneId('chest'),
      [0, 0.08, 0],
    ),
    singleAsset(
      'builtin_cloth_armor',
      'Colete & Ombreiras',
      'clothing',
      'Peitoral tático com ombreiras leves para tórax.',
      ['armadura', 'colete', 'peito'],
      buildArmorChestMesh(),
      makeMat('Blindagem Grafite', '#475569', 0.28, 0.78),
      boneId('chest'),
      [0, 0.05, 0],
    ),
    singleAsset(
      'builtin_prop_table',
      'Mesa Minimalista',
      'props',
      'Mesa de estúdio em proporção humana.',
      ['mesa', 'cenário', 'prop'],
      buildTableMesh(),
      makeMat('Carvalho Escuro', '#7a5234', 0.58, 0.04),
    ),
    singleAsset(
      'builtin_prop_chair',
      'Cadeira Estilizada',
      'props',
      'Cadeira ergonômica proporcional ao personagem base.',
      ['cadeira', 'cenário', 'prop'],
      buildChairMesh(),
      makeMat('Estofado Cinza', '#535e73', 0.62, 0.08),
    ),
    singleAsset(
      'builtin_prop_tree',
      'Árvore Low-Poly',
      'props',
      'Árvore cônica para composição rápida de ambiente.',
      ['árvore', 'natureza', 'cenário'],
      buildTreeMesh(),
      makeMat('Folhagem Pinheiro', '#388e5b', 0.72, 0.02),
    ),
    singleAsset(
      'builtin_prop_crate',
      'Caixa Industrial',
      'props',
      'Contêiner modular com molduras estruturais.',
      ['caixa', 'prop', 'industrial'],
      buildCrateMesh(),
      makeMat('Metal Industrial', '#5e6b7e', 0.38, 0.52),
      undefined,
      [0, 0.5, 0],
    ),
    singleAsset(
      'builtin_prim_ico',
      'Esfera Geodésica',
      'primitives',
      'Icoesfera de 1,0 m subdividida para escultura e modelagem.',
      ['primitiva', 'esfera'],
      icosphere(0.5, 2),
      makeMat('Argila Escultura', '#c4cad8', 0.52, 0.04),
      undefined,
      [0, 0.5, 0],
    ),
    singleAsset(
      'builtin_prim_torus',
      'Anel Torus',
      'primitives',
      'Torus suave em escala métrica (1,04 m) pronto para modificadores.',
      ['primitiva', 'torus'],
      torus(0.4, 0.12, 28, 16),
      makeMat('Cerâmica Neutra', '#b8c3d9', 0.34, 0.14),
      undefined,
      [0, 0.4, 0],
    ),
  ];

  return cachedBuiltins;
}

export function instantiateAssetItem(
  item: AssetLibraryItem,
  collectionId: ID,
  options?: {
    targetParentId?: ID | null;
    boneAttachment?: { armatureId: ID; boneId: ID };
    positionOffset?: Vec3;
  },
): { objects: SceneObject[]; materials: MaterialData[]; textures: TextureAsset[]; actions: ActionData[] } {
  const matIdMap = new Map<ID, ID>();
  const materials: MaterialData[] = item.materials.map((m) => {
    const cloned = cloneObjectDeep(m);
    const nextId = uid('mat_');
    matIdMap.set(m.id, nextId);
    cloned.id = nextId;
    return cloned;
  });

  const texIdMap = new Map<ID, ID>();
  const textures: TextureAsset[] = item.textures.map((t) => {
    const cloned = cloneObjectDeep(t);
    const nextId = uid('tex_');
    texIdMap.set(t.id, nextId);
    cloned.id = nextId;
    return cloned;
  });

  // Remap texture IDs inside cloned materials
  for (const m of materials) {
    if (m.textureId && texIdMap.has(m.textureId)) m.textureId = texIdMap.get(m.textureId)!;
    if (m.normalTextureId && texIdMap.has(m.normalTextureId)) m.normalTextureId = texIdMap.get(m.normalTextureId)!;
    if (m.roughnessTextureId && texIdMap.has(m.roughnessTextureId)) m.roughnessTextureId = texIdMap.get(m.roughnessTextureId)!;
    if (m.metalnessTextureId && texIdMap.has(m.metalnessTextureId)) m.metalnessTextureId = texIdMap.get(m.metalnessTextureId)!;
    if (m.emissiveTextureId && texIdMap.has(m.emissiveTextureId)) m.emissiveTextureId = texIdMap.get(m.emissiveTextureId)!;
  }

  const objIdMap = new Map<ID, ID>();
  for (const o of item.objects) objIdMap.set(o.id, uid('obj_'));

  const objects: SceneObject[] = item.objects.map((orig) => {
    const o = cloneObjectDeep(orig);
    o.id = objIdMap.get(orig.id)!;
    o.collectionId = collectionId;
    const isRoot = !orig.parentId || !objIdMap.has(orig.parentId);
    if (isRoot) {
      if (options?.boneAttachment) {
        o.parentId = options.boneAttachment.armatureId;
        o.boneAttachment = { ...options.boneAttachment };
      } else {
        o.parentId = options?.targetParentId ?? null;
        if (orig.boneAttachment && objIdMap.has(orig.boneAttachment.armatureId)) {
          o.boneAttachment = {
            armatureId: objIdMap.get(orig.boneAttachment.armatureId)!,
            boneId: orig.boneAttachment.boneId,
          };
        } else {
          o.boneAttachment = undefined;
        }
      }
      if (options?.positionOffset && !options?.boneAttachment) {
        o.transform.position = [
          o.transform.position[0] + options.positionOffset[0],
          o.transform.position[1] + options.positionOffset[1],
          o.transform.position[2] + options.positionOffset[2],
        ];
      }
    } else {
      o.parentId = objIdMap.get(orig.parentId!)!;
      if (orig.boneAttachment) {
        o.boneAttachment = {
          armatureId: objIdMap.get(orig.boneAttachment.armatureId) ?? orig.boneAttachment.armatureId,
          boneId: orig.boneAttachment.boneId,
        };
      }
    }
    if (o.mesh?.materialId && matIdMap.has(o.mesh.materialId)) {
      o.mesh.materialId = matIdMap.get(o.mesh.materialId)!;
    }
    if (o.skin && objIdMap.has(o.skin.armatureId)) {
      o.skin.armatureId = objIdMap.get(o.skin.armatureId)!;
    }
    return o;
  });

  const actions: ActionData[] = item.actions.map((act) => {
    const cloned = cloneObjectDeep(act);
    cloned.id = uid('act_');
    cloned.tracks = cloned.tracks.map((tr: Track) => ({
      ...tr,
      id: uid('trk_'),
      targetId: objIdMap.get(tr.targetId) ?? tr.targetId,
    }));
    return cloned;
  });

  return { objects, materials, textures, actions };
}

export function buildLibraryItemFromSelection(
  project: Project,
  selectedIds: ID[],
  name: string,
  category: AssetCategory,
  thumbnail?: string,
  suggestedBone?: ID,
): AssetLibraryItem {
  const includeIds = new Set<ID>(selectedIds);
  let added = true;
  while (added) {
    added = false;
    for (const o of project.objects) {
      if (includeIds.has(o.id)) continue;
      if ((o.parentId && includeIds.has(o.parentId)) || (o.boneAttachment && includeIds.has(o.boneAttachment.armatureId))) {
        includeIds.add(o.id);
        added = true;
      }
    }
  }
  const picked = project.objects.filter((o) => includeIds.has(o.id));
  const rootIds = new Set(picked.map((o) => o.id));
  const objects = picked.map((o) => {
    const c = cloneObjectDeep(o);
    if (c.parentId && !rootIds.has(c.parentId)) c.parentId = null;
    if (c.boneAttachment && !rootIds.has(c.boneAttachment.armatureId)) c.boneAttachment = undefined;
    return c;
  });

  const matIds = new Set<ID>();
  for (const o of objects) {
    if (o.mesh?.materialId) matIds.add(o.mesh.materialId);
  }
  const materials = project.materials.filter((m) => matIds.has(m.id)).map((m) => cloneObjectDeep(m));

  const texIds = new Set<ID>();
  for (const m of materials) {
    if (m.textureId) texIds.add(m.textureId);
    if (m.normalTextureId) texIds.add(m.normalTextureId);
    if (m.roughnessTextureId) texIds.add(m.roughnessTextureId);
    if (m.metalnessTextureId) texIds.add(m.metalnessTextureId);
    if (m.emissiveTextureId) texIds.add(m.emissiveTextureId);
  }
  const textures = project.textures.filter((t) => texIds.has(t.id)).map((t) => cloneObjectDeep(t));

  const actions = project.actions
    .filter((a) => a.tracks.some((tr) => includeIds.has(tr.targetId)))
    .map((a) => {
      const c = cloneObjectDeep(a);
      c.tracks = c.tracks.filter((tr: Track) => includeIds.has(tr.targetId));
      return c;
    });

  return {
    id: uid('asset_'),
    name: name.trim() || objects[0]?.name || 'Modelo Salvo',
    category,
    description: `Salvo da cena (${objects.length} obj.)`,
    tags: [category, 'personalizado'],
    builtin: false,
    suggestedBone,
    thumbnail,
    objects,
    materials,
    textures,
    actions,
    stats: statsFor(objects, actions),
    createdAt: Date.now(),
  };
}
