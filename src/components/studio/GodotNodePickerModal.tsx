import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PrismIcons } from '../ui/PrismIcons';
import {
  getGodotCategoryOrder,
  getGodotNodesForMode,
  groupGodotNodesByCategory,
  type GodotNodeDef,
  type GodotNodeGroupKind,
} from '../../engine/scene/godotNodesCatalog';

/**
 * Maps every individual 3D/2D node class and control (all 231+ entries in
 * "Adicionar à cena (3D)" and all 121 in 2D) to a specific @gravity-ui/icons
 * glyph so no resource is ever left without an appropriate icon.
 */
function GodotNodeIcon({ def, size = 14 }: { def: GodotNodeDef; size?: number }) {
  const n = def.className.toLowerCase();
  const s = size;

  // --- Controls & UI 2D (used in 2D scenes and HUD/UI in 3D scenes) ---
  if (n === 'label' || n === 'richtextlabel') return <PrismIcons.Font size={s} />;
  if (n === 'lineedit' || n === 'textedit') return <PrismIcons.FileText size={s} />;
  if (n === 'codeedit') return <PrismIcons.Code size={s} />;
  if (n === 'button' || n === 'touchscreenbutton') return <PrismIcons.SquareCheck size={s} />;
  if (n === 'texturebutton') return <PrismIcons.Picture size={s} />;
  if (n === 'linkbutton') return <PrismIcons.Link size={s} />;
  if (n === 'checkbox' || n === 'checkbutton') return <PrismIcons.SquareCheck size={s} />;
  if (n === 'optionbutton' || n === 'menubutton') return <PrismIcons.LayoutList size={s} />;
  if (n === 'spinbox') return <PrismIcons.SlidersVertical size={s} />;
  if (n === 'hslider') return <PrismIcons.Sliders size={s} />;
  if (n === 'vslider') return <PrismIcons.SlidersVertical size={s} />;
  if (n === 'progressbar' || n === 'textureprogressbar') return <PrismIcons.SquareBars size={s} />;
  if (n === 'colorrect') return <PrismIcons.Palette size={s} />;
  if (n === 'texturerect' || n === 'ninepatchrect') return <PrismIcons.Picture size={s} />;
  if (n === 'panel' || n === 'panelcontainer') return <PrismIcons.Square size={s} />;
  if (n === 'vboxcontainer') return <PrismIcons.LayoutRows size={s} />;
  if (n === 'hboxcontainer') return <PrismIcons.LayoutColumns size={s} />;
  if (n === 'gridcontainer') return <PrismIcons.LayoutCells size={s} />;
  if (n === 'centercontainer') return <PrismIcons.Target size={s} />;
  if (n === 'margincontainer') return <PrismIcons.SquareDashed size={s} />;
  if (n === 'scrollcontainer') return <PrismIcons.ExpandVertical size={s} />;
  if (n === 'tabcontainer') return <PrismIcons.Bars size={s} />;
  if (n === 'canvaslayer' || n === 'canvasgroup') return <PrismIcons.Layers size={s} />;
  if (n === 'control') return <PrismIcons.LayoutCells size={s} />;

  // --- Lights & Shadows ---
  if (n.includes('sunrig') || n.includes('directionallight')) return <PrismIcons.Sun size={s} />;
  if (n.includes('omnilight') || n.includes('pointlight')) return <PrismIcons.Bulb size={s} />;
  if (n.includes('spotlight')) return <PrismIcons.Aperture size={s} />;
  if (n.includes('arealight') || n.includes('ambientlight') || n.includes('hemisphere')) return <PrismIcons.Sun size={s} />;
  if (n.includes('rimlight') || n.includes('glowsprite')) return <PrismIcons.Sun size={s} />;
  if (n.includes('lightoccluder')) return <PrismIcons.Moon size={s} />;

  // --- Cameras & Visibility ---
  if (n.includes('cinematiccamera') || n.includes('screenshake')) return <PrismIcons.Video size={s} />;
  if (n.includes('orbitcamera') || n.includes('followcamera')) return <PrismIcons.Aperture size={s} />;
  if (n.includes('splitscreen')) return <PrismIcons.LayoutColumns size={s} />;
  if (n.includes('xrcamera')) return <PrismIcons.Display size={s} />;
  if (n.includes('camera')) return <PrismIcons.Camera size={s} />;
  if (n.includes('visibleonscreen')) return <PrismIcons.Eye size={s} />;
  if (n.includes('occluder') || n.includes('boundslimiter')) return <PrismIcons.EyeSlash size={s} />;

  // --- Audio ---
  if (n.includes('listener')) return <PrismIcons.Headphones size={s} />;
  if (n.includes('reverb') || n.includes('ambient')) return <PrismIcons.Music size={s} />;
  if (n.includes('acousticoccluder')) return <PrismIcons.VolumeSlash size={s} />;
  if (n.includes('footstep')) return <PrismIcons.Volume size={s} />;
  if (n.includes('audio')) return <PrismIcons.Volume size={s} />;

  // --- Particles, VFX, Cloth & Hair ---
  if (n.includes('gpuparticlescollision') || n.includes('attractor')) return <PrismIcons.Magnet size={s} />;
  if (n.includes('gpuparticles') || n.includes('cpuparticles') || n.includes('spark')) return <PrismIcons.Flame size={s} />;
  if (n.includes('cloth')) return <PrismIcons.Layers3D size={s} />;
  if (n.includes('hair')) return <PrismIcons.Brush size={s} />;
  if (n.includes('volumetric') || n.includes('shockwave')) return <PrismIcons.Bolt size={s} />;
  if (n.includes('rain') || n.includes('snow')) return <PrismIcons.Droplet size={s} />;
  if (n.includes('trail')) return <PrismIcons.Route size={s} />;

  // --- Environment, GI & Post ---
  if (n.includes('worldenvironment') || n.includes('skydome')) return <PrismIcons.Globe size={s} />;
  if (n.includes('reflection')) return <PrismIcons.Diamond size={s} />;
  if (n.includes('voxel') || n.includes('lightmap')) return <PrismIcons.Boxes3 size={s} />;
  if (n.includes('fog') || n.includes('cloud')) return <PrismIcons.Cloud size={s} />;
  if (n.includes('decal')) return <PrismIcons.BucketPaint size={s} />;
  if (n.includes('colorgrading')) return <PrismIcons.Palette size={s} />;
  if (n.includes('outline')) return <PrismIcons.Frame size={s} />;

  // --- Rigging, Skeleton & XR ---
  if (n.includes('skeleton') || n.includes('bone') || n.includes('ik')) return <PrismIcons.PersonRig size={s} />;
  if (n.includes('lookat') || n.includes('retarget') || n.includes('morph')) return <PrismIcons.Person size={s} />;
  if (n.includes('xrcontroller')) return <PrismIcons.Hand size={s} />;
  if (n.includes('xranchor')) return <PrismIcons.Target size={s} />;
  if (n.includes('xrorigin') || n.includes('xrnode')) return <PrismIcons.Display size={s} />;

  // --- Navigation, AI & Paths ---
  if (n.includes('aiagent') || n.includes('steering')) return <PrismIcons.Cpu size={s} />;
  if (n.includes('navigationagent') || n.includes('navigationregion')) return <PrismIcons.Compass size={s} />;
  if (n.includes('navigationobstacle') || n.includes('covernode')) return <PrismIcons.Shield size={s} />;
  if (n.includes('navigationlink')) return <PrismIcons.Link size={s} />;
  if (n.includes('waypoint') || n.includes('marker')) return <PrismIcons.Target size={s} />;
  if (n.includes('path') || n.includes('patrol') || n.includes('spline')) return <PrismIcons.Route size={s} />;

  // --- Physics ---
  if (n.includes('characterbody')) return <PrismIcons.Person size={s} />;
  if (n.includes('rigidbody')) return <PrismIcons.Box size={s} />;
  if (n.includes('staticbody') || n.includes('worldboundary') || n.includes('oneway')) return <PrismIcons.Lock size={s} />;
  if (n.includes('animatablebody')) return <PrismIcons.Move size={s} />;
  if (n.includes('softbody')) return <PrismIcons.Sphere size={s} />;
  if (n.includes('vehicle')) return <PrismIcons.Rocket size={s} />;
  if (n.includes('joint') || n.includes('springarm')) return <PrismIcons.Link size={s} />;
  if (n.includes('raycast') || n.includes('shapecast')) return <PrismIcons.ArrowRight size={s} />;
  if (n.includes('area') || n.includes('trigger')) return <PrismIcons.SquareDashed size={s} />;
  if (n.includes('collision') || n.includes('physicsmaterial')) return <PrismIcons.Shield size={s} />;

  // --- CSG ---
  if (n.includes('csgcombiner')) return <PrismIcons.Cubes3Overlap size={s} />;
  if (n.includes('csgsphere')) return <PrismIcons.Sphere size={s} />;
  if (n.includes('csgcylinder') || n.includes('csgtorus')) return <PrismIcons.Circle size={s} />;
  if (n.includes('csgpolygon')) return <PrismIcons.Shapes3 size={s} />;
  if (n.includes('csg')) return <PrismIcons.Cubes3 size={s} />;

  // --- Terrain, Water, Foliage, GridMap ---
  if (n.includes('terrain')) return <PrismIcons.Terrain size={s} />;
  if (n.includes('water')) return <PrismIcons.Droplet size={s} />;
  if (n.includes('foliage') || n.includes('grass')) return <PrismIcons.Shapes4 size={s} />;
  if (n.includes('rock')) return <PrismIcons.Shapes4 size={s} />;
  if (n.includes('building')) return <PrismIcons.Boxes3 size={s} />;
  if (n.includes('gridmap') || n.includes('tilemap')) return <PrismIcons.LayoutCells size={s} />;
  if (n.includes('lodgroup')) return <PrismIcons.LayersVertical size={s} />;

  // --- Core / Utility Nodes ---
  if (n.includes('animationplayer') || n.includes('animationtree')) return <PrismIcons.Filmstrip size={s} />;
  if (n.includes('timer')) return <PrismIcons.Clock size={s} />;
  if (n.includes('http')) return <PrismIcons.Globe size={s} />;
  if (n.includes('resourcepreloader')) return <PrismIcons.Database size={s} />;
  if (n.includes('shader')) return <PrismIcons.Droplet size={s} />;
  if (n.includes('multiplayer')) return <PrismIcons.Persons size={s} />;
  if (n.includes('statusindicator')) return <PrismIcons.Info size={s} />;

  // --- Materials & Shaders ---
  if (def.builder.type === 'material') {
    if (n.includes('glass') || n.includes('water')) return <PrismIcons.Droplet size={s} />;
    if (n.includes('emissive')) return <PrismIcons.Bulb size={s} />;
    if (n.includes('shadermaterial')) return <PrismIcons.Code size={s} />;
    if (n.includes('toon')) return <PrismIcons.Brush size={s} />;
    if (n.includes('chrome') || n.includes('gold') || n.includes('metal') || n.includes('iridescent')) {
      return <PrismIcons.Diamond size={s} />;
    }
    return <PrismIcons.Palette size={s} />;
  }

  // --- Geometry & Sprites by builder primitive ---
  if (def.builder.type === 'mesh') {
    const p = def.builder.primitive;
    if (p === 'sphere' || p === 'icosphere') return <PrismIcons.Sphere size={s} />;
    if (p === 'circle' || p === 'ring' || p === 'torus') return <PrismIcons.Circle size={s} />;
    if (p === 'cone' || p === 'prism' || p === 'wedge') return <PrismIcons.Terrain size={s} />;
    if (p === 'arch') return <PrismIcons.Shapes3 size={s} />;
    if (p === 'plane' || p === 'quad' || p === 'grid') return <PrismIcons.Layers size={s} />;
    return <PrismIcons.Cube size={s} />;
  }
  if (def.builder.type === 'sprite2d') return <PrismIcons.Picture size={s} />;

  return <GodotCategoryGlyph iconKey={def.iconKey} size={s} />;
}

function GodotCategoryGlyph({ iconKey, size = 13 }: { iconKey: GodotNodeGroupKind; size?: number }) {
  switch (iconKey) {
    case 'node': return <PrismIcons.Circle size={size - 2} />;
    case 'node2d': return <PrismIcons.Circle size={size - 1} />;
    case 'node3d': return <PrismIcons.Cube size={size} />;
    case 'material': return <PrismIcons.Palette size={size} />;
    case 'csg': return <PrismIcons.Cubes3 size={size} />;
    case 'control': return <PrismIcons.LayoutCells size={size} />;
    case 'canvas': return <PrismIcons.Layers size={size} />;
    case 'physics': return <PrismIcons.Shield size={size} />;
    case 'light': return <PrismIcons.Sun size={size} />;
    case 'camera': return <PrismIcons.Camera size={size} />;
    case 'fx': return <PrismIcons.Flame size={size} />;
    case 'outline': return <PrismIcons.Frame size={size} />;
    case 'nav': return <PrismIcons.Compass size={size} />;
    case 'rig': return <PrismIcons.PersonRig size={size} />;
    case 'audio': return <PrismIcons.Volume size={size} />;
    case 'env': return <PrismIcons.Globe size={size} />;
    case 'terrain': return <PrismIcons.Terrain size={size} />;
    case 'xr': return <PrismIcons.Display size={size} />;
    default: return <PrismIcons.Cube size={size - 1} />;
  }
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
