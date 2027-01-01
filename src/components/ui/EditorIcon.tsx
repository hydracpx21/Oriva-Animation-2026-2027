import type { CSSProperties } from 'react';
import type { GodotNodeGroupKind } from '../../engine/scene/godotNodesCatalog';
import type { ObjectKind, Ui2DKind } from '../../types';

/**
 * Mapeamento oficial completo de ícones vetoriais (SVG estáticos em /public/icons/editor/)
 * para todos os 274 recursos de cena 2D e 3D, extensões de arquivo e ferramentas do editor.
 * Mantém atribuição MIT em /icons/editor/LICENSE.txt e nos créditos legais do aplicativo.
 */
export const RESOURCE_ICON_MAP: Record<string, string> = {
  // ===== 2D: Core & Utility Nodes =====
  Node: 'Node',
  AnimationPlayer: 'AnimationPlayer',
  AnimationTree: 'AnimationTree',
  Timer: 'Timer',
  HTTPRequest: 'HTTPRequest',
  ResourcePreloader: 'ResourcePreloader',
  ShaderGlobalsOverride: 'ShaderGlobalsOverride',
  MultiplayerSpawner: 'MultiplayerSpawner',
  MultiplayerSynchronizer: 'MultiplayerSynchronizer',
  StatusIndicator: 'StatusIndicator',

  // ===== 2D: Node2D & Canvas =====
  Node2D: 'Node2D',
  Marker2D: 'Marker2D',
  Sprite2D: 'Sprite2D',
  AnimatedSprite2D: 'AnimatedSprite2D',
  Polygon2D: 'Polygon2D',
  Line2D: 'Line2D',
  TileMap: 'TileMap',
  TileMapLayer: 'TileMapLayer',
  RemoteTransform2D: 'RemoteTransform2D',
  CanvasGroup: 'CanvasGroup',
  CanvasModulate: 'CanvasModulate',
  BackBufferCopy: 'BackBufferCopy',
  TouchScreenButton: 'TouchScreenButton',
  MeshInstance2D: 'MeshInstance2D',
  MultiMeshInstance2D: 'MultiMeshInstance2D',
  CanvasItemShape2D: 'CanvasItem',
  Outline2D: 'StyleBoxFlat',

  // ===== 2D: Physics & Colliders =====
  CharacterBody2D: 'CharacterBody2D',
  RigidBody2D: 'RigidBody2D',
  StaticBody2D: 'StaticBody2D',
  AnimatableBody2D: 'AnimatableBody2D',
  Area2D: 'Area2D',
  CollisionShape2D: 'CollisionShape2D',
  CollisionPolygon2D: 'CollisionPolygon2D',
  RayCast2D: 'RayCast2D',
  ShapeCast2D: 'ShapeCast2D',
  PinJoint2D: 'PinJoint2D',
  DampedSpringJoint2D: 'DampedSpringJoint2D',
  GrooveJoint2D: 'GrooveJoint2D',
  PhysicalBone2D: 'PhysicalBone2D',
  SoftBody2D: 'PhysicsBody2D',
  OneWayPlatform2D: 'OneWayTile',
  TriggerZone2D: 'CollisionObject2D',
  PhysicsMaterial2D: 'PhysicsMaterial',
  WorldBoundaryShape2D: 'WorldBoundaryShape2D',

  // ===== 2D: Lights & Shadows =====
  PointLight2D: 'PointLight2D',
  DirectionalLight2D: 'DirectionalLight2D',
  LightOccluder2D: 'LightOccluder2D',
  AmbientLight2D: 'Light2D',
  SpotLight2D: 'PointLight2D',
  GlowSprite2D: 'GradientTexture2D',

  // ===== 2D: Cameras & Visibility =====
  Camera2D: 'Camera2D',
  VisibleOnScreenNotifier2D: 'VisibleOnScreenNotifier2D',
  VisibleOnScreenEnabler2D: 'VisibleOnScreenEnabler2D',
  FollowCamera2D: 'Camera2D',
  SplitScreenCamera2D: 'ViewportTexture',
  ScreenShake2D: 'Camera2D',
  BoundsLimiter2D: 'WorldBoundaryShape2D',

  // ===== 2D: Particles & VFX =====
  GPUParticles2D: 'GPUParticles2D',
  CPUParticles2D: 'CPUParticles2D',
  Trail2D: 'RibbonTrailMesh',
  Shockwave2D: 'ParticleProcessMaterial',
  WeatherRain2D: 'CPUParticles2D',
  WeatherSnow2D: 'CPUParticles2D',
  SparkEmitter2D: 'GPUParticles2D',

  // ===== 2D: Paths & Navigation =====
  Path2D: 'Path2D',
  PathFollow2D: 'PathFollow2D',
  NavigationRegion2D: 'NavigationRegion2D',
  NavigationAgent2D: 'NavigationAgent2D',
  NavigationObstacle2D: 'NavigationObstacle2D',
  NavigationLink2D: 'NavigationLink2D',
  Waypoint2D: 'Marker2D',
  PatrolRoute2D: 'Path2D',
  SteeringTarget2D: 'NavigationAgent2D',

  // ===== 2D: Rigging & Skeleton =====
  Skeleton2D: 'Skeleton2D',
  Bone2D: 'Bone2D',
  BoneAttachment2D: 'Bone2D',
  SkeletonModificationStack2D: 'Skeleton2D',
  IKTarget2D: 'TwoBoneIK3D',
  MorphSprite2D: 'AnimatedTexture',

  // ===== 2D: Audio =====
  AudioStreamPlayer2D: 'AudioStreamPlayer2D',
  AudioListener2D: 'AudioListener2D',
  AudioStreamPlayer: 'AudioStreamPlayer',
  AudioZone2D: 'AudioBusLayout',
  FootstepEmitter2D: 'AudioStreamPlayer2D',

  // ===== 2D: Parallax & Backdrop =====
  Parallax2D: 'Parallax2D',
  ParallaxBackground: 'ParallaxBackground',
  ParallaxLayer: 'ParallaxLayer',
  ScrollingLayer2D: 'ParallaxLayer',
  Backdrop2D: 'CanvasItem',

  // ===== 2D/HUD: Control & UI =====
  Control: 'Control',
  Label: 'Label',
  RichTextLabel: 'RichTextLabel',
  Button: 'Button',
  TextureButton: 'TextureButton',
  CheckBox: 'CheckBox',
  CheckButton: 'CheckButton',
  LinkButton: 'LinkButton',
  OptionButton: 'OptionButton',
  MenuButton: 'MenuButton',
  LineEdit: 'LineEdit',
  TextEdit: 'TextEdit',
  CodeEdit: 'CodeEdit',
  SpinBox: 'SpinBox',
  HSlider: 'HSlider',
  VSlider: 'VSlider',
  ProgressBar: 'ProgressBar',
  TextureProgressBar: 'TextureProgressBar',
  ColorRect: 'ColorRect',
  TextureRect: 'TextureRect',
  NinePatchRect: 'NinePatchRect',
  Panel: 'Panel',
  PanelContainer: 'PanelContainer',
  VBoxContainer: 'VBoxContainer',
  HBoxContainer: 'HBoxContainer',
  GridContainer: 'GridContainer',
  CanvasLayer: 'CanvasLayer',
  CenterContainer: 'CenterContainer',
  MarginContainer: 'MarginContainer',
  ScrollContainer: 'ScrollContainer',
  TabContainer: 'TabContainer',

  // ===== 3D: Core, Architecture & Logic =====
  SceneRootNode: 'PackedScene',
  StateMachineNode: 'AnimationTree',
  BehaviorTreeNode: 'GraphEdit',
  SignalBusNode: 'Signals',
  EventDispatcherNode: 'Signal',
  InventoryNode: 'GridContainer',
  DialogueNode: 'RichTextLabel',
  SaveGameNode: 'Save',
  GameClockNode: 'Timer',
  NetworkSessionNode: 'MultiplayerSynchronizer',

  // ===== 3D: Node3D & Transform =====
  Node3D: 'Node3D',
  Marker3D: 'Marker3D',
  RemoteTransform3D: 'RemoteTransform3D',
  Pivot3D: 'EditorPivot',
  SpawnPoint3D: 'Anchor',
  AnchorGroup3D: 'Groups',

  // ===== 3D: Meshes & Primitives =====
  MeshInstance3D: 'MeshInstance3D',
  MultiMeshInstance3D: 'MultiMeshInstance3D',
  CubeMesh3D: 'BoxMesh',
  BoxMesh3D: 'BoxMesh',
  PlaneMesh3D: 'PlaneMesh',
  CheckerGround3D: 'Grid',
  GridMesh3D: 'GridToggle',
  CircleMesh3D: 'SphereMesh',
  SphereMesh3D: 'SphereMesh',
  IcosphereMesh3D: 'SphereMesh',
  CylinderMesh3D: 'CylinderMesh',
  ConeMesh3D: 'PrismMesh',
  CapsuleMesh3D: 'CapsuleMesh',
  TorusMesh3D: 'TorusMesh',
  RingMesh3D: 'TorusMesh',
  PrismMesh3D: 'PrismMesh',
  WedgeMesh3D: 'PrismMesh',
  ArchMesh3D: 'MeshItem',
  QuadMesh3D: 'QuadMesh',
  TubeTrailMesh3D: 'TubeTrailMesh',
  RibbonTrailMesh3D: 'RibbonTrailMesh',
  TextMesh3D: 'TextMesh',

  // ===== 3D: Materials & Shaders =====
  StandardMaterial3D: 'StandardMaterial3D',
  ORMMaterial3D: 'ORMMaterial3D',
  ShaderMaterial3D: 'ShaderMaterial',
  ToonMaterial3D: 'CanvasItemMaterial',
  MetalMaterial3D: 'MaterialPreviewSphere',
  ChromeMaterial3D: 'MaterialPreviewSphere',
  GoldMaterial3D: 'MaterialPreviewSphere',
  GlassMaterial3D: 'MaterialPreviewCube',
  WaterMaterial3D: 'NoiseTexture2D',
  PlasticMaterial3D: 'StandardMaterial3D',
  RubberMaterial3D: 'StandardMaterial3D',
  WoodMaterial3D: 'Texture2D',
  StoneMaterial3D: 'Noise',
  FabricMaterial3D: 'MaterialPreviewQuad',
  EmissiveMaterial3D: 'GradientTexture2D',
  IridescentMaterial3D: 'Gradient',

  // ===== 3D: CSG =====
  CSGCombiner3D: 'CSGCombiner3D',
  CSGBox3D: 'CSGBox3D',
  CSGSphere3D: 'CSGSphere3D',
  CSGCylinder3D: 'CSGCylinder3D',
  CSGTorus3D: 'CSGTorus3D',
  CSGPolygon3D: 'CSGPolygon3D',
  CSGMesh3D: 'CSGMesh3D',

  // ===== 3D: Physics & Colliders =====
  CharacterBody3D: 'CharacterBody3D',
  RigidBody3D: 'RigidBody3D',
  StaticBody3D: 'StaticBody3D',
  AnimatableBody3D: 'AnimatableBody3D',
  PhysicalBone3D: 'PhysicalBone3D',
  SoftBody3D: 'SoftBody3D',
  VehicleBody3D: 'VehicleBody3D',
  VehicleWheel3D: 'VehicleWheel3D',
  Area3D: 'Area3D',
  CollisionShape3D: 'CollisionShape3D',
  CollisionPolygon3D: 'CollisionPolygon3D',
  RayCast3D: 'RayCast3D',
  ShapeCast3D: 'ShapeCast3D',
  PinJoint3D: 'PinJoint3D',
  HingeJoint3D: 'HingeJoint3D',
  SliderJoint3D: 'SliderJoint3D',
  ConeTwistJoint3D: 'ConeTwistJoint3D',
  Generic6DOFJoint3D: 'Generic6DOFJoint3D',
  SpringArm3D: 'SpringArm3D',
  WorldBoundary3D: 'WorldBoundaryShape3D',
  TriggerVolume3D: 'CollisionObject3D',
  PhysicsMaterialZone3D: 'PhysicsMaterial',

  // ===== 3D: Lighting & Environment =====
  DirectionalLight3D: 'DirectionalLight3D',
  OmniLight3D: 'OmniLight3D',
  SpotLight3D: 'SpotLight3D',
  AreaLight3D: 'AreaLight3D',
  AmbientLight3D: 'Light3D',
  HemisphereFill3D: 'PreviewSun',
  SunRig3D: 'PreviewSun',
  RimLight3D: 'GizmoLight',
  WorldEnvironment: 'WorldEnvironment',
  ReflectionProbe: 'ReflectionProbe',
  VoxelGI: 'VoxelGI',
  LightmapGI: 'LightmapGI',
  LightmapProbe: 'LightmapProbe',
  FogVolume: 'FogVolume',
  Decal: 'Decal',
  SkyDome3D: 'Sky',
  ColorGradingVolume3D: 'Environment',
  Outline3D: 'StyleBoxFlat',

  // ===== 3D: Cameras & Visibility =====
  Camera3D: 'Camera3D',
  OrthographicCamera3D: 'Camera',
  CinematicCamera3D: 'CameraAttributesPractical',
  OrbitCamera3D: 'Camera3D',
  FirstPersonCamera3D: 'CameraAttributesPhysical',
  VisibleOnScreenNotifier3D: 'VisibleOnScreenNotifier3D',
  VisibleOnScreenEnabler3D: 'VisibleOnScreenEnabler3D',
  OccluderInstance3D: 'OccluderInstance3D',

  // ===== 3D: Particles, VFX & Simulations =====
  GPUParticles3D: 'GPUParticles3D',
  CPUParticles3D: 'CPUParticles3D',
  GPUParticlesCollisionBox3D: 'GPUParticlesCollisionBox3D',
  GPUParticlesCollisionSphere3D: 'GPUParticlesCollisionSphere3D',
  GPUParticlesAttractorBox3D: 'GPUParticlesAttractorBox3D',
  GPUParticlesAttractorSphere3D: 'GPUParticlesAttractorSphere3D',
  ClothSimulation3D: 'SoftBody3D',
  HairSystem3D: 'RibbonTrailMesh',
  VolumetricBeam3D: 'FogMaterial',

  // ===== 3D: Paths, Navigation & AI =====
  Path3D: 'Path3D',
  PathFollow3D: 'PathFollow3D',
  NavigationRegion3D: 'NavigationRegion3D',
  NavigationAgent3D: 'NavigationAgent3D',
  NavigationObstacle3D: 'NavigationObstacle3D',
  NavigationLink3D: 'NavigationLink3D',
  Waypoint3D: 'Marker3D',
  PatrolPath3D: 'Path3D',
  CoverNode3D: 'CollisionShape3D',
  AIAgent3D: 'NavigationAgent3D',

  // ===== 3D: Rigging & Skeleton =====
  Skeleton3D: 'Skeleton3D',
  BoneAttachment3D: 'BoneAttachment3D',
  SkeletonIK3D: 'SkeletonIK3D',
  LookAtModifier3D: 'LookAtModifier3D',
  RetargetModifier3D: 'RetargetModifier3D',

  // ===== 3D: XR =====
  XROrigin3D: 'XROrigin3D',
  XRCamera3D: 'XRCamera3D',
  XRController3D: 'XRController3D',
  XRAnchor3D: 'XRAnchor3D',
  XRNode3D: 'XRNode3D',

  // ===== 3D: Audio =====
  AudioStreamPlayer3D: 'AudioStreamPlayer3D',
  AudioListener3D: 'AudioListener3D',
  ReverbZone3D: 'AudioEffect',
  AmbientSoundEmitter3D: 'AudioStreamPolyphonic',
  AcousticOccluder3D: 'AudioMute',

  // ===== 3D: Terrain, World & Level =====
  Terrain3D: 'TerrainConnect',
  WaterSurface3D: 'NoiseTexture2D',
  FoliageScatter3D: 'MultiMesh',
  RockField3D: 'GPUParticlesCollisionHeightField3D',
  GrassPatch3D: 'TerrainPath',
  CloudLayer3D: 'FogVolume',
  SplineRoad3D: 'Path3D',
  ProceduralBuilding3D: 'BoxMesh',
  LODGroup3D: 'GeometryInstance3D',
  GridMap: 'GridMap',
};

export const CATEGORY_ICON_MAP: Record<GodotNodeGroupKind, string> = {
  node: 'Node',
  node2d: 'Node2D',
  node3d: 'Node3D',
  material: 'StandardMaterial3D',
  csg: 'CSGCombiner3D',
  control: 'Control',
  canvas: 'CanvasLayer',
  physics: 'CollisionShape3D',
  light: 'DirectionalLight3D',
  camera: 'Camera3D',
  fx: 'GPUParticles3D',
  outline: 'StyleBoxFlat',
  nav: 'NavigationRegion3D',
  rig: 'Skeleton3D',
  audio: 'AudioStreamPlayer3D',
  env: 'WorldEnvironment',
  terrain: 'TerrainConnect',
  xr: 'XROrigin3D',
};

export const UI2D_ICON_MAP: Partial<Record<Ui2DKind, string>> = {
  label: 'Label',
  line_edit: 'LineEdit',
  button: 'Button',
  check_box: 'CheckBox',
  progress_bar: 'ProgressBar',
  slider: 'HSlider',
  texture_rect: 'TextureRect',
  color_rect: 'ColorRect',
  panel: 'Panel',
  margin: 'MarginContainer',
  center: 'CenterContainer',
  vbox: 'VBoxContainer',
  hbox: 'HBoxContainer',
  grid: 'GridContainer',
};

export function resolveResourceIconName(
  className?: string,
  fallbackGroup?: GodotNodeGroupKind,
  explicitIconName?: string,
): string {
  if (explicitIconName) return explicitIconName;
  if (className && RESOURCE_ICON_MAP[className]) {
    return RESOURCE_ICON_MAP[className];
  }
  if (fallbackGroup && CATEGORY_ICON_MAP[fallbackGroup]) {
    return CATEGORY_ICON_MAP[fallbackGroup];
  }
  return 'Node';
}

export function resolveObjectIconName({
  kind,
  godotClassName,
  godotIconName,
  isSprite2d,
  isUi2d,
  ui2dKind,
  lightType,
}: {
  kind: ObjectKind;
  godotClassName?: string;
  godotIconName?: string;
  isSprite2d?: boolean;
  isUi2d?: boolean;
  ui2dKind?: Ui2DKind;
  lightType?: string;
}): string {
  if (godotIconName) return godotIconName;
  if (godotClassName && RESOURCE_ICON_MAP[godotClassName]) {
    return RESOURCE_ICON_MAP[godotClassName];
  }
  if (isUi2d) {
    if (ui2dKind && UI2D_ICON_MAP[ui2dKind]) return UI2D_ICON_MAP[ui2dKind]!;
    return 'Control';
  }
  if (isSprite2d) return 'Sprite2D';
  switch (kind) {
    case 'mesh':
      return 'MeshInstance3D';
    case 'terrain':
      return 'TerrainConnect';
    case 'light':
      if (lightType === 'directional') return 'DirectionalLight3D';
      if (lightType === 'spot') return 'SpotLight3D';
      if (lightType === 'area') return 'AreaLight3D';
      if (lightType === 'ambient') return 'Light3D';
      return 'OmniLight3D';
    case 'camera':
      return 'Camera3D';
    case 'armature':
      return 'Skeleton3D';
    case 'particles':
    case 'vfx':
      return 'GPUParticles3D';
    case 'cloth':
      return 'SoftBody3D';
    case 'hair':
      return 'RibbonTrailMesh';
    case 'group':
      return 'Groups';
    default:
      return 'Node3D';
  }
}

export function resolveFileIconName(ext?: string, name?: string): string {
  if (name === 'Projeto.prism' || name === 'Projeto.orvia') {
    return 'PackedScene';
  }
  const e = (ext ?? (name && name.includes('.') ? `.${name.split('.').pop()}` : '')).toLowerCase();
  switch (e) {
    case '.pscene':
    case '.oscene':
    case '.tscn':
    case '.escn':
    case '.scn':
      return 'PackedScene';
    case '.pmodel':
    case '.omodel':
    case '.glb':
    case '.gltf':
    case '.obj':
    case '.fbx':
    case '.stl':
    case '.dae':
      return 'MeshInstance3D';
    case '.psprite':
    case '.osprite':
      return 'Sprite2D';
    case '.pmat':
    case '.omat':
    case '.tres':
    case '.res':
      return 'StandardMaterial3D';
    case '.pres':
    case '.pnode':
      return 'Node';
    case '.pvfx':
    case '.ovfx':
      return 'GPUParticles3D';
    case '.pbp':
    case '.obp':
      return 'GraphNode';
    case '.ps':
    case '.gd':
    case '.cs':
    case '.js':
    case '.mjs':
    case '.ts':
    case '.tsx':
    case '.jsx':
    case '.py':
      return 'Script';
    case '.gdshader':
    case '.shader':
    case '.glsl':
    case '.frag':
    case '.vert':
    case '.wgsl':
      return 'Shader';
    case '.ptex':
    case '.otex':
    case '.png':
    case '.jpg':
    case '.jpeg':
    case '.webp':
    case '.gif':
    case '.svg':
    case '.hdr':
    case '.exr':
    case '.tga':
      return 'ImageTexture';
    case '.paudio':
    case '.oaudio':
      return 'AudioStream';
    case '.mp3':
      return 'AudioStreamMP3';
    case '.wav':
      return 'AudioStreamWAV';
    case '.ogg':
    case '.flac':
      return 'AudioStreamOggVorbis';
    case '.mp4':
    case '.webm':
    case '.mov':
      return 'AnimationPlayer';
    case '.panim':
    case '.oanim':
    case '.anim':
      return 'Animation';
    case '.json':
    case '.cfg':
    case '.toml':
    case '.yaml':
    case '.yml':
      return 'TextFile';
    case '.zip':
    case '.tar':
    case '.gz':
    case '.7z':
      return 'ResourcePreloader';
    case '.txt':
    case '.md':
      return 'TextFile';
    default:
      return 'File';
  }
}

export function editorIconUrl(name: string): string {
  return `/icons/editor/${name}.svg`;
}

/**
 * Renderiza um ícone oficial vetorial em cores nativas via <img> estático.
 * Seguro contra XSS (nunca usa dangerouslySetInnerHTML) e com cache do navegador.
 */
export function EditorIcon({
  name,
  size = 14,
  className,
  style,
}: {
  name: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <img
      src={editorIconUrl(name)}
      alt=""
      width={size}
      height={size}
      draggable={false}
      aria-hidden="true"
      className={className ? `prism-ed-ico ${className}` : 'prism-ed-ico'}
      style={{
        width: size,
        height: size,
        display: 'block',
        flexShrink: 0,
        objectFit: 'contain',
        pointerEvents: 'none',
        userSelect: 'none',
        ...style,
      }}
    />
  );
}

/**
 * Variante monocromática que usa CSS mask-image + currentColor para se adaptar
 * perfeitamente às cores de estado (hover/ativo/inativo) das barras de ferramentas da PRISM ENGINE.
 */
export function EditorToolIcon({
  name,
  size = 13,
  className,
  style,
}: {
  name: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const url = `url("${editorIconUrl(name)}")`;
  return (
    <span
      aria-hidden="true"
      className={className ? `prism-ed-tool-ico ${className}` : 'prism-ed-tool-ico'}
      style={{
        width: size,
        height: size,
        display: 'inline-block',
        flexShrink: 0,
        backgroundColor: 'currentColor',
        WebkitMaskImage: url,
        maskImage: url,
        WebkitMaskSize: 'contain',
        maskSize: 'contain',
        WebkitMaskRepeat: 'no-repeat',
        maskRepeat: 'no-repeat',
        WebkitMaskPosition: 'center',
        maskPosition: 'center',
        pointerEvents: 'none',
        ...style,
      }}
    />
  );
}
