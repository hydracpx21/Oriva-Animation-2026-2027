import { useEffect, useState, type RefObject } from 'react';
import { useCollab, type CollabLock, type CollabPresence } from '../../store/collabStore';
import type { EditorRenderer } from '../../engine/render/editorRenderer';
import { PrismIcons } from '../ui/PrismIcons';
import { CollabAvatar } from './CollabPanel';

interface ProjectedCursor {
  presence: CollabPresence;
  x: number;
  y: number;
}

interface ProjectedBox {
  key: string;
  presence: CollabPresence;
  x: number;
  y: number;
  width: number;
  height: number;
  locked: boolean;
}

export function CollabViewportOverlay({
  rendererRef,
}: {
  rendererRef: RefObject<EditorRenderer | null>;
}) {
  const team = useCollab((s) => s.team);
  const memberId = useCollab((s) => s.memberId);
  const presences = useCollab((s) => s.presences);
  const locks = useCollab((s) => s.locks);
  const status = useCollab((s) => s.status);

  const [projected, setProjected] = useState<{
    cursors: ProjectedCursor[];
    boxes: ProjectedBox[];
  }>({ cursors: [], boxes: [] });

  useEffect(() => {
    if (!team) {
      setProjected({ cursors: [], boxes: [] });
      return;
    }

    let raf = 0;
    let lastTick = 0;

    const update = (now: number) => {
      raf = requestAnimationFrame(update);
      if (now - lastTick < 33) return; // ~30fps cap for lightweight overlay
      lastTick = now;

      const renderer = rendererRef.current;
      const canvas = renderer?.canvas;
      if (!renderer || !canvas) return;

      const cw = canvas.clientWidth || 1;
      const ch = canvas.clientHeight || 1;
      const currentPresences = useCollab.getState().presences;
      const currentLocks = useCollab.getState().locks;
      const myId = useCollab.getState().memberId;

      const cursors: ProjectedCursor[] = [];
      const boxes: ProjectedBox[] = [];

      for (const p of Object.values(currentPresences)) {
        if (!p.online || p.memberId === myId) continue;

        // Cursor projection: prefer 3D hit projection, fallback to normalized viewport coords
        let cx: number | null = null;
        let cy: number | null = null;
        if (p.cursor3d) {
          const pt = renderer.projectWorldToScreen(p.cursor3d);
          if (pt.visible && pt.x >= -20 && pt.x <= cw + 20 && pt.y >= -20 && pt.y <= ch + 20) {
            cx = pt.x;
            cy = pt.y;
          }
        }
        if (cx === null && p.cursorScreen) {
          const sx = p.cursorScreen[0];
          const sy = p.cursorScreen[1];
          if (Number.isFinite(sx) && Number.isFinite(sy) && sx >= 0 && sx <= 1 && sy >= 0 && sy <= 1) {
            cx = sx * cw;
            cy = sy * ch;
          }
        }
        if (cx !== null && cy !== null) {
          cursors.push({ presence: p, x: cx, y: cy });
        }

        // Selected objects (cap at 2 per participant for visual clarity)
        for (const objId of (p.selectedObjectIds ?? []).slice(0, 2)) {
          const b = renderer.getObjectScreenBounds(objId);
          if (!b || !b.visible) continue;
          if (b.x + b.width < -10 || b.y + b.height < -10 || b.x > cw + 10 || b.y > ch + 10) continue;
          const activeLock: CollabLock | undefined = currentLocks[objId];
          boxes.push({
            key: `${p.memberId}:${objId}`,
            presence: p,
            x: b.x,
            y: b.y,
            width: Math.max(18, b.width),
            height: Math.max(18, b.height),
            locked: Boolean(activeLock && activeLock.memberId === p.memberId),
          });
        }
      }

      setProjected({ cursors, boxes });
    };

    raf = requestAnimationFrame(update);
    return () => cancelAnimationFrame(raf);
  }, [team, rendererRef]);

  if (!team) return null;

  const onlineMembers = team.members.filter((m) => m.online);
  const myPresence = memberId ? presences[memberId] : undefined;

  return (
    <>
      <div className="collab-vp-overlay" aria-hidden="true">
        {projected.boxes.map((box) => (
          <div
            key={box.key}
            className="collab-sel-box"
            style={{
              left: box.x,
              top: box.y,
              width: box.width,
              height: box.height,
              borderColor: box.presence.color,
            }}
          >
            <div className="collab-sel-tag" style={{ background: box.presence.color }}>
              <CollabAvatar name={box.presence.nick} color="#ffffff" size="xs" />
              <span>{box.presence.nick}</span>
              {box.locked && <PrismIcons.Lock size={9} />}
            </div>
          </div>
        ))}

        {projected.cursors.map(({ presence, x, y }) => (
          <div
            key={presence.memberId}
            className="collab-cursor"
            style={{ left: x, top: y }}
          >
            <svg className="collab-cursor-arrow" viewBox="0 0 18 18" fill="none">
              <path
                d="M2.2 1.8L15.4 8.2L9.2 9.8L7.6 15.8L2.2 1.8Z"
                fill={presence.color}
                stroke="#06090e"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
            </svg>
            <div className="collab-cursor-tag" style={{ background: presence.color }}>
              <CollabAvatar name={presence.nick} color="#ffffff" size="xs" />
              <span>{presence.nick}</span>
              {presence.actionLabel && (
                <span className="collab-cursor-action">· {presence.actionLabel}</span>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="collab-vp-members" aria-label="Participantes conectados">
        {status === 'reconnecting' && (
          <div className="collab-vp-chip" style={{ borderColor: 'var(--warn)', color: 'var(--warn)' }}>
            <PrismIcons.Refresh size={11} />
            <span>Reconectando…</span>
          </div>
        )}
        {onlineMembers.slice(0, 10).map((m) => {
          const p = m.id === memberId ? myPresence : presences[m.id];
          const actionText = p?.actionLabel || (m.role === 'viewer' ? 'Visualizador' : m.role === 'owner' ? 'Owner' : '');
          const holdsLock = Object.values(locks).some((l) => l.memberId === m.id);
          return (
            <div key={m.id} className="collab-vp-chip" title={`${m.nick}${actionText ? ` · ${actionText}` : ''}`}>
              <CollabAvatar name={m.nick} color={m.color} size="xs" />
              <span>{m.nick}</span>
              {holdsLock && <PrismIcons.Lock size={9} style={{ color: 'var(--warn)' }} />}
              {actionText && <span className="collab-vp-chip-action">{actionText}</span>}
            </div>
          );
        })}
      </div>
    </>
  );
}
