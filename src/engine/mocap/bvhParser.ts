import type { Vec3 } from '../../types';

export interface BvhJoint {
  name: string;
  parent: string | null;
  channels: string[];
  channelOffset: number;
}

export interface MocapClip {
  name: string;
  frameTime: number;
  fps: number;
  frames: number;
  joints: BvhJoint[];
  /** Per-frame local Euler rotations (radians XYZ) keyed by lowercased joint name. */
  samples: Array<Record<string, Vec3>>;
}

const DEG2RAD = Math.PI / 180;

/**
 * Real parser for standard Biovision Hierarchy (.bvh) motion capture files.
 */
export function parseBVH(text: string, name = 'captura.bvh'): MocapClip {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const joints: BvhJoint[] = [];
  const stack: string[] = [];
  let inEndSite = false;
  let endDepth = 0;
  let channelOffset = 0;
  let motionIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === 'MOTION') {
      motionIdx = i;
      break;
    }
    if (line.startsWith('ROOT ') || line.startsWith('JOINT ')) {
      const jointName = line.split(/\s+/).slice(1).join(' ');
      joints.push({
        name: jointName,
        parent: stack.length ? stack[stack.length - 1] : null,
        channels: [],
        channelOffset,
      });
      stack.push(jointName);
    } else if (line.startsWith('End Site')) {
      inEndSite = true;
    } else if (line === '{') {
      if (inEndSite) endDepth++;
    } else if (line === '}') {
      if (inEndSite) {
        endDepth--;
        if (endDepth <= 0) {
          inEndSite = false;
          endDepth = 0;
        }
      } else {
        stack.pop();
      }
    } else if (line.startsWith('CHANNELS ') && !inEndSite && joints.length) {
      const parts = line.split(/\s+/);
      const count = Number(parts[1]) || 0;
      const channels = parts.slice(2, 2 + count);
      joints[joints.length - 1].channels = channels;
      joints[joints.length - 1].channelOffset = channelOffset;
      channelOffset += channels.length;
    }
  }

  if (motionIdx < 0) {
    throw new Error('Arquivo BVH inválido: seção MOTION não encontrada.');
  }

  let frameCount = 0;
  let frameTime = 1 / 30;
  let dataStart = motionIdx + 1;
  for (let i = motionIdx + 1; i < lines.length; i++) {
    if (lines[i].startsWith('Frames:')) {
      frameCount = Number(lines[i].split(':')[1]?.trim()) || 0;
      dataStart = i + 1;
    } else if (lines[i].startsWith('Frame Time:')) {
      frameTime = Number(lines[i].split(':')[1]?.trim()) || 1 / 30;
      dataStart = i + 1;
      break;
    }
  }

  const samples: Array<Record<string, Vec3>> = [];
  for (let f = dataStart; f < lines.length && (frameCount === 0 || samples.length < frameCount); f++) {
    const vals = lines[f].split(/\s+/).map(Number);
    if (vals.length < Math.min(3, channelOffset) || vals.some((v) => !Number.isFinite(v))) continue;
    const pose: Record<string, Vec3> = {};
    for (const j of joints) {
      let rx = 0, ry = 0, rz = 0;
      for (let c = 0; c < j.channels.length; c++) {
        const ch = j.channels[c].toLowerCase();
        const v = vals[j.channelOffset + c] ?? 0;
        if (ch === 'xrotation') rx = v * DEG2RAD;
        else if (ch === 'yrotation') ry = v * DEG2RAD;
        else if (ch === 'zrotation') rz = v * DEG2RAD;
      }
      if (j.channels.some((c) => c.toLowerCase().includes('rotation'))) {
        pose[j.name.toLowerCase()] = [rx, ry, rz];
      }
    }
    samples.push(pose);
  }

  if (!samples.length) {
    throw new Error('Nenhum frame de movimento válido encontrado no arquivo BVH.');
  }

  return {
    name,
    frameTime,
    fps: Math.max(1, Math.round(1 / Math.max(0.001, frameTime))),
    frames: samples.length,
    joints,
    samples,
  };
}

/**
 * Parses a custom JSON motion capture clip.
 * Expected format: { fps?: number, samples: [{ [boneName]: [rx, ry, rz] }] }
 */
export function parseMocapJSON(text: string, name = 'captura.json'): MocapClip {
  const raw = JSON.parse(text);
  const fps = Math.max(1, Number(raw?.fps) || 30);
  const arr = Array.isArray(raw?.samples) ? raw.samples : [];
  if (!arr.length) throw new Error('JSON de captura inválido: propriedade "samples" vazia.');
  const jointSet = new Set<string>();
  const samples: Array<Record<string, Vec3>> = arr.map((frame: any) => {
    const out: Record<string, Vec3> = {};
    if (frame && typeof frame === 'object') {
      for (const [k, v] of Object.entries(frame)) {
        if (Array.isArray(v) && v.length === 3) {
          const low = k.toLowerCase();
          jointSet.add(low);
          out[low] = [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0];
        }
      }
    }
    return out;
  });
  return {
    name,
    fps,
    frameTime: 1 / fps,
    frames: samples.length,
    joints: [...jointSet].map((j, i) => ({ name: j, parent: null, channels: ['Xrotation', 'Yrotation', 'Zrotation'], channelOffset: i * 3 })),
    samples,
  };
}

/** Matches a BVH/JSON joint name to the closest bone name in the Orvia armature. */
export function matchJointToBone(jointName: string, boneNames: Array<{ id: string; name: string }>): string | null {
  const j = jointName.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const b of boneNames) {
    if (b.name.toLowerCase().replace(/[^a-z0-9]/g, '') === j) return b.id;
  }
  const aliases: Array<[string[], string[]]> = [
    [['hips', 'pelvis', 'root'], ['hips', 'pelvis', 'quadril']],
    [['spine1', 'spine', 'abdomen', 'lowerback'], ['spine', 'coluna']],
    [['chest', 'spine2', 'upperback', 'thorax'], ['chest', 'peito', 'spine2']],
    [['neck'], ['neck', 'pescoco']],
    [['head'], ['head', 'cabeca']],
    [['leftshoulder', 'lshoulder'], ['shoulder.l', 'clavicle.l']],
    [['rightshoulder', 'rshoulder'], ['shoulder.r', 'clavicle.r']],
    [['leftarm', 'leftupperarm', 'lupperarm', 'larm'], ['upper_arm.l', 'arm.l']],
    [['rightarm', 'rightupperarm', 'rupperarm', 'rarm'], ['upper_arm.r', 'arm.r']],
    [['leftforearm', 'leftlowerarm', 'lforearm'], ['forearm.l', 'lower_arm.l']],
    [['rightforearm', 'rightlowerarm', 'rforearm'], ['forearm.r', 'lower_arm.r']],
    [['lefthand', 'lhand'], ['hand.l', 'mao.l']],
    [['righthand', 'rhand'], ['hand.r', 'mao.r']],
    [['leftupleg', 'leftthigh', 'lthigh', 'lhip'], ['upper_leg.l', 'thigh.l']],
    [['rightupleg', 'rightthigh', 'rthigh', 'rhip'], ['upper_leg.r', 'thigh.r']],
    [['leftleg', 'leftshin', 'leftcalf', 'lcalf'], ['lower_leg.l', 'shin.l']],
    [['rightleg', 'rightshin', 'rightcalf', 'rcalf'], ['lower_leg.r', 'shin.r']],
    [['leftfoot', 'lfoot'], ['foot.l', 'pe.l']],
    [['rightfoot', 'rfoot'], ['foot.r', 'pe.r']],
  ];
  for (const [src, dst] of aliases) {
    if (src.some((s) => j.includes(s))) {
      for (const b of boneNames) {
        const bn = b.name.toLowerCase();
        if (dst.some((d) => bn.includes(d))) return b.id;
      }
    }
  }
  return null;
}

/** Generates a clean starter BVH text so users can test import/export workflows offline. */
export function buildSampleBVH(): string {
  const frames = 24;
  const rows: string[] = [];
  for (let i = 0; i < frames; i++) {
    const t = (i / frames) * Math.PI * 2;
    const armL = Math.sin(t) * 28;
    const armR = -Math.sin(t) * 28;
    const legL = -Math.sin(t) * 22;
    const legR = Math.sin(t) * 22;
    const bob = Math.abs(Math.sin(t)) * 4;
    const spine = Math.sin(t * 2) * 3;
    rows.push(
      `${0} ${bob.toFixed(2)} ${0} ${(spine * 0.6).toFixed(2)} ${(Math.sin(t) * 6).toFixed(2)} 0 ${spine.toFixed(2)} 0 0 ${armL.toFixed(2)} 0 0 ${armR.toFixed(2)} 0 0 ${legL.toFixed(2)} 0 0 ${legR.toFixed(2)} 0 0`,
    );
  }
  return [
    'HIERARCHY',
    'ROOT Hips',
    '{',
    '  OFFSET 0.00 0.00 0.00',
    '  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation',
    '  JOINT Spine',
    '  {',
    '    OFFSET 0 10 0',
    '    CHANNELS 3 Zrotation Xrotation Yrotation',
    '    End Site { OFFSET 0 10 0 }',
    '  }',
    '  JOINT LeftUpperArm',
    '  {',
    '    OFFSET 8 18 0',
    '    CHANNELS 3 Xrotation Yrotation Zrotation',
    '    End Site { OFFSET 0 -10 0 }',
    '  }',
    '  JOINT RightUpperArm',
    '  {',
    '    OFFSET -8 18 0',
    '    CHANNELS 3 Xrotation Yrotation Zrotation',
    '    End Site { OFFSET 0 -10 0 }',
    '  }',
    '  JOINT LeftUpperLeg',
    '  {',
    '    OFFSET 5 0 0',
    '    CHANNELS 3 Xrotation Yrotation Zrotation',
    '    End Site { OFFSET 0 -15 0 }',
    '  }',
    '  JOINT RightUpperLeg',
    '  {',
    '    OFFSET -5 0 0',
    '    CHANNELS 3 Xrotation Yrotation Zrotation',
    '    End Site { OFFSET 0 -15 0 }',
    '  }',
    '}',
    'MOTION',
    `Frames: ${frames}`,
    'Frame Time: 0.041667',
    ...rows,
  ].join('\n');
}
