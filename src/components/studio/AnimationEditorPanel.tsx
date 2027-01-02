import { useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio, activeAction } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { useClock } from '../../store/useClock';
import { boneLabel } from '../../engine/rig/humanoid';
import { channelLabel, evaluateTrack, setKeyframe } from '../../engine/anim/anim';
import { getModelHierarchyRoot, getModelSubtree } from '../../engine/scene/modelHierarchy';
import { resolveModelAnimationInfo } from '../../engine/anim/modelAnimations';
import { filterObjectsForMode, resolveEngineMode } from '../../engine/scene/modeIsolation';
import type { BoneData, Interpolation, Keyframe, SceneObject, Track, Vec3 } from '../../types';
import { SelectField } from '../ui/controls';
import { MecanimAvatarTab } from './mecanim/MecanimAvatarTab';
import { MecanimRiggingTab } from './mecanim/MecanimRiggingTab';
import { MecanimAnimatorTab } from './mecanim/MecanimAnimatorTab';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
const ROW_H = 24;

type PoseMap = Record<string, Vec3>;

interface AnimRow {
  id: string;
  kind: 'root' | 'bone' | 'channel';
  label: string;
  depth: number;
  targetId: string;
  path: string;
  boneId?: string;
  hasChildren?: boolean;
  isCollapsed?: boolean;
  track?: Track;
}

interface CopiedKey {
  targetId: string;
  path: string;
  offset: number;
  value: number[];
  interp: Interpolation;
}

const INTERP_COLORS: Record<Interpolation, string> = {
  bezier: 'var(--accent)',
  linear: 'var(--accent-2)',
  constant: 'var(--warn)',
};

function deg(rad: number): number {
  return Number((rad * RAD_TO_DEG).toFixed(1));
}

function mirrorBoneName(name: string): string | null {
  if (name.endsWith('.L')) return `${name.slice(0, -2)}.R`;
  if (name.endsWith('.R')) return `${name.slice(0, -2)}.L`;
  if (name.endsWith('_L')) return `${name.slice(0, -2)}_R`;
  if (name.endsWith('_R')) return `${name.slice(0, -2)}_L`;
  if (name.startsWith('Left')) return `Right${name.slice(4)}`;
  if (name.startsWith('Right')) return `Left${name.slice(5)}`;
  return null;
}

function formatTime(frame: number, fps: number): string {
  const sec = Math.max(0, frame / Math.max(1, fps));
  return `${sec.toFixed(2)}s`;
}

export function AnimationEditorPanel() {
  const project = useStudio((s) => s.project);
  const revision = useStudio((s) => s.revision);
  const selection = useStudio((s) => s.selection);
  const setSelection = useStudio((s) => s.setSelection);
  const setBone = useStudio((s) => s.setBone);
  const setBonePose = useStudio((s) => s.setBonePose);
  const setBonePosePos = useStudio((s) => s.setBonePosePos);
  const setBonePoseScale = useStudio((s) => s.setBonePoseScale);
  const applyFullBonePose = useStudio((s) => s.applyFullBonePose);
  const keyframeBone = useStudio((s) => s.keyframeBone);
  const keyframeAllBones = useStudio((s) => s.keyframeAllBones);
  const keyframeObject = useStudio((s) => s.keyframeObject);
  const resetPose = useStudio((s) => s.resetPose);
  const setTransform = useStudio((s) => s.setTransform);
  const addArmature = useStudio((s) => s.addArmature);
  const addAction = useStudio((s) => s.addAction);
  const duplicateAction = useStudio((s) => s.duplicateAction);
  const deleteAction = useStudio((s) => s.deleteAction);
  const renameAction = useStudio((s) => s.renameAction);
  const setActiveAction = useStudio((s) => s.setActiveAction);
  const setActionRange = useStudio((s) => s.setActionRange);
  const updateRender = useStudio((s) => s.updateRender);
  const updateKeyframe = useStudio((s) => s.updateKeyframe);
  const deleteKeyframe = useStudio((s) => s.deleteKeyframe);
  const setTrackInterpolation = useStudio((s) => s.setTrackInterpolation);
  const autoKey = useStudio((s) => s.autoKey);
  const setAutoKey = useStudio((s) => s.setAutoKey);
  const mutate = useStudio((s) => s.mutate);
  const setObjectCharacter = useStudio((s) => s.setObjectCharacter);
  const addPsScript = useStudio((s) => s.addPsScript);
  const openPsEditor = useStudio((s) => s.openPsEditor);
  const attachBlueprintToObject = useStudio((s) => s.attachBlueprintToObject);
  const openBlueprintEditor = useStudio((s) => s.openBlueprintEditor);

  const { frame, playing, fps } = useClock();
  const [ppf, setPpf] = useState(11);
  const [loop, setLoop] = useState(true);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [boneFilter, setBoneFilter] = useState('');
  const [collapsedBones, setCollapsedBones] = useState<Set<string>>(() => new Set());
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [copiedPose, setCopiedPose] = useState<PoseMap | null>(null);
  const [copiedKeys, setCopiedKeys] = useState<CopiedKey[] | null>(null);
  const [renamingClip, setRenamingClip] = useState(false);
  const [clipNameDraft, setClipNameDraft] = useState('');
  const [manualTargetId, setManualTargetId] = useState<string | null>(null);
  const [activePartId, setActivePartId] = useState<string | null>(null);
  const [activeChannel, setActiveChannel] = useState<'rotation' | 'position' | 'scale'>('rotation');
  const [mecanimTab, setMecanimTab] = useState<'timeline' | 'avatar' | 'rigging' | 'animator'>('timeline');
  const [boneChannel, setBoneChannel] = useState<'rotation' | 'position' | 'scale'>('rotation');
  const [bodyRegion, setBodyRegion] = useState<'all' | 'head' | 'torso' | 'arms' | 'hands' | 'legs'>('all');

  const treeBodyRef = useRef<HTMLDivElement>(null);
  const trackBodyRef = useRef<HTMLDivElement>(null);
  const scrollSyncLock = useRef<'tree' | 'track' | null>(null);
  const dragKeyRef = useRef<{
    anchorTrackId: string;
    anchorKeyId: string;
    startX: number;
    items: Array<{ trackId: string; keyId: string; startFrame: number }>;
  } | null>(null);

  useEffect(() => {
    clock.loop = loop;
  }, [loop]);

  useEffect(() => {
    clock.speed = playbackSpeed;
  }, [playbackSpeed]);

  const action = activeAction(project);
  const start = action?.frameStart ?? 0;
  const end = action?.frameEnd ?? 120;
  const duration = Math.max(1, end - start);
  const timelineWidth = Math.max(420, duration * ppf);
  const curFrame = Math.round(frame);

  const engineMode = resolveEngineMode(project);
  const is2d = engineMode === '2d';
  const modeObjects = useMemo(
    () => filterObjectsForMode(project?.objects ?? [], engineMode),
    [project?.objects, engineMode],
  );

  // Determine the animatable rigs / models / sprites compatible with the active engine mode
  const animatableTargets = useMemo(() => {
    if (!project) return [];
    const armatures = modeObjects.filter((o) => o.kind === 'armature');
    const topRoots = modeObjects.filter(
      (o) => !o.parentId && (o.kind === 'mesh' || o.kind === 'group' || o.kind === 'empty' || o.kind === 'camera' || o.kind === 'light'),
    );
    const ordered: SceneObject[] = [...armatures];
    for (const o of topRoots) {
      if (!ordered.some((x) => x.id === o.id)) ordered.push(o);
    }
    return ordered;
  }, [project, modeObjects]);

  // Resolve active animation target (armature prioritized if selected or linked via skin)
  const targetObj = useMemo(() => {
    if (!project) return null;
    for (const id of selection.objectIds) {
      const sel = modeObjects.find((o) => o.id === id);
      if (!sel) continue;
      if (sel.kind === 'armature' && sel.armature) return sel;
      if (sel.skin?.armatureId) {
        const arm = modeObjects.find((o) => o.id === sel.skin!.armatureId);
        if (arm) return arm;
      }
      const root = getModelHierarchyRoot(modeObjects, sel.id);
      if (root) {
        const sub = getModelSubtree(modeObjects, root.id);
        const childArm = sub.find((s) => s.kind === 'armature' && s.armature);
        if (childArm) return childArm;
        if (root.kind === 'mesh' || root.kind === 'group' || root.kind === 'empty' || root.kind === 'camera' || root.kind === 'light') return root;
      }
    }
    if (manualTargetId) {
      const manual = modeObjects.find((o) => o.id === manualTargetId);
      if (manual) return manual;
    }
    return modeObjects.find((o) => o.kind === 'armature') ?? animatableTargets[0] ?? null;
  }, [project, modeObjects, selection.objectIds, manualTargetId, animatableTargets]);

  const isArmature = targetObj?.kind === 'armature' && Boolean(targetObj.armature);
  const bones = useMemo(() => targetObj?.armature?.bones ?? [], [targetObj]);

  // Build hierarchical rows aligned 1:1 between Left Bone/Channel Tree and Right Timeline
  const rows = useMemo<AnimRow[]>(() => {
    if (!project || !targetObj || !action) return [];
    const list: AnimRow[] = [];
    const q = boneFilter.trim().toLowerCase();

    const findTrack = (tId: string, path: string) =>
      action.tracks.find((t) => t.targetId === tId && t.path === path);

    list.push({
      id: `root:${targetObj.id}`,
      kind: 'root',
      label: targetObj.name,
      depth: 0,
      targetId: targetObj.id,
      path: '__root__',
    });

    if (isArmature && bones.length) {
      // Root armature transform channels (so user can also move/rotate/scale whole character!)
      for (const ch of ['position', 'rotation'] as const) {
        if (q && !channelLabel(ch).toLowerCase().includes(q)) continue;
        list.push({
          id: `ch:${targetObj.id}:${ch}`,
          kind: 'channel',
          label: `Raiz · ${channelLabel(ch)}`,
          depth: 1,
          targetId: targetObj.id,
          path: ch,
          track: findTrack(targetObj.id, ch),
        });
      }

      const byParent = new Map<string | null, BoneData[]>();
      const validIds = new Set(bones.map((b) => b.id));
      for (const b of bones) {
        const pid = b.parentId && validIds.has(b.parentId) ? b.parentId : null;
        const arr = byParent.get(pid) ?? [];
        arr.push(b);
        byParent.set(pid, arr);
      }

      const visit = (parentId: string | null, depth: number) => {
        const children = byParent.get(parentId) ?? [];
        for (const b of children) {
          const kids = byParent.get(b.id) ?? [];
          const hasChildren = kids.length > 0;
          const isCollapsed = collapsedBones.has(b.id);
          const friendly = boneLabel(b.name);
          const trackPath = `bone.${b.id}.${boneChannel}`;
          const lowerName = b.name.toLowerCase();
          const inRegion =
            bodyRegion === 'all' ||
            (bodyRegion === 'head' && /head|neck|jaw|eye|cabeca|pescoco/.test(lowerName)) ||
            (bodyRegion === 'torso' && /hips|pelvis|spine|chest|torso|quadril|coluna|peito/.test(lowerName)) ||
            (bodyRegion === 'arms' && (/shoulder|clavicle|arm|elbow|forearm|ombro|braco|antebraco/.test(lowerName) && !/finger|thumb|index|middle|ring|pinky/.test(lowerName))) ||
            (bodyRegion === 'hands' && /hand|wrist|finger|thumb|index|middle|ring|pinky|mao|dedo|polegar/.test(lowerName)) ||
            (bodyRegion === 'legs' && /leg|thigh|calf|shin|knee|foot|toe|ankle|perna|coxa|joelho|pe/.test(lowerName));
          const matches = inRegion && (!q || friendly.toLowerCase().includes(q) || lowerName.includes(q));
          if (matches) {
            list.push({
              id: `bone:${b.id}`,
              kind: 'bone',
              label: friendly,
              depth,
              targetId: targetObj.id,
              path: trackPath,
              boneId: b.id,
              hasChildren,
              isCollapsed,
              track: findTrack(targetObj.id, trackPath),
            });
          }
          if (hasChildren && (!isCollapsed || q)) {
            visit(b.id, depth + 1);
          }
        }
      };
      visit(null, 1);
    } else {
      // Multi-part 3D model or single object channels
      const subtree = getModelSubtree(project.objects, targetObj.id);
      for (const part of subtree) {
        const partDepth = part.id === targetObj.id ? 1 : 2;
        const partMatches = !q || part.name.toLowerCase().includes(q);
        for (const ch of ['position', 'rotation', 'scale'] as const) {
          const lbl = subtree.length > 1 ? `${part.name} · ${channelLabel(ch)}` : channelLabel(ch);
          if (q && !partMatches && !lbl.toLowerCase().includes(q)) continue;
          list.push({
            id: `ch:${part.id}:${ch}`,
            kind: 'channel',
            label: lbl,
            depth: partDepth,
            targetId: part.id,
            path: ch,
            track: findTrack(part.id, ch),
          });
        }
      }
    }

    return list;
  }, [project, targetObj, action, isArmature, bones, boneFilter, bodyRegion, boneChannel, collapsedBones, revision]);

  // Active bone or part for live Pose controls
  const activeBone = useMemo(() => {
    if (!isArmature || !bones.length) return null;
    if (selection.boneId) {
      const b = bones.find((x) => x.id === selection.boneId);
      if (b) return b;
    }
    return bones.find((b) => b.name === 'hips') ?? bones[0] ?? null;
  }, [isArmature, bones, selection.boneId]);

  const activePart = useMemo(() => {
    if (!project || !targetObj) return null;
    if (activePartId) {
      const found = project.objects.find((o) => o.id === activePartId);
      if (found) return found;
    }
    const firstSelected = selection.objectIds
      .map((id) => project.objects.find((o) => o.id === id))
      .find((o) => o && (o.id === targetObj.id || o.parentId));
    return firstSelected ?? targetObj;
  }, [project, targetObj, activePartId, selection.objectIds]);

  const ticks = useMemo(() => {
    const step = ppf >= 18 ? 5 : ppf >= 10 ? 10 : ppf >= 6 ? 20 : ppf >= 3 ? 30 : 60;
    const out: number[] = [];
    for (let f = Math.ceil(start / step) * step; f <= end; f += step) out.push(f);
    return out;
  }, [ppf, start, end]);

  // Live evaluated pose for selected bone (track value if track exists at current frame, else static armature.pose)
  const currentBoneRad: Vec3 = useMemo(() => {
    if (!targetObj?.armature || !activeBone || !action) return [0, 0, 0];
    const trk = action.tracks.find((t) => t.targetId === targetObj.id && t.path === `bone.${activeBone.id}.rotation`);
    if (trk && trk.keys.length) {
      const v = evaluateTrack(trk, frame);
      if (v && v.length >= 3) return [v[0], v[1], v[2]];
    }
    return targetObj.armature.pose[activeBone.id] ?? [0, 0, 0];
  }, [targetObj, activeBone, action, frame, revision]);

  const currentBonePos: Vec3 = useMemo(() => {
    if (!targetObj?.armature || !activeBone || !action) return [0, 0, 0];
    const trk = action.tracks.find((t) => t.targetId === targetObj.id && t.path === `bone.${activeBone.id}.position`);
    if (trk && trk.keys.length) {
      const v = evaluateTrack(trk, frame);
      if (v && v.length >= 3) return [v[0], v[1], v[2]];
    }
    return targetObj.armature.posePos?.[activeBone.id] ?? [0, 0, 0];
  }, [targetObj, activeBone, action, frame, revision]);

  const currentBoneScale: Vec3 = useMemo(() => {
    if (!targetObj?.armature || !activeBone || !action) return [1, 1, 1];
    const trk = action.tracks.find((t) => t.targetId === targetObj.id && t.path === `bone.${activeBone.id}.scale`);
    if (trk && trk.keys.length) {
      const v = evaluateTrack(trk, frame);
      if (v && v.length >= 3) return [v[0], v[1], v[2]];
    }
    return targetObj.armature.poseScale?.[activeBone.id] ?? [1, 1, 1];
  }, [targetObj, activeBone, action, frame, revision]);

  // Live evaluated transform channel for non-bone or root transform
  const currentChannelVec: Vec3 = useMemo(() => {
    if (!activePart || !action) return activeChannel === 'scale' ? [1, 1, 1] : [0, 0, 0];
    const trk = action.tracks.find((t) => t.targetId === activePart.id && t.path === activeChannel);
    if (trk && trk.keys.length) {
      const v = evaluateTrack(trk, frame);
      if (v && v.length >= 3) return [v[0], v[1], v[2]];
    }
    return activePart.transform[activeChannel];
  }, [activePart, action, activeChannel, frame, revision]);

  // Sync vertical scroll between left bone hierarchy and right keyframe timeline
  const syncScroll = (source: 'tree' | 'track') => {
    if (scrollSyncLock.current && scrollSyncLock.current !== source) return;
    scrollSyncLock.current = source;
    const from = source === 'tree' ? treeBodyRef.current : trackBodyRef.current;
    const to = source === 'tree' ? trackBodyRef.current : treeBodyRef.current;
    if (from && to) to.scrollTop = from.scrollTop;
    requestAnimationFrame(() => { scrollSyncLock.current = null; });
  };

  if (!project || !action) return null;

  const setFrameFromEvent = (clientX: number, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const f = start + (clientX - rect.left) / ppf;
    clock.setFrame(Math.round(f));
  };

  const toggleKeySelection = (trackId: string, keyId: string, additive: boolean) => {
    const code = `${trackId}:${keyId}`;
    setSelectedKeys((prev) => {
      const next = new Set(additive ? prev : []);
      if (additive && next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const updateBoneDeg = (axis: 0 | 1 | 2, degVal: number) => {
    if (!targetObj || !activeBone) return;
    if (boneChannel === 'position') {
      const nextPos: Vec3 = [...currentBonePos] as Vec3;
      nextPos[axis] = degVal;
      setBonePosePos(targetObj.id, activeBone.id, nextPos, true);
    } else if (boneChannel === 'scale') {
      const nextScale: Vec3 = [...currentBoneScale] as Vec3;
      nextScale[axis] = Math.max(0.05, degVal);
      setBonePoseScale(targetObj.id, activeBone.id, nextScale, true);
    } else {
      const nextRad: Vec3 = [...currentBoneRad] as Vec3;
      nextRad[axis] = degVal * DEG_TO_RAD;
      // Update bone pose and stamp keyframe at current frame when autoKey is enabled OR track already exists
      setBonePose(targetObj.id, activeBone.id, nextRad, true);
    }
  };

  const updatePartChannelValue = (axis: 0 | 1 | 2, val: number) => {
    if (!activePart) return;
    const next: Vec3 = [...currentChannelVec] as Vec3;
    next[axis] = activeChannel === 'rotation' ? val * DEG_TO_RAD : val;
    const nextT = { ...activePart.transform, [activeChannel]: next };
    setTransform(activePart.id, nextT, true);
    if (!autoKey && action.tracks.some((t) => t.targetId === activePart.id && t.path === activeChannel)) {
      mutate('Atualizar keyframe do canal', (p) => {
        const a = activeAction(p);
        if (a) setKeyframe(a, activePart.id, activeChannel, curFrame, next);
      }, true);
    }
  };

  const handleInsertKey = () => {
    if (isArmature && targetObj && activeBone) {
      mutate('Inserir keyframe de osso', (p) => {
        const a = activeAction(p);
        const arm = p.objects.find((o) => o.id === targetObj.id);
        if (!a || !arm?.armature) return;
        if (boneChannel === 'position') {
          if (!arm.armature.posePos) arm.armature.posePos = {};
          arm.armature.posePos[activeBone.id] = currentBonePos;
          setKeyframe(a, targetObj.id, `bone.${activeBone.id}.position`, curFrame, currentBonePos);
        } else if (boneChannel === 'scale') {
          if (!arm.armature.poseScale) arm.armature.poseScale = {};
          arm.armature.poseScale[activeBone.id] = currentBoneScale;
          setKeyframe(a, targetObj.id, `bone.${activeBone.id}.scale`, curFrame, currentBoneScale);
        } else {
          arm.armature.pose[activeBone.id] = currentBoneRad;
          setKeyframe(a, targetObj.id, `bone.${activeBone.id}.rotation`, curFrame, currentBoneRad);
        }
      });
    } else if (activePart) {
      keyframeObject(activePart.id, ['position', 'rotation', 'scale']);
    }
  };

  const handleInsertKeyAtRow = (row: AnimRow, targetFrame: number) => {
    if (row.kind === 'bone' && row.boneId) {
      const arm = targetObj?.armature;
      if (!targetObj || !arm) return;
      const val = row.track?.keys.length
        ? (evaluateTrack(row.track, targetFrame) as Vec3 ?? arm.pose[row.boneId] ?? [0, 0, 0])
        : (arm.pose[row.boneId] ?? [0, 0, 0]);
      mutate('Inserir keyframe de osso', (p) => {
        const a = activeAction(p);
        if (a) setKeyframe(a, row.targetId, row.path, targetFrame, val);
      });
      setBone(row.boneId);
      return;
    }
    if (row.kind === 'channel') {
      const obj = project.objects.find((o) => o.id === row.targetId);
      if (!obj) return;
      const ch = row.path as 'position' | 'rotation' | 'scale';
      const val = row.track?.keys.length
        ? (evaluateTrack(row.track, targetFrame) as Vec3 ?? obj.transform[ch])
        : obj.transform[ch];
      mutate('Inserir keyframe de canal', (p) => {
        const a = activeAction(p);
        if (a) setKeyframe(a, row.targetId, row.path, targetFrame, val);
      });
    }
  };

  const handleCopyPose = () => {
    if (!targetObj?.armature) return;
    const poseSnapshot: PoseMap = {};
    for (const b of targetObj.armature.bones) {
      const trk = action.tracks.find((t) => t.targetId === targetObj.id && t.path === `bone.${b.id}.rotation`);
      if (trk && trk.keys.length) {
        const v = evaluateTrack(trk, frame);
        poseSnapshot[b.id] = v ? [v[0], v[1], v[2]] : [0, 0, 0];
      } else {
        poseSnapshot[b.id] = targetObj.armature.pose[b.id] ?? [0, 0, 0];
      }
    }
    setCopiedPose(poseSnapshot);
  };

  const handlePastePose = () => {
    if (!targetObj || !copiedPose) return;
    applyFullBonePose(targetObj.id, copiedPose, 'Colar pose');
  };

  const handleMirrorPose = () => {
    if (!targetObj?.armature) return;
    const byName = new Map(bones.map((b) => [b.name, b]));
    const mirrored: PoseMap = {};
    for (const b of bones) {
      const trk = action.tracks.find((t) => t.targetId === targetObj.id && t.path === `bone.${b.id}.rotation`);
      const cur: Vec3 = trk?.keys.length
        ? ((evaluateTrack(trk, frame) as Vec3) ?? [0, 0, 0])
        : (targetObj.armature.pose[b.id] ?? [0, 0, 0]);
      const oppName = mirrorBoneName(b.name);
      if (oppName && byName.has(oppName)) {
        const opp = byName.get(oppName)!;
        const oppTrk = action.tracks.find((t) => t.targetId === targetObj.id && t.path === `bone.${opp.id}.rotation`);
        const oppVal: Vec3 = oppTrk?.keys.length
          ? ((evaluateTrack(oppTrk, frame) as Vec3) ?? [0, 0, 0])
          : (targetObj.armature.pose[opp.id] ?? [0, 0, 0]);
        mirrored[b.id] = [oppVal[0], -oppVal[1], -oppVal[2]];
      } else {
        mirrored[b.id] = [cur[0], -cur[1], -cur[2]];
      }
    }
    applyFullBonePose(targetObj.id, mirrored, 'Espelhar pose L↔R');
  };

  const handleCopySelectedKeys = () => {
    if (!selectedKeys.size) return;
    const items: CopiedKey[] = [];
    let minFrame = Infinity;
    for (const code of selectedKeys) {
      const [trackId, keyId] = code.split(':');
      const trk = action.tracks.find((t) => t.id === trackId);
      const key = trk?.keys.find((k) => k.id === keyId);
      if (!trk || !key) continue;
      minFrame = Math.min(minFrame, key.frame);
      items.push({
        targetId: trk.targetId,
        path: trk.path,
        offset: key.frame,
        value: [...key.value],
        interp: key.interp,
      });
    }
    if (!items.length) return;
    for (const item of items) item.offset -= minFrame;
    setCopiedKeys(items);
  };

  const handlePasteKeys = () => {
    if (!copiedKeys?.length) return;
    mutate('Colar keyframes', (p) => {
      const a = activeAction(p);
      if (!a) return;
      for (const item of copiedKeys) {
        setKeyframe(a, item.targetId, item.path, curFrame + item.offset, item.value, item.interp);
      }
    });
  };

  const handleDeleteSelectedKeys = () => {
    if (!selectedKeys.size) return;
    for (const code of selectedKeys) {
      const [trackId, keyId] = code.split(':');
      deleteKeyframe(trackId, keyId);
    }
    setSelectedKeys(new Set());
  };

  const selectedTrackIds = useMemo(() => {
    const ids = new Set<string>();
    for (const code of selectedKeys) ids.add(code.split(':')[0]);
    if (!ids.size && targetObj && activeBone) {
      const t = action.tracks.find((x) => x.targetId === targetObj.id && x.path === `bone.${activeBone.id}.rotation`);
      if (t) ids.add(t.id);
    }
    return [...ids];
  }, [selectedKeys, targetObj, activeBone, action.tracks]);

  const currentInterp: Interpolation | '' = useMemo(() => {
    if (selectedKeys.size) {
      const first = [...selectedKeys][0].split(':');
      const k = action.tracks.find((t) => t.id === first[0])?.keys.find((x) => x.id === first[1]);
      if (k) return k.interp;
    }
    if (selectedTrackIds.length) {
      const trk = action.tracks.find((t) => t.id === selectedTrackIds[0]);
      if (trk?.keys.length) return trk.keys[0].interp;
    }
    return '';
  }, [selectedKeys, selectedTrackIds, action.tracks]);

  const summaryFrames = useMemo(() => {
    if (!targetObj) return [];
    const targetIds = new Set(rows.filter((r) => r.kind !== 'root').map((r) => r.targetId));
    const map = new Map<number, Keyframe[]>();
    for (const trk of action.tracks) {
      if (!targetIds.has(trk.targetId)) continue;
      for (const k of trk.keys) {
        const arr = map.get(k.frame) ?? [];
        arr.push(k);
        map.set(k.frame, arr);
      }
    }
    return [...map.entries()].map(([f, keys]) => ({ frame: f, count: keys.length }));
  }, [targetObj, rows, action.tracks]);

  const commitRename = () => {
    if (clipNameDraft.trim()) renameAction(action.id, clipNameDraft.trim());
    setRenamingClip(false);
  };

  const rigActions = useMemo(() => {
    if (!project) return [];
    if (!targetObj) return project.actions;
    const info = resolveModelAnimationInfo(project, [targetObj.id]);
    return info.clips.length > 0 ? info.clips : project.actions;
  }, [project, targetObj]);

  const charCfg = targetObj?.character;
  const currentClipSlot = useMemo(() => {
    if (!charCfg) return '';
    if (charCfg.idleActionId === action.id) return 'idle';
    if (charCfg.walkActionId === action.id) return 'walk';
    if (charCfg.runActionId === action.id) return 'run';
    if (charCfg.jumpActionId === action.id) return 'jump';
    return '';
  }, [charCfg, action.id]);

  const assignClipToCharacterSlot = (slot: string) => {
    if (!targetObj || !slot) return;
    if (slot === 'idle') setObjectCharacter(targetObj.id, { enabled: true, autoAnimate: true, idleActionId: action.id }, false);
    else if (slot === 'walk') setObjectCharacter(targetObj.id, { enabled: true, autoAnimate: true, walkActionId: action.id }, false);
    else if (slot === 'run') setObjectCharacter(targetObj.id, { enabled: true, autoAnimate: true, runActionId: action.id }, false);
    else if (slot === 'jump') setObjectCharacter(targetObj.id, { enabled: true, autoAnimate: true, jumpActionId: action.id }, false);
  };

  const programClipInPs = () => {
    if (!targetObj) return;
    const clipName = action.name.replace(/"/g, '\\"');
    const idleName = (project?.actions.find((a) => a.id === charCfg?.idleActionId)?.name ?? action.name).replace(/"/g, '\\"');
    const walkName = (project?.actions.find((a) => a.id === charCfg?.walkActionId)?.name ?? action.name).replace(/"/g, '\\"');
    const jumpName = (project?.actions.find((a) => a.id === charCfg?.jumpActionId)?.name ?? action.name).replace(/"/g, '\\"');
    const source = `// Controlador de Animações (${targetObj.name})
let currentAnim: string = ""

fn playState(name: string, speed: number, loop: bool) {
  if currentAnim == name { return }
  currentAnim = name
  Animation.Play(name, speed, loop)
}

fn Start() {
  playState("${clipName}", ${playbackSpeed}, ${loop ? 'true' : 'false'})
}

fn Update(dt: number) {
  let move = Input.GetVector("move_left", "move_right", "move_backward", "move_forward")
  let moving = Math.abs(move.x) > 0.1 or Math.abs(move.y) > 0.1
  if Input.IsActionPressed("jump") {
    playState("${jumpName}", 1.0, false)
  } elif moving and Input.IsActionPressed("sprint") {
    playState("${walkName}", 1.45, true)
  } elif moving {
    playState("${walkName}", 1.0, true)
  } else {
    playState("${idleName}", 1.0, true)
  }
}
`;
    const scriptId = addPsScript(
      { kind: 'object', objectId: targetObj.id },
      { name: `AnimController_${action.name.replace(/[^\w]+/g, '') || 'Rig'}.ps`, runContext: 'client', source },
    );
    if (scriptId) {
      openPsEditor({ kind: 'object', objectId: targetObj.id, scriptId });
    }
  };

  const openClipBlueprint = () => {
    if (!targetObj) return;
    if (!targetObj.blueprint) attachBlueprintToObject(targetObj.id);
    openBlueprintEditor({ kind: 'object', objectId: targetObj.id });
  };

  return (
    <div className="animed-root">
      {/* Top Toolbar: Roblox Studio Animation Editor style */}
      <div className="animed-toolbar">
        {/* Target Character / Model */}
        <div className="animed-group">
          <span className="animed-tag">
            {isArmature ? <PrismIcons.PersonRig size={11} /> : <PrismIcons.Cube size={11} />}
            <span>Alvo</span>
          </span>
          <SelectField
            size="sm"
            style={{ width: 138 }}
            value={targetObj?.id ?? ''}
            onChange={(v) => {
              setManualTargetId(v);
              setActivePartId(v);
              setSelection([v]);
            }}
            options={
              animatableTargets.length
                ? animatableTargets.map((o) => ({
                    value: o.id,
                    label: `${o.kind === 'armature' ? '[Rig] ' : ''}${o.name}`,
                  }))
                : [{ value: '', label: 'Sem objetos' }]
            }
          />
          {!isArmature && (
            <button
              type="button"
              className="btn small"
              title="Adicionar esqueleto humanoide (Armature) para animação de ossos"
              onClick={() => addArmature()}
            >
              <PrismIcons.Plus size={11} /> Rig
            </button>
          )}
        </div>

        <span className="animed-sep" />

        {/* Animation Clip Management */}
        <div className="animed-group">
          {renamingClip ? (
            <form
              className="row"
              style={{ gap: 3 }}
              onSubmit={(e) => { e.preventDefault(); commitRename(); }}
            >
              <input
                className="input"
                style={{ width: 120, height: 24, fontSize: 11 }}
                autoFocus
                value={clipNameDraft}
                onChange={(e) => setClipNameDraft(e.target.value)}
                onBlur={commitRename}
              />
              <button type="submit" className="btn small icon" title="Confirmar nome"><PrismIcons.Check size={11} /></button>
            </form>
          ) : (
            <>
              <SelectField
                size="sm"
                style={{ width: 136 }}
                value={action.id}
                onChange={(v) => setActiveAction(v)}
                options={project.actions.map((a) => ({ value: a.id, label: a.name }))}
              />
              <button
                type="button"
                className="btn small icon"
                title="Renomear animação"
                onClick={() => { setClipNameDraft(action.name); setRenamingClip(true); }}
              >
                <PrismIcons.Pencil size={11} />
              </button>
            </>
          )}
          <button type="button" className="btn small icon" title="Nova animação" onClick={addAction}>
            <PrismIcons.Plus size={12} />
          </button>
          <button type="button" className="btn small icon" title="Duplicar animação" onClick={duplicateAction}>
            <PrismIcons.Copy size={11} />
          </button>
          {project.actions.length > 1 && (
            <button type="button" className="btn small icon" title="Excluir animação" onClick={() => deleteAction(action.id)}>
              <PrismIcons.Trash size={11} />
            </button>
          )}
        </div>

        <span className="animed-sep" />

        {/* Live Preview Transport */}
        <div className="animed-group">
          <button type="button" className="iconbtn" title="Ir ao início" onClick={() => clock.setFrame(start)}>
            <PrismIcons.SkipBack size={12} />
          </button>
          <button
            type="button"
            className={`iconbtn transport-play${playing ? ' active' : ''}`}
            title={playing ? 'Pausar pré-visualização' : 'Reproduzir animação em tempo real'}
            onClick={() => clock.toggle()}
          >
            {playing ? <PrismIcons.Pause size={12} fill="currentColor" /> : <PrismIcons.Play size={12} fill="currentColor" />}
          </button>
          <button type="button" className="iconbtn" title="Parar e voltar ao início" onClick={() => clock.reset()}>
            <PrismIcons.Square size={10} fill="currentColor" />
          </button>
          <button
            type="button"
            className={`iconbtn${loop ? ' active' : ''}`}
            title="Loop contínuo"
            onClick={() => setLoop(!loop)}
          >
            <PrismIcons.Refresh size={12} />
          </button>
          <span className="animed-clock mono">
            f{curFrame} · {formatTime(curFrame, fps)}
          </span>
        </div>

        <span className="animed-sep" />

        {/* Frame Range & FPS */}
        <div className="animed-group">
          <input
            className="num"
            style={{ width: 42, height: 22 }}
            type="number"
            value={start}
            title="Quadro inicial"
            onChange={(e) => setActionRange(action.id, Number(e.target.value), end)}
          />
          <span className="dim">→</span>
          <input
            className="num"
            style={{ width: 46, height: 22 }}
            type="number"
            value={end}
            title="Quadro final"
            onChange={(e) => setActionRange(action.id, start, Number(e.target.value))}
          />
          <label className="row" style={{ gap: 3, fontSize: 10, color: 'var(--muted)' }} title="Quadros por segundo (FPS)">
            <span>FPS</span>
            <input
              className="num"
              style={{ width: 38, height: 22 }}
              type="number"
              min={1}
              max={120}
              value={project.render.fps}
              onChange={(e) => updateRender({ fps: Math.max(1, Math.min(120, Math.round(Number(e.target.value) || 30))) }, true)}
            />
          </label>
          <button
            type="button"
            className={`btn small${autoKey ? ' primary' : ''}`}
            title="Gravar keyframes automaticamente ao mover ou rotacionar ossos"
            onClick={() => setAutoKey(!autoKey)}
          >
            Auto-Key
          </button>
        </div>

        <span style={{ flex: 1 }} />

        {/* Keyframe & Zoom Controls */}
        <div className="animed-group">
          <button
            type="button"
            className="btn small primary"
            disabled={!targetObj}
            title="Inserir keyframe para o osso ou objeto selecionado (K)"
            onClick={handleInsertKey}
          >
            <PrismIcons.Key size={11} /> + Key
          </button>
          {isArmature && targetObj && (
            <button
              type="button"
              className="btn small"
              title="Gravar keyframe de todos os ossos neste frame"
              onClick={() => keyframeAllBones(targetObj.id)}
            >
              <PrismIcons.Diamond size={10} /> Pose Completa
            </button>
          )}
          {selectedKeys.size > 0 && (
            <>
              <button type="button" className="btn small icon" title="Copiar keyframes selecionados" onClick={handleCopySelectedKeys}>
                <PrismIcons.Copy size={11} />
              </button>
              <button type="button" className="btn small icon" title="Excluir keyframes selecionados" onClick={handleDeleteSelectedKeys}>
                <PrismIcons.Trash size={11} />
              </button>
            </>
          )}
          {copiedKeys && copiedKeys.length > 0 && (
            <button type="button" className="btn small" title="Colar keyframes no playhead atual" onClick={handlePasteKeys}>
              <PrismIcons.Copy size={11} /> Colar ({copiedKeys.length})
            </button>
          )}
          <button
            type="button"
            className="iconbtn"
            title="Diminuir zoom"
            onClick={() => setPpf((z) => Math.max(2, Number((z - 2).toFixed(1))))}
          >
            <PrismIcons.ZoomOut size={12} />
          </button>
          <button
            type="button"
            className="iconbtn"
            title="Aumentar zoom"
            onClick={() => setPpf((z) => Math.min(36, Number((z + 2).toFixed(1))))}
          >
            <PrismIcons.ZoomIn size={12} />
          </button>
        </div>
      </div>

      {/* Detected Skeleton & Clips Bar */}
      {targetObj && (
        <div className="animed-clips-strip">
          <div className="animed-clips-meta">
            <span className="animed-rig-badge" title="Esqueleto / Hierarquia detectada">
              <PrismIcons.PersonRig size={11} />
              <span>{isArmature ? `${bones.length} ossos` : 'Objeto'}</span>
            </span>
            <span className="animed-clips-count">
              {rigActions.length} {rigActions.length === 1 ? 'animação' : 'animações'}
            </span>
          </div>

          <div className="animed-clips-list" role="tablist" aria-label="Animações detectadas no modelo">
            {rigActions.map((clip) => {
              const isCur = clip.id === action.id;
              const frames = Math.max(1, (clip.frameEnd ?? 120) - (clip.frameStart ?? 0));
              return (
                <button
                  key={clip.id}
                  type="button"
                  role="tab"
                  aria-selected={isCur}
                  className={`animed-clip-tab${isCur ? ' active' : ''}`}
                  title={clip.extractedFromActionId ? 'Cópia extraída para edição (original preservada)' : 'Animação original do modelo'}
                  onClick={() => {
                    setActiveAction(clip.id);
                    clock.setFrame(clip.frameStart ?? 0);
                  }}
                >
                  <span className="animed-clip-name">{clip.name}</span>
                  {clip.extractedFromActionId && <span className="animed-clip-badge">ED</span>}
                  <span className="animed-clip-dur">{frames}f</span>
                </button>
              );
            })}
          </div>

          <div className="animed-clips-actions">
            <SelectField
              size="sm"
              style={{ width: 64, height: 22 }}
              value={String(playbackSpeed)}
              title="Velocidade de reprodução"
              onChange={(v) => setPlaybackSpeed(Number(v) || 1)}
              options={[
                { value: '0.25', label: '0.25×' },
                { value: '0.5', label: '0.5×' },
                { value: '1', label: '1×' },
                { value: '1.5', label: '1.5×' },
                { value: '2', label: '2×' },
              ]}
            />
            <SelectField
              size="sm"
              style={{ width: 122, height: 22 }}
              value={currentClipSlot}
              placeholder="Vincular Estado…"
              title="Vincular este clipe a um estado automático de movimento do personagem"
              onChange={assignClipToCharacterSlot}
              options={[
                { value: 'idle', label: 'Estado: Parado (Idle)' },
                { value: 'walk', label: 'Estado: Andando (Walk)' },
                { value: 'run', label: 'Estado: Correndo (Run)' },
                { value: 'jump', label: 'Estado: Pulo (Jump)' },
              ]}
            />
            <button
              type="button"
              className="btn small"
              title="Gerar e editar script PRISM Script (.ps) controlador para esta animação"
              onClick={programClipInPs}
            >
              <PrismIcons.Terminal size={11} /> PS
            </button>
            <button
              type="button"
              className="btn small"
              title="Programar transição visual em Blueprint"
              onClick={openClipBlueprint}
            >
              <PrismIcons.NodesRight size={11} /> Blueprint
            </button>
            <button
              type="button"
              className="btn small ghost"
              title="Abrir mapeamento de teclas, mouse e controle (Input Map)"
              onClick={() => void import('../../settings/settingsStore').then(({ useSettings }) => useSettings.getState().openToTab('inputMap'))}
            >
              <PrismIcons.Compass size={11} /> Controles
            </button>
          </div>
        </div>
      )}

      {/* Mecanim Workspace Switcher when editing an Armature */}
      {isArmature && targetObj?.armature && (
        <div className="mecanim-tabs" role="tablist" aria-label="Módulos Mecanim">
          <button
            type="button"
            className={`mecanim-tab-btn${mecanimTab === 'timeline' ? ' active' : ''}`}
            onClick={() => setMecanimTab('timeline')}
          >
            <PrismIcons.Filmstrip size={12} /> Timeline &amp; Ossos
          </button>
          <button
            type="button"
            className={`mecanim-tab-btn${mecanimTab === 'avatar' ? ' active' : ''}`}
            onClick={() => setMecanimTab('avatar')}
          >
            <PrismIcons.PersonRig size={12} /> Avatar Humanoid &amp; Retarget
          </button>
          <button
            type="button"
            className={`mecanim-tab-btn${mecanimTab === 'rigging' ? ' active' : ''}`}
            onClick={() => setMecanimTab('rigging')}
          >
            <PrismIcons.Target size={12} /> Animation Rigging &amp; IK
          </button>
          <button
            type="button"
            className={`mecanim-tab-btn${mecanimTab === 'animator' ? ' active' : ''}`}
            onClick={() => setMecanimTab('animator')}
          >
            <PrismIcons.NodesRight size={12} /> Animator (FSM &amp; Blend Trees)
          </button>
        </div>
      )}

      {/* Main Split Workspace or Mecanim Sub-Workspaces */}
      {!targetObj ? (
        <div className="animed-empty">
          <PrismIcons.PersonRig size={22} style={{ color: 'var(--accent)' }} />
          <div>
            <b>{is2d ? 'Nenhum sprite ou objeto 2D na cena' : 'Nenhum modelo 3D ou personagem na cena'}</b>
            <p className="muted" style={{ margin: '4px 0 10px' }}>
              {is2d
                ? 'Adicione uma imagem/sprite 2D, câmera ou nó na Hierarquia para animar posição, rotação e escala.'
                : 'Adicione um personagem humanoide (Rig), importe um modelo 3D ou crie uma malha para animar com ossos e keyframes.'}
            </p>
            {!is2d && (
              <button type="button" className="btn primary small" onClick={() => addArmature()}>
                <PrismIcons.Plus size={12} /> Adicionar Personagem com Ossos
              </button>
            )}
          </div>
        </div>
      ) : isArmature && targetObj.armature && mecanimTab === 'avatar' ? (
        <MecanimAvatarTab
          targetObj={targetObj}
          armature={targetObj.armature}
          actions={project.actions}
          sceneObjects={project.objects}
        />
      ) : isArmature && targetObj.armature && mecanimTab === 'rigging' ? (
        <MecanimRiggingTab
          targetObj={targetObj}
          armature={targetObj.armature}
          sceneObjects={project.objects}
        />
      ) : isArmature && targetObj.armature && mecanimTab === 'animator' ? (
        <MecanimAnimatorTab
          targetObj={targetObj}
          armature={targetObj.armature}
          actions={project.actions}
        />
      ) : (
        <div className="animed-split">
          {/* Left Column: Bone / Model Part Explorer + Live Pose & Easing Controls */}
          <div className="animed-left">
            <div className="animed-left-head">
              <PrismIcons.Search size={11} style={{ color: 'var(--dim)', flex: 'none' }} />
              <input
                className="animed-search"
                placeholder={isArmature ? 'Filtrar ossos…' : 'Filtrar canais / partes…'}
                value={boneFilter}
                onChange={(e) => setBoneFilter(e.target.value)}
              />
              {isArmature && targetObj && (
                <div className="row" style={{ gap: 2, flex: 'none' }}>
                  <button type="button" className="iconbtn" title="Copiar pose atual" onClick={handleCopyPose}>
                    <PrismIcons.Copy size={11} />
                  </button>
                  <button type="button" className="iconbtn" title="Colar pose copiada" disabled={!copiedPose} onClick={handlePastePose}>
                    <PrismIcons.Copy size={11} />
                  </button>
                  <button type="button" className="iconbtn" title="Espelhar pose Esquerda ↔ Direita" onClick={handleMirrorPose}>
                    <PrismIcons.FlipHorizontal size={11} />
                  </button>
                  <button type="button" className="iconbtn" title="Redefinir todos os ossos (T-Pose)" onClick={() => resetPose(targetObj.id)}>
                    <PrismIcons.Undo size={11} />
                  </button>
                </div>
              )}
            </div>

            {isArmature && (
              <div className="mecanim-pill-bar" style={{ padding: '4px 6px', borderBottom: '1px solid var(--line)' }}>
                {([
                  ['all', 'Todos'],
                  ['head', 'Cabeça'],
                  ['torso', 'Tronco'],
                  ['arms', 'Braços'],
                  ['hands', 'Mãos/Dedos'],
                  ['legs', 'Pernas'],
                ] as const).map(([id, lbl]) => (
                  <button
                    key={id}
                    type="button"
                    className={`animed-mini-pill${bodyRegion === id ? ' active' : ''}`}
                    onClick={() => setBodyRegion(id)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}

            <div
              className="animed-tree-body"
              ref={treeBodyRef}
              onScroll={() => syncScroll('tree')}
            >
              {rows.map((r) => {
                const isSelected =
                  (r.kind === 'bone' && r.boneId === activeBone?.id) ||
                  (r.kind === 'channel' && !isArmature && r.targetId === activePart?.id && r.path === activeChannel) ||
                  (r.kind === 'root' && selection.objectIds.includes(r.targetId) && !activeBone);
                const hasKeyNow = r.kind === 'root'
                  ? summaryFrames.some((sf) => sf.frame === curFrame)
                  : Boolean(r.track?.keys.some((k) => k.frame === curFrame));
                return (
                  <div
                    key={r.id}
                    className={`animed-tree-row${isSelected ? ' selected' : ''}${r.kind === 'root' ? ' is-root' : ''}`}
                    style={{ height: ROW_H, paddingLeft: 8 + r.depth * 11 }}
                    onClick={() => {
                      if (r.kind === 'bone' && r.boneId) {
                        setSelection([r.targetId]);
                        setBone(r.boneId);
                      } else if (r.kind === 'channel') {
                        setActivePartId(r.targetId);
                        setSelection([r.targetId]);
                        setBone(null);
                        if (r.path === 'position' || r.path === 'rotation' || r.path === 'scale') {
                          setActiveChannel(r.path);
                        }
                      } else {
                        setSelection([r.targetId]);
                      }
                    }}
                  >
                    {r.kind === 'bone' && r.hasChildren ? (
                      <button
                        type="button"
                        className="animed-chevron"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCollapsedBones((prev) => {
                            const next = new Set(prev);
                            if (next.has(r.boneId!)) next.delete(r.boneId!);
                            else next.add(r.boneId!);
                            return next;
                          });
                        }}
                      >
                        {r.isCollapsed ? <PrismIcons.ChevronRight size={10} /> : <PrismIcons.ChevronDown size={10} />}
                      </button>
                    ) : (
                      <span style={{ width: 12, flex: 'none' }} />
                    )}
                    {r.kind === 'bone' && <PrismIcons.PersonRig size={10} style={{ color: isSelected ? 'var(--accent-2)' : 'var(--muted)', flex: 'none' }} />}
                    {r.kind === 'root' && <PrismIcons.Cube size={10} style={{ color: 'var(--accent)', flex: 'none' }} />}
                    <span className="animed-tree-label">{r.label}</span>
                    {r.kind !== 'root' && (
                      <button
                        type="button"
                        className={`animed-row-keybtn${hasKeyNow ? ' active' : ''}`}
                        title={`Inserir/atualizar keyframe no frame ${curFrame}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleInsertKeyAtRow(r, curFrame);
                        }}
                      >
                        <PrismIcons.Diamond size={9} fill={hasKeyNow ? 'currentColor' : 'none'} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Compact Roblox/Mecanim-style Live Pose & Easing Inspector */}
            <div className="animed-pose-bar">
              <div className="animed-pose-head">
                <span className="animed-pose-target">
                  {isArmature && activeBone ? boneLabel(activeBone.name) : `${activePart?.name ?? targetObj.name}`}
                </span>
                <div className="row" style={{ gap: 2 }}>
                  {(['rotation', 'position', 'scale'] as const).map((ch) => {
                    const activeCh = isArmature && activeBone ? boneChannel === ch : activeChannel === ch;
                    return (
                      <button
                        key={ch}
                        type="button"
                        className={`animed-mini-pill${activeCh ? ' active' : ''}`}
                        onClick={() => {
                          if (isArmature && activeBone) setBoneChannel(ch);
                          else setActiveChannel(ch);
                        }}
                      >
                        {ch === 'position' ? 'Pos' : ch === 'rotation' ? 'Rot' : 'Esc'}
                      </button>
                    );
                  })}
                </div>
                {isArmature && activeBone && (
                  <button
                    type="button"
                    className="btn tiny"
                    style={{ height: 18, padding: '0 5px', fontSize: 9.5 }}
                    title="Zerar canal atual deste osso"
                    onClick={() => {
                      if (boneChannel === 'position') setBonePosePos(targetObj.id, activeBone.id, [0, 0, 0], false);
                      else if (boneChannel === 'scale') setBonePoseScale(targetObj.id, activeBone.id, [1, 1, 1], false);
                      else setBonePose(targetObj.id, activeBone.id, [0, 0, 0], false);
                    }}
                  >
                    Zerar
                  </button>
                )}
                <SelectField
                  size="sm"
                  style={{ width: 84, height: 20, fontSize: 9.5 }}
                  value={currentInterp}
                  placeholder="Curva"
                  title="Estilo de interpolação / easing das keyframes"
                  onChange={(v) => {
                    if (!v || !selectedTrackIds.length) return;
                    setTrackInterpolation(selectedTrackIds, v as Interpolation);
                  }}
                  options={[
                    { value: 'bezier', label: 'Suave' },
                    { value: 'linear', label: 'Linear' },
                    { value: 'constant', label: 'Passo' },
                  ]}
                />
              </div>

              <div className="animed-axes">
                {(['X', 'Y', 'Z'] as const).map((axisLabel, idx) => {
                  const ax = idx as 0 | 1 | 2;
                  const curMode = isArmature && activeBone ? boneChannel : activeChannel;
                  const isRot = curMode === 'rotation';
                  const displayVal = isRot
                    ? deg(isArmature && activeBone ? currentBoneRad[ax] : currentChannelVec[ax])
                    : Number((isArmature && activeBone
                        ? (curMode === 'position' ? currentBonePos[ax] : currentBoneScale[ax])
                        : currentChannelVec[ax]).toFixed(2));
                  const min = isRot ? -180 : curMode === 'scale' ? 0.05 : -10;
                  const max = isRot ? 180 : curMode === 'scale' ? 5 : 10;
                  const step = isRot ? 1 : 0.05;
                  return (
                    <div key={axisLabel} className={`animed-axis ax-${axisLabel.toLowerCase()}`}>
                      <span className="animed-axis-lbl">{axisLabel}</span>
                      <input
                        type="range"
                        min={min}
                        max={max}
                        step={step}
                        value={Math.max(min, Math.min(max, displayVal))}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (isArmature && activeBone) updateBoneDeg(ax, v);
                          else updatePartChannelValue(ax, v);
                        }}
                      />
                      <input
                        type="number"
                        className="num animed-axis-num"
                        step={step}
                        value={displayVal}
                        onChange={(e) => {
                          const v = Number(e.target.value) || 0;
                          if (isArmature && activeBone) updateBoneDeg(ax, v);
                          else updatePartChannelValue(ax, v);
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Column: Synchronized Keyframe Timeline */}
          <div
            className="animed-right"
            ref={trackBodyRef}
            onScroll={() => syncScroll('track')}
          >
            <div className="animed-grid" style={{ width: timelineWidth }}>
              {/* Sticky Frame Ruler */}
              <div
                className="animed-ruler"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setFrameFromEvent(e.clientX, e.currentTarget);
                }}
                onPointerMove={(e) => {
                  if (e.buttons & 1) setFrameFromEvent(e.clientX, e.currentTarget);
                }}
              >
                {ticks.map((f) => (
                  <div key={f} className="tl-tick" style={{ left: (f - start) * ppf }}>
                    <span>{f}</span>
                  </div>
                ))}
                <div className="tl-playhead-label" style={{ left: (frame - start) * ppf + 6 }}>
                  {curFrame}
                </div>
              </div>

              {/* Track Rows */}
              {rows.map((r) => {
                if (r.kind === 'root') {
                  return (
                    <div
                      key={r.id}
                      className="animed-track-row is-root"
                      style={{ height: ROW_H }}
                      onPointerDown={(e) => setFrameFromEvent(e.clientX, e.currentTarget)}
                    >
                      {summaryFrames.map((sf) => (
                        <div
                          key={sf.frame}
                          className="animed-key summary"
                          style={{ left: (sf.frame - start) * ppf }}
                          title={`Pose no frame ${sf.frame} (${sf.count} canais)`}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            clock.setFrame(sf.frame);
                          }}
                        />
                      ))}
                    </div>
                  );
                }

                const trk = r.track;
                return (
                  <div
                    key={r.id}
                    className="animed-track-row"
                    style={{ height: ROW_H }}
                    onPointerDown={(e) => setFrameFromEvent(e.clientX, e.currentTarget)}
                    onDoubleClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const f = Math.max(start, Math.min(end, Math.round(start + (e.clientX - rect.left) / ppf)));
                      clock.setFrame(f);
                      handleInsertKeyAtRow(r, f);
                    }}
                  >
                    {trk?.keys.map((k) => {
                      const code = `${trk.id}:${k.id}`;
                      const isSel = selectedKeys.has(code);
                      return (
                        <div
                          key={k.id}
                          className={`animed-key${isSel ? ' selected' : ''}`}
                          style={{
                            left: (k.frame - start) * ppf,
                            background: isSel ? '#ffffff' : INTERP_COLORS[k.interp],
                          }}
                          title={`${r.label} · frame ${k.frame} (${k.interp})`}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                            toggleKeySelection(trk.id, k.id, e.shiftKey);
                            clock.setFrame(k.frame);
                            const nextSel = new Set(e.shiftKey ? selectedKeys : []);
                            nextSel.add(code);
                            const items: Array<{ trackId: string; keyId: string; startFrame: number }> = [];
                            for (const c of nextSel) {
                              const [tId, kId] = c.split(':');
                              const foundK = action.tracks.find((x) => x.id === tId)?.keys.find((x) => x.id === kId);
                              if (foundK) items.push({ trackId: tId, keyId: kId, startFrame: foundK.frame });
                            }
                            dragKeyRef.current = {
                              anchorTrackId: trk.id,
                              anchorKeyId: k.id,
                              startX: e.clientX,
                              items,
                            };
                          }}
                          onPointerMove={(e) => {
                            const d = dragKeyRef.current;
                            if (!d || d.anchorTrackId !== trk.id || d.anchorKeyId !== k.id) return;
                            const df = Math.round((e.clientX - d.startX) / ppf);
                            for (const item of d.items) {
                              const nf = Math.max(start, Math.min(end, item.startFrame + df));
                              updateKeyframe(item.trackId, item.keyId, { frame: nf }, true);
                            }
                          }}
                          onPointerUp={() => { dragKeyRef.current = null; }}
                        />
                      );
                    })}
                  </div>
                );
              })}

              {/* Scrubber Playhead */}
              <div className="tl-playhead" style={{ left: (frame - start) * ppf }} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
