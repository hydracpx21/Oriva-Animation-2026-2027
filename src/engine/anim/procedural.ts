export type ProceduralRuleKind =
  | 'wave'
  | 'orbit'
  | 'bounce'
  | 'pendulum'
  | 'breathing'
  | 'shake';

export type ProceduralChannel =
  | 'position.x'
  | 'position.y'
  | 'position.z'
  | 'rotation.x'
  | 'rotation.y'
  | 'rotation.z'
  | 'scale.uniform'
  | 'scale.x'
  | 'scale.y'
  | 'scale.z';

export interface ProceduralRule {
  kind: ProceduralRuleKind;
  channel: ProceduralChannel;
  amplitude: number;
  frequency: number;
  phase: number;
  damping: number;
  offset: number;
  seed: number;
  startFrame: number;
  endFrame: number;
  step: number;
}

function hashNoise(t: number, seed: number): number {
  const x = Math.sin(t * 12.9898 + seed * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

function smoothNoise(t: number, seed: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  return hashNoise(i, seed) * (1 - u) + hashNoise(i + 1, seed) * u;
}

export function evalProceduralRule(rule: ProceduralRule, frame: number): number {
  const span = Math.max(1, rule.endFrame - rule.startFrame);
  const rel = Math.max(0, frame - rule.startFrame);
  const t = rel / span;
  const ang = t * Math.PI * 2 * rule.frequency + rule.phase;
  const decay = Math.exp(-Math.max(0, rule.damping) * t * 3.5);

  switch (rule.kind) {
    case 'wave':
      return rule.offset + Math.sin(ang) * rule.amplitude * decay;
    case 'orbit':
      return rule.offset + t * Math.PI * 2 * rule.frequency * rule.amplitude;
    case 'bounce':
      return rule.offset + Math.abs(Math.sin(ang)) * rule.amplitude * decay;
    case 'pendulum':
      return rule.offset + Math.sin(ang) * rule.amplitude * Math.exp(-Math.max(0, rule.damping) * t * 5);
    case 'breathing': {
      const inhale = 0.5 - 0.5 * Math.cos(ang);
      return rule.offset + Math.pow(inhale, 1.6) * rule.amplitude;
    }
    case 'shake': {
      const n = smoothNoise(t * rule.frequency * 8, rule.seed) * 0.7
        + smoothNoise(t * rule.frequency * 19, rule.seed + 13) * 0.3;
      return rule.offset + n * rule.amplitude * decay;
    }
    default:
      return rule.offset;
  }
}

export function sampleRuleCurve(rule: ProceduralRule, count = 64): number[] {
  const out: number[] = [];
  const span = Math.max(1, rule.endFrame - rule.startFrame);
  for (let i = 0; i < count; i++) {
    const f = rule.startFrame + (i / (count - 1)) * span;
    out.push(evalProceduralRule(rule, f));
  }
  return out;
}
