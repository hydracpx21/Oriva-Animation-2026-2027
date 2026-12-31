import type { LuauScriptRunContext } from '../../types';

export interface LuauCompletionItem {
  label: string;
  insertText: string;
  kind: 'keyword' | 'type' | 'api' | 'method' | 'stdlib' | 'snippet' | 'variable' | 'asset';
  detail: string;
  scope?: string;
}

export const LUAU_KEYWORDS = [
  'local', 'function', 'end', 'if', 'then', 'elseif', 'else',
  'for', 'in', 'do', 'while', 'repeat', 'until', 'return',
  'break', 'continue', 'and', 'or', 'not', 'true', 'false', 'nil',
  'export', 'type', 'typeof', 'self',
] as const;

export const LUAU_TYPES = [
  'number', 'string', 'boolean', 'any', 'nil', 'never', 'unknown', 'thread', 'buffer',
  'Vector2', 'Vector3',
] as const;

export const LUAU_STDLIB = [
  'print', 'warn', 'error', 'assert', 'pcall', 'xpcall', 'pairs', 'ipairs', 'next',
  'select', 'tonumber', 'tostring', 'type', 'typeof', 'setmetatable', 'getmetatable',
  'rawget', 'rawset', 'rawequal', 'unpack', 'math', 'string', 'table', 'task',
  'bit32', 'utf8', 'coroutine', 'vector',
] as const;

export const LUAU_ENGINE_GLOBALS = [
  'script', 'game', 'Prism', 'Vector2', 'Vector3', 'Input', 'Physics',
  'Camera', 'Audio', 'Animation', 'World', 'Time', 'UI',
] as const;

const OBJECT_METHODS: LuauCompletionItem[] = [
  { label: 'GetPosition()', insertText: 'GetPosition()', kind: 'method', scope: 'object', detail: 'Retorna {x, y, z} atual do objeto' },
  { label: 'SetPosition(x, y, z)', insertText: 'SetPosition(0, 0, 0)', kind: 'method', scope: 'object', detail: 'Define a posição mundial 3D do objeto' },
  { label: 'Move(dx, dy, dz)', insertText: 'Move(0, 0, 0)', kind: 'method', scope: 'object', detail: 'Move o objeto relativamente' },
  { label: 'GetPosition2D()', insertText: 'GetPosition2D()', kind: 'method', scope: 'object', detail: 'Retorna {x, y} atual (útil em 2D/UI)' },
  { label: 'SetPosition2D(x, y)', insertText: 'SetPosition2D(0, 0)', kind: 'method', scope: 'object', detail: 'Define posição X e Y preservando Z' },
  { label: 'GetRotation()', insertText: 'GetRotation()', kind: 'method', scope: 'object', detail: 'Retorna rotação {x, y, z} em radianos' },
  { label: 'SetRotation(rx, ry, rz)', insertText: 'SetRotation(0, 0, 0)', kind: 'method', scope: 'object', detail: 'Define a rotação em radianos' },
  { label: 'Rotate(dx, dy, dz)', insertText: 'Rotate(0, 0.05, 0)', kind: 'method', scope: 'object', detail: 'Gira o objeto incrementalmente' },
  { label: 'GetScale()', insertText: 'GetScale()', kind: 'method', scope: 'object', detail: 'Retorna escala {x, y, z}' },
  { label: 'SetScale(sx, sy, sz)', insertText: 'SetScale(1, 1, 1)', kind: 'method', scope: 'object', detail: 'Define a escala do objeto' },
  { label: 'GetForward()', insertText: 'GetForward()', kind: 'method', scope: 'object', detail: 'Retorna vetor frontal normalizado {x, y, z}' },
  { label: 'LookAt(x, y, z)', insertText: 'LookAt(0, 0, 0)', kind: 'method', scope: 'object', detail: 'Orienta o objeto na direção do ponto' },
  { label: 'SetVisible(visible)', insertText: 'SetVisible(true)', kind: 'method', scope: 'object', detail: 'Mostra ou oculta o objeto' },
  { label: 'GetName()', insertText: 'GetName()', kind: 'method', scope: 'object', detail: 'Retorna o nome do objeto na cena' },
  { label: 'GetKind()', insertText: 'GetKind()', kind: 'method', scope: 'object', detail: 'Retorna o tipo do objeto (mesh, light, camera, etc.)' },
  { label: 'GetParent()', insertText: 'GetParent()', kind: 'method', scope: 'object', detail: 'Retorna o handle do objeto pai ou nil' },
  { label: 'GetChildren()', insertText: 'GetChildren()', kind: 'method', scope: 'object', detail: 'Retorna array com os handles dos filhos diretos' },
  { label: 'HasTag(tag)', insertText: 'HasTag("player")', kind: 'method', scope: 'object', detail: 'Verifica se o objeto possui a tag informada' },
  { label: 'Destroy()', insertText: 'Destroy()', kind: 'method', scope: 'object', detail: 'Remove este objeto da cena em tempo real' },
  { label: 'ApplyImpulse(x, y, z)', insertText: 'ApplyImpulse(0, 5, 0)', kind: 'method', scope: 'object', detail: 'Aplica impulso físico ao corpo rígido' },
  { label: 'SetVelocity(vx, vy, vz)', insertText: 'SetVelocity(0, 0, 0)', kind: 'method', scope: 'object', detail: 'Define velocidade linear da física' },
  { label: 'GetVelocity()', insertText: 'GetVelocity()', kind: 'method', scope: 'object', detail: 'Obtém velocidade linear atual' },
  { label: 'MoveAndCollide(dx, dy, dz, slide)', insertText: 'MoveAndCollide(0, 0, 0, true)', kind: 'method', scope: 'object', detail: 'Move com detecção e deslize de colisão' },
  { label: 'IsGrounded()', insertText: 'IsGrounded()', kind: 'method', scope: 'object', detail: 'Retorna true se o corpo está apoiado no chão' },
  { label: 'IsColliding(otherId)', insertText: 'IsColliding()', kind: 'method', scope: 'object', detail: 'Verifica se está colidindo com outro corpo' },
  { label: 'SetPhysics(props)', insertText: 'SetPhysics({ useGravity = true, mass = 1 })', kind: 'method', scope: 'object', detail: 'Ajusta gravidade, massa e estático' },
  { label: 'SetColor(hex)', insertText: 'SetColor("#35d6c8")', kind: 'method', scope: 'object', detail: 'Altera a cor base do material' },
  { label: 'SetMaterial(props)', insertText: 'SetMaterial({ roughness = 0.4, metallic = 0.2 })', kind: 'method', scope: 'object', detail: 'Modifica propriedades PBR do material' },
  { label: 'SetLight(props)', insertText: 'SetLight({ intensity = 2.0, color = "#ffffff" })', kind: 'method', scope: 'object', detail: 'Modifica intensidade e cor de uma luz' },
  { label: 'SetParticles(props)', insertText: 'SetParticles({ active = true, burst = 20 })', kind: 'method', scope: 'object', detail: 'Controla emissor de partículas' },
  { label: 'SetAIState(state)', insertText: 'SetAIState("patrol")', kind: 'method', scope: 'object', detail: 'Altera o estado da IA do NPC' },
  { label: 'GetAIState()', insertText: 'GetAIState()', kind: 'method', scope: 'object', detail: 'Lê o estado atual da IA do NPC' },
  { label: 'SetAITarget(targetId, speed)', insertText: 'SetAITarget(nil, 3.0)', kind: 'method', scope: 'object', detail: 'Define alvo e velocidade da IA' },
  { label: 'SetExpression(expr, weight)', insertText: 'SetExpression("happy", 1.0)', kind: 'method', scope: 'object', detail: 'Define peso de expressão facial' },
  { label: 'PlayAnimation(name, speed, loop)', insertText: 'PlayAnimation("Idle", 1.0, true)', kind: 'method', scope: 'object', detail: 'Reproduz uma ação/animação do projeto' },
  { label: 'SetAnimatorFloat(param, value)', insertText: 'SetAnimatorFloat("Speed", 1.0)', kind: 'method', scope: 'object', detail: '[Mecanim] Define parâmetro float do Animator Controller' },
  { label: 'GetAnimatorFloat(param)', insertText: 'GetAnimatorFloat("Speed")', kind: 'method', scope: 'object', detail: '[Mecanim] Lê parâmetro float do Animator Controller' },
  { label: 'SetAnimatorInt(param, value)', insertText: 'SetAnimatorInt("Combo", 1)', kind: 'method', scope: 'object', detail: '[Mecanim] Define parâmetro inteiro do Animator Controller' },
  { label: 'GetAnimatorInt(param)', insertText: 'GetAnimatorInt("Combo")', kind: 'method', scope: 'object', detail: '[Mecanim] Lê parâmetro inteiro do Animator Controller' },
  { label: 'SetAnimatorBool(param, value)', insertText: 'SetAnimatorBool("Grounded", true)', kind: 'method', scope: 'object', detail: '[Mecanim] Define parâmetro booleano do Animator Controller' },
  { label: 'GetAnimatorBool(param)', insertText: 'GetAnimatorBool("Grounded")', kind: 'method', scope: 'object', detail: '[Mecanim] Lê parâmetro booleano do Animator Controller' },
  { label: 'SetAnimatorTrigger(param)', insertText: 'SetAnimatorTrigger("Jump")', kind: 'method', scope: 'object', detail: '[Mecanim] Dispara um Trigger da máquina de estados' },
  { label: 'ResetAnimatorTrigger(param)', insertText: 'ResetAnimatorTrigger("Jump")', kind: 'method', scope: 'object', detail: '[Mecanim] Reseta um Trigger do Animator' },
  { label: 'GetAnimatorState(layerIdx)', insertText: 'GetAnimatorState(0)', kind: 'method', scope: 'object', detail: '[Mecanim] Retorna o nome do estado ativo da camada' },
  { label: 'SetBoneRotation(boneOrSlot, rx, ry, rz)', insertText: 'SetBoneRotation("rightUpperArm", 0, 0, -0.5)', kind: 'method', scope: 'object', detail: '[Mecanim] Gira um osso individual por ID, nome ou slot Humanoid' },
  { label: 'GetBoneRotation(boneOrSlot)', insertText: 'GetBoneRotation("head")', kind: 'method', scope: 'object', detail: '[Mecanim] Retorna rotação {x, y, z} atual do osso' },
  { label: 'SetBonePosition(boneOrSlot, px, py, pz)', insertText: 'SetBonePosition("hips", 0, 0.05, 0)', kind: 'method', scope: 'object', detail: '[Mecanim] Move um osso individual localmente' },
  { label: 'SetBoneScale(boneOrSlot, sx, sy, sz)', insertText: 'SetBoneScale("head", 1.2, 1.2, 1.2)', kind: 'method', scope: 'object', detail: '[Mecanim] Ajusta escala de um osso individual' },
  { label: 'SetIKTarget(chainName, x, y, z, weight)', insertText: 'SetIKTarget("IK Mão Direita", 0.4, 1.2, 0.3, 1.0)', kind: 'method', scope: 'object', detail: '[Mecanim] Move alvo Two-Bone IK de mão, pé ou cadeia customizada' },
  { label: 'SetIKWeight(chainName, weight)', insertText: 'SetIKWeight("IK Mão Direita", 1.0)', kind: 'method', scope: 'object', detail: '[Mecanim] Ajusta peso (0..1) de uma cadeia IK' },
  { label: 'SetLookAt(x, y, z, weight)', insertText: 'SetLookAt(0, 1.6, 4, 1.0)', kind: 'method', scope: 'object', detail: '[Mecanim] Orienta cabeça e torso do personagem para o ponto alvo' },
  { label: 'SetFingerPose(side, poseTable)', insertText: 'SetFingerPose("right", { thumbCurl = 0.6, indexCurl = 0.9, spread = 0 })', kind: 'method', scope: 'object', detail: '[Mecanim] Controla curvatura e abertura dos dedos ("left"/"right")' },
  { label: 'SetFootGrounding(enabled, weight)', insertText: 'SetFootGrounding(true, 1.0)', kind: 'method', scope: 'object', detail: '[Mecanim] Ativa ou ajusta IK automático de apoio dos pés no solo' },
  { label: 'SetRootMotion(enabled)', insertText: 'SetRootMotion(true)', kind: 'method', scope: 'object', detail: '[Mecanim] Ativa ou desativa extração de Root Motion' },
  { label: 'SetText(text)', insertText: 'SetText("Texto")', kind: 'method', scope: 'object', detail: 'Atualiza texto de controle UI 2D' },
  { label: 'GetText()', insertText: 'GetText()', kind: 'method', scope: 'object', detail: 'Obtém texto de controle UI 2D' },
  { label: 'SetValue(num)', insertText: 'SetValue(50)', kind: 'method', scope: 'object', detail: 'Atualiza valor de ProgressBar/Slider' },
  { label: 'GetValue()', insertText: 'GetValue()', kind: 'method', scope: 'object', detail: 'Lê valor de ProgressBar/Slider' },
  { label: 'SetUIVisible(visible)', insertText: 'SetUIVisible(true)', kind: 'method', scope: 'object', detail: 'Exibe ou oculta este elemento UI 2D' },
  { label: 'SetFOV(fov)', insertText: 'SetFOV(60)', kind: 'method', scope: 'object', detail: 'Define FOV se o objeto for câmera' },
  { label: 'SetActiveCamera()', insertText: 'SetActiveCamera()', kind: 'method', scope: 'object', detail: 'Ativa esta câmera como principal' },
];

const SCOPED_MEMBERS: Record<string, LuauCompletionItem[]> = {
  game: [
    { label: 'GetObject(nameOrId)', insertText: 'GetObject("Nome")', kind: 'method', scope: 'game', detail: 'Busca um objeto na cena por ID ou nome' },
    { label: 'GetObjects()', insertText: 'GetObjects()', kind: 'method', scope: 'game', detail: 'Retorna array com todos os objetos da cena' },
    { label: 'GetObjectCount()', insertText: 'GetObjectCount()', kind: 'method', scope: 'game', detail: 'Retorna a quantidade de objetos na cena' },
    { label: 'FindObjectByTag(tag)', insertText: 'FindObjectByTag("player")', kind: 'method', scope: 'game', detail: 'Encontra o primeiro objeto com a tag' },
    { label: 'GetObjectsByTag(tag)', insertText: 'GetObjectsByTag("enemy")', kind: 'method', scope: 'game', detail: 'Retorna array de objetos com a tag' },
    { label: 'GetEngineMode()', insertText: 'GetEngineMode()', kind: 'method', scope: 'game', detail: 'Retorna "2d" ou "3d"' },
    { label: 'GetPlayer()', insertText: 'GetPlayer()', kind: 'method', scope: 'game', detail: 'Retorna o handle do Player principal' },
    { label: 'Spawn(templateId, x, y, z)', insertText: 'Spawn("Template", 0, 1, 0)', kind: 'method', scope: 'game', detail: 'Instancia uma cópia de um objeto' },
    { label: 'Destroy(idOrName)', insertText: 'Destroy(id)', kind: 'method', scope: 'game', detail: 'Remove um objeto da cena em tempo real' },
    { label: 'EmitEvent(name, payload)', insertText: 'EmitEvent("evento", nil)', kind: 'method', scope: 'game', detail: 'Emite evento customizado na EventBus' },
    { label: 'OnEvent(name, fn)', insertText: 'OnEvent("evento", function(payload)\n\t\nend)', kind: 'method', scope: 'game', detail: 'Escuta evento customizado da Engine' },
  ],
  Input: [
    { label: 'IsKeyDown(key)', insertText: 'IsKeyDown("KeyW")', kind: 'method', scope: 'Input', detail: 'Verifica se uma tecla está pressionada' },
    { label: 'IsActionPressed(action)', insertText: 'IsActionPressed("jump")', kind: 'method', scope: 'Input', detail: 'Consulta ação do Input Map (teclado/mouse/controle)' },
    { label: 'GetActionStrength(action)', insertText: 'GetActionStrength("move_forward")', kind: 'method', scope: 'Input', detail: 'Retorna intensidade analógica (0 a 1)' },
    { label: 'GetAxis(negAction, posAction)', insertText: 'GetAxis("move_left", "move_right")', kind: 'method', scope: 'Input', detail: 'Retorna eixo entre -1 e 1' },
    { label: 'GetVector(negX, posX, negY, posY)', insertText: 'GetVector("move_left", "move_right", "move_backward", "move_forward")', kind: 'method', scope: 'Input', detail: 'Retorna vetor 2D normalizado {x, y}' },
    { label: 'GetMouseDelta()', insertText: 'GetMouseDelta()', kind: 'method', scope: 'Input', detail: 'Retorna deslocamento do mouse {x, y}' },
    { label: 'GetGamepadVector(deadzone)', insertText: 'GetGamepadVector(0.15)', kind: 'method', scope: 'Input', detail: 'Retorna analógico direito {x, y} do controle' },
    { label: 'GetMobileVector()', insertText: 'GetMobileVector()', kind: 'method', scope: 'Input', detail: 'Retorna {x, y, vertical} do joystick touch' },
  ],
  Physics: [
    { label: 'Raycast(ox, oy, oz, dx, dy, dz, maxDist, excludeId)', insertText: 'Physics:Raycast(0, 2, 0, 0, -1, 0, 50)', kind: 'method', scope: 'Physics', detail: 'Executa raycast físico no mundo' },
    { label: 'GetTerrainHeight(x, z)', insertText: 'GetTerrainHeight(0, 0)', kind: 'method', scope: 'Physics', detail: 'Retorna altura do terreno em (x, z)' },
  ],
  Camera: [
    { label: 'GetActive()', insertText: 'GetActive()', kind: 'method', scope: 'Camera', detail: 'Retorna o ID da câmera ativa' },
    { label: 'SetActive(idOrName)', insertText: 'SetActive("Camera")', kind: 'method', scope: 'Camera', detail: 'Troca a câmera ativa pelo ID ou nome' },
    { label: 'SetFOV(idOrName, fov)', insertText: 'SetFOV("Camera", 60)', kind: 'method', scope: 'Camera', detail: 'Define o campo de visão (FOV) da câmera' },
    { label: 'Shake(intensity, duration)', insertText: 'Shake(0.35, 0.25)', kind: 'method', scope: 'Camera', detail: 'Aplica tremor cinematográfico na câmera' },
  ],
  Audio: [
    { label: 'Play(clipId, volume, loop)', insertText: 'Play("Som", 1.0, false)', kind: 'method', scope: 'Audio', detail: 'Reproduz um clipe de áudio do projeto' },
    { label: 'Stop(clipId)', insertText: 'Stop("Som")', kind: 'method', scope: 'Audio', detail: 'Interrompe um clipe de áudio' },
    { label: 'SetMasterVolume(volume)', insertText: 'SetMasterVolume(1.0)', kind: 'method', scope: 'Audio', detail: 'Ajusta volume mestre (0 a 2)' },
  ],
  Animation: [
    { label: 'Play(actionName, speed, loop)', insertText: 'Play("Idle", 1.0, true)', kind: 'method', scope: 'Animation', detail: 'Reproduz uma animação por nome ou ID' },
    { label: 'Stop()', insertText: 'Stop()', kind: 'method', scope: 'Animation', detail: 'Interrompe o override de animação atual' },
    { label: 'SetFrame(actionName, frame)', insertText: 'SetFrame("Idle", 0)', kind: 'method', scope: 'Animation', detail: 'Posiciona a animação em um frame específico' },
    { label: 'GetFrame()', insertText: 'GetFrame()', kind: 'method', scope: 'Animation', detail: 'Retorna o frame atual da timeline' },
    { label: 'SetFloat(targetId, param, value)', insertText: 'SetFloat("Esqueleto", "Speed", 2.0)', kind: 'method', scope: 'Animation', detail: '[Mecanim] Define parâmetro float do Animator' },
    { label: 'SetBool(targetId, param, value)', insertText: 'SetBool("Esqueleto", "Grounded", true)', kind: 'method', scope: 'Animation', detail: '[Mecanim] Define parâmetro bool do Animator' },
    { label: 'SetTrigger(targetId, param)', insertText: 'SetTrigger("Esqueleto", "Jump")', kind: 'method', scope: 'Animation', detail: '[Mecanim] Dispara trigger do Animator' },
    { label: 'ResetTrigger(targetId, param)', insertText: 'ResetTrigger("Esqueleto", "Jump")', kind: 'method', scope: 'Animation', detail: '[Mecanim] Reseta trigger do Animator' },
    { label: 'GetState(targetId, layerIdx)', insertText: 'GetState("Esqueleto", 0)', kind: 'method', scope: 'Animation', detail: '[Mecanim] Retorna estado ativo do Animator' },
    { label: 'SetBoneRotation(targetId, bone, rx, ry, rz)', insertText: 'SetBoneRotation("Esqueleto", "head", 0, 0.3, 0)', kind: 'method', scope: 'Animation', detail: '[Mecanim] Gira osso individual por ID ou slot Humanoid' },
    { label: 'SetIKTarget(targetId, chain, x, y, z, weight)', insertText: 'SetIKTarget("Esqueleto", "IK Mão Direita", 0.5, 1.3, 0.4, 1)', kind: 'method', scope: 'Animation', detail: '[Mecanim] Define alvo Two-Bone IK de membro' },
    { label: 'SetLookAt(targetId, x, y, z, weight)', insertText: 'SetLookAt("Esqueleto", 0, 1.6, 5, 1)', kind: 'method', scope: 'Animation', detail: '[Mecanim] Orienta LookAt IK da cabeça/tronco' },
  ],
  World: [
    { label: 'SetFog(enabled, color, density)', insertText: 'SetFog(true, "#101622", 0.02)', kind: 'method', scope: 'World', detail: 'Configura neblina atmosférica' },
    { label: 'SetBloom(enabled, strength, threshold)', insertText: 'SetBloom(true, 0.5, 0.85)', kind: 'method', scope: 'World', detail: 'Configura pós-processamento Bloom' },
    { label: 'SetExposure(value)', insertText: 'SetExposure(1.0)', kind: 'method', scope: 'World', detail: 'Ajusta exposição da câmera' },
  ],
  UI: [
    { label: 'SetText(idOrName, text)', insertText: 'SetText("Texto", "Olá")', kind: 'method', scope: 'UI', detail: 'Atualiza o texto de um controle UI 2D' },
    { label: 'GetText(idOrName)', insertText: 'GetText("Texto")', kind: 'method', scope: 'UI', detail: 'Obtém o texto atual de um controle UI 2D' },
    { label: 'SetValue(idOrName, value)', insertText: 'SetValue("BarraVida", 80)', kind: 'method', scope: 'UI', detail: 'Atualiza valor numérico de UI 2D' },
    { label: 'GetValue(idOrName)', insertText: 'GetValue("BarraVida")', kind: 'method', scope: 'UI', detail: 'Lê valor numérico de UI 2D' },
    { label: 'SetVisible(idOrName, visible)', insertText: 'SetVisible("HUD", true)', kind: 'method', scope: 'UI', detail: 'Exibe ou oculta elemento UI 2D' },
  ],
  'Prism.Remote': [
    { label: 'FireServer(eventName, payload)', insertText: 'FireServer("evento", {})', kind: 'method', scope: 'Prism.Remote', detail: '[Client] Envia mensagem isolada ao servidor' },
    { label: 'OnServerEvent(eventName, fn)', insertText: 'OnServerEvent("evento", function(payload)\n\t\nend)', kind: 'method', scope: 'Prism.Remote', detail: '[Server] Recebe evento vindo do cliente' },
    { label: 'FireClient(eventName, payload)', insertText: 'FireClient("evento", {})', kind: 'method', scope: 'Prism.Remote', detail: '[Server] Envia mensagem isolada ao cliente' },
    { label: 'OnClientEvent(eventName, fn)', insertText: 'OnClientEvent("evento", function(payload)\n\t\nend)', kind: 'method', scope: 'Prism.Remote', detail: '[Client] Recebe evento vindo do servidor' },
  ],
  Prism: [
    { label: 'Remote', insertText: 'Remote', kind: 'api', scope: 'Prism', detail: 'Canal cliente-servidor (FireServer/OnServerEvent/FireClient/OnClientEvent)' },
    { label: 'RunContext', insertText: 'RunContext', kind: 'api', scope: 'Prism', detail: 'Contexto atual: "client", "server" ou "shared"' },
  ],
  Vector3: [
    { label: 'new(x, y, z)', insertText: 'new(0, 0, 0)', kind: 'method', scope: 'Vector3', detail: 'Cria vetor 3D com magnitude, normalized, distance, dot, cross e lerp' },
  ],
  Vector2: [
    { label: 'new(x, y)', insertText: 'new(0, 0)', kind: 'method', scope: 'Vector2', detail: 'Cria vetor 2D com magnitude, normalized, distance, dot e lerp' },
  ],
  Time: [
    { label: 'deltaTime', insertText: 'deltaTime', kind: 'api', scope: 'Time', detail: 'Tempo decorrido no último frame (segundos)' },
    { label: 'elapsed', insertText: 'elapsed', kind: 'api', scope: 'Time', detail: 'Tempo total de execução (segundos)' },
    { label: 'frame', insertText: 'frame', kind: 'api', scope: 'Time', detail: 'Número do frame atual' },
  ],
  task: [
    { label: 'delay(seconds, fn)', insertText: 'delay(1.0, function()\n\t\nend)', kind: 'stdlib', scope: 'task', detail: 'Agenda função após N segundos (retorna handle cancelável)' },
  ],
  script: [
    { label: 'id', insertText: 'id', kind: 'api', scope: 'script', detail: 'ID único do script' },
    { label: 'name', insertText: 'name', kind: 'api', scope: 'script', detail: 'Nome do arquivo do script' },
    { label: 'runContext', insertText: 'runContext', kind: 'api', scope: 'script', detail: '"client", "server" ou "shared"' },
    { label: 'objectId', insertText: 'objectId', kind: 'api', scope: 'script', detail: 'ID do objeto dono ou nil' },
    { label: 'object', insertText: 'object', kind: 'api', scope: 'script', detail: 'Handle do objeto dono (Move, Rotate, SetColor, etc.)' },
  ],
};

// Fix Physics:Raycast insertText so scoped insertion doesn't duplicate "Physics:"
SCOPED_MEMBERS.Physics[0] = {
  label: 'Raycast(ox, oy, oz, dx, dy, dz, maxDist, excludeId)',
  insertText: 'Raycast(0, 2, 0, 0, -1, 0, 50)',
  kind: 'method',
  scope: 'Physics',
  detail: 'Executa raycast físico no mundo',
};

export const LUAU_COMPLETIONS: LuauCompletionItem[] = [
  // Lifecycle hooks
  { label: 'function Start()', insertText: 'function Start()\n\t\nend', kind: 'snippet', detail: 'Executado uma vez quando o Play inicia' },
  { label: 'function Update(dt: number)', insertText: 'function Update(dt: number)\n\t\nend', kind: 'snippet', detail: 'Executado a cada frame com delta time' },
  { label: 'function FixedUpdate(fixedDt: number)', insertText: 'function FixedUpdate(fixedDt: number)\n\t\nend', kind: 'snippet', detail: 'Executado em taxa fixa de 60 Hz' },
  { label: 'function OnCollision(otherId, impulse)', insertText: 'function OnCollision(otherId: string, impulse: number)\n\t\nend', kind: 'snippet', detail: 'Disparado quando ocorre colisão física' },
  { label: 'function OnTrigger(otherId, state)', insertText: 'function OnTrigger(otherId: string, state: string)\n\t\nend', kind: 'snippet', detail: 'Disparado ao entrar/sair de um trigger' },
  { label: 'function OnKeyDown(key: string)', insertText: 'function OnKeyDown(key: string)\n\t\nend', kind: 'snippet', detail: 'Disparado ao pressionar qualquer tecla' },
  { label: 'function OnKeyUp(key: string)', insertText: 'function OnKeyUp(key: string)\n\t\nend', kind: 'snippet', detail: 'Disparado ao soltar qualquer tecla' },
  { label: 'function OnActionPressed(action: string)', insertText: 'function OnActionPressed(action: string)\n\t\nend', kind: 'snippet', detail: 'Disparado ao acionar uma entrada do Input Map' },
  { label: 'function OnDestroy()', insertText: 'function OnDestroy()\n\t\nend', kind: 'snippet', detail: 'Executado ao encerrar ou recarregar o script' },
  // Core globals
  { label: 'script', insertText: 'script', kind: 'api', detail: 'Metadados e objeto dono (script.object)' },
  { label: 'script.object', insertText: 'script.object', kind: 'api', detail: 'Handle do objeto anexado' },
  { label: 'game', insertText: 'game', kind: 'api', detail: 'API principal da cena' },
  { label: 'Prism', insertText: 'Prism', kind: 'api', detail: 'Namespace da PRISM ENGINE (Prism.Remote)' },
  { label: 'Prism.Remote', insertText: 'Prism.Remote', kind: 'api', detail: 'Comunicação isolada cliente-servidor' },
  { label: 'Vector2', insertText: 'Vector2', kind: 'api', detail: 'Construtor Vector2.new(x, y)' },
  { label: 'Vector3', insertText: 'Vector3', kind: 'api', detail: 'Construtor Vector3.new(x, y, z)' },
  { label: 'Input', insertText: 'Input', kind: 'api', detail: 'Teclado, mouse, gamepad, joystick touch e Input Map' },
  { label: 'Physics', insertText: 'Physics', kind: 'api', detail: 'Raycast e consulta de terreno' },
  { label: 'Camera', insertText: 'Camera', kind: 'api', detail: 'Câmera ativa, FOV e shake' },
  { label: 'Audio', insertText: 'Audio', kind: 'api', detail: 'Reprodução e volume de áudio' },
  { label: 'Animation', insertText: 'Animation', kind: 'api', detail: 'Controle de ações e frames de animação' },
  { label: 'World', insertText: 'World', kind: 'api', detail: 'Neblina, Bloom e exposição da cena' },
  { label: 'UI', insertText: 'UI', kind: 'api', detail: 'Textos, valores e visibilidade de UI 2D' },
  { label: 'Time', insertText: 'Time', kind: 'api', detail: 'deltaTime, elapsed e frame' },
  { label: 'task.delay', insertText: 'task.delay(1.0, function()\n\t\nend)', kind: 'stdlib', detail: 'Agenda função após N segundos' },
  // Object methods
  ...OBJECT_METHODS.map((m) => ({ ...m, label: `:${m.label}`, insertText: `:${m.insertText}` })),
  // Stdlib + keywords + types
  ...LUAU_STDLIB.map((s) => ({ label: s, insertText: s, kind: 'stdlib' as const, detail: 'Biblioteca padrão Luau' })),
  ...LUAU_KEYWORDS.map((k) => ({ label: k, insertText: k, kind: 'keyword' as const, detail: 'Palavra-chave Luau' })),
  ...LUAU_TYPES.map((t) => ({ label: t, insertText: t, kind: 'type' as const, detail: 'Tipo Luau' })),
];

export interface LuauCompletionContext {
  runContext?: LuauScriptRunContext;
  objectNames?: string[];
  inputActions?: string[];
  animationNames?: string[];
  audioClipNames?: string[];
}

function collectDeclaredIdentifiers(source: string): string[] {
  const names = new Set<string>();
  const re = /\b(?:local\s+function|function|local)\s+([a-zA-Z_][a-zA-Z0-9_]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    if (m[1] && m[1].length >= 2) names.add(m[1]);
  }
  return Array.from(names).slice(0, 60);
}

/**
 * Computes context-aware Luau autocomplete suggestions strictly from real implemented APIs
 * and live project assets (objects, Input Map actions, animations, audio clips, local variables).
 */
export function getContextualCompletions(
  source: string,
  caret: number,
  ctx: LuauCompletionContext = {},
): { items: LuauCompletionItem[]; replaceStart: number } {
  const before = source.slice(0, caret);

  // 1. Inside string literal argument of known API calls
  const callStrMatch = before.match(
    /(GetObject|SetActive|SetFOV|Play|Stop|IsActionPressed|GetActionStrength|GetAxis|GetVector|PlayAnimation|SetText|GetText|SetValue|GetValue|SetVisible)\s*\([^)]*["']([^"']*)$/,
  );
  if (callStrMatch) {
    const fnName = callStrMatch[1];
    const query = callStrMatch[2].toLowerCase();
    let pool: string[] = [];
    let detail = 'Recurso do projeto';
    if (['IsActionPressed', 'GetActionStrength', 'GetAxis', 'GetVector'].includes(fnName)) {
      pool = ctx.inputActions ?? [];
      detail = 'Ação do Input Map';
    } else if (fnName === 'PlayAnimation' || (fnName === 'Play' && /\bAnimation\s*[:.]\s*Play/.test(before.slice(Math.max(0, before.length - 64))))) {
      pool = ctx.animationNames ?? [];
      detail = 'Clipe de animação do projeto';
    } else if ((fnName === 'Play' || fnName === 'Stop') && /\bAudio\s*[:.]\s*(?:Play|Stop)/.test(before.slice(Math.max(0, before.length - 64)))) {
      pool = ctx.audioClipNames ?? [];
      detail = 'Clipe de áudio do projeto';
    } else {
      pool = ctx.objectNames ?? [];
      detail = 'Objeto da cena';
    }
    const items = pool
      .filter((n) => !query || n.toLowerCase().includes(query))
      .slice(0, 12)
      .map((n) => ({ label: n, insertText: n, kind: 'asset' as const, detail }));
    if (items.length > 0) {
      return { items, replaceStart: caret - callStrMatch[2].length };
    }
  }

  // 2. Member access after `.` or `:` (e.g. `game:`, `Input:`, `Prism.Remote.`, `obj:`)
  const memberMatch = before.match(/([a-zA-Z_][a-zA-Z0-9_.]*)([.:])([a-zA-Z0-9_]*)$/);
  if (memberMatch) {
    const receiver = memberMatch[1];
    const partial = memberMatch[3].toLowerCase();
    const replaceStart = caret - memberMatch[3].length;
    const directScope = SCOPED_MEMBERS[receiver];
    if (directScope) {
      const items = directScope
        .filter((it) => {
          if (ctx.runContext === 'client' && (it.label.startsWith('OnServerEvent') || it.label.startsWith('FireClient'))) {
            return false;
          }
          if (ctx.runContext === 'server' && (it.label.startsWith('OnClientEvent') || it.label.startsWith('FireServer'))) {
            return false;
          }
          return !partial || it.label.toLowerCase().includes(partial) || it.insertText.toLowerCase().startsWith(partial);
        })
        .slice(0, 14);
      return { items, replaceStart };
    }
    if (memberMatch[2] === ':') {
      const items = OBJECT_METHODS
        .filter((it) => !partial || it.label.toLowerCase().includes(partial))
        .slice(0, 14);
      return { items, replaceStart };
    }
  }

  // 3. General identifier / snippet prefix
  let start = caret;
  while (start > 0 && /[a-zA-Z0-9_.]/.test(before[start - 1])) start--;
  const prefix = before.slice(start);
  const q = prefix.toLowerCase();

  const localItems: LuauCompletionItem[] = collectDeclaredIdentifiers(source).map((name) => ({
    label: name,
    insertText: name,
    kind: 'variable',
    detail: 'Identificador declarado neste script',
  }));

  const merged = [...localItems, ...LUAU_COMPLETIONS];
  const seen = new Set<string>();
  const filtered: LuauCompletionItem[] = [];
  for (const item of merged) {
    if (seen.has(item.label)) continue;
    seen.add(item.label);
    if (!q) {
      filtered.push(item);
    } else {
      const lbl = item.label.toLowerCase();
      const ins = item.insertText.toLowerCase();
      if (lbl.startsWith(q) || ins.startsWith(q) || lbl.includes(q)) {
        filtered.push(item);
      }
    }
    if (filtered.length >= 14) break;
  }

  return { items: filtered, replaceStart: start };
}

export interface LuauToken {
  type: 'plain' | 'keyword' | 'type' | 'string' | 'number' | 'comment' | 'global' | 'call' | 'punct';
  text: string;
}

const KW_SET = new Set<string>(LUAU_KEYWORDS);
const TYPE_SET = new Set<string>(LUAU_TYPES);
const GLOBAL_SET = new Set<string>([...LUAU_ENGINE_GLOBALS, ...LUAU_STDLIB]);

interface LongBracketState {
  kind: 'comment' | 'string';
  equalsCount: number;
}

function matchLongBracketOpen(line: string, idx: number): number | null {
  if (line[idx] !== '[') return null;
  let eq = 0;
  let j = idx + 1;
  while (j < line.length && line[j] === '=') {
    eq++;
    j++;
  }
  if (line[j] === '[') return eq;
  return null;
}

function findLongBracketClose(line: string, fromIdx: number, equalsCount: number): number {
  const closeSeq = ']' + '='.repeat(equalsCount) + ']';
  const pos = line.indexOf(closeSeq, fromIdx);
  return pos === -1 ? -1 : pos + closeSeq.length;
}

function tokenizeLineWithState(
  line: string,
  state: LongBracketState | null,
): { tokens: LuauToken[]; nextState: LongBracketState | null } {
  const out: LuauToken[] = [];
  let i = 0;
  const n = line.length;

  if (state) {
    const closeAt = findLongBracketClose(line, 0, state.equalsCount);
    if (closeAt === -1) {
      if (line.length > 0) out.push({ type: state.kind, text: line });
      return { tokens: out, nextState: state };
    }
    out.push({ type: state.kind, text: line.slice(0, closeAt) });
    i = closeAt;
    state = null;
  }

  while (i < n) {
    const ch = line[i];

    // Comment (-- or --[[ ... ]])
    if (ch === '-' && line[i + 1] === '-') {
      const eq = matchLongBracketOpen(line, i + 2);
      if (eq !== null) {
        const openEnd = i + 2 + 2 + eq;
        const closeAt = findLongBracketClose(line, openEnd, eq);
        if (closeAt === -1) {
          out.push({ type: 'comment', text: line.slice(i) });
          return { tokens: out, nextState: { kind: 'comment', equalsCount: eq } };
        }
        out.push({ type: 'comment', text: line.slice(i, closeAt) });
        i = closeAt;
        continue;
      }
      out.push({ type: 'comment', text: line.slice(i) });
      break;
    }

    // Long bracket string ([[...]] or [=[...]=])
    if (ch === '[') {
      const eq = matchLongBracketOpen(line, i);
      if (eq !== null) {
        const openEnd = i + 2 + eq;
        const closeAt = findLongBracketClose(line, openEnd, eq);
        if (closeAt === -1) {
          out.push({ type: 'string', text: line.slice(i) });
          return { tokens: out, nextState: { kind: 'string', equalsCount: eq } };
        }
        out.push({ type: 'string', text: line.slice(i, closeAt) });
        i = closeAt;
        continue;
      }
    }

    // String ("...", '...', `...` interpolated strings)
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      let j = i + 1;
      while (j < n) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === q) {
          j++;
          break;
        }
        j++;
      }
      out.push({ type: 'string', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Number (hex, binary, decimal with underscores, avoiding `1..2`)
    if (
      (ch >= '0' && ch <= '9') ||
      (ch === '.' && line[i + 1] >= '0' && line[i + 1] <= '9')
    ) {
      let j = i;
      if (ch === '0' && (line[j + 1] === 'x' || line[j + 1] === 'X')) {
        j += 2;
        while (j < n && /[0-9a-fA-F_]/.test(line[j])) j++;
      } else if (ch === '0' && (line[j + 1] === 'b' || line[j + 1] === 'B')) {
        j += 2;
        while (j < n && /[01_]/.test(line[j])) j++;
      } else {
        let sawDot = false;
        while (j < n) {
          const c = line[j];
          if (c === '.') {
            if (sawDot || line[j + 1] === '.') break;
            sawDot = true;
            j++;
          } else if (/[0-9_]/.test(c)) {
            j++;
          } else if ((c === 'e' || c === 'E') && j > i) {
            j++;
            if (line[j] === '+' || line[j] === '-') j++;
          } else {
            break;
          }
        }
      }
      out.push({ type: 'number', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Identifier
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[a-zA-Z0-9_]/.test(line[j])) j++;
      const word = line.slice(i, j);
      if (KW_SET.has(word)) {
        out.push({ type: 'keyword', text: word });
      } else if (TYPE_SET.has(word)) {
        out.push({ type: 'type', text: word });
      } else if (GLOBAL_SET.has(word)) {
        out.push({ type: 'global', text: word });
      } else if (line[j] === '(') {
        out.push({ type: 'call', text: word });
      } else {
        out.push({ type: 'plain', text: word });
      }
      i = j;
      continue;
    }

    // Multi-char & single-char operators / punctuation (including += -= *= /= //= %= ..=)
    if (/[=:+\-*/%^#<>~.,;(){}[\]]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[=:+\-*/%^#<>~.,;(){}[\]]/.test(line[j]) && !/^[-\[\]"'`]$/.test(line[j])) {
        if (line[j] === '-' && line[j + 1] === '-') break;
        j++;
      }
      out.push({ type: 'punct', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Whitespace / other
    let j = i + 1;
    while (j < n && /\s/.test(line[j])) j++;
    out.push({ type: 'plain', text: line.slice(i, j) });
    i = j;
  }

  return { tokens: out, nextState: state };
}

export function tokenizeLuauLine(line: string): LuauToken[] {
  return tokenizeLineWithState(line, null).tokens;
}

export function tokenizeLuauSource(lines: string[]): LuauToken[][] {
  const result: LuauToken[][] = [];
  let state: LongBracketState | null = null;
  for (const line of lines) {
    const step = tokenizeLineWithState(line, state);
    result.push(step.tokens);
    state = step.nextState;
  }
  return result;
}
