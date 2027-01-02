import type {
  GodotNodeMeta,
  ID,
  MaterialData,
  MeshData,
  Project,
  SceneObject,
  Ui2DData,
  Ui2DKind,
  Vec3,
} from '../../types';
import { baseObject, createMeshObject, defaultMaterial, uid } from '../../lib/utils';
import { createPrimitive, orientOutward, torus } from '../geometry/meshData';
import { computeMeshBounds } from '../edit/meshOps';
import {
  CHECKER_GROUND_SIZE,
  CHECKER_GROUND_TILE_REPEAT,
  createCheckerGroundMaterial,
  createCheckerGroundMesh,
} from '../geometry/checkerGround';
import { createHumanoidArmature } from '../rig/humanoid';
import { resolveCamera } from '../camera/cinematic';
import { normalizeLightData } from '../render/lightingUtils';
import { createBlankTerrainData } from '../terrain/TerrainSystem';
import { getLiveUi2DViewportSize, syncUi2DToTransform } from './ui2dSync';
import { buildAutoPhysicsForObject, buildFittedColliderForObject } from '../physics/autoPhysics';
import { DEFAULT_CUSTOM_FRAGMENT_SHADER, DEFAULT_CUSTOM_VERTEX_SHADER } from '../materials/nodegraph';
import { defaultMaterialStyle } from '../style/animationStyle';
import type { GodotNodeDef } from './godotNodesCatalog';

/* ------------------------------------------------------------------ */
/* Extra procedural meshes for Godot 4 3D nodes                        */
/* ------------------------------------------------------------------ */

function createPrismMesh(width = 1.4, height = 1.2, depth = 1.4): MeshData {
  const hw = width / 2;
  const hh = height / 2;
  const hd = depth / 2;
  return orientOutward({
    positions: [
      -hw, -hh, -hd,
      hw, -hh, -hd,
      0, hh, -hd,
      -hw, -hh, hd,
      hw, -hh, hd,
      0, hh, hd,
    ],
    faces: [
      [0, 2, 1],
      [3, 4, 5],
      [0, 1, 4, 3],
      [0, 3, 5, 2],
      [1, 2, 5, 4],
    ],
  });
}

function createWedgeMesh(width = 1.6, height = 1.0, depth = 1.8): MeshData {
  const hw = width / 2;
  const hh = height / 2;
  const hd = depth / 2;
  return orientOutward({
    positions: [
      -hw, -hh, -hd,
      hw, -hh, -hd,
      hw, hh, -hd,
      -hw, hh, -hd,
      -hw, -hh, hd,
      hw, -hh, hd,
    ],
    faces: [
      [0, 1, 5, 4],
      [0, 3, 2, 1],
      [3, 4, 5, 2],
      [0, 4, 3],
      [1, 2, 5],
    ],
  });
}

function createQuadMesh(width = 1.6, height = 1.6): MeshData {
  const hw = width / 2;
  const hh = height / 2;
  return {
    positions: [-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0],
    faces: [[0, 1, 2, 3]],
    uvs: [0, 0, 1, 0, 1, 1, 0, 1],
  };
}

function createArchMesh(radius = 0.9, thickness = 0.28, depth = 0.6, segments = 16): MeshData {
  const outerR = radius;
  const innerR = Math.max(0.15, radius - thickness);
  const hd = depth / 2;
  const positions: number[] = [];
  const faces: number[][] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI;
    const c = Math.cos(a);
    const s = Math.sin(a);
    positions.push(c * outerR, s * outerR, -hd);
    positions.push(c * innerR, s * innerR, -hd);
    positions.push(c * outerR, s * outerR, hd);
    positions.push(c * innerR, s * innerR, hd);
  }
  for (let i = 0; i < segments; i++) {
    const b = i * 4;
    const n = (i + 1) * 4;
    faces.push([b + 0, n + 0, n + 1, b + 1]);
    faces.push([b + 2, b + 3, n + 3, n + 2]);
    faces.push([b + 0, b + 2, n + 2, n + 0]);
    faces.push([b + 1, n + 1, n + 3, b + 3]);
  }
  faces.push([0, 1, 3, 2]);
  const e = segments * 4;
  faces.push([e + 0, e + 2, e + 3, e + 1]);
  return orientOutward({ positions, faces });
}

function buildGodotMesh(
  primitive:
    | 'cube' | 'plane' | 'grid' | 'checker_ground' | 'circle' | 'cylinder' | 'cone'
    | 'sphere' | 'icosphere' | 'torus' | 'capsule' | 'prism' | 'quad' | 'wedge' | 'arch' | 'ring',
): MeshData {
  switch (primitive) {
    case 'checker_ground': return createCheckerGroundMesh(CHECKER_GROUND_SIZE, 1);
    case 'prism': return createPrismMesh();
    case 'wedge': return createWedgeMesh();
    case 'quad': return createQuadMesh();
    case 'arch': return createArchMesh();
    case 'ring': return torus(0.55, 0.08, 12, 32);
    default: return createPrimitive(primitive);
  }
}

/* ------------------------------------------------------------------ */
/* Crisp procedural SVG texture for 2D scene nodes                     */
/* ------------------------------------------------------------------ */

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function makeSprite2dDataUrl(
  className: string,
  glyph: string,
  bgColor: string,
  accent: string,
  shape: string,
): string {
  const safeGlyph = escapeXml(glyph.slice(0, 3));
  const safeLabel = escapeXml(className.length > 18 ? `${className.slice(0, 16)}…` : className);
  let art = '';
  switch (shape) {
    case 'circle':
      art = `<circle cx="128" cy="116" r="68" fill="${bgColor}" stroke="${accent}" stroke-width="6"/>
             <circle cx="128" cy="116" r="46" fill="none" stroke="${accent}" stroke-opacity="0.35" stroke-width="3" stroke-dasharray="8 6"/>`;
      break;
    case 'diamond':
      art = `<polygon points="128,36 212,116 128,196 44,116" fill="${bgColor}" stroke="${accent}" stroke-width="6" stroke-linejoin="round"/>`;
      break;
    case 'poly':
      art = `<polygon points="128,34 214,88 188,186 68,186 42,88" fill="${bgColor}" stroke="${accent}" stroke-width="6" stroke-linejoin="round"/>`;
      break;
    case 'line':
      art = `<rect x="20" y="76" width="216" height="80" rx="14" fill="${bgColor}" fill-opacity="0.45" stroke="${accent}" stroke-width="3" stroke-dasharray="10 6"/>
             <polyline points="38,136 96,94 158,134 218,92" fill="none" stroke="${accent}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
             <circle cx="38" cy="136" r="7" fill="#fff"/><circle cx="96" cy="94" r="7" fill="#fff"/><circle cx="158" cy="134" r="7" fill="#fff"/><circle cx="218" cy="92" r="7" fill="#fff"/>`;
      break;
    case 'tile':
    case 'grid':
      art = `<rect x="24" y="34" width="208" height="164" rx="12" fill="${bgColor}" stroke="${accent}" stroke-width="5"/>
             <path d="M76 34V198M128 34V198M180 34V198M24 88H232M24 142H232" stroke="${accent}" stroke-opacity="0.42" stroke-width="3"/>`;
      break;
    case 'ray':
      art = `<rect x="20" y="76" width="216" height="80" rx="14" fill="${bgColor}" fill-opacity="0.5" stroke="${accent}" stroke-opacity="0.55" stroke-width="3"/>
             <line x1="42" y1="116" x2="198" y2="116" stroke="${accent}" stroke-width="10" stroke-linecap="round"/>
             <polygon points="190,94 224,116 190,138" fill="${accent}"/>`;
      break;
    case 'joint':
      art = `<rect x="34" y="78" width="188" height="76" rx="38" fill="${bgColor}" stroke="${accent}" stroke-width="5"/>
             <circle cx="80" cy="116" r="18" fill="none" stroke="${accent}" stroke-width="5"/>
             <circle cx="176" cy="116" r="18" fill="none" stroke="${accent}" stroke-width="5"/>
             <line x1="98" y1="116" x2="158" y2="116" stroke="${accent}" stroke-width="5" stroke-dasharray="8 6"/>`;
      break;
    case 'bone':
      art = `<path d="M62 116 L194 116" stroke="${accent}" stroke-width="14" stroke-linecap="round"/>
             <circle cx="58" cy="100" r="18" fill="${bgColor}" stroke="${accent}" stroke-width="5"/>
             <circle cx="58" cy="132" r="18" fill="${bgColor}" stroke="${accent}" stroke-width="5"/>
             <circle cx="198" cy="116" r="20" fill="${bgColor}" stroke="${accent}" stroke-width="5"/>`;
      break;
    case 'light':
      art = `<circle cx="128" cy="116" r="76" fill="${accent}" fill-opacity="0.18"/>
             <circle cx="128" cy="116" r="46" fill="${bgColor}" stroke="${accent}" stroke-width="6"/>`;
      break;
    case 'audio':
      art = `<circle cx="128" cy="116" r="64" fill="${bgColor}" stroke="${accent}" stroke-width="5"/>
             <circle cx="128" cy="116" r="44" fill="none" stroke="${accent}" stroke-opacity="0.45" stroke-width="3"/>`;
      break;
    case 'parallax':
      art = `<rect x="20" y="36" width="216" height="160" rx="12" fill="${bgColor}" stroke="${accent}" stroke-width="5"/>
             <polygon points="28,188 86,104 134,154 182,88 228,188" fill="${accent}" fill-opacity="0.32"/>
             <polygon points="28,188 72,140 120,174 176,128 228,188" fill="${accent}" fill-opacity="0.52"/>`;
      break;
    default:
      art = `<rect x="26" y="34" width="204" height="164" rx="18" fill="${bgColor}" stroke="${accent}" stroke-width="6"/>
             <rect x="40" y="48" width="176" height="136" rx="10" fill="none" stroke="${accent}" stroke-opacity="0.28" stroke-width="3" stroke-dasharray="10 6"/>`;
      break;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
    ${art}
    <text x="128" y="130" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="44" font-weight="800" fill="#f8fafc">${safeGlyph}</text>
    <rect x="18" y="206" width="220" height="34" rx="8" fill="#090d16" fill-opacity="0.88" stroke="${accent}" stroke-opacity="0.55" stroke-width="2"/>
    <text x="128" y="229" text-anchor="middle" font-family="ui-monospace, monospace" font-size="16" font-weight="700" fill="#e2e8f0">${safeLabel}</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/* ------------------------------------------------------------------ */
/* UI2D default builder helper                                         */
/* ------------------------------------------------------------------ */

function buildUi2DData(
  proj: Project,
  uiKind: Ui2DKind,
  overrides: Partial<Ui2DData>,
): Ui2DData {
  const presets: Record<Ui2DKind, Ui2DData> = {
    label: { kind: 'label', anchor: 'top_left', offsetX: 32, offsetY: 32, width: 220, height: 36, zIndex: 10, opacity: 1, text: 'Texto', fontSize: 18, fontWeight: 600, textColor: '#f3f5ff', textAlign: 'left', bgColor: 'transparent', borderColor: 'transparent', borderWidth: 0, borderRadius: 0 },
    button: { kind: 'button', anchor: 'top_left', offsetX: 32, offsetY: 84, width: 168, height: 42, zIndex: 10, opacity: 1, text: 'Botão', fontSize: 14, fontWeight: 600, textColor: '#ffffff', textAlign: 'center', bgColor: '#4f46e5', borderColor: '#818cf8', borderWidth: 1, borderRadius: 8 },
    progress_bar: { kind: 'progress_bar', anchor: 'top_left', offsetX: 32, offsetY: 144, width: 240, height: 24, zIndex: 10, opacity: 1, value: 65, min: 0, max: 100, showPercentage: true, fillColor: '#22c55e', bgColor: '#1e2433', borderColor: '#374151', borderWidth: 1, borderRadius: 6, textColor: '#f8fafc', fontSize: 12 },
    texture_rect: { kind: 'texture_rect', anchor: 'top_left', offsetX: 32, offsetY: 188, width: 160, height: 120, zIndex: 5, opacity: 1, textureId: proj.textures[0]?.id ?? null, objectFit: 'contain', bgColor: 'transparent', borderColor: 'transparent', borderWidth: 0, borderRadius: 0 },
    color_rect: { kind: 'color_rect', anchor: 'top_left', offsetX: 32, offsetY: 32, width: 180, height: 100, zIndex: 1, opacity: 0.9, bgColor: '#2563eb', borderColor: 'transparent', borderWidth: 0, borderRadius: 0 },
    panel: { kind: 'panel', anchor: 'center', offsetX: 0, offsetY: 0, width: 320, height: 200, zIndex: 2, opacity: 0.96, bgColor: 'rgba(15, 20, 32, 0.88)', borderColor: 'rgba(148, 163, 184, 0.35)', borderWidth: 1, borderRadius: 12, padding: 14 },
    vbox: { kind: 'vbox', anchor: 'top_left', offsetX: 32, offsetY: 32, width: 240, height: 220, zIndex: 5, opacity: 1, separation: 8, padding: 8, alignItems: 'stretch', justifyContent: 'start', bgColor: 'rgba(99,102,241,0.06)', borderColor: 'rgba(129,140,248,0.35)', borderWidth: 1, borderRadius: 8 },
    hbox: { kind: 'hbox', anchor: 'top_left', offsetX: 32, offsetY: 32, width: 340, height: 72, zIndex: 5, opacity: 1, separation: 8, padding: 8, alignItems: 'center', justifyContent: 'start', bgColor: 'rgba(14,165,233,0.06)', borderColor: 'rgba(56,189,248,0.35)', borderWidth: 1, borderRadius: 8 },
    grid: { kind: 'grid', anchor: 'top_left', offsetX: 32, offsetY: 32, width: 300, height: 200, zIndex: 5, opacity: 1, columns: 2, separation: 8, padding: 8, bgColor: 'rgba(16,185,129,0.06)', borderColor: 'rgba(52,211,153,0.35)', borderWidth: 1, borderRadius: 8 },
    center: { kind: 'center', anchor: 'full_rect', offsetX: 0, offsetY: 0, width: 320, height: 220, zIndex: 4, opacity: 1, padding: 12, bgColor: 'transparent', borderColor: 'rgba(148,163,184,0.28)', borderWidth: 1, borderRadius: 6 },
    margin: { kind: 'margin', anchor: 'full_rect', offsetX: 0, offsetY: 0, width: 320, height: 220, zIndex: 4, opacity: 1, padding: 20, bgColor: 'transparent', borderColor: 'rgba(251,191,36,0.35)', borderWidth: 1, borderRadius: 6 },
    line_edit: { kind: 'line_edit', anchor: 'top_left', offsetX: 32, offsetY: 200, width: 220, height: 38, zIndex: 10, opacity: 1, text: '', placeholder: 'Digite aqui...', fontSize: 13, textColor: '#f1f5f9', bgColor: '#0f172a', borderColor: '#475569', borderWidth: 1, borderRadius: 6, padding: 10 },
    check_box: { kind: 'check_box', anchor: 'top_left', offsetX: 32, offsetY: 252, width: 180, height: 32, zIndex: 10, opacity: 1, text: 'Ativado', checked: false, fontSize: 13, textColor: '#e2e8f0', fillColor: '#6366f1', bgColor: 'transparent', borderColor: 'transparent', borderWidth: 0, borderRadius: 4 },
    slider: { kind: 'slider', anchor: 'top_left', offsetX: 32, offsetY: 296, width: 220, height: 32, zIndex: 10, opacity: 1, value: 50, min: 0, max: 100, fillColor: '#6366f1', bgColor: '#1e293b', borderWidth: 0, borderRadius: 999 },
  };
  return {
    ...presets[uiKind],
    ...overrides,
    kind: uiKind,
  };
}

function buildGodotMeta(def: GodotNodeDef): GodotNodeMeta {
  return {
    id: def.id,
    className: def.className,
    mode: def.mode,
    category: def.category,
    inheritance: [...def.inheritance],
    description: def.description,
    iconKey: def.iconKey,
    iconName: def.iconName,
    domain: def.domain,
    runtimeBehavior: def.runtimeBehavior,
    properties: def.properties ? { ...def.properties } : undefined,
  };
}

function uniqueName(proj: Project, base: string): string {
  const existing = new Set(proj.objects.map((o) => o.name));
  if (!existing.has(base)) return base;
  let i = 2;
  while (existing.has(`${base}${i}`)) i++;
  return `${base}${i}`;
}

function aimRotation(from: Vec3, to: Vec3): Vec3 {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const distXZ = Math.hypot(dx, dz) || 1e-6;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.atan2(dy, distXZ);
  return [pitch, yaw, 0];
}

function createTintedMaterial(proj: Project, name: string, color: string, opts?: { roughness?: number; metallic?: number; wireframe?: boolean }): MaterialData {
  const mat: MaterialData = {
    ...defaultMaterial(name),
    color,
    roughness: opts?.roughness ?? 0.52,
    metallic: opts?.metallic ?? 0.08,
    doubleSided: opts?.wireframe ? true : false,
    transparent: opts?.wireframe ? true : false,
    wireframe: opts?.wireframe ? true : false,
    opacity: opts?.wireframe ? 0.6 : 1,
    flatShading: false,
  };
  proj.materials.push(mat);
  return mat;
}

export function instantiateGodotNodeInProject(
  proj: Project,
  def: GodotNodeDef,
  collectionId: ID,
  options?: { atPosition?: Vec3; parentId?: ID | null },
): SceneObject {
  const name = uniqueName(proj, def.className);
  const parentId = options?.parentId && proj.objects.some((o) => o.id === options.parentId)
    ? options.parentId
    : null;
  const b = def.builder;
  const meta = buildGodotMeta(def);

  let obj: SceneObject;

  if (b.type === 'mesh') {
    const mesh = buildGodotMesh(b.primitive);
    const mat = b.primitive === 'checker_ground'
      ? createCheckerGroundMaterial(proj, `${name} Mat`, CHECKER_GROUND_TILE_REPEAT)
      : createTintedMaterial(proj, `Mat · ${def.className}`, b.color ?? '#cbd5e1', {
          roughness: b.roughness,
          metallic: b.metallic,
          wireframe: b.wireframe,
        });
    const primKey = (['cube', 'plane', 'grid', 'circle', 'cylinder', 'cone', 'sphere', 'icosphere', 'torus', 'capsule'].includes(b.primitive)
      ? b.primitive
      : b.primitive === 'checker_ground'
        ? 'plane'
        : 'custom') as any;
    obj = createMeshObject({ ...mesh, primitive: primKey }, name, collectionId, mat.id);
    if (b.scale) obj.transform.scale = [...b.scale];
    const isFlatGround = b.primitive === 'plane' || b.primitive === 'grid' || b.primitive === 'circle' || b.primitive === 'checker_ground';
    const meshBounds = isFlatGround ? null : computeMeshBounds(mesh);
    const liftY =
      meshBounds &&
      Number.isFinite(meshBounds.min[1]) &&
      meshBounds.max[1] - meshBounds.min[1] > 1e-4 &&
      meshBounds.min[1] < -1e-4
        ? -meshBounds.min[1] * (obj.transform.scale[1] || 1)
        : 0;
    obj.transform.position = options?.atPosition
      ? [options.atPosition[0], options.atPosition[1] + liftY, options.atPosition[2]]
      : [0, liftY, 0];
    if (b.physics) {
      const fittedCol = b.physics.colliderShape
        ? buildFittedColliderForObject(obj, b.physics.colliderShape, proj.objects, {
            isTrigger: Boolean(b.physics.isTrigger),
            enabled: true,
          })
        : undefined;
      obj.physics = {
        enabled: b.physics.enabled,
        bodyType: b.physics.bodyType ?? (b.physics.isStatic ? 'static' : 'dynamic'),
        mass: b.physics.mass ?? (b.physics.isStatic ? 0 : 1),
        gravity: b.physics.gravity ?? false,
        isStatic: b.physics.isStatic ?? false,
        collider: fittedCol,
        colliders: fittedCol ? [fittedCol] : undefined,
      };
    } else {
      const autoPhys = buildAutoPhysicsForObject(obj, proj.objects);
      if (autoPhys) obj.physics = autoPhys;
    }
  } else if (b.type === 'material') {
    const baseStyle = defaultMaterialStyle();
    const mat: MaterialData = {
      ...defaultMaterial(def.aliasLabel ? `${def.className} (${def.aliasLabel})` : def.className),
      color: b.color,
      roughness: b.roughness ?? 0.5,
      metallic: b.metallic ?? 0,
      emissive: b.emissive ?? '#000000',
      emissiveIntensity: b.emissiveIntensity ?? 0,
      opacity: b.opacity ?? 1,
      transparent: b.transparent ?? ((b.opacity ?? 1) < 1 || (b.transmission ?? 0) > 0),
      doubleSided: b.doubleSided ?? false,
      flatShading: b.flatShading ?? false,
      clearcoat: b.clearcoat,
      clearcoatRoughness: b.clearcoatRoughness,
      transmission: b.transmission,
      ior: b.ior,
      thickness: b.thickness,
      sheen: b.sheen,
      sheenColor: b.sheenColor,
      iridescence: b.iridescence,
      envMapIntensity: b.envMapIntensity,
      style: {
        ...baseStyle,
        shaderModel: b.shaderModel ?? baseStyle.shaderModel,
      },
      ...(b.customShader
        ? {
            customShader: {
              enabled: true,
              vertexCode: DEFAULT_CUSTOM_VERTEX_SHADER,
              fragmentCode: DEFAULT_CUSTOM_FRAGMENT_SHADER,
              intensity: 1,
            },
          }
        : {}),
    };
    proj.materials.push(mat);

    const targetMesh = parentId
      ? proj.objects.find((o) => o.id === parentId && o.kind === 'mesh' && o.mesh)
      : undefined;
    if (targetMesh?.mesh) {
      targetMesh.mesh.materialId = mat.id;
      return targetMesh;
    }

    const mesh = buildGodotMesh('sphere');
    obj = createMeshObject({ ...mesh, primitive: 'sphere' }, name, collectionId, mat.id);
    obj.transform.position = options?.atPosition
      ? [options.atPosition[0], options.atPosition[1], options.atPosition[2]]
      : [0, 0, 0];
    const autoPhys = buildAutoPhysicsForObject(obj, proj.objects);
    if (autoPhys) obj.physics = autoPhys;
  } else if (b.type === 'light') {
    obj = baseObject('light', name, collectionId);
    const pos: Vec3 = b.is2d
      ? [options?.atPosition?.[0] ?? 0, options?.atPosition?.[1] ?? 0.5, 1.5]
      : b.lightType === 'directional'
        ? [4.5, 6.5, 4.5]
        : b.lightType === 'spot'
          ? [2.8, 4.2, 2.8]
          : b.lightType === 'area'
            ? [2.6, 2.8, 3.0]
            : b.lightType === 'ambient'
              ? [0, 3.2, 0]
              : [2.2, 3.0, 2.2];
    obj.transform.position = pos;
    if (!b.is2d && (b.lightType === 'directional' || b.lightType === 'spot' || b.lightType === 'area')) {
      obj.transform.rotation = aimRotation(pos, [0, 0.8, 0]);
    }
    obj.light = normalizeLightData({
      type: b.lightType,
      color: b.color ?? '#ffffff',
      intensity: b.intensity ?? 2.0,
      distance: b.distance ?? 15,
      castShadow: b.castShadow ?? false,
    });
  } else if (b.type === 'camera') {
    const isXr = def.className === 'XRCamera3D';
    obj = baseObject('camera', name, collectionId);
    obj.transform.position = b.projection === 'orthographic' && def.mode === '2d'
      ? [0, 0, 10]
      : isXr
        ? [0, 1.65, 3.8]
        : [3.5, 2.2, 4.5];
    obj.camera = resolveCamera({
      projection: b.projection,
      fov: b.fov ?? (isXr ? 90 : 45),
      near: isXr ? 0.05 : 0.1,
      far: isXr ? 1000 : 500,
      orthoSize: b.orthoSize ?? 4,
      dofEnabled: false,
      dofFocus: 5,
      dofAperture: 2.8,
      xrEnabled: isXr,
      ipdMm: 63,
      guides: isXr ? 'center' : 'thirds',
    });
    if (b.makeActive) proj.activeCameraId = obj.id;
  } else if (b.type === 'armature') {
    obj = baseObject('armature', name, collectionId);
    obj.armature = createHumanoidArmature();
    obj.transform.position = [
      options?.atPosition?.[0] ?? 0,
      options?.atPosition?.[1] ?? 0,
      options?.atPosition?.[2] ?? 0,
    ];
  } else if (b.type === 'particles') {
    obj = baseObject('particles', name, collectionId);
    obj.transform.position = [
      options?.atPosition?.[0] ?? 0,
      options?.atPosition?.[1] ?? (def.mode === '2d' ? 0 : 1.2),
      options?.atPosition?.[2] ?? 0,
    ];
    obj.particles = {
      count: b.count ?? 400,
      lifetime: 2.2,
      rate: Math.round((b.count ?? 400) * 0.4),
      speed: b.speed ?? 1.2,
      spread: b.spread ?? 0.6,
      gravity: b.gravity ?? 0.6,
      size: b.size ?? 0.05,
      sizeEnd: 0.01,
      color: b.color ?? '#ffd27a',
      colorEnd: b.colorEnd ?? '#ff5d6c',
      emitter: b.emitter ?? 'sphere',
      radius: 0.28,
      seed: Math.floor(Math.random() * 10000),
    };
  } else if (b.type === 'cloth') {
    obj = baseObject('cloth', name, collectionId);
    obj.transform.position = [
      options?.atPosition?.[0] ?? 0,
      options?.atPosition?.[1] ?? 1.9,
      options?.atPosition?.[2] ?? 0,
    ];
    obj.cloth = {
      cols: 28,
      rows: 22,
      width: b.width ?? 1.6,
      height: b.height ?? 1.4,
      stiffness: 0.8,
      damping: 0.6,
      gravity: 9.8,
      wind: 0.5,
      pinTop: true,
      pinCorners: false,
      thickness: 0.01,
      color: b.color ?? '#d7c9ff',
    };
  } else if (b.type === 'hair') {
    obj = baseObject('hair', name, collectionId);
    obj.transform.position = [
      options?.atPosition?.[0] ?? 0,
      options?.atPosition?.[1] ?? 1.74,
      options?.atPosition?.[2] ?? 0,
    ];
    obj.hair = {
      strands: 420,
      segments: 10,
      length: 0.42,
      radius: 0.13,
      stiffness: 0.7,
      gravity: 0.8,
      wind: 0.6,
      color: b.color ?? '#3b2a21',
      seed: Math.floor(Math.random() * 10000),
    };
  } else if (b.type === 'terrain') {
    obj = baseObject('terrain', name, collectionId);
    obj.terrain = createBlankTerrainData({ width: b.width ?? 24, depth: b.depth ?? 24 });
    obj.transform.position = [
      options?.atPosition?.[0] ?? 0,
      options?.atPosition?.[1] ?? 0,
      options?.atPosition?.[2] ?? 0,
    ];
    obj.physics = {
      enabled: false,
      bodyType: 'static',
      mass: 0,
      gravity: false,
      isStatic: true,
      collider: { shape: 'terrain' },
    };
  } else if (b.type === 'ui2d') {
    obj = baseObject('empty', name, collectionId);
    obj.ui2d = buildUi2DData(proj, b.uiKind, {
      ...(b.text !== undefined ? { text: b.text } : {}),
      ...(b.placeholder !== undefined ? { placeholder: b.placeholder } : {}),
      ...(b.width !== undefined ? { width: b.width } : {}),
      ...(b.height !== undefined ? { height: b.height } : {}),
      ...(b.bgColor !== undefined ? { bgColor: b.bgColor } : {}),
      ...(b.fillColor !== undefined ? { fillColor: b.fillColor } : {}),
      ...(b.borderColor !== undefined ? { borderColor: b.borderColor } : {}),
      ...(b.borderRadius !== undefined ? { borderRadius: b.borderRadius } : {}),
      ...(b.opacity !== undefined ? { opacity: b.opacity } : {}),
      ...(b.value !== undefined ? { value: b.value } : {}),
      ...(b.max !== undefined ? { max: b.max } : {}),
      ...(b.checked !== undefined ? { checked: b.checked } : {}),
      ...(b.columns !== undefined ? { columns: b.columns } : {}),
      ...(b.padding !== undefined ? { padding: b.padding } : {}),
    });
    obj.physics = { enabled: false, mass: 1, gravity: false, isStatic: false };
    obj.parentId = parentId;
    syncUi2DToTransform(obj, proj.objects, getLiveUi2DViewportSize(), false);
  } else if (b.type === 'sprite2d') {
    const texKey = `godot-2d:${def.className}`;
    let existingTex = proj.textures.find((t) => t.name === texKey);
    if (!existingTex) {
      const dataUrl = makeSprite2dDataUrl(def.className, b.glyph, b.color, b.accent, b.shape ?? 'rect');
      existingTex = {
        id: uid('tex_'),
        name: texKey,
        dataUrl,
        width: 256,
        height: 256,
        flipY: true,
      };
      proj.textures.push(existingTex);
    }
    const mat: MaterialData = {
      ...defaultMaterial(`Sprite · ${def.className}`),
      color: '#ffffff',
      roughness: 0.9,
      metallic: 0,
      textureId: existingTex.id,
      textureWrap: 'clamp',
      alphaTest: 0.02,
      transparent: true,
      doubleSided: true,
      flatShading: false,
    };
    proj.materials.push(mat);
    const hw = (b.width ?? 1.5) / 2;
    const hh = (b.height ?? 1.5) / 2;
    const mesh: MeshData = {
      positions: [-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0],
      faces: [[0, 1, 2, 3]],
      uvs: [0, 0, 1, 0, 1, 1, 0, 1],
    };
    obj = createMeshObject({ ...mesh, primitive: 'plane' }, name, collectionId, mat.id);
    obj.isSprite2d = true;
    obj.transform.position = [
      options?.atPosition?.[0] ?? 0,
      options?.atPosition?.[1] ?? 0,
      options?.atPosition?.[2] ?? 0,
    ];
    obj.physics = { enabled: false, mass: 1, gravity: false, isStatic: false };
  } else if (b.type === 'group') {
    obj = baseObject('group', name, collectionId);
    if (options?.atPosition) obj.transform.position = [...options.atPosition];
    if (b.physics) {
      obj.physics = {
        enabled: b.physics.enabled,
        bodyType: b.physics.bodyType,
        mass: b.physics.mass ?? 0,
        gravity: b.physics.gravity ?? false,
        isStatic: b.physics.isStatic ?? false,
        collider: b.physics.colliderShape
          ? { shape: b.physics.colliderShape, isTrigger: Boolean(b.physics.isTrigger), enabled: true }
          : undefined,
      };
    }
  } else {
    obj = baseObject('empty', name, collectionId);
    if (options?.atPosition) obj.transform.position = [...options.atPosition];
    if (b.physics) {
      obj.physics = {
        enabled: b.physics.enabled,
        bodyType: b.physics.bodyType,
        mass: b.physics.mass ?? 0,
        gravity: b.physics.gravity ?? false,
        isStatic: b.physics.isStatic ?? false,
        collider: b.physics.colliderShape
          ? { shape: b.physics.colliderShape, isTrigger: Boolean(b.physics.isTrigger), enabled: true }
          : undefined,
      };
    }
  }

  if ((b.type === 'empty' || b.type === 'group' || b.type === 'mesh') && 'aiEnabled' in b && b.aiEnabled) {
    obj.aiAgent = {
      enabled: true,
      state: 'idle',
      speed: 3.5,
      detectionRadius: 8,
      attackRadius: 1.8,
      stoppingDistance: 1.2,
      targetObjectId: null,
      waypoints: [],
      patrolLoop: true,
      avoidObstacles: true,
    };
  }

  obj.parentId = parentId;
  obj.godotNode = meta;
  obj.tags = Array.from(new Set([...(obj.tags ?? []), def.mode, def.className]));
  proj.objects.push(obj);
  return obj;
}
