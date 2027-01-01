import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PrismIcons } from '../ui/PrismIcons';
import { CATEGORY_ICON_MAP, EditorIcon, resolveResourceIconName } from '../ui/EditorIcon';
import {
  getGodotCategoryOrder,
  getGodotNodesForMode,
  groupGodotNodesByCategory,
  type GodotNodeDef,
  type GodotNodeGroupKind,
} from '../../engine/scene/godotNodesCatalog';

/**
 * Mapeia cada recurso 2D/3D e controle do seletor para seu ícone vetorial oficial.
 */
function GodotNodeIcon({ def, size = 15 }: { def: GodotNodeDef; size?: number }) {
  return <EditorIcon name={resolveResourceIconName(def.className, def.iconKey, def.iconName)} size={size} />;
}

function GodotCategoryGlyph({ iconKey, size = 14 }: { iconKey: GodotNodeGroupKind; size?: number }) {
  return <EditorIcon name={CATEGORY_ICON_MAP[iconKey] ?? 'Node'} size={size} />;
}

export function GodotNodePickerModal({
  mode,
  collections,
  parentOptions,
  initialCollectionId,
  initialParentId,
  onPick,
  onClose,
}: {
  mode: '2d' | '3d';
  collections?: Array<{ id: string; name: string }>;
  parentOptions?: Array<{ id: string; name: string }>;
  initialCollectionId?: string | null;
  initialParentId?: string | null;
  onPick: (def: GodotNodeDef, target?: { parentId: string | null; collectionId: string | null }) => void;
  onClose: () => void;
}) {
  const is2d = mode === '2d';
  const [targetParentId, setTargetParentId] = useState<string>(is2d ? (initialParentId ?? '') : '');
  const [targetCollectionId, setTargetCollectionId] = useState<string>(initialCollectionId ?? collections?.[0]?.id ?? '');
  const showLocalSelector = is2d && (Boolean(collections?.length) || Boolean(parentOptions?.length));
  const showGroupSelector = Boolean(collections && collections.length > 1);
  const totalCount = useMemo(() => getGodotNodesForMode(mode).length, [mode]);
  const allCategories = useMemo(() => getGodotCategoryOrder(mode), [mode]);

  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    const cats = getGodotCategoryOrder(mode);
    return new Set(cats.slice(2));
  });
  const [activeId, setActiveId] = useState<string>(() => getGodotNodesForMode(mode)[0]?.id ?? '');
  const listRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => groupGodotNodesByCategory(mode, query), [mode, query]);
  const visibleCount = useMemo(() => groups.reduce((acc, g) => acc + g.items.length, 0), [groups]);

  const flatVisible = useMemo(() => {
    const isSearching = Boolean(query.trim());
    const out: GodotNodeDef[] = [];
    for (const g of groups) {
      if (!isSearching && collapsed.has(g.category)) continue;
      for (const item of g.items) out.push(item);
    }
    return out;
  }, [groups, collapsed, query]);

  const activeNode = useMemo(
    () => flatVisible.find((n) => n.id === activeId) ?? flatVisible[0] ?? null,
    [flatVisible, activeId],
  );

  useEffect(() => {
    if (activeNode && activeNode.id !== activeId) {
      setActiveId(activeNode.id);
    }
  }, [activeNode, activeId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!flatVisible.length) return;
        const idx = flatVisible.findIndex((n) => n.id === (activeNode?.id ?? ''));
        const next = flatVisible[(idx + 1) % flatVisible.length];
        setActiveId(next.id);
        listRef.current?.querySelector(`[data-godot-node="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!flatVisible.length) return;
        const idx = flatVisible.findIndex((n) => n.id === (activeNode?.id ?? ''));
        const next = flatVisible[(idx - 1 + flatVisible.length) % flatVisible.length];
        setActiveId(next.id);
        listRef.current?.querySelector(`[data-godot-node="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'Enter' && activeNode) {
        e.preventDefault();
        onPick(activeNode, {
          parentId: is2d ? (targetParentId || null) : null,
          collectionId: targetCollectionId || null,
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flatVisible, activeNode, onPick, onClose, is2d, targetParentId, targetCollectionId]);

  const toggleCategory = (cat: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const allCollapsed = allCategories.length > 0 && allCategories.every((c) => collapsed.has(c));
  const toggleAll = () => {
    setCollapsed(allCollapsed ? new Set() : new Set(allCategories));
  };

  const isSearching = Boolean(query.trim());

  return createPortal(
    <div
      className="prism-picker-layer"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="prism-node-picker is-godot-tree"
        role="dialog"
        aria-label={is2d ? 'Adicionar à cena (2D)' : 'Adicionar à cena (3D)'}
      >
        <div className="prism-picker-head">
          <div className="prism-picker-head-left">
            <span>{is2d ? 'Adicionar à cena (2D)' : 'Adicionar à cena (3D)'}</span>
            <span className="prism-picker-count" title={`${visibleCount} de ${totalCount} recursos`}>
              {isSearching ? `${visibleCount}/${totalCount}` : totalCount}
            </span>
          </div>
          <div className="prism-picker-head-actions">
            <button
              type="button"
              className="prism-picker-close"
              title={allCollapsed ? 'Expandir todas as categorias' : 'Recolher todas as categorias'}
              aria-label={allCollapsed ? 'Expandir todas as categorias' : 'Recolher todas as categorias'}
              onClick={toggleAll}
            >
              {allCollapsed ? <PrismIcons.ExpandVertical size={13} /> : <PrismIcons.CollapseVertical size={13} />}
            </button>
            <button
              type="button"
              className="prism-picker-close"
              aria-label="Fechar"
              onClick={onClose}
            >
              <PrismIcons.Xmark size={13} />
            </button>
          </div>
        </div>

        <div className="prism-picker-search">
          <PrismIcons.Search size={12} className="prism-picker-search-ico" />
          <input
            autoFocus
            className="prism-picker-input"
            placeholder={is2d ? 'Pesquisar recursos 2D...' : 'Pesquisar recursos 3D e controles 2D...'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="prism-picker-clear"
              aria-label="Limpar busca"
              onClick={() => setQuery('')}
            >
              <PrismIcons.Xmark size={11} />
            </button>
          )}
        </div>

        {(showLocalSelector || showGroupSelector) && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 10px',
              borderBottom: '1px solid var(--line)',
              background: 'rgba(255,255,255,0.02)',
              fontSize: 10.5,
            }}
          >
            {showLocalSelector && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 1, minWidth: 0 }}>
                <span className="muted" style={{ flex: 'none' }}>Local:</span>
                <select
                  value={targetParentId}
                  onChange={(e) => setTargetParentId(e.target.value)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 22,
                    borderRadius: 4,
                    border: '1px solid var(--line)',
                    background: 'var(--bg-1, #0d111a)',
                    color: 'var(--text)',
                    fontSize: 10.5,
                    padding: '0 4px',
                  }}
                >
                  <option value="">Raiz da cena</option>
                  {(parentOptions ?? []).map((p) => (
                    <option key={p.id} value={p.id}>Filho de: {p.name}</option>
                  ))}
                </select>
              </label>
            )}
            {showGroupSelector && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, flex: showLocalSelector ? undefined : 1, minWidth: 0, maxWidth: showLocalSelector ? 140 : undefined }}>
                <span className="muted" style={{ flex: 'none' }}>Grupo:</span>
                <select
                  value={targetCollectionId}
                  onChange={(e) => setTargetCollectionId(e.target.value)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 22,
                    borderRadius: 4,
                    border: '1px solid var(--line)',
                    background: 'var(--bg-1, #0d111a)',
                    color: 'var(--text)',
                    fontSize: 10.5,
                    padding: '0 4px',
                  }}
                >
                  {collections!.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}

        <div className="prism-picker-list prism-godot-tree" ref={listRef}>
          {groups.length === 0 ? (
            <div className="prism-picker-empty">Nenhum recurso encontrado.</div>
          ) : (
            groups.map(({ category, items }) => {
              const isOpen = isSearching || !collapsed.has(category);
              const isSub = category.includes(' / ');
              const displayLabel = isSub ? category.split(' / ').slice(1).join(' › ') : category;
              const rootLabel = isSub ? category.split(' / ')[0] : null;
              const catKey = items[0]?.iconKey ?? (is2d ? 'node2d' : 'node3d');
              return (
                <div className="prism-godot-cat" key={category}>
                  <button
                    type="button"
                    className={`prism-godot-cat-head${isSub ? ' is-sub' : ''}`}
                    onClick={() => toggleCategory(category)}
                    aria-expanded={isOpen}
                  >
                    {isOpen ? <PrismIcons.ChevronDown size={11} /> : <PrismIcons.ChevronRight size={11} />}
                    <span className={`prism-godot-ico mode-${items[0]?.mode ?? mode} k-${catKey}`}>
                      <GodotCategoryGlyph iconKey={catKey} size={12} />
                    </span>
                    <span className="prism-godot-cat-title">
                      {rootLabel && <em className="prism-godot-cat-root">{rootLabel} › </em>}
                      {displayLabel}
                    </span>
                    <span className="prism-godot-cat-count">{items.length}</span>
                  </button>
                  {isOpen && (
                    <div className="prism-godot-cat-items">
                      {items.map((def) => {
                        const isSelected = activeNode?.id === def.id;
                        return (
                          <button
                            key={def.id}
                            type="button"
                            data-godot-node={def.id}
                            className={`prism-picker-row prism-godot-node-row${isSelected ? ' is-active' : ''}`}
                            onMouseEnter={() => setActiveId(def.id)}
                            onFocus={() => setActiveId(def.id)}
                            onClick={() => onPick(def, {
                              parentId: is2d ? (targetParentId || null) : null,
                              collectionId: targetCollectionId || null,
                            })}
                            title={def.description}
                          >
                            <span className={`prism-godot-ico mode-${def.mode} k-${def.iconKey}`}>
                              <GodotNodeIcon def={def} size={14} />
                            </span>
                            <span className="prism-godot-name">{def.className}</span>
                            {def.aliasLabel && <span className="prism-godot-alias">{def.aliasLabel}</span>}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="prism-godot-footer">
          {activeNode ? (
            <>
              <div className="prism-godot-inherit" title={activeNode.inheritance.join(' › ')}>
                <span className={`prism-godot-ico mode-${activeNode.mode} k-${activeNode.iconKey}`} style={{ marginRight: 5, verticalAlign: 'middle' }}>
                  <GodotNodeIcon def={activeNode} size={12} />
                </span>
                {activeNode.inheritance.join(' › ')}
              </div>
              <div className="prism-godot-desc">{activeNode.description}</div>
            </>
          ) : (
            <div className="prism-godot-desc">
              Selecione um recurso {is2d ? '2D' : '3D'} para adicionar à cena.
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
