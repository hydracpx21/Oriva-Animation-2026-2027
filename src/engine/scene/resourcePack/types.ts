import type { GodotNodeBuilder, GodotNodeDef, GodotNodeGroupKind } from '../godotNodesCatalog';

export type ResourcePackDomain =
  | 'component'
  | 'tool'
  | 'physics2d'
  | 'physics3d'
  | 'animation'
  | 'rigging'
  | 'lighting'
  | 'material'
  | 'shader'
  | 'terrain'
  | 'water'
  | 'vegetation'
  | 'audio'
  | 'ai_nav'
  | 'camera'
  | 'rendering';

export type PropBag = Record<string, string | number | boolean>;

export interface CompactEntry {
  /** Unique className (e.g. "SpringDamper2D") */
  cls: string;
  /** Short Portuguese/human label for aliasLabel & search */
  lbl: string;
  /** Functional description of what this resource does in editor & runtime */
  desc: string;
  /** Executable runtime behavior identifier consumed by ResourceRuntimeEngine */
  beh: string;
  /** Optional override for verified SVG icon stem in /public/icons/editor/ */
  icon?: string;
  /** Optional extra/override editable properties */
  props?: PropBag;
  /** Optional override builder */
  builder?: GodotNodeBuilder;
  /** Optional extra inheritance suffix */
  parent?: string;
}

export function buildGroup(
  mode: '2d' | '3d',
  category: string,
  domain: ResourcePackDomain,
  iconKey: GodotNodeGroupKind,
  defaultIcon: string,
  baseInheritance: string[],
  baseProps: PropBag,
  defaultBuilder: GodotNodeBuilder,
  entries: CompactEntry[],
): GodotNodeDef[] {
  return entries.map((e) => {
    const id = `${mode}:${e.cls}`;
    const inh = e.parent
      ? [...baseInheritance, e.parent, e.cls]
      : [...baseInheritance, e.cls];
    return {
      id,
      className: e.cls,
      aliasLabel: e.lbl,
      searchAliases: `${e.lbl} ${domain} ${e.beh}`,
      mode,
      category,
      inheritance: inh,
      description: e.desc,
      iconKey,
      iconName: e.icon || defaultIcon,
      domain,
      runtimeBehavior: e.beh,
      builder: e.builder || defaultBuilder,
      properties: e.props ? { ...baseProps, ...e.props } : { ...baseProps },
    };
  });
}

export const PACK_2D_CATEGORIES: string[] = [
  'Node2D / Componentes Pro 2D',
  'Node2D / Ferramentas Pro 2D',
  'Node2D / Física Avançada 2D',
  'Node2D / Animação Pro 2D',
  'Node2D / Rigging Pro 2D',
  'Node2D / Iluminação Pro 2D',
  'Node2D / Materiais Pro 2D',
  'Node2D / Shaders & VFX 2D',
  'Node2D / Água & Clima 2D',
  'Node2D / Vegetação Pro 2D',
  'Node2D / Áudio Pro 2D',
  'Node2D / IA & Navegação Pro 2D',
  'Node2D / Câmeras & Render Pro 2D',
];

export const PACK_3D_CATEGORIES: string[] = [
  'Node3D / Componentes Pro 3D',
  'Node3D / Ferramentas Pro 3D',
  'Node3D / Física Avançada 3D',
  'Node3D / Animação Pro 3D',
  'Node3D / Rigging Pro 3D',
  'Node3D / Iluminação Pro 3D',
  'Node3D / Materiais PBR Pro 3D',
  'Node3D / Shaders & VFX 3D',
  'Node3D / Terreno Pro 3D',
  'Node3D / Água & Clima 3D',
  'Node3D / Vegetação Pro 3D',
  'Node3D / Áudio Espacial Pro 3D',
  'Node3D / IA & Navegação Pro 3D',
  'Node3D / Câmeras Pro 3D',
  'Node3D / Rendering Pro 3D',
];
