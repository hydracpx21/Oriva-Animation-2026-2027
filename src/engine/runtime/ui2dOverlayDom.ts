import type { Project, SceneObject, Ui2DData, Ui2DKind } from '../../types';
import { engineEvents } from '../core/EventBus';
import { computeAdaptiveUiFrame, UI2D_CONTAINER_SET } from '../scene/ui2dSync';
import { isMobileDevice, isMobileOnlyUiKind } from '../../lib/uiMode';
import {
  applyGodotDeadzone,
  clearAllMobileControls,
  clearMobileControlSample,
  setMobileControlSample,
} from '../input/mobileControlsState';

interface Ui2DRuntimePatch {
  text?: string;
  value?: number;
  checked?: boolean;
  visible?: boolean;
  bgColor?: string;
  fillColor?: string;
  textColor?: string;
  opacity?: number;
}

function applyAnchorCss(el: HTMLElement, d: Ui2DData) {
  const x = d.offsetX ?? 0;
  const y = d.offsetY ?? 0;
  const w = Math.max(16, d.width ?? 160);
  const h = Math.max(16, d.height ?? 40);
  el.style.left = '';
  el.style.right = '';
  el.style.top = '';
  el.style.bottom = '';
  el.style.width = '';
  el.style.height = '';

  switch (d.anchor) {
    case 'top_right':
      el.style.right = `${x}px`;
      el.style.top = `${y}px`;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      break;
    case 'bottom_left':
      el.style.left = `${x}px`;
      el.style.bottom = `${y}px`;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      break;
    case 'bottom_right':
      el.style.right = `${x}px`;
      el.style.bottom = `${y}px`;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      break;
    case 'center':
      el.style.left = '50%';
      el.style.top = '50%';
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      break;
    case 'top_wide':
      el.style.left = `${x}px`;
      el.style.right = `${x}px`;
      el.style.top = `${y}px`;
      el.style.height = `${h}px`;
      break;
    case 'bottom_wide':
      el.style.left = `${x}px`;
      el.style.right = `${x}px`;
      el.style.bottom = `${y}px`;
      el.style.height = `${h}px`;
      break;
    case 'full_rect':
      el.style.left = `${x}px`;
      el.style.right = `${x}px`;
      el.style.top = `${y}px`;
      el.style.bottom = `${y}px`;
      break;
    case 'top_left':
    case 'custom':
    default:
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      break;
  }
}

function cssAlign(v?: Ui2DData['alignItems']): string {
  if (v === 'start') return 'flex-start';
  if (v === 'end') return 'flex-end';
  return v ?? 'stretch';
}

function cssJustify(v?: Ui2DData['justifyContent']): string {
  if (v === 'start') return 'flex-start';
  if (v === 'end') return 'flex-end';
  if (v === 'between') return 'space-between';
  return v ?? 'flex-start';
}

function applyContainerLayoutCss(el: HTMLElement, d: Ui2DData) {
  const gap = Math.max(0, d.separation ?? 8);
  const pad = Math.max(0, d.padding ?? 8);
  el.style.padding = `${pad}px`;
  el.style.overflow = 'hidden';
  switch (d.kind) {
    case 'vbox':
      el.style.display = 'flex';
      el.style.flexDirection = 'column';
      el.style.gap = `${gap}px`;
      el.style.alignItems = cssAlign(d.alignItems);
      el.style.justifyContent = cssJustify(d.justifyContent);
      break;
    case 'hbox':
      el.style.display = 'flex';
      el.style.flexDirection = 'row';
      el.style.gap = `${gap}px`;
      el.style.alignItems = cssAlign(d.alignItems ?? 'center');
      el.style.justifyContent = cssJustify(d.justifyContent);
      break;
    case 'grid':
      el.style.display = 'grid';
      el.style.gridTemplateColumns = `repeat(${Math.max(1, Math.round(d.columns ?? 2))}, minmax(0, 1fr))`;
      el.style.gap = `${gap}px`;
      break;
    case 'center':
      el.style.display = 'flex';
      el.style.alignItems = 'center';
      el.style.justifyContent = 'center';
      break;
    case 'margin':
      el.style.display = 'flex';
      el.style.flexDirection = 'column';
      break;
    case 'panel':
      break;
  }
}

/**
 * Self-contained screen-space adaptive Canvas/DOM UI Overlay for StandaloneRuntime.
 * Keeps 2D HUD elements fixed on screen in 3D games and adapts across screen sizes.
 */
export class StandaloneUi2DOverlay {
  private canvas: HTMLCanvasElement;
  private project: Project;
  private layer: HTMLDivElement | null = null;
  private stage: HTMLDivElement | null = null;
  private overrides = new Map<string, Ui2DRuntimePatch>();
  private lastW = 1024;
  private lastH = 640;
  private lastAspect: number | null = null;
  private overlayVisible = true;
  private dirty = true;

  constructor(canvas: HTMLCanvasElement, project: Project) {
    this.canvas = canvas;
    this.project = project;
    this.mount();
  }

  private mount() {
    if (typeof document === 'undefined') return;
    const parent = this.canvas.parentElement;
    if (!parent) return;
    if (getComputedStyle(parent).position === 'static') {
      parent.style.position = 'relative';
    }
    const layer = document.createElement('div');
    layer.className = 'ui2d-layer is-playing';
    layer.style.position = 'absolute';
    layer.style.pointerEvents = 'none';
    layer.style.overflow = 'hidden';
    layer.style.zIndex = '8';

    const stage = document.createElement('div');
    stage.className = 'ui2d-stage';
    stage.style.position = 'absolute';
    stage.style.pointerEvents = 'none';
    stage.style.overflow = 'hidden';

    layer.appendChild(stage);
    parent.appendChild(layer);
    this.layer = layer;
    this.stage = stage;
    this.syncLayout();
    this.render();
  }

  private findTarget(idOrName: string): SceneObject | undefined {
    return this.project.objects.find((o) => (o.id === idOrName || o.name === idOrName) && Boolean(o.ui2d));
  }

  private effectiveData(obj: SceneObject): { d: Ui2DData; visible: boolean } | null {
    if (!obj.ui2d) return null;
    const ov = this.overrides.get(obj.id);
    const visible = ov?.visible !== undefined ? ov.visible : obj.visible;
    const d: Ui2DData = ov
      ? {
          ...obj.ui2d,
          ...(ov.text !== undefined ? { text: ov.text } : {}),
          ...(ov.value !== undefined ? { value: ov.value } : {}),
          ...(ov.checked !== undefined ? { checked: ov.checked } : {}),
          ...(ov.bgColor !== undefined ? { bgColor: ov.bgColor } : {}),
          ...(ov.fillColor !== undefined ? { fillColor: ov.fillColor } : {}),
          ...(ov.textColor !== undefined ? { textColor: ov.textColor } : {}),
          ...(ov.opacity !== undefined ? { opacity: ov.opacity } : {}),
        }
      : obj.ui2d;
    return { d, visible };
  }

  resize(width: number, height: number, aspectRatio: number | null = null) {
    this.lastW = Math.max(1, width);
    this.lastH = Math.max(1, height);
    this.lastAspect = aspectRatio;
    this.syncLayout();
  }

  setVisible(visible: boolean) {
    if (this.overlayVisible === visible) return;
    this.overlayVisible = visible;
    if (!visible) clearAllMobileControls();
    if (this.layer) {
      this.layer.style.display = visible ? 'block' : 'none';
    }
  }

  setUiText(idOrName: string, text: string) {
    const obj = this.findTarget(idOrName);
    if (!obj) return;
    const cur = this.overrides.get(obj.id) ?? {};
    if (cur.text === text) return;
    this.overrides.set(obj.id, { ...cur, text });
    this.dirty = true;
  }

  setUiValue(idOrName: string, value: number) {
    const obj = this.findTarget(idOrName);
    if (!obj) return;
    const cur = this.overrides.get(obj.id) ?? {};
    if (cur.value === value) return;
    this.overrides.set(obj.id, { ...cur, value });
    this.dirty = true;
  }

  setUiVisible(idOrName: string, visible: boolean) {
    const obj = this.findTarget(idOrName);
    if (!obj) return;
    const cur = this.overrides.get(obj.id) ?? {};
    if (cur.visible === visible) return;
    this.overrides.set(obj.id, { ...cur, visible });
    this.dirty = true;
  }

  getUiText(idOrName: string): string {
    const obj = this.findTarget(idOrName);
    if (!obj) return '';
    return this.effectiveData(obj)?.d.text ?? '';
  }

  getUiValue(idOrName: string): number {
    const obj = this.findTarget(idOrName);
    if (!obj) return 0;
    return this.effectiveData(obj)?.d.value ?? 0;
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.render();
  }

  private syncLayout() {
    if (!this.layer || !this.stage) return;
    const cw = this.canvas.clientWidth || this.lastW;
    const ch = this.canvas.clientHeight || this.lastH;
    this.layer.style.left = `${this.canvas.offsetLeft}px`;
    this.layer.style.top = `${this.canvas.offsetTop}px`;
    this.layer.style.width = `${cw}px`;
    this.layer.style.height = `${ch}px`;
    const frame = computeAdaptiveUiFrame(cw, ch, this.lastAspect);
    this.stage.style.left = `${frame.left}px`;
    this.stage.style.top = `${frame.top}px`;
    this.stage.style.width = `${frame.logicalWidth}px`;
    this.stage.style.height = `${frame.logicalHeight}px`;
    this.stage.style.transform = `scale(${frame.scale})`;
    this.stage.style.transformOrigin = 'top left';
  }

  private render() {
    const stage = this.stage;
    if (!stage) return;
    stage.innerHTML = '';

    const onMobile = isMobileDevice();
    const colVis = new Map(this.project.collections.map((c) => [c.id, c.visible]));
    const nodes = this.project.objects.filter((o) => {
      if (!o.ui2d) return false;
      if (isMobileOnlyUiKind(o.ui2d.kind) && !onMobile) return false;
      if (!(colVis.get(o.collectionId) ?? true)) return false;
      const eff = this.effectiveData(o);
      return Boolean(eff?.visible);
    });
    if (nodes.length === 0) return;

    const idSet = new Set(nodes.map((n) => n.id));
    const byParent = new Map<string, SceneObject[]>();
    for (const obj of nodes) {
      const pk = obj.parentId && idSet.has(obj.parentId) ? obj.parentId : '__root__';
      const arr = byParent.get(pk) ?? [];
      arr.push(obj);
      byParent.set(pk, arr);
    }
    for (const arr of byParent.values()) {
      arr.sort((a, b) => (a.ui2d?.zIndex ?? 0) - (b.ui2d?.zIndex ?? 0));
    }

    const buildNode = (obj: SceneObject, inContainer: boolean, parentKind?: Ui2DKind): HTMLElement => {
      const d = this.effectiveData(obj)!.d;
      const isContainer = UI2D_CONTAINER_SET.has(d.kind);
      const isFlexOrGridChild = inContainer && parentKind !== 'panel';
      const interactive =
        d.kind === 'button' ||
        d.kind === 'line_edit' ||
        d.kind === 'check_box' ||
        d.kind === 'slider' ||
        isMobileOnlyUiKind(d.kind);

      const wrap = document.createElement('div');
      wrap.className = `ui2d-node is-playing${!isFlexOrGridChild ? ' is-root' : ''}`;
      wrap.style.boxSizing = 'border-box';
      wrap.style.userSelect = 'none';
      wrap.style.pointerEvents = interactive ? 'auto' : 'none';
      wrap.style.zIndex = String(d.zIndex ?? 1);
      wrap.style.opacity = String(d.opacity ?? 1);
      wrap.style.backgroundColor = d.bgColor ?? 'transparent';
      const bw = d.borderWidth ?? 0;
      wrap.style.borderStyle = bw > 0 ? 'solid' : 'none';
      wrap.style.borderWidth = `${bw}px`;
      wrap.style.borderColor = d.borderColor ?? 'transparent';
      wrap.style.borderRadius = `${d.borderRadius ?? 0}px`;
      wrap.style.color = d.textColor ?? '#f1f5f9';
      wrap.style.fontSize = `${d.fontSize ?? 14}px`;
      wrap.style.fontWeight = String(d.fontWeight ?? 500);

      if (isFlexOrGridChild) {
        wrap.style.position = 'relative';
        wrap.style.minWidth = `${Math.min(d.width ?? 120, 48)}px`;
        wrap.style.minHeight = `${Math.min(d.height ?? 32, 24)}px`;
        wrap.style.width = parentKind === 'grid' || parentKind === 'vbox' ? '100%' : `${d.width ?? 160}px`;
        wrap.style.height = `${d.height ?? 40}px`;
        wrap.style.flexShrink = '0';
      } else {
        wrap.style.position = 'absolute';
        applyAnchorCss(wrap, d);
      }

      const rzDeg = -((obj.transform.rotation?.[2] ?? 0) * 180) / Math.PI;
      const sx = obj.transform.scale?.[0] ?? 1;
      const sy = obj.transform.scale?.[1] ?? 1;
      const hasRotOrScale = Math.abs(rzDeg) > 0.05 || Math.abs(sx - 1) > 0.002 || Math.abs(sy - 1) > 0.002;
      const baseTx = !isFlexOrGridChild && d.anchor === 'center'
        ? `translate(calc(-50% + ${d.offsetX ?? 0}px), calc(-50% + ${d.offsetY ?? 0}px))`
        : '';
      const combinedTx = [
        baseTx,
        hasRotOrScale ? `rotate(${rzDeg.toFixed(2)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})` : '',
      ].filter(Boolean).join(' ');
      if (combinedTx) {
        wrap.style.transform = combinedTx;
        wrap.style.transformOrigin = 'center center';
      }

      if (isContainer) applyContainerLayoutCss(wrap, d);

      const min = d.min ?? 0;
      const max = d.max ?? 100;
      const val = d.value ?? 0;
      const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;

      if (d.kind === 'label') {
        const lbl = document.createElement('div');
        lbl.className = 'ui2d-label';
        lbl.style.display = 'flex';
        lbl.style.alignItems = 'center';
        lbl.style.width = '100%';
        lbl.style.height = '100%';
        lbl.style.justifyContent = d.textAlign === 'center' ? 'center' : d.textAlign === 'right' ? 'flex-end' : 'flex-start';
        lbl.style.textAlign = d.textAlign ?? 'left';
        lbl.style.padding = '0 4px';
        lbl.textContent = d.text ?? 'Texto';
        wrap.appendChild(lbl);
      } else if (d.kind === 'button') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ui2d-btn';
        btn.style.width = '100%';
        btn.style.height = '100%';
        btn.style.border = 'none';
        btn.style.background = 'transparent';
        btn.style.color = 'inherit';
        btn.style.font = 'inherit';
        btn.style.cursor = 'pointer';
        btn.textContent = d.text ?? 'Botão';
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          engineEvents.emit('custom', { name: `ui:${obj.name}:pressed`, payload: { id: obj.id, name: obj.name, text: d.text } });
          engineEvents.emit('custom', { name: '__ui_button_pressed__', payload: { id: obj.id, name: obj.name, text: d.text } });
        });
        wrap.appendChild(btn);
      } else if (d.kind === 'progress_bar') {
        const bar = document.createElement('div');
        bar.style.position = 'relative';
        bar.style.width = '100%';
        bar.style.height = '100%';
        bar.style.overflow = 'hidden';
        bar.style.display = 'flex';
        bar.style.alignItems = 'center';
        bar.style.justifyContent = 'center';

        const fill = document.createElement('div');
        fill.style.position = 'absolute';
        fill.style.left = '0';
        fill.style.top = '0';
        fill.style.bottom = '0';
        fill.style.width = `${pct}%`;
        fill.style.backgroundColor = d.fillColor ?? '#22c55e';
        bar.appendChild(fill);

        if (d.showPercentage !== false) {
          const pctEl = document.createElement('span');
          pctEl.style.position = 'relative';
          pctEl.style.zIndex = '2';
          pctEl.style.fontWeight = '700';
          pctEl.textContent = `${Math.round(pct)}%`;
          bar.appendChild(pctEl);
        }
        wrap.appendChild(bar);
      } else if (d.kind === 'texture_rect') {
        const tex = d.textureId ? this.project.textures.find((t) => t.id === d.textureId) : undefined;
        if (tex) {
          const img = document.createElement('img');
          img.src = tex.dataUrl;
          img.alt = obj.name;
          img.draggable = false;
          img.style.width = '100%';
          img.style.height = '100%';
          img.style.display = 'block';
          img.style.objectFit = d.objectFit ?? 'contain';
          wrap.appendChild(img);
        }
      } else if (d.kind === 'line_edit') {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.value = d.text ?? '';
        inp.placeholder = d.placeholder ?? 'Digite aqui...';
        inp.style.width = '100%';
        inp.style.height = '100%';
        inp.style.border = 'none';
        inp.style.outline = 'none';
        inp.style.background = 'transparent';
        inp.style.color = 'inherit';
        inp.style.font = 'inherit';
        inp.style.padding = `0 ${d.padding ?? 10}px`;
        inp.addEventListener('input', () => {
          this.setUiText(obj.id, inp.value);
          engineEvents.emit('custom', { name: `ui:${obj.name}:changed`, payload: { id: obj.id, name: obj.name, text: inp.value } });
        });
        wrap.appendChild(inp);
      } else if (d.kind === 'check_box') {
        const row = document.createElement('div');
        row.style.display = 'flex';
        row.style.alignItems = 'center';
        row.style.gap = '8px';
        row.style.width = '100%';
        row.style.height = '100%';
        row.style.cursor = 'pointer';
        row.style.padding = '0 4px';

        const box = document.createElement('span');
        box.style.width = '16px';
        box.style.height = '16px';
        box.style.borderRadius = '4px';
        box.style.border = `1.5px solid ${d.checked ? (d.fillColor ?? '#6366f1') : '#64748b'}`;
        box.style.backgroundColor = d.checked ? (d.fillColor ?? '#6366f1') : 'rgba(15,23,42,0.75)';
        box.style.display = 'flex';
        box.style.alignItems = 'center';
        box.style.justifyContent = 'center';
        box.style.color = '#fff';
        box.style.fontSize = '11px';
        box.style.fontWeight = '800';
        box.textContent = d.checked ? '✓' : '';

        const txt = document.createElement('span');
        txt.textContent = d.text ?? 'Ativado';
        row.append(box, txt);
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          const cur = this.overrides.get(obj.id) ?? {};
          const next = !d.checked;
          this.overrides.set(obj.id, { ...cur, checked: next });
          this.dirty = true;
          engineEvents.emit('custom', { name: `ui:${obj.name}:toggled`, payload: { id: obj.id, name: obj.name, checked: next } });
        });
        wrap.appendChild(row);
      } else if (d.kind === 'slider') {
        const box = document.createElement('div');
        box.style.width = '100%';
        box.style.height = '100%';
        box.style.display = 'flex';
        box.style.alignItems = 'center';
        box.style.padding = '0 6px';
        const rng = document.createElement('input');
        rng.type = 'range';
        rng.min = String(min);
        rng.max = String(max);
        rng.value = String(val);
        rng.style.width = '100%';
        rng.style.margin = '0';
        rng.style.accentColor = d.fillColor ?? '#6366f1';
        rng.addEventListener('input', () => {
          const next = Number(rng.value);
          this.setUiValue(obj.id, next);
          engineEvents.emit('custom', { name: `ui:${obj.name}:changed`, payload: { id: obj.id, name: obj.name, value: next } });
        });
        box.appendChild(rng);
        wrap.appendChild(box);
      } else if (d.kind === 'mobile_joystick') {
        const joy = document.createElement('div');
        joy.className = 'ui2d-joystick';
        joy.style.backgroundColor = d.bgColor ?? 'rgba(22, 24, 30, 0.88)';
        const ring = document.createElement('div');
        ring.className = 'ui2d-joystick-inner-ring';
        ring.style.borderColor = d.borderColor ?? 'rgba(255,255,255,0.9)';
        joy.appendChild(ring);

        const showArrows = d.showDirectionArrows !== false;
        const arrows: Record<'up' | 'down' | 'left' | 'right', HTMLDivElement> | null = showArrows
          ? {
              up: Object.assign(document.createElement('div'), { className: 'ui2d-joystick-arrow is-up' }),
              down: Object.assign(document.createElement('div'), { className: 'ui2d-joystick-arrow is-down' }),
              left: Object.assign(document.createElement('div'), { className: 'ui2d-joystick-arrow is-left' }),
              right: Object.assign(document.createElement('div'), { className: 'ui2d-joystick-arrow is-right' }),
            }
          : null;
        if (arrows) joy.append(arrows.up, arrows.down, arrows.left, arrows.right);

        const knobScale = Math.max(0.24, Math.min(0.68, d.knobScale ?? 0.44));
        const knob = document.createElement('div');
        knob.className = 'ui2d-joystick-knob';
        knob.style.width = `${Math.round(knobScale * 100)}%`;
        knob.style.height = `${Math.round(knobScale * 100)}%`;
        knob.style.backgroundColor = d.knobColor ?? '#4a4e57';
        joy.appendChild(knob);

        let pid: number | null = null;
        const updateStick = (cx: number, cy: number) => {
          const rect = joy.getBoundingClientRect();
          const maxR = Math.max(12, Math.min(rect.width, rect.height) * 0.5 * (1 - knobScale * 0.68));
          const dx = cx - (rect.left + rect.width * 0.5);
          const dy = cy - (rect.top + rect.height * 0.5);
          const dist = Math.hypot(dx, dy);
          const clamped = Math.min(maxR, dist);
          const ang = Math.atan2(dy, dx);
          const kx = dist > 1e-4 ? Math.cos(ang) * clamped : 0;
          const ky = dist > 1e-4 ? Math.sin(ang) * clamped : 0;
          const f = applyGodotDeadzone(kx / maxR, -ky / maxR, d.deadzone ?? 0.12);
          knob.style.transform = `translate(${((kx / Math.max(1, rect.width)) * 100) * 2.2}%, ${((ky / Math.max(1, rect.height)) * 100) * 2.2}%)`;
          if (arrows) {
            arrows.up.classList.toggle('is-active', f.y > 0.25);
            arrows.down.classList.toggle('is-active', f.y < -0.25);
            arrows.left.classList.toggle('is-active', f.x < -0.25);
            arrows.right.classList.toggle('is-active', f.x > 0.25);
          }
          setMobileControlSample(obj.id, {
            kind: 'joystick',
            joyX: f.x,
            joyY: f.y,
            axisX: 0,
            axisY: 0,
            axisZ: 0,
            vertical: 0,
            rotateToMovement: d.rotateToMovement !== false,
            speedScale: d.sensitivity ?? 1,
            smoothing: d.smoothing ?? 0.18,
            targetObjectId: d.targetObjectId ?? null,
            active: true,
          });
        };
        const resetStick = () => {
          pid = null;
          knob.style.transform = '';
          if (arrows) Object.values(arrows).forEach((a) => a.classList.remove('is-active'));
          clearMobileControlSample(obj.id);
        };
        joy.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          pid = e.pointerId;
          try { joy.setPointerCapture(e.pointerId); } catch { /* noop */ }
          updateStick(e.clientX, e.clientY);
        });
        joy.addEventListener('pointermove', (e) => {
          if (pid !== e.pointerId) return;
          e.stopPropagation();
          updateStick(e.clientX, e.clientY);
        });
        joy.addEventListener('pointerup', (e) => {
          if (pid !== e.pointerId) return;
          e.stopPropagation();
          resetStick();
        });
        joy.addEventListener('pointercancel', resetStick);
        wrap.appendChild(joy);
      } else if (d.kind === 'mobile_vertical') {
        const pad = document.createElement('div');
        pad.className = 'ui2d-vertical-pad';
        const makeBtn = (dir: 1 | -1, triCls: string, label: string) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ui2d-vertical-btn';
          btn.setAttribute('aria-label', label);
          btn.style.backgroundColor = d.bgColor ?? 'rgba(24, 26, 32, 0.9)';
          const tri = document.createElement('span');
          tri.className = triCls;
          btn.appendChild(tri);
          let pid: number | null = null;
          btn.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            pid = e.pointerId;
            btn.classList.add('is-active');
            try { btn.setPointerCapture(e.pointerId); } catch { /* noop */ }
            setMobileControlSample(obj.id, {
              kind: 'vertical',
              joyX: 0,
              joyY: 0,
              axisX: 0,
              axisY: 0,
              axisZ: 0,
              vertical: dir,
              verticalMode: d.verticalMode ?? 'move',
              speedScale: d.sensitivity ?? 1,
              smoothing: d.smoothing ?? 0.16,
              targetObjectId: d.targetObjectId ?? null,
              active: true,
            });
          });
          const stop = (e?: PointerEvent) => {
            if (e && pid !== e.pointerId) return;
            pid = null;
            btn.classList.remove('is-active');
            clearMobileControlSample(obj.id);
          };
          btn.addEventListener('pointerup', stop);
          btn.addEventListener('pointercancel', () => stop());
          return btn;
        };
        pad.append(
          makeBtn(1, 'ui2d-vertical-tri-up', 'Subir'),
          makeBtn(-1, 'ui2d-vertical-tri-down', 'Descer'),
        );
        wrap.appendChild(pad);
      } else if (d.kind === 'mobile_axis_pad') {
        const pad = document.createElement('div');
        pad.className = 'ui2d-axis-pad';
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('viewBox', '0 0 100 100');
        svg.setAttribute('class', 'ui2d-axis-svg');

        const poles: Array<{ key: string; x: number; y: number; color: string; stroke: string; label?: string; vec: [number, number, number] }> = [
          { key: '+y', x: 50, y: 17, color: '#84cc16', stroke: '#a3e635', label: 'Y', vec: [0, 1, 0] },
          { key: '-y', x: 50, y: 83, color: 'rgba(101, 163, 13, 0.56)', stroke: '#84cc16', vec: [0, -1, 0] },
          { key: '+x', x: 80, y: 63, color: '#ef4444', stroke: '#f87171', label: 'X', vec: [1, 0, 0] },
          { key: '-x', x: 20, y: 37, color: 'rgba(185, 28, 28, 0.56)', stroke: '#ef4444', vec: [-1, 0, 0] },
          { key: '+z', x: 20, y: 63, color: '#3b82f6', stroke: '#60a5fa', label: 'Z', vec: [0, 0, 1] },
          { key: '-z', x: 80, y: 37, color: 'rgba(37, 99, 235, 0.56)', stroke: '#3b82f6', vec: [0, 0, -1] },
        ];
        for (const p of poles.filter((item) => !item.label)) {
          const c = document.createElementNS(svgNS, 'circle');
          c.setAttribute('cx', String(p.x));
          c.setAttribute('cy', String(p.y));
          c.setAttribute('r', '9.5');
          c.setAttribute('fill', p.color);
          c.setAttribute('stroke', p.stroke);
          c.setAttribute('stroke-width', '1.6');
          svg.appendChild(c);
        }
        for (const [x2, y2, col] of [[50, 17, '#84cc16'], [80, 63, '#ef4444'], [20, 63, '#3b82f6']] as const) {
          const ln = document.createElementNS(svgNS, 'line');
          ln.setAttribute('x1', '50'); ln.setAttribute('y1', '50');
          ln.setAttribute('x2', String(x2)); ln.setAttribute('y2', String(y2));
          ln.setAttribute('stroke', col); ln.setAttribute('stroke-width', '3.2'); ln.setAttribute('stroke-linecap', 'round');
          svg.appendChild(ln);
        }
        const centerDot = document.createElementNS(svgNS, 'circle');
        centerDot.setAttribute('cx', '50'); centerDot.setAttribute('cy', '50'); centerDot.setAttribute('r', '3');
        centerDot.setAttribute('fill', 'rgba(241, 245, 249, 0.85)');
        svg.appendChild(centerDot);
        for (const p of poles.filter((item) => Boolean(item.label))) {
          const c = document.createElementNS(svgNS, 'circle');
          c.setAttribute('cx', String(p.x)); c.setAttribute('cy', String(p.y)); c.setAttribute('r', '10.5');
          c.setAttribute('fill', p.color); c.setAttribute('stroke', p.stroke); c.setAttribute('stroke-width', '1');
          const tx = document.createElementNS(svgNS, 'text');
          tx.setAttribute('x', String(p.x)); tx.setAttribute('y', String(p.y + 0.8));
          tx.setAttribute('text-anchor', 'middle'); tx.setAttribute('dominant-baseline', 'central');
          tx.setAttribute('fill', '#0b0f17'); tx.setAttribute('font-size', '11.5'); tx.setAttribute('font-weight', '700');
          tx.textContent = p.label!;
          svg.append(c, tx);
        }
        pad.appendChild(svg);

        let pid: number | null = null;
        let lockedPole: string = 'free';
        const handleAxis = (cx: number, cy: number, isDown: boolean) => {
          const rect = pad.getBoundingClientRect();
          const nx = ((cx - rect.left) / Math.max(1, rect.width)) * 100;
          const ny = ((cy - rect.top) / Math.max(1, rect.height)) * 100;
          if (isDown) {
            lockedPole = 'free';
            let bestDist = 17;
            for (const p of poles) {
              const dist = Math.hypot(nx - p.x, ny - p.y);
              if (dist < bestDist) { bestDist = dist; lockedPole = p.key; }
            }
          }
          let ax = 0, ay = 0, az = 0;
          if (lockedPole !== 'free') {
            const p = poles.find((item) => item.key === lockedPole)!;
            [ax, ay, az] = p.vec;
          } else {
            const dz = applyGodotDeadzone(Math.max(-1, Math.min(1, (nx - 50) / 36)), Math.max(-1, Math.min(1, -(ny - 50) / 36)), d.deadzone ?? 0.1);
            ax = dz.x;
            if (Math.abs(dz.y) > Math.abs(dz.x) * 0.45) ay = dz.y;
            else az = -dz.x * 0.35 - dz.y * 0.65;
            const mm = Math.max(1, Math.hypot(ax, ay, az));
            ax /= mm; ay /= mm; az /= mm;
          }
          setMobileControlSample(obj.id, {
            kind: 'axis_pad',
            joyX: 0,
            joyY: 0,
            axisX: ax,
            axisY: d.invertY ? -ay : ay,
            axisZ: d.invertZ ? -az : az,
            vertical: 0,
            axisSpace: d.axisSpace ?? 'world',
            rotateToMovement: Boolean(d.rotateToMovement),
            speedScale: d.sensitivity ?? 1,
            smoothing: d.smoothing ?? 0.18,
            targetObjectId: d.targetObjectId ?? null,
            active: true,
          });
        };
        const resetPad = () => {
          pid = null;
          lockedPole = 'free';
          clearMobileControlSample(obj.id);
        };
        pad.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          pid = e.pointerId;
          try { pad.setPointerCapture(e.pointerId); } catch { /* noop */ }
          handleAxis(e.clientX, e.clientY, true);
        });
        pad.addEventListener('pointermove', (e) => {
          if (pid !== e.pointerId) return;
          e.stopPropagation();
          handleAxis(e.clientX, e.clientY, false);
        });
        pad.addEventListener('pointerup', (e) => {
          if (pid !== e.pointerId) return;
          e.stopPropagation();
          resetPad();
        });
        pad.addEventListener('pointercancel', resetPad);
        wrap.appendChild(pad);
      }

      if (isContainer) {
        for (const child of byParent.get(obj.id) ?? []) {
          wrap.appendChild(buildNode(child, true, d.kind));
        }
      }
      return wrap;
    };

    for (const root of byParent.get('__root__') ?? []) {
      stage.appendChild(buildNode(root, false));
    }
  }

  dispose() {
    clearAllMobileControls();
    this.layer?.remove();
    this.layer = null;
    this.stage = null;
    this.overrides.clear();
  }
}
