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
  /** Optional imported tangents (xyzw), four floats per vertex. */
  tangents?: number[];
  /** Optional imported vertex colours, three floats per vertex. */
  colors?: number[];
  /** Ordered armature bone IDs referenced by vertex skinIndices. */
  skinBoneIds?: ID[];
  /** Optional imported skin bone indices, four floats/ints per vertex. */
  skinIndices?: number[];
  /** Optional imported skin weights, four floats per vertex. */
  skinWeights?: number[];
  /** Optional exact per-mesh inverse bind matrices (16 floats per skinBoneId, column-major, armature space). */
  skinBindInvs?: number[];
  /** Optional face indices hidden non-destructively in Edit mode / Viewport. */
  hiddenFaces?: number[];
}

export type PrimitiveKind =
  | 'cube' | 'plane' | 'grid' | 'circle' | 'cylinder' | 'cone'
  | 'sphere' | 'icosphere' | 'torus' | 'capsule' | 'mannequin' | 'custom';

export interface ModifierData {
  id: ID;
  type: 'subdivision' | 'mirror' | 'array' | 'solidify' | 'displace' | 'smooth' | 'bevel';
  enabled: boolean;
  params: Record<string, number | boolean | string>;
}

/* ------------------------------------------------------------------ */
/* Objects                                                             */
/* ------------------------------------------------------------------ */

export type ObjectKind =
  | 'mesh' | 'empty' | 'light' | 'camera' | 'armature'
  | 'group' | 'particles' | 'vfx' | 'cloth' | 'hair' | 'terrain';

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
  temperature?: number;
  useTemperature?: boolean;
  shadowRadius?: number;
  shadowBias?: number;
  shadowRange?: number;
  shadowMapSize?: 512 | 1024 | 2048 | 4096;
  groundColor?: string;
  showGizmo?: boolean;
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
  /** Enables stereo XR headset metadata (XRCamera3D). */
  xrEnabled?: boolean;
  /** Interpupillary distance in millimetres for stereo XR cameras. */
  ipdMm?: number;
}

export interface BoneData {
  id: ID;
  name: string;
  parentId: ID | null;
  head: Vec3;
  tail: Vec3;
  /** Rest euler offset applied after the rest orientation. */
  rest: Vec3;
  /** Optional exact imported local rest position relative to parent bone/armature. */
  restLocalPos?: Vec3;
  /** Optional exact imported local rest quaternion [x, y, z, w]. */
  restLocalQuat?: [number, number, number, number];
  /** Optional exact imported local rest scale [x, y, z]. */
  restLocalScale?: Vec3;
  /** Optional exact inverse bind matrix (16 floats, column-major). */
  restWorldInv?: number[];
}

/* ------------------------------------------------------------------ */
/* Mecanim Character Animation System (Avatar, IK, Blend Trees, FSM)   */
/* ------------------------------------------------------------------ */

export type HumanoidBoneSlot =
  | 'hips' | 'spine' | 'chest' | 'upperChest' | 'neck' | 'head' | 'jaw' | 'leftEye' | 'rightEye'
  | 'leftShoulder' | 'leftUpperArm' | 'leftLowerArm' | 'leftHand'
  | 'rightShoulder' | 'rightUpperArm' | 'rightLowerArm' | 'rightHand'
  | 'leftUpperLeg' | 'leftLowerLeg' | 'leftFoot' | 'leftToes'
  | 'rightUpperLeg' | 'rightLowerLeg' | 'rightFoot' | 'rightToes'
  | 'leftThumbProximal' | 'leftThumbIntermediate' | 'leftThumbDistal'
  | 'leftIndexProximal' | 'leftIndexIntermediate' | 'leftIndexDistal'
  | 'leftMiddleProximal' | 'leftMiddleIntermediate' | 'leftMiddleDistal'
  | 'leftRingProximal' | 'leftRingIntermediate' | 'leftRingDistal'
  | 'leftPinkyProximal' | 'leftPinkyIntermediate' | 'leftPinkyDistal'
  | 'rightThumbProximal' | 'rightThumbIntermediate' | 'rightThumbDistal'
  | 'rightIndexProximal' | 'rightIndexIntermediate' | 'rightIndexDistal'
  | 'rightMiddleProximal' | 'rightMiddleIntermediate' | 'rightMiddleDistal'
  | 'rightRingProximal' | 'rightRingIntermediate' | 'rightRingDistal'
  | 'rightPinkyProximal' | 'rightPinkyIntermediate' | 'rightPinkyDistal';

export interface HumanoidAvatarData {
  enabled: boolean;
  profileName: string;
  boneMap: Partial<Record<HumanoidBoneSlot, ID>>;
  hipsHeight: number;
  skeletonHeight: number;
  muscleLimits: boolean;
  twistWeight: number;
  validated: boolean;
  missingRequired: HumanoidBoneSlot[];
}

export interface TwoBoneIKConstraintData {
  id: ID;
  name: string;
  enabled: boolean;
  limbPreset?: 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg' | 'custom';
  rootBoneId: ID | null;
  midBoneId: ID | null;
  tipBoneId: ID | null;
  targetObjectId: ID | null;
  targetPos: Vec3;
  targetRot: Vec3;
  matchTargetRotation: boolean;
  hintObjectId: ID | null;
  hintPos: Vec3;
  weight: number;
  hintWeight: number;
  maintainLength: boolean;
}

export interface AimConstraintData {
  id: ID;
  name: string;
  enabled: boolean;
  boneId: ID | null;
  targetObjectId: ID | null;
  targetPos: Vec3;
  aimAxis: Vec3;
  upAxis: Vec3;
  weight: number;
  maxAngleDeg: number;
}

export interface HandFingerPoseData {
  enabled: boolean;
  thumbCurl: number;
  indexCurl: number;
  middleCurl: number;
  ringCurl: number;
  pinkyCurl: number;
  spread: number;
}

export interface FootGroundingRigData {
  enabled: boolean;
  weight: number;
  footOffset: number;
  rayDistance: number;
  maxStepHeight: number;
  alignToNormal: boolean;
  pelvisDropWeight: number;
}

export interface LookAtRigData {
  enabled: boolean;
  weight: number;
  bodyWeight: number;
  headWeight: number;
  eyesWeight: number;
  clampWeight: number;
  targetObjectId: ID | null;
  targetPos: Vec3;
}

export interface RootMotionConfig {
  enabled: boolean;
  applyPositionXZ: boolean;
  applyPositionY: boolean;
  applyRotationY: boolean;
  rootBoneSlot: 'hips' | 'root';
  bakeIntoPose: boolean;
}

export interface BodyPartRigControls {
  enabled: boolean;
  pelvisOffset: Vec3;
  spineBend: Vec3;
  chestBend: Vec3;
  headBend: Vec3;
}

export interface AnimationRiggingData {
  enabled: boolean;
  rootMotion: RootMotionConfig;
  footGrounding: FootGroundingRigData;
  lookAt: LookAtRigData;
  twoBoneIK: TwoBoneIKConstraintData[];
  aimConstraints: AimConstraintData[];
  fingerRig: {
    left: HandFingerPoseData;
    right: HandFingerPoseData;
  };
  bodyControls: BodyPartRigControls;
}

export type AnimatorParamType = 'float' | 'int' | 'bool' | 'trigger';

export interface AnimatorParameter {
  id: ID;
  name: string;
  type: AnimatorParamType;
  defaultValue: number | boolean;
}

export type BlendTreeType = '1d' | '2d_directional' | '2d_cartesian';

export interface BlendTreeChild {
  id: ID;
  actionId: ID | null;
  threshold: number;
  position: [number, number];
  speed: number;
  sourceArmatureId?: ID | null;
}

export interface BlendTreeData {
  id: ID;
  name: string;
  blendType: BlendTreeType;
  paramX: string;
  paramY?: string;
  motions: BlendTreeChild[];
}

export type AvatarMaskPreset =
  | 'full_body'
  | 'upper_body'
  | 'lower_body'
  | 'left_arm'
  | 'right_arm'
  | 'hands_only'
  | 'head_only'
  | 'custom';

export type AnimatorConditionOp = '>' | '<' | '>=' | '<=' | '==' | '!=' | 'triggered';

export interface AnimatorCondition {
  param: string;
  op: AnimatorConditionOp;
  value: number | boolean;
}

export interface AnimatorStateData {
  id: ID;
  name: string;
  motionType: 'clip' | 'blend_tree';
  actionId: ID | null;
  blendTreeId: ID | null;
  sourceArmatureId?: ID | null;
  speed: number;
  loop: boolean;
  mirror: boolean;
  isDefault?: boolean;
  x: number;
  y: number;
}

export interface AnimatorTransitionData {
  id: ID;
  fromStateId: ID | '*';
  toStateId: ID;
  durationSec: number;
  hasExitTime: boolean;
  exitTime: number;
  conditions: AnimatorCondition[];
}

export interface AnimatorLayerData {
  id: ID;
  name: string;
  weight: number;
  blendingMode: 'override' | 'additive';
  mask: AvatarMaskPreset;
  customBoneIds?: ID[];
  states: AnimatorStateData[];
  transitions: AnimatorTransitionData[];
}

export interface AnimatorControllerData {
  enabled: boolean;
  autoFeedMovementParams: boolean;
  parameters: AnimatorParameter[];
  blendTrees: BlendTreeData[];
  layers: AnimatorLayerData[];
}

export interface ArmatureData {
  bones: BoneData[];
  /** Pose euler rotation per bone id (local bone space). */
  pose: Record<ID, Vec3>;
  /** Optional pose local position offset per bone id. */
  posePos?: Record<ID, Vec3>;
  /** Optional pose local scale multiplier per bone id. */
  poseScale?: Record<ID, Vec3>;
  display: 'octahedral' | 'stick' | 'wire';
  avatar?: HumanoidAvatarData;
  rigging?: AnimationRiggingData;
  animator?: AnimatorControllerData;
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

export type VfxBlendMode = 'additive' | 'normal' | 'screen' | 'multiply';
export type VfxParticleShape = 'soft' | 'spark' | 'ring' | 'star' | 'smoke' | 'slash' | 'diamond';
export type VfxEmitterShape = 'point' | 'sphere' | 'box' | 'disc' | 'cone' | 'ring';
export type VfxMeshShape = 'ring' | 'sphere' | 'cone' | 'cylinder' | 'slash_arc' | 'icosphere';
export type VfxLayerKind = 'particles' | 'ribbon' | 'mesh' | 'shader_quad';

export interface VfxCurvePoint {
  t: number; // 0..1 normalized lifetime
  v: number; // scalar multiplier
}

export interface VfxColorStop {
  t: number; // 0..1 normalized lifetime
  color: string;
  alpha: number; // 0..1
}

export interface VfxBurstEvent {
  id: ID;
  time: number; // seconds inside timeline [0..duration]
  count: number;
  layerId: ID | 'all';
  repeat?: number;
  interval?: number;
}

export type VfxKeyframeProperty =
  | 'emissionRate'
  | 'scale'
  | 'speed'
  | 'intensity'
  | 'opacity'
  | 'posX'
  | 'posY'
  | 'posZ'
  | 'rotY'
  | 'rotZ';

export interface VfxKeyframe {
  id: ID;
  time: number;
  value: number;
  interp: 'linear' | 'smooth' | 'step';
}

export interface VfxKeyframeTrack {
  id: ID;
  layerId: ID | 'root';
  property: VfxKeyframeProperty;
  keys: VfxKeyframe[];
}

export interface VfxLayer {
  id: ID;
  name: string;
  kind: VfxLayerKind;
  enabled: boolean;
  blendMode: VfxBlendMode;
  // Spatial offset relative to VFX root
  offset: Vec3;
  rotation: Vec3;
  // Particles & general timing
  maxParticles: number;
  emissionRate: number;
  lifetime: number;
  lifetimeVariance: number;
  emitterShape: VfxEmitterShape;
  emitterRadius: number;
  emitterAngle: number;
  speed: number;
  speedVariance: number;
  spread: number;
  gravity: number;
  drag: number;
  turbulence: number;
  turbulenceFreq: number;
  vortex: number;
  sizeStart: number;
  sizeEnd: number;
  stretchFactor: number;
  spinSpeed: number;
  particleShape: VfxParticleShape;
  colorStops: VfxColorStop[];
  sizeCurve: VfxCurvePoint[];
  alphaCurve: VfxCurvePoint[];
  // Ribbon / trail properties
  trailLength: number;
  trailWidth: number;
  orbitRadius: number;
  orbitSpeed: number;
  // Animated VFX Mesh properties
  meshShape: VfxMeshShape;
  wireframe: boolean;
  scaleStart: number;
  scaleEnd: number;
  rotSpeed: Vec3;
  // Manual GLSL Shader programming (used directly in shader_quad & mesh shader layers)
  shaderEnabled: boolean;
  vertexShader: string;
  fragmentShader: string;
  shaderColorA: string;
  shaderColorB: string;
  shaderIntensity: number;
  shaderNoiseScale: number;
  shaderScrollSpeed: number;
}

export interface VfxEffectData {
  id: ID;
  name: string;
  assetPath?: string;
  playing: boolean;
  loop: boolean;
  duration: number;
  playbackSpeed: number;
  layers: VfxLayer[];
  bursts: VfxBurstEvent[];
  tracks: VfxKeyframeTrack[];
  programCode?: string;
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

export interface TerrainData {
  width: number;
  depth: number;
  segmentsX: number;
  segmentsZ: number;
  maxHeight: number;
  seed: number;
  noiseScale: number;
  octaves: number;
  persistence: number;
  lacunarity: number;
  waterLevel: number;
  heights: number[];
  /** Per-vertex RGBA splat weights: [grass, rock, sand, snow] normalized to sum 1. */
  splatWeights?: number[];
  /** Per-vertex RGBA custom paint tint: [r, g, b, blendAmount]. */
  paintColors?: number[];
  colors?: {
    low: string;
    mid: string;
    high: string;
    peak: string;
  };
}

export type ColliderShape =
  | 'auto'
  | 'box'
  | 'sphere'
  | 'capsule'
  | 'cylinder'
  | 'segment'
  | 'convex'
  | 'trimesh'
  | 'polygon'
  | 'plane'
  | 'terrain';

export type ColliderComponentKind =
  | 'CollisionShape'
  | 'CollisionPolygon'
  | 'CollisionShape2D'
  | 'CollisionPolygon2D'
  | 'CollisionShape3D';

export type PhysicsBodyType = 'dynamic' | 'static' | 'kinematic';

export interface ColliderData {
  id?: ID;
  name?: string;
  componentKind?: ColliderComponentKind;
  enabled?: boolean;
  shape: ColliderShape;
  isTrigger?: boolean;
  oneWay?: boolean;
  center?: Vec3;
  rotation?: Vec3;
  size?: Vec3;
  radius?: number;
  height?: number;
  /** Local endpoint offset for segment/separation-ray shapes (starts at local origin). */
  segmentEnd?: Vec3;
  /** Local 2D vertices [x, y] for CollisionPolygon (used in 2D and extruded Z-prism in 3D). */
  points?: Array<[number, number]>;
  extrudeDepth?: number;
  collisionLayer?: number;
  collisionMask?: number;
}

export type AIState = 'idle' | 'patrol' | 'chase' | 'attack' | 'flee';

export interface AIAgentData {
  enabled: boolean;
  state: AIState;
  speed: number;
  detectionRadius: number;
  attackRadius: number;
  stoppingDistance: number;
  targetObjectId: ID | null;
  waypoints: Vec3[];
  patrolLoop: boolean;
  avoidObstacles: boolean;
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
  vfx?: VfxEffectData;
  cloth?: ClothData;
  hair?: HairData;
  terrain?: TerrainData;
  skin?: SkinBinding;
  /** Optional socket attachment to a specific bone inside an armature. */
  boneAttachment?: { armatureId: ID; boneId: ID };
  expressions?: ExpressionWeights;
  physics?: {
    enabled: boolean;
    bodyType?: PhysicsBodyType;
    mass: number;
    gravity?: boolean;
    gravityScale?: number;
    restitution?: number;
    friction?: number;
    lockRotation?: boolean;
    isStatic?: boolean;
    collider?: ColliderData;
    colliders?: ColliderData[];
  };
  aiAgent?: AIAgentData;
  character?: CharacterMovementConfig;
  motionStyle?: ObjectMotionStyle;
  blueprint?: BlueprintGraph;
  prismScripts?: PrismScriptAsset[];
  isSprite2d?: boolean;
  ui2d?: Ui2DData;
  godotNode?: GodotNodeMeta;
  tags?: string[];
}

export type CharacterControlMode = 'camera_relative' | 'tank' | 'strafe_locked';

export interface CharacterMovementConfig {
  enabled: boolean;
  moveSpeed: number;
  sprintMultiplier: number;
  crouchMultiplier: number;
  jumpForce: number;
  gravityScale: number;
  acceleration: number;
  deceleration: number;
  airControl: number;
  rotationSpeed: number;
  mouseSensitivity: number;
  invertY: boolean;
  controlMode: CharacterControlMode;
  gamepadEnabled: boolean;
  rotateToMovement: boolean;
  autoAnimate: boolean;
  idleActionId?: ID | null;
  walkActionId?: ID | null;
  runActionId?: ID | null;
  jumpActionId?: ID | null;
}

export type InputBinding =
  | { kind: 'key'; code: string }
  | { kind: 'mouse'; button: number }
  | { kind: 'mouse_wheel'; dir: 1 | -1 }
  | { kind: 'mouse_axis'; axis: 'x' | 'y'; dir: -1 | 1 }
  | { kind: 'gamepad_button'; index: number }
  | { kind: 'gamepad_axis'; axis: number; dir: -1 | 1 };

export interface InputActionMapEntry {
  name: string;
  label: string;
  deadzone: number;
  bindings: InputBinding[];
}

export interface ProjectAudioConfig {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  dialogueVolume: number;
  muted: boolean;
  distanceModel?: 'linear' | 'inverse' | 'exponential';
}

export interface ProjectDebugConfig {
  showStats: boolean;
  showPhysicsColliders: boolean;
  showPlaySkeleton: boolean;
  showAxes?: boolean;
  verboseLogs: boolean;
}

export interface GodotNodeMeta {
  id: string;
  className: string;
  mode: '2d' | '3d';
  category: string;
  inheritance: string[];
  description: string;
  iconKey: string;
  iconName?: string;
  domain?: string;
  runtimeBehavior?: string;
  properties?: Record<string, string | number | boolean>;
}

export type Ui2DKind =
  | 'label'
  | 'button'
  | 'progress_bar'
  | 'texture_rect'
  | 'color_rect'
  | 'panel'
  | 'vbox'
  | 'hbox'
  | 'grid'
  | 'center'
  | 'margin'
  | 'line_edit'
  | 'check_box'
  | 'slider';

export type Ui2DAnchorPreset =
  | 'top_left'
  | 'top_right'
  | 'bottom_left'
  | 'bottom_right'
  | 'center'
  | 'top_wide'
  | 'bottom_wide'
  | 'full_rect'
  | 'custom';

export interface Ui2DData {
  kind: Ui2DKind;
  anchor: Ui2DAnchorPreset;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  zIndex: number;
  opacity: number;
  // Content / interactive values
  text?: string;
  placeholder?: string;
  value?: number;
  min?: number;
  max?: number;
  step?: number;
  showPercentage?: boolean;
  checked?: boolean;
  textureId?: ID | null;
  objectFit?: 'contain' | 'cover' | 'fill';
  // Container / layout
  columns?: number;
  separation?: number;
  padding?: number;
  alignItems?: 'start' | 'center' | 'end' | 'stretch';
  justifyContent?: 'start' | 'center' | 'end' | 'between';
  // Theme / style
  fontSize?: number;
  fontWeight?: number;
  textAlign?: 'left' | 'center' | 'right';
  textColor?: string;
  bgColor?: string;
  fillColor?: string;
  borderColor?: string;
  borderWidth?: number;
  borderRadius?: number;
  disabled?: boolean;
  // Mobile-only touch controls (Joystick, Axis XYZ Pad, Vertical Subir/Descer)
  deadzone?: number;
  sensitivity?: number;
  smoothing?: number;
  knobScale?: number;
  knobColor?: string;
  showDirectionArrows?: boolean;
  verticalMode?: 'move' | 'jump';
  axisSpace?: 'world' | 'camera';
  rotateToMovement?: boolean;
  invertY?: boolean;
  invertZ?: boolean;
  targetObjectId?: ID | null;
}

export type BlueprintPinType = 'exec' | 'boolean' | 'number' | 'string' | 'vec3' | 'object';
export type BlueprintVariableType = Exclude<BlueprintPinType, 'exec'>;

export interface BlueprintVariable {
  id: ID;
  name: string;
  type: BlueprintVariableType;
  defaultValue: boolean | number | string | Vec3;
  category?: string;
}

export interface BlueprintFunctionDef {
  id: ID;
  name: string;
  description?: string;
}

export interface BlueprintNode {
  id: ID;
  type: string;
  x: number;
  y: number;
  title?: string;
  params: Record<string, any>;
}

export interface BlueprintLink {
  id: ID;
  fromNodeId: ID;
  fromPin: string;
  toNodeId: ID;
  toPin: string;
}

export interface BlueprintGraph {
  id: ID;
  name: string;
  enabled: boolean;
  targetObjectId: ID | null;
  variables: BlueprintVariable[];
  functions: BlueprintFunctionDef[];
  nodes: BlueprintNode[];
  links: BlueprintLink[];
  compiledAt?: number;
  compileValid?: boolean;
}

export interface BlueprintCompileDiagnostic {
  severity: 'error' | 'warning' | 'info';
  nodeId?: ID;
  message: string;
}

export interface BlueprintCompileResult {
  valid: boolean;
  errorCount: number;
  warningCount: number;
  entryEventCount: number;
  functionCount: number;
  diagnostics: BlueprintCompileDiagnostic[];
  compiledAt: number;
}

/* ------------------------------------------------------------------ */
/* PRISM Script (PS)                                                 */
/* ------------------------------------------------------------------ */

export type PrismScriptRunContext = 'client' | 'server' | 'shared';

export interface PrismScriptAsset {
  id: ID;
  name: string;
  filePath?: string;
  source: string;
  enabled: boolean;
  runContext: PrismScriptRunContext;
  targetObjectId: ID | null;
  lastCompiledAt?: number;
  compileValid?: boolean;
  compileError?: string | null;
}

export interface PrismScriptLogEntry {
  id: string;
  scriptId: string;
  scriptName: string;
  runContext: PrismScriptRunContext;
  level: 'info' | 'warn' | 'error';
  message: string;
  line?: number;
  timestamp: number;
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
  alphaTextureId?: ID | null;
  aoTextureId?: ID | null;
  bumpTextureId?: ID | null;
  alphaTest?: number;
  normalScale?: number;
  bumpScale?: number;
  /** Physical PBR properties (MeshPhysicalMaterial). */
  clearcoat?: number;
  clearcoatRoughness?: number;
  transmission?: number;
  ior?: number;
  thickness?: number;
  sheen?: number;
  sheenRoughness?: number;
  sheenColor?: string;
  anisotropy?: number;
  iridescence?: number;
  specularIntensity?: number;
  envMapIntensity?: number;
  vertexColors?: boolean;
  /** Optional UV transform preserved from imported materials. */
  textureRepeat?: [number, number];
  textureOffset?: [number, number];
  textureRotation?: number;
  textureWrap?: 'repeat' | 'clamp';
  nodes: { nodes: ShaderNode[]; links: ShaderLink[] } | null;
  style?: MaterialStyleData;
  customShader?: {
    enabled: boolean;
    vertexCode: string;
    fragmentCode: string;
    intensity?: number;
  };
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
  /** Primary armature/root object ID this animation clip belongs to (set on import). */
  sourceObjectId?: ID | null;
  /** Set when this clip was extracted into the Animation editor as an editable copy, preserving the original clip intact. */
  extractedFromActionId?: ID | null;
}

/* ------------------------------------------------------------------ */
/* World                                                               */
/* ------------------------------------------------------------------ */

export interface SkyboxData {
  kind: 'image' | 'hdr' | 'exr' | 'model';
  name: string;
  format: string;
  dataUrl: string;
  /** Pre-rendered 360° equirectangular panorama converted from a 3D environment model. */
  bakedDataUrl?: string;
  bakedWidth?: number;
  bakedHeight?: number;
  rotation: number;
  intensity: number;
  blur: number;
  scale: number;
}

export type WeatherType =
  | 'clear'
  | 'cloudy'
  | 'overcast'
  | 'drizzle'
  | 'rain'
  | 'storm'
  | 'snow'
  | 'blizzard'
  | 'fog'
  | 'windy'
  | 'sandstorm'
  | 'aurora';

export type WeatherFrequency = 'low' | 'normal' | 'high' | 'extreme' | 'custom';

export interface DynamicWeatherData {
  enabled: boolean;
  dayNightEnabled: boolean;
  /** Hour of day (0..24). 6 = sunrise, 12 = noon, 18.5 = sunset, 0/23 = night. */
  timeOfDay: number;
  /** Day/night cycle speed multiplier (1 = 1 game hour every ~12s). */
  cycleSpeed: number;
  /** Randomly switch weather events at the configured frequency. */
  autoWeather: boolean;
  /** Initial / manually selected weather state. */
  currentWeather: WeatherType;
  /** Frequency of automatic random weather events. */
  frequency: WeatherFrequency;
  /** Custom interval in seconds when frequency is 'custom'. */
  customIntervalSec?: number;
  /** Smooth transition speed multiplier (0.2..3). */
  transitionSpeed: number;
  cloudsEnabled: boolean;
  starsEnabled: boolean;
  particlesEnabled: boolean;
  lightningEnabled: boolean;
  windStrength: number;
  /** Darkness factor during night (0.5..1). High values ensure truly dark nights. */
  nightDarkness: number;
}

export interface EnvironmentData {
  background: 'solid' | 'gradient' | 'sky' | 'skybox';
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
  skybox?: SkyboxData | null;
  weather?: DynamicWeatherData | null;
  studioLightMode?: 'auto' | 'on' | 'off';
  giEnabled?: boolean;
  giIntensity?: number;
  giGroundColor?: string;
  reflectionIntensity?: number;
  realtimeReflections?: boolean;
  shadowsEnabled?: boolean;
  exposure?: number;
}

export interface PhysicsSettings {
  enabled: boolean;
  gravity: number;
  groundY: number;
  restitution: number;
  friction: number;
  substeps?: number;
  fixedHz?: number;
}

export interface RenderSettings {
  width: number;
  height: number;
  fps: number;
  frameStart: number;
  frameEnd: number;
  transparent: boolean;
  quality: 'rascunho' | 'boa' | 'final';
  shadows?: boolean;
  antialias?: boolean;
  maxDpr?: number;
}

/* ------------------------------------------------------------------ */
/* Project                                                             */
/* ------------------------------------------------------------------ */

export interface PostProcessingSettings {
  bloomEnabled: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  toneMapping: 'aces' | 'agx' | 'linear' | 'reinhard';
  exposureBoost: number;
  fxaaEnabled?: boolean;
  aaMode?: 'off' | 'fxaa' | 'smaa';
  ssaoEnabled?: boolean;
  ssaoIntensity?: number;
  ssaoRadius?: number;
  vignetteStrength?: number;
  contrastBoost?: number;
  saturationBoost?: number;
  chromaticAberration?: number;
}

export interface SceneEntry {
  id: ID;
  name: string;
  engineMode: '2d' | '3d';
  objects: SceneObject[];
  collections: CollectionData[];
  activeCameraId?: ID | null;
  environment: EnvironmentData;
  hudSceneId?: ID | null;
  hudEnabled?: boolean;
}

export type GameStyleId =
  | 'empty'
  | 'fps'
  | 'tps'
  | 'rpg'
  | 'horror'
  | 'battle_royale'
  | 'simulator'
  | 'open_world'
  | 'survival'
  | 'racing'
  | 'multiplayer';

export interface ProjectMultiplayerConfig {
  enabled: boolean;
  maxPlayers: number;
  roomCode?: string;
}

export interface Project {
  id: ID;
  name: string;
  engineMode?: '2d' | '3d';
  gameStyle?: GameStyleId;
  multiplayer?: ProjectMultiplayerConfig;
  createdAt: number;
  updatedAt: number;
  objects: SceneObject[];
  collections: CollectionData[];
  scenes?: SceneEntry[];
  activeSceneId?: ID;
  hudSceneId?: ID | null;
  hudEnabled?: boolean;
  materials: MaterialData[];
  textures: TextureAsset[];
  actions: ActionData[];
  activeActionId: ID;
  activeCameraId?: ID | null;
  environment: EnvironmentData;
  physics: PhysicsSettings;
  render: RenderSettings;
  postProcessing?: PostProcessingSettings;
  style?: ProjectStyleSettings;
  audioClips?: AudioClip[];
  dialogues?: DialogueLine[];
  crowdGroups?: CrowdGroupData[];
  expressionSlots?: ExpressionSlot[];
  compositor?: CompositorState;
  blueprints?: BlueprintGraph[];
  prismScripts?: PrismScriptAsset[];
  exportPresets?: ExportPreset[];
  inputMap?: InputActionMapEntry[];
  audioConfig?: ProjectAudioConfig;
  debugConfig?: ProjectDebugConfig;
  waterVolumes?: WaterVolumeConfig[];
  vegetationLayers?: VegetationLayerConfig[];
  destructibles?: DestructibleConfig[];
  spatialEmitters?: SpatialAudioEmitterConfig[];
  worldStreaming?: WorldStreamingConfig;
  globalIllumination?: GlobalIlluminationConfig;
  proceduralRigs?: ProceduralRigConfig[];
  vcs?: 'git' | 'none';
  projectPath?: string;
  projectFolders?: string[];
  preserveOriginalFolders?: boolean;
  emptyRoot?: boolean;
}

export interface WaterWaveLayer {
  id: string;
  directionDeg: number;
  amplitude: number;
  wavelength: number;
  speed: number;
  steepness: number;
}

export interface WaterVolumeConfig {
  id: ID;
  name: string;
  enabled: boolean;
  center: Vec3;
  width: number;
  depth: number;
  shallowColor: string;
  deepColor: string;
  foamColor: string;
  clarity: number;
  opacity: number;
  reflectivity: number;
  causticsIntensity: number;
  buoyancyDensity: number;
  waveLayers: WaterWaveLayer[];
}

export type VegetationSpeciesKind = 'grass' | 'shrub' | 'conifer' | 'broadleaf' | 'fern' | 'rock';

export interface VegetationLayerConfig {
  id: ID;
  name: string;
  species: VegetationSpeciesKind;
  enabled: boolean;
  seed: number;
  count: number;
  areaSize: number;
  center: [number, number];
  minScale: number;
  maxScale: number;
  maxSlopeDeg: number;
  minHeight: number;
  maxHeight: number;
  baseColor: string;
  tipColor: string;
  windStrength: number;
  windSpeed: number;
  lodDistance: number;
  alignToSlope: boolean;
  castShadow: boolean;
}

export interface DestructibleConfig {
  id: ID;
  objectId: ID;
  name: string;
  enabled: boolean;
  health: number;
  stressThreshold: number;
  fragmentCount: number;
  fragmentScale: number;
  explosionForce: number;
  gravityScale: number;
  debrisLifetimeSec: number;
  chainRadius: number;
  fractured?: boolean;
}

export interface SpatialAudioEmitterConfig {
  id: ID;
  name: string;
  enabled: boolean;
  objectId: ID | null;
  position: Vec3;
  clipId: ID | null;
  category: AudioCategory;
  volume: number;
  pitch: number;
  loop: boolean;
  spatialize: boolean;
  refDistance: number;
  maxDistance: number;
  rolloffFactor: number;
  distanceModel: 'inverse' | 'linear' | 'exponential';
  coneInnerDeg: number;
  coneOuterDeg: number;
  coneOuterGain: number;
  dopplerFactor: number;
  occlusion: number;
  reverbSend: number;
  synthPreset?: 'none' | 'wind' | 'water' | 'fire' | 'rain' | 'engine' | 'alarm' | 'drone';
}

export interface WorldStreamingConfig {
  enabled: boolean;
  chunkSize: number;
  activeRadius: number;
  prefetchRadius: number;
  lodTier1Distance: number;
  lodTier2Distance: number;
  maxLoadsPerFrame: number;
  memoryBudgetMb: number;
  seed: number;
  autoGenerateTerrain: boolean;
}

export type GIQualityMode = 'off' | 'fast' | 'balanced' | 'ultra';

export interface GlobalIlluminationConfig {
  enabled: boolean;
  mode: GIQualityMode;
  intensity: number;
  bounceCount: number;
  skyColor: string;
  groundColor: string;
  emissiveBoost: number;
  probeSpacing: number;
  probeGridRadius: number;
  aoStrength: number;
  aoRadius: number;
  dynamicUpdateRate: number;
}

export interface ProceduralRigConfig {
  id: ID;
  objectId: ID;
  name: string;
  enabled: boolean;
  mode: 'lookAt' | 'spring' | 'gait' | 'ik-two-bone' | 'fabrik' | 'footPlant';
  targetObjectId: ID | null;
  targetPos: Vec3;
  stiffness: number;
  damping: number;
  amplitude: number;
  frequency: number;
  maxAngleDeg: number;
  weight: number;
}

export type ExportPlatform = 'windows' | 'linux' | 'android' | 'ios' | 'macos' | 'web';

export interface ExportPreset {
  id: ID;
  name: string;
  platform: ExportPlatform;
  appName: string;
  versionName: string;
  versionCode: number;
  description: string;
  author: string;
  copyright: string;
  iconDataUrl: string | null;
  orientation: 'landscape' | 'portrait' | 'any';
  fullscreen: boolean;
  windows: {
    binaryName: string;
    arch: 'x64' | 'ia32' | 'arm64';
    packaging: 'nsis' | 'portable';
    subsystem: 'gui' | 'console';
  };
  linux?: {
    binaryName: string;
    arch: 'x64' | 'arm64';
    packaging: 'AppImage' | 'deb' | 'tar.gz';
    category: string;
  };
  android: {
    packageName: string;
    format: 'apk' | 'aab';
    minSdk: number;
    targetSdk: number;
    permissions: string[];
    adaptiveIconBg: string;
    keystorePath: string;
    keystoreAlias: string;
  };
  ios: {
    bundleId: string;
    teamId: string;
    minIosVersion: string;
    category: string;
    cameraUsage: string;
    microphoneUsage: string;
    requiresFullScreen: boolean;
  };
  macos: {
    bundleId: string;
    minMacVersion: string;
    arch: 'universal' | 'arm64' | 'x64';
    category: string;
    hardenedRuntime: boolean;
  };
  web: {
    title: string;
    scaling: 'responsive' | 'fixed';
    width: number;
    height: number;
    backgroundColor: string;
    pwaManifest: boolean;
    offlineCache: boolean;
    fullscreenButton: boolean;
    touchControls: boolean;
  };
  build?: {
    compression: 'store' | 'balanced' | 'max';
    includeProjectJson: boolean;
    includeBuildGuide: boolean;
    minifyHtml: boolean;
    showHud: boolean;
    debugLogs: boolean;
  };
}

/* ------------------------------------------------------------------ */
/* Audio, Dialogues & Lip Sync                                         */
/* ------------------------------------------------------------------ */

export type AudioCategory = 'dialogue' | 'sfx' | 'music';

export interface AudioClip {
  id: ID;
  name: string;
  dataUrl: string;
  duration: number;
  mimeType: string;
  peaks: number[];
  startFrame: number;
  offsetSec: number;
  volume: number;
  muted: boolean;
  loop: boolean;
  track: number;
  fadeIn: number;
  fadeOut: number;
  category: AudioCategory;
  characterId?: ID | null;
}

export type Viseme = 'rest' | 'A' | 'E' | 'I' | 'O' | 'U' | 'MBP' | 'FV' | 'L' | 'SZ';
export type DialogueEmotion = 'neutral' | 'happy' | 'sad' | 'angry' | 'surprised';

export interface LipSyncCue {
  id: ID;
  frame: number;
  duration: number;
  viseme: Viseme;
  intensity: number;
  label?: string;
}

export interface DialogueLine {
  id: ID;
  characterId: ID | null;
  audioClipId: ID | null;
  speaker: string;
  text: string;
  startFrame: number;
  endFrame: number;
  emotion: DialogueEmotion;
  cues: LipSyncCue[];
  liveSync: boolean;
}

/* ------------------------------------------------------------------ */
/* Extensions & Plugins                                                */
/* ------------------------------------------------------------------ */

export type ExtensionPermission =
  | 'scene:read'
  | 'scene:write'
  | 'timeline:control'
  | 'audio:read'
  | 'network:webhook'
  | 'ui:notify';

export interface ExtensionConfigField {
  key: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'select' | 'color';
  defaultValue: string | number | boolean;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  step?: number;
  description?: string;
}

export interface ExtensionCommand {
  id: string;
  label: string;
  description?: string;
}

export interface ExtensionManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  kind: 'plugin' | 'webhook' | 'integration';
  permissions: ExtensionPermission[];
  configSchema: ExtensionConfigField[];
  commands: ExtensionCommand[];
  webhookUrl?: string;
  webhookEvents?: Array<'onSave' | 'onRender' | 'onDialogue' | 'manual'>;
  /** Optional sandboxed JS executed inside a dedicated Web Worker (no DOM/cookies). */
  script?: string;
}

export interface InstalledExtension {
  manifest: ExtensionManifest;
  enabled: boolean;
  config: Record<string, string | number | boolean>;
  installedAt: number;
  lastRunAt?: number;
  lastError?: string;
}

/* ------------------------------------------------------------------ */
/* Advanced Studio Tools (100% manual)                                 */
/* ------------------------------------------------------------------ */

export type CrowdBehavior = 'idle' | 'walk' | 'march' | 'orbit' | 'scatter';

export interface CrowdGroupData {
  id: ID;
  name: string;
  enabled: boolean;
  count: number;
  areaWidth: number;
  areaDepth: number;
  origin: Vec3;
  behavior: CrowdBehavior;
  speed: number;
  directionDeg: number;
  scatter: number;
  scaleMin: number;
  scaleMax: number;
  colorBase: string;
  colorVariance: number;
  phaseOffset: number;
  seed: number;
  limbSwing: number;
}

export interface ExpressionSlot {
  id: ID;
  name: string;
  weights: ExpressionWeights;
}

export type CompositorBlend = 'source-over' | 'multiply' | 'screen' | 'overlay' | 'lighter';
export type CompositorLayerKind = 'viewport' | 'solid' | 'image' | 'text';

export interface CompositorLayer {
  id: ID;
  name: string;
  kind: CompositorLayerKind;
  visible: boolean;
  opacity: number;
  blend: CompositorBlend;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  color?: string;
  colorB?: string;
  imageUrl?: string;
  text?: string;
  fontSize?: number;
}

export interface CompositorGrade {
  exposure: number;
  contrast: number;
  saturation: number;
  hue: number;
  vignette: number;
}

export interface CompositorState {
  layers: CompositorLayer[];
  grade: CompositorGrade;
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
  icon?: string;
  storage: 'local' | 'folder' | 'disk';
  path?: string;
  objectCount: number;
  engineMode?: '2d' | '3d';
  ownerId?: string | null;
  pendingSync?: boolean;
}

/* ------------------------------------------------------------------ */
/* Editor                                                              */
/* ------------------------------------------------------------------ */

export type Workspace =
  | 'layout' | 'model' | 'sculpt' | 'rig' | 'animate' | 'shading' | 'nodes' | 'fx' | 'render' | 'store';

export type ToolId =
  | 'select' | 'move' | 'rotate' | 'scale'
  | 'extrude' | 'inset' | 'subdivide' | 'loopcut' | 'bevel' | 'knife' | 'merge' | 'fill' | 'flip'
  | 'sculptDraw' | 'sculptSmooth' | 'sculptInflate' | 'sculptPinch' | 'sculptFlatten' | 'sculptGrab';

export type EditMode = 'object' | 'edit' | 'sculpt' | 'pose' | 'terrain';
export type TerrainBrushTool =
  | 'raise'
  | 'lower'
  | 'smooth'
  | 'flatten'
  | 'noise'
  | 'paintGrass'
  | 'paintRock'
  | 'paintSand'
  | 'paintSnow'
  | 'paintColor'
  | 'erasePaint';
export interface TerrainBrushSettings {
  tool: TerrainBrushTool;
  radius: number;
  strength: number;
  paintColor: string;
}
export type SelectMode = 'vertex' | 'edge' | 'face';
export type TransformSpace = 'world' | 'local';
export type PivotMode = 'median' | 'active' | 'cursor' | 'origin';

export type AssetCategory = 'characters' | 'accessories' | 'clothing' | 'props' | 'primitives' | 'imported';

export interface AssetLibraryItem {
  id: ID;
  name: string;
  category: AssetCategory;
  description?: string;
  tags: string[];
  builtin?: boolean;
  suggestedBone?: ID;
  thumbnail?: string;
  objects: SceneObject[];
  materials: MaterialData[];
  textures: TextureAsset[];
  actions: ActionData[];
  stats: {
    objects: number;
    verts: number;
    faces: number;
    bones: number;
    clips: number;
  };
  createdAt: number;
}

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
