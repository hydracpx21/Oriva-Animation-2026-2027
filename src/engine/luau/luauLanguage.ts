import type { LuauScriptRunContext } from '../../types';

export interface LuauCompletionItem {
  label: string;
  insertText: string;
  kind: 'keyword' | 'type' | 'api' | 'method' | 'stdlib' | 'snippet';
  detail: string;
}

export interface LuauTemplate {
  id: string;
  name: string;
  description: string;
  runContext: LuauScriptRunContext;
  source: string;
}

export const LUAU_KEYWORDS = [
  'local', 'function', 'end', 'if', 'then', 'elseif', 'else',
  'for', 'in', 'do', 'while', 'repeat', 'until', 'return',
  'break', 'continue', 'and', 'or', 'not', 'true', 'false', 'nil',
  'export', 'type', 'typeof', 'self',
] as const;

export const LUAU_TYPES = [
  'number', 'string', 'boolean', 'any', 'nil', 'never', 'unknown', 'thread', 'buffer', 'Vector3',
] as const;

export const LUAU_STDLIB = [
  'print', 'warn', 'error', 'assert', 'pcall', 'xpcall', 'pairs', 'ipairs', 'next',
  'select', 'tonumber', 'tostring', 'type', 'typeof', 'setmetatable', 'getmetatable',
  'rawget', 'rawset', 'rawequal', 'unpack', 'math', 'string', 'table', 'task',
  'bit32', 'utf8', 'coroutine', 'vector',
] as const;

export const LUAU_ENGINE_GLOBALS = [
  'script', 'game', 'Orvia', 'Vector3', 'Input', 'Physics',
  'Camera', 'Audio', 'Animation', 'World', 'Time', 'UI',
] as const;

export const LUAU_COMPLETIONS: LuauCompletionItem[] = [
  // Lifecycle snippets
  {
    label: 'function Start()',
    insertText: 'function Start()\n\t\nend',
    kind: 'snippet',
    detail: 'Executado uma vez quando o jogo inicia',
  },
  {
    label: 'function Update(dt: number)',
    insertText: 'function Update(dt: number)\n\t\nend',
    kind: 'snippet',
    detail: 'Executado a cada frame com delta time',
  },
  {
    label: 'function OnCollision(otherId, impulse)',
    insertText: 'function OnCollision(otherId: string, impulse: number)\n\t\nend',
    kind: 'snippet',
    detail: 'Disparado quando ocorre colisão física',
  },
  {
    label: 'function OnTrigger(otherId, state)',
    insertText: 'function OnTrigger(otherId: string, state: string)\n\t\nend',
    kind: 'snippet',
    detail: 'Disparado ao entrar/sair de um trigger',
  },
  {
    label: 'function OnKeyDown(key: string)',
    insertText: 'function OnKeyDown(key: string)\n\t\nend',
    kind: 'snippet',
    detail: 'Disparado quando uma tecla é pressionada',
  },
  // Core globals
  { label: 'script', insertText: 'script', kind: 'api', detail: 'Referência ao script atual e ao objeto dono (script.object)' },
  { label: 'script.object', insertText: 'script.object', kind: 'api', detail: 'Objeto ao qual este script está anexado' },
  { label: 'game', insertText: 'game', kind: 'api', detail: 'API principal da cena (GetObject, Spawn, Destroy, Events)' },
  { label: 'game:GetObject', insertText: 'game:GetObject("Nome")', kind: 'method', detail: 'Busca um objeto na cena por ID ou nome' },
  { label: 'game:FindObjectByTag', insertText: 'game:FindObjectByTag("player")', kind: 'method', detail: 'Encontra o primeiro objeto com a tag' },
  { label: 'game:GetPlayer', insertText: 'game:GetPlayer()', kind: 'method', detail: 'Retorna o handle do Player principal' },
  { label: 'game:Spawn', insertText: 'game:Spawn("Template", 0, 1, 0)', kind: 'method', detail: 'Instancia uma cópia de um objeto na posição' },
  { label: 'game:Destroy', insertText: 'game:Destroy(id)', kind: 'method', detail: 'Remove um objeto da cena em tempo real' },
  { label: 'game:EmitEvent', insertText: 'game:EmitEvent("evento", nil)', kind: 'method', detail: 'Emite um evento customizado para Luau e Blueprints' },
  { label: 'game:OnEvent', insertText: 'game:OnEvent("evento", function(payload)\n\t\nend)', kind: 'method', detail: 'Escuta um evento customizado da Engine' },
  // Client-Server Remote
  { label: 'Orvia.Remote', insertText: 'Orvia.Remote', kind: 'api', detail: 'Comunicação isolada cliente-servidor' },
  { label: 'Orvia.Remote.FireServer', insertText: 'Orvia.Remote.FireServer("evento", {})', kind: 'method', detail: '[Client] Envia mensagem segura ao servidor' },
  { label: 'Orvia.Remote.OnServerEvent', insertText: 'Orvia.Remote.OnServerEvent("evento", function(payload)\n\t\nend)', kind: 'method', detail: '[Server] Recebe evento vindo do cliente' },
  { label: 'Orvia.Remote.FireClient', insertText: 'Orvia.Remote.FireClient("evento", {})', kind: 'method', detail: '[Server] Envia mensagem segura ao cliente' },
  { label: 'Orvia.Remote.OnClientEvent', insertText: 'Orvia.Remote.OnClientEvent("evento", function(payload)\n\t\nend)', kind: 'method', detail: '[Client] Recebe evento vindo do servidor' },
  // Object methods
  { label: ':GetPosition()', insertText: ':GetPosition()', kind: 'method', detail: 'Retorna {x, y, z} atual do objeto' },
  { label: ':SetPosition(x, y, z)', insertText: ':SetPosition(0, 0, 0)', kind: 'method', detail: 'Define a posição mundial do objeto' },
  { label: ':Move(dx, dy, dz)', insertText: ':Move(0, 0, 0)', kind: 'method', detail: 'Move o objeto relativamente' },
  { label: ':GetRotation()', insertText: ':GetRotation()', kind: 'method', detail: 'Retorna rotação {x, y, z} em radianos' },
  { label: ':SetRotation(rx, ry, rz)', insertText: ':SetRotation(0, 0, 0)', kind: 'method', detail: 'Define a rotação em radianos' },
  { label: ':Rotate(dx, dy, dz)', insertText: ':Rotate(0, 0.05, 0)', kind: 'method', detail: 'Gira o objeto incrementalmente' },
  { label: ':GetScale()', insertText: ':GetScale()', kind: 'method', detail: 'Retorna escala {x, y, z}' },
  { label: ':SetScale(sx, sy, sz)', insertText: ':SetScale(1, 1, 1)', kind: 'method', detail: 'Define a escala do objeto' },
  { label: ':LookAt(x, y, z)', insertText: ':LookAt(0, 0, 0)', kind: 'method', detail: 'Orienta o objeto na direção do ponto' },
  { label: ':SetVisible(visible)', insertText: ':SetVisible(true)', kind: 'method', detail: 'Mostra ou oculta o objeto' },
  { label: ':ApplyImpulse(x, y, z)', insertText: ':ApplyImpulse(0, 5, 0)', kind: 'method', detail: 'Aplica impulso físico ao corpo rígido' },
  { label: ':SetVelocity(vx, vy, vz)', insertText: ':SetVelocity(0, 0, 0)', kind: 'method', detail: 'Define velocidade linear da física' },
  { label: ':GetVelocity()', insertText: ':GetVelocity()', kind: 'method', detail: 'Obtém velocidade linear atual' },
  { label: ':MoveAndCollide(dx, dy, dz)', insertText: ':MoveAndCollide(0, 0, 0, true)', kind: 'method', detail: 'Move com detecção e deslize de colisão' },
  { label: ':IsGrounded()', insertText: ':IsGrounded()', kind: 'method', detail: 'Retorna true se o corpo está no chão' },
  { label: ':IsColliding(otherId)', insertText: ':IsColliding()', kind: 'method', detail: 'Verifica se está colidindo' },
  { label: ':SetColor(hex)', insertText: ':SetColor("#35d6c8")', kind: 'method', detail: 'Altera a cor do material do objeto' },
  { label: ':SetLight(props)', insertText: ':SetLight({ intensity = 2.0, color = "#ffffff" })', kind: 'method', detail: 'Modifica intensidade e cor de uma luz' },
  { label: ':SetParticles(props)', insertText: ':SetParticles({ active = true, burst = 20 })', kind: 'method', detail: 'Controla emissor de partículas' },
  { label: ':SetAIState(state)', insertText: ':SetAIState("patrol")', kind: 'method', detail: 'Altera o estado da IA do NPC' },
  { label: ':GetAIState()', insertText: ':GetAIState()', kind: 'method', detail: 'Lê o estado atual da IA do NPC' },
  { label: ':SetAITarget(targetId, speed)', insertText: ':SetAITarget(nil, 3.0)', kind: 'method', detail: 'Define alvo e velocidade da IA' },
  { label: ':SetText(text)', insertText: ':SetText("Texto")', kind: 'method', detail: 'Atualiza o texto de um controle UI 2D' },
  { label: ':GetText()', insertText: ':GetText()', kind: 'method', detail: 'Obtém o texto de um controle UI 2D' },
  { label: ':SetValue(num)', insertText: ':SetValue(50)', kind: 'method', detail: 'Atualiza valor de ProgressBar/Slider' },
  { label: ':GetValue()', insertText: ':GetValue()', kind: 'method', detail: 'Lê o valor de ProgressBar/Slider' },
  { label: ':SetFOV(fov)', insertText: ':SetFOV(60)', kind: 'method', detail: 'Define FOV se o objeto for câmera' },
  { label: ':SetActiveCamera()', insertText: ':SetActiveCamera()', kind: 'method', detail: 'Ativa esta câmera como principal' },
  // Subsystems
  { label: 'Vector3.new', insertText: 'Vector3.new(0, 0, 0)', kind: 'api', detail: 'Cria um vetor 3D imutável' },
  { label: 'Input:IsKeyDown', insertText: 'Input:IsKeyDown("KeyW")', kind: 'method', detail: 'Verifica se uma tecla está pressionada' },
  { label: 'Input:GetMobileVector', insertText: 'Input:GetMobileVector()', kind: 'method', detail: 'Retorna {x, y, vertical} do joystick mobile' },
  { label: 'Physics:Raycast', insertText: 'Physics:Raycast(0, 2, 0, 0, -1, 0, 50)', kind: 'method', detail: 'Executa raycast físico no mundo' },
  { label: 'Physics:GetTerrainHeight', insertText: 'Physics:GetTerrainHeight(0, 0)', kind: 'method', detail: 'Retorna a altura do terreno em (x, z)' },
  { label: 'Camera:Shake', insertText: 'Camera:Shake(0.35, 0.25)', kind: 'method', detail: 'Aplica tremor cinematográfico na câmera' },
  { label: 'Camera:SetActive', insertText: 'Camera:SetActive("Camera")', kind: 'method', detail: 'Troca a câmera ativa pelo ID ou nome' },
  { label: 'Audio:Play', insertText: 'Audio:Play("Som", 1.0, false)', kind: 'method', detail: 'Reproduz um clipe de áudio do projeto' },
  { label: 'Audio:Stop', insertText: 'Audio:Stop("Som")', kind: 'method', detail: 'Interrompe um clipe de áudio' },
  { label: 'Animation:Play', insertText: 'Animation:Play("Ação 1", 1.0, true)', kind: 'method', detail: 'Reproduz uma animação por nome/ID' },
  { label: 'Animation:Stop', insertText: 'Animation:Stop()', kind: 'method', detail: 'Para a animação atual' },
  { label: 'World:SetFog', insertText: 'World:SetFog(true, "#101622", 0.02)', kind: 'method', detail: 'Configura neblina atmosférica' },
  { label: 'World:SetBloom', insertText: 'World:SetBloom(true, 0.5, 0.85)', kind: 'method', detail: 'Configura efeito Bloom pós-processamento' },
  { label: 'World:SetExposure', insertText: 'World:SetExposure(1.0)', kind: 'method', detail: 'Ajusta exposição da cena' },
  { label: 'Time.deltaTime', insertText: 'Time.deltaTime', kind: 'api', detail: 'Tempo decorrido do último frame (s)' },
  { label: 'Time.elapsed', insertText: 'Time.elapsed', kind: 'api', detail: 'Tempo total de execução (s)' },
  { label: 'task.delay', insertText: 'task.delay(1.0, function()\n\t\nend)', kind: 'stdlib', detail: 'Agenda uma função após N segundos' },
  // Stdlib + keywords
  ...LUAU_STDLIB.map((s) => ({ label: s, insertText: s, kind: 'stdlib' as const, detail: 'Biblioteca padrão Luau' })),
  ...LUAU_KEYWORDS.map((k) => ({ label: k, insertText: k, kind: 'keyword' as const, detail: 'Palavra-chave Luau' })),
  ...LUAU_TYPES.map((t) => ({ label: t, insertText: t, kind: 'type' as const, detail: 'Tipo Luau' })),
];

export const LUAU_TEMPLATES: LuauTemplate[] = [
  {
    id: 'basic',
    name: 'Script Básico',
    description: 'Ciclo Start e Update pronto para qualquer objeto.',
    runContext: 'shared',
    source: `-- Script Luau (ORVIA ENGINE)
local speed: number = 1.2

function Start()
\tif script.object then
\t\tprint("Script iniciado em: " .. script.object.name)
\tend
end

function Update(dt: number)
\tlocal obj = script.object
\tif not obj then return end
\tobj:Rotate(0, speed * dt, 0)
end
`,
  },
  {
    id: 'player',
    name: 'Controlador de Player',
    description: 'Movimento WASD + Joystick Mobile + Pulo físico.',
    runContext: 'client',
    source: `-- Controlador de Jogador (Luau)
local moveSpeed: number = 6.5
local jumpForce: number = 7.2

function Start()
\tprint("Player pronto! Use WASD ou Joystick.")
end

function Update(dt: number)
\tlocal player = script.object
\tif not player then return end

\tlocal dx = 0
\tlocal dz = 0
\tif Input:IsKeyDown("KeyA") or Input:IsKeyDown("ArrowLeft") then dx -= 1 end
\tif Input:IsKeyDown("KeyD") or Input:IsKeyDown("ArrowRight") then dx += 1 end
\tif Input:IsKeyDown("KeyW") or Input:IsKeyDown("ArrowUp") then dz -= 1 end
\tif Input:IsKeyDown("KeyS") or Input:IsKeyDown("ArrowDown") then dz += 1 end

\tlocal mob = Input:GetMobileVector()
\tif math.abs(mob.x) > 0.05 or math.abs(mob.y) > 0.05 then
\t\tdx += mob.x
\t\tdz -= mob.y
\tend

\tif dx ~= 0 or dz ~= 0 then
\t\tlocal len = math.sqrt(dx * dx + dz * dz)
\t\tplayer:MoveAndCollide((dx / len) * moveSpeed * dt, 0, (dz / len) * moveSpeed * dt, true)
\tend
end

function OnKeyDown(key: string)
\tif key == "Space" and script.object and script.object:IsGrounded() then
\t\tscript.object:ApplyImpulse(0, jumpForce, 0)
\tend
end
`,
  },
  {
    id: 'npc_ai',
    name: 'IA de NPC (Patrulha / Perseguir)',
    description: 'Detecta o Player por distância e alterna estados da IA.',
    runContext: 'server',
    source: `-- IA de NPC (Servidor - Luau)
local chaseRange: number = 8.0
local patrolSpeed: number = 2.8

function Start()
\tif script.object then
\t\tscript.object:SetAIState("patrol")
\tend
end

function Update(dt: number)
\tlocal npc = script.object
\tlocal player = game:GetPlayer()
\tif not npc or not player then return end

\tlocal p1 = npc:GetPosition()
\tlocal p2 = player:GetPosition()
\tlocal dist = math.sqrt((p2.x - p1.x)^2 + (p2.z - p1.z)^2)

\tif dist <= chaseRange then
\t\tif npc:GetAIState() ~= "chase" then
\t\t\tnpc:SetAIState("chase")
\t\t\tnpc:SetAITarget(player.id, patrolSpeed * 1.4)
\t\t\tprint("NPC perseguindo Player!")
\t\tend
\telse
\t\tif npc:GetAIState() ~= "patrol" then
\t\t\tnpc:SetAIState("patrol")
\t\t\tnpc:SetAITarget(nil, patrolSpeed)
\t\tend
\tend
end
`,
  },
  {
    id: 'light_pulse',
    name: 'Luz Pulsante',
    description: 'Anima intensidade e cor de uma luz em tempo real.',
    runContext: 'client',
    source: `-- Luz Dinâmica (Luau)
local baseIntensity: number = 2.4
local pulseAmp: number = 1.1
local pulseSpeed: number = 3.2

function Update(dt: number)
\tlocal obj = script.object
\tif not obj then return end
\tlocal wave = math.sin(Time.elapsed * pulseSpeed)
\tobj:SetLight({ intensity = baseIntensity + wave * pulseAmp })
end
`,
  },
  {
    id: 'ui_score',
    name: 'Interface / Pontuação',
    description: 'Atualiza texto UI 2D e escuta eventos remotos.',
    runContext: 'client',
    source: `-- Interface UI 2D (Cliente - Luau)
local score: number = 0

function Start()
\tif script.object then
\t\tscript.object:SetText("Pontos: 0")
\tend
\tOrvia.Remote.OnClientEvent("AddScore", function(payload)
\t\tlocal delta = (type(payload) == "table" and payload.points) or 1
\t\tscore += delta
\t\tif script.object then
\t\t\tscript.object:SetText("Pontos: " .. tostring(score))
\t\tend
\tend)
end
`,
  },
  {
    id: 'remote_server',
    name: 'Servidor (RemoteEvent)',
    description: 'Recebe comandos do cliente e valida no servidor isolado.',
    runContext: 'server',
    source: `-- Script de Servidor (VM Isolada - Luau)
function Start()
\tprint("Servidor Luau ativo e isolado.")
\tOrvia.Remote.OnServerEvent("Ping", function(payload)
\t\tprint("Ping recebido do cliente!")
\t\tOrvia.Remote.FireClient("AddScore", { points = 10 })
\tend)
end
`,
  },
];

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

    // String ("...", '...', `...`)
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

    // Multi-char & single-char operators / punctuation
    if (/[=:+\-*/%^#<>~.,;(){}[\]]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[=:+\-*/%^#<>~.,;(){}[\]]/.test(line[j]) && !/^[-\[\]"'`]$/.test(line[j])) {
        // Stop before `--` comment or `[[` string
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
