import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PrismIcons } from './PrismIcons';

const STORAGE_KEY = 'prism.worldClock.tz';
const CHANGE_EVENT = 'prism:timezone-change';

interface WorldTimezoneOption {
  id: string;
  country: string;
  city: string;
  flag: string;
  timeZone: string;
}

const WORLD_TIMEZONES: WorldTimezoneOption[] = [
  { id: 'br-sp', country: 'Brasil', city: 'São Paulo', flag: '🇧🇷', timeZone: 'America/Sao_Paulo' },
  { id: 'br-ma', country: 'Brasil', city: 'Manaus', flag: '🇧🇷', timeZone: 'America/Manaus' },
  { id: 'br-ac', country: 'Brasil', city: 'Rio Branco', flag: '🇧🇷', timeZone: 'America/Rio_Branco' },
  { id: 'pt-li', country: 'Portugal', city: 'Lisboa', flag: '🇵🇹', timeZone: 'Europe/Lisbon' },
  { id: 'ao-lu', country: 'Angola', city: 'Luanda', flag: '🇦🇴', timeZone: 'Africa/Luanda' },
  { id: 'mz-ma', country: 'Moçambique', city: 'Maputo', flag: '🇲🇿', timeZone: 'Africa/Maputo' },
  { id: 'cv-pr', country: 'Cabo Verde', city: 'Praia', flag: '🇨🇻', timeZone: 'Atlantic/Cape_Verde' },
  { id: 'us-ny', country: 'Estados Unidos', city: 'Nova York', flag: '🇺🇸', timeZone: 'America/New_York' },
  { id: 'us-ch', country: 'Estados Unidos', city: 'Chicago', flag: '🇺🇸', timeZone: 'America/Chicago' },
  { id: 'us-de', country: 'Estados Unidos', city: 'Denver', flag: '🇺🇸', timeZone: 'America/Denver' },
  { id: 'us-la', country: 'Estados Unidos', city: 'Los Angeles', flag: '🇺🇸', timeZone: 'America/Los_Angeles' },
  { id: 'ca-to', country: 'Canadá', city: 'Toronto', flag: '🇨🇦', timeZone: 'America/Toronto' },
  { id: 'mx-cd', country: 'México', city: 'Cidade do México', flag: '🇲🇽', timeZone: 'America/Mexico_City' },
  { id: 'ar-ba', country: 'Argentina', city: 'Buenos Aires', flag: '🇦🇷', timeZone: 'America/Argentina/Buenos_Aires' },
  { id: 'cl-sa', country: 'Chile', city: 'Santiago', flag: '🇨🇱', timeZone: 'America/Santiago' },
  { id: 'co-bo', country: 'Colômbia', city: 'Bogotá', flag: '🇨🇴', timeZone: 'America/Bogota' },
  { id: 'pe-li', country: 'Peru', city: 'Lima', flag: '🇵🇪', timeZone: 'America/Lima' },
  { id: 'uy-mo', country: 'Uruguai', city: 'Montevidéu', flag: '🇺🇾', timeZone: 'America/Montevideo' },
  { id: 'gb-lo', country: 'Reino Unido', city: 'Londres', flag: '🇬🇧', timeZone: 'Europe/London' },
  { id: 'es-ma', country: 'Espanha', city: 'Madrid', flag: '🇪🇸', timeZone: 'Europe/Madrid' },
  { id: 'fr-pa', country: 'França', city: 'Paris', flag: '🇫🇷', timeZone: 'Europe/Paris' },
  { id: 'de-be', country: 'Alemanha', city: 'Berlim', flag: '🇩🇪', timeZone: 'Europe/Berlin' },
  { id: 'it-ro', country: 'Itália', city: 'Roma', flag: '🇮🇹', timeZone: 'Europe/Rome' },
  { id: 'nl-am', country: 'Holanda', city: 'Amsterdã', flag: '🇳🇱', timeZone: 'Europe/Amsterdam' },
  { id: 'ch-zu', country: 'Suíça', city: 'Zurique', flag: '🇨🇭', timeZone: 'Europe/Zurich' },
  { id: 'pl-wa', country: 'Polônia', city: 'Varsóvia', flag: '🇵🇱', timeZone: 'Europe/Warsaw' },
  { id: 'se-st', country: 'Suécia', city: 'Estocolmo', flag: '🇸🇪', timeZone: 'Europe/Stockholm' },
  { id: 'ru-mo', country: 'Rússia', city: 'Moscou', flag: '🇷🇺', timeZone: 'Europe/Moscow' },
  { id: 'tr-is', country: 'Turquia', city: 'Istambul', flag: '🇹🇷', timeZone: 'Europe/Istanbul' },
  { id: 'za-jo', country: 'África do Sul', city: 'Joanesburgo', flag: '🇿🇦', timeZone: 'Africa/Johannesburg' },
  { id: 'eg-ca', country: 'Egito', city: 'Cairo', flag: '🇪🇬', timeZone: 'Africa/Cairo' },
  { id: 'ae-du', country: 'Emirados Árabes', city: 'Dubai', flag: '🇦🇪', timeZone: 'Asia/Dubai' },
  { id: 'in-nd', country: 'Índia', city: 'Nova Délhi', flag: '🇮🇳', timeZone: 'Asia/Kolkata' },
  { id: 'th-bk', country: 'Tailândia', city: 'Bangkok', flag: '🇹🇭', timeZone: 'Asia/Bangkok' },
  { id: 'id-jk', country: 'Indonésia', city: 'Jacarta', flag: '🇮🇩', timeZone: 'Asia/Jakarta' },
  { id: 'cn-sh', country: 'China', city: 'Pequim / Xangai', flag: '🇨🇳', timeZone: 'Asia/Shanghai' },
  { id: 'sg-sg', country: 'Singapura', city: 'Singapura', flag: '🇸🇬', timeZone: 'Asia/Singapore' },
  { id: 'ph-mn', country: 'Filipinas', city: 'Manila', flag: '🇵🇭', timeZone: 'Asia/Manila' },
  { id: 'kr-se', country: 'Coreia do Sul', city: 'Seul', flag: '🇰🇷', timeZone: 'Asia/Seoul' },
  { id: 'jp-tk', country: 'Japão', city: 'Tóquio', flag: '🇯🇵', timeZone: 'Asia/Tokyo' },
  { id: 'au-sy', country: 'Austrália', city: 'Sydney', flag: '🇦🇺', timeZone: 'Australia/Sydney' },
  { id: 'nz-ak', country: 'Nova Zelândia', city: 'Auckland', flag: '🇳🇿', timeZone: 'Pacific/Auckland' },
];

function getSystemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function readSavedTimeZone(): string {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (!val || val === 'auto') return 'auto';
    if (WORLD_TIMEZONES.some((z) => z.timeZone === val)) return val;
    // Validate arbitrary IANA zone if saved earlier
    Intl.DateTimeFormat(undefined, { timeZone: val });
    return val;
  } catch {
    return 'auto';
  }
}

function formatTimeHM(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone,
    }).format(date);
  } catch {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
}

function formatTimeHMS(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone,
    }).format(date);
  } catch {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`;
  }
}

function formatDateLabel(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      timeZone,
    }).format(date);
  } catch {
    return '';
  }
}

function formatUtcOffset(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(date);
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    return tzPart.replace('GMT', 'UTC') || 'UTC';
  } catch {
    return 'UTC';
  }
}

function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

interface WorldClockProps {
  compact?: boolean;
}

export function WorldClock({ compact = false }: WorldClockProps) {
  const [selectedTz, setSelectedTz] = useState<string>(readSavedTimeZone);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [popPos, setPopPos] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 40,
    left: 16,
    maxHeight: 360,
  });

  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const systemTz = useMemo(() => getSystemTimeZone(), []);
  const activeTimeZone = selectedTz === 'auto' ? systemTz : selectedTz;
  const activeMeta = useMemo(
    () => WORLD_TIMEZONES.find((z) => z.timeZone === activeTimeZone) ?? null,
    [activeTimeZone],
  );

  // Sync selection across Project Manager / Studio / tabs
  useEffect(() => {
    const onCustom = (e: Event) => {
      const next = (e as CustomEvent<string>).detail;
      if (typeof next === 'string') setSelectedTz(next);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setSelectedTz(readSavedTimeZone());
    };
    window.addEventListener(CHANGE_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Tick precisely: every 1s when open, aligned to minute boundary when closed
  useEffect(() => {
    let timer: number | undefined;
    let active = true;

    const schedule = () => {
      if (!active) return;
      const d = new Date();
      setNow(d);
      const delay = open
        ? 1000 - d.getMilliseconds() + 10
        : (60 - d.getSeconds()) * 1000 - d.getMilliseconds() + 50;
      timer = window.setTimeout(schedule, Math.max(200, delay));
    };

    const current = new Date();
    setNow(current);
    const initialDelay = open
      ? 1000 - current.getMilliseconds() + 10
      : (60 - current.getSeconds()) * 1000 - current.getMilliseconds() + 50;
    timer = window.setTimeout(schedule, Math.max(200, initialDelay));

    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [open]);

  // Position portal popover relative to trigger button
  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const el = btnRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const popWidth = Math.min(286, window.innerWidth - 16);
      const left = Math.max(8, Math.min(rect.right - popWidth, window.innerWidth - popWidth - 8));
      const top = Math.max(8, rect.bottom + 6);
      const maxHeight = Math.max(200, Math.min(390, window.innerHeight - top - 12));
      setPopPos({ top, left, maxHeight });
    };
    updatePos();
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const selectTimeZone = (value: string) => {
    setSelectedTz(value);
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: value }));
    setOpen(false);
  };

  const filteredZones = useMemo(() => {
    const q = normalizeText(query.trim());
    if (!q) return WORLD_TIMEZONES;
    return WORLD_TIMEZONES.filter((z) => {
      const hay = normalizeText(`${z.country} ${z.city} ${z.timeZone}`);
      return hay.includes(q);
    });
  }, [query]);

  const timeHM = formatTimeHM(now, activeTimeZone);
  const timeHMS = formatTimeHMS(now, activeTimeZone);
  const dateLabel = formatDateLabel(now, activeTimeZone);
  const offsetLabel = formatUtcOffset(now, activeTimeZone);
  const systemLabel = systemTz.split('/').pop()?.replace(/_/g, ' ') || systemTz;
  const activeTitle = selectedTz === 'auto'
    ? `Horário local (${systemLabel}) · ${offsetLabel} · Clique para alterar fuso`
    : `${activeMeta ? `${activeMeta.country} — ${activeMeta.city}` : activeTimeZone} · ${offsetLabel} · Clique para alterar fuso`;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`prism-world-clock${compact ? ' is-compact' : ''}${open ? ' is-open' : ''}`}
        title={activeTitle}
        aria-label={`Relógio: ${timeHM}. Clique para escolher país ou fuso horário`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setQuery('');
          setOpen((v) => !v);
        }}
      >
        {timeHM}
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={popRef}
          className="prism-clock-pop"
          role="dialog"
          aria-label="Fuso horário"
          style={{
            top: popPos.top,
            left: popPos.left,
            maxHeight: popPos.maxHeight,
          }}
        >
          <div className="prism-clock-hero">
            <div className="prism-clock-hero-time">{timeHMS}</div>
            <div className="prism-clock-hero-meta">
              <span className="prism-clock-hero-place">
                {selectedTz === 'auto'
                  ? `Sistema (${systemLabel})`
                  : activeMeta
                    ? `${activeMeta.flag} ${activeMeta.country} · ${activeMeta.city}`
                    : activeTimeZone}
              </span>
              <span className="prism-clock-hero-sub">
                {dateLabel} · {offsetLabel}
              </span>
            </div>
          </div>

          <div className="prism-clock-search">
            <PrismIcons.Search size={12} className="prism-clock-search-ico" aria-hidden="true" />
            <input
              type="search"
              placeholder="Buscar país ou cidade..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus
            />
            {query && (
              <button
                type="button"
                className="prism-clock-search-clear"
                aria-label="Limpar busca"
                onClick={() => setQuery('')}
              >
                <PrismIcons.Xmark size={11} />
              </button>
            )}
          </div>

          <div className="prism-clock-list" role="listbox" aria-label="Países e fusos horários">
            {!query.trim() && (
              <button
                type="button"
                role="option"
                aria-selected={selectedTz === 'auto'}
                className={`prism-clock-item${selectedTz === 'auto' ? ' active' : ''}`}
                onClick={() => selectTimeZone('auto')}
              >
                <span className="prism-clock-flag" aria-hidden="true">
                  <PrismIcons.Globe size={13} />
                </span>
                <span className="prism-clock-item-text">
                  <b>Automático (Sistema)</b>
                  <small>{systemLabel} · {formatUtcOffset(now, systemTz)}</small>
                </span>
                <span className="prism-clock-item-time">{formatTimeHM(now, systemTz)}</span>
                {selectedTz === 'auto' && <PrismIcons.Check size={12} className="prism-clock-check" />}
              </button>
            )}

            {filteredZones.map((zone) => {
              const isActive = selectedTz === zone.timeZone;
              return (
                <button
                  key={zone.id}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  className={`prism-clock-item${isActive ? ' active' : ''}`}
                  onClick={() => selectTimeZone(zone.timeZone)}
                >
                  <span className="prism-clock-flag" aria-hidden="true">{zone.flag}</span>
                  <span className="prism-clock-item-text">
                    <b>{zone.country}</b>
                    <small>{zone.city} · {formatUtcOffset(now, zone.timeZone)}</small>
                  </span>
                  <span className="prism-clock-item-time">{formatTimeHM(now, zone.timeZone)}</span>
                  {isActive && <PrismIcons.Check size={12} className="prism-clock-check" />}
                </button>
              );
            })}

            {filteredZones.length === 0 && (
              <div className="prism-clock-empty">Nenhum país ou cidade encontrado.</div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
