import type { SystemNode, SystemNodeGraph } from '../../types';
import { uid } from '../../lib/utils';

export interface SystemNodeDef {
  title: string;
  color: string;
  width: number;
  inputs: Array<{ key: string; label: string }>;
  outputs: Array<{ key: string; label: string }>;
  defaults: Record<string, number | string | boolean>;
}

export const SYSTEM_NODE_DEFS: Record<SystemNode['type'], SystemNodeDef> = {
  time: {
    title: 'Tempo / Frame',
    color: '#35d6c8',
    width: 170,
    inputs: [],
    outputs: [
      { key: 'frame', label: 'Frame' },
      { key: 'sec', label: 'Segundos' },
      { key: 'norm', label: 'Normalizado (0–1)' },
    ],
    defaults: { startFrame: 0, endFrame: 120 },
  },
  const: {
    title: 'Valor Constante',
    color: '#8fa3bf',
    width: 160,
    inputs: [],
    outputs: [{ key: 'value', label: 'Valor' }],
    defaults: { value: 1 },
  },
  wave: {
    title: 'Onda (Oscilador)',
    color: '#60a5fa',
    width: 185,
    inputs: [
      { key: 't', label: 'Entrada (t)' },
      { key: 'amp', label: 'Amplitude' },
    ],
    outputs: [{ key: 'out', label: 'Saída' }],
    defaults: { shape: 'sin', frequency: 1, amplitude: 1, phase: 0, offset: 0 },
  },
  noise: {
    title: 'Ruído Suave',
    color: '#f59e0b',
    width: 178,
    inputs: [{ key: 't', label: 'Entrada (t)' }],
    outputs: [{ key: 'out', label: 'Saída' }],
    defaults: { frequency: 2, amplitude: 0.5, seed: 7 },
  },
  math: {
    title: 'Matemática',
    color: '#a78bfa',
    width: 178,
    inputs: [
      { key: 'a', label: 'A' },
      { key: 'b', label: 'B' },
    ],
    outputs: [{ key: 'out', label: 'Resultado' }],
    defaults: { op: 'add', a: 0, b: 1 },
  },
  clamp: {
    title: 'Limitar (Clamp)',
    color: '#fb7185',
    width: 168,
    inputs: [{ key: 'x', label: 'Valor' }],
    outputs: [{ key: 'out', label: 'Limitado' }],
    defaults: { min: 0, max: 1 },
  },
  map: {
    title: 'Mapear Faixa',
    color: '#c084fc',
    width: 178,
    inputs: [{ key: 'x', label: 'Valor' }],
    outputs: [{ key: 'out', label: 'Mapeado' }],
    defaults: { inMin: 0, inMax: 1, outMin: 0, outMax: 2 },
  },
  mix: {
    title: 'Misturar (Lerp)',
    color: '#38bdf8',
    width: 178,
    inputs: [
      { key: 'a', label: 'A' },
      { key: 'b', label: 'B' },
      { key: 'fac', label: 'Fator' },
    ],
    outputs: [{ key: 'out', label: 'Saída' }],
    defaults: { fac: 0.5 },
  },
  output_transform: {
    title: 'Saída: Objeto',
    color: '#4ade80',
    width: 196,
    inputs: [
      { key: 'px', label: 'Pos. X' },
      { key: 'py', label: 'Pos. Y' },
      { key: 'pz', label: 'Pos. Z' },
      { key: 'rx', label: 'Rot. X' },
      { key: 'ry', label: 'Rot. Y' },
      { key: 'rz', label: 'Rot. Z' },
      { key: 'sc', label: 'Escala' },
    ],
    outputs: [],
    defaults: { additive: false },
  },
};

export function createSystemNode(type: SystemNode['type'], x: number, y: number): SystemNode {
  return {
    id: uid('sn_'),
    type,
    x,
    y,
    params: { ...SYSTEM_NODE_DEFS[type].defaults },
  };
}

export function createDefaultSystemGraph(targetObjectId: string | null): SystemNodeGraph {
  const nTime = createSystemNode('time', 80, 180);
  const nWave = createSystemNode('wave', 310, 150);
  nWave.params = { shape: 'sin', frequency: 2, amplitude: 0.8, phase: 0, offset: 1 };
  const nOut = createSystemNode('output_transform', 570, 130);
  return {
    targetObjectId,
    nodes: [nTime, nWave, nOut],
    links: [
      { id: uid('sl_'), from: nTime.id, fromPort: 'norm', to: nWave.id, toPort: 't' },
      { id: uid('sl_'), from: nWave.id, fromPort: 'out', to: nOut.id, toPort: 'py' },
    ],
  };
}

function hash1(x: number, seed: number): number {
  const v = Math.sin(x * 12.9898 + seed * 78.233) * 43758.5453;
  return (v - Math.floor(v)) * 2 - 1;
}

function smoothNoise(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash1(i, seed) * (1 - u) + hash1(i + 1, seed) * u;
}

export interface EvaluatedTransformOutput {
  px?: number;
  py?: number;
  pz?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sc?: number;
}

/** Evaluates a custom SystemNodeGraph at a given frame and fps. */
export function evaluateSystemGraph(
  graph: SystemNodeGraph,
  frame: number,
  fps: number,
): EvaluatedTransformOutput {
  const cache = new Map<string, number>();
  const visiting = new Set<string>();

  const evalPort = (nodeId: string, port: string): number => {
    const key = `${nodeId}:${port}`;
    if (cache.has(key)) return cache.get(key)!;
    if (visiting.has(key)) return 0;
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node) return 0;
    visiting.add(key);

    const readInput = (inPort: string, fallback: number): number => {
      const link = graph.links.find((l) => l.to === nodeId && l.toPort === inPort);
      if (!link) return fallback;
      return evalPort(link.from, link.fromPort);
    };

    let result = 0;
    switch (node.type) {
      case 'time': {
        const s = Number(node.params.startFrame ?? 0);
        const e = Math.max(s + 1, Number(node.params.endFrame ?? 120));
        if (port === 'frame') result = frame;
        else if (port === 'sec') result = frame / Math.max(1, fps);
        else result = (frame - s) / (e - s);
        break;
      }
      case 'const':
        result = Number(node.params.value ?? 0);
        break;
      case 'wave': {
        const t = readInput('t', frame / Math.max(1, fps));
        const amp = readInput('amp', Number(node.params.amplitude ?? 1));
        const freq = Number(node.params.frequency ?? 1);
        const phase = Number(node.params.phase ?? 0);
        const offset = Number(node.params.offset ?? 0);
        const ang = t * Math.PI * 2 * freq + phase;
        const shape = String(node.params.shape ?? 'sin');
        let v = Math.sin(ang);
        if (shape === 'cos') v = Math.cos(ang);
        else if (shape === 'tri') v = (2 / Math.PI) * Math.asin(Math.sin(ang));
        else if (shape === 'square') v = Math.sin(ang) >= 0 ? 1 : -1;
        else if (shape === 'saw') v = 2 * ((t * freq + phase / (Math.PI * 2)) % 1) - 1;
        result = offset + v * amp;
        break;
      }
      case 'noise': {
        const t = readInput('t', frame / Math.max(1, fps));
        const freq = Number(node.params.frequency ?? 2);
        const amp = Number(node.params.amplitude ?? 0.5);
        const seed = Number(node.params.seed ?? 7);
        result = smoothNoise(t * freq * 6, seed) * amp;
        break;
      }
      case 'math': {
        const a = readInput('a', Number(node.params.a ?? 0));
        const b = readInput('b', Number(node.params.b ?? 1));
        const op = String(node.params.op ?? 'add');
        if (op === 'add') result = a + b;
        else if (op === 'sub') result = a - b;
        else if (op === 'mul') result = a * b;
        else if (op === 'div') result = Math.abs(b) > 1e-6 ? a / b : 0;
        else if (op === 'pow') result = Math.pow(Math.max(0, a), b);
        else if (op === 'abs') result = Math.abs(a);
        else result = a + b;
        break;
      }
      case 'clamp': {
        const x = readInput('x', 0);
        const min = Number(node.params.min ?? 0);
        const max = Number(node.params.max ?? 1);
        result = Math.max(min, Math.min(max, x));
        break;
      }
      case 'map': {
        const x = readInput('x', 0);
        const inMin = Number(node.params.inMin ?? 0);
        const inMax = Number(node.params.inMax ?? 1);
        const outMin = Number(node.params.outMin ?? 0);
        const outMax = Number(node.params.outMax ?? 1);
        const t = Math.abs(inMax - inMin) > 1e-6 ? (x - inMin) / (inMax - inMin) : 0;
        result = outMin + t * (outMax - outMin);
        break;
      }
      case 'mix': {
        const a = readInput('a', 0);
        const b = readInput('b', 1);
        const fac = readInput('fac', Number(node.params.fac ?? 0.5));
        result = a + (b - a) * fac;
        break;
      }
      default:
        result = 0;
    }

    visiting.delete(key);
    cache.set(key, Number.isFinite(result) ? result : 0);
    return cache.get(key)!;
  };

  const outNode = graph.nodes.find((n) => n.type === 'output_transform');
  if (!outNode) return {};
  const output: EvaluatedTransformOutput = {};
  for (const p of ['px', 'py', 'pz', 'rx', 'ry', 'rz', 'sc'] as const) {
    const link = graph.links.find((l) => l.to === outNode.id && l.toPort === p);
    if (link) output[p] = evalPort(link.from, link.fromPort);
  }
  return output;
}
