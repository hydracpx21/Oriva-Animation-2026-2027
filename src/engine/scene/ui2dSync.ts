import type { SceneObject, Transform, Ui2DData, Ui2DKind } from '../../types';

/** World-space ortho frustum height in 2D mode is 6.4 units (-3.2..+3.2). */
export const UI2D_WORLD_HEIGHT = 6.4;
export const UI2D_PX_PER_UNIT = 100;
export const UI2D_DEFAULT_VIEW = { width: 1024, height: 640 };

export const UI2D_CONTAINER_SET = new Set<Ui2DKind>([
  'panel',
  'vbox',
  'hbox',
  'grid',
  'center',
  'margin',
]);

export interface Ui2DViewportSize {
  width: number;
  height: number;
}

export interface Ui2DComputedRect {
  /** Center X in pixels relative to container (or viewport) top-left. */
  centerX: number;
  /** Center Y in pixels relative to container (or viewport) top-left. */
  centerY: number;
  /** Effective pixel width. */
  width: number;
  /** Effective pixel height. */
  height: number;
  /** Whether child flows inside a flex/grid/margin/center container (not free anchor). */
  flowManaged: boolean;
}

export interface AdaptiveUiFrame {
  left: number;
  top: number;
  width: number;
  height: number;
  scale: number;
  logicalWidth: number;
  logicalHeight: number;
}

/**
 * Computes an adaptive virtual CanvasLayer stage fitted cleanly inside the active
 * viewport or camera aspect frame (similar to Godot 4 canvas_items + expand).
 */
export function computeAdaptiveUiFrame(
  containerW: number,
  containerH: number,
  aspectRatio: number | null = null,
): AdaptiveUiFrame {
  const cw = Math.max(1, containerW || UI2D_DEFAULT_VIEW.width);
  const ch = Math.max(1, containerH || UI2D_DEFAULT_VIEW.height);
  let left = 0;
  let top = 0;
  let width = cw;
  let height = ch;
  if (aspectRatio && aspectRatio > 0) {
    const viewAspect = cw / ch;
    if (aspectRatio > viewAspect) {
      width = cw;
      height = cw / aspectRatio;
      top = (ch - height) * 0.5;
    } else {
      height = ch;
      width = ch * aspectRatio;
      left = (cw - width) * 0.5;
    }
  }
  const rawScale = Math.min(width / UI2D_DEFAULT_VIEW.width, height / UI2D_DEFAULT_VIEW.height);
  const scale = Math.max(0.5, Math.min(2.25, rawScale));
  return {
    left,
    top,
    width,
    height,
    scale,
    logicalWidth: width / scale,
    logicalHeight: height / scale,
  };
}

export function getLiveUi2DViewportSize(): Ui2DViewportSize {
  if (typeof document === 'undefined') return { ...UI2D_DEFAULT_VIEW };
  const stage = document.querySelector('.ui2d-stage') as HTMLElement | null;
  if (stage && stage.clientWidth >= 120 && stage.clientHeight >= 120) {
    return { width: stage.clientWidth, height: stage.clientHeight };
  }
  const layer = document.querySelector('.ui2d-layer') as HTMLElement | null;
  if (layer && layer.clientWidth >= 120 && layer.clientHeight >= 120) {
    const frame = computeAdaptiveUiFrame(layer.clientWidth, layer.clientHeight);
    return { width: frame.logicalWidth, height: frame.logicalHeight };
  }
  const canvas = document.querySelector('.viewport canvas') as HTMLElement | null;
  if (canvas && canvas.clientWidth >= 120 && canvas.clientHeight >= 120) {
    const frame = computeAdaptiveUiFrame(canvas.clientWidth, canvas.clientHeight);
    return { width: frame.logicalWidth, height: frame.logicalHeight };
  }
  return { ...UI2D_DEFAULT_VIEW };
}

export function ui2dPixelsPerUnit(viewSize: Ui2DViewportSize): number {
  const h = Math.max(240, viewSize.height || UI2D_DEFAULT_VIEW.height);
  return h / UI2D_WORLD_HEIGHT;
}

/** Resolves CSS anchor box inside a container of size (cw x ch) in pixels (top-left origin). */
function resolveAnchorBox(d: Ui2DData, cw: number, ch: number): { left: number; top: number; width: number; height: number } {
  const x = d.offsetX ?? 0;
  const y = d.offsetY ?? 0;
  const w = Math.max(16, d.width ?? 160);
  const h = Math.max(16, d.height ?? 40);

  switch (d.anchor) {
    case 'top_right':
      return { left: cw - x - w, top: y, width: w, height: h };
    case 'bottom_left':
      return { left: x, top: ch - y - h, width: w, height: h };
    case 'bottom_right':
      return { left: cw - x - w, top: ch - y - h, width: w, height: h };
    case 'center':
      return { left: (cw - w) * 0.5 + x, top: (ch - h) * 0.5 + y, width: w, height: h };
    case 'top_wide':
      return { left: x, top: y, width: Math.max(16, cw - x * 2), height: h };
    case 'bottom_wide':
      return { left: x, top: ch - y - h, width: Math.max(16, cw - x * 2), height: h };
    case 'full_rect':
      return { left: x, top: y, width: Math.max(16, cw - x * 2), height: Math.max(16, ch - y * 2) };
    case 'top_left':
    case 'custom':
    default:
      return { left: x, top: y, width: w, height: h };
  }
}

/** Computes child layout rects inside a Ui2D container, matching CSS flex/grid rules in Ui2DOverlay. */
function computeContainerChildRects(
  parent: SceneObject,
  children: SceneObject[],
  viewSize: Ui2DViewportSize,
): Map<string, Ui2DComputedRect> {
  const out = new Map<string, Ui2DComputedRect>();
  const pd = parent.ui2d;
  if (!pd) return out;

  const pw = Math.max(16, pd.width ?? 240);
  const ph = Math.max(16, pd.height ?? 160);
  const pad = Math.max(0, pd.padding ?? 8);
  const gap = Math.max(0, pd.separation ?? 8);
  const innerW = Math.max(16, pw - pad * 2);
  const innerH = Math.max(16, ph - pad * 2);

  if (pd.kind === 'panel') {
    for (const child of children) {
      if (!child.ui2d) continue;
      const box = resolveAnchorBox(child.ui2d, pw, ph);
      out.set(child.id, {
        centerX: box.left + box.width * 0.5,
        centerY: box.top + box.height * 0.5,
        width: box.width,
        height: box.height,
        flowManaged: false,
      });
    }
    return out;
  }

  if (pd.kind === 'center') {
    for (const child of children) {
      if (!child.ui2d) continue;
      const w = Math.max(16, child.ui2d.width ?? 160);
      const h = Math.max(16, child.ui2d.height ?? 40);
      out.set(child.id, {
        centerX: pw * 0.5,
        centerY: ph * 0.5,
        width: w,
        height: h,
        flowManaged: true,
      });
    }
    return out;
  }

  if (pd.kind === 'margin') {
    for (const child of children) {
      if (!child.ui2d) continue;
      const w = Math.max(16, child.ui2d.width ?? innerW);
      const h = Math.max(16, child.ui2d.height ?? 40);
      out.set(child.id, {
        centerX: pad + w * 0.5,
        centerY: pad + h * 0.5,
        width: w,
        height: h,
        flowManaged: true,
      });
    }
    return out;
  }

  if (pd.kind === 'vbox') {
    const ordered = [...children].filter((c) => Boolean(c.ui2d)).sort((a, b) => (a.ui2d!.zIndex ?? 0) - (b.ui2d!.zIndex ?? 0));
    const align = pd.alignItems ?? 'stretch';
    const justify = pd.justifyContent ?? 'start';
    const totalH = ordered.reduce((sum, c) => sum + Math.max(16, c.ui2d!.height ?? 40), 0) + Math.max(0, ordered.length - 1) * gap;
    const extraY = Math.max(0, innerH - totalH);
    let cursorY = pad;
    let effectiveGap = gap;
    if (justify === 'center') cursorY += extraY * 0.5;
    else if (justify === 'end') cursorY += extraY;
    else if (justify === 'between' && ordered.length > 1) effectiveGap = gap + extraY / (ordered.length - 1);

    for (const child of ordered) {
      const cd = child.ui2d!;
      const h = Math.max(16, cd.height ?? 40);
      const w = align === 'stretch' ? innerW : Math.min(innerW, Math.max(16, cd.width ?? 160));
      let xLeft = pad;
      if (align === 'center') xLeft = pad + (innerW - w) * 0.5;
      else if (align === 'end') xLeft = pad + (innerW - w);
      out.set(child.id, {
        centerX: xLeft + w * 0.5,
        centerY: cursorY + h * 0.5,
        width: w,
        height: h,
        flowManaged: true,
      });
      cursorY += h + effectiveGap;
    }
    return out;
  }

  if (pd.kind === 'hbox') {
    const ordered = [...children].filter((c) => Boolean(c.ui2d)).sort((a, b) => (a.ui2d!.zIndex ?? 0) - (b.ui2d!.zIndex ?? 0));
    const align = pd.alignItems ?? 'center';
    const justify = pd.justifyContent ?? 'start';
    const totalW = ordered.reduce((sum, c) => sum + Math.max(16, c.ui2d!.width ?? 120), 0) + Math.max(0, ordered.length - 1) * gap;
    const extraX = Math.max(0, innerW - totalW);
    let cursorX = pad;
    let effectiveGap = gap;
    if (justify === 'center') cursorX += extraX * 0.5;
    else if (justify === 'end') cursorX += extraX;
    else if (justify === 'between' && ordered.length > 1) effectiveGap = gap + extraX / (ordered.length - 1);

    for (const child of ordered) {
      const cd = child.ui2d!;
      const w = Math.max(16, cd.width ?? 120);
      const h = align === 'stretch' ? innerH : Math.max(16, cd.height ?? 40);
      let yTop = pad;
      if (align === 'center') yTop = pad + (innerH - h) * 0.5;
      else if (align === 'end') yTop = pad + (innerH - h);
      out.set(child.id, {
        centerX: cursorX + w * 0.5,
        centerY: yTop + h * 0.5,
        width: w,
        height: h,
        flowManaged: true,
      });
      cursorX += w + effectiveGap;
    }
    return out;
  }

  if (pd.kind === 'grid') {
    const ordered = [...children].filter((c) => Boolean(c.ui2d)).sort((a, b) => (a.ui2d!.zIndex ?? 0) - (b.ui2d!.zIndex ?? 0));
    const cols = Math.max(1, Math.round(pd.columns ?? 2));
    const cellW = Math.max(16, (innerW - gap * (cols - 1)) / cols);
    let cursorY = pad;
    for (let i = 0; i < ordered.length; i += cols) {
      const row = ordered.slice(i, i + cols);
      const rowH = row.reduce((m, c) => Math.max(m, Math.max(16, c.ui2d!.height ?? 40)), 16);
      row.forEach((child, colIdx) => {
        const h = Math.max(16, child.ui2d!.height ?? 40);
        const xLeft = pad + colIdx * (cellW + gap);
        out.set(child.id, {
          centerX: xLeft + cellW * 0.5,
          centerY: cursorY + h * 0.5,
          width: cellW,
          height: h,
          flowManaged: true,
        });
      });
      cursorY += rowH + gap;
    }
    return out;
  }

  void viewSize;
  return out;
}

export function resolveUi2DRect(
  obj: SceneObject,
  allObjects: SceneObject[],
  viewSize: Ui2DViewportSize = UI2D_DEFAULT_VIEW,
): Ui2DComputedRect | null {
  if (!obj.ui2d) return null;
  const parent = obj.parentId ? allObjects.find((o) => o.id === obj.parentId) : undefined;
  if (parent?.ui2d && UI2D_CONTAINER_SET.has(parent.ui2d.kind)) {
    const siblings = allObjects.filter((o) => o.parentId === parent.id && Boolean(o.ui2d) && o.visible);
    const map = computeContainerChildRects(parent, siblings.includes(obj) ? siblings : [...siblings, obj], viewSize);
    const hit = map.get(obj.id);
    if (hit) return hit;
  }
  const vw = Math.max(320, viewSize.width || UI2D_DEFAULT_VIEW.width);
  const vh = Math.max(240, viewSize.height || UI2D_DEFAULT_VIEW.height);
  const box = resolveAnchorBox(obj.ui2d, vw, vh);
  return {
    centerX: box.left + box.width * 0.5,
    centerY: box.top + box.height * 0.5,
    width: box.width,
    height: box.height,
    flowManaged: false,
  };
}

/**
 * Computes local 3D coordinates `[x, y, z]` and world dimensions `(worldW, worldH)` for a Ui2D object.
 * - Root Ui2D objects map screen center `(vw/2, vh/2)` -> `(0, 0, z)` in XY plane.
 * - Container child Ui2D objects map relative to parent center `(pw/2, ph/2)` -> `(localX, localY, localZ)`.
 */
export function ui2dToLocal3D(
  obj: SceneObject,
  allObjects: SceneObject[],
  viewSize: Ui2DViewportSize = getLiveUi2DViewportSize(),
): { x: number; y: number; z: number; worldW: number; worldH: number; flowManaged: boolean } | null {
  const rect = resolveUi2DRect(obj, allObjects, viewSize);
  if (!rect || !obj.ui2d) return null;

  const ppu = ui2dPixelsPerUnit(viewSize);
  const parent = obj.parentId ? allObjects.find((o) => o.id === obj.parentId) : undefined;
  const hasUiParent = Boolean(parent?.ui2d && UI2D_CONTAINER_SET.has(parent.ui2d.kind));
  const refW = hasUiParent ? Math.max(16, parent!.ui2d!.width ?? 240) : Math.max(320, viewSize.width || UI2D_DEFAULT_VIEW.width);
  const refH = hasUiParent ? Math.max(16, parent!.ui2d!.height ?? 160) : Math.max(240, viewSize.height || UI2D_DEFAULT_VIEW.height);

  const x = (rect.centerX - refW * 0.5) / ppu;
  const y = (refH * 0.5 - rect.centerY) / ppu;
  const defaultZ = hasUiParent
    ? 0.012 + Math.max(0, obj.ui2d.zIndex ?? 1) * 0.001
    : (obj.ui2d.zIndex ?? 0) * 0.002;

  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    z: Number(defaultZ.toFixed(4)),
    worldW: Math.max(0.08, rect.width / ppu),
    worldH: Math.max(0.08, rect.height / ppu),
    flowManaged: rect.flowManaged,
  };
}

/**
 * Updates `obj.transform.position` XY (and Z if uninitialized / parented) from its 2D UI layout.
 * Also cascades to any child UI nodes if `obj` is a container.
 */
export function syncUi2DToTransform(
  obj: SceneObject,
  allObjects: SceneObject[],
  viewSize: Ui2DViewportSize = getLiveUi2DViewportSize(),
  preserveCustomZ = true,
): void {
  if (!obj.ui2d) return;
  const mapped = ui2dToLocal3D(obj, allObjects, viewSize);
  if (!mapped) return;
  const curZ = obj.transform.position[2] ?? 0;
  const parent = obj.parentId ? allObjects.find((o) => o.id === obj.parentId) : undefined;
  const hasUiParent = Boolean(parent?.ui2d && UI2D_CONTAINER_SET.has(parent.ui2d.kind));
  const nextZ = hasUiParent
    ? (preserveCustomZ && Math.abs(curZ) > 0.05 ? curZ : mapped.z)
    : (preserveCustomZ && Math.abs(curZ) > 0.05 ? curZ : mapped.z);
  obj.transform = {
    ...obj.transform,
    position: [mapped.x, mapped.y, nextZ],
  };

  if (UI2D_CONTAINER_SET.has(obj.ui2d.kind)) {
    for (const child of allObjects) {
      if (child.parentId === obj.id && child.ui2d) {
        syncUi2DToTransform(child, allObjects, viewSize, preserveCustomZ);
      }
    }
  }
}

/**
 * Inverse sync: when a `ui2d` object is transformed in 3D view (or Inspector Transform),
 * updates `ui2d.offsetX` and `ui2d.offsetY` so the 2D view reflects the new position in real time.
 */
export function syncTransformToUi2D(
  obj: SceneObject,
  nextTransform: Transform,
  allObjects: SceneObject[],
  viewSize: Ui2DViewportSize = getLiveUi2DViewportSize(),
): void {
  const d = obj.ui2d;
  if (!d) return;
  const ppu = ui2dPixelsPerUnit(viewSize);
  const parent = obj.parentId ? allObjects.find((o) => o.id === obj.parentId) : undefined;
  if (parent?.ui2d && UI2D_CONTAINER_SET.has(parent.ui2d.kind) && parent.ui2d.kind !== 'panel') {
    // Flex/Grid container children derive XY from container flow
    return;
  }

  const cw = parent?.ui2d
    ? Math.max(16, parent.ui2d.width ?? 240)
    : Math.max(320, viewSize.width || UI2D_DEFAULT_VIEW.width);
  const ch = parent?.ui2d
    ? Math.max(16, parent.ui2d.height ?? 160)
    : Math.max(240, viewSize.height || UI2D_DEFAULT_VIEW.height);

  const w = Math.max(16, d.width ?? 160);
  const h = Math.max(16, d.height ?? 40);
  const centerX = cw * 0.5 + nextTransform.position[0] * ppu;
  const centerY = ch * 0.5 - nextTransform.position[1] * ppu;
  const left = centerX - w * 0.5;
  const top = centerY - h * 0.5;

  let offsetX = d.offsetX;
  let offsetY = d.offsetY;

  switch (d.anchor) {
    case 'top_right':
      offsetX = cw - left - w;
      offsetY = top;
      break;
    case 'bottom_left':
      offsetX = left;
      offsetY = ch - top - h;
      break;
    case 'bottom_right':
      offsetX = cw - left - w;
      offsetY = ch - top - h;
      break;
    case 'center':
      offsetX = centerX - cw * 0.5;
      offsetY = centerY - ch * 0.5;
      break;
    case 'top_wide':
      offsetY = top;
      break;
    case 'bottom_wide':
      offsetY = ch - top - h;
      break;
    case 'full_rect':
      break;
    case 'top_left':
    case 'custom':
    default:
      offsetX = left;
      offsetY = top;
      break;
  }

  d.offsetX = Math.round(offsetX);
  d.offsetY = Math.round(offsetY);
}
