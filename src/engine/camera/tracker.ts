export interface TrackPointSample {
  frame: number;
  x: number;
  y: number;
  score: number;
}

export interface TrackMarker {
  id: string;
  label: string;
  color: string;
  samples: TrackPointSample[];
}

/**
 * Pure block-matching Sum-of-Squared-Differences (SSD) optical flow tracker.
 * Tracks a single manual marker patch from prevData to nextData within searchRadius.
 */
export function trackPatchSSD(
  prevData: Uint8ClampedArray,
  nextData: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  patchRadius = 7,
  searchRadius = 20,
): { x: number; y: number; score: number } {
  const x0 = Math.round(cx);
  const y0 = Math.round(cy);
  const luma = (buf: Uint8ClampedArray, x: number, y: number) => {
    const ix = Math.max(0, Math.min(width - 1, x));
    const iy = Math.max(0, Math.min(height - 1, y));
    const i = (iy * width + ix) * 4;
    return buf[i] * 0.299 + buf[i + 1] * 0.587 + buf[i + 2] * 0.114;
  };

  let bestX = x0;
  let bestY = y0;
  let bestErr = Infinity;
  const maxErr = (patchRadius * 2 + 1) * (patchRadius * 2 + 1) * 255 * 255;

  for (let dy = -searchRadius; dy <= searchRadius; dy += 2) {
    for (let dx = -searchRadius; dx <= searchRadius; dx += 2) {
      const tx = x0 + dx;
      const ty = y0 + dy;
      if (tx < patchRadius || tx >= width - patchRadius || ty < patchRadius || ty >= height - patchRadius) continue;
      let err = 0;
      for (let py = -patchRadius; py <= patchRadius; py += 2) {
        for (let px = -patchRadius; px <= patchRadius; px += 2) {
          const d = luma(prevData, x0 + px, y0 + py) - luma(nextData, tx + px, ty + py);
          err += d * d;
          if (err >= bestErr) break;
        }
        if (err >= bestErr) break;
      }
      if (err < bestErr) {
        bestErr = err;
        bestX = tx;
        bestY = ty;
      }
    }
  }

  // Refine ±1px around coarse winner.
  const cx1 = bestX;
  const cy1 = bestY;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tx = cx1 + dx;
      const ty = cy1 + dy;
      if (tx < patchRadius || tx >= width - patchRadius || ty < patchRadius || ty >= height - patchRadius) continue;
      let err = 0;
      for (let py = -patchRadius; py <= patchRadius; py += 2) {
        for (let px = -patchRadius; px <= patchRadius; px += 2) {
          const d = luma(prevData, x0 + px, y0 + py) - luma(nextData, tx + px, ty + py);
          err += d * d;
        }
      }
      if (err < bestErr) {
        bestErr = err;
        bestX = tx;
        bestY = ty;
      }
    }
  }

  const score = Math.max(0, Math.min(1, 1 - bestErr / Math.max(1, maxErr * 0.08)));
  return { x: bestX, y: bestY, score };
}

export interface SolvedCameraPose {
  frame: number;
  dx: number;
  dy: number;
  dYaw: number;
  dPitch: number;
  dRoll: number;
}

/**
 * Converts manual 2D marker tracks into relative camera motion deltas.
 */
export function solveCameraFromMarkers(
  markers: TrackMarker[],
  width: number,
  height: number,
  translationGain = 4,
  rotationGain = 1.2,
  smoothing = 0.25,
): SolvedCameraPose[] {
  const valid = markers.filter((m) => m.samples.length >= 2);
  if (!valid.length) return [];

  const frameSet = new Set<number>();
  valid.forEach((m) => m.samples.forEach((s) => frameSet.add(s.frame)));
  const frames = [...frameSet].sort((a, b) => a - b);

  const anchors = new Map<string, TrackPointSample>();
  valid.forEach((m) => anchors.set(m.id, m.samples[0]));

  const raw: SolvedCameraPose[] = [];
  for (const frame of frames) {
    let sx = 0, sy = 0, roll = 0, count = 0;
    const curPts: Array<{ ax: number; ay: number; x: number; y: number }> = [];
    for (const m of valid) {
      const s = m.samples.find((p) => p.frame === frame);
      const a = anchors.get(m.id);
      if (!s || !a) continue;
      sx += (s.x - a.x) / Math.max(1, width);
      sy += (s.y - a.y) / Math.max(1, height);
      curPts.push({ ax: a.x, ay: a.y, x: s.x, y: s.y });
      count++;
    }
    if (!count) continue;
    const mx = sx / count;
    const my = sy / count;

    if (curPts.length >= 2) {
      const p0 = curPts[0];
      const p1 = curPts[1];
      const a0 = Math.atan2(p1.ay - p0.ay, p1.ax - p0.ax);
      const a1 = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      roll = a1 - a0;
      while (roll > Math.PI) roll -= Math.PI * 2;
      while (roll < -Math.PI) roll += Math.PI * 2;
    }

    raw.push({
      frame,
      dx: -mx * translationGain,
      dy: my * translationGain,
      dYaw: mx * rotationGain,
      dPitch: my * rotationGain,
      dRoll: -roll * rotationGain * 0.5,
    });
  }

  // Optional exponential smoothing pass.
  const k = Math.max(0, Math.min(0.9, smoothing));
  if (k <= 0 || raw.length < 2) return raw;
  const out: SolvedCameraPose[] = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = out[i - 1];
    const cur = raw[i];
    out.push({
      frame: cur.frame,
      dx: prev.dx * k + cur.dx * (1 - k),
      dy: prev.dy * k + cur.dy * (1 - k),
      dYaw: prev.dYaw * k + cur.dYaw * (1 - k),
      dPitch: prev.dPitch * k + cur.dPitch * (1 - k),
      dRoll: prev.dRoll * k + cur.dRoll * (1 - k),
    });
  }
  return out;
}
