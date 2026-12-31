import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PrismIcons } from './PrismIcons';
import { notify, useToastStore, type ToastItem, type ToastOptions, type ToastVariant } from '../../store/toastStore';
import { ColorWheelPicker } from './ColorWheelPicker';

export function Section({
  title, children, defaultOpen = true, right, dense, icon,
}: {
  title: string; children: React.ReactNode; defaultOpen?: boolean; right?: React.ReactNode; dense?: boolean;
  icon?: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`section${open ? ' open' : ''}`}>
      <div
        className="section-head"
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(!open);
          }
        }}
      >
        <span className={`section-caret${open ? ' open' : ''}`}>
          <PrismIcons.ChevronDown size={12} />
        </span>
        {icon && <span className="section-icon">{icon}</span>}
        <span className="section-title">{title}</span>
        <span className="spacer" />
        {right && <div className="section-right" onClick={(e) => e.stopPropagation()}>{right}</div>}
      </div>
      {open && <div className="section-body" style={dense ? { gap: 5 } : undefined}>{children}</div>}
    </div>
  );
}

export function Field({ label, children, col }: { label: string; children: React.ReactNode; col?: boolean }) {
  return (
    <div className={`field${col ? ' col' : ''}`}>
      <label>{label}</label>
      <div className="field-control">{children}</div>
    </div>
  );
}

function formatNumberDisplay(value: number, precision: number, minDecimals: number): string {
  const rounded = Number(value.toFixed(precision));
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  const raw = String(safe);
  if (minDecimals <= 0) return raw;
  if (raw.includes('e') || raw.includes('E')) return safe.toFixed(minDecimals);
  const dot = raw.indexOf('.');
  if (dot === -1) return safe.toFixed(minDecimals);
  const currentDecimals = raw.length - dot - 1;
  return currentDecimals < minDecimals ? safe.toFixed(minDecimals) : raw;
}

export function NumberField({
  value, onChange, step = 0.01, min, max, precision = 3, minDecimals = 0, disabled, title,
}: {
  value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number;
  precision?: number; minDecimals?: number; disabled?: boolean; title?: string;
}) {
  const [text, setText] = useState(formatNumberDisplay(value, precision, minDecimals));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(formatNumberDisplay(value, precision, minDecimals));
  }, [value, precision, minDecimals, focused]);
  const commit = (raw: string) => {
    const n = Number(raw.replace(',', '.'));
    if (Number.isFinite(n)) {
      let v = n;
      if (min !== undefined) v = Math.max(min, v);
      if (max !== undefined) v = Math.min(max, v);
      onChange(v);
    } else setText(formatNumberDisplay(value, precision, minDecimals));
  };
  return (
    <input
      className="num"
      title={title}
      disabled={disabled}
      value={text}
      inputMode="decimal"
      onFocus={(e) => { setFocused(true); e.currentTarget.select(); }}
      onBlur={() => { setFocused(false); commit(text); }}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); }
        if (e.key === 'ArrowUp') { e.preventDefault(); onChange(value + step); }
        if (e.key === 'ArrowDown') { e.preventDefault(); onChange(value - step); }
      }}
    />
  );
}

export function Vec3Field({
  value, onChange, step = 0.01, precision = 3, minDecimals = 0, suffix,
}: {
  value: [number, number, number]; onChange: (v: [number, number, number]) => void;
  step?: number; precision?: number; minDecimals?: number; suffix?: string[];
}) {
  return (
    <div className="vec3">
      {(['x', 'y', 'z'] as const).map((axis, i) => (
        <div className={`wrap axis-wrap-${axis}`} key={axis}>
          <span className={`axis ${axis}`}>{suffix?.[i] ?? axis.toUpperCase()}</span>
          <NumberField
            value={value[i]}
            step={step}
            precision={precision}
            minDecimals={minDecimals}
            onChange={(v) => {
              const next: [number, number, number] = [...value];
              next[i] = v;
              onChange(next);
            }}
          />
        </div>
      ))}
    </div>
  );
}

export function SliderField({
  label, value, min, max, step = 0.01, onChange, format, disabled,
}: {
  label?: string; value: number; min: number; max: number; step?: number;
  onChange: (v: number) => void; format?: (v: number) => string; disabled?: boolean;
}) {
  const pct = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
  return (
    <div className="slider-field">
      {label && (
        <div className="slider-meta">
          <label>{label}</label>
          <span className="slider-val">{format ? format(value) : value.toFixed(2)}</span>
        </div>
      )}
      <div className="slider-track-wrap">
        <input
          type="range"
          className="slider-input"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          style={{ ['--pct' as any]: `${pct}%` }}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </div>
    </div>
  );
}

export function ColorField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label?: string }) {
  return <ColorWheelPicker value={value} onChange={onChange} label={label} variant="field" />;
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={`switch${on ? ' on' : ''}`}
      aria-label={label}
      title={label}
      onClick={() => onChange(!on)}
    />
  );
}

export function ToggleRow({ label, on, onChange, hint }: { label: string; on: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <div className="toggle-row">
      <div className="toggle-row-text">
        <span className="toggle-row-label">{label}</span>
        {hint && <span className="toggle-row-hint">{hint}</span>}
      </div>
      <Toggle on={on} onChange={onChange} label={label} />
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
  swatch?: string;
  disabled?: boolean;
}

export function SelectField({
  value,
  onChange,
  options,
  label,
  placeholder = 'Selecionar…',
  size = 'md',
  searchable,
  className = '',
  style,
  title,
  disabled = false,
  align = 'left',
}: {
  value: string;
  onChange: (v: string) => void;
  options: SelectOption[];
  label?: string;
  placeholder?: string;
  size?: 'xs' | 'sm' | 'md';
  searchable?: boolean;
  className?: string;
  style?: React.CSSProperties;
  title?: string;
  disabled?: boolean;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    minWidth: number;
    maxHeight: number;
    placement: 'bottom' | 'top';
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const shouldSearch = searchable ?? options.length > 8;
  const selected = useMemo(() => options.find((o) => o.value === value) ?? null, [options, value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.hint && o.hint.toLowerCase().includes(q)),
    );
  }, [options, query]);

  const computePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 5;
    const margin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const estHeight = Math.min(280, Math.max(88, options.length * 30 + (shouldSearch ? 40 : 12)));
    const openUp = spaceBelow < Math.min(180, estHeight) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(290, openUp ? spaceAbove : spaceBelow));
    const minWidth = Math.max(rect.width, 138);
    const leftRaw = align === 'right' ? rect.right - minWidth : rect.left;
    const left = Math.max(margin, Math.min(leftRaw, window.innerWidth - minWidth - margin));
    setPos({
      top: openUp ? rect.top - gap : rect.bottom + gap,
      left,
      minWidth,
      maxHeight,
      placement: openUp ? 'top' : 'bottom',
    });
  }, [align, options.length, shouldSearch]);

  const openMenu = useCallback(() => {
    if (disabled) return;
    setQuery('');
    const idx = options.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(idx >= 0 ? idx : Math.max(0, options.findIndex((o) => !o.disabled)));
    computePosition();
    setOpen(true);
  }, [computePosition, disabled, options, value]);

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    setQuery('');
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  const pickOption = useCallback(
    (opt: SelectOption) => {
      if (opt.disabled) return;
      onChange(opt.value);
      closeMenu(true);
    },
    [closeMenu, onChange],
  );

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
    if (shouldSearch) {
      window.requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open, computePosition, shouldSearch]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeMenu(false);
    };
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      closeMenu(false);
    };
    const onResize = () => computePosition();
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, closeMenu, computePosition]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector(`[data-idx="${activeIndex}"]`) as HTMLElement | null;
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open, filtered.length]);

  useEffect(() => {
    if (!open) return;
    if (activeIndex >= filtered.length) {
      setActiveIndex(Math.max(0, filtered.length - 1));
    }
  }, [filtered.length, activeIndex, open]);

  const moveHighlight = (dir: 1 | -1) => {
    if (!filtered.length) return;
    let next = activeIndex;
    for (let i = 0; i < filtered.length; i++) {
      next = (next + dir + filtered.length) % filtered.length;
      if (!filtered[next].disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveHighlight(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveHighlight(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      const first = filtered.findIndex((o) => !o.disabled);
      if (first >= 0) setActiveIndex(first);
    } else if (e.key === 'End') {
      e.preventDefault();
      for (let i = filtered.length - 1; i >= 0; i--) {
        if (!filtered[i].disabled) { setActiveIndex(i); break; }
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const opt = filtered[activeIndex];
      if (opt) pickOption(opt);
    } else if (e.key === 'Tab') {
      closeMenu(false);
    }
  };

  const displayLabel = selected ? selected.label : placeholder;
  const isPlaceholder = !selected;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={label ?? title ?? placeholder}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        disabled={disabled}
        title={title ?? selected?.label}
        style={style}
        className={`os-select os-select-${size}${open ? ' open' : ''}${isPlaceholder ? ' is-placeholder' : ''}${className ? ` ${className}` : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          if (open) closeMenu(false);
          else openMenu();
        }}
        onKeyDown={handleKeyDown}
      >
        {selected?.swatch && (
          <span className="os-select-swatch" style={{ background: selected.swatch }} />
        )}
        <span className="os-select-label">{displayLabel}</span>
        <PrismIcons.ChevronDown size={size === 'xs' ? 11 : 13} className="os-select-chevron" />
      </button>

      {open && pos && createPortal(
        <div
          ref={menuRef}
          className={`os-select-menu os-select-menu-${pos.placement}`}
          style={{
            top: pos.top,
            left: pos.left,
            minWidth: pos.minWidth,
            maxHeight: pos.maxHeight,
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={handleKeyDown}
        >
          {shouldSearch && (
            <div className="os-select-search">
              <PrismIcons.Search size={12} className="os-select-search-icon" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                placeholder="Buscar…"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
              />
              {query && (
                <button
                  type="button"
                  className="os-select-clear"
                  aria-label="Limpar busca"
                  onClick={() => { setQuery(''); searchRef.current?.focus(); }}
                >
                  <PrismIcons.Xmark size={11} />
                </button>
              )}
            </div>
          )}
          <div
            id={listboxId}
            ref={listRef}
            role="listbox"
            className="os-select-list"
            aria-label={label ?? title}
          >
            {filtered.length === 0 ? (
              <div className="os-select-empty">Nenhuma opção encontrada</div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value && value !== '';
                const isHighlighted = idx === activeIndex;
                return (
                  <button
                    key={`${opt.value}-${idx}`}
                    type="button"
                    role="option"
                    data-idx={idx}
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    className={`os-select-option${isSelected ? ' selected' : ''}${isHighlighted ? ' active' : ''}`}
                    onMouseEnter={() => { if (!opt.disabled) setActiveIndex(idx); }}
                    onClick={() => pickOption(opt)}
                  >
                    {opt.swatch && (
                      <span className="os-select-swatch" style={{ background: opt.swatch }} />
                    )}
                    <span className="os-select-opt-text">
                      <span className="os-select-opt-label">{opt.label}</span>
                      {opt.hint && <span className="os-select-opt-hint">{opt.hint}</span>}
                    </span>
                    <span className="os-select-check">
                      {isSelected && <PrismIcons.Check size={12} />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

export function IconButton({
  title, onClick, active, disabled, children, className = '',
}: {
  title: string; onClick?: () => void; active?: boolean; disabled?: boolean;
  children: React.ReactNode; className?: string;
}) {
  return (
    <button type="button" title={title} aria-label={title} disabled={disabled}
      className={`iconbtn${active ? ' active' : ''} ${className}`} onClick={onClick}>
      {children}
    </button>
  );
}

export function Modal({
  title, children, footer, onClose, wide, maxWidth, className,
}: {
  title: string; children: React.ReactNode; footer?: React.ReactNode; onClose: () => void; wide?: boolean;
  maxWidth?: string; className?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className={`modal${wide ? ' wide' : ''}${className ? ` ${className}` : ''}`}
        style={maxWidth ? { width: maxWidth, maxWidth } : undefined}
        role="dialog"
        aria-modal
      >
        <div className="modal-head">
          <h2>{title}</h2>
          <span className="spacer" />
          <button className="iconbtn" onClick={onClose} aria-label="Fechar"><PrismIcons.Xmark size={15} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({
  value, onChange, items,
}: {
  value: T;
  onChange: (v: T) => void;
  items: Array<{ value: T; label: string; icon?: React.ReactNode }>;
}) {
  return (
    <div className="inspector-tabs" role="tablist">
      {items.map((i) => {
        const active = value === i.value;
        return (
          <button
            key={i.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={active ? 'active' : ''}
            onClick={() => onChange(i.value)}
          >
            {i.icon && <span className="tab-icon">{i.icon}</span>}
            <span className="tab-label">{i.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function TextField({
  value, onChange, placeholder, autoFocus, onEnter,
}: {
  value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; onEnter?: () => void;
}) {
  return (
    <input
      className="input"
      value={value}
      placeholder={placeholder}
      autoFocus={autoFocus}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') onEnter?.(); }}
    />
  );
}

export function useToast() {
  const show = useCallback((msg: string, options?: ToastOptions | ToastVariant) => {
    notify(msg, options);
  }, []);
  return { message: null as string | null, show };
}

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false);
  const [exiting, setExiting] = useState(false);
  const remainingRef = useRef(item.duration);
  const startedAtRef = useRef(Date.now());
  const timerRef = useRef<number | null>(null);

  const close = useCallback(() => {
    setExiting(true);
    window.setTimeout(() => onDismiss(item.id), 180);
  }, [item.id, onDismiss]);

  useEffect(() => {
    if (paused || exiting) return;
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(close, Math.max(250, remainingRef.current));
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAtRef.current));
    };
  }, [paused, exiting, close]);

  const Icon = item.variant === 'success'
    ? PrismIcons.CircleCheck
    : item.variant === 'error'
      ? PrismIcons.CircleXmark
      : item.variant === 'warning'
        ? PrismIcons.Warning
        : PrismIcons.Info;

  return (
    <div
      className={`prism-toast is-${item.variant}${exiting ? ' is-exit' : ''}${paused ? ' is-paused' : ''}`}
      role={item.variant === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="prism-toast-accent" aria-hidden="true" />
      <div className="prism-toast-icon" aria-hidden="true">
        <Icon size={16} />
      </div>
      <div className="prism-toast-body">
        <div className="prism-toast-title">{item.title}</div>
        <div className="prism-toast-msg">{item.message}</div>
      </div>
      <button
        type="button"
        className="prism-toast-close"
        aria-label="Fechar notificação"
        onClick={close}
      >
        <PrismIcons.Xmark size={13} />
      </button>
      <div
        className="prism-toast-progress"
        style={{ animationDuration: `${item.duration}ms` }}
        aria-hidden="true"
      />
    </div>
  );
}

export function ToastHost() {
  const items = useToastStore((s) => s.items);
  const dismiss = useToastStore((s) => s.dismiss);
  if (!items.length) return null;
  return createPortal(
    <div className="prism-toast-stack" aria-live="polite">
      {items.map((item) => (
        <ToastCard key={item.id} item={item} onDismiss={dismiss} />
      ))}
    </div>,
    document.body,
  );
}

export function Toast({ message: _message }: { message: string | null }) {
  return null;
}

export function ColorSwatch({ color, size = 14 }: { color: string; size?: number }) {
  return (
    <span style={{
      width: size, height: size, borderRadius: 4, background: color, border: '1px solid rgba(255,255,255,0.15)',
      display: 'inline-block', flex: 'none',
    }} />
  );
}

export function Label({ children }: { children: React.ReactNode }) {
  return <div className="muted" style={{ fontSize: 9.5, letterSpacing: '0.1em', textTransform: 'uppercase', fontWeight: 700 }}>{children}</div>;
}

export function useIdSafe() {
  return useId();
}
