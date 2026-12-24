import type {
  ActionData,
  DialogueEmotion,
  DialogueLine,
  ExpressionWeights,
  LipSyncCue,
  Viseme,
} from '../../types';
import { setKeyframe } from '../anim/anim';
import { clamp, uid } from '../../lib/utils';

export const VISEME_LABELS: Record<Viseme, string> = {
  rest: 'Repouso',
  A: 'A (aberta)',
  E: 'E (média)',
  I: 'I (sorriso)',
  O: 'O (arred.)',
  U: 'U (fechada)',
  MBP: 'M / B / P',
  FV: 'F / V',
  L: 'L / T / D / N',
  SZ: 'S / Z / C',
};

export const VISEME_COLORS: Record<Viseme, string> = {
  rest: '#4c5569',
  A: '#f87171',
  E: '#fb923c',
  I: '#facc15',
  O: '#60a5fa',
  U: '#818cf8',
  MBP: '#c084fc',
  FV: '#f472b6',
  L: '#34d399',
  SZ: '#2dd4bf',
};

export const VISEME_EXPRESSIONS: Record<Viseme, Partial<ExpressionWeights>> = {
  rest: { jawOpen: 0, smile: 0, frown: 0, squint: 0 },
  A: { jawOpen: 0.92, smile: 0.14, frown: 0, squint: 0.05 },
  E: { jawOpen: 0.48, smile: 0.46, frown: 0, squint: 0.08 },
  I: { jawOpen: 0.24, smile: 0.72, frown: 0, squint: 0.14 },
  O: { jawOpen: 0.72, smile: 0, frown: 0.35, squint: 0.06 },
  U: { jawOpen: 0.38, smile: 0, frown: 0.58, squint: 0.1 },
  MBP: { jawOpen: 0.03, smile: 0, frown: 0.18, squint: 0 },
  FV: { jawOpen: 0.16, smile: 0.18, frown: 0.12, squint: 0.08 },
  L: { jawOpen: 0.42, smile: 0.16, frown: 0, squint: 0.04 },
  SZ: { jawOpen: 0.18, smile: 0.38, frown: 0, squint: 0.12 },
};

export const EMOTION_MODIFIERS: Record<DialogueEmotion, Partial<ExpressionWeights>> = {
  neutral: { smile: 0, frown: 0, browRaise: 0, squint: 0 },
  happy: { smile: 0.45, frown: 0, browRaise: 0.2, squint: 0.15 },
  sad: { smile: 0, frown: 0.55, browRaise: 0.15, squint: 0.1 },
  angry: { smile: 0, frown: 0.45, browRaise: 0, squint: 0.48 },
  surprised: { smile: 0.05, frown: 0, browRaise: 0.72, squint: 0 },
};

function charToViseme(chunk: string): { viseme: Viseme; weight: number } {
  const c = chunk.toLowerCase();
  if (c === ' ' || /[.,;:!?…]/.test(c)) return { viseme: 'rest', weight: c === ' ' ? 0.55 : 1.1 };
  if (c === 'ch' || c === 'sh' || c === 'ss' || c === 'ç') return { viseme: 'SZ', weight: 0.9 };
  if (c === 'lh' || c === 'nh' || c === 'th') return { viseme: 'L', weight: 0.85 };
  if (c === 'ph') return { viseme: 'FV', weight: 0.85 };
  if (/[aáàâãä]/.test(c)) return { viseme: 'A', weight: 1.25 };
  if (/[eéèêë]/.test(c)) return { viseme: 'E', weight: 1.1 };
  if (/[iíìîïy]/.test(c)) return { viseme: 'I', weight: 1.0 };
  if (/[oóòôõö]/.test(c)) return { viseme: 'O', weight: 1.2 };
  if (/[uúùûüw]/.test(c)) return { viseme: 'U', weight: 1.05 };
  if (/[mbp]/.test(c)) return { viseme: 'MBP', weight: 0.8 };
  if (/[fv]/.test(c)) return { viseme: 'FV', weight: 0.75 };
  if (/[szxjc]/.test(c)) return { viseme: 'SZ', weight: 0.7 };
  if (/[ltdnr]/.test(c)) return { viseme: 'L', weight: 0.7 };
  if (/[gkhq]/.test(c)) return { viseme: 'A', weight: 0.55 };
  return { viseme: 'rest', weight: 0.4 };
}

/**
 * Generates timed Lip Sync viseme cues from dialogue text (Portuguese/English aware).
 */
export function generateLipSyncFromText(
  text: string,
  startFrame: number,
  endFrame: number,
): LipSyncCue[] {
  const clean = text.trim();
  const totalFrames = Math.max(4, endFrame - startFrame);
  if (!clean) return [];

  const tokens: Array<{ viseme: Viseme; weight: number; label: string }> = [];
  for (let i = 0; i < clean.length; i++) {
    const pair = clean.slice(i, i + 2).toLowerCase();
    if (['ch', 'sh', 'lh', 'nh', 'th', 'ph', 'ss'].includes(pair)) {
      const m = charToViseme(pair);
      tokens.push({ viseme: m.viseme, weight: m.weight, label: pair });
      i++;
      continue;
    }
    const ch = clean[i];
    const m = charToViseme(ch);
    const prev = tokens[tokens.length - 1];
    if (prev && prev.viseme === m.viseme && m.viseme !== 'rest') {
      prev.weight += m.weight * 0.45;
      prev.label += ch;
    } else {
      tokens.push({ viseme: m.viseme, weight: m.weight, label: ch });
    }
  }

  const totalWeight = tokens.reduce((acc, t) => acc + t.weight, 0) || 1;
  const cues: LipSyncCue[] = [];
  let cursor = startFrame;
  for (const t of tokens) {
    const dur = Math.max(1, (t.weight / totalWeight) * totalFrames);
    cues.push({
      id: uid('cue_'),
      frame: Math.round(cursor * 10) / 10,
      duration: Math.max(0.8, Math.round(dur * 10) / 10),
      viseme: t.viseme,
      intensity: t.viseme === 'rest' ? 0 : 0.9,
      label: t.label.trim() || undefined,
    });
    cursor += dur;
  }
  return cues;
}

/**
 * Generates viseme cues from audio waveform peaks using syllable energy detection.
 */
export function generateLipSyncFromPeaks(
  peaks: number[],
  startFrame: number,
  durationFrames: number,
  threshold = 0.14,
): LipSyncCue[] {
  if (!peaks.length || durationFrames <= 1) return [];
  const stepFrames = durationFrames / peaks.length;
  const cues: LipSyncCue[] = [];
  let activeStart = -1;
  let peakVal = 0;
  let sumVal = 0;
  let count = 0;

  const flush = (endIdx: number) => {
    if (activeStart < 0 || count === 0) return;
    const avg = sumVal / count;
    const dur = Math.max(1.5, (endIdx - activeStart) * stepFrames);
    const ratio = peakVal;
    const viseme: Viseme =
      ratio > 0.78 ? 'A'
        : ratio > 0.62 ? 'O'
          : ratio > 0.46 ? 'E'
            : ratio > 0.32 ? 'I'
              : avg > threshold * 1.4 ? 'L'
                : 'MBP';
    cues.push({
      id: uid('cue_'),
      frame: Number((startFrame + activeStart * stepFrames).toFixed(1)),
      duration: Number(dur.toFixed(1)),
      viseme,
      intensity: clamp(0.4 + peakVal * 0.65, 0.35, 1),
    });
    activeStart = -1;
    peakVal = 0;
    sumVal = 0;
    count = 0;
  };

  for (let i = 0; i < peaks.length; i++) {
    const p = peaks[i];
    if (p >= threshold) {
      if (activeStart < 0) activeStart = i;
      if (p > peakVal) peakVal = p;
      sumVal += p;
      count++;
      // Split long loud segments so mouth keeps moving naturally
      if (count >= 6 && p < peakVal * 0.75) {
        flush(i + 1);
      }
    } else if (activeStart >= 0) {
      flush(i);
      cues.push({
        id: uid('cue_'),
        frame: Number((startFrame + i * stepFrames).toFixed(1)),
        duration: Number(Math.max(1, stepFrames).toFixed(1)),
        viseme: 'rest',
        intensity: 0,
      });
    }
  }
  flush(peaks.length);
  return cues;
}

/**
 * Samples blended facial ExpressionWeights for live Lip Sync preview at a given frame.
 */
export function sampleLipSyncAtFrame(
  dialogues: DialogueLine[] | undefined,
  characterId: string,
  frame: number,
): Partial<ExpressionWeights> | null {
  if (!dialogues?.length) return null;
  const matching = dialogues.filter(
    (d) => d.liveSync && d.characterId === characterId && frame >= d.startFrame - 2 && frame <= d.endFrame + 2,
  );
  if (!matching.length) return null;

  const line = matching[matching.length - 1];
  const emo = EMOTION_MODIFIERS[line.emotion] ?? EMOTION_MODIFIERS.neutral;
  const out: Partial<ExpressionWeights> = {
    jawOpen: 0,
    smile: emo.smile ?? 0,
    frown: emo.frown ?? 0,
    browRaise: emo.browRaise ?? 0,
    squint: emo.squint ?? 0,
  };

  if (!line.cues.length) return out;
  const sorted = [...line.cues].sort((a, b) => a.frame - b.frame);
  let active = sorted.find((c) => frame >= c.frame && frame <= c.frame + c.duration);
  if (!active) return out;

  const localT = (frame - active.frame) / Math.max(0.5, active.duration);
  // Smooth bell envelope inside each cue for organic lip motion
  const env = Math.sin(clamp(localT, 0, 1) * Math.PI);
  const weight = clamp(active.intensity * (0.45 + 0.55 * env), 0, 1);
  const pose = VISEME_EXPRESSIONS[active.viseme] ?? VISEME_EXPRESSIONS.rest;

  out.jawOpen = clamp((pose.jawOpen ?? 0) * weight, 0, 1);
  out.smile = clamp((out.smile ?? 0) + (pose.smile ?? 0) * weight * 0.7, 0, 1);
  out.frown = clamp((out.frown ?? 0) + (pose.frown ?? 0) * weight * 0.7, 0, 1);
  out.squint = clamp((out.squint ?? 0) + (pose.squint ?? 0) * weight * 0.6, 0, 1);
  return out;
}

/**
 * Bakes a dialogue line's viseme cues into editable expression keyframes in the active Action.
 */
export function bakeDialogueToAction(
  action: ActionData,
  dialogue: DialogueLine,
  targetObjectId: string,
  intensityScale = 1,
): number {
  const emo = EMOTION_MODIFIERS[dialogue.emotion] ?? EMOTION_MODIFIERS.neutral;
  const keys: Array<keyof ExpressionWeights> = ['jawOpen', 'smile', 'frown', 'browRaise', 'squint'];
  let written = 0;

  // Baseline neutral at start and end
  for (const k of keys) {
    setKeyframe(action, targetObjectId, `expression.${k}`, Math.round(dialogue.startFrame), [emo[k] ?? 0]);
    written++;
  }

  for (const cue of dialogue.cues) {
    const pose = VISEME_EXPRESSIONS[cue.viseme] ?? VISEME_EXPRESSIONS.rest;
    const midFrame = Math.round(cue.frame + cue.duration * 0.5);
    const scale = clamp(cue.intensity * intensityScale, 0, 1.2);
    for (const k of keys) {
      const base = emo[k] ?? 0;
      const v = clamp(base + (pose[k] ?? 0) * scale, 0, 1);
      setKeyframe(action, targetObjectId, `expression.${k}`, midFrame, [v]);
      written++;
    }
  }

  for (const k of keys) {
    setKeyframe(action, targetObjectId, `expression.${k}`, Math.round(dialogue.endFrame), [0]);
    written++;
  }
  return written;
}

function formatSrtTime(sec: number): string {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function parseSrtTime(ts: string): number {
  const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(ts.trim());
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

export function exportDialoguesToSRT(dialogues: DialogueLine[], fps: number): string {
  const safeFps = Math.max(1, fps);
  const sorted = [...dialogues].sort((a, b) => a.startFrame - b.startFrame);
  return sorted
    .map((d, i) => {
      const start = formatSrtTime(d.startFrame / safeFps);
      const end = formatSrtTime(d.endFrame / safeFps);
      const body = d.speaker ? `${d.speaker}: ${d.text}` : d.text;
      return `${i + 1}\n${start} --> ${end}\n${body}`;
    })
    .join('\n\n');
}

export function importSRTToDialogues(srt: string, fps: number, defaultCharId: string | null = null): DialogueLine[] {
  const safeFps = Math.max(1, fps);
  const blocks = srt.replace(/\r\n/g, '\n').trim().split(/\n\n+/);
  const lines: DialogueLine[] = [];
  for (const block of blocks) {
    const parts = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = parts.findIndex((p) => p.includes('-->'));
    if (timeIdx < 0) continue;
    const [rawStart, rawEnd] = parts[timeIdx].split('-->');
    const startFrame = Math.round(parseSrtTime(rawStart) * safeFps);
    const endFrame = Math.max(startFrame + 4, Math.round(parseSrtTime(rawEnd) * safeFps));
    const textFull = parts.slice(timeIdx + 1).join(' ');
    const colon = textFull.indexOf(':');
    const speaker = colon > 0 && colon < 24 ? textFull.slice(0, colon).trim() : 'Personagem';
    const text = colon > 0 && colon < 24 ? textFull.slice(colon + 1).trim() : textFull;
    lines.push({
      id: uid('dlg_'),
      characterId: defaultCharId,
      audioClipId: null,
      speaker,
      text,
      startFrame,
      endFrame,
      emotion: 'neutral',
      cues: generateLipSyncFromText(text, startFrame, endFrame),
      liveSync: true,
    });
  }
  return lines;
}
