import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bone, Box, Camera, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown,
  Circle, Compass, Flame, Glasses, Globe, Layers, LayoutGrid, Mountain,
  Search, Shield, Sun, Volume2, X,
} from 'lucide-react';
import {
  getGodotCategoryOrder,
  getGodotNodesForMode,
  groupGodotNodesByCategory,
  type GodotNodeDef,
  type GodotNodeGroupKind,
} from '../../engine/scene/godotNodesCatalog';

function GodotGlyph({ iconKey, size = 13 }: { iconKey: GodotNodeGroupKind; size?: number }) {
  switch (iconKey) {
    case 'node2d': return <Circle size={size - 1} />;
    case 'node3d': return <Box size={size} />;
    case 'csg': return <Box size={size} />;
    case 'control': return <LayoutGrid size={size} />;
    case 'canvas': return <Layers size={size} />;
    case 'physics': return <Shield size={size} />;
    case 'light': return <Sun size={size} />;
    case 'camera': return <Camera size={size} />;
    case 'fx': return <Flame size={size} />;
    case 'nav': return <Compass size={size} />;
    case 'rig': return <Bone size={size} />;
    case 'audio': return <Volume2 size={size} />;
    case 'env': return <Globe size={size} />;
    case 'terrain': return <Mountain size={size} />;
    case 'xr': return <Glasses size={size} />;
    default: return <Circle size={size - 2} />;
  }
}

export function GodotNodePickerModal({
  mode,
  onPick,
  onClose,
}: {
  mode: '2d' | '3d';
  onPick: (def: GodotNodeDef) => void;
  onClose: () => void;
}) {
  const is2d = mode === '2d';
  const totalCount = useMemo(() => getGodotNodesForMode(mode).length, [mode]);
  const allCategories = useMemo(() => getGodotCategoryOrder(mode), [mode]);

  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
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
        onPick(activeNode);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flatVisible, activeNode, onPick, onClose]);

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
      className="orvia-picker-layer"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="orvia-node-picker is-godot-tree"
        role="dialog"
        aria-label={is2d ? 'Adicionar à cena (2D)' : 'Adicionar à cena (3D)'}
      >
        <div className="orvia-picker-head">
          <div className="orvia-picker-head-left">
            <span>{is2d ? 'Adicionar à cena (2D)' : 'Adicionar à cena (3D)'}</span>
            <span className="orvia-picker-count" title={`${visibleCount} de ${totalCount} recursos`}>
              {isSearching ? `${visibleCount}/${totalCount}` : totalCount}
            </span>
          </div>
          <div className="orvia-picker-head-actions">
            <button
              type="button"
              className="orvia-picker-close"
              title={allCollapsed ? 'Expandir todas as categorias' : 'Recolher todas as categorias'}
              aria-label={allCollapsed ? 'Expandir todas as categorias' : 'Recolher todas as categorias'}
              onClick={toggleAll}
            >
              {allCollapsed ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
            </button>
            <button
              type="button"
              className="orvia-picker-close"
              aria-label="Fechar"
              onClick={onClose}
            >
              <X size={13} />
            </button>
          </div>
        </div>

        <div className="orvia-picker-search">
          <Search size={12} className="orvia-picker-search-ico" />
          <input
            autoFocus
            className="orvia-picker-input"
            placeholder={is2d ? 'Pesquisar recursos 2D (Godot 4)...' : 'Pesquisar recursos 3D (Godot 4)...'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="orvia-picker-clear"
              aria-label="Limpar busca"
              onClick={() => setQuery('')}
            >
              <X size={11} />
            </button>
          )}
        </div>

        <div className="orvia-picker-list orvia-godot-tree" ref={listRef}>
          {groups.length === 0 ? (
            <div className="orvia-picker-empty">Nenhum recurso encontrado.</div>
          ) : (
            groups.map(({ category, items }) => {
              const isOpen = isSearching || !collapsed.has(category);
              const isSub = category.includes(' / ');
              const displayLabel = isSub ? category.split(' / ').slice(1).join(' › ') : category;
              const rootLabel = isSub ? category.split(' / ')[0] : null;
              return (
                <div className="orvia-godot-cat" key={category}>
                  <button
                    type="button"
                    className={`orvia-godot-cat-head${isSub ? ' is-sub' : ''}`}
                    onClick={() => toggleCategory(category)}
                    aria-expanded={isOpen}
                  >
                    {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                    <span className="orvia-godot-cat-title">
                      {rootLabel && <em className="orvia-godot-cat-root">{rootLabel} › </em>}
                      {displayLabel}
                    </span>
                    <span className="orvia-godot-cat-count">{items.length}</span>
                  </button>
                  {isOpen && (
                    <div className="orvia-godot-cat-items">
                      {items.map((def) => {
                        const isSelected = activeNode?.id === def.id;
                        return (
                          <button
                            key={def.id}
                            type="button"
                            data-godot-node={def.id}
                            className={`orvia-picker-row orvia-godot-node-row${isSelected ? ' is-active' : ''}`}
                            onMouseEnter={() => setActiveId(def.id)}
                            onFocus={() => setActiveId(def.id)}
                            onClick={() => onPick(def)}
                            title={def.description}
                          >
                            <span className={`orvia-godot-ico mode-${def.mode} k-${def.iconKey}`}>
                              <GodotGlyph iconKey={def.iconKey} size={13} />
                            </span>
                            <span className="orvia-godot-name">{def.className}</span>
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

        <div className="orvia-godot-footer">
          {activeNode ? (
            <>
              <div className="orvia-godot-inherit" title={activeNode.inheritance.join(' › ')}>
                {activeNode.inheritance.join(' › ')}
              </div>
              <div className="orvia-godot-desc">{activeNode.description}</div>
            </>
          ) : (
            <div className="orvia-godot-desc">
              Selecione um recurso {is2d ? '2D' : '3D'} para adicionar à cena.
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
