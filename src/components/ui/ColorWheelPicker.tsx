import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { PrismIcons } from './PrismIcons';

/* ------------------------------------------------------------------ */
/* Color math (HSV <-> RGB <-> HEX)                                    */
/* ------------------------------------------------------------------ */

interface HSV {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

interface RGB {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
}

const RECENT_KEY = 'prism_recent_colors_v1';
const LEGACY_RECENT_KEY = 'orvia_recent_colors_v1';

const QUICK_PALETTE = [
  '#ffffff',
  '#b7c0d1',
  '#5e6879',
  '#19202c',
  '#07090d',
  '#35d6c8',
  '#5b9dff',
  '#a78bfa',
  '#ff5d6c',
  '#ffb545',
  '#4ade80',
];

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function normalizeHex(raw: string, fallback = '#35d6c8'): string {
  const cleaned = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const [r, g, b] = cleaned.split('');
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned}`.toLowerCase();
  }
  return fallback;
}

function hexToRgb(hex: string): RGB {
  const norm = normalizeHex(hex);
  const n = parseInt(norm.slice(1), 16);
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
  };
}

function rgbToHex({ r, g, b }: RGB): string {
  const to = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

function rgbToHsv({ r, g, b }: RGB): HSV {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

function hsvToRgb({ h, s, v }: HSV): RGB {
  const c = v * s;
  const hh = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 1) { r = c; g = x; }
  else if (hh < 2) { r = x; g = c; }
  else if (hh < 3) { g = c; b = x; }
  else if (hh < 4) { g = x; b = c; }
  else if (hh < 5) { r = x; b = c; }
  else { r = c; b = x; }
  return {
    r: (r + m) * 255,
    g: (g + m) * 255,
    b: (b + m) * 255,
  };
}

function loadRecentColors(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY) ?? localStorage.getItem(LEGACY_RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === 'string' && /^#[0-9a-fA-F]{6}$/.test(x))
      .slice(0, 8);
  } catch {
    return [];
  }
}

function pushRecentColor(hex: string): string[] {
  const norm = normalizeHex(hex);
  const next = [norm, ...loadRecentColors().filter((c) => c !== norm)].slice(0, 8);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

type FormatMode = 'hex' | 'rgb' | 'hsv';

interface EyeDropperResult {
  sRGBHex: string;
}

interface EyeDropperLike {
  open: () => Promise<EyeDropperResult>;
}

declare global {
  interface Window {
    EyeDropper?: new () => EyeDropperLike;
  }
}

/* ------------------------------------------------------------------ */
/* Wheel geometry constants                                            */
/* ------------------------------------------------------------------ */
const WHEEL_SIZE = 188;
const WHEEL_RADIUS = WHEEL_SIZE / 2;
const RING_THICKNESS = 18;
const RING_MID_RADIUS = WHEEL_RADIUS - RING_THICKNESS / 2;
const INNER_RADIUS = WHEEL_RADIUS - RING_THICKNESS - 7;
// Inscribed square inside the ring cavity
const SV_SIZE = Math.floor(INNER_RADIUS * Math.SQRT2);

export function ColorWheelPicker({
  value,
  onChange,
  label,
  variant = 'field',
  className = '',
  disabled = false,
  showHexText = true,
  size = 'md',
}: {
  value: string;
  onChange: (hex: string) => void;
  label?: string;
  variant?: 'field' | 'swatch' | 'accent';
  className?: string;
  disabled?: boolean;
  showHexText?: boolean;
  size?: 'sm' | 'md';
}) {
  const normalizedValue = useMemo(() => normalizeHex(value || '#35d6c8'), [value]);
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<FormatMode>('hex');
  const [hsv, setHsv] = useState<HSV>(() => rgbToHsv(hexToRgb(normalizedValue)));
  const [initialColor, setInitialColor] = useState(normalizedValue);
  const [hexDraft, setHexDraft] = useState(normalizedValue);
  const [copied, setCopied] = useState(false);
  const [recent, setRecent] = useState<string[]>(() => loadRecentColors());
  const [pos, setPos] = useState<{ top: number; left: number; origin: string } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const wheelRef = useRef<HTMLDivElement>(null);
  const svRef = useRef<HTMLDivElement>(null);
  const dragMode = useRef<'ring' | 'sv' | null>(null);
  const lastHexRef = useRef(normalizedValue);

  // Sync external color changes into HSV (preserving hue for grays/black/white)
  useEffect(() => {
    if (normalizedValue === lastHexRef.current) return;
    lastHexRef.current = normalizedValue;
    setHexDraft(normalizedValue);
    const nextHsv = rgbToHsv(hexToRgb(normalizedValue));
    setHsv((prev) => ({
      h: nextHsv.s < 0.001 ? prev.h : nextHsv.h,
      s: nextHsv.s,
      v: nextHsv.v,
    }));
  }, [normalizedValue]);

  const emitHsv = useCallback(
    (next: HSV) => {
      setHsv(next);
      const hex = rgbToHex(hsvToRgb(next));
      lastHexRef.current = hex;
      setHexDraft(hex);
      onChange(hex);
    },
    [onChange],
  );

  const computePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const popW = 248;
    const popH = 342;
    const margin = 10;
    const gap = 8;

    let left = rect.left;
    if (left + popW > window.innerWidth - margin) {
      left = Math.max(margin, rect.right - popW);
    }
    left = clamp(left, margin, window.innerWidth - popW - margin);

    const spaceBelow = window.innerHeight - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const openUp = spaceBelow < popH && spaceAbove > spaceBelow;
    const top = openUp
      ? Math.max(margin, rect.top - gap - popH)
      : Math.min(window.innerHeight - margin - popH, rect.bottom + gap);

    const originX = rect.left + rect.width / 2 < left + popW / 2 ? 'left' : 'right';
    const originY = openUp ? 'bottom' : 'top';
    setPos({ top, left, origin: `${originY} ${originX}` });
  }, []);

  const openPicker = useCallback(() => {
    if (disabled) return;
    const current = normalizeHex(value || '#35d6c8');
    setInitialColor(current);
    setRecent(loadRecentColors());
    const parsed = rgbToHsv(hexToRgb(current));
    setHsv((prev) => ({ h: parsed.s < 0.001 ? prev.h : parsed.h, s: parsed.s, v: parsed.v }));
    setHexDraft(current);
    computePosition();
    setOpen(true);
  }, [computePosition, disabled, value]);

  const closePicker = useCallback(
    (saveRecent = true) => {
      if (saveRecent) {
        const finalHex = lastHexRef.current;
        if (finalHex !== initialColor) {
          setRecent(pushRecentColor(finalHex));
        }
      }
      setOpen(false);
    },
    [initialColor],
  );

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
  }, [open, computePosition]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popRef.current?.contains(target)) return;
      closePicker(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePicker(true);
      }
    };
    const onResize = () => computePosition();
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, closePicker, computePosition]);

  const updateHueFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const el = wheelRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      // Top (12 o'clock) = 0deg to match CSS conic-gradient(from 0deg, ...)
      let deg = (Math.atan2(clientY - cy, clientX - cx) * 180) / Math.PI + 90;
      if (deg < 0) deg += 360;
      emitHsv({ h: deg % 360, s: hsv.s, v: hsv.v });
    },
    [emitHsv, hsv.s, hsv.v],
  );

  const updateSvFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const el = svRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const s = clamp((clientX - r.left) / r.width, 0, 1);
      const v = clamp(1 - (clientY - r.top) / r.height, 0, 1);
      emitHsv({ h: hsv.h, s, v });
    },
    [emitHsv, hsv.h],
  );

  const handleRingPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const el = wheelRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const dist = Math.hypot(dx, dy);
    if (dist < WHEEL_RADIUS - RING_THICKNESS - 2) return;
    dragMode.current = 'ring';
    e.currentTarget.setPointerCapture(e.pointerId);
    updateHueFromClient(e.clientX, e.clientY);
  };

  const handleRingPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragMode.current !== 'ring') return;
    updateHueFromClient(e.clientX, e.clientY);
  };

  const handleSvPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    dragMode.current = 'sv';
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSvFromClient(e.clientX, e.clientY);
  };

  const handleSvPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragMode.current !== 'sv') return;
    updateSvFromClient(e.clientX, e.clientY);
  };

  const stopDrag = () => {
    dragMode.current = null;
  };

  const rgb = useMemo(() => hsvToRgb(hsv), [hsv]);
  const currentHex = useMemo(() => rgbToHex(rgb), [rgb]);
  const pureHueHex = useMemo(() => rgbToHex(hsvToRgb({ h: hsv.h, s: 1, v: 1 })), [hsv.h]);

  const hueRad = ((hsv.h - 90) * Math.PI) / 180;
  const hueKnobX = WHEEL_RADIUS + Math.cos(hueRad) * RING_MID_RADIUS;
  const hueKnobY = WHEEL_RADIUS + Math.sin(hueRad) * RING_MID_RADIUS;

  const commitHexDraft = (raw: string) => {
    const cleaned = raw.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(cleaned)) {
      const hex = normalizeHex(cleaned);
      const next = rgbToHsv(hexToRgb(hex));
      lastHexRef.current = hex;
      setHexDraft(hex);
      setHsv((prev) => ({ h: next.s < 0.001 ? prev.h : next.h, s: next.s, v: next.v }));
      onChange(hex);
    } else {
      setHexDraft(currentHex);
    }
  };

  const setRgbChannel = (channel: keyof RGB, raw: string) => {
    const num = clamp(Number(raw) || 0, 0, 255);
    const nextRgb = { ...rgb, [channel]: num };
    const hex = rgbToHex(nextRgb);
    const nextHsv = rgbToHsv(nextRgb);
    lastHexRef.current = hex;
    setHexDraft(hex);
    setHsv((prev) => ({ h: nextHsv.s < 0.001 ? prev.h : nextHsv.h, s: nextHsv.s, v: nextHsv.v }));
    onChange(hex);
  };

  const pickHexQuick = (hex: string) => {
    const norm = normalizeHex(hex);
    const nextHsv = rgbToHsv(hexToRgb(norm));
    lastHexRef.current = norm;
    setHexDraft(norm);
    setHsv((prev) => ({ h: nextHsv.s < 0.001 ? prev.h : nextHsv.h, s: nextHsv.s, v: nextHsv.v }));
    onChange(norm);
    setRecent(pushRecentColor(norm));
  };

  const handleEyeDropper = async () => {
    if (!window.EyeDropper) return;
    try {
      const eye = new window.EyeDropper();
      const res = await eye.open();
      if (res?.sRGBHex) pickHexQuick(res.sRGBHex);
    } catch {
      // user cancelled eyedropper
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentHex.toUpperCase());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // ignore clipboard errors
    }
  };

  const triggerClass =
    variant === 'accent'
      ? `accent-custom ocw-trigger-accent${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`
      : variant === 'swatch'
        ? `ocw-trigger-swatch ocw-sz-${size}${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`
        : `ocw-trigger-field${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        className={triggerClass}
        aria-label={label ? `${label}: ${normalizedValue}` : `Selecionar cor ${normalizedValue}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={label ?? normalizedValue.toUpperCase()}
        onClick={(e) => {
          e.stopPropagation();
          if (open) closePicker(true);
          else openPicker();
        }}
      >
        <span
          className={variant === 'accent' ? 'accent-custom-dot' : 'ocw-chip'}
          style={{ background: normalizedValue }}
        />
        {variant === 'accent' && label && (
          <span className="accent-custom-label">{label}</span>
        )}
        {variant === 'field' && showHexText && (
          <span className="ocw-trigger-hex">{normalizedValue.toUpperCase()}</span>
        )}
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            className="ocw-popover"
            role="dialog"
            aria-label={label ? `Seletor de cor: ${label}` : 'Roda de cores'}
            style={{
              top: pos.top,
              left: pos.left,
              transformOrigin: pos.origin,
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {/* Header with live preview comparison & actions */}
            <div className="ocw-head">
              <div className="ocw-compare" title="Anterior / Atual">
                <button
                  type="button"
                  className="ocw-compare-old"
                  style={{ background: initialColor }}
                  onClick={() => pickHexQuick(initialColor)}
                  aria-label="Restaurar cor anterior"
                />
                <span className="ocw-compare-new" style={{ background: currentHex }} />
              </div>
              <span className="ocw-head-hex">{currentHex.toUpperCase()}</span>
              <div className="ocw-head-actions">
                {typeof window !== 'undefined' && 'EyeDropper' in window && (
                  <button
                    type="button"
                    className="ocw-mini-btn"
                    title="Conta-gotas"
                    aria-label="Capturar cor da tela"
                    onClick={() => void handleEyeDropper()}
                  >
                    <PrismIcons.Brush size={13} />
                  </button>
                )}
                <button
                  type="button"
                  className="ocw-mini-btn"
                  title="Copiar HEX"
                  aria-label="Copiar código hexadecimal"
                  onClick={() => void handleCopy()}
                >
                  {copied ? <PrismIcons.Check size={13} /> : <PrismIcons.Copy size={13} />}
                </button>
              </div>
            </div>

            {/* Interactive circular Hue ring + SV plane */}
            <div className="ocw-wheel-wrap">
              <div
                ref={wheelRef}
                className="ocw-ring"
                style={{ width: WHEEL_SIZE, height: WHEEL_SIZE }}
                onPointerDown={handleRingPointerDown}
                onPointerMove={handleRingPointerMove}
                onPointerUp={stopDrag}
                onPointerCancel={stopDrag}
              >
                <span
                  className="ocw-hue-knob"
                  style={{
                    left: hueKnobX,
                    top: hueKnobY,
                    background: pureHueHex,
                  }}
                />

                <div
                  ref={svRef}
                  className="ocw-sv"
                  style={{
                    width: SV_SIZE,
                    height: SV_SIZE,
                    background: pureHueHex,
                  }}
                  onPointerDown={handleSvPointerDown}
                  onPointerMove={handleSvPointerMove}
                  onPointerUp={stopDrag}
                  onPointerCancel={stopDrag}
                >
                  <div className="ocw-sv-white" />
                  <div className="ocw-sv-black" />
                  <span
                    className="ocw-sv-knob"
                    style={{
                      left: `${hsv.s * 100}%`,
                      top: `${(1 - hsv.v) * 100}%`,
                      background: currentHex,
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Format switcher & editable numeric values */}
            <div className="ocw-readout">
              <div className="ocw-fmt-seg" role="tablist" aria-label="Formato de cor">
                {(['hex', 'rgb', 'hsv'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={format === m}
                    className={format === m ? 'is-active' : ''}
                    onClick={() => setFormat(m)}
                  >
                    {m.toUpperCase()}
                  </button>
                ))}
              </div>

              {format === 'hex' && (
                <label className="ocw-hex-row">
                  <span>#</span>
                  <input
                    className="ocw-num-input"
                    value={hexDraft.replace(/^#/, '').toUpperCase()}
                    maxLength={6}
                    spellCheck={false}
                    onChange={(e) => {
                      const clean = e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6);
                      setHexDraft(`#${clean}`);
                      if (clean.length === 6) commitHexDraft(clean);
                    }}
                    onBlur={() => commitHexDraft(hexDraft)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitHexDraft(hexDraft);
                    }}
                  />
                </label>
              )}

              {format === 'rgb' && (
                <div className="ocw-triple">
                  <label>
                    <span>R</span>
                    <input
                      className="ocw-num-input"
                      type="number"
                      min={0}
                      max={255}
                      value={Math.round(rgb.r)}
                      onChange={(e) => setRgbChannel('r', e.target.value)}
                    />
                  </label>
                  <label>
                    <span>G</span>
                    <input
                      className="ocw-num-input"
                      type="number"
                      min={0}
                      max={255}
                      value={Math.round(rgb.g)}
                      onChange={(e) => setRgbChannel('g', e.target.value)}
                    />
                  </label>
                  <label>
                    <span>B</span>
                    <input
                      className="ocw-num-input"
                      type="number"
                      min={0}
                      max={255}
                      value={Math.round(rgb.b)}
                      onChange={(e) => setRgbChannel('b', e.target.value)}
                    />
                  </label>
                </div>
              )}

              {format === 'hsv' && (
                <div className="ocw-triple">
                  <label>
                    <span>H</span>
                    <input
                      className="ocw-num-input"
                      type="number"
                      min={0}
                      max={360}
                      value={Math.round(hsv.h)}
                      onChange={(e) =>
                        emitHsv({ h: clamp(Number(e.target.value) || 0, 0, 360), s: hsv.s, v: hsv.v })
                      }
                    />
                  </label>
                  <label>
                    <span>S</span>
                    <input
                      className="ocw-num-input"
                      type="number"
                      min={0}
                      max={100}
                      value={Math.round(hsv.s * 100)}
                      onChange={(e) =>
                        emitHsv({ h: hsv.h, s: clamp((Number(e.target.value) || 0) / 100, 0, 1), v: hsv.v })
                      }
                    />
                  </label>
                  <label>
                    <span>V</span>
                    <input
                      className="ocw-num-input"
                      type="number"
                      min={0}
                      max={100}
                      value={Math.round(hsv.v * 100)}
                      onChange={(e) =>
                        emitHsv({ h: hsv.h, s: hsv.s, v: clamp((Number(e.target.value) || 0) / 100, 0, 1) })
                      }
                    />
                  </label>
                </div>
              )}
            </div>

            {/* Quick palette & recent colors */}
            <div className="ocw-swatches">
              <div className="ocw-swatch-row">
                {QUICK_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className={`ocw-dot${currentHex === hex ? ' is-selected' : ''}`}
                    style={{ background: hex }}
                    title={hex.toUpperCase()}
                    aria-label={hex}
                    onClick={() => pickHexQuick(hex)}
                  />
                ))}
              </div>
              {recent.length > 0 && (
                <div className="ocw-swatch-row ocw-recent-row" aria-label="Cores recentes">
                  {recent.map((hex) => (
                    <button
                      key={`r-${hex}`}
                      type="button"
                      className={`ocw-dot${currentHex === hex ? ' is-selected' : ''}`}
                      style={{ background: hex }}
                      title={`Recente: ${hex.toUpperCase()}`}
                      aria-label={hex}
                      onClick={() => pickHexQuick(hex)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
