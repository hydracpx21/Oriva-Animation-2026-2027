export type Vec3 = [number, number, number];
export type ID = string;

/* ------------------------------------------------------------------ */
/* Mesh                                                                */
/* ------------------------------------------------------------------ */

export interface MeshData {
  /** Flat xyz positions. */
  positions: number[];
  /** Polygon faces as vertex index loops (triangles, quads, ngons). */
  faces: number[][];
  /** Optional imported UV coordinates, two floats per vertex. */
  uvs?: number[];
  /** Optional imported normals, three floats per vertex. */
  normals?: number[];
  /** Optional imported vertex colours, three floats per vertex. */
  colors?: number[];
}

export type PrimitiveKind =
  | 'cube' | 'plane' | 'grid' | 'circle' | 'cylinder' | 'cone'
  | 'sphere' | 'icosphere' | 'torus' | 'capsule' | 'mannequin' | 'custom';

export interface ModifierData {
  id: ID;
  type: 'subdivision' | 'mirror' | 'array' | 'solidify' | 'displace' | 'smooth';
  enabled: boolean;
  params: Record<string, number | boolean | string>;
}

/* ------------------------------------------------------------------ */
/* Objects                                                             */
/* ------------------------------------------------------------------ */

export type ObjectKind =
  | 'mesh' | 'empty' | 'light' | 'camera' | 'armature'
  | 'group' | 'particles' | 'cloth' | 'hair';

export interface Transform {
  position: Vec3;
  rotation: Vec3; // euler XYZ, radians
  scale: Vec3;
}

export interface LightData {
  type: 'point' | 'directional' | 'spot' | 'area' | 'ambient';
  color: string;
  intensity: number;
  distance: number;
  decay: number;
  angle: number;
  penumbra: number;
  castShadow: boolean;
  width: number;
  height: number;
}

export type CameraAspect = 'auto' | '16:9' | '2.39:1' | '4:3' | '1:1' | '9:16' | '4:5';
export type CameraGuide = 'none' | 'thirds' | 'center' | 'safe' | 'all';

export interface CameraData {
  projection: 'perspective' | 'orthographic';
  fov: number;
  near: number;
  far: number;
  orthoSize: number;
  dofEnabled: boolean;
  /** Legacy focus distance (scene units). Fallback for focusDistance. */
  dofFocus: number;
  /** Legacy f-stop. Fallback for aperture. */
  dofAperture: number;
  /** Focal length in millimetres. */
  focalLength?: number;
  /** Sensor width in millimetres (36 = full frame). */
  sensorWidth?: number;
  /** Lens f-stop. Lower values produce shallower depth of field. */
  aperture?: number;
  focusMode?: 'manual' | 'auto';
  focusObjectId?: ID | null;
  /** Focus distance in scene units. */
  focusDistance?: number;
  iso?: number;
  /** Shutter time in seconds (e.g. 1/48). */
  shutter?: number;
  /** Exposure compensation in stops. */
  exposure?: number;
  aspect?: CameraAspect;
  guides?: CameraGuide;
}

export interface BoneData {
  id: ID;
  name: string;
  parentId: ID | null;
  head: Vec3;
  tail: Vec3;
  /** Rest euler offset applied after the rest orientation. */
  rest: Vec3;
}

export interface ArmatureData {
  bones: BoneData[];
  /** Pose euler rotation per bone id (local bone space). */
  pose: Record<ID, Vec3>;
  display: 'octahedral' | 'stick' | 'wire';
}

export interface ParticleData {
  count: number;
  lifetime: number;
  rate: number;
  speed: number;
  spread: number;
  gravity: number;
  size: number;
  sizeEnd: number;
  color: string;
  colorEnd: string;
  emitter: 'point' | 'sphere' | 'box' | 'disc';
  radius: number;
  seed: number;
}

export interface ClothData {
  cols: number;
  rows: number;
  width: number;
  height: number;
  stiffness: number;
  damping: number;
  gravity: number;
  wind: number;
  pinTop: boolean;
  pinCorners: boolean;
  thickness: number;
  color: string;
}

export interface HairData {
  strands: number;
  segments: number;
  length: number;
  radius: number;
  stiffness: number;
  gravity: number;
  wind: number;
  color: string;
  seed: number;
}

export interface SkinBinding {
  armatureId: ID;
  /** Max influences per vertex. */
  influences: number;
}

export interface ExpressionWeights {
  smile: number;
  frown: number;
  blink: number;
  jawOpen: number;
  browRaise: number;
  squint: number;
}

export interface SceneObject {
  id: ID;
  name: string;
  kind: ObjectKind;
  parentId: ID | null;
  collectionId: ID;
  transform: Transform;
  visible: boolean;
  locked: boolean;
  /** Imported hierarchy nodes hide their editor axes by default. */
  helperHidden?: boolean;

  mesh?: MeshData & { primitive: PrimitiveKind; materialId: ID | null };
  meshRev?: number;
  modifiers?: ModifierData[];
  light?: LightData;
  camera?: CameraData;
  armature?: ArmatureData;
  particles?: ParticleData;
  cloth?: ClothData;
  hair?: HairData;
  skin?: SkinBinding;
  expressions?: ExpressionWeights;
  physics?: { enabled: boolean; mass: number };
  motionStyle?: ObjectMotionStyle;
}

export interface ObjectMotionStyle {
  /** 0 = inherit project frameStep, 1 = smooth, 2 = on 2s, 3 = on 3s, etc. */
  frameStep: number;
  /** 0 = full 3D depth, 1 = flattened 2D cutout along local Z. */
  flattenZ: number;
  /** Manual squash/stretch (-0.8 to 1.2) preserving approximate volume. */
  squash: number;
  /** Manual smear stretch strength (0 to 2). */
  smearAmount: number;
  /** Smear direction angle in degrees (0 to 360). */
  smearAngle: number;
  /** Hand-drawn vertex boil / line jitter amplitude. */
  boilAmount: number;
  /** Boil update rate in frames per second. */
  boilRate: number;
}

export interface CollectionData {
  id: ID;
  name: string;
  visible: boolean;
  color: string;
}

/* ------------------------------------------------------------------ */
/* Materials / shader graph                                            */
/* ------------------------------------------------------------------ */

export type NodeType =
  | 'output' | 'principled' | 'image' | 'noise' | 'checker' | 'gradient'
  | 'voronoi' | 'brick' | 'colorRamp' | 'mix' | 'math' | 'uv' | 'mapping' | 'bump' | 'value';

export interface ShaderNode {
  id: ID;
  type: NodeType;
  x: number;
  y: number;
  title?: string;
  params: Record<string, number | string | boolean>;
}

export interface ShaderLink {
  id: ID;
  from: ID;
  fromPort: string;
  to: ID;
  toPort: string;
}

export interface MaterialData {
  id: ID;
  name: string;
  color: string;
  roughness: number;
  metallic: number;
  emissive: string;
  emissiveIntensity: number;
  opacity: number;
  transparent: boolean;
  doubleSided: boolean;
  flatShading: boolean;
  wireframe: boolean;
  textureId: ID | null;
  textureScale: number;
  /** Optional PBR maps preserved from imported models. */
  normalTextureId?: ID | null;
  roughnessTextureId?: ID | null;
  metalnessTextureId?: ID | null;
  emissiveTextureId?: ID | null;
  normalScale?: number;
  vertexColors?: boolean;
  /** Optional UV transform preserved from imported materials. */
  textureRepeat?: [number, number];
  textureOffset?: [number, number];
  textureRotation?: number;
  textureWrap?: 'repeat' | 'clamp';
  nodes: { nodes: ShaderNode[]; links: ShaderLink[] } | null;
  style?: MaterialStyleData;
}

export type ShaderModel = 'pbr' | 'cel' | 'flat2d';

export interface MaterialStyleData {
  shaderModel: ShaderModel;
  toonBands: number;
  toonThreshold: number;
  toonSoftness: number;
  shadowColor: string;
  shadowStrength: number;
  midtoneColor: string;
  midtoneStrength: number;
  lightTint: string;
  lightWrap: number;
  specularStrength: number;
  specularThreshold: number;
  specularSoftness: number;
  specularColor: string;
  rimStrength: number;
  rimThreshold: number;
  rimSoftness: number;
  rimColor: string;
  outlineEnabled: boolean;
  outlineColor: string;
  outlineWidth: number;
  outlineOpacity: number;
  outlineJitter: number;
  halftoneStrength: number;
  halftoneScale: number;
  halftoneAngle: number;
  halftoneThreshold: number;
  halftoneColor: string;
  hatchStrength: number;
  hatchScale: number;
  hatchAngle: number;
  hatchCross: boolean;
  hatchColor: string;
  grainStrength: number;
  grainScale: number;
  colorSteps: number;
}

export interface TextureAsset {
  id: ID;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  /** glTF textures use the opposite V orientation from the browser default. */
  flipY?: boolean;
}

/* ------------------------------------------------------------------ */
/* Animation                                                           */
/* ------------------------------------------------------------------ */

export type Interpolation = 'bezier' | 'linear' | 'constant';

export interface Keyframe {
  id: ID;
  frame: number;
  value: number[];
  interp: Interpolation;
  /** Manual bezier handles in (frames, value) space relative to the key. */
  handleIn: [number, number];
  handleOut: [number, number];
}

export interface Track {
  id: ID;
  targetId: ID;
  /** e.g. position | rotation | scale | material.color | light.intensity | bone.<id>.rotation */
  path: string;
  keys: Keyframe[];
}

export interface ActionData {
  id: ID;
  name: string;
  tracks: Track[];
  frameStart: number;
  frameEnd: number;
  loop: boolean;
}

/* ------------------------------------------------------------------ */
/* World                                                               */
/* ------------------------------------------------------------------ */

export interface EnvironmentData {
  background: 'solid' | 'gradient' | 'sky';
  colorA: string;
  colorB: string;
  fogEnabled: boolean;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  ambientColor: string;
  ambientIntensity: number;
  groundVisible: boolean;
  groundColor: string;
  gridVisible: boolean;
}

export interface PhysicsSettings {
  enabled: boolean;
  gravity: number;
  groundY: number;
  restitution: number;
  friction: number;
}

export interface RenderSettings {
  width: number;
  height: number;
  fps: number;
  frameStart: number;
  frameEnd: number;
  transparent: boolean;
  quality: 'rascunho' | 'boa' | 'final';
}

/* ------------------------------------------------------------------ */
/* Project                                                             */
/* ------------------------------------------------------------------ */

export interface Project {
  id: ID;
  name: string;
  createdAt: number;
  updatedAt: number;
  objects: SceneObject[];
  collections: CollectionData[];
  materials: MaterialData[];
  textures: TextureAsset[];
  actions: ActionData[];
  activeActionId: ID;
  activeCameraId?: ID | null;
  environment: EnvironmentData;
  physics: PhysicsSettings;
  render: RenderSettings;
  style?: ProjectStyleSettings;
}

export interface ProjectStyleSettings {
  dimension: '3d' | '2d';
  shadingOverride: 'material' | ShaderModel;
  frameStep: number;
  motionBoil: number;
  motionBoilFps: number;
  outlineEnabled: boolean;
  outlineColor: string;
  outlineWidth: number;
  outlineOpacity: number;
  outlineJitter: number;
  useCustomLight: boolean;
  lightAzimuth: number;
  lightElevation: number;
  shadowColor: string;
  shadowStrength: number;
  highlightColor: string;
  highlightStrength: number;
  ambientColor: string;
  ambientLift: number;
  posterizeLevels: number;
  chromaticOffset: number;
  chromaticAngle: number;
  halftoneStrength: number;
  halftoneScale: number;
  halftoneAngle: number;
  halftoneColor: string;
  grainStrength: number;
  grainScale: number;
  vignetteStrength: number;
  edgeInkStrength: number;
  edgeInkThreshold: number;
  edgeInkColor: string;
  scanlineStrength: number;
  saturation: number;
  contrast: number;
  brightness: number;
  colorTint: string;
  colorTintStrength: number;
}

export interface ProjectMeta {
  id: ID;
  name: string;
  createdAt: number;
  updatedAt: number;
  thumbnail?: string;
  storage: 'local' | 'folder';
  path?: string;
  objectCount: number;
}

/* ------------------------------------------------------------------ */
/* Editor                                                              */
/* ------------------------------------------------------------------ */

export type Workspace =
  | 'layout' | 'model' | 'sculpt' | 'rig' | 'animate' | 'shading' | 'nodes' | 'fx' | 'render';

export type ToolId =
  | 'select' | 'move' | 'rotate' | 'scale'
  | 'extrude' | 'inset' | 'subdivide' | 'loopcut' | 'bevel' | 'knife' | 'merge' | 'fill' | 'flip'
  | 'sculptDraw' | 'sculptSmooth' | 'sculptInflate' | 'sculptPinch' | 'sculptFlatten' | 'sculptGrab';

export type EditMode = 'object' | 'edit' | 'sculpt' | 'pose';
export type SelectMode = 'vertex' | 'edge' | 'face';
export type TransformSpace = 'world' | 'local';

export interface SelectionState {
  objectIds: ID[];
  vertices: number[];
  edges: string[];
  faces: number[];
  boneId: ID | null;
}

export interface ViewportSettings {
  showGrid: boolean;
  showOverlays: boolean;
  showWireframe: boolean;
  cameraView: boolean;
  orthographic: boolean;
  shading: 'solid' | 'material' | 'wireframe' | 'rendered';
  gumball: boolean;
}

export interface SculptSettings {
  radius: number;
  strength: number;
  symmetryX: boolean;
}
