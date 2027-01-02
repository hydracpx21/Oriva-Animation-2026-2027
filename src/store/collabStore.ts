import { create } from 'zustand';
import { useAuthStore } from './authStore';
import { useSettings } from '../settings/settingsStore';
import { getApiBase } from '../lib/apiBase';
import { useStudio } from './studioStore';
import { notify } from './toastStore';
import type { ActionData, MaterialData, Project, SceneObject, Vec3 } from '../types';

export type CollabRole = 'owner' | 'editor' | 'viewer';

export interface CollabPermissions {
  canEdit: boolean;
  canDelete: boolean;
  canSave: boolean;
  canManage: boolean;
}

export interface CollabPresence {
  memberId: string;
  nick: string;
  color: string;
  role: CollabRole;
  online: boolean;
  selectedObjectIds: string[];
  boneId?: string | null;
  cursor3d?: Vec3 | null;
  cursorScreen?: [number, number] | null;
  cameraPos?: Vec3 | null;
  cameraTarget?: Vec3 | null;
  mode?: string;
  tool?: string;
  actionLabel?: string;
  updatedAt: number;
}

export interface CollabMember {
  id: string;
  userId?: string | null;
  nick: string;
  color: string;
  role: CollabRole;
  permissions: CollabPermissions;
  joinedAt: number;
  lastSeenAt: number;
  online: boolean;
  presence: CollabPresence | null;
}

export interface CollabJoinRequest {
  id: string;
  userId?: string | null;
  nick: string;
  color: string;
  requestedAt: number;
  device?: string;
}

export interface CollabActivity {
  id: string;
  memberId: string;
  nick: string;
  color: string;
  action: string;
  targetName?: string;
  at: number;
}

export interface CollabLock {
  objectId: string;
  memberId: string;
  nick: string;
  color: string;
  expiresAt: number;
}

export interface CollabTeam {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  engineMode: '2d' | '3d';
  inviteCode: string;
  ownerId: string;
  ownerNick: string;
  maxMembers: number;
  rev: number;
  savedRev: number;
  savedAt: number | null;
  savedByNick: string | null;
  createdAt: number;
  updatedAt: number;
  onlineCount: number;
  members: CollabMember[];
  pendingRequests: CollabJoinRequest[];
  pendingCount: number;
  locks: CollabLock[];
  activity: CollabActivity[];
}

export interface CollabLookupResult {
  id: string;
  name: string;
  projectName: string;
  engineMode: '2d' | '3d';
  inviteCode: string;
  ownerNick: string;
  memberCount: number;
  maxMembers: number;
  onlineCount: number;
  full: boolean;
  isMember: boolean;
  isOwner: boolean;
}

export type CollabConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'waiting_approval';

interface PendingWaitState {
  teamId: string;
  teamName: string;
  projectName: string;
  requestId: string;
  requestToken: string;
}

interface CollabState {
  status: CollabConnectionStatus;
  nick: string;
  token: string | null;
  memberId: string | null;
  team: CollabTeam | null;
  rev: number;
  presences: Record<string, CollabPresence>;
  locks: Record<string, CollabLock>;
  activity: CollabActivity[];
  pendingJoin: PendingWaitState | null;
  lastError: string | null;
  savingCloud: boolean;
  activeEditObjectIds: string[];

  setNick: (nick: string) => void;
  clearError: () => void;
  createTeam: (opts: { name?: string; maxMembers?: number }) => Promise<CollabTeam>;
  lookupTeamByCode: (code: string) => Promise<CollabLookupResult>;
  requestJoinTeam: (teamId: string, inviteCode: string) => Promise<'approved' | 'pending'>;
  cancelPendingJoin: () => void;
  approveRequest: (requestId: string, role?: 'editor' | 'viewer') => Promise<void>;
  rejectRequest: (requestId: string) => Promise<void>;
  updateMemberPermissions: (
    memberId: string,
    patch: { role?: 'editor' | 'viewer'; permissions?: Partial<Pick<CollabPermissions, 'canEdit' | 'canDelete' | 'canSave'>> },
  ) => Promise<void>;
  removeMember: (memberId: string) => Promise<void>;
  regenerateInviteCode: () => Promise<string>;
  saveProjectToCloud: (force?: boolean) => Promise<boolean>;
  leaveTeam: () => Promise<void>;
  closeTeam: () => Promise<void>;
  sendPresence: (patch: {
    selectedObjectIds?: string[];
    boneId?: string | null;
    cursor3d?: Vec3 | null;
    cursorScreen?: [number, number] | null;
    cameraPos?: Vec3 | null;
    cameraTarget?: Vec3 | null;
    mode?: string;
    tool?: string;
    actionLabel?: string;
  }) => void;
  acquireLock: (objectId: string) => void;
  releaseLock: (objectId: string) => void;
  announceAction: (action: string, targetName?: string) => void;
  requestResync: () => void;
  setLocalActiveDragObjects: (objectIds: string[]) => void;
  getMyMember: () => CollabMember | null;
  canLocalEdit: () => boolean;
  canLocalDelete: () => boolean;
  canLocalSave: () => boolean;
  reconnectIfNeeded: () => void;
}

const NICK_KEY = 'prism_collab_nick_v1';

function loadInitialNick(): string {
  try {
    const authName = useAuthStore.getState().user?.name?.trim();
    const saved = localStorage.getItem(NICK_KEY)?.trim();
    if (saved) return saved.slice(0, 28);
    if (authName) return authName.slice(0, 28);
  } catch { /* ignore */ }
  return '';
}

function resolveWsUrl(): string {
  const custom = useSettings.getState().network.collabServerUrl.trim();
  if (custom) {
    const trimmed = custom.replace(/\/+$/, '');
    return /\/ws\/collab$/.test(trimmed) ? trimmed : `${trimmed}/ws/collab`;
  }
  const base = getApiBase();
  if (base) return `${base.replace(/^http/i, 'ws')}/ws/collab`;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/collab`;
}

function makeOpId(): string {
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function detectDeviceLabel(): string {
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'Android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'iOS';
  return 'PC';
}

function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

async function collabFetch<T>(url: string, token: string | null, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'Prism',
    ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const authToken = useAuthStore.getState().token;
  if (!token && authToken) headers['Authorization'] = `Bearer ${authToken}`;

  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(typeof data?.error === 'string' ? data.error : `Erro HTTP ${res.status}`) as Error & {
      status?: number;
      data?: Record<string, unknown>;
    };
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data as T;
}

// ── Live WebSocket & sync engine internals (outside React state) ──
let activeWs: WebSocket | null = null;
let pendingWs: WebSocket | null = null;
let reconnectTimer: number | null = null;
let reconnectAttempts = 0;
let pendingPollTimer: number | null = null;
let intentionalClose = false;
let isApplyingRemote = false;
let lastSyncedSnapshot: {
  projectId: string;
  objectsById: Map<string, string>;
  objectObjsById: Map<string, SceneObject>;
  materialsById: Map<string, string>;
  actionsById: Map<string, string>;
  envJson: string;
  name: string;
  engineMode: '2d' | '3d';
} | null = null;
let pendingOpsQueue: Array<Record<string, unknown>> = [];
let unsubStudio: (() => void) | null = null;
let transformFlushTimers = new Map<string, number>();
let queuedTransforms = new Map<string, Record<string, unknown>>();
let presenceThrottleTimer: number | null = null;
let pendingPresencePatch: Record<string, unknown> = {};
let lastSentSelectionKey = '';
let lastLocalDraggingIds = new Set<string>();

function indexProject(p: Project) {
  const objectsById = new Map<string, string>();
  const objectObjsById = new Map<string, SceneObject>();
  for (const obj of p.objects) {
    objectsById.set(obj.id, JSON.stringify(obj));
    objectObjsById.set(obj.id, obj);
  }
  const materialsById = new Map<string, string>();
  for (const m of p.materials) {
    materialsById.set(m.id, JSON.stringify(m));
  }
  const actionsById = new Map<string, string>();
  for (const a of p.actions) {
    actionsById.set(a.id, JSON.stringify(a));
  }
  return {
    projectId: p.id,
    objectsById,
    objectObjsById,
    materialsById,
    actionsById,
    envJson: JSON.stringify(p.environment),
    name: p.name,
    engineMode: p.engineMode === '2d' ? '2d' : '3d' as '2d' | '3d',
  };
}

function sendWsJson(payload: unknown): boolean {
  if (!activeWs || activeWs.readyState !== WebSocket.OPEN) return false;
  try {
    activeWs.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function enqueueOrSendOp(op: Record<string, unknown>): void {
  const state = useCollab.getState();
  if (!state.team || !state.token) return;
  if (!state.canLocalEdit()) return;
  const fullOp: Record<string, unknown> = { ...op, opId: op.opId || makeOpId(), ts: Date.now() };
  if (sendWsJson({ type: 'scene:op', op: fullOp })) {
    return;
  }
  // Buffer during reconnect (dedupe consecutive transforms for the same object)
  if (fullOp.kind === 'object:transform' && typeof fullOp.objectId === 'string') {
    pendingOpsQueue = pendingOpsQueue.filter(
      (o) => !(o.kind === 'object:transform' && o.objectId === fullOp.objectId),
    );
  }
  if (pendingOpsQueue.length > 150) pendingOpsQueue.shift();
  pendingOpsQueue.push(fullOp);
}

function flushPendingOps(): void {
  if (!activeWs || activeWs.readyState !== WebSocket.OPEN) return;
  if (!pendingOpsQueue.length) return;
  const items = pendingOpsQueue;
  pendingOpsQueue = [];
  for (const op of items) {
    sendWsJson({ type: 'scene:op', op });
  }
}

function clearTimers(): void {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pendingPollTimer !== null) {
    window.clearInterval(pendingPollTimer);
    pendingPollTimer = null;
  }
  if (presenceThrottleTimer !== null) {
    window.clearTimeout(presenceThrottleTimer);
    presenceThrottleTimer = null;
  }
  for (const t of transformFlushTimers.values()) window.clearTimeout(t);
  transformFlushTimers.clear();
  queuedTransforms.clear();
}

function stopStudioObserver(): void {
  if (unsubStudio) {
    unsubStudio();
    unsubStudio = null;
  }
  lastSyncedSnapshot = null;
  lastSentSelectionKey = '';
}

function startStudioObserver(): void {
  stopStudioObserver();
  const initialProject = useStudio.getState().project;
  if (initialProject) lastSyncedSnapshot = indexProject(initialProject);

  unsubStudio = useStudio.subscribe((state, prevState) => {
    const collab = useCollab.getState();
    if (!collab.team || !collab.token) return;

    // 1. Live selection sync (sent even for Viewers so everyone sees where they look!)
    const selIds = state.selection.objectIds;
    const selKey = `${selIds.join(',')}|${state.selection.boneId ?? ''}|${state.mode}|${state.tool}`;
    if (selKey !== lastSentSelectionKey) {
      lastSentSelectionKey = selKey;
      const selectedName = selIds.length
        ? state.project?.objects.find((o) => o.id === selIds[0])?.name
        : undefined;
      collab.sendPresence({
        selectedObjectIds: selIds,
        boneId: state.selection.boneId,
        mode: state.mode,
        tool: state.tool,
        actionLabel: selectedName ? `Selecionou ${selectedName}` : state.mode === 'edit' ? 'Modo Edição' : 'Navegando',
      });
    }

    // 2. Scene mutations -> delta ops
    if (isApplyingRemote) return;
    if (state.project === prevState.project) return;
    const nextProject = state.project;
    if (!nextProject) return;

    // Only emit scene mutations if user belongs to the synced project
    if (nextProject.id !== collab.team.projectId && lastSyncedSnapshot && nextProject.id !== lastSyncedSnapshot.projectId) {
      return;
    }

    if (!lastSyncedSnapshot) {
      lastSyncedSnapshot = indexProject(nextProject);
      return;
    }

    if (!collab.canLocalEdit()) {
      // Viewer attempted local change -> ignore outbound sync
      lastSyncedSnapshot = indexProject(nextProject);
      return;
    }

    const prev = lastSyncedSnapshot;
    const nextIdx = indexProject(nextProject);

    // Check added / updated objects
    for (const [id, json] of nextIdx.objectsById.entries()) {
      const prevJson = prev.objectsById.get(id);
      if (prevJson === json) continue;
      const nextObj = nextIdx.objectObjsById.get(id)!;
      const prevObj = prev.objectObjsById.get(id);
      if (!prevObj) {
        enqueueOrSendOp({ kind: 'object:upsert', object: nextObj });
        continue;
      }
      // Fast path for pure transform updates (smooth drag throttling)
      const prevWithoutT = { ...prevObj, transform: undefined };
      const nextWithoutT = { ...nextObj, transform: undefined };
      if (jsonEqual(prevWithoutT, nextWithoutT) && !jsonEqual(prevObj.transform, nextObj.transform)) {
        const op = { kind: 'object:transform', objectId: id, transform: nextObj.transform, baseRev: collab.rev };
        queuedTransforms.set(id, op);
        if (!transformFlushTimers.has(id)) {
          const timer = window.setTimeout(() => {
            transformFlushTimers.delete(id);
            const latestOp = queuedTransforms.get(id);
            queuedTransforms.delete(id);
            if (latestOp) enqueueOrSendOp(latestOp);
          }, 55);
          transformFlushTimers.set(id, timer);
        }
      } else {
        enqueueOrSendOp({ kind: 'object:upsert', object: nextObj, baseRev: collab.rev });
      }
    }

    // Check deleted objects
    const deletedIds: string[] = [];
    for (const id of prev.objectsById.keys()) {
      if (!nextIdx.objectsById.has(id)) deletedIds.push(id);
    }
    if (deletedIds.length && collab.canLocalDelete()) {
      enqueueOrSendOp({ kind: 'object:delete', objectIds: deletedIds, baseRev: collab.rev });
    }

    // Check materials
    for (const [id, json] of nextIdx.materialsById.entries()) {
      if (prev.materialsById.get(id) !== json) {
        const mat = nextProject.materials.find((m) => m.id === id);
        if (mat) enqueueOrSendOp({ kind: 'material:upsert', material: mat });
      }
    }
    for (const id of prev.materialsById.keys()) {
      if (!nextIdx.materialsById.has(id) && collab.canLocalDelete()) {
        enqueueOrSendOp({ kind: 'material:delete', materialId: id });
      }
    }

    // Check actions (animations)
    for (const [id, json] of nextIdx.actionsById.entries()) {
      if (prev.actionsById.get(id) !== json) {
        const act = nextProject.actions.find((a) => a.id === id);
        if (act) enqueueOrSendOp({ kind: 'action:upsert', action: act });
      }
    }

    // Check environment
    if (prev.envJson !== nextIdx.envJson) {
      enqueueOrSendOp({ kind: 'environment:patch', patch: nextProject.environment });
    }

    lastSyncedSnapshot = nextIdx;
  });
}

function applyRemoteProjectSnapshot(projectData: Project): void {
  isApplyingRemote = true;
  try {
    const st = useStudio.getState();
    if (st.project && st.project.id === projectData.id) {
      useStudio.setState({
        project: projectData,
        revision: st.revision + 1,
        dirty: false,
      });
    } else {
      st.openProject(projectData);
    }
    lastSyncedSnapshot = indexProject(projectData);
  } finally {
    isApplyingRemote = false;
  }
}

function applyRemoteOp(op: Record<string, unknown>, author?: { memberId: string; nick: string; color: string }): void {
  const st = useStudio.getState();
  const project = st.project;
  if (!project) return;
  const kind = String(op.kind ?? '');

  isApplyingRemote = true;
  try {
    if (kind === 'project:sync' && op.snapshot && typeof op.snapshot === 'object') {
      applyRemoteProjectSnapshot(op.snapshot as Project);
      return;
    }

    let nextObjects = project.objects;
    let nextMaterials = project.materials;
    let nextActions = project.actions;
    let nextEnv = project.environment;
    let changed = false;

    switch (kind) {
      case 'object:upsert': {
        const obj = op.object as SceneObject | undefined;
        if (!obj?.id) break;
        if (lastLocalDraggingIds.has(obj.id)) break; // don't interrupt active local gizmo drag
        const idx = project.objects.findIndex((o) => o.id === obj.id);
        if (idx >= 0) {
          nextObjects = project.objects.slice();
          nextObjects[idx] = obj;
        } else {
          nextObjects = [...project.objects, obj];
        }
        changed = true;
        break;
      }
      case 'object:transform': {
        const objectId = String(op.objectId ?? '');
        const transform = op.transform as SceneObject['transform'] | undefined;
        if (!objectId || !transform) break;
        if (lastLocalDraggingIds.has(objectId)) break; // prevent fighting local gizmo drag
        const idx = project.objects.findIndex((o) => o.id === objectId);
        if (idx < 0) break;
        nextObjects = project.objects.slice();
        nextObjects[idx] = { ...project.objects[idx], transform };
        changed = true;
        break;
      }
      case 'object:patch': {
        const objectId = String(op.objectId ?? '');
        const patch = op.patch as Partial<SceneObject> | undefined;
        if (!objectId || !patch) break;
        if (lastLocalDraggingIds.has(objectId)) break;
        const idx = project.objects.findIndex((o) => o.id === objectId);
        if (idx < 0) break;
        const { id: _ignored, ...safePatch } = patch;
        nextObjects = project.objects.slice();
        nextObjects[idx] = { ...project.objects[idx], ...safePatch };
        changed = true;
        break;
      }
      case 'object:delete': {
        const ids = Array.isArray(op.objectIds)
          ? op.objectIds.filter((x): x is string => typeof x === 'string')
          : typeof op.objectId === 'string'
            ? [op.objectId]
            : [];
        if (!ids.length) break;
        const idSet = new Set(ids);
        const filtered = project.objects.filter((o) => !idSet.has(o.id));
        if (filtered.length !== project.objects.length) {
          nextObjects = filtered;
          changed = true;
        }
        break;
      }
      case 'material:upsert': {
        const mat = op.material as MaterialData | undefined;
        if (!mat?.id) break;
        const idx = project.materials.findIndex((m) => m.id === mat.id);
        if (idx >= 0) {
          nextMaterials = project.materials.slice();
          nextMaterials[idx] = mat;
        } else {
          nextMaterials = [...project.materials, mat];
        }
        changed = true;
        break;
      }
      case 'material:delete': {
        const matId = String(op.materialId ?? '');
        if (!matId) break;
        nextMaterials = project.materials.filter((m) => m.id !== matId);
        changed = true;
        break;
      }
      case 'action:upsert': {
        const act = op.action as ActionData | undefined;
        if (!act?.id) break;
        const idx = project.actions.findIndex((a) => a.id === act.id);
        if (idx >= 0) {
          nextActions = project.actions.slice();
          nextActions[idx] = act;
        } else {
          nextActions = [...project.actions, act];
        }
        changed = true;
        break;
      }
      case 'environment:patch': {
        if (op.patch && typeof op.patch === 'object') {
          nextEnv = { ...project.environment, ...(op.patch as Partial<Project['environment']>) };
          changed = true;
        }
        break;
      }
    }

    if (changed) {
      const updatedProject: Project = {
        ...project,
        objects: nextObjects,
        materials: nextMaterials,
        actions: nextActions,
        environment: nextEnv,
        updatedAt: Date.now(),
      };
      useStudio.setState({
        project: updatedProject,
        revision: st.revision + 1,
        dirty: true,
        selection:
          kind === 'object:delete'
            ? {
                ...st.selection,
                objectIds: st.selection.objectIds.filter((id) => nextObjects.some((o) => o.id === id)),
              }
            : st.selection,
      });
      lastSyncedSnapshot = indexProject(updatedProject);
      if (author && kind !== 'object:transform') {
        useStudio.getState().log(`[${author.nick}] alterou a cena`);
      }
    }
  } finally {
    isApplyingRemote = false;
  }
}

function closeActiveSocket(): void {
  if (activeWs) {
    const ws = activeWs;
    activeWs = null;
    try { ws.close(); } catch { /* ignore */ }
  }
}

function closePendingSocket(): void {
  if (pendingWs) {
    const ws = pendingWs;
    pendingWs = null;
    try { ws.close(); } catch { /* ignore */ }
  }
}

function connectTeamSocket(includeSnapshot: boolean): void {
  const state = useCollab.getState();
  if (!state.token || !state.team) return;
  intentionalClose = false;
  closeActiveSocket();
  useCollab.setState({ status: reconnectAttempts > 0 ? 'reconnecting' : 'connecting' });

  let ws: WebSocket;
  try {
    ws = new WebSocket(resolveWsUrl());
  } catch {
    scheduleReconnect();
    return;
  }
  activeWs = ws;

  ws.onopen = () => {
    if (activeWs !== ws) return;
    const st = useCollab.getState();
    if (!st.token) return;
    ws.send(
      JSON.stringify({
        type: 'auth',
        token: st.token,
        nick: st.nick || useAuthStore.getState().user?.name || 'Usuário',
        includeSnapshot,
      }),
    );
  };

  ws.onmessage = (event) => {
    if (activeWs !== ws) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(String(event.data));
    } catch {
      return;
    }
    const type = String(msg.type ?? '');

    switch (type) {
      case 'init': {
        reconnectAttempts = 0;
        const team = msg.team as CollabTeam;
        const rev = typeof msg.rev === 'number' ? msg.rev : team?.rev ?? 1;
        const presencesArr = Array.isArray(msg.presences) ? (msg.presences as CollabPresence[]) : [];
        const presencesMap: Record<string, CollabPresence> = {};
        for (const p of presencesArr) presencesMap[p.memberId] = p;
        const locksMap: Record<string, CollabLock> = {};
        for (const l of team?.locks ?? []) locksMap[l.objectId] = l;

        if (msg.project && typeof msg.project === 'object') {
          applyRemoteProjectSnapshot(msg.project as Project);
        }

        useCollab.setState({
          status: 'connected',
          memberId: String(msg.memberId ?? useCollab.getState().memberId ?? ''),
          team,
          rev,
          presences: presencesMap,
          locks: locksMap,
          activity: team?.activity ?? [],
          lastError: null,
        });
        startStudioObserver();
        flushPendingOps();
        break;
      }

      case 'collab:team_updated': {
        const team = msg.team as CollabTeam;
        if (!team) break;
        const locksMap: Record<string, CollabLock> = {};
        for (const l of team.locks ?? []) locksMap[l.objectId] = l;
        useCollab.setState((s) => ({
          team,
          rev: team.rev ?? s.rev,
          locks: locksMap,
          activity: team.activity ?? s.activity,
        }));
        break;
      }

      case 'collab:request': {
        const req = msg.request as CollabJoinRequest | undefined;
        if (req) {
          notify(`${req.nick} solicitou entrada na equipe "${useCollab.getState().team?.name ?? ''}".`, 'info');
        }
        break;
      }

      case 'presence:state': {
        const p = msg.presence as CollabPresence | undefined;
        if (!p?.memberId) break;
        useCollab.setState((s) => ({
          presences: { ...s.presences, [p.memberId]: p },
        }));
        break;
      }

      case 'presence:left': {
        const memberId = String(msg.memberId ?? '');
        if (!memberId) break;
        useCollab.setState((s) => {
          const next = { ...s.presences };
          delete next[memberId];
          return { presences: next };
        });
        break;
      }

      case 'lock:acquired': {
        const lock = msg.lock as CollabLock | undefined;
        if (!lock?.objectId) break;
        useCollab.setState((s) => ({ locks: { ...s.locks, [lock.objectId]: lock } }));
        break;
      }

      case 'lock:released': {
        const objectId = String(msg.objectId ?? '');
        if (!objectId) break;
        useCollab.setState((s) => {
          const next = { ...s.locks };
          delete next[objectId];
          return { locks: next };
        });
        break;
      }

      case 'lock:denied': {
        const holder = msg.holder as CollabLock | undefined;
        if (holder?.nick) {
          notify(`${holder.nick} está movendo este objeto no momento.`, 'warning');
        }
        break;
      }

      case 'scene:op': {
        const op = msg.op as Record<string, unknown> | undefined;
        const rev = typeof msg.rev === 'number' ? msg.rev : useCollab.getState().rev + 1;
        const author = msg.author as { memberId: string; nick: string; color: string } | undefined;
        if (op) applyRemoteOp(op, author);
        useCollab.setState({ rev });
        break;
      }

      case 'op:ack': {
        const rev = typeof msg.rev === 'number' ? msg.rev : useCollab.getState().rev;
        useCollab.setState({ rev });
        break;
      }

      case 'op:reject': {
        const reason = String(msg.reason ?? 'Alteração recusada pelo servidor.');
        notify(reason, 'warning');
        sendWsJson({ type: 'resync' });
        break;
      }

      case 'collab:activity': {
        const entry = msg.entry as CollabActivity | undefined;
        if (!entry) break;
        useCollab.setState((s) => ({
          activity: [entry, ...s.activity.filter((a) => a.id !== entry.id)].slice(0, 40),
        }));
        break;
      }

      case 'collab:saved': {
        const rev = typeof msg.rev === 'number' ? msg.rev : useCollab.getState().rev;
        const savedByNick = String(msg.savedByNick ?? 'Participante');
        const savedAt = typeof msg.savedAt === 'number' ? msg.savedAt : Date.now();
        useCollab.setState((s) => ({
          rev,
          team: s.team ? { ...s.team, savedRev: rev, savedAt, savedByNick } : null,
        }));
        notify(`Projeto salvo com segurança por ${savedByNick}.`, 'success');
        break;
      }

      case 'collab:kicked':
      case 'collab:closed': {
        const message = String(msg.message ?? 'Sessão de colaboração encerrada.');
        intentionalClose = true;
        clearTimers();
        stopStudioObserver();
        closeActiveSocket();
        pendingOpsQueue = [];
        useCollab.setState({
          status: 'disconnected',
          token: null,
          memberId: null,
          team: null,
          presences: {},
          locks: {},
          activity: [],
          lastError: message,
        });
        notify(message, 'warning');
        break;
      }
    }
  };

  ws.onerror = () => {
    // Handled by onclose -> auto reconnect
  };

  ws.onclose = () => {
    if (activeWs === ws) activeWs = null;
    if (intentionalClose) return;
    const st = useCollab.getState();
    if (!st.token || !st.team) return;
    scheduleReconnect();
  };
}

function scheduleReconnect(): void {
  if (reconnectTimer !== null || intentionalClose) return;
  const st = useCollab.getState();
  if (!st.token || !st.team) return;
  reconnectAttempts += 1;
  const delay = Math.min(10_000, 1000 * Math.pow(1.6, Math.min(reconnectAttempts - 1, 5)));
  useCollab.setState({ status: 'reconnecting' });
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    if (intentionalClose) return;
    connectTeamSocket(true);
  }, delay);
}

function startPendingApprovalWatcher(wait: PendingWaitState): void {
  closePendingSocket();
  if (pendingPollTimer !== null) {
    window.clearInterval(pendingPollTimer);
    pendingPollTimer = null;
  }

  const finalizeApproved = (data: {
    token: string;
    memberId: string;
    team: CollabTeam;
    project?: Project | null;
  }) => {
    closePendingSocket();
    if (pendingPollTimer !== null) {
      window.clearInterval(pendingPollTimer);
      pendingPollTimer = null;
    }
    if (data.project) {
      applyRemoteProjectSnapshot(data.project);
    }
    useCollab.setState({
      status: 'connecting',
      pendingJoin: null,
      token: data.token,
      memberId: data.memberId,
      team: data.team,
      rev: data.team.rev,
      activity: data.team.activity ?? [],
      lastError: null,
    });
    notify(`Você entrou na equipe "${data.team.name}"!`, 'success');
    connectTeamSocket(false);
  };

  const finalizeRejected = (msg: string) => {
    closePendingSocket();
    if (pendingPollTimer !== null) {
      window.clearInterval(pendingPollTimer);
      pendingPollTimer = null;
    }
    useCollab.setState({
      status: 'disconnected',
      pendingJoin: null,
      lastError: msg,
    });
    notify(msg, 'warning');
  };

  // Real-time WebSocket wait channel
  try {
    const ws = new WebSocket(resolveWsUrl());
    pendingWs = ws;
    ws.onopen = () => {
      if (pendingWs !== ws) return;
      ws.send(JSON.stringify({ type: 'auth:pending', token: wait.requestToken }));
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.type === 'collab:approved' && msg.token && msg.team) {
          finalizeApproved(msg);
        } else if (msg.type === 'collab:rejected') {
          finalizeRejected(msg.message || 'Solicitação recusada pelo Owner.');
        }
      } catch { /* ignore */ }
    };
  } catch { /* fallback poll covers it */ }

  // HTTP fallback poll in case mobile carrier drops idle WebSocket
  pendingPollTimer = window.setInterval(async () => {
    const cur = useCollab.getState().pendingJoin;
    if (!cur || cur.requestId !== wait.requestId) {
      if (pendingPollTimer !== null) {
        window.clearInterval(pendingPollTimer);
        pendingPollTimer = null;
      }
      return;
    }
    try {
      const res = await collabFetch<{
        status: 'pending' | 'approved' | 'rejected';
        token?: string;
        memberId?: string;
        team?: CollabTeam;
        project?: Project | null;
      }>(`/api/collab/teams/${encodeURIComponent(wait.teamId)}/request-status`, wait.requestToken);
      if (res.status === 'approved' && res.token && res.team && res.memberId) {
        finalizeApproved({
          token: res.token,
          memberId: res.memberId,
          team: res.team,
          project: res.project,
        });
      } else if (res.status === 'rejected') {
        finalizeRejected('Sua solicitação foi recusada pelo Owner.');
      }
    } catch {
      // Retry next tick
    }
  }, 2500);
}

export const useCollab = create<CollabState>((set, get) => ({
  status: 'disconnected',
  nick: loadInitialNick(),
  token: null,
  memberId: null,
  team: null,
  rev: 0,
  presences: {},
  locks: {},
  activity: [],
  pendingJoin: null,
  lastError: null,
  savingCloud: false,
  activeEditObjectIds: [],

  setNick: (raw) => {
    const clean = raw.replace(/[\r\n\t]+/g, ' ').slice(0, 28);
    set({ nick: clean });
    try {
      localStorage.setItem(NICK_KEY, clean.trim());
    } catch { /* ignore */ }
    if (get().status === 'connected' && clean.trim()) {
      sendWsJson({ type: 'presence:update', nick: clean.trim() });
    }
  },

  clearError: () => set({ lastError: null }),

  createTeam: async ({ name, maxMembers = 10 }) => {
    const project = useStudio.getState().project;
    if (!project) throw new Error('Abra um projeto antes de criar uma equipe.');
    const nick = get().nick.trim() || useAuthStore.getState().user?.name?.trim() || 'Owner';
    set({ lastError: null, nick });
    const data = await collabFetch<{
      ok: boolean;
      token: string;
      memberId: string;
      team: CollabTeam;
    }>('/api/collab/teams', null, {
      method: 'POST',
      body: JSON.stringify({ name, nick, maxMembers, project }),
    });
    set({
      token: data.token,
      memberId: data.memberId,
      team: data.team,
      rev: data.team.rev,
      activity: data.team.activity ?? [],
      status: 'connecting',
      pendingJoin: null,
      lastError: null,
    });
    connectTeamSocket(false);
    notify(`Equipe criada! Código: ${data.team.inviteCode}`, 'success');
    return data.team;
  },

  lookupTeamByCode: async (rawCode) => {
    const digits = rawCode.replace(/\D+/g, '');
    if (digits.length !== 8) {
      throw new Error('O código de convite deve conter exatamente 8 números.');
    }
    const data = await collabFetch<{ ok: boolean; team: CollabLookupResult }>(
      `/api/collab/teams/lookup?code=${encodeURIComponent(digits)}`,
      get().token,
    );
    return data.team;
  },

  requestJoinTeam: async (teamId, inviteCode) => {
    const nick = get().nick.trim() || useAuthStore.getState().user?.name?.trim() || 'Criador';
    set({ nick, lastError: null });
    const data = await collabFetch<{
      ok: boolean;
      status: 'approved' | 'pending';
      token?: string;
      memberId?: string;
      team?: CollabTeam;
      project?: Project | null;
      requestId?: string;
      requestToken?: string;
      teamName?: string;
      projectName?: string;
    }>(`/api/collab/teams/${encodeURIComponent(teamId)}/request-join`, null, {
      method: 'POST',
      body: JSON.stringify({
        inviteCode: inviteCode.replace(/\D+/g, ''),
        nick,
        device: detectDeviceLabel(),
      }),
    });

    if (data.status === 'approved' && data.token && data.team && data.memberId) {
      if (data.project) applyRemoteProjectSnapshot(data.project);
      set({
        token: data.token,
        memberId: data.memberId,
        team: data.team,
        rev: data.team.rev,
        activity: data.team.activity ?? [],
        pendingJoin: null,
        status: 'connecting',
      });
      connectTeamSocket(false);
      notify(`Conectado à equipe "${data.team.name}"!`, 'success');
      return 'approved';
    }

    if (data.requestId && data.requestToken) {
      const wait: PendingWaitState = {
        teamId,
        teamName: data.teamName || 'Equipe',
        projectName: data.projectName || 'Projeto',
        requestId: data.requestId,
        requestToken: data.requestToken,
      };
      set({ pendingJoin: wait, status: 'waiting_approval' });
      startPendingApprovalWatcher(wait);
      notify('Solicitação enviada! Aguardando aprovação do Owner.', 'info');
    }
    return 'pending';
  },

  cancelPendingJoin: () => {
    closePendingSocket();
    if (pendingPollTimer !== null) {
      window.clearInterval(pendingPollTimer);
      pendingPollTimer = null;
    }
    set({ pendingJoin: null, status: 'disconnected' });
  },

  approveRequest: async (requestId, role = 'editor') => {
    const { team, token } = get();
    if (!team || !token) return;
    const data = await collabFetch<{ ok: boolean; team: CollabTeam }>(
      `/api/collab/teams/${encodeURIComponent(team.id)}/approve`,
      token,
      { method: 'POST', body: JSON.stringify({ requestId, role }) },
    );
    set({ team: data.team, activity: data.team.activity ?? [] });
    notify('Participante aprovado na equipe.', 'success');
  },

  rejectRequest: async (requestId) => {
    const { team, token } = get();
    if (!team || !token) return;
    const data = await collabFetch<{ ok: boolean; team: CollabTeam }>(
      `/api/collab/teams/${encodeURIComponent(team.id)}/reject`,
      token,
      { method: 'POST', body: JSON.stringify({ requestId }) },
    );
    set({ team: data.team });
  },

  updateMemberPermissions: async (memberId, patch) => {
    const { team, token } = get();
    if (!team || !token) return;
    const data = await collabFetch<{ ok: boolean; team: CollabTeam }>(
      `/api/collab/teams/${encodeURIComponent(team.id)}/members/${encodeURIComponent(memberId)}`,
      token,
      { method: 'PATCH', body: JSON.stringify(patch) },
    );
    set({ team: data.team, activity: data.team.activity ?? [] });
    notify('Permissões atualizadas.', 'success');
  },

  removeMember: async (memberId) => {
    const { team, token } = get();
    if (!team || !token) return;
    const data = await collabFetch<{ ok: boolean; team?: CollabTeam }>(
      `/api/collab/teams/${encodeURIComponent(team.id)}/members/${encodeURIComponent(memberId)}`,
      token,
      { method: 'DELETE' },
    );
    if (data.team) set({ team: data.team, activity: data.team.activity ?? [] });
    notify('Participante removido da equipe.', 'info');
  },

  regenerateInviteCode: async () => {
    const { team, token } = get();
    if (!team || !token) throw new Error('Equipe não conectada.');
    const data = await collabFetch<{ ok: boolean; inviteCode: string; team: CollabTeam }>(
      `/api/collab/teams/${encodeURIComponent(team.id)}/regenerate-code`,
      token,
      { method: 'POST' },
    );
    set({ team: data.team, activity: data.team.activity ?? [] });
    notify(`Novo código gerado: ${data.inviteCode}`, 'success');
    return data.inviteCode;
  },

  saveProjectToCloud: async (force = false) => {
    const { team, token, rev } = get();
    const project = useStudio.getState().project;
    if (!team || !token || !project) return false;
    set({ savingCloud: true, lastError: null });
    try {
      const data = await collabFetch<{ ok: boolean; rev: number; savedAt: number; savedByNick: string }>(
        `/api/collab/teams/${encodeURIComponent(team.id)}/save`,
        token,
        {
          method: 'POST',
          body: JSON.stringify({ project, baseRev: rev, force }),
        },
      );
      set((s) => ({
        rev: data.rev,
        savingCloud: false,
        team: s.team
          ? { ...s.team, rev: data.rev, savedRev: data.rev, savedAt: data.savedAt, savedByNick: data.savedByNick }
          : null,
      }));
      useStudio.getState().markSaved(useStudio.getState().revision, data.savedAt);
      return true;
    } catch (err: any) {
      set({ savingCloud: false, lastError: err?.message ?? 'Falha ao salvar na nuvem.' });
      if (err?.status === 409) {
        notify('Conflito detectado: outro membro salvou uma versão mais recente. Sincronizando...', 'warning');
      } else {
        notify(err?.message ?? 'Erro ao salvar projeto da equipe.', 'error');
      }
      return false;
    }
  },

  leaveTeam: async () => {
    const { team, memberId, token } = get();
    intentionalClose = true;
    clearTimers();
    stopStudioObserver();
    closeActiveSocket();
    pendingOpsQueue = [];
    if (team && memberId && token && team.ownerId !== memberId) {
      try {
        await collabFetch(
          `/api/collab/teams/${encodeURIComponent(team.id)}/members/${encodeURIComponent(memberId)}`,
          token,
          { method: 'DELETE' },
        );
      } catch { /* ignore */ }
    }
    set({
      status: 'disconnected',
      token: null,
      memberId: null,
      team: null,
      rev: 0,
      presences: {},
      locks: {},
      activity: [],
      pendingJoin: null,
    });
  },

  closeTeam: async () => {
    const { team, token } = get();
    intentionalClose = true;
    clearTimers();
    stopStudioObserver();
    closeActiveSocket();
    pendingOpsQueue = [];
    if (team && token) {
      try {
        await collabFetch(`/api/collab/teams/${encodeURIComponent(team.id)}`, token, { method: 'DELETE' });
      } catch { /* ignore */ }
    }
    set({
      status: 'disconnected',
      token: null,
      memberId: null,
      team: null,
      rev: 0,
      presences: {},
      locks: {},
      activity: [],
      pendingJoin: null,
    });
    notify('Equipe online encerrada.', 'info');
  },

  sendPresence: (patch) => {
    if (!activeWs || activeWs.readyState !== WebSocket.OPEN) return;
    Object.assign(pendingPresencePatch, patch);
    if (presenceThrottleTimer !== null) return;
    presenceThrottleTimer = window.setTimeout(() => {
      presenceThrottleTimer = null;
      const toSend = pendingPresencePatch;
      pendingPresencePatch = {};
      if (Object.keys(toSend).length) {
        sendWsJson({ type: 'presence:update', ...toSend });
      }
    }, 65);
  },

  acquireLock: (objectId) => {
    sendWsJson({ type: 'lock:acquire', objectId });
  },

  releaseLock: (objectId) => {
    sendWsJson({ type: 'lock:release', objectId });
  },

  announceAction: (action, targetName) => {
    sendWsJson({ type: 'activity:action', action, targetName });
  },

  requestResync: () => {
    sendWsJson({ type: 'resync' });
  },

  setLocalActiveDragObjects: (objectIds) => {
    lastLocalDraggingIds = new Set(objectIds);
    set({ activeEditObjectIds: objectIds });
  },

  getMyMember: () => {
    const { team, memberId } = get();
    if (!team || !memberId) return null;
    return team.members.find((m) => m.id === memberId) ?? null;
  },

  canLocalEdit: () => {
    const m = get().getMyMember();
    if (!m) return true; // offline / solo project
    return m.role === 'owner' || m.permissions.canEdit;
  },

  canLocalDelete: () => {
    const m = get().getMyMember();
    if (!m) return true;
    return m.role === 'owner' || m.permissions.canDelete;
  },

  canLocalSave: () => {
    const m = get().getMyMember();
    if (!m) return true;
    return m.role === 'owner' || m.permissions.canSave;
  },

  reconnectIfNeeded: () => {
    const st = get();
    if (st.token && st.team && st.status !== 'connected' && !activeWs) {
      connectTeamSocket(true);
    }
  },
}));

// Auto-reconnect when device comes back online (Android Wi-Fi/4G handoff) or tab becomes visible
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    useCollab.getState().reconnectIfNeeded();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      useCollab.getState().reconnectIfNeeded();
    }
  });
}
