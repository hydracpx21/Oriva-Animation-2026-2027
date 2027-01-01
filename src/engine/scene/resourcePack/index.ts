import type { GodotNodeDef } from '../godotNodesCatalog';
import { PACK_PART_A } from './partA';
import { PACK_PART_B } from './partB';
import { PACK_PART_C } from './partC';
import { PACK_PART_D } from './partD';
import { PACK_2D_CATEGORIES, PACK_3D_CATEGORIES } from './types';

export { PACK_2D_CATEGORIES, PACK_3D_CATEGORIES };

export const RESOURCE_PACK_ALL: GodotNodeDef[] = [
  ...PACK_PART_A,
  ...PACK_PART_B,
  ...PACK_PART_C,
  ...PACK_PART_D,
];

export const RESOURCE_PACK_2D: GodotNodeDef[] = RESOURCE_PACK_ALL.filter((n) => n.mode === '2d');
export const RESOURCE_PACK_3D: GodotNodeDef[] = RESOURCE_PACK_ALL.filter((n) => n.mode === '3d');

export const RESOURCE_PACK_STATS = {
  total: RESOURCE_PACK_ALL.length,
  count2D: RESOURCE_PACK_2D.length,
  count3D: RESOURCE_PACK_3D.length,
  domains: Array.from(new Set(RESOURCE_PACK_ALL.map((n) => n.domain || 'core'))),
};
