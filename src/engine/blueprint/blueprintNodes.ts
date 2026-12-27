import type {
  BlueprintGraph,
  BlueprintNode,
  BlueprintPinType,
  BlueprintVariableType,
  ID,
  Vec3,
} from '../../types';
import { uid } from '../../lib/utils';

export type BlueprintNodeCategory =
  | 'event'
  | 'flow'
  | 'variable'
  | 'function'
  | 'action'
  | 'pure';

export interface BlueprintPinDef {
  key: string;
  label: string;
  type: BlueprintPinType;
  defaultValue?: boolean | number | string | Vec3;
}

export interface BlueprintNodeDef {
  type: string;
  title: string;
  subtitle?: string;
  category: BlueprintNodeCategory;
  width: number;
  inputs: BlueprintPinDef[];
  outputs: BlueprintPinDef[];
  defaults: Record<string, any>;
  description: string;
}

export const PIN_TYPE_COLORS: Record<BlueprintPinType, string> = {
  exec: '#f8fafc',
  boolean: '#ef4444',
  number: '#4ade80',
  string: '#e879f9',
  vec3: '#facc15',
  object: '#38bdf8',
};

export const PIN_TYPE_LABELS: Record<BlueprintPinType, string> = {
  exec: 'Execução',
  boolean: 'Booleano',
  number: 'Número',
  string: 'Texto',
  vec3: 'Vetor 3D',
  object: 'Objeto',
};

export const CATEGORY_META: Record<BlueprintNodeCategory, { label: string; headerBg: string; border: string }> = {
  event: { label: 'Eventos', headerBg: '#881b25', border: '#ef4444' },
  flow: { label: 'Controle de Fluxo', headerBg: '#303b4c', border: '#94a3b8' },
  variable: { label: 'Variáveis & Dados', headerBg: '#4c2889', border: '#a78bfa' },
  function: { label: 'Funções', headerBg: '#0f6266', border: '#2dd4bf' },
  action: { label: 'Ações da Engine', headerBg: '#1d4b8f', border: '#60a5fa' },
  pure: { label: 'Matemática & Consultas', headerBg: '#1c6334', border: '#4ade80' },
};

export const BLUEPRINT_NODE_DEFS: Record<string, BlueprintNodeDef> = {
  /* ------------------------------ Events ------------------------------ */
  event_begin_play: {
    type: 'event_begin_play',
    title: 'Event BeginPlay',
    subtitle: 'Ao Iniciar',
    category: 'event',
    width: 210,
    inputs: [],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: {},
    description: 'Disparado uma vez quando o Play Mode começa.',
  },
  event_tick: {
    type: 'event_tick',
    title: 'Event Tick',
    subtitle: 'Cada Frame',
    category: 'event',
    width: 210,
    inputs: [],
    outputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'deltaTime', label: 'Delta Seconds', type: 'number' },
    ],
    defaults: {},
    description: 'Executado continuamente a cada frame com o tempo delta.',
  },
  event_key_input: {
    type: 'event_key_input',
    title: 'Tecla Pressionada (Loop)',
    subtitle: 'Input Contínuo',
    category: 'event',
    width: 230,
    inputs: [],
    outputs: [
      { key: 'exec', label: 'Enquanto Ativa', type: 'exec' },
      { key: 'pressed', label: 'Pressionada', type: 'boolean' },
    ],
    defaults: { key: 'KeyW' },
    description: 'Dispara todo frame enquanto a tecla selecionada estiver segura.',
  },
  event_key_pressed: {
    type: 'event_key_pressed',
    title: 'Ao Pressionar Tecla',
    subtitle: 'Input Único',
    category: 'event',
    width: 220,
    inputs: [],
    outputs: [{ key: 'exec', label: 'Ao Apertar', type: 'exec' }],
    defaults: { key: 'Space' },
    description: 'Dispara uma única vez no momento em que a tecla é pressionada.',
  },
  event_collision: {
    type: 'event_collision',
    title: 'Event Hit (Colisão)',
    subtitle: 'Física',
    category: 'event',
    width: 225,
    inputs: [],
    outputs: [
      { key: 'exec', label: 'Ao Colidir', type: 'exec' },
      { key: 'otherObject', label: 'Outro Objeto', type: 'object' },
      { key: 'impulse', label: 'Impulso', type: 'number' },
    ],
    defaults: {},
    description: 'Disparado quando o objeto alvo colide fisicamente na cena.',
  },
  event_trigger: {
    type: 'event_trigger',
    title: 'On Overlap (Gatilho)',
    subtitle: 'Zona / Trigger',
    category: 'event',
    width: 225,
    inputs: [],
    outputs: [
      { key: 'exec', label: 'Ao Entrar', type: 'exec' },
      { key: 'otherObject', label: 'Outro Objeto', type: 'object' },
    ],
    defaults: {},
    description: 'Disparado quando um objeto entra em sobreposição de gatilho.',
  },
  event_custom: {
    type: 'event_custom',
    title: 'Custom Event',
    subtitle: 'Evento Personalizado',
    category: 'event',
    width: 220,
    inputs: [],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { eventName: 'MeuEvento' },
    description: 'Evento nomeado que pode ser chamado por qualquer bloco Call Custom Event.',
  },
  event_ai_state: {
    type: 'event_ai_state',
    title: 'On AI State Changed',
    subtitle: 'NPC / IA',
    category: 'event',
    width: 230,
    inputs: [],
    outputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'agent', label: 'NPC', type: 'object' },
      { key: 'newState', label: 'Novo Estado', type: 'string' },
    ],
    defaults: { targetId: '' },
    description: 'Disparado quando um agente de IA muda de estado (idle, patrol, chase, attack, flee).',
  },

  /* --------------------------- Flow Control --------------------------- */
  flow_branch: {
    type: 'flow_branch',
    title: 'Branch',
    subtitle: 'If / Else',
    category: 'flow',
    width: 205,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'condition', label: 'Condição', type: 'boolean', defaultValue: true },
    ],
    outputs: [
      { key: 'true', label: 'True', type: 'exec' },
      { key: 'false', label: 'False', type: 'exec' },
    ],
    defaults: { condition: true },
    description: 'Desvia o fluxo de execução conforme a condição booleana.',
  },
  flow_sequence: {
    type: 'flow_sequence',
    title: 'Sequence',
    subtitle: 'Execução em Ordem',
    category: 'flow',
    width: 195,
    inputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    outputs: [
      { key: 'then0', label: 'Then 0', type: 'exec' },
      { key: 'then1', label: 'Then 1', type: 'exec' },
      { key: 'then2', label: 'Then 2', type: 'exec' },
    ],
    defaults: {},
    description: 'Executa múltiplas saídas em sequência (0 → 1 → 2).',
  },
  flow_flipflop: {
    type: 'flow_flipflop',
    title: 'FlipFlop',
    subtitle: 'Alternar A / B',
    category: 'flow',
    width: 195,
    inputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    outputs: [
      { key: 'a', label: 'A', type: 'exec' },
      { key: 'b', label: 'B', type: 'exec' },
      { key: 'isA', label: 'Is A', type: 'boolean' },
    ],
    defaults: {},
    description: 'Alterna entre A e B a cada execução recebida.',
  },
  flow_do_once: {
    type: 'flow_do_once',
    title: 'DoOnce',
    subtitle: 'Executar 1x',
    category: 'flow',
    width: 205,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'reset', label: 'Reset', type: 'exec' },
    ],
    outputs: [{ key: 'completed', label: 'Completed', type: 'exec' }],
    defaults: { startClosed: false },
    description: 'Permite a passagem apenas uma vez até receber Reset.',
  },
  flow_gate: {
    type: 'flow_gate',
    title: 'Gate',
    subtitle: 'Portão Lógico',
    category: 'flow',
    width: 200,
    inputs: [
      { key: 'enter', label: 'Enter', type: 'exec' },
      { key: 'open', label: 'Open', type: 'exec' },
      { key: 'close', label: 'Close', type: 'exec' },
      { key: 'toggle', label: 'Toggle', type: 'exec' },
    ],
    outputs: [{ key: 'exit', label: 'Exit', type: 'exec' }],
    defaults: { startClosed: false },
    description: 'Abre ou fecha a passagem do fluxo de execução.',
  },
  flow_for_loop: {
    type: 'flow_for_loop',
    title: 'ForLoop',
    subtitle: 'Repetição',
    category: 'flow',
    width: 215,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'firstIndex', label: 'First Index', type: 'number', defaultValue: 0 },
      { key: 'lastIndex', label: 'Last Index', type: 'number', defaultValue: 3 },
    ],
    outputs: [
      { key: 'loopBody', label: 'Loop Body', type: 'exec' },
      { key: 'index', label: 'Index', type: 'number' },
      { key: 'completed', label: 'Completed', type: 'exec' },
    ],
    defaults: { firstIndex: 0, lastIndex: 3 },
    description: 'Repete Loop Body do índice inicial ao final e depois dispara Completed.',
  },
  flow_delay: {
    type: 'flow_delay',
    title: 'Delay',
    subtitle: 'Temporizador',
    category: 'flow',
    width: 210,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'duration', label: 'Duração (s)', type: 'number', defaultValue: 1.0 },
    ],
    outputs: [{ key: 'completed', label: 'Completed', type: 'exec' }],
    defaults: { duration: 1.0 },
    description: 'Pausa esta ramificação pelo tempo especificado antes de continuar.',
  },

  /* ---------------------------- Variables ----------------------------- */
  var_get: {
    type: 'var_get',
    title: 'Get Variável',
    category: 'variable',
    width: 195,
    inputs: [],
    outputs: [{ key: 'value', label: 'Valor', type: 'number' }],
    defaults: { varId: '' },
    description: 'Lê o valor atual de uma variável do Blueprint.',
  },
  var_set: {
    type: 'var_set',
    title: 'Set Variável',
    category: 'variable',
    width: 215,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'value', label: 'Novo Valor', type: 'number', defaultValue: 0 },
    ],
    outputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'value', label: 'Valor', type: 'number' },
    ],
    defaults: { varId: '', value: 0 },
    description: 'Grava um novo valor em uma variável do Blueprint em tempo real.',
  },
  const_number: {
    type: 'const_number',
    title: 'Constante Numérica',
    category: 'variable',
    width: 185,
    inputs: [],
    outputs: [{ key: 'value', label: 'Float', type: 'number' }],
    defaults: { value: 1 },
    description: 'Valor numérico fixo.',
  },
  const_boolean: {
    type: 'const_boolean',
    title: 'Constante Booleana',
    category: 'variable',
    width: 185,
    inputs: [],
    outputs: [{ key: 'value', label: 'Bool', type: 'boolean' }],
    defaults: { value: true },
    description: 'Verdadeiro ou falso fixo.',
  },
  const_string: {
    type: 'const_string',
    title: 'Constante Texto',
    category: 'variable',
    width: 205,
    inputs: [],
    outputs: [{ key: 'value', label: 'String', type: 'string' }],
    defaults: { value: 'Orvia Engine' },
    description: 'Texto fixo.',
  },
  const_vec3: {
    type: 'const_vec3',
    title: 'Constante Vetor 3D',
    category: 'variable',
    width: 225,
    inputs: [],
    outputs: [{ key: 'value', label: 'Vector', type: 'vec3' }],
    defaults: { x: 0, y: 1, z: 0 },
    description: 'Vetor [X, Y, Z] constante.',
  },

  /* ------------------------- Custom Functions ------------------------- */
  func_entry: {
    type: 'func_entry',
    title: 'Função (Entrada)',
    category: 'function',
    width: 215,
    inputs: [],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { funcId: '' },
    description: 'Ponto de entrada de uma função personalizada reutilizável.',
  },
  func_call: {
    type: 'func_call',
    title: 'Chamar Função',
    category: 'function',
    width: 215,
    inputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { funcId: '' },
    description: 'Executa a função personalizada definida no Blueprint.',
  },
  func_trigger_event: {
    type: 'func_trigger_event',
    title: 'Disparar Custom Event',
    category: 'function',
    width: 220,
    inputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { eventName: 'MeuEvento' },
    description: 'Dispara um Custom Event em todos os Blueprints ativos da cena.',
  },

  /* -------------------------- Engine Actions -------------------------- */
  fn_move: {
    type: 'fn_move',
    title: 'Add Actor Offset',
    subtitle: 'Mover Objeto',
    category: 'action',
    width: 235,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Alvo', type: 'object' },
      { key: 'delta', label: 'Deslocamento', type: 'vec3', defaultValue: [0, 0, -2] },
      { key: 'speed', label: 'Multiplicador', type: 'number', defaultValue: 1 },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', delta: [0, 0, -2], speed: 1, useDeltaTime: true },
    description: 'Move o objeto no espaço (multiplicado por delta time quando ativado).',
  },
  fn_set_position: {
    type: 'fn_set_position',
    title: 'Set Actor Location',
    subtitle: 'Definir Posição',
    category: 'action',
    width: 235,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Alvo', type: 'object' },
      { key: 'location', label: 'Posição XYZ', type: 'vec3', defaultValue: [0, 0, 0] },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', location: [0, 0, 0] },
    description: 'Define a posição exata do objeto na cena e física.',
  },
  fn_rotate: {
    type: 'fn_rotate',
    title: 'Add Actor Rotation',
    subtitle: 'Girar Objeto',
    category: 'action',
    width: 235,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Alvo', type: 'object' },
      { key: 'deltaRot', label: 'Rotação (rad/s)', type: 'vec3', defaultValue: [0, 1.5, 0] },
      { key: 'speed', label: 'Multiplicador', type: 'number', defaultValue: 1 },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', deltaRot: [0, 1.5, 0], speed: 1, useDeltaTime: true },
    description: 'Gira o objeto continuamente em torno dos eixos XYZ.',
  },
  fn_set_rotation: {
    type: 'fn_set_rotation',
    title: 'Set Actor Rotation',
    subtitle: 'Definir Rotação',
    category: 'action',
    width: 230,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Alvo', type: 'object' },
      { key: 'rotation', label: 'Rotação (rad)', type: 'vec3', defaultValue: [0, 0, 0] },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', rotation: [0, 0, 0] },
    description: 'Define a rotação Euler exata do objeto.',
  },
  fn_set_scale: {
    type: 'fn_set_scale',
    title: 'Set Actor Scale 3D',
    subtitle: 'Definir Escala',
    category: 'action',
    width: 225,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Alvo', type: 'object' },
      { key: 'scale', label: 'Escala XYZ', type: 'vec3', defaultValue: [1, 1, 1] },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', scale: [1, 1, 1] },
    description: 'Altera a escala 3D ou 2D do objeto.',
  },
  fn_apply_impulse: {
    type: 'fn_apply_impulse',
    title: 'Add Impulse',
    subtitle: 'Impulso Físico',
    category: 'action',
    width: 225,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Alvo', type: 'object' },
      { key: 'impulse', label: 'Força XYZ', type: 'vec3', defaultValue: [0, 6, 0] },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', impulse: [0, 6, 0] },
    description: 'Aplica um impulso físico instantâneo (ex: pulo ou empurrão).',
  },
  fn_set_visible: {
    type: 'fn_set_visible',
    title: 'Set Visibility',
    subtitle: 'Visibilidade',
    category: 'action',
    width: 215,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Alvo', type: 'object' },
      { key: 'visible', label: 'Visível', type: 'boolean', defaultValue: true },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', visible: true },
    description: 'Mostra ou oculta o objeto na renderização em tempo real.',
  },
  fn_set_ai_state: {
    type: 'fn_set_ai_state',
    title: 'Set AI State',
    subtitle: 'Máquina de Estados IA',
    category: 'action',
    width: 230,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'NPC', type: 'object' },
      { key: 'state', label: 'Estado', type: 'string', defaultValue: 'chase' },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', state: 'chase' },
    description: 'Altera o estado do AI Agent (idle, patrol, chase, attack, flee).',
  },
  fn_set_ai_target: {
    type: 'fn_set_ai_target',
    title: 'Set AI Target & Speed',
    subtitle: 'NPC / IA',
    category: 'action',
    width: 235,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'NPC', type: 'object' },
      { key: 'chaseTarget', label: 'Alvo', type: 'object' },
      { key: 'speed', label: 'Velocidade', type: 'number', defaultValue: 3.5 },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', chaseTargetId: '', speed: 3.5 },
    description: 'Define em tempo real qual objeto o NPC persegue e sua velocidade.',
  },
  fn_set_player: {
    type: 'fn_set_player',
    title: 'Set Player Controller',
    subtitle: 'Player',
    category: 'action',
    width: 240,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Objeto Player', type: 'object' },
      { key: 'speed', label: 'Velocidade', type: 'number', defaultValue: 4.4 },
      { key: 'jumpForce', label: 'Força Pulo', type: 'number', defaultValue: 5.8 },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', speed: 4.4, jumpForce: 5.8 },
    description: 'Define o objeto controlado pelo jogador e ajusta velocidade e pulo ao vivo.',
  },
  fn_look_at: {
    type: 'fn_look_at',
    title: 'Look At Target',
    subtitle: 'Orientação',
    category: 'action',
    width: 235,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Objeto', type: 'object' },
      { key: 'lookAtObj', label: 'Olhar Objeto', type: 'object' },
      { key: 'lookAtPos', label: 'Ou Posição', type: 'vec3', defaultValue: [0, 0, 0] },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', lookAtPos: [0, 0, 0] },
    description: 'Faz o objeto (ou câmera/NPC) olhar diretamente para outro objeto ou coordenada.',
  },
  fn_spawn_object: {
    type: 'fn_spawn_object',
    title: 'Spawn Object (Clone)',
    subtitle: 'Instanciar na Cena',
    category: 'action',
    width: 240,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'template', label: 'Modelo / Base', type: 'object' },
      { key: 'location', label: 'Posição Spawn', type: 'vec3', defaultValue: [0, 2, 0] },
    ],
    outputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'spawned', label: 'Spawned', type: 'object' },
    ],
    defaults: { templateId: '', location: [0, 2, 0] },
    description: 'Clona e instancia um objeto da cena na posição informada com física ativa.',
  },
  fn_destroy_object: {
    type: 'fn_destroy_object',
    title: 'Destroy Object',
    subtitle: 'Remover em Jogo',
    category: 'action',
    width: 215,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Alvo', type: 'object' },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '' },
    description: 'Remove/desativa um objeto e seu corpo físico durante a execução do jogo.',
  },
  fn_set_velocity: {
    type: 'fn_set_velocity',
    title: 'Set Physics Velocity',
    subtitle: 'Física',
    category: 'action',
    width: 235,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Alvo', type: 'object' },
      { key: 'velocity', label: 'Velocidade XYZ', type: 'vec3', defaultValue: [0, 5, 0] },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', velocity: [0, 5, 0] },
    description: 'Define a velocidade linear exata do corpo rígido na física.',
  },
  fn_set_physics: {
    type: 'fn_set_physics',
    title: 'Set Physics Properties',
    subtitle: 'Física',
    category: 'action',
    width: 235,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Alvo', type: 'object' },
      { key: 'useGravity', label: 'Gravidade', type: 'boolean', defaultValue: true },
      { key: 'isStatic', label: 'Estático', type: 'boolean', defaultValue: false },
      { key: 'mass', label: 'Massa', type: 'number', defaultValue: 1 },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', useGravity: true, isStatic: false, mass: 1 },
    description: 'Configura gravidade, modo estático e massa física em tempo real.',
  },
  fn_raycast: {
    type: 'fn_raycast',
    title: 'Line Trace (Raycast)',
    subtitle: 'Física / Colisão',
    category: 'action',
    width: 250,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'origin', label: 'Origem', type: 'vec3', defaultValue: [0, 1, 0] },
      { key: 'direction', label: 'Direção', type: 'vec3', defaultValue: [0, 0, -1] },
      { key: 'maxDistance', label: 'Alcance', type: 'number', defaultValue: 50 },
      { key: 'ignore', label: 'Ignorar', type: 'object' },
    ],
    outputs: [
      { key: 'hitExec', label: 'On Hit', type: 'exec' },
      { key: 'missExec', label: 'On Miss', type: 'exec' },
      { key: 'hitObject', label: 'Hit Object', type: 'object' },
      { key: 'hitPoint', label: 'Hit Point', type: 'vec3' },
      { key: 'distance', label: 'Distância', type: 'number' },
      { key: 'didHit', label: 'Acertou', type: 'boolean' },
    ],
    defaults: { origin: [0, 1, 0], direction: [0, 0, -1], maxDistance: 50 },
    description: 'Dispara um raio físico na cena e retorna objeto atingido, ponto e distância.',
  },
  fn_vfx_particles: {
    type: 'fn_vfx_particles',
    title: 'Control VFX Particles',
    subtitle: 'Partículas / VFX',
    category: 'action',
    width: 245,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Emissor VFX', type: 'object' },
      { key: 'active', label: 'Ativo', type: 'boolean', defaultValue: true },
      { key: 'burstCount', label: 'Rajada (Burst)', type: 'number', defaultValue: 24 },
      { key: 'rate', label: 'Taxa/s', type: 'number', defaultValue: 30 },
      { key: 'color', label: 'Cor', type: 'string', defaultValue: '#35d6c8' },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', active: true, burstCount: 24, rate: 30, color: '#35d6c8' },
    description: 'Dispara rajadas (burst), ativa/pausa emissão e altera taxa e cor de partículas VFX.',
  },
  fn_set_light: {
    type: 'fn_set_light',
    title: 'Set Light Intensity & Color',
    subtitle: 'Iluminação',
    category: 'action',
    width: 240,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Luz', type: 'object' },
      { key: 'intensity', label: 'Intensidade', type: 'number', defaultValue: 2.5 },
      { key: 'color', label: 'Cor Hex', type: 'string', defaultValue: '#ffffff' },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', intensity: 2.5, color: '#ffffff' },
    description: 'Ajusta intensidade e cor de uma luz da cena durante o jogo.',
  },
  fn_set_material_color: {
    type: 'fn_set_material_color',
    title: 'Set Material Color',
    subtitle: 'Cor do Material',
    category: 'action',
    width: 225,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Alvo', type: 'object' },
      { key: 'color', label: 'Cor Hex', type: 'string', defaultValue: '#35d6c8' },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', color: '#35d6c8' },
    description: 'Muda dinamicamente a cor do material do objeto.',
  },
  fn_play_sound: {
    type: 'fn_play_sound',
    title: 'Play Sound 2D',
    subtitle: 'Áudio',
    category: 'action',
    width: 230,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'volume', label: 'Volume', type: 'number', defaultValue: 1 },
      { key: 'loop', label: 'Loop', type: 'boolean', defaultValue: false },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { clipId: '', volume: 1, loop: false },
    description: 'Reproduz um clipe de áudio do projeto com controle de volume e loop.',
  },
  fn_stop_sound: {
    type: 'fn_stop_sound',
    title: 'Stop Sound',
    subtitle: 'Áudio',
    category: 'action',
    width: 210,
    inputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { clipId: '' },
    description: 'Interrompe imediatamente um som em reprodução.',
  },
  fn_set_master_volume: {
    type: 'fn_set_master_volume',
    title: 'Set Master Volume',
    subtitle: 'Áudio Global',
    category: 'action',
    width: 220,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'volume', label: 'Volume (0–2)', type: 'number', defaultValue: 1 },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { volume: 1 },
    description: 'Ajusta o volume geral do mixer de áudio da Engine.',
  },
  fn_play_animation: {
    type: 'fn_play_animation',
    title: 'Play Animation',
    subtitle: 'Animação',
    category: 'action',
    width: 225,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'speed', label: 'Velocidade', type: 'number', defaultValue: 1 },
      { key: 'loop', label: 'Loop', type: 'boolean', defaultValue: true },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { actionId: '', speed: 1, loop: true },
    description: 'Seleciona e reproduz uma Ação de keyframes na timeline em tempo real.',
  },
  fn_set_expression: {
    type: 'fn_set_expression',
    title: 'Set Character Expression',
    subtitle: 'Rig / Facial',
    category: 'action',
    width: 235,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'target', label: 'Personagem', type: 'object' },
      { key: 'weight', label: 'Peso (0–1)', type: 'number', defaultValue: 1 },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { targetId: '', expression: 'smile', weight: 1 },
    description: 'Aplica expressão facial/blendshape em tempo real ao personagem.',
  },
  fn_set_active_camera: {
    type: 'fn_set_active_camera',
    title: 'Set Active Camera',
    subtitle: 'Câmera',
    category: 'action',
    width: 225,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'camera', label: 'Câmera', type: 'object' },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { cameraId: '' },
    description: 'Alterna a câmera ativa do jogo em tempo real.',
  },
  fn_set_camera_fov: {
    type: 'fn_set_camera_fov',
    title: 'Set Camera FOV',
    subtitle: 'Câmera',
    category: 'action',
    width: 225,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'camera', label: 'Câmera', type: 'object' },
      { key: 'fov', label: 'FOV (°)', type: 'number', defaultValue: 60 },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { cameraId: '', fov: 60 },
    description: 'Altera dinamicamente o campo de visão (zoom) da câmera.',
  },
  fn_camera_shake: {
    type: 'fn_camera_shake',
    title: 'Camera Shake',
    subtitle: 'Câmera / Impacto',
    category: 'action',
    width: 225,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'intensity', label: 'Intensidade', type: 'number', defaultValue: 0.35 },
      { key: 'duration', label: 'Duração (s)', type: 'number', defaultValue: 0.4 },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { intensity: 0.35, duration: 0.4 },
    description: 'Aplica tremor real à câmera ativa com decaimento suave.',
  },
  fn_print_string: {
    type: 'fn_print_string',
    title: 'Print String',
    subtitle: 'Log / Debug',
    category: 'action',
    width: 230,
    inputs: [
      { key: 'exec', label: 'Exec', type: 'exec' },
      { key: 'message', label: 'Mensagem', type: 'string', defaultValue: 'Olá do Blueprint!' },
    ],
    outputs: [{ key: 'exec', label: 'Exec', type: 'exec' }],
    defaults: { message: 'Olá do Blueprint!' },
    description: 'Exibe uma mensagem de diagnóstico no Console da Engine e no Blueprint.',
  },

  /* ----------------------- Pure Queries & Math ------------------------ */
  pure_self: {
    type: 'pure_self',
    title: 'Self (Objeto Alvo)',
    category: 'pure',
    width: 195,
    inputs: [],
    outputs: [{ key: 'object', label: 'Self', type: 'object' }],
    defaults: {},
    description: 'Retorna a referência ao objeto dono deste Blueprint.',
  },
  pure_get_player: {
    type: 'pure_get_player',
    title: 'Get Player Object',
    category: 'pure',
    width: 215,
    inputs: [],
    outputs: [
      { key: 'player', label: 'Player', type: 'object' },
      { key: 'location', label: 'Posição', type: 'vec3' },
    ],
    defaults: {},
    description: 'Retorna a referência e a posição atual do Player ativo na cena.',
  },
  pure_get_object: {
    type: 'pure_get_object',
    title: 'Get Scene Object',
    category: 'pure',
    width: 210,
    inputs: [],
    outputs: [{ key: 'object', label: 'Objeto', type: 'object' }],
    defaults: { objectId: '' },
    description: 'Retorna a referência a um objeto específico da cena.',
  },
  pure_find_object: {
    type: 'pure_find_object',
    title: 'Find Object (Name / Tag)',
    category: 'pure',
    width: 225,
    inputs: [],
    outputs: [
      { key: 'object', label: 'Objeto', type: 'object' },
      { key: 'found', label: 'Encontrado', type: 'boolean' },
    ],
    defaults: { query: 'Player', findMode: 'name' },
    description: 'Busca dinamicamente um objeto na cena pelo nome exato ou tag.',
  },
  pure_get_position: {
    type: 'pure_get_position',
    title: 'Get Actor Location',
    category: 'pure',
    width: 215,
    inputs: [{ key: 'target', label: 'Alvo', type: 'object' }],
    outputs: [
      { key: 'location', label: 'Location', type: 'vec3' },
      { key: 'x', label: 'X', type: 'number' },
      { key: 'y', label: 'Y', type: 'number' },
      { key: 'z', label: 'Z', type: 'number' },
    ],
    defaults: { targetId: '' },
    description: 'Obtém a posição XYZ atual de um objeto.',
  },
  pure_get_rotation: {
    type: 'pure_get_rotation',
    title: 'Get Actor Rotation',
    category: 'pure',
    width: 215,
    inputs: [{ key: 'target', label: 'Alvo', type: 'object' }],
    outputs: [{ key: 'rotation', label: 'Rotation', type: 'vec3' }],
    defaults: { targetId: '' },
    description: 'Obtém a rotação Euler atual (XYZ em radianos) do objeto.',
  },
  pure_forward_vector: {
    type: 'pure_forward_vector',
    title: 'Get Forward Vector',
    category: 'pure',
    width: 215,
    inputs: [{ key: 'target', label: 'Alvo', type: 'object' }],
    outputs: [{ key: 'forward', label: 'Forward', type: 'vec3' }],
    defaults: { targetId: '' },
    description: 'Retorna o vetor unitário frontal atual do objeto (útil para Raycast e projéteis).',
  },
  pure_get_velocity: {
    type: 'pure_get_velocity',
    title: 'Get Physics Velocity',
    category: 'pure',
    width: 215,
    inputs: [{ key: 'target', label: 'Alvo', type: 'object' }],
    outputs: [
      { key: 'velocity', label: 'Velocidade XYZ', type: 'vec3' },
      { key: 'speed', label: 'Rapidez', type: 'number' },
    ],
    defaults: { targetId: '' },
    description: 'Lê o vetor de velocidade linear física e a rapidez escalar atual.',
  },
  pure_is_grounded: {
    type: 'pure_is_grounded',
    title: 'Is Grounded',
    category: 'pure',
    width: 195,
    inputs: [{ key: 'target', label: 'Alvo', type: 'object' }],
    outputs: [{ key: 'grounded', label: 'No Chão', type: 'boolean' }],
    defaults: { targetId: '' },
    description: 'Verifica se o objeto físico está apoiado no chão ou em uma superfície.',
  },
  pure_get_ai_state: {
    type: 'pure_get_ai_state',
    title: 'Get AI State',
    category: 'pure',
    width: 205,
    inputs: [{ key: 'target', label: 'NPC', type: 'object' }],
    outputs: [{ key: 'state', label: 'Estado', type: 'string' }],
    defaults: { targetId: '' },
    description: 'Lê o estado atual da máquina de estados do NPC.',
  },
  pure_is_key_down: {
    type: 'pure_is_key_down',
    title: 'Is Key Down',
    category: 'pure',
    width: 195,
    inputs: [],
    outputs: [{ key: 'down', label: 'Pressionada', type: 'boolean' }],
    defaults: { key: 'Space' },
    description: 'Verifica se uma tecla está pressionada neste instante.',
  },
  pure_distance: {
    type: 'pure_distance',
    title: 'Distance (Vector)',
    category: 'pure',
    width: 215,
    inputs: [
      { key: 'a', label: 'A', type: 'vec3', defaultValue: [0, 0, 0] },
      { key: 'b', label: 'B', type: 'vec3', defaultValue: [0, 0, 0] },
    ],
    outputs: [{ key: 'distance', label: 'Distância', type: 'number' }],
    defaults: {},
    description: 'Calcula a distância euclidiana entre dois vetores.',
  },
  pure_make_vec3: {
    type: 'pure_make_vec3',
    title: 'Make Vector',
    category: 'pure',
    width: 195,
    inputs: [
      { key: 'x', label: 'X', type: 'number', defaultValue: 0 },
      { key: 'y', label: 'Y', type: 'number', defaultValue: 0 },
      { key: 'z', label: 'Z', type: 'number', defaultValue: 0 },
    ],
    outputs: [{ key: 'vec', label: 'Vector', type: 'vec3' }],
    defaults: { x: 0, y: 0, z: 0 },
    description: 'Monta um Vetor 3D a partir de X, Y e Z.',
  },
  pure_break_vec3: {
    type: 'pure_break_vec3',
    title: 'Break Vector',
    category: 'pure',
    width: 195,
    inputs: [{ key: 'vec', label: 'Vector', type: 'vec3', defaultValue: [0, 0, 0] }],
    outputs: [
      { key: 'x', label: 'X', type: 'number' },
      { key: 'y', label: 'Y', type: 'number' },
      { key: 'z', label: 'Z', type: 'number' },
    ],
    defaults: {},
    description: 'Separa um Vetor 3D em componentes X, Y e Z.',
  },
  pure_scale_vec3: {
    type: 'pure_scale_vec3',
    title: 'Vector * Float',
    category: 'pure',
    width: 205,
    inputs: [
      { key: 'vec', label: 'Vector', type: 'vec3', defaultValue: [1, 0, 0] },
      { key: 'scale', label: 'Escala', type: 'number', defaultValue: 1 },
    ],
    outputs: [{ key: 'result', label: 'Resultado', type: 'vec3' }],
    defaults: { vec: [1, 0, 0], scale: 1 },
    description: 'Multiplica um vetor por um número escalar.',
  },
  pure_math: {
    type: 'pure_math',
    title: 'Matemática',
    category: 'pure',
    width: 205,
    inputs: [
      { key: 'a', label: 'A', type: 'number', defaultValue: 0 },
      { key: 'b', label: 'B', type: 'number', defaultValue: 1 },
    ],
    outputs: [{ key: 'result', label: 'Resultado', type: 'number' }],
    defaults: { op: 'add', a: 0, b: 1 },
    description: 'Operação aritmética (Soma, Subtração, Multiplicação, Divisão, Min, Max).',
  },
  pure_compare: {
    type: 'pure_compare',
    title: 'Comparar (Compare)',
    category: 'pure',
    width: 205,
    inputs: [
      { key: 'a', label: 'A', type: 'number', defaultValue: 0 },
      { key: 'b', label: 'B', type: 'number', defaultValue: 0 },
    ],
    outputs: [{ key: 'result', label: 'Resultado', type: 'boolean' }],
    defaults: { op: '>', a: 0, b: 0 },
    description: 'Compara dois valores numéricos e retorna Booleano.',
  },
  pure_logic: {
    type: 'pure_logic',
    title: 'Lógica Booleana',
    category: 'pure',
    width: 205,
    inputs: [
      { key: 'a', label: 'A', type: 'boolean', defaultValue: true },
      { key: 'b', label: 'B', type: 'boolean', defaultValue: true },
    ],
    outputs: [{ key: 'result', label: 'Resultado', type: 'boolean' }],
    defaults: { op: 'and', a: true, b: true },
    description: 'Porta lógica booleana (AND, OR, NOT, XOR).',
  },
  pure_wave: {
    type: 'pure_wave',
    title: 'Onda (Sine Wave)',
    category: 'pure',
    width: 205,
    inputs: [
      { key: 'time', label: 'Tempo', type: 'number', defaultValue: 0 },
      { key: 'freq', label: 'Freq', type: 'number', defaultValue: 2 },
      { key: 'amp', label: 'Amp', type: 'number', defaultValue: 1 },
    ],
    outputs: [{ key: 'value', label: 'Valor', type: 'number' }],
    defaults: { freq: 2, amp: 1 },
    description: 'Oscilação senoidal suave com base no tempo.',
  },
  pure_random_range: {
    type: 'pure_random_range',
    title: 'Random Float Range',
    category: 'pure',
    width: 205,
    inputs: [
      { key: 'min', label: 'Mínimo', type: 'number', defaultValue: 0 },
      { key: 'max', label: 'Máximo', type: 'number', defaultValue: 10 },
    ],
    outputs: [{ key: 'value', label: 'Valor', type: 'number' }],
    defaults: { min: 0, max: 10 },
    description: 'Gera um número aleatório entre Mínimo e Máximo.',
  },
  pure_time: {
    type: 'pure_time',
    title: 'Get Game Time',
    category: 'pure',
    width: 185,
    inputs: [],
    outputs: [{ key: 'seconds', label: 'Segundos', type: 'number' }],
    defaults: {},
    description: 'Tempo decorrido desde o início da sessão de jogo em segundos.',
  },
};

export function createBlueprintNode(type: string, x: number, y: number, overrideParams?: Record<string, any>): BlueprintNode {
  const def = BLUEPRINT_NODE_DEFS[type];
  return {
    id: uid('bpn_'),
    type,
    x: Math.round(x),
    y: Math.round(y),
    params: {
      ...(def ? structuredClone(def.defaults) : {}),
      ...(overrideParams ?? {}),
    },
  };
}

export function defaultValueForVarType(type: BlueprintVariableType): boolean | number | string | Vec3 {
  switch (type) {
    case 'boolean': return false;
    case 'number': return 0;
    case 'string': return '';
    case 'vec3': return [0, 0, 0];
    case 'object': return '';
  }
}

export function resolvePinType(
  graph: BlueprintGraph,
  node: BlueprintNode,
  pinKey: string,
  dir: 'in' | 'out',
): BlueprintPinType {
  const def = BLUEPRINT_NODE_DEFS[node.type];
  if (!def) return 'number';
  const pin = (dir === 'in' ? def.inputs : def.outputs).find((p) => p.key === pinKey);
  if (!pin) return 'number';

  if ((node.type === 'var_get' || node.type === 'var_set') && pinKey === 'value') {
    const v = graph.variables.find((x) => x.id === node.params.varId);
    if (v) return v.type;
  }
  return pin.type;
}

export function arePinTypesCompatible(outType: BlueprintPinType, inType: BlueprintPinType): boolean {
  if (outType === 'exec' || inType === 'exec') {
    return outType === 'exec' && inType === 'exec';
  }
  if (outType === inType) return true;
  if (inType === 'string') return true; // Any data value converts cleanly to string (Print String, etc.)
  return false;
}

export function createStarterBlueprint(
  template: 'movement' | 'trigger' | 'spin' | 'empty',
  name: string,
  targetObjectId: ID | null,
): BlueprintGraph {
  const bpId = uid('bp_');

  if (template === 'empty') {
    const begin = createBlueprintNode('event_begin_play', 180, 140);
    const tick = createBlueprintNode('event_tick', 180, 320);
    return {
      id: bpId,
      name,
      enabled: true,
      targetObjectId,
      variables: [],
      functions: [],
      nodes: [begin, tick],
      links: [],
    };
  }

  if (template === 'spin') {
    const tick = createBlueprintNode('event_tick', 140, 220);
    const varSpeedId = uid('var_');
    const getSpeed = createBlueprintNode('var_get', 160, 410, { varId: varSpeedId });
    const rot = createBlueprintNode('fn_rotate', 460, 210, { deltaRot: [0, 1.4, 0], speed: 1, useDeltaTime: true });
    return {
      id: bpId,
      name,
      enabled: true,
      targetObjectId,
      variables: [
        { id: varSpeedId, name: 'VelocidadeGiro', type: 'number', defaultValue: 1.5, category: 'Movimento' },
      ],
      functions: [],
      nodes: [tick, getSpeed, rot],
      links: [
        { id: uid('bpl_'), fromNodeId: tick.id, fromPin: 'exec', toNodeId: rot.id, toPin: 'exec' },
        { id: uid('bpl_'), fromNodeId: getSpeed.id, fromPin: 'value', toNodeId: rot.id, toPin: 'speed' },
      ],
    };
  }

  if (template === 'trigger') {
    const varHitsId = uid('var_');
    const hitEv = createBlueprintNode('event_collision', 120, 160);
    const getHits = createBlueprintNode('var_get', 120, 370, { varId: varHitsId });
    const addOne = createBlueprintNode('pure_math', 340, 370, { op: 'add', a: 0, b: 1 });
    const setHits = createBlueprintNode('var_set', 410, 160, { varId: varHitsId });
    const cmp = createBlueprintNode('pure_compare', 610, 340, { op: '>=', a: 0, b: 3 });
    const branch = createBlueprintNode('flow_branch', 700, 160);
    const printHit = createBlueprintNode('fn_print_string', 980, 100, { message: 'Alvo atingido 3x!' });
    const hide = createBlueprintNode('fn_set_visible', 1260, 100, { visible: false });
    const tint = createBlueprintNode('fn_set_material_color', 980, 270, { color: '#f59e0b' });

    return {
      id: bpId,
      name,
      enabled: true,
      targetObjectId,
      variables: [
        { id: varHitsId, name: 'Impactos', type: 'number', defaultValue: 0, category: 'Gameplay' },
      ],
      functions: [],
      nodes: [hitEv, getHits, addOne, setHits, cmp, branch, printHit, hide, tint],
      links: [
        { id: uid('bpl_'), fromNodeId: hitEv.id, fromPin: 'exec', toNodeId: setHits.id, toPin: 'exec' },
        { id: uid('bpl_'), fromNodeId: getHits.id, fromPin: 'value', toNodeId: addOne.id, toPin: 'a' },
        { id: uid('bpl_'), fromNodeId: addOne.id, fromPin: 'result', toNodeId: setHits.id, toPin: 'value' },
        { id: uid('bpl_'), fromNodeId: setHits.id, fromPin: 'exec', toNodeId: branch.id, toPin: 'exec' },
        { id: uid('bpl_'), fromNodeId: setHits.id, fromPin: 'value', toNodeId: cmp.id, toPin: 'a' },
        { id: uid('bpl_'), fromNodeId: cmp.id, fromPin: 'result', toNodeId: branch.id, toPin: 'condition' },
        { id: uid('bpl_'), fromNodeId: branch.id, fromPin: 'true', toNodeId: printHit.id, toPin: 'exec' },
        { id: uid('bpl_'), fromNodeId: printHit.id, fromPin: 'exec', toNodeId: hide.id, toPin: 'exec' },
        { id: uid('bpl_'), fromNodeId: branch.id, fromPin: 'false', toNodeId: tint.id, toPin: 'exec' },
      ],
    };
  }

  // Default: 'movement' (WASD + Jump Blueprint)
  const varSpeedId = uid('var_');
  const getSpeed = createBlueprintNode('var_get', 220, 40, { varId: varSpeedId });
  const kW = createBlueprintNode('event_key_input', 120, 140, { key: 'KeyW' });
  const mFwd = createBlueprintNode('fn_move', 470, 130, { delta: [0, 0, -1], speed: 5, useDeltaTime: true });
  const kS = createBlueprintNode('event_key_input', 120, 290, { key: 'KeyS' });
  const mBack = createBlueprintNode('fn_move', 470, 280, { delta: [0, 0, 1], speed: 5, useDeltaTime: true });
  const kA = createBlueprintNode('event_key_input', 120, 440, { key: 'KeyA' });
  const mLeft = createBlueprintNode('fn_move', 470, 430, { delta: [-1, 0, 0], speed: 5, useDeltaTime: true });
  const kD = createBlueprintNode('event_key_input', 120, 590, { key: 'KeyD' });
  const mRight = createBlueprintNode('fn_move', 470, 580, { delta: [1, 0, 0], speed: 5, useDeltaTime: true });
  const kJump = createBlueprintNode('event_key_pressed', 790, 180, { key: 'Space' });
  const jumpImp = createBlueprintNode('fn_apply_impulse', 1070, 180, { impulse: [0, 6.5, 0] });

  return {
    id: bpId,
    name,
    enabled: true,
    targetObjectId,
    variables: [
      { id: varSpeedId, name: 'Velocidade', type: 'number', defaultValue: 5, category: 'Movimento' },
    ],
    functions: [],
    nodes: [getSpeed, kW, mFwd, kS, mBack, kA, mLeft, kD, mRight, kJump, jumpImp],
    links: [
      { id: uid('bpl_'), fromNodeId: kW.id, fromPin: 'exec', toNodeId: mFwd.id, toPin: 'exec' },
      { id: uid('bpl_'), fromNodeId: getSpeed.id, fromPin: 'value', toNodeId: mFwd.id, toPin: 'speed' },
      { id: uid('bpl_'), fromNodeId: kS.id, fromPin: 'exec', toNodeId: mBack.id, toPin: 'exec' },
      { id: uid('bpl_'), fromNodeId: getSpeed.id, fromPin: 'value', toNodeId: mBack.id, toPin: 'speed' },
      { id: uid('bpl_'), fromNodeId: kA.id, fromPin: 'exec', toNodeId: mLeft.id, toPin: 'exec' },
      { id: uid('bpl_'), fromNodeId: getSpeed.id, fromPin: 'value', toNodeId: mLeft.id, toPin: 'speed' },
      { id: uid('bpl_'), fromNodeId: kD.id, fromPin: 'exec', toNodeId: mRight.id, toPin: 'exec' },
      { id: uid('bpl_'), fromNodeId: getSpeed.id, fromPin: 'value', toNodeId: mRight.id, toPin: 'speed' },
      { id: uid('bpl_'), fromNodeId: kJump.id, fromPin: 'exec', toNodeId: jumpImp.id, toPin: 'exec' },
    ],
  };
}
