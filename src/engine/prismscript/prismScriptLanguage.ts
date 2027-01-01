/**
 * PRISM Script (PS) — Official Language Service:
 * syntax tokenizer, keyword/type/stdlib catalogs, member schemas,
 * and context-aware autocomplete engine for the native PRISM ENGINE code editor.
 */

export type PsTokenKind =
  | 'plain'
  | 'keyword'
  | 'type'
  | 'global'
  | 'function'
  | 'string'
  | 'number'
  | 'comment'
  | 'operator';

export interface PsToken {
  text: string;
  kind: PsTokenKind;
}

export interface PsCompletionItem {
  label: string;
  kind: 'keyword' | 'type' | 'global' | 'method' | 'property' | 'hook' | 'object' | 'action' | 'clip' | 'module' | 'local';
  detail?: string;
  insertText?: string;
  signature?: string;
}

export interface PsCompletionContext {
  objectNames?: string[];
  inputActions?: string[];
  animationNames?: string[];
  audioNames?: string[];
  moduleNames?: string[];
  currentScriptName?: string;
}

export const PS_KEYWORDS = new Set([
  'let', 'const', 'var', 'fn', 'return',
  'class', 'extends', 'super', 'this', 'new', 'static',
  'import', 'export', 'from', 'as',
  'if', 'elif', 'else', 'for', 'in', 'while', 'do', 'break', 'continue',
  'try', 'catch', 'throw',
  'event', 'on', 'emit',
  'true', 'false', 'null',
  'and', 'or', 'not', 'typeof',
]);

export const PS_TYPES = new Set([
  'number', 'string', 'bool', 'boolean', 'any', 'void', 'null',
  'array', 'object', 'Vector2', 'Vector3', 'Color',
]);

export const PS_ENGINE_GLOBALS = new Set([
  'game', 'script', 'Input', 'Physics', 'Camera', 'Animation', 'Character',
  'VFX', 'Audio', 'World', 'UI', 'Time', 'Vector2', 'Vector3', 'Color',
  'Math', 'Prism', 'task', 'Console',
  'AI', 'Net', 'Water', 'ProcAnim', 'Destruction', 'Vegetation', 'SpatialAudio', 'Streaming', 'GI', 'Profiler',
  'print', 'warn', 'error', 'assert', 'typeof', 'len', 'range',
  'str', 'num', 'bool', 'keys', 'values', 'parseJson', 'toJson',
]);

export const PS_HOOKS: Array<{ name: string; signature: string; detail: string }> = [
  { name: 'Start', signature: 'fn Start()', detail: 'Executado uma vez quando o Play inicia' },
  { name: 'Update', signature: 'fn Update(dt: number)', detail: 'Executado a cada frame com delta time' },
  { name: 'FixedUpdate', signature: 'fn FixedUpdate(fixedDt: number)', detail: 'Executado em passo fixo de física (60 Hz)' },
  { name: 'OnCollision', signature: 'fn OnCollision(otherId: string, impulse: number)', detail: 'Chamado quando o objeto colide' },
  { name: 'OnTrigger', signature: 'fn OnTrigger(otherId: string, state: string)', detail: 'Chamado em enter/stay/exit de trigger' },
  { name: 'OnKeyDown', signature: 'fn OnKeyDown(key: string)', detail: 'Chamado ao pressionar uma tecla' },
  { name: 'OnKeyUp', signature: 'fn OnKeyUp(key: string)', detail: 'Chamado ao soltar uma tecla' },
  { name: 'OnActionPressed', signature: 'fn OnActionPressed(action: string)', detail: 'Chamado quando uma ação do InputMap é pressionada' },
  { name: 'OnDestroy', signature: 'fn OnDestroy()', detail: 'Chamado ao parar o Play ou recarregar o script' },
];

export const PS_STDLIB_ITEMS: PsCompletionItem[] = [
  { label: 'print', kind: 'global', detail: 'Imprime mensagem no console PS', signature: 'print(...args)' },
  { label: 'warn', kind: 'global', detail: 'Registra aviso no console PS', signature: 'warn(...args)' },
  { label: 'error', kind: 'global', detail: 'Registra erro no console PS', signature: 'error(...args)' },
  { label: 'assert', kind: 'global', detail: 'Lança erro se condição for falsa', signature: 'assert(cond, msg?)' },
  { label: 'len', kind: 'global', detail: 'Retorna tamanho de string, array ou objeto', signature: 'len(value): number' },
  { label: 'range', kind: 'global', detail: 'Cria array numérico sequencial', signature: 'range(start, end?, step?): array' },
  { label: 'str', kind: 'global', detail: 'Converte valor para string', signature: 'str(value): string' },
  { label: 'num', kind: 'global', detail: 'Converte valor para number', signature: 'num(value, fallback?): number' },
  { label: 'bool', kind: 'global', detail: 'Converte valor para bool', signature: 'bool(value): bool' },
  { label: 'keys', kind: 'global', detail: 'Lista chaves de um objeto', signature: 'keys(obj): array' },
  { label: 'values', kind: 'global', detail: 'Lista valores de um objeto', signature: 'values(obj): array' },
  { label: 'parseJson', kind: 'global', detail: 'Faz parse de JSON em objeto/array', signature: 'parseJson(text): any' },
  { label: 'toJson', kind: 'global', detail: 'Serializa valor para JSON', signature: 'toJson(value): string' },
];

export const PS_OBJECT_MEMBERS: PsCompletionItem[] = [
  { label: 'id', kind: 'property', detail: 'ID único do objeto' },
  { label: 'name', kind: 'property', detail: 'Nome do objeto' },
  { label: 'kind', kind: 'property', detail: 'Tipo do objeto' },
  { label: 'GetName', kind: 'method', detail: 'Retorna o nome do objeto', signature: 'GetName(): string' },
  { label: 'GetKind', kind: 'method', detail: 'Retorna o tipo do objeto', signature: 'GetKind(): string' },
  { label: 'GetParent', kind: 'method', detail: 'Retorna o objeto pai', signature: 'GetParent(): Object?' },
  { label: 'GetChildren', kind: 'method', detail: 'Lista objetos filhos', signature: 'GetChildren(): array' },
  { label: 'HasTag', kind: 'method', detail: 'Verifica se possui tag', signature: 'HasTag(tag: string): bool' },
  { label: 'Destroy', kind: 'method', detail: 'Remove o objeto da cena', signature: 'Destroy()' },
  { label: 'GetPosition', kind: 'method', detail: 'Posição 3D atual', signature: 'GetPosition(): Vector3' },
  { label: 'SetPosition', kind: 'method', detail: 'Define posição 3D', signature: 'SetPosition(x, y, z)' },
  { label: 'GetPosition2D', kind: 'method', detail: 'Posição 2D atual', signature: 'GetPosition2D(): Vector2' },
  { label: 'SetPosition2D', kind: 'method', detail: 'Define posição 2D', signature: 'SetPosition2D(x, y)' },
  { label: 'Move', kind: 'method', detail: 'Desloca objeto em delta', signature: 'Move(dx, dy, dz)' },
  { label: 'GetRotation', kind: 'method', detail: 'Rotação Euler em graus', signature: 'GetRotation(): Vector3' },
  { label: 'SetRotation', kind: 'method', detail: 'Define rotação em graus', signature: 'SetRotation(rx, ry, rz)' },
  { label: 'Rotate', kind: 'method', detail: 'Rotaciona incrementalmente', signature: 'Rotate(dx, dy, dz)' },
  { label: 'GetScale', kind: 'method', detail: 'Escala atual', signature: 'GetScale(): Vector3' },
  { label: 'SetScale', kind: 'method', detail: 'Define escala', signature: 'SetScale(sx, sy, sz)' },
  { label: 'GetForward', kind: 'method', detail: 'Vetor frontal normalizado', signature: 'GetForward(): Vector3' },
  { label: 'LookAt', kind: 'method', detail: 'Orienta para posição alvo', signature: 'LookAt(x, y, z)' },
  { label: 'SetVisible', kind: 'method', detail: 'Alterna visibilidade', signature: 'SetVisible(visible: bool)' },
  { label: 'ApplyImpulse', kind: 'method', detail: 'Aplica impulso físico', signature: 'ApplyImpulse(vx, vy, vz)' },
  { label: 'SetVelocity', kind: 'method', detail: 'Define velocidade linear', signature: 'SetVelocity(vx, vy, vz)' },
  { label: 'GetVelocity', kind: 'method', detail: 'Lê velocidade linear', signature: 'GetVelocity(): Vector3' },
  { label: 'MoveAndCollide', kind: 'method', detail: 'Move com colisão e slide', signature: 'MoveAndCollide(dx, dy, dz, slide?)' },
  { label: 'IsGrounded', kind: 'method', detail: 'Indica se está apoiado no chão', signature: 'IsGrounded(): bool' },
  { label: 'IsColliding', kind: 'method', detail: 'Verifica colisão atual', signature: 'IsColliding(otherId?): bool' },
  { label: 'SetPhysics', kind: 'method', detail: 'Atualiza propriedades físicas', signature: 'SetPhysics(props)' },
  { label: 'SetColor', kind: 'method', detail: 'Define cor do material', signature: 'SetColor(hex: string)' },
  { label: 'SetMaterial', kind: 'method', detail: 'Atualiza PBR do material', signature: 'SetMaterial(props)' },
  { label: 'SetLight', kind: 'method', detail: 'Ajusta cor/intensidade da luz', signature: 'SetLight(props)' },
  { label: 'SetParticles', kind: 'method', detail: 'Controla emissor VFX/partículas', signature: 'SetParticles(props)' },
  { label: 'SetAIState', kind: 'method', detail: 'Define estado de IA', signature: 'SetAIState(state: string)' },
  { label: 'GetAIState', kind: 'method', detail: 'Retorna estado de IA', signature: 'GetAIState(): string' },
  { label: 'SetAITarget', kind: 'method', detail: 'Define alvo de perseguição', signature: 'SetAITarget(targetId, speed?)' },
  { label: 'PlayAnimation', kind: 'method', detail: 'Reproduz clipe de animação', signature: 'PlayAnimation(id, speed?, loop?)' },
  { label: 'SetExpression', kind: 'method', detail: 'Define peso de expressão facial', signature: 'SetExpression(expr, weight)' },
  { label: 'SetAnimatorFloat', kind: 'method', detail: 'Parâmetro float do Mecanim', signature: 'SetAnimatorFloat(name, value)' },
  { label: 'GetAnimatorFloat', kind: 'method', detail: 'Lê float do Mecanim', signature: 'GetAnimatorFloat(name): number' },
  { label: 'SetAnimatorInt', kind: 'method', detail: 'Parâmetro int do Mecanim', signature: 'SetAnimatorInt(name, value)' },
  { label: 'GetAnimatorInt', kind: 'method', detail: 'Lê int do Mecanim', signature: 'GetAnimatorInt(name): number' },
  { label: 'SetAnimatorBool', kind: 'method', detail: 'Parâmetro bool do Mecanim', signature: 'SetAnimatorBool(name, value)' },
  { label: 'GetAnimatorBool', kind: 'method', detail: 'Lê bool do Mecanim', signature: 'GetAnimatorBool(name): bool' },
  { label: 'SetAnimatorTrigger', kind: 'method', detail: 'Dispara trigger do Mecanim', signature: 'SetAnimatorTrigger(name)' },
  { label: 'ResetAnimatorTrigger', kind: 'method', detail: 'Limpa trigger do Mecanim', signature: 'ResetAnimatorTrigger(name)' },
  { label: 'GetAnimatorState', kind: 'method', detail: 'Estado ativo do Mecanim', signature: 'GetAnimatorState(layer?): string' },
  { label: 'SetBoneRotation', kind: 'method', detail: 'Rotaciona osso por nome/slot', signature: 'SetBoneRotation(bone, rx, ry, rz)' },
  { label: 'GetBoneRotation', kind: 'method', detail: 'Lê rotação de osso', signature: 'GetBoneRotation(bone): Vector3' },
  { label: 'SetBonePosition', kind: 'method', detail: 'Move osso localmente', signature: 'SetBonePosition(bone, px, py, pz)' },
  { label: 'SetBoneScale', kind: 'method', detail: 'Escala osso', signature: 'SetBoneScale(bone, sx, sy, sz)' },
  { label: 'SetIKTarget', kind: 'method', detail: 'Define alvo IK', signature: 'SetIKTarget(constraint, x, y, z, weight?)' },
  { label: 'SetIKWeight', kind: 'method', detail: 'Define peso de IK', signature: 'SetIKWeight(constraint, weight)' },
  { label: 'SetLookAt', kind: 'method', detail: 'Olhar procedural para ponto', signature: 'SetLookAt(x, y, z, weight?)' },
  { label: 'SetFingerPose', kind: 'method', detail: 'Pose dos dedos (left/right)', signature: 'SetFingerPose(side, pose)' },
  { label: 'SetFootGrounding', kind: 'method', detail: 'Apoio automático dos pés', signature: 'SetFootGrounding(enabled, weight?)' },
  { label: 'SetRootMotion', kind: 'method', detail: 'Habilita root motion', signature: 'SetRootMotion(enabled)' },
  { label: 'SetActiveCamera', kind: 'method', detail: 'Ativa esta câmera', signature: 'SetActiveCamera()' },
  { label: 'SetFOV', kind: 'method', detail: 'Define FOV da câmera', signature: 'SetFOV(fov: number)' },
  { label: 'SetText', kind: 'method', detail: 'Atualiza texto de UI 2D', signature: 'SetText(text: string)' },
  { label: 'GetText', kind: 'method', detail: 'Lê texto de UI 2D', signature: 'GetText(): string' },
  { label: 'SetValue', kind: 'method', detail: 'Atualiza valor de slider/barra', signature: 'SetValue(value: number)' },
  { label: 'GetValue', kind: 'method', detail: 'Lê valor de UI 2D', signature: 'GetValue(): number' },
  { label: 'SetUIVisible', kind: 'method', detail: 'Mostra/oculta widget UI 2D', signature: 'SetUIVisible(visible: bool)' },
];

export const PS_SCOPED_MEMBERS: Record<string, PsCompletionItem[]> = {
  game: [
    { label: 'GetObject', kind: 'method', detail: 'Busca objeto por nome ou ID', signature: 'GetObject(nameOrId)' },
    { label: 'GetObjects', kind: 'method', detail: 'Lista todos os objetos da cena', signature: 'GetObjects(): array' },
    { label: 'GetObjectCount', kind: 'method', detail: 'Quantidade de objetos', signature: 'GetObjectCount(): number' },
    { label: 'GetEngineMode', kind: 'method', detail: 'Retorna "2d" ou "3d"', signature: 'GetEngineMode(): string' },
    { label: 'FindObjectByTag', kind: 'method', detail: 'Primeiro objeto com a tag', signature: 'FindObjectByTag(tag)' },
    { label: 'GetObjectsByTag', kind: 'method', detail: 'Todos os objetos com a tag', signature: 'GetObjectsByTag(tag): array' },
    { label: 'GetPlayer', kind: 'method', detail: 'Objeto jogador ativo', signature: 'GetPlayer()' },
    { label: 'Spawn', kind: 'method', detail: 'Instancia prefab/objeto em (x,y,z)', signature: 'Spawn(templateId, x, y, z)' },
    { label: 'Destroy', kind: 'method', detail: 'Destrói objeto por ID/nome', signature: 'Destroy(idOrName)' },
    { label: 'EmitEvent', kind: 'method', detail: 'Dispara evento customizado', signature: 'EmitEvent(name, payload?)' },
    { label: 'OnEvent', kind: 'method', detail: 'Escuta evento customizado', signature: 'OnEvent(name, fn)' },
  ],
  script: [
    { label: 'id', kind: 'property', detail: 'ID do script atual' },
    { label: 'name', kind: 'property', detail: 'Nome do arquivo .ps' },
    { label: 'runContext', kind: 'property', detail: 'client | server | shared' },
    { label: 'objectId', kind: 'property', detail: 'ID do objeto vinculado' },
    { label: 'object', kind: 'property', detail: 'Handle do objeto vinculado' },
  ],
  Input: [
    { label: 'IsKeyDown', kind: 'method', detail: 'Tecla pressionada agora', signature: 'IsKeyDown(key: string): bool' },
    { label: 'IsActionPressed', kind: 'method', detail: 'Ação do InputMap ativa', signature: 'IsActionPressed(action): bool' },
    { label: 'GetActionStrength', kind: 'method', detail: 'Intensidade 0..1 da ação', signature: 'GetActionStrength(action): number' },
    { label: 'GetAxis', kind: 'method', detail: 'Eixo -1..1 entre ações', signature: 'GetAxis(neg, pos): number' },
    { label: 'GetVector', kind: 'method', detail: 'Vetor 2D de movimento', signature: 'GetVector(negX, posX, negY, posY): Vector2' },
    { label: 'GetMouseDelta', kind: 'method', detail: 'Delta de rotação do mouse', signature: 'GetMouseDelta(): Vector2' },
    { label: 'GetGamepadVector', kind: 'method', detail: 'Analógico direito do gamepad', signature: 'GetGamepadVector(deadzone?): Vector2' },
    { label: 'GetMobileVector', kind: 'method', detail: 'Joystick mobile virtual', signature: 'GetMobileVector(): Vector3' },
  ],
  Physics: [
    { label: 'Raycast', kind: 'method', detail: 'Raio 3D com retorno de hit', signature: 'Raycast(ox, oy, oz, dx, dy, dz, maxDist?, excludeId?)' },
    { label: 'GetTerrainHeight', kind: 'method', detail: 'Altura do terreno em (x, z)', signature: 'GetTerrainHeight(x, z): number' },
    { label: 'MoveAndCollide', kind: 'method', detail: 'Move objeto com colisão', signature: 'MoveAndCollide(id, dx, dy, dz, slide?)' },
    { label: 'ApplyImpulse', kind: 'method', detail: 'Aplica impulso em objeto', signature: 'ApplyImpulse(id, vx, vy, vz)' },
    { label: 'SetVelocity', kind: 'method', detail: 'Define velocidade linear', signature: 'SetVelocity(id, vx, vy, vz)' },
    { label: 'IsGrounded', kind: 'method', detail: 'Verifica se está no chão', signature: 'IsGrounded(id): bool' },
    { label: 'IsColliding', kind: 'method', detail: 'Verifica colisão', signature: 'IsColliding(id, otherId?): bool' },
    { label: 'SetProps', kind: 'method', detail: 'Atualiza gravidade/massa/estático', signature: 'SetProps(id, props)' },
  ],
  Camera: [
    { label: 'GetActive', kind: 'method', detail: 'ID da câmera ativa', signature: 'GetActive(): string' },
    { label: 'SetActive', kind: 'method', detail: 'Alterna câmera ativa', signature: 'SetActive(id: string)' },
    { label: 'SetFOV', kind: 'method', detail: 'Define campo de visão', signature: 'SetFOV(idOrFov, fov?)' },
    { label: 'Shake', kind: 'method', detail: 'Tremor de impacto da câmera', signature: 'Shake(intensity, duration)' },
    { label: 'GetPosition', kind: 'method', detail: 'Posição mundial da câmera', signature: 'GetPosition(id?): Vector3' },
    { label: 'SetPosition', kind: 'method', detail: 'Define posição da câmera', signature: 'SetPosition(idOrX, y?, z?)' },
    { label: 'Move', kind: 'method', detail: 'Desloca a câmera', signature: 'Move(idOrDx, dy?, dz?)' },
    { label: 'GetRotation', kind: 'method', detail: 'Rotação Euler (YXZ) da câmera', signature: 'GetRotation(id?): Vector3' },
    { label: 'SetRotation', kind: 'method', detail: 'Define rotação da câmera', signature: 'SetRotation(idOrRx, ry?, rz?)' },
    { label: 'Rotate', kind: 'method', detail: 'Rotaciona a câmera', signature: 'Rotate(idOrDrx, dry?, drz?)' },
    { label: 'LookAt', kind: 'method', detail: 'Aponta câmera para alvo/ponto', signature: 'LookAt(idOrTarget, x?, y?, z?)' },
    { label: 'GetForward', kind: 'method', detail: 'Vetor frontal (-Z) da câmera', signature: 'GetForward(id?): Vector3' },
    { label: 'GetRight', kind: 'method', detail: 'Vetor lateral (+X) da câmera', signature: 'GetRight(id?): Vector3' },
    { label: 'Follow', kind: 'method', detail: 'Segue objeto com suavização', signature: 'Follow(target, offset?, smoothing?, lookOffset?)' },
  ],
  Animation: [
    { label: 'Play', kind: 'method', detail: 'Reproduz clipe global', signature: 'Play(actionId, speed?, loop?)' },
    { label: 'Stop', kind: 'method', detail: 'Para animação ativa', signature: 'Stop()' },
    { label: 'SetFrame', kind: 'method', detail: 'Posiciona no frame desejado', signature: 'SetFrame(actionId, frame)' },
    { label: 'GetFrame', kind: 'method', detail: 'Frame atual', signature: 'GetFrame(): number' },
    { label: 'SetFloat', kind: 'method', detail: 'Parâmetro float Mecanim', signature: 'SetFloat(targetId, param, value)' },
    { label: 'SetBool', kind: 'method', detail: 'Parâmetro bool Mecanim', signature: 'SetBool(targetId, param, value)' },
    { label: 'SetTrigger', kind: 'method', detail: 'Dispara trigger Mecanim', signature: 'SetTrigger(targetId, param)' },
    { label: 'ResetTrigger', kind: 'method', detail: 'Reseta trigger Mecanim', signature: 'ResetTrigger(targetId, param)' },
    { label: 'GetState', kind: 'method', detail: 'Estado ativo da camada', signature: 'GetState(targetId?, layer?): string' },
    { label: 'SetBoneRotation', kind: 'method', detail: 'Rotaciona osso', signature: 'SetBoneRotation(targetId, bone, rx, ry, rz)' },
    { label: 'SetIKTarget', kind: 'method', detail: 'Define alvo de IK', signature: 'SetIKTarget(targetId, constraint, x, y, z, weight?)' },
    { label: 'SetLookAt', kind: 'method', detail: 'Define alvo de LookAt', signature: 'SetLookAt(targetId, x, y, z, weight?)' },
  ],
  Character: [
    { label: 'GetPlayer', kind: 'method', detail: 'Retorna handle do jogador', signature: 'GetPlayer()' },
    { label: 'Configure', kind: 'method', detail: 'Configura velocidade e pulo', signature: 'Configure(id, speed, jumpForce)' },
    { label: 'Move', kind: 'method', detail: 'Move personagem com colisão', signature: 'Move(id, dx, dy?, dz?, slide?)' },
    { label: 'Jump', kind: 'method', detail: 'Aplica pulo se estiver no chão', signature: 'Jump(id, force?): bool' },
    { label: 'IsGrounded', kind: 'method', detail: 'Verifica se está no chão', signature: 'IsGrounded(id): bool' },
    { label: 'GetVelocity', kind: 'method', detail: 'Retorna velocidade física', signature: 'GetVelocity(id): Vector3' },
    { label: 'SetVelocity', kind: 'method', detail: 'Define velocidade física', signature: 'SetVelocity(id, vx, vy?, vz?)' },
    { label: 'SetExpression', kind: 'method', detail: 'Expressão facial', signature: 'SetExpression(id, expr, weight)' },
    { label: 'SetFootGrounding', kind: 'method', detail: 'Apoio automático dos pés', signature: 'SetFootGrounding(id, enabled, weight?)' },
    { label: 'SetRootMotion', kind: 'method', detail: 'Root motion da animação', signature: 'SetRootMotion(id, enabled)' },
    { label: 'SetFingerPose', kind: 'method', detail: 'Pose das mãos', signature: 'SetFingerPose(id, side, pose)' },
    { label: 'SetLookAt', kind: 'method', detail: 'Olhar para alvo/posição', signature: 'SetLookAt(id, x, y, z, weight?)' },
  ],
  VFX: [
    { label: 'Burst', kind: 'method', detail: 'Dispara explosão de partículas', signature: 'Burst(id, count, color?)' },
    { label: 'SetActive', kind: 'method', detail: 'Ativa/pausa emissor VFX', signature: 'SetActive(id, active)' },
    { label: 'SetRate', kind: 'method', detail: 'Define taxa de emissão', signature: 'SetRate(id, rate)' },
    { label: 'SetColor', kind: 'method', detail: 'Define cor das partículas', signature: 'SetColor(id, hex)' },
    { label: 'SetPostFx', kind: 'method', detail: 'Ajusta pós-processamento', signature: 'SetPostFx(patch)' },
    { label: 'SetBloom', kind: 'method', detail: 'Controla bloom cinematográfico', signature: 'SetBloom(enabled, strength?, threshold?)' },
    { label: 'SetFog', kind: 'method', detail: 'Controla névoa volumétrica', signature: 'SetFog(enabled, color?, density?)' },
  ],
  Audio: [
    { label: 'Play', kind: 'method', detail: 'Toca clipe de áudio', signature: 'Play(clipId, volume?, loop?)' },
    { label: 'Stop', kind: 'method', detail: 'Para clipe de áudio', signature: 'Stop(clipId)' },
    { label: 'SetMasterVolume', kind: 'method', detail: 'Volume master (0..1)', signature: 'SetMasterVolume(volume)' },
  ],
  World: [
    { label: 'SetFog', kind: 'method', detail: 'Configura névoa', signature: 'SetFog(enabled, color?, density?)' },
    { label: 'SetBloom', kind: 'method', detail: 'Configura bloom', signature: 'SetBloom(enabled, strength?, threshold?)' },
    { label: 'SetExposure', kind: 'method', detail: 'Exposição da cena', signature: 'SetExposure(exposure)' },
    { label: 'SetPostFx', kind: 'method', detail: 'Ajustes de pós-processamento', signature: 'SetPostFx(patch)' },
  ],
  UI: [
    { label: 'SetText', kind: 'method', detail: 'Define texto de widget', signature: 'SetText(id, text)' },
    { label: 'GetText', kind: 'method', detail: 'Lê texto de widget', signature: 'GetText(id): string' },
    { label: 'SetValue', kind: 'method', detail: 'Define valor numérico', signature: 'SetValue(id, value)' },
    { label: 'GetValue', kind: 'method', detail: 'Lê valor numérico', signature: 'GetValue(id): number' },
    { label: 'SetVisible', kind: 'method', detail: 'Visibilidade do widget', signature: 'SetVisible(id, visible)' },
  ],
  AI: [
    { label: 'SetState', kind: 'method', detail: 'Define estado FSM do NPC', signature: 'SetState(id, state)' },
    { label: 'GetState', kind: 'method', detail: 'Retorna estado atual do NPC', signature: 'GetState(id): string' },
    { label: 'SetTarget', kind: 'method', detail: 'Define alvo de perseguição/navegação', signature: 'SetTarget(id, targetId, speed?)' },
    { label: 'GetMetrics', kind: 'method', detail: 'Métricas da IA de NPCs', signature: 'GetMetrics()' },
  ],
  Net: [
    { label: 'SendRpc', kind: 'method', detail: 'Envia RPC idempotente pela sala SSE', signature: 'SendRpc(type, payload?)' },
    { label: 'SyncEntity', kind: 'method', detail: 'Replica estado de entidade', signature: 'SyncEntity(id, kind, state)' },
    { label: 'GetEntities', kind: 'method', detail: 'Lista entidades replicadas', signature: 'GetEntities()' },
    { label: 'IsConnected', kind: 'method', detail: 'Verifica conexão multiplayer', signature: 'IsConnected(): bool' },
    { label: 'GetMetrics', kind: 'method', detail: 'Latência RTT e métricas de rede', signature: 'GetMetrics()' },
  ],
  Water: [
    { label: 'SampleHeight', kind: 'method', detail: 'Altura exata da onda Gerstner', signature: 'SampleHeight(x, z): number' },
    { label: 'SampleNormal', kind: 'method', detail: 'Normal da superfície da água', signature: 'SampleNormal(x, z)' },
    { label: 'ComputeBuoyancy', kind: 'method', detail: 'Força de flutuabilidade vertical', signature: 'ComputeBuoyancy(x, y, z, radius?, density?)' },
    { label: 'GetMetrics', kind: 'method', detail: 'Métricas do sistema de água 3D', signature: 'GetMetrics()' },
  ],
  ProcAnim: [
    { label: 'SolveTwoBone', kind: 'method', detail: 'IK analítico de 2 ossos com pole target', signature: 'SolveTwoBone(root, target, pole, lenA, lenB)' },
    { label: 'SolveFabrik', kind: 'method', detail: 'IK FABRIK para cadeias N-juntas', signature: 'SolveFabrik(points, target, iterations?)' },
    { label: 'SolveCcd', kind: 'method', detail: 'IK CCD com limite angular', signature: 'SolveCcd(points, target, iterations?)' },
    { label: 'GetMetrics', kind: 'method', detail: 'Métricas de animação procedural', signature: 'GetMetrics()' },
  ],
  Destruction: [
    { label: 'RepairAll', kind: 'method', detail: 'Repara todos os objetos destruíveis', signature: 'RepairAll()' },
    { label: 'ClearDebris', kind: 'method', detail: 'Limpa destroços ativos', signature: 'ClearDebris()' },
    { label: 'GetStates', kind: 'method', detail: 'Estado de integridade dos objetos', signature: 'GetStates()' },
    { label: 'GetMetrics', kind: 'method', detail: 'Métricas de destruição física', signature: 'GetMetrics()' },
  ],
  Vegetation: [
    { label: 'SetEnabled', kind: 'method', detail: 'Ativa/desativa vegetação GPU instanced', signature: 'SetEnabled(enabled)' },
    { label: 'GetMetrics', kind: 'method', detail: 'Contagem de instâncias e draw calls', signature: 'GetMetrics()' },
  ],
  SpatialAudio: [
    { label: 'PlayPing', kind: 'method', detail: 'Dispara som posicional 3D sintetizado', signature: 'PlayPing(x, y, z, freq?, dur?, vol?)' },
    { label: 'SetReverb', kind: 'method', detail: 'Define preset de reverb procedural', signature: 'SetReverb(preset)' },
    { label: 'SetVolume', kind: 'method', detail: 'Volume master do áudio espacial', signature: 'SetVolume(volume)' },
    { label: 'GetMetrics', kind: 'method', detail: 'Vozes ativas e sample rate', signature: 'GetMetrics()' },
  ],
  Streaming: [
    { label: 'GetChunks', kind: 'method', detail: 'Lista chunks ativos e prefetch', signature: 'GetChunks()' },
    { label: 'GetMetrics', kind: 'method', detail: 'Memória e HLOD dos chunks', signature: 'GetMetrics()' },
  ],
  GI: [
    { label: 'SetEnabled', kind: 'method', detail: 'Ativa/desativa iluminação global', signature: 'SetEnabled(enabled)' },
    { label: 'GetMetrics', kind: 'method', detail: 'Sondas SH e luzes de rebote', signature: 'GetMetrics()' },
  ],
  Profiler: [
    { label: 'Mark', kind: 'method', detail: 'Adiciona marcador temporal no profiler', signature: 'Mark(label)' },
    { label: 'SetQualityTier', kind: 'method', detail: 'Troca perfil Android/PC em runtime', signature: 'SetQualityTier(tier)' },
    { label: 'GetSnapshot', kind: 'method', detail: 'Lê snapshot completo de performance', signature: 'GetSnapshot()' },
    { label: 'ExportJson', kind: 'method', detail: 'Exporta métricas em JSON', signature: 'ExportJson(): string' },
  ],
  Time: [
    { label: 'deltaTime', kind: 'property', detail: 'Tempo do último frame (s)' },
    { label: 'elapsed', kind: 'property', detail: 'Tempo total decorrido (s)' },
    { label: 'frame', kind: 'property', detail: 'Índice do frame atual' },
    { label: 'fps', kind: 'property', detail: 'Taxa estimada de quadros' },
  ],
  Vector2: [
    { label: 'new', kind: 'method', detail: 'Cria Vector2(x, y)', signature: 'new(x, y): Vector2' },
    { label: 'zero', kind: 'property', detail: 'Vector2(0, 0)' },
    { label: 'one', kind: 'property', detail: 'Vector2(1, 1)' },
  ],
  Vector3: [
    { label: 'new', kind: 'method', detail: 'Cria Vector3(x, y, z)', signature: 'new(x, y, z): Vector3' },
    { label: 'zero', kind: 'property', detail: 'Vector3(0, 0, 0)' },
    { label: 'one', kind: 'property', detail: 'Vector3(1, 1, 1)' },
    { label: 'up', kind: 'property', detail: 'Vector3(0, 1, 0)' },
    { label: 'forward', kind: 'property', detail: 'Vector3(0, 0, -1)' },
  ],
  Color: [
    { label: 'rgb', kind: 'method', detail: 'Cor hexadecimal de RGB (0..255)', signature: 'rgb(r, g, b): string' },
    { label: 'hex', kind: 'method', detail: 'Normaliza código hexadecimal', signature: 'hex(value): string' },
    { label: 'lerp', kind: 'method', detail: 'Interpola duas cores hex', signature: 'lerp(hexA, hexB, t): string' },
  ],
  Math: [
    { label: 'abs', kind: 'method', signature: 'abs(x)' },
    { label: 'sin', kind: 'method', signature: 'sin(rad)' },
    { label: 'cos', kind: 'method', signature: 'cos(rad)' },
    { label: 'tan', kind: 'method', signature: 'tan(rad)' },
    { label: 'atan2', kind: 'method', signature: 'atan2(y, x)' },
    { label: 'sqrt', kind: 'method', signature: 'sqrt(x)' },
    { label: 'pow', kind: 'method', signature: 'pow(a, b)' },
    { label: 'floor', kind: 'method', signature: 'floor(x)' },
    { label: 'ceil', kind: 'method', signature: 'ceil(x)' },
    { label: 'round', kind: 'method', signature: 'round(x)' },
    { label: 'min', kind: 'method', signature: 'min(a, b)' },
    { label: 'max', kind: 'method', signature: 'max(a, b)' },
    { label: 'clamp', kind: 'method', signature: 'clamp(x, min, max)' },
    { label: 'lerp', kind: 'method', signature: 'lerp(a, b, t)' },
    { label: 'random', kind: 'method', signature: 'random(min?, max?)' },
    { label: 'deg', kind: 'method', signature: 'deg(rad)' },
    { label: 'rad', kind: 'method', signature: 'rad(deg)' },
    { label: 'PI', kind: 'property', detail: '3.141592653589793' },
  ],
  Prism: [
    { label: 'Remote', kind: 'property', detail: 'Mensageria Client <-> Server' },
    { label: 'RunContext', kind: 'property', detail: 'Contexto atual de execução' },
  ],
  'Prism.Remote': [
    { label: 'FireServer', kind: 'method', detail: 'Envia evento do Client para o Server', signature: 'FireServer(name, payload?)' },
    { label: 'OnServerEvent', kind: 'method', detail: 'Escuta evento no Server', signature: 'OnServerEvent(name, fn)' },
    { label: 'FireClient', kind: 'method', detail: 'Envia evento do Server para o Client', signature: 'FireClient(name, payload?)' },
    { label: 'OnClientEvent', kind: 'method', detail: 'Escuta evento no Client', signature: 'OnClientEvent(name, fn)' },
  ],
  task: [
    { label: 'delay', kind: 'method', detail: 'Agenda função após N segundos', signature: 'delay(seconds, fn)' },
  ],
  Console: [
    { label: 'log', kind: 'method', detail: 'Log informativo', signature: 'log(...args)' },
    { label: 'warn', kind: 'method', detail: 'Aviso no console', signature: 'warn(...args)' },
    { label: 'error', kind: 'method', detail: 'Erro no console', signature: 'error(...args)' },
  ],
};

function collectDeclaredLocals(source: string): PsCompletionItem[] {
  const seen = new Set<string>();
  const out: PsCompletionItem[] = [];
  const regex = /\b(?:let|const|var|fn|class|event)\s+([A-Za-z_][A-Za-z0-9_]*)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(source))) {
    const name = m[1];
    if (seen.has(name) || PS_KEYWORDS.has(name)) continue;
    seen.add(name);
    out.push({ label: name, kind: 'local', detail: 'Símbolo declarado no script' });
    if (out.length >= 64) break;
  }
  return out;
}

export function getContextualCompletions(
  source: string,
  caret: number,
  ctx: PsCompletionContext = {},
): PsCompletionItem[] {
  const before = source.slice(0, caret);

  // 1) Inside quoted string arguments for engine APIs / import paths
  const importStrMatch = before.match(/\bfrom\s+["']([^"']*)$/);
  if (importStrMatch) {
    const needle = importStrMatch[1].toLowerCase();
    return (ctx.moduleNames ?? [])
      .filter((n) => n !== ctx.currentScriptName && n.toLowerCase().includes(needle))
      .map((n) => ({ label: n, kind: 'module', detail: 'Módulo PRISM Script (.ps)' }));
  }

  const objCallMatch = before.match(/\b(?:GetObject|Spawn|Destroy|FindObjectByTag|GetObjectsByTag)\s*\(\s*["']([^"']*)$/);
  if (objCallMatch) {
    const needle = objCallMatch[1].toLowerCase();
    return (ctx.objectNames ?? [])
      .filter((n) => n.toLowerCase().includes(needle))
      .map((n) => ({ label: n, kind: 'object', detail: 'Objeto da cena' }));
  }

  const actionCallMatch = before.match(/\b(?:IsActionPressed|GetActionStrength|GetAxis|GetVector)\s*\([^)]*["']([^"']*)$/);
  if (actionCallMatch) {
    const needle = actionCallMatch[1].toLowerCase();
    return (ctx.inputActions ?? [])
      .filter((n) => n.toLowerCase().includes(needle))
      .map((n) => ({ label: n, kind: 'action', detail: 'Ação do InputMap' }));
  }

  const animCallMatch = before.match(/\b(?:PlayAnimation|Animation\.Play|SetFrame)\s*\(\s*["']([^"']*)$/);
  if (animCallMatch) {
    const needle = animCallMatch[1].toLowerCase();
    return (ctx.animationNames ?? [])
      .filter((n) => n.toLowerCase().includes(needle))
      .map((n) => ({ label: n, kind: 'clip', detail: 'Clipe de animação' }));
  }

  const audioCallMatch = before.match(/\bAudio\.(?:Play|Stop)\s*\(\s*["']([^"']*)$/);
  if (audioCallMatch) {
    const needle = audioCallMatch[1].toLowerCase();
    return (ctx.audioNames ?? [])
      .filter((n) => n.toLowerCase().includes(needle))
      .map((n) => ({ label: n, kind: 'clip', detail: 'Clipe de áudio' }));
  }

  // 2) Dot member access (e.g., Input., Prism.Remote., script.object., player.)
  const memberMatch = before.match(/([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\.([A-Za-z0-9_]*)$/);
  if (memberMatch) {
    const chain = memberMatch[1];
    const prefix = memberMatch[2].toLowerCase();
    let pool: PsCompletionItem[] | undefined = PS_SCOPED_MEMBERS[chain];
    if (!pool) {
      if (chain.endsWith('.object') || chain.endsWith('GetObject') || chain.endsWith('GetPlayer')) {
        pool = PS_OBJECT_MEMBERS;
      } else {
        // Heuristic: any variable assigned from game.GetObject / GetPlayer / Spawn / script.object
        const tail = chain.split('.').pop() ?? chain;
        const objAssign = new RegExp(`\\b${tail}\\s*=\\s*(?:game\\.(?:GetObject|GetPlayer|Spawn|FindObjectByTag)|Character\\.GetPlayer|script\\.object)`);
        if (objAssign.test(source)) {
          pool = PS_OBJECT_MEMBERS;
        }
      }
    }
    if (pool) {
      return pool.filter((item) => item.label.toLowerCase().startsWith(prefix));
    }
    return [];
  }

  // 3) Top-level / identifier completions
  const wordMatch = before.match(/([A-Za-z_][A-Za-z0-9_]*)$/);
  const word = wordMatch ? wordMatch[1].toLowerCase() : '';
  if (!word) return [];

  const all: PsCompletionItem[] = [
    ...PS_HOOKS.map((h) => ({
      label: h.name,
      kind: 'hook' as const,
      detail: h.detail,
      signature: h.signature,
      insertText: `${h.signature} {\n  \n}`,
    })),
    ...[...PS_ENGINE_GLOBALS].map((g) => ({
      label: g,
      kind: 'global' as const,
      detail: 'API nativa PRISM ENGINE',
    })),
    ...PS_STDLIB_ITEMS,
    ...[...PS_KEYWORDS].map((kw) => ({ label: kw, kind: 'keyword' as const })),
    ...[...PS_TYPES].map((t) => ({ label: t, kind: 'type' as const })),
    ...collectDeclaredLocals(source),
  ];

  const dedup = new Set<string>();
  return all
    .filter((item) => {
      if (dedup.has(item.label)) return false;
      if (!item.label.toLowerCase().startsWith(word)) return false;
      dedup.add(item.label);
      return true;
    })
    .slice(0, 28);
}

/**
 * Multi-line-aware syntax highlighter tokenizer for PRISM Script (PS).
 * Supports `//` line comments, `/* ... *\/` block comments, `"..."` / `'...'` / `` `...` `` strings,
 * hex/binary/decimal numbers, keywords, types, engine globals, function calls, and operators.
 */
export function tokenizePrismScriptSource(lines: string[]): PsToken[][] {
  const result: PsToken[][] = [];
  let inBlockComment = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const tokens: PsToken[] = [];
    let i = 0;
    const len = line.length;

    const push = (text: string, kind: PsTokenKind) => {
      if (!text) return;
      const last = tokens[tokens.length - 1];
      if (last && last.kind === kind) {
        last.text += text;
      } else {
        tokens.push({ text, kind });
      }
    };

    while (i < len) {
      if (inBlockComment) {
        const endIdx = line.indexOf('*/', i);
        if (endIdx === -1) {
          push(line.slice(i), 'comment');
          i = len;
        } else {
          push(line.slice(i, endIdx + 2), 'comment');
          i = endIdx + 2;
          inBlockComment = false;
        }
        continue;
      }

      const ch = line[i];
      const next = line[i + 1];

      // Line comment
      if (ch === '/' && next === '/') {
        push(line.slice(i), 'comment');
        break;
      }

      // Block comment start
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        push('/*', 'comment');
        i += 2;
        continue;
      }

      // Strings & template strings
      if (ch === '"' || ch === "'" || ch === '`') {
        const quote = ch;
        let j = i + 1;
        while (j < len) {
          if (line[j] === '\\') {
            j += 2;
            continue;
          }
          if (line[j] === quote) {
            j++;
            break;
          }
          j++;
        }
        push(line.slice(i, j), 'string');
        i = j;
        continue;
      }

      // Numbers (hex, binary, decimal, float)
      if ((ch >= '0' && ch <= '9') || (ch === '.' && next >= '0' && next <= '9')) {
        let j = i;
        if (ch === '0' && (next === 'x' || next === 'X')) {
          j += 2;
          while (j < len && /[0-9a-fA-F_]/.test(line[j])) j++;
        } else if (ch === '0' && (next === 'b' || next === 'B')) {
          j += 2;
          while (j < len && /[01_]/.test(line[j])) j++;
        } else {
          while (j < len && /[0-9_]/.test(line[j])) j++;
          if (j < len && line[j] === '.' && line[j + 1] !== '.') {
            j++;
            while (j < len && /[0-9_]/.test(line[j])) j++;
          }
          if (j < len && (line[j] === 'e' || line[j] === 'E')) {
            j++;
            if (j < len && (line[j] === '+' || line[j] === '-')) j++;
            while (j < len && /[0-9_]/.test(line[j])) j++;
          }
        }
        push(line.slice(i, j), 'number');
        i = j;
        continue;
      }

      // Identifiers / keywords / types / globals / function calls
      if (/[A-Za-z_]/.test(ch)) {
        let j = i + 1;
        while (j < len && /[A-Za-z0-9_]/.test(line[j])) j++;
        const word = line.slice(i, j);
        let k = j;
        while (k < len && (line[k] === ' ' || line[k] === '\t')) k++;
        const isCall = line[k] === '(';

        if (PS_KEYWORDS.has(word)) {
          push(word, 'keyword');
        } else if (PS_TYPES.has(word)) {
          push(word, 'type');
        } else if (PS_ENGINE_GLOBALS.has(word)) {
          push(word, 'global');
        } else if (isCall) {
          push(word, 'function');
        } else {
          push(word, 'plain');
        }
        i = j;
        continue;
      }

      // Operators
      if (/[+\-*/%=<>!&|?:]/.test(ch) || (ch === '.' && next === '.')) {
        let j = i + 1;
        if (ch === '.' && next === '.') j = i + 2;
        else if (next === '=' || next === ch || (ch === '=' && next === '>') || (ch === '?' && next === '.')) j = i + 2;
        push(line.slice(i, j), 'operator');
        i = j;
        continue;
      }

      push(ch, 'plain');
      i++;
    }

    result.push(tokens);
  }

  return result;
}
