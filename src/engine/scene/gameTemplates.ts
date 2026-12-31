import type {
  GameStyleId,
  ID,
  LuauScriptAsset,
  MaterialData,
  Project,
  RenderSettings,
  SceneObject,
  Ui2DAnchorPreset,
  Ui2DData,
  Ui2DKind,
  Vec3,
} from '../../types';
import { baseObject, createEmptyProject, createMeshObject, defaultMaterial, uid } from '../../lib/utils';
import { createPrimitive } from '../geometry/meshData';
import { resolveCamera } from '../camera/cinematic';
import { normalizeLightData } from '../render/lightingUtils';
import { createBlankTerrainData } from '../terrain/TerrainSystem';
import { createHumanoidArmature } from '../rig/humanoid';

export interface GameStyleMeta {
  id: GameStyleId;
  label: string;
  shortDesc: string;
  tag: string;
  accent: string;
}

export const GAME_STYLE_CATALOG: GameStyleMeta[] = [
  { id: 'empty', label: 'Vazio', shortDesc: 'Cena limpa pronta para criar do zero.', tag: 'BASE', accent: '#94a3b8' },
  { id: 'fps', label: 'FPS', shortDesc: 'Arena tática, câmera 1ª pessoa, mira e raycast.', tag: 'AÇÃO', accent: '#ef4444' },
  { id: 'tps', label: 'TPS', shortDesc: 'Terceira pessoa com personagem, IA e cobertura.', tag: 'AÇÃO', accent: '#f97316' },
  { id: 'rpg', label: 'RPG', shortDesc: 'Terreno, ruínas, cristais, NPC e HUD de atributos.', tag: 'AVENTURA', accent: '#a855f7' },
  { id: 'horror', label: 'Horror', shortDesc: 'Corredor escuro, lanterna, névoa densa e entidade.', tag: 'TERROR', accent: '#dc2626' },
  { id: 'battle_royale', label: 'Battle Royale', shortDesc: 'Mapa amplo, loot, coberturas e zona segura dinâmica.', tag: 'ONLINE', accent: '#f59e0b' },
  { id: 'simulator', label: 'Simulador', shortDesc: 'Plataforma física calibrada com objetos dinâmicos.', tag: 'FÍSICA', accent: '#06b6d4' },
  { id: 'open_world', label: 'Mundo Aberto', shortDesc: 'Terreno extenso, água, estrada e ciclo dia/noite.', tag: 'MUNDO', accent: '#10b981' },
  { id: 'survival', label: 'Sobrevivência', shortDesc: 'Fogueira com partículas, abrigo, recursos e fome.', tag: 'SOBREV.', accent: '#84cc16' },
  { id: 'racing', label: 'Corrida', shortDesc: 'Pista com zebras, pórtico e carro dirigível (~4,3 m).', tag: 'VEÍCULO', accent: '#3b82f6' },
  { id: 'multiplayer', label: 'Multiplayer', shortDesc: 'Arena Azul/Vermelho com scripts Server/Client e sala.', tag: 'REDE', accent: '#ec4899' },
];

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function addMat(
  proj: Project,
  name: string,
  color: string,
  opts: Partial<Pick<MaterialData, 'roughness' | 'metallic' | 'emissive' | 'emissiveIntensity' | 'opacity' | 'transparent' | 'doubleSided'>> = {},
): ID {
  const mat: MaterialData = {
    ...defaultMaterial(name),
    color,
    roughness: opts.roughness ?? 0.65,
    metallic: opts.metallic ?? 0.05,
    emissive: opts.emissive ?? '#000000',
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    opacity: opts.opacity ?? 1,
    transparent: opts.transparent ?? false,
    doubleSided: opts.doubleSided ?? false,
  };
  proj.materials.push(mat);
  return mat.id;
}

function addBox(
  proj: Project,
  colId: ID,
  name: string,
  pos: Vec3,
  scale: Vec3,
  matId: ID,
  opts: {
    staticBody?: boolean;
    dynamicMass?: number;
    rot?: Vec3;
    parentId?: ID | null;
    colliderSize?: Vec3;
    tags?: string[];
  } = {},
): SceneObject {
  const obj = createMeshObject({ ...createPrimitive('cube'), primitive: 'cube' }, name, colId, matId);
  obj.transform.position = [...pos];
  obj.transform.scale = [...scale];
  if (opts.rot) obj.transform.rotation = [...opts.rot];
  if (opts.parentId) obj.parentId = opts.parentId;
  if (opts.tags) obj.tags = opts.tags;
  if (opts.staticBody) {
    obj.physics = {
      enabled: true,
      bodyType: 'static',
      mass: 0,
      gravity: false,
      isStatic: true,
      restitution: 0.2,
      friction: 0.75,
      collider: { shape: 'box', size: opts.colliderSize ?? [...scale], enabled: true },
    };
  } else if (opts.dynamicMass !== undefined) {
    obj.physics = {
      enabled: true,
      bodyType: 'dynamic',
      mass: opts.dynamicMass,
      gravity: true,
      isStatic: false,
      restitution: 0.35,
      friction: 0.6,
      collider: { shape: 'box', size: opts.colliderSize ?? [...scale], enabled: true },
    };
  }
  proj.objects.push(obj);
  return obj;
}

function addCyl(
  proj: Project,
  colId: ID,
  name: string,
  pos: Vec3,
  scale: Vec3,
  matId: ID,
  opts: { rot?: Vec3; parentId?: ID | null; staticBody?: boolean; radius?: number; height?: number } = {},
): SceneObject {
  const obj = createMeshObject({ ...createPrimitive('cylinder'), primitive: 'cylinder' }, name, colId, matId);
  obj.transform.position = [...pos];
  obj.transform.scale = [...scale];
  if (opts.rot) obj.transform.rotation = [...opts.rot];
  if (opts.parentId) obj.parentId = opts.parentId;
  if (opts.staticBody) {
    obj.physics = {
      enabled: true,
      bodyType: 'static',
      mass: 0,
      gravity: false,
      isStatic: true,
      collider: { shape: 'cylinder', radius: opts.radius ?? scale[0] * 0.5, height: opts.height ?? scale[1], enabled: true },
    };
  }
  proj.objects.push(obj);
  return obj;
}

function addSphere(
  proj: Project,
  colId: ID,
  name: string,
  pos: Vec3,
  scale: Vec3,
  matId: ID,
  opts: { dynamicMass?: number; parentId?: ID | null } = {},
): SceneObject {
  const obj = createMeshObject({ ...createPrimitive('sphere'), primitive: 'sphere' }, name, colId, matId);
  obj.transform.position = [...pos];
  obj.transform.scale = [...scale];
  if (opts.parentId) obj.parentId = opts.parentId;
  if (opts.dynamicMass !== undefined) {
    obj.physics = {
      enabled: true,
      bodyType: 'dynamic',
      mass: opts.dynamicMass,
      gravity: true,
      isStatic: false,
      restitution: 0.55,
      friction: 0.45,
      collider: { shape: 'sphere', radius: scale[0] * 0.5, enabled: true },
    };
  }
  proj.objects.push(obj);
  return obj;
}

function addCapsule(
  proj: Project,
  colId: ID,
  name: string,
  pos: Vec3,
  matId: ID,
  opts: {
    scale?: Vec3;
    ai?: boolean;
    player?: boolean;
    dynamicMass?: number;
    tags?: string[];
  } = {},
): SceneObject {
  const obj = createMeshObject({ ...createPrimitive('capsule'), primitive: 'capsule' }, name, colId, matId);
  obj.transform.position = [...pos];
  obj.transform.scale = opts.scale ? [...opts.scale] : [0.75, 1.0, 0.75];
  obj.tags = opts.tags ?? [];
  if (opts.player) {
    obj.tags.push('player');
    obj.physics = {
      enabled: true,
      bodyType: 'kinematic',
      mass: 70,
      gravity: true,
      isStatic: false,
      lockRotation: true,
      collider: { shape: 'capsule', radius: 0.38, height: 1.75, enabled: true },
    };
  } else if (opts.dynamicMass !== undefined) {
    obj.physics = {
      enabled: true,
      bodyType: 'dynamic',
      mass: opts.dynamicMass,
      gravity: true,
      isStatic: false,
      lockRotation: true,
      collider: { shape: 'capsule', radius: 0.38, height: 1.75, enabled: true },
    };
  }
  if (opts.ai) {
    obj.tags.push('enemy');
    obj.aiAgent = {
      enabled: true,
      state: 'patrol',
      speed: 2.8,
      detectionRadius: 12,
      attackRadius: 1.8,
      stoppingDistance: 1.4,
      targetObjectId: null,
      waypoints: [
        [pos[0] - 4, pos[1], pos[2]],
        [pos[0] + 4, pos[1], pos[2]],
      ],
      patrolLoop: true,
      avoidObstacles: true,
    };
  }
  proj.objects.push(obj);
  return obj;
}

function addCamera(
  proj: Project,
  colId: ID,
  name: string,
  pos: Vec3,
  rot: Vec3,
  opts: { projection?: 'perspective' | 'orthographic'; fov?: number; near?: number; far?: number; orthoSize?: number; makeActive?: boolean } = {},
): SceneObject {
  const cam = baseObject('camera', name, colId);
  cam.transform.position = [...pos];
  cam.transform.rotation = [...rot];
  cam.camera = resolveCamera({
    projection: opts.projection ?? 'perspective',
    fov: opts.fov ?? 60,
    near: opts.near ?? 0.1,
    far: opts.far ?? 600,
    orthoSize: opts.orthoSize ?? 6,
    dofEnabled: false,
    dofFocus: 8,
    dofAperture: 2.8,
    guides: 'center',
  });
  proj.objects.push(cam);
  if (opts.makeActive !== false) proj.activeCameraId = cam.id;
  return cam;
}

function addLight(
  proj: Project,
  colId: ID,
  name: string,
  type: 'directional' | 'point' | 'spot' | 'ambient',
  pos: Vec3,
  rot: Vec3,
  color: string,
  intensity: number,
  opts: { distance?: number; angle?: number; castShadow?: boolean } = {},
): SceneObject {
  const obj = baseObject('light', name, colId);
  obj.transform.position = [...pos];
  obj.transform.rotation = [...rot];
  obj.light = normalizeLightData({
    type,
    color,
    intensity,
    distance: opts.distance ?? 24,
    angle: opts.angle ?? 0.55,
    castShadow: opts.castShadow ?? type === 'directional',
  });
  proj.objects.push(obj);
  return obj;
}

function addHud(
  proj: Project,
  colId: ID,
  name: string,
  kind: Ui2DKind,
  anchor: Ui2DAnchorPreset,
  offsetX: number,
  offsetY: number,
  width: number,
  height: number,
  extra: Partial<Ui2DData> = {},
): SceneObject {
  const obj = baseObject('empty', name, colId);
  obj.ui2d = {
    kind,
    anchor,
    offsetX,
    offsetY,
    width,
    height,
    zIndex: 10,
    opacity: 1,
    fontSize: 14,
    fontWeight: 600,
    textColor: '#f8fafc',
    bgColor: 'rgba(10,14,24,0.68)',
    borderColor: 'rgba(148,163,184,0.28)',
    borderWidth: 1,
    borderRadius: 6,
    ...extra,
  };
  obj.physics = { enabled: false, mass: 0, gravity: false, isStatic: false };
  proj.objects.push(obj);
  return obj;
}

function addScript(
  proj: Project,
  name: string,
  source: string,
  runContext: LuauScriptAsset['runContext'] = 'client',
  targetObjectId: ID | null = null,
): LuauScriptAsset {
  const script: LuauScriptAsset = {
    id: uid('luau_'),
    name,
    source: source.trim() + '\n',
    enabled: true,
    runContext,
    targetObjectId,
    compileValid: true,
    compileError: null,
  };
  proj.luauScripts = [...(proj.luauScripts ?? []), script];
  return script;
}

function addTerrain(proj: Project, colId: ID, name: string, width: number, depth: number, maxHeight: number, waterLevel = -1): SceneObject {
  const obj = baseObject('terrain', name, colId);
  obj.terrain = createBlankTerrainData({ width, depth, maxHeight, waterLevel });
  obj.physics = {
    enabled: true,
    bodyType: 'static',
    mass: 0,
    gravity: false,
    isStatic: true,
    collider: { shape: 'terrain', enabled: true },
  };
  proj.objects.push(obj);
  return obj;
}

function addTree(proj: Project, colId: ID, name: string, pos: Vec3, trunkMat: ID, leafMat: ID, scale = 1): void {
  const root = baseObject('group', name, colId);
  root.transform.position = [...pos];
  proj.objects.push(root);
  addCyl(proj, colId, `${name}_Tronco`, [0, 1.2 * scale, 0], [0.35 * scale, 2.4 * scale, 0.35 * scale], trunkMat, {
    parentId: root.id,
    staticBody: true,
  });
  const crown = createMeshObject({ ...createPrimitive('cone'), primitive: 'cone' }, `${name}_Copa`, colId, leafMat);
  crown.parentId = root.id;
  crown.transform.position = [0, 3.1 * scale, 0];
  crown.transform.scale = [1.5 * scale, 2.4 * scale, 1.5 * scale];
  proj.objects.push(crown);
}

/* ------------------------------------------------------------------ */
/* Template Builders                                                   */
/* ------------------------------------------------------------------ */

export function createGameProject(
  styleId: GameStyleId,
  name: string,
  render: Partial<RenderSettings> = {},
  engineMode: '2d' | '3d' = '3d',
  opts?: { vcs?: 'git' | 'none'; projectPath?: string },
): Project {
  const proj = createEmptyProject(name, render, engineMode, opts);
  proj.gameStyle = styleId;
  proj.luauScripts = [];
  if (styleId === 'empty' || engineMode === '2d') {
    return proj;
  }

  const colId = proj.collections[0].id;
  proj.environment.groundVisible = false;
  proj.environment.gridVisible = true;

  switch (styleId) {
    case 'fps': {
      proj.environment.background = 'gradient';
      proj.environment.colorA = '#1c2433';
      proj.environment.colorB = '#485970';
      proj.environment.fogEnabled = true;
      proj.environment.fogColor = '#283447';
      proj.environment.fogNear = 24;
      proj.environment.fogFar = 95;
      addLight(proj, colId, 'Sol_Arena', 'directional', [14, 22, 10], [-0.8, 0.6, 0], '#fff4e0', 2.4);
      addLight(proj, colId, 'Ambiente_Arena', 'ambient', [0, 8, 0], [0, 0, 0], '#94a3b8', 0.8);

      const floorMat = addMat(proj, 'Concreto_Piso', '#334155', { roughness: 0.88 });
      const wallMat = addMat(proj, 'Parede_Tatica', '#475569', { roughness: 0.82 });
      const crateMat = addMat(proj, 'Caixa_Cobertura', '#9a6b3e', { roughness: 0.78 });
      const enemyMat = addMat(proj, 'Alvo_Inimigo', '#dc2626', { roughness: 0.45, emissive: '#7f1d1d', emissiveIntensity: 0.25 });

      addBox(proj, colId, 'Piso_Arena', [0, -0.25, 0], [36, 0.5, 36], floorMat, { staticBody: true });
      addBox(proj, colId, 'Muro_Norte', [0, 2, -18], [36, 4, 0.8], wallMat, { staticBody: true });
      addBox(proj, colId, 'Muro_Sul', [0, 2, 18], [36, 4, 0.8], wallMat, { staticBody: true });
      addBox(proj, colId, 'Muro_Oeste', [-18, 2, 0], [0.8, 4, 36], wallMat, { staticBody: true });
      addBox(proj, colId, 'Muro_Leste', [18, 2, 0], [0.8, 4, 36], wallMat, { staticBody: true });
      addBox(proj, colId, 'Cobertura_Centro', [0, 0.8, 0], [5, 1.6, 1.2], crateMat, { staticBody: true });
      addBox(proj, colId, 'Cobertura_Esq', [-6, 0.75, -5], [2.2, 1.5, 2.2], crateMat, { staticBody: true });
      addBox(proj, colId, 'Cobertura_Dir', [6, 0.75, -5], [2.2, 1.5, 2.2], crateMat, { staticBody: true });
      const enemy = addCapsule(proj, colId, 'Inimigo_AI', [0, 1.0, -10], enemyMat, { ai: true });
      const cam = addCamera(proj, colId, 'Camera3D_FPS', [0, 1.7, 10], [0, 0, 0], { fov: 78, near: 0.05, far: 600 });
      addHud(proj, colId, 'HUD_Mira', 'label', 'center', 0, 0, 28, 28, { text: '+', bgColor: 'transparent', borderWidth: 0, fontSize: 22, textAlign: 'center' });
      addHud(proj, colId, 'HUD_Status', 'label', 'top_left', 16, 16, 220, 34, { text: 'FPS · Munição: 30/30 · HP: 100' });
      addHud(proj, colId, 'HUD_HP', 'progress_bar', 'bottom_left', 16, -20, 200, 16, { value: 100, max: 100, fillColor: '#ef4444' });

      addScript(proj, 'FPSController.luau', `
local ammo = 30
local maxAmmo = 30
local moveSpeed = 7.5
local cam = nil
local yaw = 0

function Start()
  cam = game:GetObject("Camera3D_FPS")
  UI:SetText("HUD_Status", "FPS · Munição: " .. ammo .. "/" .. maxAmmo .. " · HP: 100")
end

function Update(dt)
  if not cam then return end
  local moveX = 0
  local moveZ = 0
  if Input:IsKeyDown("KeyW") or Input:IsKeyDown("ArrowUp") then moveZ -= 1 end
  if Input:IsKeyDown("KeyS") or Input:IsKeyDown("ArrowDown") then moveZ += 1 end
  if Input:IsKeyDown("KeyA") or Input:IsKeyDown("ArrowLeft") then moveX -= 1 end
  if Input:IsKeyDown("KeyD") or Input:IsKeyDown("ArrowRight") then moveX += 1 end
  if Input:IsKeyDown("KeyQ") then yaw += 1.8 * dt end
  if Input:IsKeyDown("KeyE") then yaw -= 1.8 * dt end
  local p = cam:GetPosition()
  local fwdX = -math.sin(yaw)
  local fwdZ = -math.cos(yaw)
  local rightX = math.cos(yaw)
  local rightZ = -math.sin(yaw)
  local vx = (rightX * moveX - fwdX * moveZ) * moveSpeed * dt
  local vz = (rightZ * moveX - fwdZ * moveZ) * moveSpeed * dt
  cam:SetPosition(p.x + vx, 1.7, p.z + vz)
  cam:SetRotation(0, yaw, 0)
end

function OnKeyDown(key)
  if key == "Space" and ammo > 0 then
    ammo -= 1
    Camera:Shake(0.16, 0.12)
    UI:SetText("HUD_Status", "FPS · Munição: " .. ammo .. "/" .. maxAmmo .. " · HP: 100")
    local pos = cam and cam:GetPosition() or { x = 0, y = 1.7, z = 10 }
    local hit = Physics:Raycast(pos.x, pos.y, pos.z, -math.sin(yaw), 0, -math.cos(yaw), 80)
    if hit then
      print("Acerto em:", hit.bodyId, "dist:", math.floor(hit.distance * 10) / 10)
    end
  elseif key == "KeyR" then
    ammo = maxAmmo
    UI:SetText("HUD_Status", "FPS · Munição: " .. ammo .. "/" .. maxAmmo .. " · HP: 100")
  end
end
`, 'client', cam.id);
      if (enemy.aiAgent) enemy.aiAgent.targetObjectId = cam.id;
      break;
    }

    case 'tps': {
      proj.environment.background = 'gradient';
      proj.environment.colorA = '#1a273b';
      proj.environment.colorB = '#5b7aa3';
      addLight(proj, colId, 'Sol_TPS', 'directional', [12, 20, 12], [-0.75, 0.65, 0], '#fff7ed', 2.3);
      addLight(proj, colId, 'Preenchimento', 'ambient', [0, 6, 0], [0, 0, 0], '#cbd5e1', 0.75);

      const floorMat = addMat(proj, 'Patio_TPS', '#3f4b5e', { roughness: 0.85 });
      const pillarMat = addMat(proj, 'Pilar_TPS', '#64748b', { roughness: 0.7 });
      const playerMat = addMat(proj, 'Heroi_TPS', '#38bdf8', { roughness: 0.4 });
      const enemyMat = addMat(proj, 'Inimigo_TPS', '#f97316', { roughness: 0.45 });

      addBox(proj, colId, 'Piso_Patio', [0, -0.25, 0], [40, 0.5, 40], floorMat, { staticBody: true });
      addBox(proj, colId, 'Plataforma_Alta', [0, 0.6, -9], [8, 1.2, 6], pillarMat, { staticBody: true });
      addBox(proj, colId, 'Cobertura_L', [-7, 1, -2], [1.4, 2, 5], pillarMat, { staticBody: true });
      addBox(proj, colId, 'Cobertura_R', [7, 1, -2], [1.4, 2, 5], pillarMat, { staticBody: true });

      const player = addCapsule(proj, colId, 'Jogador_TPS', [0, 1.0, 4], playerMat, { player: true });
      const rig = baseObject('armature', 'Esqueleto_Heroi', colId);
      rig.parentId = player.id;
      rig.transform.position = [0, -0.9, 0];
      rig.armature = createHumanoidArmature();
      proj.objects.push(rig);

      const enemy = addCapsule(proj, colId, 'Inimigo_AI', [0, 2.2, -9], enemyMat, { ai: true });
      if (enemy.aiAgent) enemy.aiAgent.targetObjectId = player.id;

      addCamera(proj, colId, 'Camera3D_TPS', [0, 4.0, 11], [-0.28, 0, 0], { fov: 58, near: 0.1, far: 600 });
      addHud(proj, colId, 'HUD_TPS', 'label', 'top_left', 16, 16, 210, 34, { text: 'TPS · WASD mover · HP: 100' });
      addHud(proj, colId, 'HUD_Stamina', 'progress_bar', 'bottom_left', 16, -20, 190, 14, { value: 100, max: 100, fillColor: '#38bdf8' });

      addScript(proj, 'TPSController.luau', `
local speed = 6.5
local player = nil
local cam = nil

function Start()
  player = game:GetObject("Jogador_TPS")
  cam = game:GetObject("Camera3D_TPS")
end

function Update(dt)
  if not player then return end
  local dx = 0
  local dz = 0
  if Input:IsKeyDown("KeyW") or Input:IsKeyDown("ArrowUp") then dz -= 1 end
  if Input:IsKeyDown("KeyS") or Input:IsKeyDown("ArrowDown") then dz += 1 end
  if Input:IsKeyDown("KeyA") or Input:IsKeyDown("ArrowLeft") then dx -= 1 end
  if Input:IsKeyDown("KeyD") or Input:IsKeyDown("ArrowRight") then dx += 1 end
  local p = player:GetPosition()
  player:SetPosition(p.x + dx * speed * dt, p.y, p.z + dz * speed * dt)
  if cam then
    cam:SetPosition(p.x + dx * speed * dt, p.y + 3.0, p.z + dz * speed * dt + 7.0)
    cam:LookAt(p.x, p.y + 0.8, p.z)
  end
end
`, 'client', player.id);
      break;
    }

    case 'rpg': {
      proj.environment.background = 'gradient';
      proj.environment.colorA = '#251e42';
      proj.environment.colorB = '#7c5fa3';
      proj.environment.fogEnabled = true;
      proj.environment.fogColor = '#3f3261';
      proj.environment.fogNear = 18;
      proj.environment.fogFar = 90;
      addLight(proj, colId, 'Sol_RPG', 'directional', [18, 26, 12], [-0.7, 0.7, 0], '#ffedd5', 2.2);
      addLight(proj, colId, 'Brilho_Cristal', 'point', [0, 3.5, -10], [0, 0, 0], '#c084fc', 4.5, { distance: 16 });
      addLight(proj, colId, 'Ambiente_RPG', 'ambient', [0, 8, 0], [0, 0, 0], '#a5b4fc', 0.7);

      addTerrain(proj, colId, 'Terrain3D_Reino', 40, 40, 4.5, -0.5);
      const stoneMat = addMat(proj, 'Pedra_Ruinas', '#6b7280', { roughness: 0.9 });
      const crystalMat = addMat(proj, 'Cristal_Arcano', '#c084fc', { roughness: 0.15, metallic: 0.2, emissive: '#9333ea', emissiveIntensity: 1.4 });
      const heroMat = addMat(proj, 'Aventureiro', '#60a5fa', { roughness: 0.5 });
      const guardMat = addMat(proj, 'Guardiao', '#ef4444', { roughness: 0.5 });

      addCyl(proj, colId, 'Torre_Base', [0, 3.2, -10], [4.2, 6.4, 4.2], stoneMat, { staticBody: true });
      addBox(proj, colId, 'Altar', [0, 0.5, -4], [3.2, 1.0, 2.2], stoneMat, { staticBody: true });
      addSphere(proj, colId, 'Cristal_1', [0, 2.2, -4], [0.7, 1.2, 0.7], crystalMat);
      addSphere(proj, colId, 'Cristal_2', [-6, 1.8, -6], [0.55, 0.95, 0.55], crystalMat);
      addSphere(proj, colId, 'Cristal_3', [6, 1.8, -6], [0.55, 0.95, 0.55], crystalMat);

      const hero = addCapsule(proj, colId, 'Heroi_RPG', [0, 1.1, 6], heroMat, { player: true });
      const guard = addCapsule(proj, colId, 'Guardiao_AI', [5, 1.1, -9], guardMat, { ai: true });
      if (guard.aiAgent) guard.aiAgent.targetObjectId = hero.id;

      addCamera(proj, colId, 'Camera3D_RPG', [0, 6.5, 14], [-0.38, 0, 0], { fov: 54, near: 0.1, far: 800 });
      addHud(proj, colId, 'HUD_RPG', 'label', 'top_left', 16, 16, 250, 34, { text: 'RPG · Nível 1 · Cristais: 0/3' });
      addHud(proj, colId, 'HUD_HP', 'progress_bar', 'bottom_left', 16, -42, 190, 14, { value: 100, max: 100, fillColor: '#22c55e' });
      addHud(proj, colId, 'HUD_MP', 'progress_bar', 'bottom_left', 16, -20, 190, 12, { value: 80, max: 100, fillColor: '#8b5cf6' });

      addScript(proj, 'RPGWorld.luau', `
local crystals = { "Cristal_1", "Cristal_2", "Cristal_3" }

function Start()
  UI:SetText("HUD_RPG", "RPG · Nível 1 · Missão: Encontre os cristais")
end

function Update(dt)
  local t = Time.elapsed
  for i, cname in ipairs(crystals) do
    local c = game:GetObject(cname)
    if c then
      local p = c:GetPosition()
      c:Rotate(0, 1.4 * dt, 0)
      c:SetPosition(p.x, 1.8 + math.sin(t * 2.2 + i) * 0.25, p.z)
    end
  end
end
`, 'client');
      break;
    }

    case 'horror': {
      proj.environment.background = 'solid';
      proj.environment.colorA = '#030408';
      proj.environment.colorB = '#05070d';
      proj.environment.fogEnabled = true;
      proj.environment.fogColor = '#04050a';
      proj.environment.fogNear = 2.5;
      proj.environment.fogFar = 22;
      addLight(proj, colId, 'Emergencia_Vermelha', 'point', [0, 3.3, -12], [0, 0, 0], '#ef4444', 3.2, { distance: 12 });
      addLight(proj, colId, 'Penumbra', 'ambient', [0, 2, 0], [0, 0, 0], '#1e293b', 0.22);

      const floorMat = addMat(proj, 'Piso_Corredor', '#1f2937', { roughness: 0.92 });
      const wallMat = addMat(proj, 'Parede_Escura', '#27272a', { roughness: 0.95 });
      const entityMat = addMat(proj, 'Entidade_Sombra', '#09090b', { roughness: 0.35, emissive: '#991b1b', emissiveIntensity: 0.8 });

      addBox(proj, colId, 'Piso_Corredor', [0, -0.25, 0], [6.5, 0.5, 36], floorMat, { staticBody: true });
      addBox(proj, colId, 'Teto_Corredor', [0, 3.9, 0], [6.5, 0.4, 36], wallMat, { staticBody: true });
      addBox(proj, colId, 'Parede_Esq', [-3.3, 1.85, 0], [0.5, 4, 36], wallMat, { staticBody: true });
      addBox(proj, colId, 'Parede_Dir', [3.3, 1.85, 0], [0.5, 4, 36], wallMat, { staticBody: true });
      addBox(proj, colId, 'Fundo_Corredor', [0, 1.85, -18], [6.8, 4, 0.6], wallMat, { staticBody: true });

      const cam = addCamera(proj, colId, 'Camera3D_Horror', [0, 1.65, 13], [0, 0, 0], { fov: 72, near: 0.05, far: 180 });
      const flashlight = addLight(proj, colId, 'Lanterna_Spot', 'spot', [0.2, -0.15, -0.2], [0, 0, 0], '#fef3c7', 8.5, { distance: 26, angle: 0.48, castShadow: true });
      flashlight.parentId = cam.id;

      const entity = addCapsule(proj, colId, 'Entidade_AI', [0, 1.15, -13], entityMat, { scale: [0.85, 1.35, 0.85], ai: true });
      if (entity.aiAgent) {
        entity.aiAgent.speed = 2.0;
        entity.aiAgent.targetObjectId = cam.id;
      }

      addHud(proj, colId, 'HUD_Horror', 'label', 'top_left', 16, 16, 250, 32, { text: 'HORROR · F: Lanterna · Cuidado...', textColor: '#fca5a5' });

      addScript(proj, 'HorrorDirector.luau', `
local flashlightOn = true
local lightObj = nil
local cam = nil

function Start()
  lightObj = game:GetObject("Lanterna_Spot")
  cam = game:GetObject("Camera3D_Horror")
end

function Update(dt)
  if lightObj and flashlightOn then
    local flicker = math.sin(Time.elapsed * 19.0) * math.sin(Time.elapsed * 7.3)
    local intensity = flicker > 0.78 and 2.5 or 8.5
    lightObj:SetLight({ intensity = intensity })
  end
  if cam then
    local p = cam:GetPosition()
    local dz = 0
    if Input:IsKeyDown("KeyW") or Input:IsKeyDown("ArrowUp") then dz -= 1 end
    if Input:IsKeyDown("KeyS") or Input:IsKeyDown("ArrowDown") then dz += 1 end
    cam:SetPosition(p.x, 1.65 + math.sin(Time.elapsed * 3.5) * 0.03 * math.abs(dz), math.max(-15, math.min(15, p.z + dz * 3.4 * dt)))
  end
end

function OnKeyDown(key)
  if key == "KeyF" and lightObj then
    flashlightOn = not flashlightOn
    lightObj:SetLight({ intensity = flashlightOn and 8.5 or 0 })
  end
end
`, 'client', cam.id);
      break;
    }

    case 'battle_royale': {
      proj.environment.background = 'gradient';
      proj.environment.colorA = '#1e3a5f';
      proj.environment.colorB = '#93c5fd';
      proj.environment.fogEnabled = true;
      proj.environment.fogColor = '#93c5fd';
      proj.environment.fogNear = 40;
      proj.environment.fogFar = 160;
      addLight(proj, colId, 'Sol_BR', 'directional', [25, 36, 18], [-0.85, 0.55, 0], '#fffbeb', 2.5);
      addLight(proj, colId, 'Ceu_BR', 'ambient', [0, 12, 0], [0, 0, 0], '#bae6fd', 0.85);

      addTerrain(proj, colId, 'Terrain3D_Ilha', 52, 52, 3.2, -1);
      const bldMat = addMat(proj, 'Galpao_BR', '#64748b', { roughness: 0.85 });
      const lootMat = addMat(proj, 'Caixa_Loot', '#f59e0b', { roughness: 0.35, emissive: '#b45309', emissiveIntensity: 0.5 });
      const zoneMat = addMat(proj, 'Zona_Segura', '#06b6d4', { roughness: 0.2, opacity: 0.35, transparent: true, doubleSided: true, emissive: '#0891b2', emissiveIntensity: 0.9 });
      const playerMat = addMat(proj, 'Jogador_BR', '#22c55e', { roughness: 0.45 });

      addBox(proj, colId, 'Abrigo_1', [-10, 1.5, -8], [5, 3, 5], bldMat, { staticBody: true });
      addBox(proj, colId, 'Abrigo_2', [10, 1.5, -8], [5, 3, 5], bldMat, { staticBody: true });
      addBox(proj, colId, 'Abrigo_3', [0, 1.5, 10], [6, 3, 3], bldMat, { staticBody: true });
      addBox(proj, colId, 'Loot_1', [-6, 0.6, -4], [0.9, 0.9, 0.9], lootMat, { staticBody: true });
      addBox(proj, colId, 'Loot_2', [6, 0.6, -4], [0.9, 0.9, 0.9], lootMat, { staticBody: true });
      addBox(proj, colId, 'Loot_3', [0, 0.6, 0], [0.9, 0.9, 0.9], lootMat, { staticBody: true });
      addCyl(proj, colId, 'Zona_Segura', [0, 4, 0], [42, 8, 42], zoneMat);

      addCapsule(proj, colId, 'Jogador_BR', [0, 1.1, 16], playerMat, { player: true });
      addCamera(proj, colId, 'Camera3D_BR', [0, 9.5, 28], [-0.36, 0, 0], { fov: 62, near: 0.1, far: 1200 });
      addHud(proj, colId, 'HUD_BR', 'label', 'top_right', -16, 16, 220, 34, { text: 'Vivos: 16 · Zona: 42m' });

      addScript(proj, 'SafeZone.luau', `
local zone = nil
local radius = 42.0

function Start()
  zone = game:GetObject("Zona_Segura")
end

function Update(dt)
  if radius > 12.0 then
    radius -= dt * 0.45
    if zone then
      zone:SetScale(radius, 8, radius)
    end
  end
  UI:SetText("HUD_BR", "Vivos: 16 · Zona: " .. math.floor(radius) .. "m")
  for i = 1, 3 do
    local loot = game:GetObject("Loot_" .. i)
    if loot then
      loot:Rotate(0, 1.5 * dt, 0)
    end
  end
end
`, 'client');
      break;
    }

    case 'simulator': {
      proj.environment.background = 'gradient';
      proj.environment.colorA = '#111827';
      proj.environment.colorB = '#334155';
      addLight(proj, colId, 'Sol_Estudio', 'directional', [10, 18, 12], [-0.7, 0.65, 0], '#f8fafc', 2.2);
      addLight(proj, colId, 'Ambiente_Sim', 'ambient', [0, 8, 0], [0, 0, 0], '#e2e8f0', 0.9);

      const floorMat = addMat(proj, 'Piso_Lab', '#1f2937', { roughness: 0.8 });
      const rampMat = addMat(proj, 'Rampa_Sim', '#0ea5e9', { roughness: 0.45, metallic: 0.1 });
      const boxMat = addMat(proj, 'Bloco_Fisica', '#f59e0b', { roughness: 0.4 });
      const ballMat = addMat(proj, 'Esfera_Fisica', '#10b981', { roughness: 0.25, metallic: 0.35 });

      addBox(proj, colId, 'Base_Laboratorio', [0, -0.25, 0], [28, 0.5, 28], floorMat, { staticBody: true });
      addBox(proj, colId, 'Rampa_Teste', [-4, 1.0, 0], [8, 0.35, 3.6], rampMat, { rot: [0, 0, -0.24], staticBody: true });
      addBox(proj, colId, 'Caixa_Din_1', [2, 1.2, 0], [1, 1, 1], boxMat, { dynamicMass: 5 });
      addBox(proj, colId, 'Caixa_Din_2', [2, 2.5, 0.1], [1, 1, 1], boxMat, { dynamicMass: 5 });
      addSphere(proj, colId, 'Esfera_Din_1', [-6.5, 3.2, 0], [0.9, 0.9, 0.9], ballMat, { dynamicMass: 3 });
      addSphere(proj, colId, 'Esfera_Din_2', [4.5, 4.0, 1.5], [1.1, 1.1, 1.1], ballMat, { dynamicMass: 4 });

      addCamera(proj, colId, 'Camera3D_Sim', [9, 6.5, 13], [-0.36, 0.58, 0], { fov: 50, near: 0.1, far: 600 });
      addHud(proj, colId, 'HUD_Sim', 'label', 'top_left', 16, 16, 260, 34, { text: 'SIMULADOR · Física 9.81 m/s²' });

      addScript(proj, 'SimTelemetry.luau', `
local timer = 0
function Update(dt)
  timer += dt
  if timer > 0.25 then
    timer = 0
    local ball = game:GetObject("Esfera_Din_1")
    if ball then
      local p = ball:GetPosition()
      UI:SetText("HUD_Sim", "SIMULADOR · Y=" .. string.format("%.2f", p.y) .. "m")
    end
  end
end
`, 'client');
      break;
    }

    case 'open_world': {
      proj.environment.background = 'gradient';
      proj.environment.colorA = '#1d4ed8';
      proj.environment.colorB = '#bfdbfe';
      proj.environment.fogEnabled = true;
      proj.environment.fogColor = '#bae6fd';
      proj.environment.fogNear = 50;
      proj.environment.fogFar = 220;
      proj.environment.weather = {
        enabled: true,
        dayNightEnabled: true,
        timeOfDay: 11,
        cycleSpeed: 0.4,
        autoWeather: true,
        currentWeather: 'clear',
        frequency: 'low',
        transitionSpeed: 1,
        cloudsEnabled: true,
        starsEnabled: true,
        particlesEnabled: true,
        lightningEnabled: false,
        windStrength: 0.4,
        nightDarkness: 0.85,
      };
      addLight(proj, colId, 'Sol_Mundo', 'directional', [30, 42, 22], [-0.8, 0.6, 0], '#fff8eb', 2.4);

      addTerrain(proj, colId, 'Terrain3D_Mundo', 60, 60, 6.0, 0.0);
      const roadMat = addMat(proj, 'Estrada', '#334155', { roughness: 0.92 });
      const waterMat = addMat(proj, 'Agua_Lago', '#0284c7', { roughness: 0.08, metallic: 0.2, opacity: 0.82, transparent: true });
      const houseMat = addMat(proj, 'Casa_Vila', '#94a3b8', { roughness: 0.78 });
      const trunkMat = addMat(proj, 'Tronco_Arv', '#5c4033', { roughness: 0.95 });
      const leafMat = addMat(proj, 'Folha_Arv', '#15803d', { roughness: 0.85 });

      addBox(proj, colId, 'Estrada_Central', [0, 0.15, 0], [4.5, 0.2, 56], roadMat, { staticBody: true });
      const lake = createMeshObject({ ...createPrimitive('plane'), primitive: 'plane' }, 'Lago_Mundo', colId, waterMat);
      lake.transform.position = [-14, 0.12, -8];
      lake.transform.scale = [16, 1, 14];
      proj.objects.push(lake);
      addBox(proj, colId, 'Casa_1', [9, 2.0, -6], [5, 4, 6], houseMat, { staticBody: true });
      addBox(proj, colId, 'Casa_2', [10, 2.5, 6], [6, 5, 5], houseMat, { staticBody: true });
      addTree(proj, colId, 'Arvore_1', [-6, 0, 8], trunkMat, leafMat, 1.2);
      addTree(proj, colId, 'Arvore_2', [16, 0, -14], trunkMat, leafMat, 1.0);
      addTree(proj, colId, 'Arvore_3', [-12, 0, 14], trunkMat, leafMat, 1.35);

      addCamera(proj, colId, 'Camera3D_Mundo', [0, 14, 34], [-0.32, 0, 0], { fov: 62, near: 0.15, far: 1500 });
      addHud(proj, colId, 'HUD_Mundo', 'label', 'top_left', 16, 16, 250, 34, { text: 'MUNDO ABERTO · Ciclo Dia/Noite' });

      addScript(proj, 'WorldClock.luau', `
local elapsed = 0
function Update(dt)
  elapsed += dt
  local h = math.floor((11 + elapsed * 0.2) % 24)
  UI:SetText("HUD_Mundo", "MUNDO ABERTO · Hora: " .. h .. "h")
end
`, 'client');
      break;
    }

    case 'survival': {
      proj.environment.background = 'gradient';
      proj.environment.colorA = '#14261c';
      proj.environment.colorB = '#3b5c49';
      proj.environment.fogEnabled = true;
      proj.environment.fogColor = '#21382c';
      proj.environment.fogNear = 16;
      proj.environment.fogFar = 85;
      addLight(proj, colId, 'Sol_Floresta', 'directional', [16, 24, 14], [-0.75, 0.65, 0], '#fef3c7', 1.9);
      addLight(proj, colId, 'Luz_Fogueira', 'point', [0, 1.1, 0], [0, 0, 0], '#fb923c', 5.2, { distance: 18 });
      addLight(proj, colId, 'Ambiente_Surv', 'ambient', [0, 6, 0], [0, 0, 0], '#86efac', 0.45);

      addTerrain(proj, colId, 'Terrain3D_Ilha', 40, 40, 3.5, -0.5);
      const woodMat = addMat(proj, 'Madeira_Abrigo', '#78350f', { roughness: 0.9 });
      const stoneMat = addMat(proj, 'Rocha_Surv', '#64748b', { roughness: 0.92 });
      const leafMat = addMat(proj, 'Pinheiro', '#166534', { roughness: 0.85 });
      const predMat = addMat(proj, 'Predador', '#b91c1c', { roughness: 0.5 });

      addBox(proj, colId, 'Abrigo_Base', [-5, 0.15, -4], [4.5, 0.3, 4], woodMat, { staticBody: true });
      addBox(proj, colId, 'Abrigo_Parede', [-5, 1.3, -5.8], [4.5, 2.2, 0.3], woodMat, { staticBody: true });
      addBox(proj, colId, 'Abrigo_Teto', [-5, 2.6, -4], [5, 0.25, 4.6], woodMat, { rot: [0.18, 0, 0], staticBody: true });
      addCyl(proj, colId, 'Lenha_1', [0, 0.15, 0], [0.22, 1.2, 0.22], woodMat, { rot: [0, 0, Math.PI / 2] });
      addCyl(proj, colId, 'Lenha_2', [0, 0.15, 0], [0.22, 1.2, 0.22], woodMat, { rot: [Math.PI / 2, 0, 0] });

      const fire = baseObject('particles', 'Fogueira_Particulas', colId);
      fire.transform.position = [0, 0.3, 0];
      fire.particles = {
        count: 160, lifetime: 1.4, rate: 65, speed: 1.5, spread: 0.35, gravity: -0.9,
        size: 0.08, sizeEnd: 0.01, color: '#fde047', colorEnd: '#ef4444', emitter: 'disc', radius: 0.35, seed: 7,
      };
      proj.objects.push(fire);

      addSphere(proj, colId, 'Rocha_1', [4.5, 0.5, -2.5], [1.6, 1.1, 1.3], stoneMat);
      addTree(proj, colId, 'Arvore_1', [6, 0, -9], woodMat, leafMat, 1.25);
      addTree(proj, colId, 'Arvore_2', [-10, 0, 4], woodMat, leafMat, 1.1);
      addCapsule(proj, colId, 'Predador_AI', [9, 1.0, -11], predMat, { ai: true });

      addCamera(proj, colId, 'Camera3D_Survival', [0, 2.6, 7.5], [-0.18, 0, 0], { fov: 72, near: 0.05, far: 600 });
      addHud(proj, colId, 'HUD_Surv', 'label', 'top_left', 16, 16, 220, 32, { text: 'SOBREVIVÊNCIA · Dia 1' });
      addHud(proj, colId, 'HUD_Vida', 'progress_bar', 'bottom_left', 16, -42, 180, 13, { value: 100, max: 100, fillColor: '#22c55e' });
      addHud(proj, colId, 'HUD_Fome', 'progress_bar', 'bottom_left', 16, -20, 180, 13, { value: 85, max: 100, fillColor: '#f59e0b' });

      addScript(proj, 'SurvivalLoop.luau', `
local hunger = 85
local fireLight = nil

function Start()
  fireLight = game:GetObject("Luz_Fogueira")
end

function Update(dt)
  hunger = math.max(0, hunger - dt * 0.6)
  UI:SetValue("HUD_Fome", hunger)
  if fireLight then
    fireLight:SetLight({ intensity = 4.6 + math.sin(Time.elapsed * 9.0) * 0.8 })
  end
end
`, 'client');
      break;
    }

    case 'racing': {
      proj.environment.background = 'gradient';
      proj.environment.colorA = '#1d4ed8';
      proj.environment.colorB = '#93c5fd';
      addLight(proj, colId, 'Sol_Pista', 'directional', [22, 34, 16], [-0.8, 0.6, 0], '#fffbeb', 2.4);
      addLight(proj, colId, 'Ceu_Pista', 'ambient', [0, 10, 0], [0, 0, 0], '#dbeafe', 0.85);

      const asphaltMat = addMat(proj, 'Asfalto', '#1e293b', { roughness: 0.88 });
      const curbMat = addMat(proj, 'Zebra_Vermelha', '#dc2626', { roughness: 0.72 });
      const carPaint = addMat(proj, 'Pintura_Carro', '#2563eb', { roughness: 0.25, metallic: 0.65 });
      const glassMat = addMat(proj, 'Vidro_Carro', '#0f172a', { roughness: 0.12, metallic: 0.85 });
      const tireMat = addMat(proj, 'Pneu', '#111827', { roughness: 0.92 });
      const archMat = addMat(proj, 'Portico', '#f8fafc', { roughness: 0.6 });

      addBox(proj, colId, 'Pista_Reta', [0, -0.2, -30], [14, 0.4, 120], asphaltMat, { staticBody: true });
      addBox(proj, colId, 'Barreira_Esq', [-7.4, 0.45, -30], [0.8, 0.9, 120], curbMat, { staticBody: true });
      addBox(proj, colId, 'Barreira_Dir', [7.4, 0.45, -30], [0.8, 0.9, 120], curbMat, { staticBody: true });
      addBox(proj, colId, 'Portico_Esq', [-7.2, 3.0, -8], [0.6, 6, 0.6], archMat, { staticBody: true });
      addBox(proj, colId, 'Portico_Dir', [7.2, 3.0, -8], [0.6, 6, 0.6], archMat, { staticBody: true });
      addBox(proj, colId, 'Portico_Faixa', [0, 5.7, -8], [15.2, 0.9, 0.7], curbMat, { staticBody: true });

      // Realistic ~4.3m car assembly
      const car = baseObject('group', 'Carro_Player', colId);
      car.transform.position = [0, 0.0, 2];
      car.tags = ['player', 'vehicle'];
      proj.objects.push(car);
      addBox(proj, colId, 'Carro_Chassi', [0, 0.62, 0], [1.9, 0.58, 4.3], carPaint, { parentId: car.id });
      addBox(proj, colId, 'Carro_Cabine', [0, 1.12, -0.25], [1.62, 0.52, 2.1], glassMat, { parentId: car.id });
      const wheelOffsets: Vec3[] = [[-0.95, 0.36, 1.35], [0.95, 0.36, 1.35], [-0.95, 0.36, -1.35], [0.95, 0.36, -1.35]];
      wheelOffsets.forEach((wp, i) => {
        addCyl(proj, colId, `Roda_${i + 1}`, wp, [0.72, 0.3, 0.72], tireMat, { rot: [0, 0, Math.PI / 2], parentId: car.id });
      });

      addCamera(proj, colId, 'Camera3D_Chase', [0, 3.4, 9.5], [-0.18, 0, 0], { fov: 68, near: 0.1, far: 900 });
      addHud(proj, colId, 'HUD_Vel', 'label', 'bottom_right', -16, -20, 200, 38, { text: '0 km/h · Volta 1/3', fontSize: 16 });

      addScript(proj, 'RaceCar.luau', `
local speed = 0
local car = nil
local cam = nil

function Start()
  car = game:GetObject("Carro_Player")
  cam = game:GetObject("Camera3D_Chase")
end

function Update(dt)
  if not car then return end
  if Input:IsKeyDown("KeyW") or Input:IsKeyDown("ArrowUp") then
    speed = math.min(42, speed + 18 * dt)
  elseif Input:IsKeyDown("KeyS") or Input:IsKeyDown("ArrowDown") then
    speed = math.max(-10, speed - 22 * dt)
  else
    speed *= math.max(0, 1 - 1.4 * dt)
  end
  local steer = 0
  if Input:IsKeyDown("KeyA") or Input:IsKeyDown("ArrowLeft") then steer -= 1 end
  if Input:IsKeyDown("KeyD") or Input:IsKeyDown("ArrowRight") then steer += 1 end
  local p = car:GetPosition()
  local nextX = math.max(-5.6, math.min(5.6, p.x + steer * (math.abs(speed) * 0.25 + 2.5) * dt))
  local nextZ = p.z - speed * dt
  car:SetPosition(nextX, p.y, nextZ)
  if cam then
    cam:SetPosition(nextX * 0.85, p.y + 3.4, nextZ + 7.5)
    cam:LookAt(nextX, p.y + 0.9, nextZ - 4)
  end
  UI:SetText("HUD_Vel", math.floor(math.abs(speed) * 3.6) .. " km/h · Volta 1/3")
end
`, 'client', car.id);
      break;
    }

    case 'multiplayer': {
      proj.multiplayer = { enabled: true, maxPlayers: 8 };
      proj.environment.background = 'gradient';
      proj.environment.colorA = '#111827';
      proj.environment.colorB = '#312e81';
      addLight(proj, colId, 'Sol_MP', 'directional', [16, 26, 16], [-0.8, 0.55, 0], '#f8fafc', 2.3);
      addLight(proj, colId, 'Ambiente_MP', 'ambient', [0, 8, 0], [0, 0, 0], '#cbd5e1', 0.8);

      const floorMat = addMat(proj, 'Arena_MP', '#1e293b', { roughness: 0.86 });
      const blueMat = addMat(proj, 'Equipe_Azul', '#2563eb', { roughness: 0.35, emissive: '#1d4ed8', emissiveIntensity: 0.35 });
      const redMat = addMat(proj, 'Equipe_Vermelha', '#dc2626', { roughness: 0.35, emissive: '#b91c1c', emissiveIntensity: 0.35 });
      const coverMat = addMat(proj, 'Cobertura_MP', '#64748b', { roughness: 0.78 });

      addBox(proj, colId, 'Piso_Arena_MP', [0, -0.25, 0], [34, 0.5, 24], floorMat, { staticBody: true });
      addBox(proj, colId, 'Cobertura_Central', [0, 1.0, 0], [2.4, 2.0, 6.0], coverMat, { staticBody: true });
      addBox(proj, colId, 'Base_Azul', [-13, 0.1, 0], [4, 0.2, 6], blueMat, { staticBody: true });
      addBox(proj, colId, 'Base_Vermelha', [13, 0.1, 0], [4, 0.2, 6], redMat, { staticBody: true });
      const p1 = addCapsule(proj, colId, 'Jogador_Local', [-10, 1.0, 0], blueMat, { player: true, tags: ['blue'] });
      addCapsule(proj, colId, 'Jogador_Remoto', [10, 1.0, 0], redMat, { tags: ['remote', 'red'] });

      addCamera(proj, colId, 'Camera3D_MP', [0, 12, 22], [-0.48, 0, 0], { fov: 56, near: 0.1, far: 600 });
      addHud(proj, colId, 'HUD_MP', 'label', 'top_wide', 0, 16, 260, 34, {
        text: 'MULTIPLAYER · Azul 0 x 0 Vermelho', textAlign: 'center',
      });

      addScript(proj, 'ServerMatch.luau', `
local blueScore = 0
local redScore = 0

function Start()
  Prism.Remote:OnServerEvent("score:add", function(data)
    if data and data.team == "blue" then
      blueScore += 1
    elseif data and data.team == "red" then
      redScore += 1
    end
    Prism.Remote:FireClient("score:sync", { blue = blueScore, red = redScore })
  end)
end
`, 'server');

      addScript(proj, 'ClientMatch.luau', `
local player = nil
local speed = 6.5

function Start()
  player = game:GetObject("Jogador_Local")
  Prism.Remote:OnClientEvent("score:sync", function(data)
    if data then
      UI:SetText("HUD_MP", "MULTIPLAYER · Azul " .. tostring(data.blue) .. " x " .. tostring(data.red) .. " Vermelho")
    end
  end)
end

function Update(dt)
  if not player then return end
  local dx = 0
  local dz = 0
  if Input:IsKeyDown("KeyW") or Input:IsKeyDown("ArrowUp") then dz -= 1 end
  if Input:IsKeyDown("KeyS") or Input:IsKeyDown("ArrowDown") then dz += 1 end
  if Input:IsKeyDown("KeyA") or Input:IsKeyDown("ArrowLeft") then dx -= 1 end
  if Input:IsKeyDown("KeyD") or Input:IsKeyDown("ArrowRight") then dx += 1 end
  local p = player:GetPosition()
  player:SetPosition(p.x + dx * speed * dt, p.y, p.z + dz * speed * dt)
end

function OnKeyDown(key)
  if key == "Space" then
    Prism.Remote:FireServer("score:add", { team = "blue" })
  end
end
`, 'client', p1.id);
      break;
    }
  }

  return proj;
}
