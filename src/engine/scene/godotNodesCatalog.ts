import type { LightData, Ui2DKind } from '../../types';
import {
  PACK_2D_CATEGORIES,
  PACK_3D_CATEGORIES,
  RESOURCE_PACK_2D,
  RESOURCE_PACK_3D,
} from './resourcePack';

export type GodotNodeGroupKind =
  | 'node'
  | 'node2d'
  | 'node3d'
  | 'control'
  | 'canvas'
  | 'physics'
  | 'light'
  | 'camera'
  | 'fx'
  | 'nav'
  | 'rig'
  | 'audio'
  | 'env'
  | 'terrain'
  | 'csg'
  | 'xr'
  | 'outline'
  | 'material';

export type GodotNodeBuilder =
  | {
      type: 'mesh';
      primitive:
        | 'cube' | 'plane' | 'grid' | 'checker_ground' | 'circle' | 'cylinder' | 'cone'
        | 'sphere' | 'icosphere' | 'torus' | 'capsule' | 'prism' | 'quad' | 'wedge' | 'arch' | 'ring';
      scale?: [number, number, number];
      color?: string;
      roughness?: number;
      metallic?: number;
      wireframe?: boolean;
      aiEnabled?: boolean;
      physics?: {
        enabled: boolean;
        bodyType?: 'dynamic' | 'static' | 'kinematic';
        mass?: number;
        gravity?: boolean;
        isStatic?: boolean;
        colliderShape?: 'box' | 'sphere' | 'capsule' | 'plane' | 'polygon';
        isTrigger?: boolean;
      };
    }
  | {
      type: 'material';
      color: string;
      roughness?: number;
      metallic?: number;
      emissive?: string;
      emissiveIntensity?: number;
      opacity?: number;
      transparent?: boolean;
      clearcoat?: number;
      clearcoatRoughness?: number;
      transmission?: number;
      ior?: number;
      thickness?: number;
      sheen?: number;
      sheenColor?: string;
      iridescence?: number;
      envMapIntensity?: number;
      shaderModel?: 'pbr' | 'cel' | 'flat2d';
      customShader?: boolean;
      doubleSided?: boolean;
      flatShading?: boolean;
    }
  | {
      type: 'light';
      lightType: LightData['type'];
      color?: string;
      intensity?: number;
      distance?: number;
      castShadow?: boolean;
      is2d?: boolean;
    }
  | {
      type: 'camera';
      projection: 'perspective' | 'orthographic';
      fov?: number;
      orthoSize?: number;
      makeActive?: boolean;
    }
  | { type: 'armature'; preset?: 'humanoid' | 'simple' }
  | { type: 'particles'; emitter?: 'point' | 'sphere' | 'box' | 'disc'; color?: string; colorEnd?: string; count?: number; speed?: number; gravity?: number; spread?: number; size?: number }
  | { type: 'cloth'; color?: string; width?: number; height?: number }
  | { type: 'hair'; color?: string }
  | { type: 'terrain'; width?: number; depth?: number }
  | { type: 'ui2d'; uiKind: Ui2DKind; label?: string; text?: string; placeholder?: string; width?: number; height?: number; bgColor?: string; fillColor?: string; borderColor?: string; borderRadius?: number; opacity?: number; value?: number; max?: number; checked?: boolean; columns?: number; padding?: number }
  | { type: 'sprite2d'; glyph: string; color: string; accent: string; width?: number; height?: number; shape?: 'rect' | 'circle' | 'diamond' | 'poly' | 'line' | 'tile' | 'light' | 'cam' | 'joint' | 'ray' | 'nav' | 'bone' | 'audio' | 'fx' | 'parallax' | 'grid' }
  | { type: 'group'; physics?: { enabled: boolean; bodyType?: 'dynamic' | 'static' | 'kinematic'; mass?: number; gravity?: boolean; isStatic?: boolean; colliderShape?: 'box' | 'sphere' | 'capsule' | 'plane' | 'polygon'; isTrigger?: boolean }; aiEnabled?: boolean }
  | { type: 'empty'; physics?: { enabled: boolean; bodyType?: 'dynamic' | 'static' | 'kinematic'; mass?: number; gravity?: boolean; isStatic?: boolean; colliderShape?: 'box' | 'sphere' | 'capsule' | 'plane' | 'polygon'; isTrigger?: boolean }; aiEnabled?: boolean };

export interface GodotNodeDef {
  id: string;
  className: string;
  aliasLabel?: string;
  searchAliases?: string;
  mode: '2d' | '3d';
  category: string;
  subCategory?: string;
  inheritance: string[];
  description: string;
  iconKey: GodotNodeGroupKind;
  builder: GodotNodeBuilder;
  properties?: Record<string, string | number | boolean>;
  iconName?: string;
  domain?: string;
  runtimeBehavior?: string;
}

/** Exact Godot 4 creation order for 2D scenes. */
export const GODOT_2D_CATEGORIES: string[] = [
  'Node',
  'Node2D',
  'Node2D / Física 2D',
  'Node2D / Iluminação & Sombras 2D',
  'Node2D / Câmeras & Visibilidade 2D',
  'Node2D / Partículas & Efeitos 2D',
  'Node2D / Navegação & Caminhos 2D',
  'Node2D / Esqueleto & Deformação 2D',
  'Node2D / Áudio 2D',
  'Node2D / Parallax & Cenário 2D',
  'Control',
  'CanvasLayer',
  ...PACK_2D_CATEGORIES,
];

/** Exact Godot 4 creation order for 3D scenes. */
export const GODOT_3D_CATEGORIES: string[] = [
  'Node',
  'Node3D',
  'Node3D / GeometryInstance3D',
  'Node3D / Materiais & Shaders 3D',
  'Node3D / CSG',
  'Node3D / Física 3D',
  'Node3D / Luzes 3D',
  'Node3D / Ambiente & GI 3D',
  'Node3D / Câmeras & Visibilidade 3D',
  'Node3D / Partículas & Efeitos 3D',
  'Node3D / Navegação & Caminhos 3D',
  'Node3D / Esqueleto, Rigging & XR 3D',
  'Node3D / Áudio 3D',
  'Node3D / Terreno, Folhagem & Rede 3D',
  'Control',
  ...PACK_3D_CATEGORIES,
];

const n2 = (
  className: string,
  category: string,
  inheritance: string[],
  description: string,
  iconKey: GodotNodeGroupKind,
  builder: GodotNodeBuilder,
  properties?: Record<string, string | number | boolean>,
  subCategory?: string,
): GodotNodeDef => ({
  id: `2d:${className}`,
  className,
  mode: '2d',
  category,
  subCategory,
  inheritance,
  description,
  iconKey,
  builder,
  properties,
});

const n3 = (
  className: string,
  category: string,
  inheritance: string[],
  description: string,
  iconKey: GodotNodeGroupKind,
  builder: GodotNodeBuilder,
  properties?: Record<string, string | number | boolean>,
  subCategory?: string,
  aliasLabel?: string,
  searchAliases?: string,
): GodotNodeDef => ({
  id: `3d:${className}`,
  className,
  aliasLabel,
  searchAliases,
  mode: '3d',
  category,
  subCategory,
  inheritance,
  description,
  iconKey,
  builder,
  properties,
});

/* ================================================================== */
/* EXACTLY 120 2D SCENE RESOURCES (GODOT 4 ORDER)                      */
/* ================================================================== */

export const GODOT_2D_NODES: GodotNodeDef[] = [
  // 1. Node (10)
  n2('Node', 'Node', ['Node'], 'Nó base da árvore de cena.', 'node', { type: 'empty' }, { processMode: 'inherit', pauseable: true }),
  n2('AnimationPlayer', 'Node', ['Node', 'AnimationMixer', 'AnimationPlayer'], 'Reproduz animações e trilhas de propriedades 2D.', 'fx', { type: 'empty' }, { autoplay: '', speedScale: 1, active: true }),
  n2('AnimationTree', 'Node', ['Node', 'AnimationMixer', 'AnimationTree'], 'Máquina de estados e mesclagem de animações 2D.', 'fx', { type: 'empty' }, { active: true, advanceMode: 'idle' }),
  n2('Timer', 'Node', ['Node', 'Timer'], 'Dispara eventos após um intervalo de tempo.', 'node', { type: 'empty' }, { waitTime: 1, oneShot: false, autostart: false }),
  n2('HTTPRequest', 'Node', ['Node', 'HTTPRequest'], 'Executa requisições HTTP assíncronas na cena.', 'node', { type: 'empty' }, { timeout: 10, useThreads: true }),
  n2('ResourcePreloader', 'Node', ['Node', 'ResourcePreloader'], 'Pré-carrega recursos 2D para acesso instantâneo.', 'node', { type: 'empty' }, { preloadCount: 0 }),
  n2('ShaderGlobalsOverride', 'Node', ['Node', 'ShaderGlobalsOverride'], 'Sobrescreve parâmetros globais de shader localmente.', 'fx', { type: 'empty' }, { active: true }),
  n2('MultiplayerSpawner', 'Node', ['Node', 'MultiplayerSpawner'], 'Instancia cenas 2D sincronizadas em rede.', 'node', { type: 'empty' }, { spawnLimit: 0 }),
  n2('MultiplayerSynchronizer', 'Node', ['Node', 'MultiplayerSynchronizer'], 'Sincroniza propriedades de nós 2D entre clientes.', 'node', { type: 'empty' }, { replicationInterval: 0.05 }),
  n2('StatusIndicator', 'Node', ['Node', 'StatusIndicator'], 'Indicador de status do aplicativo integrado ao sistema.', 'node', { type: 'empty' }, { visible: true, tooltip: 'PRISM' }),

  // 2. Node2D (16)
  n2('Node2D', 'Node2D', ['Node', 'CanvasItem', 'Node2D'], 'Objeto espacial base em 2D com posição, rotação e escala.', 'node2d', { type: 'group' }, { zIndex: 0, ySortEnabled: false }),
  n2('Marker2D', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'Marker2D'], 'Marcador visual de posição e pivô 2D.', 'node2d', { type: 'sprite2d', glyph: '+', color: '#1e293b', accent: '#38bdf8', width: 0.7, height: 0.7, shape: 'circle' }, { gizmoExtents: 10 }),
  n2('Sprite2D', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'Sprite2D'], 'Exibe uma textura ou imagem 2D na cena.', 'node2d', { type: 'sprite2d', glyph: 'S', color: '#1d4ed8', accent: '#93c5fd', width: 1.6, height: 1.6, shape: 'rect' }, { centered: true, flipH: false, flipV: false, hframes: 1, vframes: 1 }),
  n2('AnimatedSprite2D', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'AnimatedSprite2D'], 'Sprite 2D com reprodução de quadros animados.', 'node2d', { type: 'sprite2d', glyph: 'A', color: '#0284c7', accent: '#7dd3fc', width: 1.6, height: 1.6, shape: 'rect' }, { animation: 'default', speedScale: 1, playing: true }),
  n2('Polygon2D', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'Polygon2D'], 'Polígono 2D preenchido com cor ou textura.', 'node2d', { type: 'sprite2d', glyph: 'P', color: '#0f766e', accent: '#5eead4', width: 1.8, height: 1.5, shape: 'poly' }, { antialiased: true, uvScale: 1 }),
  n2('Line2D', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'Line2D'], 'Linha poligonal 2D com espessura e juntas configuráveis.', 'node2d', { type: 'sprite2d', glyph: '/', color: '#0369a1', accent: '#38bdf8', width: 2.2, height: 0.6, shape: 'line' }, { width: 10, closed: false, antialiased: true }),
  n2('TileMap', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'TileMap'], 'Grade 2D clássica para construção de fases por tiles.', 'node2d', { type: 'sprite2d', glyph: '#', color: '#334155', accent: '#38bdf8', width: 2.4, height: 1.8, shape: 'tile' }, { tileSize: 32, collisionEnabled: true }),
  n2('TileMapLayer', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'TileMapLayer'], 'Camada individual de tiles 2D.', 'node2d', { type: 'sprite2d', glyph: 'T', color: '#1e3a5f', accent: '#60a5fa', width: 2.4, height: 1.6, shape: 'tile' }, { tileSize: 32, ySortEnabled: false, enabled: true }),
  n2('RemoteTransform2D', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'RemoteTransform2D'], 'Transmite transformações 2D para outro nó da cena.', 'node2d', { type: 'sprite2d', glyph: 'R', color: '#1e293b', accent: '#818cf8', width: 0.85, height: 0.85, shape: 'diamond' }, { updatePosition: true, updateRotation: true, updateScale: true }),
  n2('CanvasGroup', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'CanvasGroup'], 'Agrupa filhos 2D para desenhar como uma única camada.', 'node2d', { type: 'group' }, { fitMargin: 10, clearMargin: 10, useMipmaps: false }),
  n2('CanvasModulate', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'CanvasModulate'], 'Aplica tinta global de iluminação ambiente sobre a cena 2D.', 'light', { type: 'sprite2d', glyph: 'M', color: '#312e81', accent: '#a5b4fc', width: 1.1, height: 1.1, shape: 'circle' }, { color: '#ffffff', enabled: true }),
  n2('BackBufferCopy', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'BackBufferCopy'], 'Copia o buffer da tela para shaders de distorção 2D.', 'fx', { type: 'sprite2d', glyph: 'B', color: '#1e293b', accent: '#2dd4bf', width: 1.4, height: 1.0, shape: 'rect' }, { copyMode: 'rect' }),
  n2('TouchScreenButton', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'TouchScreenButton'], 'Botão virtual sensível ao toque no espaço 2D.', 'node2d', { type: 'sprite2d', glyph: '◎', color: '#0f172a', accent: '#38bdf8', width: 1.2, height: 1.2, shape: 'circle' }, { passbyPress: false, action: '' }),
  n2('MeshInstance2D', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'MeshInstance2D'], 'Instância de malha geométrica renderizada em 2D.', 'node2d', { type: 'sprite2d', glyph: '△', color: '#1d4ed8', accent: '#60a5fa', width: 1.5, height: 1.5, shape: 'poly' }, { castShadow: false }),
  n2('MultiMeshInstance2D', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'MultiMeshInstance2D'], 'Renderiza centenas de instâncias 2D com alto desempenho.', 'node2d', { type: 'sprite2d', glyph: '∷', color: '#1e40af', accent: '#93c5fd', width: 1.9, height: 1.4, shape: 'grid' }, { instanceCount: 16 }),
  n2('CanvasItemShape2D', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'CanvasItemShape2D'], 'Forma vetorial 2D pronta para prototipagem e HUD espacial.', 'node2d', { type: 'sprite2d', glyph: '◇', color: '#0c4a6e', accent: '#7dd3fc', width: 1.3, height: 1.3, shape: 'diamond' }, { filled: true, borderWidth: 2 }),
  n2('Outline2D', 'Node2D', ['Node', 'CanvasItem', 'Node2D', 'Outline2D'], 'Contorno configurável para cena, material ou objeto 2D.', 'outline', { type: 'empty' }, { enabled: true, color: '#0b0c12', width: 0.024, opacity: 1, jitter: 0, targetScope: 'global', targetMaterialId: '', targetObjectId: '' }),

  // 3. Node2D / Física 2D (18)
  n2('CharacterBody2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'CollisionObject2D', 'PhysicsBody2D', 'CharacterBody2D'], 'Corpo 2D cinemático ideal para jogadores e NPCs.', 'physics', { type: 'sprite2d', glyph: 'C', color: '#075985', accent: '#38bdf8', width: 1.1, height: 1.7, shape: 'rect' }, { motionMode: 'grounded', floorMaxAngle: 45, upDirectionY: -1 }),
  n2('RigidBody2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'CollisionObject2D', 'PhysicsBody2D', 'RigidBody2D'], 'Corpo dinâmico 2D controlado pela simulação de física.', 'physics', { type: 'sprite2d', glyph: 'RB', color: '#0369a1', accent: '#7dd3fc', width: 1.3, height: 1.3, shape: 'rect' }, { mass: 1, gravityScale: 1, lockRotation: false }),
  n2('StaticBody2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'CollisionObject2D', 'PhysicsBody2D', 'StaticBody2D'], 'Corpo estático 2D para chão, paredes e plataformas fixas.', 'physics', { type: 'sprite2d', glyph: 'SB', color: '#334155', accent: '#38bdf8', width: 2.6, height: 0.55, shape: 'rect' }, { friction: 0.8, bounce: 0 }),
  n2('AnimatableBody2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'CollisionObject2D', 'PhysicsBody2D', 'AnimatableBody2D'], 'Plataforma móvel 2D sincronizada com animações.', 'physics', { type: 'sprite2d', glyph: 'AB', color: '#1e3a8a', accent: '#60a5fa', width: 2.2, height: 0.55, shape: 'rect' }, { syncToPhysics: true }),
  n2('Area2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'CollisionObject2D', 'Area2D'], 'Região sensor 2D para gatilhos, portais e zonas de dano.', 'physics', { type: 'sprite2d', glyph: 'AR', color: '#0f172a', accent: '#2dd4bf', width: 1.8, height: 1.4, shape: 'rect' }, { monitoring: true, monitorable: true, gravitySpaceOverride: 0 }),
  n2('CollisionShape2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'CollisionShape2D'], 'Define a forma geométrica de colisão de um corpo 2D.', 'physics', { type: 'sprite2d', glyph: 'CS', color: '#082f49', accent: '#38bdf8', width: 1.2, height: 1.2, shape: 'rect' }, { shape: 'rectangle', oneWayCollision: false, disabled: false }),
  n2('CollisionPolygon2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'CollisionPolygon2D'], 'Define colisão 2D através de vértices poligonais customizados.', 'physics', { type: 'sprite2d', glyph: 'CP', color: '#082f49', accent: '#7dd3fc', width: 1.4, height: 1.3, shape: 'poly' }, { buildMode: 'solids', oneWayCollision: false }),
  n2('RayCast2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'RayCast2D'], 'Lança um raio 2D para detectar colisões e superfícies.', 'physics', { type: 'sprite2d', glyph: '→', color: '#0f172a', accent: '#f59e0b', width: 1.7, height: 0.35, shape: 'ray' }, { targetX: 0, targetY: 50, collideWithAreas: false, enabled: true }),
  n2('ShapeCast2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'ShapeCast2D'], 'Varre o espaço 2D com uma forma geométrica de colisão.', 'physics', { type: 'sprite2d', glyph: 'SC', color: '#0f172a', accent: '#fbbf24', width: 1.4, height: 0.9, shape: 'ray' }, { maxResults: 32, margin: 0, enabled: true }),
  n2('PinJoint2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'Joint2D', 'PinJoint2D'], 'Articula dois corpos 2D em um único pino rotativo.', 'physics', { type: 'sprite2d', glyph: 'PJ', color: '#1e293b', accent: '#f472b6', width: 0.9, height: 0.9, shape: 'joint' }, { softness: 0, angularLimitEnabled: false }),
  n2('DampedSpringJoint2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'Joint2D', 'DampedSpringJoint2D'], 'Conecta dois corpos 2D com mola amortecida.', 'physics', { type: 'sprite2d', glyph: 'DS', color: '#1e293b', accent: '#f472b6', width: 1.1, height: 0.9, shape: 'joint' }, { length: 50, stiffness: 20, damping: 1 }),
  n2('GrooveJoint2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'Joint2D', 'GrooveJoint2D'], 'Restringe movimento linear de um corpo 2D em um trilho.', 'physics', { type: 'sprite2d', glyph: 'GJ', color: '#1e293b', accent: '#f472b6', width: 1.3, height: 0.7, shape: 'joint' }, { length: 50, initialOffset: 25 }),
  n2('PhysicalBone2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'CollisionObject2D', 'PhysicsBody2D', 'RigidBody2D', 'PhysicalBone2D'], 'Osso 2D com simulação física ragdoll.', 'physics', { type: 'sprite2d', glyph: 'PB', color: '#3b0764', accent: '#c084fc', width: 1.0, height: 0.6, shape: 'bone' }, { simulatePhysics: true, followBoneWhenSimulating: false }),
  n2('SoftBody2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'SoftBody2D'], 'Corpo deformável 2D para tecidos e gelatinas.', 'physics', { type: 'sprite2d', glyph: 'SF', color: '#1e3a8a', accent: '#93c5fd', width: 1.4, height: 1.2, shape: 'circle' }, { stiffness: 0.7, damping: 0.2 }),
  n2('OneWayPlatform2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'StaticBody2D', 'OneWayPlatform2D'], 'Plataforma atravessável por baixo e sólida por cima.', 'physics', { type: 'sprite2d', glyph: '═', color: '#334155', accent: '#38bdf8', width: 2.4, height: 0.35, shape: 'rect' }, { oneWayMargin: 4 }),
  n2('TriggerZone2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'Area2D', 'TriggerZone2D'], 'Zona de evento 2D pré-configurada para interação.', 'physics', { type: 'sprite2d', glyph: 'TZ', color: '#134e4a', accent: '#2dd4bf', width: 1.8, height: 1.2, shape: 'rect' }, { once: false, tagFilter: '' }),
  n2('PhysicsMaterial2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'PhysicsMaterial2D'], 'Zona local de atrito, gelo ou restituição 2D.', 'physics', { type: 'sprite2d', glyph: 'PM', color: '#0c4a6e', accent: '#38bdf8', width: 1.6, height: 0.8, shape: 'rect' }, { friction: 0.2, bounce: 0.4 }),
  n2('WorldBoundaryShape2D', 'Node2D / Física 2D', ['Node', 'CanvasItem', 'Node2D', 'CollisionShape2D', 'WorldBoundaryShape2D'], 'Limite infinito 2D para piso ou fronteira de fase.', 'physics', { type: 'sprite2d', glyph: '⏊', color: '#1e293b', accent: '#38bdf8', width: 2.8, height: 0.28, shape: 'line' }, { distance: 0, normalY: -1 }),

  // 4. Node2D / Iluminação & Sombras 2D (6)
  n2('PointLight2D', 'Node2D / Iluminação & Sombras 2D', ['Node', 'CanvasItem', 'Node2D', 'Light2D', 'PointLight2D'], 'Luz pontual radial 2D com energia e sombra.', 'light', { type: 'light', lightType: 'point', color: '#fde68a', intensity: 1.8, distance: 12, castShadow: true, is2d: true }, { energy: 1, textureScale: 1, shadowEnabled: true }),
  n2('DirectionalLight2D', 'Node2D / Iluminação & Sombras 2D', ['Node', 'CanvasItem', 'Node2D', 'Light2D', 'DirectionalLight2D'], 'Luz direcional paralela para toda a cena 2D.', 'light', { type: 'light', lightType: 'directional', color: '#fff7ed', intensity: 1.4, castShadow: true, is2d: true }, { energy: 1, shadowEnabled: true, maxDistance: 10000 }),
  n2('LightOccluder2D', 'Node2D / Iluminação & Sombras 2D', ['Node', 'CanvasItem', 'Node2D', 'LightOccluder2D'], 'Polígono bloqueador que projeta sombras 2D.', 'light', { type: 'sprite2d', glyph: 'LO', color: '#090d16', accent: '#fbbf24', width: 1.5, height: 0.9, shape: 'poly' }, { sdfCollision: true, occluderLightMask: 1 }),
  n2('AmbientLight2D', 'Node2D / Iluminação & Sombras 2D', ['Node', 'CanvasItem', 'Node2D', 'Light2D', 'AmbientLight2D'], 'Preenchimento de luz ambiente suave para camadas 2D.', 'light', { type: 'light', lightType: 'ambient', color: '#c7d2fe', intensity: 0.8, is2d: true }, { energy: 0.6 }),
  n2('SpotLight2D', 'Node2D / Iluminação & Sombras 2D', ['Node', 'CanvasItem', 'Node2D', 'Light2D', 'SpotLight2D'], 'Feixe direcional cônico de iluminação 2D.', 'light', { type: 'light', lightType: 'spot', color: '#fef08a', intensity: 2.2, distance: 14, castShadow: true, is2d: true }, { angle: 35, energy: 1.2 }),
  n2('GlowSprite2D', 'Node2D / Iluminação & Sombras 2D', ['Node', 'CanvasItem', 'Node2D', 'Sprite2D', 'GlowSprite2D'], 'Halo emissivo aditivo para realces e neons 2D.', 'light', { type: 'sprite2d', glyph: '✦', color: '#451a03', accent: '#fbbf24', width: 1.2, height: 1.2, shape: 'light' }, { glowStrength: 1.4, additive: true }),

  // 5. Node2D / Câmeras & Visibilidade 2D (7)
  n2('Camera2D', 'Node2D / Câmeras & Visibilidade 2D', ['Node', 'CanvasItem', 'Node2D', 'Camera2D'], 'Câmera principal 2D com zoom, limites e suavização.', 'camera', { type: 'camera', projection: 'orthographic', orthoSize: 3.2, makeActive: true }, { zoom: 1, positionSmoothingEnabled: true, limitSmoothed: true }),
  n2('VisibleOnScreenNotifier2D', 'Node2D / Câmeras & Visibilidade 2D', ['Node', 'CanvasItem', 'Node2D', 'VisibleOnScreenNotifier2D'], 'Emite sinais quando entra ou sai da câmera 2D.', 'camera', { type: 'sprite2d', glyph: 'VN', color: '#1e293b', accent: '#a78bfa', width: 1.2, height: 0.9, shape: 'rect' }, { rectW: 64, rectH: 64 }),
  n2('VisibleOnScreenEnabler2D', 'Node2D / Câmeras & Visibilidade 2D', ['Node', 'CanvasItem', 'Node2D', 'VisibleOnScreenNotifier2D', 'VisibleOnScreenEnabler2D'], 'Ativa/pausa nós 2D automaticamente conforme visibilidade.', 'camera', { type: 'sprite2d', glyph: 'VE', color: '#1e293b', accent: '#c084fc', width: 1.2, height: 0.9, shape: 'rect' }, { enableMode: 'inherit' }),
  n2('FollowCamera2D', 'Node2D / Câmeras & Visibilidade 2D', ['Node', 'CanvasItem', 'Node2D', 'Camera2D', 'FollowCamera2D'], 'Câmera 2D configurada para seguir um alvo suavemente.', 'camera', { type: 'camera', projection: 'orthographic', orthoSize: 3.2 }, { damping: 6, lookAhead: 48 }),
  n2('SplitScreenCamera2D', 'Node2D / Câmeras & Visibilidade 2D', ['Node', 'CanvasItem', 'Node2D', 'Camera2D', 'SplitScreenCamera2D'], 'Câmera 2D dedicada para modo multiplayer tela dividida.', 'camera', { type: 'camera', projection: 'orthographic', orthoSize: 3.2 }, { playerSlot: 1 }),
  n2('ScreenShake2D', 'Node2D / Câmeras & Visibilidade 2D', ['Node', 'CanvasItem', 'Node2D', 'ScreenShake2D'], 'Controlador de tremor de câmera para impactos 2D.', 'camera', { type: 'sprite2d', glyph: '⚡', color: '#1e293b', accent: '#f59e0b', width: 0.9, height: 0.9, shape: 'cam' }, { trauma: 0.5, decay: 1.8 }),
  n2('BoundsLimiter2D', 'Node2D / Câmeras & Visibilidade 2D', ['Node', 'CanvasItem', 'Node2D', 'BoundsLimiter2D'], 'Delimita a área navegável visível da câmera 2D.', 'camera', { type: 'sprite2d', glyph: '⬚', color: '#0f172a', accent: '#818cf8', width: 2.2, height: 1.4, shape: 'rect' }, { minX: -500, maxX: 500, minY: -300, maxY: 300 }),

  // 6. Node2D / Partículas & Efeitos 2D (7)
  n2('GPUParticles2D', 'Node2D / Partículas & Efeitos 2D', ['Node', 'CanvasItem', 'Node2D', 'GPUParticles2D'], 'Sistema de partículas 2D acelerado por GPU.', 'fx', { type: 'particles', emitter: 'disc', color: '#38bdf8', colorEnd: '#6366f1', count: 320, speed: 1.2 }, { amount: 64, lifetime: 1.5, emitting: true }),
  n2('CPUParticles2D', 'Node2D / Partículas & Efeitos 2D', ['Node', 'CanvasItem', 'Node2D', 'CPUParticles2D'], 'Sistema de partículas 2D compatível com todos os dispositivos.', 'fx', { type: 'particles', emitter: 'point', color: '#fde047', colorEnd: '#f97316', count: 160, speed: 1.0 }, { amount: 32, lifetime: 1.2, emitting: true }),
  n2('Trail2D', 'Node2D / Partículas & Efeitos 2D', ['Node', 'CanvasItem', 'Node2D', 'Line2D', 'Trail2D'], 'Rastro dinâmico atrás de projéteis e personagens 2D.', 'fx', { type: 'sprite2d', glyph: '≈', color: '#0f172a', accent: '#38bdf8', width: 1.8, height: 0.45, shape: 'line' }, { maxPoints: 24, fadeOut: true }),
  n2('Shockwave2D', 'Node2D / Partículas & Efeitos 2D', ['Node', 'CanvasItem', 'Node2D', 'Shockwave2D'], 'Onda de choque circular expansiva 2D.', 'fx', { type: 'sprite2d', glyph: '◎', color: '#1e1b4b', accent: '#60a5fa', width: 1.4, height: 1.4, shape: 'circle' }, { radius: 120, speed: 2.5 }),
  n2('WeatherRain2D', 'Node2D / Partículas & Efeitos 2D', ['Node', 'CanvasItem', 'Node2D', 'GPUParticles2D', 'WeatherRain2D'], 'Emissor climático de chuva em camada 2D.', 'fx', { type: 'particles', emitter: 'box', color: '#bae6fd', colorEnd: '#38bdf8', count: 480, speed: 3.4, gravity: 9.8, spread: 0.08, size: 0.03 }, { intensity: 0.7 }),
  n2('WeatherSnow2D', 'Node2D / Partículas & Efeitos 2D', ['Node', 'CanvasItem', 'Node2D', 'GPUParticles2D', 'WeatherSnow2D'], 'Emissor climático de neve suave em camada 2D.', 'fx', { type: 'particles', emitter: 'box', color: '#f8fafc', colorEnd: '#cbd5e1', count: 320, speed: 0.6, gravity: 0.9, spread: 0.5, size: 0.04 }, { intensity: 0.5 }),
  n2('SparkEmitter2D', 'Node2D / Partículas & Efeitos 2D', ['Node', 'CanvasItem', 'Node2D', 'GPUParticles2D', 'SparkEmitter2D'], 'Faíscas rápidas para impactos e explosões 2D.', 'fx', { type: 'particles', emitter: 'point', color: '#fef08a', colorEnd: '#ef4444', count: 220, speed: 2.8, gravity: 4.0, spread: 1.2 }, { oneShot: false }),

  // 7. Node2D / Navegação & Caminhos 2D (9)
  n2('Path2D', 'Node2D / Navegação & Caminhos 2D', ['Node', 'CanvasItem', 'Node2D', 'Path2D'], 'Curva vetorial 2D para trajetórias e patrulhas.', 'nav', { type: 'sprite2d', glyph: '∿', color: '#064e3b', accent: '#34d399', width: 2.0, height: 0.8, shape: 'line' }, { closed: false }),
  n2('PathFollow2D', 'Node2D / Navegação & Caminhos 2D', ['Node', 'CanvasItem', 'Node2D', 'PathFollow2D'], 'Move objetos filhos ao longo de um Path2D.', 'nav', { type: 'sprite2d', glyph: 'PF', color: '#065f46', accent: '#6ee7b7', width: 0.9, height: 0.9, shape: 'nav' }, { progressRatio: 0, rotates: true, loop: true }),
  n2('NavigationRegion2D', 'Node2D / Navegação & Caminhos 2D', ['Node', 'CanvasItem', 'Node2D', 'NavigationRegion2D'], 'Malha de navegação 2D para cálculo de rotas de IA.', 'nav', { type: 'sprite2d', glyph: 'NR', color: '#022c22', accent: '#10b981', width: 2.2, height: 1.6, shape: 'poly' }, { enabled: true, navigationLayers: 1 }),
  n2('NavigationAgent2D', 'Node2D / Navegação & Caminhos 2D', ['Node', 'NavigationAgent2D'], 'Agente de IA que calcula caminhos 2D até um destino.', 'nav', { type: 'empty', aiEnabled: true }, { pathDesiredDistance: 12, targetDesiredDistance: 12, maxSpeed: 200 }),
  n2('NavigationObstacle2D', 'Node2D / Navegação & Caminhos 2D', ['Node', 'CanvasItem', 'Node2D', 'NavigationObstacle2D'], 'Obstáculo evitado automaticamente por agentes 2D.', 'nav', { type: 'sprite2d', glyph: 'NO', color: '#3f1d2e', accent: '#fb7185', width: 1.1, height: 1.1, shape: 'circle' }, { radius: 24, avoidanceEnabled: true }),
  n2('NavigationLink2D', 'Node2D / Navegação & Caminhos 2D', ['Node', 'CanvasItem', 'Node2D', 'NavigationLink2D'], 'Conecta duas regiões de navegação 2D (ex.: saltos).', 'nav', { type: 'sprite2d', glyph: 'NL', color: '#064e3b', accent: '#34d399', width: 1.6, height: 0.5, shape: 'ray' }, { bidirectional: true, enabled: true }),
  n2('Waypoint2D', 'Node2D / Navegação & Caminhos 2D', ['Node', 'CanvasItem', 'Node2D', 'Marker2D', 'Waypoint2D'], 'Ponto de passagem nomeado para NPCs 2D.', 'nav', { type: 'sprite2d', glyph: 'W', color: '#064e3b', accent: '#6ee7b7', width: 0.85, height: 0.85, shape: 'diamond' }, { waitTime: 0 }),
  n2('PatrolRoute2D', 'Node2D / Navegação & Caminhos 2D', ['Node', 'CanvasItem', 'Node2D', 'Path2D', 'PatrolRoute2D'], 'Rota de patrulha cíclica pronta para inimigos 2D.', 'nav', { type: 'sprite2d', glyph: 'PR', color: '#064e3b', accent: '#10b981', width: 1.9, height: 0.9, shape: 'line' }, { loop: true, pingPong: false }),
  n2('SteeringTarget2D', 'Node2D / Navegação & Caminhos 2D', ['Node', 'CanvasItem', 'Node2D', 'SteeringTarget2D'], 'Alvo dinâmico de perseguição ou fuga 2D.', 'nav', { type: 'sprite2d', glyph: 'ST', color: '#064e3b', accent: '#2dd4bf', width: 0.9, height: 0.9, shape: 'circle' }, { weight: 1 }),

  // 8. Node2D / Esqueleto & Deformação 2D (6)
  n2('Skeleton2D', 'Node2D / Esqueleto & Deformação 2D', ['Node', 'CanvasItem', 'Node2D', 'Skeleton2D'], 'Hierarquia de ossos para animação esqueletal 2D.', 'rig', { type: 'armature' }, { showBones: true }),
  n2('Bone2D', 'Node2D / Esqueleto & Deformação 2D', ['Node', 'CanvasItem', 'Node2D', 'Bone2D'], 'Osso individual articulável dentro de um Skeleton2D.', 'rig', { type: 'sprite2d', glyph: 'B', color: '#1e1b4b', accent: '#a78bfa', width: 1.2, height: 0.55, shape: 'bone' }, { length: 32, boneAngle: 0 }),
  n2('BoneAttachment2D', 'Node2D / Esqueleto & Deformação 2D', ['Node', 'CanvasItem', 'Node2D', 'BoneAttachment2D'], 'Acopla armas ou acessórios a um osso 2D.', 'rig', { type: 'sprite2d', glyph: 'BA', color: '#2e1065', accent: '#c084fc', width: 0.9, height: 0.9, shape: 'diamond' }, { boneName: '' }),
  n2('SkeletonModificationStack2D', 'Node2D / Esqueleto & Deformação 2D', ['Node', 'SkeletonModificationStack2D'], 'Pilha de modificadores IK e limites para ossos 2D.', 'rig', { type: 'empty' }, { enabled: true, strength: 1 }),
  n2('IKTarget2D', 'Node2D / Esqueleto & Deformação 2D', ['Node', 'CanvasItem', 'Node2D', 'Marker2D', 'IKTarget2D'], 'Alvo de cinemática inversa para membros 2D.', 'rig', { type: 'sprite2d', glyph: 'IK', color: '#3b0764', accent: '#e879f9', width: 0.85, height: 0.85, shape: 'circle' }, { chainLength: 2 }),
  n2('MorphSprite2D', 'Node2D / Esqueleto & Deformação 2D', ['Node', 'CanvasItem', 'Node2D', 'Polygon2D', 'MorphSprite2D'], 'Malha 2D deformável por alvos de expressão.', 'rig', { type: 'sprite2d', glyph: 'MS', color: '#2e1065', accent: '#a78bfa', width: 1.4, height: 1.4, shape: 'poly' }, { blendWeight: 0 }),

  // 9. Node2D / Áudio 2D (5)
  n2('AudioStreamPlayer2D', 'Node2D / Áudio 2D', ['Node', 'CanvasItem', 'Node2D', 'AudioStreamPlayer2D'], 'Emite áudio espacializado 2D com atenuação por distância.', 'audio', { type: 'sprite2d', glyph: '♪', color: '#0c4a6e', accent: '#22d3ee', width: 0.95, height: 0.95, shape: 'audio' }, { volumeDb: 0, maxDistance: 2000, autoplay: false }),
  n2('AudioListener2D', 'Node2D / Áudio 2D', ['Node', 'CanvasItem', 'Node2D', 'AudioListener2D'], 'Define o ponto de escuta do áudio posicional 2D.', 'audio', { type: 'sprite2d', glyph: 'AL', color: '#164e63', accent: '#67e8f9', width: 0.95, height: 0.95, shape: 'audio' }, { current: true }),
  n2('AudioStreamPlayer', 'Node2D / Áudio 2D', ['Node', 'AudioStreamPlayer'], 'Reprodutor global de música, UI e efeitos sonoros.', 'audio', { type: 'empty' }, { volumeDb: 0, bus: 'Master', autoplay: false }),
  n2('AudioZone2D', 'Node2D / Áudio 2D', ['Node', 'CanvasItem', 'Node2D', 'Area2D', 'AudioZone2D'], 'Área 2D que aplica reverberação ou trilha local.', 'audio', { type: 'sprite2d', glyph: 'AZ', color: '#083344', accent: '#22d3ee', width: 1.8, height: 1.2, shape: 'rect' }, { reverb: 0.3, fadeTime: 0.6 }),
  n2('FootstepEmitter2D', 'Node2D / Áudio 2D', ['Node', 'CanvasItem', 'Node2D', 'AudioStreamPlayer2D', 'FootstepEmitter2D'], 'Disparador posicional de sons de passos 2D.', 'audio', { type: 'sprite2d', glyph: 'FE', color: '#164e63', accent: '#67e8f9', width: 0.9, height: 0.9, shape: 'audio' }, { pitchRandom: 0.1 }),

  // 10. Node2D / Parallax & Cenário 2D (5)
  n2('Parallax2D', 'Node2D / Parallax & Cenário 2D', ['Node', 'CanvasItem', 'Node2D', 'Parallax2D'], 'Camada parallax moderna com rolagem automática.', 'env', { type: 'sprite2d', glyph: 'PX', color: '#1e293b', accent: '#38bdf8', width: 2.6, height: 1.3, shape: 'parallax' }, { scrollScaleX: 0.5, scrollScaleY: 0.5, repeatSizeX: 0 }),
  n2('ParallaxBackground', 'Node2D / Parallax & Cenário 2D', ['Node', 'CanvasLayer', 'ParallaxBackground'], 'Contêiner de planos de fundo em profundidade 2D.', 'env', { type: 'group' }, { scrollIgnoreCameraZoom: false }),
  n2('ParallaxLayer', 'Node2D / Parallax & Cenário 2D', ['Node', 'CanvasItem', 'Node2D', 'ParallaxLayer'], 'Plano individual de fundo dentro de ParallaxBackground.', 'env', { type: 'sprite2d', glyph: 'PL', color: '#1e293b', accent: '#7dd3fc', width: 2.4, height: 1.1, shape: 'parallax' }, { motionScaleX: 0.6, motionScaleY: 1 }),
  n2('ScrollingLayer2D', 'Node2D / Parallax & Cenário 2D', ['Node', 'CanvasItem', 'Node2D', 'ScrollingLayer2D'], 'Cenário 2D com rolagem contínua horizontal ou vertical.', 'env', { type: 'sprite2d', glyph: 'SL', color: '#0f172a', accent: '#38bdf8', width: 2.4, height: 1.0, shape: 'parallax' }, { scrollSpeedX: 40, scrollSpeedY: 0 }),
  n2('Backdrop2D', 'Node2D / Parallax & Cenário 2D', ['Node', 'CanvasItem', 'Node2D', 'Sprite2D', 'Backdrop2D'], 'Plano de fundo estático para composição de cenas 2D.', 'env', { type: 'sprite2d', glyph: 'BD', color: '#0f172a', accent: '#60a5fa', width: 3.2, height: 1.8, shape: 'rect' }, { parallaxFactor: 0.1 }),

  // 11. Control (26) — todos mapeados a Ui2DKind real e funcional na viewport 2D!
  n2('Control', 'Control', ['Node', 'CanvasItem', 'Control'], 'Nó base para interfaces gráficas (UI), HUD e menus.', 'control', { type: 'ui2d', uiKind: 'panel', label: 'Control', width: 220, height: 120, bgColor: 'rgba(15,23,42,0.22)', borderColor: 'rgba(110,231,183,0.45)', borderRadius: 6 }),
  n2('Label', 'Control', ['Node', 'CanvasItem', 'Control', 'Label'], 'Exibe texto simples com estilo, fonte e alinhamento.', 'control', { type: 'ui2d', uiKind: 'label', label: 'Label', text: 'Label' }),
  n2('RichTextLabel', 'Control', ['Node', 'CanvasItem', 'Control', 'RichTextLabel'], 'Texto enriquecido com suporte a formatação e múltiplas linhas.', 'control', { type: 'ui2d', uiKind: 'label', label: 'RichTextLabel', text: 'Texto rico (BBCode)', width: 280, height: 64 }),
  n2('Button', 'Control', ['Node', 'CanvasItem', 'Control', 'BaseButton', 'Button'], 'Botão interativo padrão com texto.', 'control', { type: 'ui2d', uiKind: 'button', label: 'Button', text: 'Botão' }),
  n2('TextureButton', 'Control', ['Node', 'CanvasItem', 'Control', 'BaseButton', 'TextureButton'], 'Botão interativo baseado em textura personalizada.', 'control', { type: 'ui2d', uiKind: 'button', label: 'TextureButton', text: 'TextureButton', bgColor: '#0f766e', borderColor: '#5eead4' }),
  n2('CheckBox', 'Control', ['Node', 'CanvasItem', 'Control', 'BaseButton', 'Button', 'CheckBox'], 'Caixa de seleção booleana com rótulo.', 'control', { type: 'ui2d', uiKind: 'check_box', label: 'CheckBox', text: 'Opção', checked: false }),
  n2('CheckButton', 'Control', ['Node', 'CanvasItem', 'Control', 'BaseButton', 'Button', 'CheckButton'], 'Botão alternador (toggle switch) de estado.', 'control', { type: 'ui2d', uiKind: 'check_box', label: 'CheckButton', text: 'Ativar', checked: true }),
  n2('LinkButton', 'Control', ['Node', 'CanvasItem', 'Control', 'BaseButton', 'LinkButton'], 'Botão em estilo hiperlink sublinhado.', 'control', { type: 'ui2d', uiKind: 'button', label: 'LinkButton', text: 'Abrir link', bgColor: 'transparent', borderColor: 'transparent' }),
  n2('OptionButton', 'Control', ['Node', 'CanvasItem', 'Control', 'BaseButton', 'Button', 'OptionButton'], 'Lista suspensa (dropdown) para escolher uma opção.', 'control', { type: 'ui2d', uiKind: 'button', label: 'OptionButton', text: 'Selecionar ▾', bgColor: '#1e293b', borderColor: '#475569' }),
  n2('MenuButton', 'Control', ['Node', 'CanvasItem', 'Control', 'BaseButton', 'Button', 'MenuButton'], 'Botão que abre um menu suspenso de ações.', 'control', { type: 'ui2d', uiKind: 'button', label: 'MenuButton', text: 'Menu ▾', bgColor: '#1e293b', borderColor: '#64748b' }),
  n2('LineEdit', 'Control', ['Node', 'CanvasItem', 'Control', 'LineEdit'], 'Campo de entrada de texto de uma linha.', 'control', { type: 'ui2d', uiKind: 'line_edit', label: 'LineEdit', placeholder: 'Digite aqui...' }),
  n2('TextEdit', 'Control', ['Node', 'CanvasItem', 'Control', 'TextEdit'], 'Editor de texto multilinha.', 'control', { type: 'ui2d', uiKind: 'line_edit', label: 'TextEdit', placeholder: 'Texto multilinha...', width: 260, height: 96 }),
  n2('CodeEdit', 'Control', ['Node', 'CanvasItem', 'Control', 'TextEdit', 'CodeEdit'], 'Campo de código com estética monoespaçada.', 'control', { type: 'ui2d', uiKind: 'line_edit', label: 'CodeEdit', placeholder: '-- código...', width: 280, height: 110, bgColor: '#090d16' }),
  n2('SpinBox', 'Control', ['Node', 'CanvasItem', 'Control', 'Range', 'SpinBox'], 'Campo numérico com incremento e decremento.', 'control', { type: 'ui2d', uiKind: 'line_edit', label: 'SpinBox', text: '0', width: 150, height: 34 }),
  n2('HSlider', 'Control', ['Node', 'CanvasItem', 'Control', 'Range', 'Slider', 'HSlider'], 'Controle deslizante horizontal de valor.', 'control', { type: 'ui2d', uiKind: 'slider', label: 'HSlider', value: 50, max: 100 }),
  n2('VSlider', 'Control', ['Node', 'CanvasItem', 'Control', 'Range', 'Slider', 'VSlider'], 'Controle deslizante vertical de valor.', 'control', { type: 'ui2d', uiKind: 'slider', label: 'VSlider', width: 42, height: 160, value: 50, max: 100 }),
  n2('ProgressBar', 'Control', ['Node', 'CanvasItem', 'Control', 'Range', 'ProgressBar'], 'Barra horizontal de progresso ou vida.', 'control', { type: 'ui2d', uiKind: 'progress_bar', label: 'ProgressBar', value: 65, max: 100 }),
  n2('TextureProgressBar', 'Control', ['Node', 'CanvasItem', 'Control', 'Range', 'TextureProgressBar'], 'Barra de progresso estilizada com preenchimento.', 'control', { type: 'ui2d', uiKind: 'progress_bar', label: 'TextureProgressBar', value: 75, max: 100, fillColor: '#38bdf8' }),
  n2('ColorRect', 'Control', ['Node', 'CanvasItem', 'Control', 'ColorRect'], 'Retângulo sólido de cor plana para UI.', 'control', { type: 'ui2d', uiKind: 'color_rect', label: 'ColorRect', bgColor: '#0284c7' }),
  n2('TextureRect', 'Control', ['Node', 'CanvasItem', 'Control', 'TextureRect'], 'Exibe uma imagem ou ícone dentro da interface.', 'control', { type: 'ui2d', uiKind: 'texture_rect', label: 'TextureRect' }),
  n2('NinePatchRect', 'Control', ['Node', 'CanvasItem', 'Control', 'NinePatchRect'], 'Painel de imagem 9-slice que escala sem distorcer bordas.', 'control', { type: 'ui2d', uiKind: 'panel', label: 'NinePatchRect', width: 220, height: 120, borderColor: '#5eead4', borderRadius: 10 }),
  n2('Panel', 'Control', ['Node', 'CanvasItem', 'Control', 'Panel'], 'Painel de fundo retangular para janelas e HUD.', 'control', { type: 'ui2d', uiKind: 'panel', label: 'Panel' }),
  n2('PanelContainer', 'Control', ['Node', 'CanvasItem', 'Control', 'Container', 'PanelContainer'], 'Contêiner que ajusta filhos dentro de um painel.', 'control', { type: 'ui2d', uiKind: 'panel', label: 'PanelContainer', padding: 12 }),
  n2('VBoxContainer', 'Control', ['Node', 'CanvasItem', 'Control', 'Container', 'BoxContainer', 'VBoxContainer'], 'Organiza controles filhos verticalmente.', 'control', { type: 'ui2d', uiKind: 'vbox', label: 'VBoxContainer' }),
  n2('HBoxContainer', 'Control', ['Node', 'CanvasItem', 'Control', 'Container', 'BoxContainer', 'HBoxContainer'], 'Organiza controles filhos horizontalmente.', 'control', { type: 'ui2d', uiKind: 'hbox', label: 'HBoxContainer' }),
  n2('GridContainer', 'Control', ['Node', 'CanvasItem', 'Control', 'Container', 'GridContainer'], 'Organiza controles filhos em grade de colunas.', 'control', { type: 'ui2d', uiKind: 'grid', label: 'GridContainer', columns: 2 }),

  // 12. CanvasLayer (5)
  n2('CanvasLayer', 'CanvasLayer', ['Node', 'CanvasLayer'], 'Camada independente para HUD, menus e overlays 2D.', 'canvas', { type: 'group' }, { layer: 1, followViewportEnabled: false }),
  n2('CenterContainer', 'CanvasLayer', ['Node', 'CanvasItem', 'Control', 'Container', 'CenterContainer'], 'Centraliza automaticamente os controles filhos.', 'canvas', { type: 'ui2d', uiKind: 'center', label: 'CenterContainer' }),
  n2('MarginContainer', 'CanvasLayer', ['Node', 'CanvasItem', 'Control', 'Container', 'MarginContainer'], 'Aplica margens internas uniformes aos controles filhos.', 'canvas', { type: 'ui2d', uiKind: 'margin', label: 'MarginContainer' }),
  n2('ScrollContainer', 'CanvasLayer', ['Node', 'CanvasItem', 'Control', 'Container', 'ScrollContainer'], 'Contêiner com rolagem para listas extensas de UI.', 'canvas', { type: 'ui2d', uiKind: 'panel', label: 'ScrollContainer', width: 260, height: 180 }),
  n2('TabContainer', 'CanvasLayer', ['Node', 'CanvasItem', 'Control', 'Container', 'TabContainer'], 'Contêiner organizado em abas navegáveis.', 'canvas', { type: 'ui2d', uiKind: 'panel', label: 'TabContainer', width: 320, height: 200 }),
];

/* ================================================================== */
/* EXACTLY 130 3D SCENE RESOURCES (GODOT 4 ORDER)                      */
/* ================================================================== */

export const GODOT_3D_NODES: GodotNodeDef[] = [
  // 1. Node (10)
  n3('SceneRootNode', 'Node', ['Node'], 'Nó raiz lógico para organizar subcenas 3D.', 'node', { type: 'group' }, { processMode: 'inherit' }),
  n3('StateMachineNode', 'Node', ['Node', 'StateMachineNode'], 'Gerenciador de estados de jogo e personagens 3D.', 'node', { type: 'empty' }, { initialState: 'idle' }),
  n3('BehaviorTreeNode', 'Node', ['Node', 'BehaviorTreeNode'], 'Árvore de comportamento modular para IA 3D.', 'node', { type: 'empty', aiEnabled: true }, { tickRate: 10 }),
  n3('SignalBusNode', 'Node', ['Node', 'SignalBusNode'], 'Barramento desacoplado de eventos e sinais da cena.', 'node', { type: 'empty' }, { scope: 'scene' }),
  n3('EventDispatcherNode', 'Node', ['Node', 'EventDispatcherNode'], 'Despachante de eventos e gatilhos entre objetos 3D.', 'node', { type: 'empty' }, { active: true }),
  n3('InventoryNode', 'Node', ['Node', 'InventoryNode'], 'Estrutura lógica para armazenar itens e equipamentos.', 'node', { type: 'empty' }, { maxSlots: 24 }),
  n3('DialogueNode', 'Node', ['Node', 'DialogueNode'], 'Controlador de falas, opções e diálogos em cenas 3D.', 'node', { type: 'empty' }, { speaker: '' }),
  n3('SaveGameNode', 'Node', ['Node', 'SaveGameNode'], 'Gerenciador de pontos de salvamento e estado.', 'node', { type: 'empty' }, { slot: 'default' }),
  n3('GameClockNode', 'Node', ['Node', 'GameClockNode'], 'Temporizador global de ciclo, ondas e eventos 3D.', 'node', { type: 'empty' }, { timeScale: 1, running: true }),
  n3('NetworkSessionNode', 'Node', ['Node', 'NetworkSessionNode'], 'Nó de coordenação para sessões multiplayer 3D.', 'node', { type: 'empty' }, { maxPeers: 8, authority: 'server' }),

  // 2. Node3D (6)
  n3('Node3D', 'Node3D', ['Node', 'Node3D'], 'Objeto espacial base 3D com posição, rotação e escala.', 'node3d', { type: 'group' }, { topLevel: false }),
  n3('Marker3D', 'Node3D', ['Node', 'Node3D', 'Marker3D'], 'Marcador de referência espacial 3D (pivô, spawn, socket).', 'node3d', { type: 'empty' }, { gizmoExtents: 0.25 }),
  n3('RemoteTransform3D', 'Node3D', ['Node', 'Node3D', 'RemoteTransform3D'], 'Espelha posição, rotação e escala para outro nó 3D.', 'node3d', { type: 'empty' }, { updatePosition: true, updateRotation: true, updateScale: true }),
  n3('Pivot3D', 'Node3D', ['Node', 'Node3D', 'Pivot3D'], 'Ponto de articulação para rotações e dobradiças 3D.', 'node3d', { type: 'group' }, { lockAxis: 'none' }),
  n3('SpawnPoint3D', 'Node3D', ['Node', 'Node3D', 'Marker3D', 'SpawnPoint3D'], 'Ponto de entrada para jogadores, NPCs e itens 3D.', 'node3d', { type: 'empty' }, { team: 'default', radius: 0.5 }),
  n3('AnchorGroup3D', 'Node3D', ['Node', 'Node3D', 'AnchorGroup3D'], 'Grupo organizador de cenários e submontagens 3D.', 'node3d', { type: 'group' }, { frozen: false }),

  // 3. Node3D / GeometryInstance3D (21)
  n3('MeshInstance3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'VisualInstance3D', 'GeometryInstance3D', 'MeshInstance3D'], 'Instância de malha 3D genérica com material PBR.', 'node3d', { type: 'mesh', primitive: 'cube', color: '#94a3b8' }, { castShadow: true }, undefined, 'Malha / Cubo', 'malha mesh cubo cube'),
  n3('MultiMeshInstance3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'VisualInstance3D', 'GeometryInstance3D', 'MultiMeshInstance3D'], 'Renderiza múltiplas instâncias 3D em lote (GPU instancing).', 'node3d', { type: 'mesh', primitive: 'cube', scale: [0.65, 0.65, 0.65], color: '#818cf8' }, { instanceCount: 32 }, undefined, 'Multi-Malha', 'multimesh instancing'),
  n3('CubeMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'CubeMesh'], 'Cubo 3D sólido padrão com material PBR.', 'node3d', { type: 'mesh', primitive: 'cube', color: '#cbd5e1' }, { sizeX: 1, sizeY: 1, sizeZ: 1 }, undefined, 'Cubo', 'cubo cube bloco box'),
  n3('BoxMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'BoxMesh'], 'Caixa / cubo paramétrico 3D.', 'node3d', { type: 'mesh', primitive: 'cube', color: '#cbd5e1' }, { sizeX: 1, sizeY: 1, sizeZ: 1 }, undefined, 'Caixa / Cubo', 'caixa cubo cube box'),
  n3('PlaneMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'PlaneMesh'], 'Plano subdividido 3D para pisos e superfícies.', 'node3d', { type: 'mesh', primitive: 'plane', color: '#64748b', physics: { enabled: false, isStatic: true } }, { size: 4 }, undefined, 'Plano', 'plano plane chao piso'),
  n3('CheckerGround3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'CheckerGround'], 'Plano de chão quadriculado finito (200×200 m) estilo Unity, selecionável e editável na hierarquia e no Inspector.', 'node3d', { type: 'mesh', primitive: 'checker_ground', color: '#ffffff', roughness: 0.88, metallic: 0, physics: { enabled: false, isStatic: true, colliderShape: 'plane' } }, { size: 200, tileSize: 1 }, undefined, 'Chão Quadriculado', 'chao quadriculado unity checker floor ground piso grade referencia 200'),
  n3('GridMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'GridMesh'], 'Malha em grade horizontal subdividida 3D.', 'node3d', { type: 'mesh', primitive: 'grid', color: '#475569', physics: { enabled: false, isStatic: true } }, { subdivisions: 8 }, undefined, 'Grade', 'grade grid malha'),
  n3('CircleMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'CircleMesh'], 'Círculo / disco geométrico plano 3D.', 'node3d', { type: 'mesh', primitive: 'circle', color: '#cbd5e1' }, { radius: 1, segments: 32 }, undefined, 'Círculo', 'circulo circle disco'),
  n3('SphereMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'SphereMesh'], 'Esfera UV suave para modelagem e colisões visuais.', 'node3d', { type: 'mesh', primitive: 'sphere', color: '#e2e8f0' }, { radius: 0.5, rings: 18 }, undefined, 'Esfera', 'esfera sphere bola'),
  n3('IcosphereMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'IcosphereMesh'], 'Esfera geodésica com topologia triangular uniforme.', 'node3d', { type: 'mesh', primitive: 'icosphere', color: '#94a3b8' }, { radius: 0.5, subdivisions: 2 }, undefined, 'Icoesfera', 'icoesfera icosphere esfera'),
  n3('CylinderMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'CylinderMesh'], 'Cilindro 3D para pilares, rodas e tubulações.', 'node3d', { type: 'mesh', primitive: 'cylinder', color: '#cbd5e1' }, { radius: 0.5, height: 1 }, undefined, 'Cilindro', 'cilindro cylinder pilar tubo'),
  n3('ConeMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'ConeMesh'], 'Cone geométrico 3D.', 'node3d', { type: 'mesh', primitive: 'cone', color: '#cbd5e1' }, { radius: 0.5, height: 1 }, undefined, 'Cone', 'cone piramide'),
  n3('CapsuleMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'CapsuleMesh'], 'Cápsula vertical de 1,75 m ideal para avatares e protótipos.', 'node3d', { type: 'mesh', primitive: 'capsule', color: '#bfdbfe' }, { radius: 0.3, height: 1.15 }, undefined, 'Cápsula', 'capsula capsule'),
  n3('TorusMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'TorusMesh'], 'Toro (anel) geométrico 3D.', 'node3d', { type: 'mesh', primitive: 'torus', color: '#cbd5e1' }, { innerRadius: 0.3, outerRadius: 0.6 }, undefined, 'Toro', 'toro torus rosquinha'),
  n3('RingMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'RingMesh'], 'Anel fino 3D para aros, halos e detalhes.', 'node3d', { type: 'mesh', primitive: 'ring', color: '#cbd5e1' }, { radius: 0.55, thickness: 0.08 }, undefined, 'Anel', 'anel ring aro'),
  n3('PrismMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'PrismMesh'], 'Prisma triangular 3D para telhados e geometrias angulares.', 'node3d', { type: 'mesh', primitive: 'prism', color: '#cbd5e1' }, { width: 1.4, height: 1.2, depth: 1.4 }, undefined, 'Prisma', 'prisma prism triangulo'),
  n3('WedgeMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'WedgeMesh'], 'Rampa / cunha inclinada 3D para pisos e blockout.', 'node3d', { type: 'mesh', primitive: 'wedge', color: '#cbd5e1' }, { width: 1.6, height: 1.0, depth: 1.8 }, undefined, 'Rampa / Cunha', 'rampa wedge cunha'),
  n3('ArchMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'ArchMesh'], 'Arco arquitetônico 3D para portais, pontes e janelas.', 'node3d', { type: 'mesh', primitive: 'arch', color: '#cbd5e1' }, { radius: 0.9, thickness: 0.28 }, undefined, 'Arco', 'arco arch portal'),
  n3('QuadMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'QuadMesh'], 'Quad vertical simples voltado para frente (Z+).', 'node3d', { type: 'mesh', primitive: 'quad', color: '#e2e8f0' }, { width: 1.6, height: 1.6 }, undefined, 'Quad', 'quad placa painel'),
  n3('TubeTrailMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'TubeTrailMesh'], 'Anel / tubo base para efeitos de trilha tubular.', 'node3d', { type: 'mesh', primitive: 'ring', color: '#38bdf8' }, { radius: 0.5, sections: 24 }),
  n3('RibbonTrailMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'RibbonTrailMesh'], 'Fita geométrica para rastros e banners 3D.', 'node3d', { type: 'mesh', primitive: 'quad', scale: [2.0, 0.35, 1], color: '#818cf8' }, { sections: 8 }),
  n3('TextMesh3D', 'Node3D / GeometryInstance3D', ['Node', 'Node3D', 'GeometryInstance3D', 'MeshInstance3D', 'TextMesh'], 'Placa de suporte para texto extrudado 3D.', 'node3d', { type: 'mesh', primitive: 'cube', scale: [1.8, 0.55, 0.16], color: '#f8fafc' }, { text: 'PRISM', depth: 0.16 }),

  // 3b. Node3D / Materiais & Shaders 3D (16)
  n3('StandardMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'BaseMaterial3D', 'StandardMaterial3D'], 'Material PBR padrão. Aplica ao objeto selecionado ou cria esfera de material na cena.', 'material', { type: 'material', color: '#cbd5e1', roughness: 0.48, metallic: 0.06 }, { roughness: 0.48, metallic: 0.06 }, undefined, 'PBR Padrão', 'material pbr standard padrao'),
  n3('ORMMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'BaseMaterial3D', 'ORMMaterial3D'], 'Material PBR otimizado para mapas de Oclusão, Rugosidade e Metalicidade.', 'material', { type: 'material', color: '#94a3b8', roughness: 0.42, metallic: 0.25 }, { roughness: 0.42, metallic: 0.25 }, undefined, 'PBR ORM', 'material orm pbr textura'),
  n3('ShaderMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'ShaderMaterial'], 'Material com Shader GLSL customizado ativo na GPU.', 'material', { type: 'material', color: '#6366f1', roughness: 0.35, metallic: 0.1, customShader: true }, { customShader: true }, undefined, 'Shader GLSL', 'shader glsl material custom'),
  n3('ToonMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'ToonMaterial3D'], 'Material estilizado Cel / Toon com bandas definidas de luz e sombra.', 'material', { type: 'material', color: '#60a5fa', roughness: 0.65, metallic: 0, shaderModel: 'cel' }, { shaderModel: 'cel' }, undefined, 'Cel / Toon', 'toon cel anime estilizado material'),
  n3('MetalMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'MetalMaterial3D'], 'Material metálico escovado PBR para estruturas, armas e máquinas.', 'material', { type: 'material', color: '#94a3b8', roughness: 0.26, metallic: 0.94, envMapIntensity: 1.35 }, { roughness: 0.26, metallic: 0.94 }, undefined, 'Metal Escovado', 'metal aco ferro aluminio material'),
  n3('ChromeMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'ChromeMaterial3D'], 'Material cromo polido altamente refletivo para peças e espelhos.', 'material', { type: 'material', color: '#f1f5f9', roughness: 0.05, metallic: 1.0, clearcoat: 0.6, envMapIntensity: 1.8 }, { roughness: 0.05, metallic: 1.0 }, undefined, 'Cromo / Espelho', 'cromo chrome espelho reflexo metal material'),
  n3('GoldMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'GoldMaterial3D'], 'Material ouro metálico PBR de alto brilho.', 'material', { type: 'material', color: '#f5b841', roughness: 0.18, metallic: 0.98, envMapIntensity: 1.5 }, { roughness: 0.18, metallic: 0.98 }, undefined, 'Ouro', 'ouro gold dourado metal material'),
  n3('GlassMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'GlassMaterial3D'], 'Material vidro físico PBR com refração (IOR 1.52) e transmissão.', 'material', { type: 'material', color: '#dff4ff', roughness: 0.04, metallic: 0.0, opacity: 0.38, transparent: true, transmission: 0.92, ior: 1.52, thickness: 0.25, clearcoat: 0.85, envMapIntensity: 1.6 }, { transmission: 0.92, ior: 1.52 }, undefined, 'Vidro', 'vidro glass cristal transparente material'),
  n3('WaterMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'WaterMaterial3D'], 'Material água cristalina PBR com refração (IOR 1.33) e reflexo especular.', 'material', { type: 'material', color: '#0ea5e9', roughness: 0.06, metallic: 0.05, opacity: 0.72, transparent: true, transmission: 0.78, ior: 1.33, thickness: 0.4, clearcoat: 1.0, envMapIntensity: 1.5 }, { transmission: 0.78, ior: 1.33 }, undefined, 'Água', 'agua water liquido material'),
  n3('PlasticMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'PlasticMaterial3D'], 'Material plástico polido PBR com camada de verniz clearcoat.', 'material', { type: 'material', color: '#ef4444', roughness: 0.28, metallic: 0.0, clearcoat: 0.85, clearcoatRoughness: 0.08 }, { roughness: 0.28, clearcoat: 0.85 }, undefined, 'Plástico', 'plastico plastic verniz material'),
  n3('RubberMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'RubberMaterial3D'], 'Material borracha fosca PBR para pneus, alças e proteções.', 'material', { type: 'material', color: '#1e293b', roughness: 0.9, metallic: 0.02 }, { roughness: 0.9, metallic: 0.02 }, undefined, 'Borracha', 'borracha rubber fosco pneu material'),
  n3('WoodMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'WoodMaterial3D'], 'Material madeira natural PBR com acabamento semibrilho.', 'material', { type: 'material', color: '#8b5a2b', roughness: 0.76, metallic: 0.0 }, { roughness: 0.76, metallic: 0.0 }, undefined, 'Madeira', 'madeira wood tabua tronco material'),
  n3('StoneMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'StoneMaterial3D'], 'Material pedra / concreto mineral PBR para cenários e arquitetura.', 'material', { type: 'material', color: '#64748b', roughness: 0.88, metallic: 0.02 }, { roughness: 0.88, metallic: 0.02 }, undefined, 'Pedra / Concreto', 'pedra concreto rocha stone tijolo material'),
  n3('FabricMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'FabricMaterial3D'], 'Material tecido PBR com brilho microfibra (sheen) realista.', 'material', { type: 'material', color: '#4f46e5', roughness: 0.84, metallic: 0.0, sheen: 0.85, sheenColor: '#c7d2fe' }, { roughness: 0.84, sheen: 0.85 }, undefined, 'Tecido', 'tecido pano roupa fabric sheen material'),
  n3('EmissiveMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'EmissiveMaterial3D'], 'Material neon emissivo PBR que emite luz e realce Bloom.', 'material', { type: 'material', color: '#38bdf8', roughness: 0.25, metallic: 0.1, emissive: '#38bdf8', emissiveIntensity: 2.6 }, { emissiveIntensity: 2.6 }, undefined, 'Neon / Emissivo', 'neon emissivo luz brilho glow material'),
  n3('IridescentMaterial3D', 'Node3D / Materiais & Shaders 3D', ['Resource', 'Material', 'StandardMaterial3D', 'IridescentMaterial3D'], 'Material furta-cor / holográfico PBR com camada iridescente.', 'material', { type: 'material', color: '#a855f7', roughness: 0.16, metallic: 0.55, iridescence: 1.0, clearcoat: 0.9, envMapIntensity: 1.5 }, { iridescence: 1.0, metallic: 0.55 }, undefined, 'Iridescente', 'iridescente holografico furta-cor material'),

  // 4. Node3D / CSG (7)
  n3('CSGCombiner3D', 'Node3D / CSG', ['Node', 'Node3D', 'VisualInstance3D', 'GeometryInstance3D', 'CSGShape3D', 'CSGCombiner3D'], 'Agrupa formas CSG para operações booleanas (União/Subtração).', 'csg', { type: 'group' }, { operation: 'union', useCollision: true }),
  n3('CSGBox3D', 'Node3D / CSG', ['Node', 'Node3D', 'CSGShape3D', 'CSGPrimitive3D', 'CSGBox3D'], 'Bloco CSG de prototipagem rápida (greyboxing).', 'csg', { type: 'mesh', primitive: 'cube', color: '#f59e0b' }, { operation: 'union', useCollision: true }),
  n3('CSGSphere3D', 'Node3D / CSG', ['Node', 'Node3D', 'CSGShape3D', 'CSGPrimitive3D', 'CSGSphere3D'], 'Esfera CSG para esculpir cavidades e cúpulas.', 'csg', { type: 'mesh', primitive: 'sphere', color: '#f59e0b' }, { operation: 'union', useCollision: true }),
  n3('CSGCylinder3D', 'Node3D / CSG', ['Node', 'Node3D', 'CSGShape3D', 'CSGPrimitive3D', 'CSGCylinder3D'], 'Cilindro CSG para colunas, túneis e furos.', 'csg', { type: 'mesh', primitive: 'cylinder', color: '#f59e0b' }, { operation: 'union', useCollision: true }),
  n3('CSGTorus3D', 'Node3D / CSG', ['Node', 'Node3D', 'CSGShape3D', 'CSGPrimitive3D', 'CSGTorus3D'], 'Toro CSG para arcos circulares e molduras.', 'csg', { type: 'mesh', primitive: 'torus', color: '#f59e0b' }, { operation: 'union', useCollision: true }),
  n3('CSGPolygon3D', 'Node3D / CSG', ['Node', 'Node3D', 'CSGShape3D', 'CSGPrimitive3D', 'CSGPolygon3D'], 'Rampa/cunha CSG extrudada de perfil poligonal.', 'csg', { type: 'mesh', primitive: 'wedge', color: '#f59e0b' }, { mode: 'depth', depth: 1.5, useCollision: true }),
  n3('CSGMesh3D', 'Node3D / CSG', ['Node', 'Node3D', 'CSGShape3D', 'CSGPrimitive3D', 'CSGMesh3D'], 'Arco arquitetônico CSG baseado em malha arbitrária.', 'csg', { type: 'mesh', primitive: 'arch', color: '#fbbf24' }, { operation: 'union', useCollision: true }),

  // 5. Node3D / Física 3D (22)
  n3('CharacterBody3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'CollisionObject3D', 'PhysicsBody3D', 'CharacterBody3D'], 'Corpo 3D cinemático para personagens controláveis.', 'physics', { type: 'mesh', primitive: 'capsule', color: '#fb7185', physics: { enabled: true, bodyType: 'kinematic', mass: 1, gravity: true, isStatic: false, colliderShape: 'capsule' } }, { floorMaxAngle: 45, slideOnCeiling: true }),
  n3('RigidBody3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'CollisionObject3D', 'PhysicsBody3D', 'RigidBody3D'], 'Corpo rígido dinâmico 3D afetado por gravidade e forças.', 'physics', { type: 'mesh', primitive: 'cube', scale: [0.9, 0.9, 0.9], color: '#f97316', physics: { enabled: true, bodyType: 'dynamic', mass: 1, gravity: true, isStatic: false, colliderShape: 'box' } }, { mass: 1, gravityScale: 1, freeze: false }),
  n3('StaticBody3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'CollisionObject3D', 'PhysicsBody3D', 'StaticBody3D'], 'Corpo estático 3D para cenários, pisos e paredes.', 'physics', { type: 'mesh', primitive: 'cube', scale: [4.0, 0.25, 4.0], color: '#475569', physics: { enabled: true, bodyType: 'static', mass: 0, gravity: false, isStatic: true, colliderShape: 'box' } }, { friction: 0.9, bounce: 0 }),
  n3('AnimatableBody3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'CollisionObject3D', 'PhysicsBody3D', 'AnimatableBody3D'], 'Plataforma móvel 3D que empurra corpos dinâmicos.', 'physics', { type: 'mesh', primitive: 'cube', scale: [2.5, 0.25, 2.0], color: '#60a5fa', physics: { enabled: true, bodyType: 'kinematic', mass: 0, gravity: false, isStatic: false, colliderShape: 'box' } }, { syncToPhysics: true }),
  n3('PhysicalBone3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'CollisionObject3D', 'PhysicsBody3D', 'PhysicalBone3D'], 'Osso físico 3D para simulações de ragdoll.', 'physics', { type: 'mesh', primitive: 'capsule', scale: [0.25, 0.35, 0.25], color: '#c084fc', physics: { enabled: false, bodyType: 'dynamic', mass: 0.5, colliderShape: 'capsule' } }, { jointType: 'none', friction: 0.8 }),
  n3('SoftBody3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'MeshInstance3D', 'SoftBody3D'], 'Malha deformável 3D para tecidos e superfícies macias.', 'physics', { type: 'cloth', color: '#f472b6', width: 1.5, height: 1.5 }, { totalMass: 1, simulationPrecision: 5 }),
  n3('VehicleBody3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'CollisionObject3D', 'PhysicsBody3D', 'RigidBody3D', 'VehicleBody3D'], 'Chassi de veículo 3D em escala real (1,85×1,35×4,30 m).', 'physics', { type: 'mesh', primitive: 'cube', scale: [1.85, 1.35, 4.30], color: '#ef4444', physics: { enabled: true, bodyType: 'dynamic', mass: 1200, gravity: true, colliderShape: 'box' } }, { engineForce: 0, steering: 0, brake: 0 }),
  n3('VehicleWheel3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'VehicleWheel3D'], 'Roda física com suspensão e atrito para VehicleBody3D.', 'physics', { type: 'mesh', primitive: 'cylinder', scale: [0.66, 0.24, 0.66], color: '#1e293b' }, { wheelRadius: 0.33, suspensionTravel: 0.22, useAsTraction: true }),
  n3('Area3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'CollisionObject3D', 'Area3D'], 'Volume sensor 3D para detecção de entrada e saída.', 'physics', { type: 'mesh', primitive: 'cube', scale: [2.0, 2.0, 2.0], color: '#14b8a6', wireframe: true, physics: { enabled: false, isTrigger: true, colliderShape: 'box' } }, { monitoring: true, monitorable: true }),
  n3('CollisionShape3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'CollisionShape3D'], 'Forma geométrica de colisão vinculada a um corpo 3D.', 'physics', { type: 'empty', physics: { enabled: false, colliderShape: 'box' } }, { shape: 'box', disabled: false }),
  n3('CollisionPolygon3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'CollisionPolygon3D'], 'Colisor extrudado a partir de um polígono 2D no espaço 3D.', 'physics', { type: 'empty', physics: { enabled: false, colliderShape: 'polygon' } }, { depth: 1, margin: 0.04 }),
  n3('RayCast3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'RayCast3D'], 'Raio de consulta física 3D para linha de visão e chão.', 'physics', { type: 'empty' }, { targetY: -2, collideWithAreas: false, enabled: true }),
  n3('ShapeCast3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'ShapeCast3D'], 'Varredura volumétrica de colisão 3D.', 'physics', { type: 'empty' }, { maxResults: 16, margin: 0, enabled: true }),
  n3('PinJoint3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'Joint3D', 'PinJoint3D'], 'Junta esférica que trava dois corpos 3D em um ponto.', 'physics', { type: 'empty' }, { bias: 0.3, damping: 1 }),
  n3('HingeJoint3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'Joint3D', 'HingeJoint3D'], 'Dobradiça 3D para portas, alavancas e rodas.', 'physics', { type: 'empty' }, { angularLimitEnabled: true, motorEnabled: false }),
  n3('SliderJoint3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'Joint3D', 'SliderJoint3D'], 'Junta linear deslizante 3D para pistões e gavetas.', 'physics', { type: 'empty' }, { upperLimit: 1, lowerLimit: -1 }),
  n3('ConeTwistJoint3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'Joint3D', 'ConeTwistJoint3D'], 'Junta cônica com limite de torção para ragdolls 3D.', 'physics', { type: 'empty' }, { swingSpan: 45, twistSpan: 30 }),
  n3('Generic6DOFJoint3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'Joint3D', 'Generic6DOFJoint3D'], 'Junta completa com 6 graus de liberdade em 3D.', 'physics', { type: 'empty' }, { linearLimit: true, angularLimit: true }),
  n3('SpringArm3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'SpringArm3D'], 'Braço de câmera com colisão automática contra paredes.', 'physics', { type: 'empty' }, { springLength: 4.5, margin: 0.2 }),
  n3('WorldBoundary3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'CollisionShape3D', 'WorldBoundaryShape3D'], 'Plano infinito de segurança para impedir queda do cenário.', 'physics', { type: 'mesh', primitive: 'plane', scale: [10, 1, 10], color: '#334155', physics: { enabled: false, isStatic: true, colliderShape: 'plane' } }, { planeY: 0 }),
  n3('TriggerVolume3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'Area3D', 'TriggerVolume3D'], 'Gatilho volumétrico 3D para checkpoints e eventos.', 'physics', { type: 'mesh', primitive: 'cube', scale: [2.0, 2.2, 2.0], color: '#2dd4bf', wireframe: true, physics: { enabled: false, isTrigger: true, colliderShape: 'box' } }, { once: true }),
  n3('PhysicsMaterialZone3D', 'Node3D / Física 3D', ['Node', 'Node3D', 'Area3D', 'PhysicsMaterialZone3D'], 'Zona espacial que altera atrito, empuxo ou gravidade.', 'physics', { type: 'mesh', primitive: 'cube', scale: [2.4, 1.0, 2.4], color: '#38bdf8', wireframe: true, physics: { enabled: false, isTrigger: true, colliderShape: 'box' } }, { gravityScale: 0.5, drag: 0.2 }),

  // 6. Node3D / Luzes 3D (8)
  n3('DirectionalLight3D', 'Node3D / Luzes 3D', ['Node', 'Node3D', 'VisualInstance3D', 'Light3D', 'DirectionalLight3D'], 'Luz direcional global que simula sol ou lua.', 'light', { type: 'light', lightType: 'directional', color: '#fff5e6', intensity: 2.2, castShadow: true }, { shadowEnabled: true }),
  n3('OmniLight3D', 'Node3D / Luzes 3D', ['Node', 'Node3D', 'VisualInstance3D', 'Light3D', 'OmniLight3D'], 'Luz pontual omnidirecional 3D (lâmpadas, tochas).', 'light', { type: 'light', lightType: 'point', color: '#ffe4b5', intensity: 3.5, distance: 16, castShadow: true }, { omniRange: 16 }),
  n3('SpotLight3D', 'Node3D / Luzes 3D', ['Node', 'Node3D', 'VisualInstance3D', 'Light3D', 'SpotLight3D'], 'Holofote cônico 3D direcionado com penumbra.', 'light', { type: 'light', lightType: 'spot', color: '#ffffff', intensity: 5.0, distance: 18, castShadow: true }, { spotAngle: 42 }),
  n3('AreaLight3D', 'Node3D / Luzes 3D', ['Node', 'Node3D', 'VisualInstance3D', 'Light3D', 'AreaLight3D'], 'Luz retangular suave de estúdio para reflexos amplos.', 'light', { type: 'light', lightType: 'area', color: '#f8fafc', intensity: 3.0 }, { width: 2, height: 2 }),
  n3('AmbientLight3D', 'Node3D / Luzes 3D', ['Node', 'Node3D', 'VisualInstance3D', 'Light3D', 'AmbientLight3D'], 'Luz ambiente uniforme para preenchimento suave.', 'light', { type: 'light', lightType: 'ambient', color: '#cbd5e1', intensity: 0.7 }, { energy: 0.7 }),
  n3('HemisphereFill3D', 'Node3D / Luzes 3D', ['Node', 'Node3D', 'Light3D', 'HemisphereFill3D'], 'Preenchimento céu/solo suave para ambientes externos.', 'light', { type: 'light', lightType: 'ambient', color: '#bfdbfe', intensity: 0.9 }, { skyColor: '#bfdbfe', groundColor: '#475569' }),
  n3('SunRig3D', 'Node3D / Luzes 3D', ['Node', 'Node3D', 'DirectionalLight3D', 'SunRig3D'], 'Conjunto de luz solar quente de alta intensidade.', 'light', { type: 'light', lightType: 'directional', color: '#ffedd5', intensity: 3.0, castShadow: true }, { elevation: 45, azimuth: 35 }),
  n3('RimLight3D', 'Node3D / Luzes 3D', ['Node', 'Node3D', 'SpotLight3D', 'RimLight3D'], 'Luz de contorno (rim light) para destacar personagens.', 'light', { type: 'light', lightType: 'spot', color: '#93c5fd', intensity: 4.0, distance: 14, castShadow: false }, { contrast: 1.2 }),

  // 7. Node3D / Ambiente & GI 3D (9)
  n3('WorldEnvironment', 'Node3D / Ambiente & GI 3D', ['Node', 'WorldEnvironment'], 'Controla céu, tonemapping, glow, névoa e pós-processo 3D.', 'env', { type: 'empty' }, { tonemap: 'aces', glowEnabled: true, fogEnabled: false }),
  n3('ReflectionProbe', 'Node3D / Ambiente & GI 3D', ['Node', 'Node3D', 'VisualInstance3D', 'ReflectionProbe'], 'Captura reflexos locais 360° para superfícies metálicas.', 'env', { type: 'empty' }, { boxProjection: false, intensity: 1, maxDistance: 20 }),
  n3('VoxelGI', 'Node3D / Ambiente & GI 3D', ['Node', 'Node3D', 'VisualInstance3D', 'VoxelGI'], 'Iluminação global indireta em tempo real baseada em voxels.', 'env', { type: 'empty' }, { subdiv: 128, energy: 1 }),
  n3('LightmapGI', 'Node3D / Ambiente & GI 3D', ['Node', 'Node3D', 'VisualInstance3D', 'LightmapGI'], 'Iluminação global pré-calculada (bake) para cenários estáticos.', 'env', { type: 'empty' }, { quality: 'high', bounces: 3 }),
  n3('LightmapProbe', 'Node3D / Ambiente & GI 3D', ['Node', 'Node3D', 'LightmapProbe'], 'Sonda de luz para iluminar objetos dinâmicos no cenário.', 'env', { type: 'empty' }, { radius: 4 }),
  n3('FogVolume', 'Node3D / Ambiente & GI 3D', ['Node', 'Node3D', 'VisualInstance3D', 'FogVolume'], 'Volume localizado de neblina atmosférica 3D.', 'env', { type: 'mesh', primitive: 'cube', scale: [6, 3, 6], color: '#cbd5e1', wireframe: true }, { density: 0.25, albedo: '#e2e8f0' }),
  n3('Decal', 'Node3D / Ambiente & GI 3D', ['Node', 'Node3D', 'VisualInstance3D', 'Decal'], 'Projeta texturas e detalhes (rachaduras, manchas) em superfícies.', 'env', { type: 'mesh', primitive: 'quad', scale: [1.2, 1.2, 1], color: '#94a3b8' }, { modulateAlpha: 1, upperFade: 0.3 }),
  n3('SkyDome3D', 'Node3D / Ambiente & GI 3D', ['Node', 'Node3D', 'SkyDome3D'], 'Referência de domo celeste procedural 360°.', 'env', { type: 'empty' }, { turbidity: 10, sunAngle: 30 }),
  n3('ColorGradingVolume3D', 'Node3D / Ambiente & GI 3D', ['Node', 'Node3D', 'ColorGradingVolume3D'], 'Volume de ajuste de contraste, saturação e cor cinematográfica.', 'env', { type: 'empty' }, { exposure: 0, saturation: 1, contrast: 1 }),
  n3('Outline3D', 'Node3D / Ambiente & GI 3D', ['Node', 'Node3D', 'Outline3D'], 'Contorno configurável com cor, espessura, opacidade e alvo por material ou objeto.', 'outline', { type: 'empty' }, { enabled: true, color: '#0b0c12', width: 0.024, opacity: 1, jitter: 0, targetScope: 'global', targetMaterialId: '', targetObjectId: '' }),

  // 8. Node3D / Câmeras & Visibilidade 3D (8)
  n3('Camera3D', 'Node3D / Câmeras & Visibilidade 3D', ['Node', 'Node3D', 'Camera3D'], 'Câmera perspectiva principal da cena 3D.', 'camera', { type: 'camera', projection: 'perspective', fov: 45, makeActive: true }, { fov: 45, near: 0.1, far: 500 }),
  n3('OrthographicCamera3D', 'Node3D / Câmeras & Visibilidade 3D', ['Node', 'Node3D', 'Camera3D', 'OrthographicCamera3D'], 'Câmera ortográfica 3D para jogos isométricos e arquitetura.', 'camera', { type: 'camera', projection: 'orthographic', orthoSize: 6 }, { size: 6 }),
  n3('CinematicCamera3D', 'Node3D / Câmeras & Visibilidade 3D', ['Node', 'Node3D', 'Camera3D', 'CinematicCamera3D'], 'Câmera com enquadramento cinematográfico e DoF.', 'camera', { type: 'camera', projection: 'perspective', fov: 35 }, { focalLength: 50, aperture: 2.0 }),
  n3('OrbitCamera3D', 'Node3D / Câmeras & Visibilidade 3D', ['Node', 'Node3D', 'Camera3D', 'OrbitCamera3D'], 'Câmera orbital em terceira pessoa para inspeção e ação.', 'camera', { type: 'camera', projection: 'perspective', fov: 50 }, { distance: 6, minPitch: -60, maxPitch: 60 }),
  n3('FirstPersonCamera3D', 'Node3D / Câmeras & Visibilidade 3D', ['Node', 'Node3D', 'Camera3D', 'FirstPersonCamera3D'], 'Câmera em primeira pessoa com campo amplo.', 'camera', { type: 'camera', projection: 'perspective', fov: 72 }, { sensitivity: 1, headBob: true }),
  n3('VisibleOnScreenNotifier3D', 'Node3D / Câmeras & Visibilidade 3D', ['Node', 'Node3D', 'VisualInstance3D', 'VisibleOnScreenNotifier3D'], 'Detecta quando a caixa 3D entra ou sai do campo de visão.', 'camera', { type: 'empty' }, { cullingEnabled: true }),
  n3('VisibleOnScreenEnabler3D', 'Node3D / Câmeras & Visibilidade 3D', ['Node', 'Node3D', 'VisualInstance3D', 'VisibleOnScreenNotifier3D', 'VisibleOnScreenEnabler3D'], 'Ativa/desativa simulação 3D conforme visibilidade da câmera.', 'camera', { type: 'empty' }, { enableMode: 'inherit' }),
  n3('OccluderInstance3D', 'Node3D / Câmeras & Visibilidade 3D', ['Node', 'Node3D', 'VisualInstance3D', 'OccluderInstance3D'], 'Oclusor 3D para descartar geometria escondida atrás de paredes.', 'camera', { type: 'mesh', primitive: 'quad', scale: [2.0, 1.75, 1], color: '#334155', wireframe: true }, { bakeSimplification: 0.4 }),

  // 9. Node3D / Partículas & Efeitos 3D (9)
  n3('GPUParticles3D', 'Node3D / Partículas & Efeitos 3D', ['Node', 'Node3D', 'VisualInstance3D', 'GeometryInstance3D', 'GPUParticles3D'], 'Sistema de partículas 3D em massa acelerado por GPU.', 'fx', { type: 'particles', emitter: 'sphere', color: '#ffd27a', colorEnd: '#ff5d6c', count: 600, speed: 1.4 }, { amount: 600, lifetime: 2.2, emitting: true }),
  n3('CPUParticles3D', 'Node3D / Partículas & Efeitos 3D', ['Node', 'Node3D', 'VisualInstance3D', 'GeometryInstance3D', 'CPUParticles3D'], 'Emissor de partículas 3D leve baseado em CPU.', 'fx', { type: 'particles', emitter: 'point', color: '#93c5fd', colorEnd: '#1d4ed8', count: 220, speed: 1.0 }, { amount: 220, lifetime: 1.8, emitting: true }),
  n3('GPUParticlesCollisionBox3D', 'Node3D / Partículas & Efeitos 3D', ['Node', 'Node3D', 'VisualInstance3D', 'GPUParticlesCollision3D', 'GPUParticlesCollisionBox3D'], 'Caixa que faz partículas 3D quicarem ou colidirem.', 'fx', { type: 'mesh', primitive: 'cube', scale: [2, 0.5, 2], color: '#38bdf8', wireframe: true }, { thickness: 0.5 }),
  n3('GPUParticlesCollisionSphere3D', 'Node3D / Partículas & Efeitos 3D', ['Node', 'Node3D', 'VisualInstance3D', 'GPUParticlesCollision3D', 'GPUParticlesCollisionSphere3D'], 'Esfera colidora para sistemas de partículas 3D.', 'fx', { type: 'mesh', primitive: 'sphere', color: '#38bdf8', wireframe: true }, { radius: 0.6 }),
  n3('GPUParticlesAttractorBox3D', 'Node3D / Partículas & Efeitos 3D', ['Node', 'Node3D', 'VisualInstance3D', 'GPUParticlesAttractor3D', 'GPUParticlesAttractorBox3D'], 'Caixa de força que atrai ou repele partículas 3D.', 'fx', { type: 'mesh', primitive: 'cube', scale: [1.4, 1.4, 1.4], color: '#c084fc', wireframe: true }, { strength: 5, attenuation: 1 }),
  n3('GPUParticlesAttractorSphere3D', 'Node3D / Partículas & Efeitos 3D', ['Node', 'Node3D', 'VisualInstance3D', 'GPUParticlesAttractor3D', 'GPUParticlesAttractorSphere3D'], 'Atrator esférico de vórtice ou gravidade para partículas 3D.', 'fx', { type: 'mesh', primitive: 'sphere', color: '#c084fc', wireframe: true }, { strength: 8, radius: 2.0 }),
  n3('ClothSimulation3D', 'Node3D / Partículas & Efeitos 3D', ['Node', 'Node3D', 'SoftBody3D', 'ClothSimulation3D'], 'Simulação de tecido 3D com vento e gravidade.', 'fx', { type: 'cloth', color: '#d7c9ff' }, { wind: 0.5, pinTop: true }),
  n3('HairSystem3D', 'Node3D / Partículas & Efeitos 3D', ['Node', 'Node3D', 'HairSystem3D'], 'Sistema dinâmico de fios de cabelo e pelagem 3D.', 'fx', { type: 'hair', color: '#3b2a21' }, { strands: 420, stiffness: 0.7 }),
  n3('VolumetricBeam3D', 'Node3D / Partículas & Efeitos 3D', ['Node', 'Node3D', 'GeometryInstance3D', 'VolumetricBeam3D'], 'Feixe volumétrico cônico para lasers e holofotes.', 'fx', { type: 'mesh', primitive: 'cone', scale: [0.8, 2.8, 0.8], color: '#7dd3fc' }, { falloff: 1.5, additive: true }),

  // 10. Node3D / Navegação & Caminhos 3D (10)
  n3('Path3D', 'Node3D / Navegação & Caminhos 3D', ['Node', 'Node3D', 'Path3D'], 'Curva 3D usada para câmeras, trilhos e trajetórias.', 'nav', { type: 'empty' }, { closed: false }),
  n3('PathFollow3D', 'Node3D / Navegação & Caminhos 3D', ['Node', 'Node3D', 'PathFollow3D'], 'Move objetos filhos ao longo de um Path3D.', 'nav', { type: 'empty' }, { progressRatio: 0, loop: true }),
  n3('NavigationRegion3D', 'Node3D / Navegação & Caminhos 3D', ['Node', 'Node3D', 'NavigationRegion3D'], 'Área com NavMesh 3D para deslocamento de IA.', 'nav', { type: 'mesh', primitive: 'plane', scale: [10, 1, 10], color: '#10b981', wireframe: true }, { enabled: true, navigationLayers: 1 }),
  n3('NavigationAgent3D', 'Node3D / Navegação & Caminhos 3D', ['Node', 'NavigationAgent3D'], 'Agente 3D que evita obstáculos e segue o NavMesh.', 'nav', { type: 'empty', aiEnabled: true }, { maxSpeed: 5, radius: 0.5 }),
  n3('NavigationObstacle3D', 'Node3D / Navegação & Caminhos 3D', ['Node', 'Node3D', 'NavigationObstacle3D'], 'Obstáculo dinâmico reconhecido por agentes de navegação 3D.', 'nav', { type: 'mesh', primitive: 'cylinder', scale: [0.8, 1.2, 0.8], color: '#fb7185', wireframe: true }, { radius: 0.8, avoidanceEnabled: true }),
  n3('NavigationLink3D', 'Node3D / Navegação & Caminhos 3D', ['Node', 'Node3D', 'NavigationLink3D'], 'Liga duas regiões NavMesh (saltos, escadas, portais).', 'nav', { type: 'empty' }, { bidirectional: true, enabled: true }),
  n3('Waypoint3D', 'Node3D / Navegação & Caminhos 3D', ['Node', 'Node3D', 'Marker3D', 'Waypoint3D'], 'Ponto de destino 3D para IA, câmeras e eventos.', 'nav', { type: 'empty' }, { waitTime: 0 }),
  n3('PatrolPath3D', 'Node3D / Navegação & Caminhos 3D', ['Node', 'Node3D', 'Path3D', 'PatrolPath3D'], 'Trajetória cíclica de patrulha para inimigos 3D.', 'nav', { type: 'empty' }, { loop: true }),
  n3('CoverNode3D', 'Node3D / Navegação & Caminhos 3D', ['Node', 'Node3D', 'Marker3D', 'CoverNode3D'], 'Ponto tático de cobertura para IA de combate 3D.', 'nav', { type: 'empty' }, { coverHeight: 'full' }),
  n3('AIAgent3D', 'Node3D / Navegação & Caminhos 3D', ['Node', 'Node3D', 'AIAgent3D'], 'Controlador completo de IA com patrulha e perseguição 3D.', 'nav', { type: 'mesh', primitive: 'capsule', color: '#10b981', aiEnabled: true }, { detectionRadius: 8, attackRadius: 1.8 }),

  // 11. Node3D / Esqueleto, Rigging & XR 3D (10)
  n3('Skeleton3D', 'Node3D / Esqueleto, Rigging & XR 3D', ['Node', 'Node3D', 'Skeleton3D'], 'Armadura de ossos humanoide 3D para rigging e poses.', 'rig', { type: 'armature', preset: 'humanoid' }, { showRestOnly: false }),
  n3('BoneAttachment3D', 'Node3D / Esqueleto, Rigging & XR 3D', ['Node', 'Node3D', 'BoneAttachment3D'], 'Acopla objetos, armas e câmeras a um osso 3D.', 'rig', { type: 'empty' }, { boneName: '' }),
  n3('SkeletonIK3D', 'Node3D / Esqueleto, Rigging & XR 3D', ['Node', 'Node3D', 'SkeletonModifier3D', 'SkeletonIK3D'], 'Solucionador de cinemática inversa (IK) para Skeleton3D.', 'rig', { type: 'empty' }, { maxIterations: 10, interpolation: 1 }),
  n3('LookAtModifier3D', 'Node3D / Esqueleto, Rigging & XR 3D', ['Node', 'Node3D', 'SkeletonModifier3D', 'LookAtModifier3D'], 'Faz cabeça ou olhos seguirem um alvo 3D.', 'rig', { type: 'empty' }, { active: true, influence: 1 }),
  n3('RetargetModifier3D', 'Node3D / Esqueleto, Rigging & XR 3D', ['Node', 'Node3D', 'SkeletonModifier3D', 'RetargetModifier3D'], 'Redireciona animações entre esqueletos 3D diferentes.', 'rig', { type: 'empty' }, { enablePosition: true, enableRotation: true }),
  n3('XROrigin3D', 'Node3D / Esqueleto, Rigging & XR 3D', ['Node', 'Node3D', 'XROrigin3D'], 'Origem espacial de experiências VR/AR/XR.', 'xr', { type: 'group' }, { worldScale: 1, current: true }),
  n3('XRCamera3D', 'Node3D / Esqueleto, Rigging & XR 3D', ['Node', 'Node3D', 'Camera3D', 'XRCamera3D'], 'Câmera estéreo rastreada por headset VR/AR.', 'xr', { type: 'camera', projection: 'perspective', fov: 90 }, { tracker: 'head' }),
  n3('XRController3D', 'Node3D / Esqueleto, Rigging & XR 3D', ['Node', 'Node3D', 'XRNode3D', 'XRController3D'], 'Controle de mão rastreado para interações XR.', 'xr', { type: 'empty' }, { tracker: 'left_hand' }),
  n3('XRAnchor3D', 'Node3D / Esqueleto, Rigging & XR 3D', ['Node', 'Node3D', 'XRNode3D', 'XRAnchor3D'], 'Âncora física persistente em realidade aumentada.', 'xr', { type: 'empty' }, { tracker: '' }),
  n3('XRNode3D', 'Node3D / Esqueleto, Rigging & XR 3D', ['Node', 'Node3D', 'XRNode3D'], 'Nó rastreado genérico para acessórios XR.', 'xr', { type: 'empty' }, { pose: 'default' }),

  // 12. Node3D / Áudio 3D (5)
  n3('AudioStreamPlayer3D', 'Node3D / Áudio 3D', ['Node', 'Node3D', 'AudioStreamPlayer3D'], 'Fonte sonora espacializada 3D com atenuação real.', 'audio', { type: 'empty' }, { unitSize: 10, maxDistance: 40, dopplerTracking: true }),
  n3('AudioListener3D', 'Node3D / Áudio 3D', ['Node', 'Node3D', 'AudioListener3D'], 'Microfone virtual 3D da cena (normalmente na câmera).', 'audio', { type: 'empty' }, { current: true }),
  n3('ReverbZone3D', 'Node3D / Áudio 3D', ['Node', 'Node3D', 'Area3D', 'ReverbZone3D'], 'Volume acústico 3D para salas, cavernas e túneis.', 'audio', { type: 'mesh', primitive: 'cube', scale: [5, 3, 5], color: '#22d3ee', wireframe: true, physics: { enabled: false, isTrigger: true, colliderShape: 'box' } }, { roomSize: 0.7, wetness: 0.4 }),
  n3('AmbientSoundEmitter3D', 'Node3D / Áudio 3D', ['Node', 'Node3D', 'AudioStreamPlayer3D', 'AmbientSoundEmitter3D'], 'Emissor contínuo de som ambiente (vento, rio, fogueira).', 'audio', { type: 'empty' }, { loop: true, volumeDb: -6 }),
  n3('AcousticOccluder3D', 'Node3D / Áudio 3D', ['Node', 'Node3D', 'AcousticOccluder3D'], 'Parede acústica que abafa sons atrás do obstáculo.', 'audio', { type: 'mesh', primitive: 'quad', scale: [2.4, 2.0, 1], color: '#0891b2', wireframe: true }, { damping: 0.65 }),

  // 13. Node3D / Terreno, Folhagem & Rede 3D (10)
  n3('Terrain3D', 'Node3D / Terreno, Folhagem & Rede 3D', ['Node', 'Node3D', 'Terrain3D'], 'Terreno 3D esculpível com camadas de pintura PBR.', 'terrain', { type: 'terrain', width: 24, depth: 24 }, { sculptable: true, maxHeight: 8 }),
  n3('WaterSurface3D', 'Node3D / Terreno, Folhagem & Rede 3D', ['Node', 'Node3D', 'MeshInstance3D', 'WaterSurface3D'], 'Superfície de água 3D para lagos, rios e oceanos.', 'terrain', { type: 'mesh', primitive: 'plane', scale: [6, 1, 6], color: '#0284c7', roughness: 0.08, metallic: 0.15 }, { waveHeight: 0.25, clarity: 0.7 }),
  n3('FoliageScatter3D', 'Node3D / Terreno, Folhagem & Rede 3D', ['Node', 'Node3D', 'MultiMeshInstance3D', 'FoliageScatter3D'], 'Dispersor de vegetação e árvores em lote sobre o terreno.', 'terrain', { type: 'empty' }, { density: 0.6, seed: 42 }),
  n3('RockField3D', 'Node3D / Terreno, Folhagem & Rede 3D', ['Node', 'Node3D', 'MultiMeshInstance3D', 'RockField3D'], 'Conjunto modular de rochas e pedras para cenários 3D.', 'terrain', { type: 'mesh', primitive: 'icosphere', scale: [1.1, 0.7, 0.95], color: '#64748b' }, { count: 16 }),
  n3('GrassPatch3D', 'Node3D / Terreno, Folhagem & Rede 3D', ['Node', 'Node3D', 'MultiMeshInstance3D', 'GrassPatch3D'], 'Área de grama 3D instanciada com balanço ao vento.', 'terrain', { type: 'mesh', primitive: 'plane', scale: [3, 1, 3], color: '#16a34a' }, { windSway: 0.4 }),
  n3('CloudLayer3D', 'Node3D / Terreno, Folhagem & Rede 3D', ['Node', 'Node3D', 'CloudLayer3D'], 'Camada de nuvens 3D posicionável no alto da cena.', 'terrain', { type: 'mesh', primitive: 'plane', scale: [8, 1, 8], color: '#f1f5f9' }, { coverage: 0.5, speed: 0.2 }),
  n3('SplineRoad3D', 'Node3D / Terreno, Folhagem & Rede 3D', ['Node', 'Node3D', 'Path3D', 'SplineRoad3D'], 'Trecho modular de estrada/trilha ajustável no espaço 3D.', 'terrain', { type: 'mesh', primitive: 'cube', scale: [3.0, 0.12, 8.0], color: '#334155', physics: { enabled: false, isStatic: true, colliderShape: 'box' } }, { width: 3, curb: true }),
  n3('ProceduralBuilding3D', 'Node3D / Terreno, Folhagem & Rede 3D', ['Node', 'Node3D', 'ProceduralBuilding3D'], 'Bloco arquitetônico modular 3D para blockout de cidades.', 'terrain', { type: 'mesh', primitive: 'cube', scale: [3.0, 4.5, 3.0], color: '#64748b', physics: { enabled: false, isStatic: true, colliderShape: 'box' } }, { floors: 3, hasRoof: true }),
  n3('LODGroup3D', 'Node3D / Terreno, Folhagem & Rede 3D', ['Node', 'Node3D', 'LODGroup3D'], 'Agrupa malhas com níveis de detalhe (LOD) por distância.', 'terrain', { type: 'group' }, { lod0Distance: 15, lod1Distance: 40, lod2Distance: 90 }),
  n3('GridMap', 'Node3D / Terreno, Folhagem & Rede 3D', ['Node', 'Node3D', 'GridMap'], 'Grade 3D estilo voxel para construção de fases por blocos.', 'terrain', { type: 'mesh', primitive: 'grid', scale: [3, 1, 3], color: '#475569', physics: { enabled: false, isStatic: true } }, { cellSize: 1 }),
];

export const ALL_GODOT_NODES: GodotNodeDef[] = [
  ...GODOT_2D_NODES,
  ...GODOT_3D_NODES,
  ...RESOURCE_PACK_2D,
  ...RESOURCE_PACK_3D,
];

const BY_ID = new Map<string, GodotNodeDef>(ALL_GODOT_NODES.map((n) => [n.id, n]));

export function getGodotNodeDef(id: string): GodotNodeDef | undefined {
  return BY_ID.get(id);
}

export function getGodotNodesForMode(mode: '2d' | '3d'): GodotNodeDef[] {
  if (mode === '2d') return [...GODOT_2D_NODES, ...RESOURCE_PACK_2D];
  // Include all 2D Control/UI elements so users can place Text, ProgressBar, Button, TextureRect, etc. manually anywhere in a 3D scene
  const ui2dControls = GODOT_2D_NODES
    .filter((n) => n.builder.type === 'ui2d')
    .map((n) => (n.category === 'Control' ? n : { ...n, category: 'Control' }));
  return [...GODOT_3D_NODES, ...RESOURCE_PACK_3D, ...ui2dControls];
}

export function getGodotCategoryOrder(mode: '2d' | '3d'): string[] {
  return mode === '2d' ? GODOT_2D_CATEGORIES : GODOT_3D_CATEGORIES;
}

export function groupGodotNodesByCategory(
  mode: '2d' | '3d',
  query = '',
): Array<{ category: string; items: GodotNodeDef[] }> {
  const order = getGodotCategoryOrder(mode);
  const list = getGodotNodesForMode(mode);
  const q = query.trim().toLowerCase();
  const buckets = new Map<string, GodotNodeDef[]>();
  for (const cat of order) buckets.set(cat, []);

  for (const def of list) {
    if (q) {
      const hay = `${def.className} ${def.aliasLabel ?? ''} ${def.searchAliases ?? ''} ${def.category} ${def.description} ${def.inheritance.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const arr = buckets.get(def.category) ?? [];
    arr.push(def);
    buckets.set(def.category, arr);
  }

  return order
    .map((category) => ({ category, items: buckets.get(category) ?? [] }))
    .filter((g) => g.items.length > 0);
}
