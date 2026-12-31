import { useEffect, useMemo, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import {
  DEFAULT_EDITOR_SHORTCUTS,
  EDITOR_SHORTCUT_LABELS,
  formatShortcutEvent,
  useSettings,
  type EditorShortcutId,
} from '../../settings/settingsStore';

export function ShortcutsTab({ onMarkSaved }: { onMarkSaved: () => void }) {
  const shortcuts = useSettings((s) => s.shortcuts);
  const setShortcut = useSettings((s) => s.setShortcut);
  const resetShortcuts = useSettings((s) => s.resetShortcuts);

  const [filter, setFilter] = useState('');
  const [recording, setRecording] = useState<EditorShortcutId | null>(null);

  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecording(null);
        return;
      }
      const combo = formatShortcutEvent(e);
      if (!combo) return;
      setShortcut(recording, combo);
      setRecording(null);
      onMarkSaved();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recording, setShortcut, onMarkSaved]);

  const conflicts = useMemo(() => {
    const byCombo = new Map<string, EditorShortcutId[]>();
    (Object.keys(EDITOR_SHORTCUT_LABELS) as EditorShortcutId[]).forEach((id) => {
      const key = (shortcuts[id] ?? '').toLowerCase();
      if (!key) return;
      const list = byCombo.get(key) ?? [];
      list.push(id);
      byCombo.set(key, list);
    });
    const set = new Set<EditorShortcutId>();
    byCombo.forEach((ids) => {
      if (ids.length > 1) ids.forEach((id) => set.add(id));
    });
    return set;
  }, [shortcuts]);

  const grouped = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const map = new Map<string, Array<{ id: EditorShortcutId; label: string; category: string }>>();
    (Object.keys(EDITOR_SHORTCUT_LABELS) as EditorShortcutId[]).forEach((id) => {
      const meta = EDITOR_SHORTCUT_LABELS[id];
      const combo = shortcuts[id] ?? DEFAULT_EDITOR_SHORTCUTS[id];
      if (q && !meta.label.toLowerCase().includes(q) && !meta.category.toLowerCase().includes(q) && !combo.toLowerCase().includes(q)) {
        return;
      }
      const list = map.get(meta.category) ?? [];
      list.push({ id, ...meta });
      map.set(meta.category, list);
    });
    return Array.from(map.entries());
  }, [filter, shortcuts]);

  return (
    <div className="settings-stack">
      <section className="settings-section">
        <div className="settings-section-head">
          <h3>Atalhos do Editor</h3>
          <p>Clique em um atalho para gravar uma nova combinação de teclas. Pressione <b>Esc</b> para cancelar.</p>
        </div>
        <div className="im-filter-row">
          <div className="settings-search-box">
            <PrismIcons.Search size={13} />
            <input
              className="input"
              placeholder="Buscar atalho ou categoria..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn small ghost"
            onClick={() => { resetShortcuts(); onMarkSaved(); }}
          >
            <PrismIcons.Undo size={12} /> Restaurar Atalhos
          </button>
        </div>
      </section>

      {grouped.map(([category, items]) => (
        <section key={category} className="settings-section">
          <div className="settings-section-head">
            <h3>{category}</h3>
          </div>
          <div className="sc-list">
            {items.map((item) => {
              const isRec = recording === item.id;
              const combo = shortcuts[item.id] ?? DEFAULT_EDITOR_SHORTCUTS[item.id];
              const isDefault = combo === DEFAULT_EDITOR_SHORTCUTS[item.id];
              const hasConflict = conflicts.has(item.id);
              return (
                <div key={item.id} className={`sc-row${hasConflict ? ' has-conflict' : ''}`}>
                  <div className="sc-label">
                    <b>{item.label}</b>
                    {hasConflict && (
                      <span className="sc-conflict-text">
                        <PrismIcons.Warning size={11} /> Conflito de atalho
                      </span>
                    )}
                  </div>
                  <div className="sc-actions">
                    <button
                      type="button"
                      className={`sc-keycap${isRec ? ' is-recording' : ''}`}
                      onClick={() => setRecording(isRec ? null : item.id)}
                    >
                      {isRec ? 'Pressione teclas...' : combo}
                    </button>
                    <button
                      type="button"
                      className="iconbtn"
                      disabled={isDefault}
                      title={`Restaurar para ${DEFAULT_EDITOR_SHORTCUTS[item.id]}`}
                      onClick={() => { setShortcut(item.id, DEFAULT_EDITOR_SHORTCUTS[item.id]); onMarkSaved(); }}
                    >
                      <PrismIcons.Undo size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
