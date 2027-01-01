import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { Modal, SelectField, Toggle } from '../ui/controls';
import { useStudio } from '../../store/studioStore';
import { usePlayMode } from '../../store/playMode';
import { useSettings } from '../../settings/settingsStore';
import { getViewportRenderer } from '../../engine/render/bridge';
import {
  compilePrismScript,
  disassemblePrismScript,
  normalizePsSource,
  type PsDebugSnapshot,
} from '../../engine/prismscript/PrismScriptRuntime';
import {
  getContextualCompletions,
  tokenizePrismScriptSource,
  type PsCompletionItem,
  type PsToken,
} from '../../engine/prismscript/prismScriptLanguage';
import {
  collectFolders,
  createDiskFolder,
  deleteDiskEntry,
  fetchProjectTree,
  moveDiskEntry,
  renameDiskEntry,
  subscribeProjectFs,
  type OrviaFsEntry,
} from '../../storage/orviaFsClient';
import type { ID, PrismScriptAsset, PrismScriptRunContext } from '../../types';
import { usePlatformInput } from '../../lib/uiMode';

type ScriptTarget = { kind: 'object'; objectId: ID } | { kind: 'project' };
type OutputTab = 'output' | 'errors' | 'debug' | 'bytecode';
type ExplorerMode = 'files' | 'objects';

interface ListedScript {
  script: PrismScriptAsset;
  target: ScriptTarget;
  ownerLabel: string;
}

interface TextMatch {
  start: number;
  end: number;
}

interface UndoEntry {
  value: string;
  start: number;
  end: number;
  ts: number;
}

interface ContextMenuState {
  x: number;
  y: number;
  kind: 'file' | 'folder' | 'root';
  path: string;
  name: string;
  linked?: ListedScript | null;
}

const CONTEXT_OPTIONS: Array<{ value: PrismScriptRunContext; label: string; title: string }> = [
  { value: 'client', label: 'CLIENT', title: 'Executar isolado no Cliente' },
  { value: 'server', label: 'SERVER', title: 'Executar isolado no Servidor' },
  { value: 'shared', label: 'SHARED', title: 'Compartilhado entre Cliente e Servidor' },
];

const EMPTY_SNAPSHOT: PsDebugSnapshot = {
  running: false,
  paused: false,
  ready: false,
  clientVmActive: false,
  serverVmActive: false,
  activeScriptCount: 0,
  errorCount: 0,
  elapsedSec: 0,
  frameCount: 0,
  lastFrameMs: 0,
  totalInstructions: 0,
  totalBytecodeBytes: 0,
  breakpoints: {},
  breakpointHit: null,
  callStack: [],
  scripts: [],
  logs: [],
  scriptErrors: {},
};

function normRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^res:\/\//i, '').replace(/^\/+|\/+$/g, '');
}

function parentDirOf(relPath: string): string {
  const norm = normRelPath(relPath);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? '' : norm.slice(0, idx);
}

function computeLineAndCol(text: string, caret: number): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(text.length, caret));
  const before = text.slice(0, clamped);
  const parts = before.split('\n');
  return { line: parts.length, col: parts[parts.length - 1].length + 1 };
}

function findMatchesInSource(source: string, query: string, caseSensitive: boolean): TextMatch[] {
  if (!query) return [];
  const hay = caseSensitive ? source : source.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const out: TextMatch[] = [];
  let idx = 0;
  while (idx <= hay.length - needle.length && out.length < 500) {
    const found = hay.indexOf(needle, idx);
    if (found === -1) break;
    out.push({ start: found, end: found + needle.length });
    idx = found + Math.max(1, needle.length);
  }
  return out;
}

function shouldIncreaseIndentAfterLine(lineBeforeCaret: string): boolean {
  const stripped = lineBeforeCaret.replace(/\/\/.*$/, '').trim();
  if (!stripped) return false;
  return /[{(\[]\s*$/.test(stripped);
}

function renderTokenWithMatches(
  tokens: PsToken[],
  lineStartOffset: number,
  lineLength: number,
  matches: TextMatch[],
  activeMatchIndex: number,
) {
  if (tokens.length === 0) return '\u00a0';
  const lineEndOffset = lineStartOffset + lineLength;
  const lineMatches: Array<{ start: number; end: number; isCurrent: boolean }> = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    if (m.end <= lineStartOffset) continue;
    if (m.start >= lineEndOffset) break;
    lineMatches.push({
      start: Math.max(0, m.start - lineStartOffset),
      end: Math.min(lineLength, m.end - lineStartOffset),
      isCurrent: i === activeMatchIndex,
    });
  }
  if (lineMatches.length === 0) {
    return tokens.map((tok, ti) => (
      <span key={ti} className={`ps-tok-${tok.kind}`}>
        {tok.text}
      </span>
    ));
  }

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  for (let ti = 0; ti < tokens.length; ti++) {
    const tok = tokens[ti];
    const tokStart = cursor;
    const tokEnd = cursor + tok.text.length;
    let pos = tokStart;
    for (let mi = 0; mi < lineMatches.length; mi++) {
      const m = lineMatches[mi];
      if (m.end <= pos || m.start >= tokEnd) continue;
      if (m.start > pos) {
        nodes.push(
          <span key={`${ti}-a-${pos}`} className={`ps-tok-${tok.kind}`}>
            {tok.text.slice(pos - tokStart, m.start - tokStart)}
          </span>,
        );
      }
      const hitStart = Math.max(pos, m.start);
      const hitEnd = Math.min(tokEnd, m.end);
      nodes.push(
        <mark
          key={`${ti}-m-${hitStart}`}
          className={`ps-tok-${tok.kind} ps-find-hit${m.isCurrent ? ' is-current' : ''}`}
        >
          {tok.text.slice(hitStart - tokStart, hitEnd - tokStart)}
        </mark>,
      );
      pos = hitEnd;
    }
    if (pos < tokEnd) {
      nodes.push(
        <span key={`${ti}-b-${pos}`} className={`ps-tok-${tok.kind}`}>
          {tok.text.slice(pos - tokStart)}
        </span>,
      );
    }
    cursor = tokEnd;
  }
  return nodes;
}

function filterPsTree(entries: OrviaFsEntry[], query: string): OrviaFsEntry[] {
  const q = query.trim().toLowerCase();
  const out: OrviaFsEntry[] = [];
  for (const entry of entries) {
    if (entry.kind === 'folder') {
      const filteredChildren = filterPsTree(entry.children ?? [], query);
      if (!q || entry.name.toLowerCase().includes(q) || filteredChildren.length > 0) {
        out.push({ ...entry, children: filteredChildren });
      }
    } else if (entry.name.toLowerCase().endsWith('.ps')) {
      if (!q || entry.name.toLowerCase().includes(q) || entry.path.toLowerCase().includes(q)) {
        out.push(entry);
      }
    }
  }
  return out;
}

export function PrismScriptEditor() {
  const project = useStudio((s) => s.project);
  const psEditorOpen = useStudio((s) => s.psEditorOpen);
  const psEditorTarget = useStudio((s) => s.psEditorTarget);
  const openPsEditor = useStudio((s) => s.openPsEditor);
  const closePsEditor = useStudio((s) => s.closePsEditor);
  const addPsScript = useStudio((s) => s.addPsScript);
  const updatePsScript = useStudio((s) => s.updatePsScript);
  const deletePsScript = useStudio((s) => s.deletePsScript);
  const reassignPsScript = useStudio((s) => s.reassignPsScript);
  const renamePsScript = useStudio((s) => s.renamePsScript);
  const movePsScriptToFolder = useStudio((s) => s.movePsScriptToFolder);
  const detachPsScript = useStudio((s) => s.detachPsScript);
  const openDiskPsInEditor = useStudio((s) => s.openDiskPsInEditor);
  const attachDiskPsToObject = useStudio((s) => s.attachDiskPsToObject);
  const syncPsPathRenamed = useStudio((s) => s.syncPsPathRenamed);
  const syncPsPathMoved = useStudio((s) => s.syncPsPathMoved);
  const syncPsPathDeleted = useStudio((s) => s.syncPsPathDeleted);
  const selectedIds = useStudio((s) => s.selection.objectIds);
  const notify = useStudio((s) => s.log);

  const isPlaying = usePlayMode((s) => s.status === 'playing');
  const startPlay = usePlayMode((s) => s.play);
  const stopPlay = usePlayMode((s) => s.stop);
  const { showKeyboardCommands: showKbd } = usePlatformInput();
  const wordWrap = useSettings((s) => s.scriptEditor?.wordWrap ?? false);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [explorerMode, setExplorerMode] = useState<ExplorerMode>('files');
  const [explorerQuery, setExplorerQuery] = useState('');
  const [fsEntries, setFsEntries] = useState<OrviaFsEntry[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [selectedFolder, setSelectedFolder] = useState<string>('');
  const [dropTargetFolder, setDropTargetFolder] = useState<string | null>(null);
  const [projectGroupOpen, setProjectGroupOpen] = useState(true);
  const [objectsGroupOpen, setObjectsGroupOpen] = useState(true);
  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const [bottomTab, setBottomTab] = useState<OutputTab>('output');
  const [bottomOpen, setBottomOpen] = useState(true);
  const [snapshot, setSnapshot] = useState<PsDebugSnapshot>(EMPTY_SNAPSHOT);
  const [compileMs, setCompileMs] = useState<number>(0);
  const [bytecodeStats, setBytecodeStats] = useState<{ ops: number; bytes: number }>({ ops: 0, bytes: 0 });
  const [localBreakpoints, setLocalBreakpoints] = useState<Record<string, number[]>>({});

  // Header inline filename editing
  const [nameDraft, setNameDraft] = useState('');

  // Inline explorer creation & renaming
  const [createInline, setCreateInline] = useState<{ kind: 'script' | 'folder'; folder: string; value: string } | null>(null);
  const [renameInline, setRenameInline] = useState<{ path: string; kind: 'file' | 'folder'; value: string; linked?: ListedScript | null } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);

  // Native PRISM modals (no browser dialogs)
  const [moveModal, setMoveModal] = useState<{ path: string; name: string; dest: string; linked?: ListedScript | null } | null>(null);
  const [attachModal, setAttachModal] = useState<{ path: string; name: string; objectId: string } | null>(null);
  const [deleteModal, setDeleteModal] = useState<{ kind: 'file' | 'folder'; path: string; name: string; linked?: ListedScript | null } | null>(null);

  // Draft editing state (smooth typing + real undo/redo)
  const [draft, setDraft] = useState('');
  const [cursorInfo, setCursorInfo] = useState({ line: 1, col: 1 });
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  // Autocomplete
  const [acItems, setAcItems] = useState<PsCompletionItem[]>([]);
  const [acIndex, setAcIndex] = useState(0);
  const [acOpen, setAcOpen] = useState(false);
  const [acPos, setAcPos] = useState<{ top: number; left: number }>({ top: 40, left: 60 });

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const undoStackRef = useRef<UndoEntry[]>([]);
  const redoStackRef = useRef<UndoEntry[]>([]);
  const saveTimerRef = useRef<number | null>(null);
  const activeScriptIdRef = useRef<string | null>(null);
  const draftRef = useRef('');
  draftRef.current = draft;

  // Subscribe to real filesystem tree (res://)
  useEffect(() => {
    const pid = project?.id;
    if (!pid || !psEditorOpen) return;
    let cancelled = false;
    void fetchProjectTree(pid)
      .then((res) => {
        if (!cancelled) setFsEntries(res.entries ?? []);
      })
      .catch(() => {});
    const unsub = subscribeProjectFs((changedId, entries) => {
      if (changedId === pid) setFsEntries(entries);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [project?.id, psEditorOpen]);

  const fsFolders = useMemo(() => collectFolders(fsEntries), [fsEntries]);
  const visibleFsEntries = useMemo(() => filterPsTree(fsEntries, explorerQuery), [fsEntries, explorerQuery]);

  const allScripts = useMemo<ListedScript[]>(() => {
    const out: ListedScript[] = [];
    if (!project) return out;
    for (const sc of project.prismScripts ?? []) {
      out.push({ script: sc, target: { kind: 'project' }, ownerLabel: 'Global' });
    }
    for (const obj of project.objects) {
      for (const sc of obj.prismScripts ?? []) {
        out.push({ script: sc, target: { kind: 'object', objectId: obj.id }, ownerLabel: obj.name });
      }
    }
    return out;
  }, [project?.prismScripts, project?.objects]);

  const scriptByRelPath = useMemo(() => {
    const map = new Map<string, ListedScript[]>();
    for (const item of allScripts) {
      const key = normRelPath(item.script.filePath || item.script.name).toLowerCase();
      const arr = map.get(key);
      if (arr) arr.push(item);
      else map.set(key, [item]);
    }
    return map;
  }, [allScripts]);

  const filteredScripts = useMemo(() => {
    const q = explorerQuery.trim().toLowerCase();
    if (!q) return allScripts;
    return allScripts.filter(
      (i) =>
        i.script.name.toLowerCase().includes(q)
        || (i.script.filePath ?? '').toLowerCase().includes(q)
        || i.ownerLabel.toLowerCase().includes(q),
    );
  }, [allScripts, explorerQuery]);

  const projectItems = useMemo(
    () => filteredScripts.filter((i) => i.target.kind === 'project'),
    [filteredScripts],
  );
  const objectItems = useMemo(
    () => filteredScripts.filter((i) => i.target.kind === 'object'),
    [filteredScripts],
  );

  const activeEntry = useMemo<ListedScript | null>(() => {
    if (allScripts.length === 0) return null;
    if (psEditorTarget?.scriptId) {
      const byId = allScripts.find((i) => i.script.id === psEditorTarget.scriptId);
      if (byId) return byId;
    }
    if (psEditorTarget?.kind === 'object') {
      const byObj = allScripts.find(
        (i) => i.target.kind === 'object' && i.target.objectId === psEditorTarget.objectId,
      );
      if (byObj) return byObj;
    }
    if (psEditorTarget?.kind === 'project') {
      const proj = allScripts.find((i) => i.target.kind === 'project');
      if (proj) return proj;
    }
    return allScripts[0];
  }, [allScripts, psEditorTarget]);

  const activeScript = activeEntry?.script ?? null;
  const activeRelPath = activeScript ? normRelPath(activeScript.filePath || activeScript.name) : '';
  const activeModuleName = activeScript?.name || 'script.ps';

  // Keep topbar filename draft synced with active script
  useEffect(() => {
    setNameDraft(activeScript?.name ?? '');
  }, [activeScript?.id, activeScript?.name]);

  // Keep open tab strip synced
  useEffect(() => {
    if (!activeScript) return;
    setOpenTabIds((prev) => (prev.includes(activeScript.id) ? prev : [...prev, activeScript.id]));
  }, [activeScript?.id]);

  // Sync draft when switching active script
  useEffect(() => {
    if (!activeScript) {
      activeScriptIdRef.current = null;
      setDraft('');
      return;
    }
    if (activeScriptIdRef.current !== activeScript.id) {
      activeScriptIdRef.current = activeScript.id;
      const norm = normalizePsSource(activeScript.source);
      setDraft(norm);
      undoStackRef.current = [{ value: norm, start: 0, end: 0, ts: Date.now() }];
      redoStackRef.current = [];
      setCursorInfo({ line: 1, col: 1 });
      setAcOpen(false);
    }
  }, [activeScript?.id, activeScript?.source]);

  // Close context menu on outside pointerdown
  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [ctxMenu]);

  // Live compile diagnostics & bytecode stats
  const liveCheck = useMemo(() => {
    if (!activeScript) return null;
    return compilePrismScript(draft, activeModuleName);
  }, [activeScript?.id, draft, activeModuleName]);

  useEffect(() => {
    if (!liveCheck) return;
    setCompileMs(liveCheck.durationMs);
    setBytecodeStats({ ops: liveCheck.instructionCount, bytes: liveCheck.bytecodeBytes });
  }, [liveCheck]);

  const flushDraftToStore = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!activeEntry || !activeScript) return;
    const current = draftRef.current;
    const check = compilePrismScript(current, activeScript.name || 'script.ps');
    updatePsScript(
      activeEntry.target,
      activeScript.id,
      {
        source: current,
        compileValid: check.valid,
        compileError: check.error,
      },
      true,
    );
  }, [activeEntry, activeScript, updatePsScript]);

  // Poll live runtime debugger snapshot
  useEffect(() => {
    if (!psEditorOpen) return;
    const tick = () => {
      const r = getViewportRenderer();
      if (r && typeof r.getPsDebugSnapshot === 'function') {
        const snap = r.getPsDebugSnapshot();
        setSnapshot(snap);
        setLocalBreakpoints(snap.breakpoints);
      }
    };
    tick();
    const id = window.setInterval(tick, isPlaying ? 120 : 400);
    return () => window.clearInterval(id);
  }, [psEditorOpen, isPlaying]);

  const handleSaveAndReload = useCallback(() => {
    if (!activeEntry || !activeScript) return;
    flushDraftToStore();
    const check = compilePrismScript(draftRef.current, activeScript.name || 'script.ps');
    if (!check.valid) {
      setBottomOpen(true);
      setBottomTab('errors');
      notify(`Erro de compilação em ${activeScript.name}: ${check.error}`);
      return;
    }
    const r = getViewportRenderer();
    if (isPlaying && r && typeof r.reloadPsScript === 'function') {
      const ok = r.reloadPsScript({ ...activeScript, source: draftRef.current, compileValid: true, compileError: undefined });
      notify(ok ? `Hot-reload concluído: ${activeScript.name}` : `Falha ao recarregar ${activeScript.name}`);
    } else {
      notify(`Compilado ${activeScript.name} (${check.instructionCount} ops · ${check.bytecodeBytes} B)`);
    }
  }, [activeEntry, activeScript, flushDraftToStore, isPlaying, notify]);

  const handleCreateScript = useCallback(
    (runContext: PrismScriptRunContext = 'shared', folder = '', attachSelected = false, customName?: string) => {
      flushDraftToStore();
      const target: ScriptTarget =
        attachSelected && selectedIds.length > 0
          ? { kind: 'object', objectId: selectedIds[0] }
          : { kind: 'project' };
      const id = addPsScript(target, { runContext, folder, name: customName });
      if (id) {
        setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
        if (folder) {
          setExpandedFolders((prev) => {
            const next = new Set(prev);
            const parts = normRelPath(folder).split('/').filter(Boolean);
            let acc = '';
            for (const p of parts) {
              acc = acc ? `${acc}/${p}` : p;
              next.add(acc);
            }
            return next;
          });
        }
      }
    },
    [addPsScript, flushDraftToStore, selectedIds],
  );

  const commitTopbarRename = useCallback(async () => {
    if (!activeEntry || !activeScript) return;
    const trimmed = nameDraft.trim();
    if (!trimmed || trimmed === activeScript.name) {
      setNameDraft(activeScript.name);
      return;
    }
    const ok = await renamePsScript(activeEntry.target, activeScript.id, trimmed);
    if (!ok) {
      setNameDraft(activeScript.name);
      notify('Não foi possível renomear o script .ps no sistema de arquivos.');
    }
  }, [activeEntry, activeScript, nameDraft, renamePsScript, notify]);

  const submitInlineCreate = useCallback(async () => {
    if (!createInline || !project) return;
    const raw = createInline.value.trim();
    if (!raw) {
      setCreateInline(null);
      return;
    }
    const targetFolder = normRelPath(createInline.folder);
    if (createInline.kind === 'folder') {
      const cleanName = raw.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_');
      const fullPath = targetFolder ? `${targetFolder}/${cleanName}` : cleanName;
      try {
        await createDiskFolder(project.id, fullPath);
        setExpandedFolders((prev) => {
          const next = new Set(prev);
          if (targetFolder) next.add(targetFolder);
          next.add(fullPath);
          return next;
        });
        setSelectedFolder(fullPath);
      } catch (err) {
        notify((err as Error)?.message || 'Falha ao criar pasta.');
      }
    } else {
      handleCreateScript('shared', targetFolder, false, raw);
    }
    setCreateInline(null);
  }, [createInline, project, handleCreateScript, notify]);

  const submitInlineRename = useCallback(async () => {
    if (!renameInline || !project) return;
    const nextVal = renameInline.value.trim();
    if (!nextVal || nextVal === renameInline.path.split('/').pop()) {
      setRenameInline(null);
      return;
    }
    if (renameInline.kind === 'file' && renameInline.linked) {
      await renamePsScript(renameInline.linked.target, renameInline.linked.script.id, nextVal);
    } else {
      const cleanName = renameInline.kind === 'file' && !nextVal.toLowerCase().endsWith('.ps') ? `${nextVal}.ps` : nextVal;
      try {
        await renameDiskEntry(project.id, renameInline.path, cleanName);
        if (renameInline.kind === 'file') {
          const parent = parentDirOf(renameInline.path);
          syncPsPathRenamed(renameInline.path, parent ? `${parent}/${cleanName}` : cleanName, false);
        } else {
          const parent = parentDirOf(renameInline.path);
          const nextFolder = parent ? `${parent}/${cleanName}` : cleanName;
          syncPsPathRenamed(renameInline.path, nextFolder, true);
        }
      } catch (err) {
        notify((err as Error)?.message || 'Falha ao renomear item.');
      }
    }
    setRenameInline(null);
  }, [renameInline, project, renamePsScript, syncPsPathRenamed, notify]);

  const performMovePsToFolder = useCallback(
    async (filePath: string, destFolder: string, linked?: ListedScript | null) => {
      if (!project) return;
      const cleanDest = normRelPath(destFolder);
      const currentParent = parentDirOf(filePath);
      if (currentParent.toLowerCase() === cleanDest.toLowerCase()) return;

      if (linked) {
        const ok = await movePsScriptToFolder(linked.target, linked.script.id, cleanDest);
        if (!ok) notify('Falha ao mover script .ps.');
      } else {
        try {
          await moveDiskEntry(project.id, filePath, cleanDest);
          const baseName = filePath.split('/').pop() || filePath;
          const nextFilePath = cleanDest ? `${cleanDest}/${baseName}` : baseName;
          syncPsPathMoved(filePath, nextFilePath, false);
        } catch (err) {
          notify((err as Error)?.message || 'Falha ao mover arquivo .ps.');
        }
      }
      if (cleanDest) {
        setExpandedFolders((prev) => new Set(prev).add(cleanDest));
      }
    },
    [project, movePsScriptToFolder, syncPsPathMoved, notify],
  );

  const confirmDeleteEntry = useCallback(async () => {
    if (!deleteModal || !project) return;
    if (deleteModal.kind === 'file') {
      const targetKey = normRelPath(deleteModal.path).toLowerCase();
      const matching = scriptByRelPath.get(targetKey) ?? [];
      if (matching.length > 0) {
        for (const m of matching) {
          deletePsScript(m.target, m.script.id, true);
          setOpenTabIds((prev) => prev.filter((id) => id !== m.script.id));
        }
      } else {
        await deleteDiskEntry(project.id, deleteModal.path).catch(() => {});
      }
      syncPsPathDeleted(deleteModal.path, false);
    } else {
      try {
        await deleteDiskEntry(project.id, deleteModal.path);
        syncPsPathDeleted(deleteModal.path, true);
      } catch (err) {
        notify((err as Error)?.message || 'Falha ao excluir pasta.');
      }
    }
    setDeleteModal(null);
  }, [deleteModal, project, scriptByRelPath, deletePsScript, syncPsPathDeleted, notify]);

  const handleToggleBreakpoint = useCallback(
    (line: number) => {
      if (!activeScript) return;
      const modName = activeScript.name || 'script.ps';
      const r = getViewportRenderer();
      if (r && typeof r.togglePsBreakpoint === 'function') {
        const next = r.togglePsBreakpoint(modName, line);
        setLocalBreakpoints((prev) => ({ ...prev, [modName]: next }));
      } else {
        setLocalBreakpoints((prev) => {
          const cur = prev[modName] ?? [];
          const next = cur.includes(line) ? cur.filter((l) => l !== line) : [...cur, line].sort((a, b) => a - b);
          return { ...prev, [modName]: next };
        });
      }
    },
    [activeScript],
  );

  const activeBreakpoints = useMemo(() => {
    const set = new Set<number>();
    const list = localBreakpoints[activeModuleName] ?? snapshot.breakpoints[activeModuleName] ?? [];
    for (const l of list) set.add(l);
    return set;
  }, [localBreakpoints, snapshot.breakpoints, activeModuleName]);

  const activeBreakpointLine = useMemo(() => {
    const hit = snapshot.breakpointHit;
    if (hit && hit.moduleName === activeModuleName) return hit.line;
    return null;
  }, [snapshot.breakpointHit, activeModuleName]);

  const errorLineSet = useMemo(() => {
    const set = new Set<number>();
    for (const d of liveCheck?.diagnostics ?? []) {
      if (d.severity === 'error' && d.line > 0) set.add(d.line);
    }
    if (activeScript) {
      const rt = snapshot.scripts.find((s) => s.id === activeScript.id);
      if (rt?.errorLine) set.add(rt.errorLine);
    }
    return set;
  }, [liveCheck, activeScript, snapshot.scripts]);

  const lines = useMemo(() => draft.split('\n'), [draft]);
  const tokenizedLines = useMemo(() => tokenizePrismScriptSource(lines), [lines]);
  const lineStartOffsets = useMemo(() => {
    const arr: number[] = [];
    let off = 0;
    for (let i = 0; i < lines.length; i++) {
      arr.push(off);
      off += lines[i].length + 1;
    }
    return arr;
  }, [lines]);

  const matches = useMemo(
    () => findMatchesInSource(draft, findQuery, findCaseSensitive),
    [draft, findQuery, findCaseSensitive],
  );

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [findQuery, findCaseSensitive, activeScript?.id]);

  const completionContext = useMemo(
    () => ({
      objectNames: (project?.objects ?? []).map((o) => o.name),
      inputActions: (project?.inputMap ?? []).map((a) => a.name),
      animationNames: (project?.actions ?? []).map((a) => a.name),
      audioNames: (project?.audioClips ?? []).map((a) => a.name),
      moduleNames: allScripts.map((i) => i.script.name),
      currentScriptName: activeScript?.name,
    }),
    [project?.objects, project?.inputMap, project?.actions, project?.audioClips, allScripts, activeScript?.name],
  );

  const scheduleSave = useCallback(
    (nextVal: string) => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        if (!activeEntry || !activeScript) return;
        const check = compilePrismScript(nextVal, activeScript.name || 'script.ps');
        updatePsScript(
          activeEntry.target,
          activeScript.id,
          { source: nextVal, compileValid: check.valid, compileError: check.error },
          true,
        );
        const r = getViewportRenderer();
        if (isPlaying && check.valid && r && typeof r.reloadPsScript === 'function') {
          r.reloadPsScript({ ...activeScript, source: nextVal, compileValid: true, compileError: undefined });
        }
      }, 280);
    },
    [activeEntry, activeScript, updatePsScript, isPlaying],
  );

  const updateAutocomplete = useCallback(
    (val: string, caret: number) => {
      const items = getContextualCompletions(val, caret, completionContext);
      if (items.length === 0) {
        setAcOpen(false);
        setAcItems([]);
        return;
      }
      const { line, col } = computeLineAndCol(val, caret);
      const scrollTop = textareaRef.current?.scrollTop ?? 0;
      const top = Math.max(24, line * 20 - scrollTop + 16);
      const left = Math.min(480, Math.max(54, 48 + col * 7.6));
      setAcPos({ top, left });
      setAcItems(items);
      setAcIndex(0);
      setAcOpen(true);
    },
    [completionContext],
  );

  const applyDraftChange = useCallback(
    (nextVal: string, selStart: number, selEnd: number, triggerAc = true) => {
      const now = Date.now();
      const stack = undoStackRef.current;
      const last = stack[stack.length - 1];
      if (!last || now - last.ts > 450 || Math.abs(nextVal.length - last.value.length) > 12) {
        stack.push({ value: nextVal, start: selStart, end: selEnd, ts: now });
        if (stack.length > 120) stack.shift();
      } else {
        stack[stack.length - 1] = { value: nextVal, start: selStart, end: selEnd, ts: now };
      }
      redoStackRef.current = [];
      setDraft(nextVal);
      setCursorInfo(computeLineAndCol(nextVal, selStart));
      scheduleSave(nextVal);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = selStart;
          textareaRef.current.selectionEnd = selEnd;
        }
      });
      if (triggerAc) updateAutocomplete(nextVal, selStart);
      else setAcOpen(false);
    },
    [scheduleSave, updateAutocomplete],
  );

  const acceptCompletion = useCallback(
    (item: PsCompletionItem) => {
      const ta = textareaRef.current;
      if (!ta) return;
      const caret = ta.selectionStart;
      const before = draft.slice(0, caret);
      const after = draft.slice(caret);
      const wordMatch = before.match(/([A-Za-z_][A-Za-z0-9_]*)$/);
      const start = wordMatch ? caret - wordMatch[1].length : caret;
      const insert = item.insertText ?? item.label;
      const next = draft.slice(0, start) + insert + after;
      const nextCaret = start + insert.length;
      applyDraftChange(next, nextCaret, nextCaret, false);
    },
    [draft, applyDraftChange],
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      handleSaveAndReload();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setFindOpen(true);
      requestAnimationFrame(() => findInputRef.current?.focus());
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      if (undoStackRef.current.length > 1) {
        e.preventDefault();
        const popped = undoStackRef.current.pop()!;
        redoStackRef.current.push(popped);
        const prev = undoStackRef.current[undoStackRef.current.length - 1];
        setDraft(prev.value);
        scheduleSave(prev.value);
        requestAnimationFrame(() => {
          if (textareaRef.current) {
            textareaRef.current.selectionStart = prev.start;
            textareaRef.current.selectionEnd = prev.end;
          }
        });
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      if (redoStackRef.current.length > 0) {
        e.preventDefault();
        const next = redoStackRef.current.pop()!;
        undoStackRef.current.push(next);
        setDraft(next.value);
        scheduleSave(next.value);
        requestAnimationFrame(() => {
          if (textareaRef.current) {
            textareaRef.current.selectionStart = next.start;
            textareaRef.current.selectionEnd = next.end;
          }
        });
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
      e.preventDefault();
      updateAutocomplete(draft, e.currentTarget.selectionStart);
      return;
    }

    if (acOpen && acItems.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAcIndex((i) => (i + 1) % acItems.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAcIndex((i) => (i - 1 + acItems.length) % acItems.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        acceptCompletion(acItems[acIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setAcOpen(false);
        return;
      }
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const indent = '  ';
      if (e.shiftKey) {
        const lineStart = draft.lastIndexOf('\n', start - 1) + 1;
        if (draft.slice(lineStart, lineStart + 2) === indent) {
          applyDraftChange(draft.slice(0, lineStart) + draft.slice(lineStart + 2), Math.max(lineStart, start - 2), Math.max(lineStart, end - 2), false);
        }
      } else {
        applyDraftChange(draft.slice(0, start) + indent + draft.slice(end), start + indent.length, start + indent.length, false);
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const lineStart = draft.lastIndexOf('\n', start - 1) + 1;
      const currentLine = draft.slice(lineStart, start);
      const baseIndent = currentLine.match(/^\s*/)?.[0] ?? '';
      const extra = shouldIncreaseIndentAfterLine(currentLine) ? '  ' : '';
      const insert = `\n${baseIndent}${extra}`;
      applyDraftChange(draft.slice(0, start) + insert + draft.slice(end), start + insert.length, start + insert.length, false);
    }
  };

  const handleEditorScroll = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  const jumpToLine = useCallback((lineNum: number) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const targetIdx = Math.max(0, Math.min(lines.length - 1, lineNum - 1));
    const offset = lineStartOffsets[targetIdx] ?? 0;
    ta.focus();
    ta.selectionStart = offset;
    ta.selectionEnd = offset;
    ta.scrollTop = Math.max(0, targetIdx * 20 - 100);
    handleEditorScroll();
    setCursorInfo({ line: targetIdx + 1, col: 1 });
  }, [lines.length, lineStartOffsets]);

  const bytecodeLines = useMemo(() => {
    if (!activeScript || bottomTab !== 'bytecode') return [];
    return disassemblePrismScript(draft, activeModuleName);
  }, [activeScript?.id, draft, activeModuleName, bottomTab]);

  useEffect(() => {
    if (!psEditorOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (ctxMenu) {
        setCtxMenu(null);
        return;
      }
      if (createInline || renameInline || moveModal || attachModal || deleteModal) {
        setCreateInline(null);
        setRenameInline(null);
        setMoveModal(null);
        setAttachModal(null);
        setDeleteModal(null);
        return;
      }
      if (!findOpen && !acOpen) {
        flushDraftToStore();
        closePsEditor();
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [psEditorOpen, ctxMenu, createInline, renameInline, moveModal, attachModal, deleteModal, findOpen, acOpen, flushDraftToStore, closePsEditor]);

  if (!psEditorOpen) return null;

  const targetSelectValue =
    activeEntry?.target.kind === 'object' ? activeEntry.target.objectId : '__project__';
  const targetSelectOptions = [
    { value: '__project__', label: 'Projeto Global (Sem objeto)', hint: 'Execução global da cena' },
    ...(project?.objects ?? []).map((o) => ({
      value: o.id,
      label: o.name,
      hint: o.kind,
    })),
  ];

  const liveDiagnostics = liveCheck?.diagnostics ?? [];
  const runtimeErrorCount = Object.keys(snapshot.scriptErrors).length;
  const totalErrorCount = liveDiagnostics.filter((d) => d.severity === 'error').length + runtimeErrorCount;

  const openContextMenu = (e: React.MouseEvent, payload: Omit<ContextMenuState, 'x' | 'y'>) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 210);
    const y = Math.min(e.clientY, window.innerHeight - 240);
    setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), ...payload });
  };

  const renderScriptRow = (item: ListedScript) => {
    const isActive = activeScript?.id === item.script.id;
    const hasErr =
      item.script.compileValid === false || Boolean(snapshot.scriptErrors[item.script.id]);
    const rel = normRelPath(item.script.filePath || item.script.name);
    return (
      <div
        key={item.script.id}
        className={`ps-script-row${isActive ? ' active' : ''}${!item.script.enabled ? ' is-disabled' : ''}`}
        onClick={() => {
          flushDraftToStore();
          openPsEditor(
            item.target.kind === 'object'
              ? { kind: 'object', objectId: item.target.objectId, scriptId: item.script.id }
              : { kind: 'project', scriptId: item.script.id },
          );
        }}
        onContextMenu={(e) =>
          openContextMenu(e, {
            kind: 'file',
            path: rel,
            name: item.script.name,
            linked: item,
          })
        }
      >
        <PrismIcons.FileCode size={13} className="ps-script-row-ico" />
        <div className="ps-script-row-main">
          <span className="ps-script-row-name">{item.script.name}</span>
          <span className="ps-script-row-sub">
            {item.ownerLabel} · <em className={`ps-ctx-tag is-${item.script.runContext}`}>{item.script.runContext.toUpperCase()}</em>
          </span>
        </div>
        {hasErr && <span className="ps-err-dot" title="Erro de compilação ou execução" />}
        {item.target.kind === 'object' && (
          <button
            type="button"
            className="ps-row-action"
            title="Desanexar deste objeto"
            onClick={(e) => {
              e.stopPropagation();
              detachPsScript((item.target as { kind: 'object'; objectId: ID }).objectId, item.script.id);
            }}
          >
            <PrismIcons.LinkSlash size={11} />
          </button>
        )}
        <button
          type="button"
          className="ps-row-del"
          title="Excluir script"
          aria-label={`Excluir ${item.script.name}`}
          onClick={(e) => {
            e.stopPropagation();
            setDeleteModal({ kind: 'file', path: rel, name: item.script.name, linked: item });
          }}
        >
          <PrismIcons.Trash size={12} />
        </button>
      </div>
    );
  };

  const renderFsNode = (entry: OrviaFsEntry, depth: number): React.ReactNode => {
    const isRenaming = renameInline?.path === entry.path;

    if (entry.kind === 'folder') {
      const isExpanded = expandedFolders.has(entry.path) || Boolean(explorerQuery.trim());
      const isSelected = selectedFolder === entry.path;
      const isDrop = dropTargetFolder === entry.path;
      return (
        <div key={entry.path}>
          <div
            className={`ps-fs-row is-folder${isSelected ? ' is-selected' : ''}${isDrop ? ' is-drop' : ''}`}
            style={{ paddingLeft: 6 + depth * 12 }}
            onClick={() => {
              setSelectedFolder(entry.path);
              setExpandedFolders((prev) => {
                const next = new Set(prev);
                if (next.has(entry.path)) next.delete(entry.path);
                else next.add(entry.path);
                return next;
              });
            }}
            onContextMenu={(e) =>
              openContextMenu(e, { kind: 'folder', path: entry.path, name: entry.name })
            }
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('text/prism-ps-path')) {
                e.preventDefault();
                setDropTargetFolder(entry.path);
              }
            }}
            onDragLeave={() => {
              if (dropTargetFolder === entry.path) setDropTargetFolder(null);
            }}
            onDrop={(e) => {
              const psPath = e.dataTransfer.getData('text/prism-ps-path');
              setDropTargetFolder(null);
              if (!psPath) return;
              e.preventDefault();
              const linked = scriptByRelPath.get(normRelPath(psPath).toLowerCase())?.[0] ?? null;
              void performMovePsToFolder(psPath, entry.path, linked);
            }}
          >
            <span className="ps-fs-caret">
              {isExpanded ? <PrismIcons.ChevronDown size={11} /> : <PrismIcons.ChevronRight size={11} />}
            </span>
            {isExpanded
              ? <PrismIcons.FolderOpen size={13} className="ps-fs-folder-ico" />
              : <PrismIcons.Folder size={13} className="ps-fs-folder-ico" />}
            {isRenaming ? (
              <input
                className="ps-inline-input"
                autoFocus
                value={renameInline.value}
                onChange={(e) => setRenameInline((r) => (r ? { ...r, value: e.target.value } : null))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submitInlineRename();
                  if (e.key === 'Escape') setRenameInline(null);
                }}
                onBlur={() => void submitInlineRename()}
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <span className="ps-fs-label">{entry.name}</span>
            )}
            <span className="ps-fs-row-tools" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="ps-row-action"
                title="Novo script .ps nesta pasta"
                onClick={() => {
                  setExpandedFolders((prev) => new Set(prev).add(entry.path));
                  setCreateInline({ kind: 'script', folder: entry.path, value: '' });
                }}
              >
                <PrismIcons.FilePlus size={11} />
              </button>
              <button
                type="button"
                className="ps-row-action"
                title="Mais opções"
                onClick={(e) => openContextMenu(e, { kind: 'folder', path: entry.path, name: entry.name })}
              >
                <PrismIcons.Bars size={11} />
              </button>
            </span>
          </div>
          {isExpanded && (
            <div>
              {createInline && createInline.folder === entry.path && (
                <div className="ps-inline-create-row" style={{ paddingLeft: 18 + depth * 12 }}>
                  {createInline.kind === 'folder'
                    ? <PrismIcons.FolderPlus size={12} className="ps-fs-folder-ico" />
                    : <PrismIcons.FileCode size={12} className="ps-script-row-ico" />}
                  <input
                    className="ps-inline-input"
                    autoFocus
                    placeholder={createInline.kind === 'folder' ? 'Nome da pasta...' : 'NomeDoScript.ps'}
                    value={createInline.value}
                    onChange={(e) => setCreateInline((c) => (c ? { ...c, value: e.target.value } : null))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void submitInlineCreate();
                      if (e.key === 'Escape') setCreateInline(null);
                    }}
                    onBlur={() => void submitInlineCreate()}
                  />
                </div>
              )}
              {(entry.children ?? []).map((child) => renderFsNode(child, depth + 1))}
            </div>
          )}
        </div>
      );
    }

    const relKey = normRelPath(entry.path).toLowerCase();
    const linkedList = scriptByRelPath.get(relKey) ?? [];
    const primaryLinked = linkedList[0] ?? null;
    const isActive = Boolean(activeRelPath && activeRelPath.toLowerCase() === relKey);
    const hasErr = linkedList.some(
      (i) => i.script.compileValid === false || Boolean(snapshot.scriptErrors[i.script.id]),
    );
    const attachedLabels = linkedList
      .filter((i) => i.target.kind === 'object')
      .map((i) => i.ownerLabel);

    return (
      <div
        key={entry.path}
        className={`ps-fs-row is-file${isActive ? ' active' : ''}`}
        style={{ paddingLeft: 18 + depth * 12 }}
        draggable={!isRenaming}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/prism-ps-path', entry.path);
          e.dataTransfer.setData('text/plain', entry.path);
        }}
        onClick={() => {
          flushDraftToStore();
          void openDiskPsInEditor(entry.path);
        }}
        onContextMenu={(e) =>
          openContextMenu(e, {
            kind: 'file',
            path: entry.path,
            name: entry.name,
            linked: primaryLinked,
          })
        }
      >
        <PrismIcons.FileCode size={13} className="ps-script-row-ico" />
        <div className="ps-script-row-main">
          {isRenaming ? (
            <input
              className="ps-inline-input"
              autoFocus
              value={renameInline.value}
              onChange={(e) => setRenameInline((r) => (r ? { ...r, value: e.target.value } : null))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitInlineRename();
                if (e.key === 'Escape') setRenameInline(null);
              }}
              onBlur={() => void submitInlineRename()}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <span className="ps-script-row-name">{entry.name}</span>
          )}
          <span className="ps-script-row-sub">
            {attachedLabels.length > 0 ? attachedLabels.join(', ') : 'Global / Não anexado'}
          </span>
        </div>
        {hasErr && <span className="ps-err-dot" title="Erro de compilação ou execução" />}
        <span className="ps-fs-row-tools" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="ps-row-action"
            title="Opções do arquivo .ps"
            onClick={(e) =>
              openContextMenu(e, {
                kind: 'file',
                path: entry.path,
                name: entry.name,
                linked: primaryLinked,
              })
            }
          >
            <PrismIcons.Bars size={11} />
          </button>
        </span>
      </div>
    );
  };

  return (
    <div className="ps-workbench" role="dialog" aria-label="PRISM Script Editor">
      <div className="ps-shell">
        {/* Native PRISM Studio Topbar */}
        <header className="ps-topbar">
          <div className="ps-topbar-group">
            <button
              type="button"
              className={`ps-tool-btn is-icon${sidebarOpen ? ' is-active' : ''}`}
              onClick={() => setSidebarOpen((v) => !v)}
              title="Alternar explorador de scripts"
              aria-label="Alternar explorador de scripts"
            >
              <PrismIcons.PanelLeft size={14} />
            </button>

            <div className="ps-engine-title">
              <PrismIcons.Code size={13} className="ps-engine-title-ico" />
              <span>PRISM Script</span>
            </div>

            <div className="ps-vsep" />

            <button
              type="button"
              className={`ps-tool-btn${isPlaying ? ' is-stop' : ' is-play'}`}
              onClick={() => {
                flushDraftToStore();
                if (isPlaying) {
                  stopPlay();
                  return;
                }
                if (activeScript) {
                  const check = compilePrismScript(draftRef.current, activeScript.name || 'script.ps');
                  if (!check.valid) {
                    setBottomOpen(true);
                    setBottomTab('errors');
                    notify(`Erro de compilação em ${activeScript.name}: ${check.error}`);
                    return;
                  }
                }
                startPlay();
                closePsEditor();
              }}
              title={isPlaying ? 'Parar Play Mode' : 'Executar cena no Play Mode'}
            >
              {isPlaying ? <PrismIcons.Stop size={11} /> : <PrismIcons.Play size={11} />}
              <span>{isPlaying ? 'Parar' : 'Play'}</span>
            </button>

            <button
              type="button"
              className="ps-tool-btn"
              onClick={handleSaveAndReload}
              disabled={!activeScript}
              title={showKbd ? 'Compilar, salvar em disco e aplicar (Ctrl+S)' : 'Compilar e salvar'}
            >
              <PrismIcons.Refresh size={11} />
              <span>Compilar</span>
            </button>

            <button
              type="button"
              className={`ps-tool-btn is-icon${findOpen ? ' is-active' : ''}`}
              onClick={() => {
                setFindOpen((v) => !v);
                requestAnimationFrame(() => findInputRef.current?.focus());
              }}
              title={showKbd ? 'Localizar no script (Ctrl+F)' : 'Localizar'}
              aria-label="Localizar"
            >
              <PrismIcons.Search size={13} />
            </button>
          </div>

          {activeScript && activeEntry && (
            <div className="ps-topbar-group ps-topbar-center">
              <input
                className="ps-name-input"
                value={nameDraft}
                aria-label="Nome do arquivo .ps"
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={() => void commitTopbarRename()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    setNameDraft(activeScript.name);
                    e.currentTarget.blur();
                  }
                }}
              />

              <button
                type="button"
                className="ps-path-btn"
                title={`Arquivo real: res://${activeRelPath} — clique para mover de pasta`}
                onClick={() =>
                  setMoveModal({
                    path: activeRelPath,
                    name: activeScript.name,
                    dest: parentDirOf(activeRelPath),
                    linked: activeEntry,
                  })
                }
              >
                <PrismIcons.Folder size={11} />
                <span>res://{activeRelPath}</span>
              </button>

              <div className="ps-target-select-wrap">
                <SelectField
                  size="xs"
                  searchable={(project?.objects.length ?? 0) > 5}
                  value={targetSelectValue}
                  options={targetSelectOptions}
                  onChange={(val) => {
                    flushDraftToStore();
                    reassignPsScript(
                      activeEntry.target,
                      activeScript.id,
                      val === '__project__' ? { kind: 'project' } : { kind: 'object', objectId: val },
                    );
                  }}
                  title="Objeto da cena vinculado a este script"
                />
              </div>

              <div className="ps-seg-group" role="group" aria-label="Contexto de execução">
                {CONTEXT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    title={opt.title}
                    className={`ps-seg-btn is-${opt.value}${activeScript.runContext === opt.value ? ' active' : ''}`}
                    onClick={() =>
                      updatePsScript(activeEntry.target, activeScript.id, { runContext: opt.value }, false)
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="ps-enable-field" title="Ativar ou pausar este script no Play Mode">
                <Toggle
                  on={activeScript.enabled}
                  label="Ativar ou pausar script"
                  onChange={(v) => updatePsScript(activeEntry.target, activeScript.id, { enabled: v }, false)}
                />
                <span>{activeScript.enabled ? 'Ativo' : 'Pausado'}</span>
              </div>
            </div>
          )}

          <div className="ps-topbar-group">
            <div className="ps-vm-bars" title="Estado das VMs PRISM Script (Cliente / Servidor)">
              <span className={`ps-vm-ind${snapshot.clientVmActive ? ' is-on' : ''}`}>
                <span className="ps-vm-sq" /> CLIENT
              </span>
              <span className={`ps-vm-ind${snapshot.serverVmActive ? ' is-on' : ''}`}>
                <span className="ps-vm-sq" /> SERVER
              </span>
            </div>
            <button
              type="button"
              className="ps-tool-btn"
              onClick={() => {
                flushDraftToStore();
                closePsEditor();
              }}
              title={showKbd ? 'Voltar para a cena (Esc)' : 'Voltar para a cena'}
              aria-label="Voltar para a cena"
            >
              <PrismIcons.Xmark size={13} />
              <span>Cena</span>
            </button>
          </div>
        </header>

        {/* Main Studio Split */}
        <div className="ps-body">
          {sidebarOpen && (
            <aside className="ps-sidebar">
              <div className="ps-sidebar-head">
                <div className="ps-seg-group is-full">
                  <button
                    type="button"
                    className={`ps-seg-btn${explorerMode === 'files' ? ' active' : ''}`}
                    onClick={() => setExplorerMode('files')}
                  >
                    Arquivos res://
                  </button>
                  <button
                    type="button"
                    className={`ps-seg-btn${explorerMode === 'objects' ? ' active' : ''}`}
                    onClick={() => setExplorerMode('objects')}
                  >
                    Por Objeto
                  </button>
                </div>
                <div className="ps-sidebar-actions">
                  <button
                    type="button"
                    className="ps-tool-btn is-icon is-accent"
                    onClick={() =>
                      explorerMode === 'files'
                        ? setCreateInline({ kind: 'script', folder: selectedFolder, value: '' })
                        : handleCreateScript('shared', '', true)
                    }
                    title={selectedFolder ? `Novo .ps em res://${selectedFolder}` : 'Novo arquivo .ps na raiz'}
                    aria-label="Novo script .ps"
                  >
                    <PrismIcons.FilePlus size={13} />
                  </button>
                  {explorerMode === 'files' && (
                    <button
                      type="button"
                      className="ps-tool-btn is-icon"
                      onClick={() => setCreateInline({ kind: 'folder', folder: selectedFolder, value: '' })}
                      title={selectedFolder ? `Nova pasta em res://${selectedFolder}` : 'Nova pasta na raiz'}
                      aria-label="Nova pasta"
                    >
                      <PrismIcons.FolderPlus size={13} />
                    </button>
                  )}
                </div>
              </div>

              <div className="ps-explorer-search">
                <PrismIcons.Search size={12} className="ps-explorer-search-ico" />
                <input
                  value={explorerQuery}
                  onChange={(e) => setExplorerQuery(e.target.value)}
                  placeholder={explorerMode === 'files' ? 'Filtrar res://...' : 'Filtrar scripts...'}
                  aria-label="Filtrar scripts"
                />
                {explorerQuery && (
                  <button
                    type="button"
                    className="ps-explorer-clear"
                    onClick={() => setExplorerQuery('')}
                    aria-label="Limpar filtro"
                  >
                    <PrismIcons.Xmark size={11} />
                  </button>
                )}
              </div>

              {explorerMode === 'files' ? (
                <div className="ps-sidebar-list">
                  <div
                    className={`ps-fs-root-row${selectedFolder === '' ? ' is-selected' : ''}${dropTargetFolder === '' ? ' is-drop' : ''}`}
                    onClick={() => setSelectedFolder('')}
                    onContextMenu={(e) => openContextMenu(e, { kind: 'root', path: '', name: 'res://' })}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes('text/prism-ps-path')) {
                        e.preventDefault();
                        setDropTargetFolder('');
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTargetFolder === '') setDropTargetFolder(null);
                    }}
                    onDrop={(e) => {
                      const psPath = e.dataTransfer.getData('text/prism-ps-path');
                      setDropTargetFolder(null);
                      if (!psPath) return;
                      e.preventDefault();
                      const linked = scriptByRelPath.get(normRelPath(psPath).toLowerCase())?.[0] ?? null;
                      void performMovePsToFolder(psPath, '', linked);
                    }}
                  >
                    <PrismIcons.HardDrive size={11} />
                    <span>res://</span>
                  </div>

                  {createInline && createInline.folder === '' && (
                    <div className="ps-inline-create-row" style={{ paddingLeft: 12 }}>
                      {createInline.kind === 'folder'
                        ? <PrismIcons.FolderPlus size={12} className="ps-fs-folder-ico" />
                        : <PrismIcons.FileCode size={12} className="ps-script-row-ico" />}
                      <input
                        className="ps-inline-input"
                        autoFocus
                        placeholder={createInline.kind === 'folder' ? 'Nome da pasta...' : 'NomeDoScript.ps'}
                        value={createInline.value}
                        onChange={(e) => setCreateInline((c) => (c ? { ...c, value: e.target.value } : null))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void submitInlineCreate();
                          if (e.key === 'Escape') setCreateInline(null);
                        }}
                        onBlur={() => void submitInlineCreate()}
                      />
                    </div>
                  )}

                  {visibleFsEntries.length === 0 && !createInline ? (
                    <div className="ps-empty-hint">
                      {explorerQuery
                        ? 'Nenhum arquivo .ps ou pasta encontrado.'
                        : 'Raiz res:// vazia. Crie uma pasta ou arquivo .ps para começar.'}
                    </div>
                  ) : (
                    visibleFsEntries.map((entry) => renderFsNode(entry, 0))
                  )}
                </div>
              ) : (
                <div className="ps-sidebar-list">
                  <div className="row between" style={{ paddingRight: 4 }}>
                    <button
                      type="button"
                      className="ps-tree-group"
                      onClick={() => setProjectGroupOpen((v) => !v)}
                    >
                      {projectGroupOpen ? <PrismIcons.ChevronDown size={12} /> : <PrismIcons.ChevronRight size={12} />}
                      <PrismIcons.Globe size={11} />
                      <span>Projeto Global</span>
                      <span className="ps-tree-count">{projectItems.length}</span>
                    </button>
                    <button
                      type="button"
                      className="ps-row-action"
                      title="Novo script global"
                      onClick={() => handleCreateScript('shared', selectedFolder, false)}
                    >
                      <PrismIcons.Plus size={11} />
                    </button>
                  </div>
                  {projectGroupOpen && (
                    <div className="ps-tree-children">
                      {projectItems.length === 0 && (
                        <div className="ps-empty-hint">
                          {explorerQuery ? 'Nenhum script encontrado.' : 'Nenhum script global.'}
                        </div>
                      )}
                      {projectItems.map(renderScriptRow)}
                    </div>
                  )}

                  <div className="row between" style={{ paddingRight: 4, marginTop: 8 }}>
                    <button
                      type="button"
                      className="ps-tree-group"
                      onClick={() => setObjectsGroupOpen((v) => !v)}
                    >
                      {objectsGroupOpen ? <PrismIcons.ChevronDown size={12} /> : <PrismIcons.ChevronRight size={12} />}
                      <PrismIcons.Cube size={11} />
                      <span>Objetos da Cena</span>
                      <span className="ps-tree-count">{objectItems.length}</span>
                    </button>
                  </div>
                  {objectsGroupOpen && (
                    <div className="ps-tree-children">
                      {objectItems.length === 0 && (
                        <div className="ps-empty-hint">Nenhum script anexado a objetos.</div>
                      )}
                      {objectItems.map(renderScriptRow)}
                    </div>
                  )}
                </div>
              )}
            </aside>
          )}

          <main className="ps-workspace">
            {/* Open Tabs */}
            <div className="ps-tabs">
              {openTabIds.map((id) => {
                const item = allScripts.find((i) => i.script.id === id);
                if (!item) return null;
                const active = activeScript?.id === id;
                const hasErr =
                  item.script.compileValid === false || Boolean(snapshot.scriptErrors[id]);
                return (
                  <div
                    key={id}
                    className={`ps-tab${active ? ' active' : ''}`}
                    title={`res://${normRelPath(item.script.filePath || item.script.name)}`}
                    onClick={() => {
                      flushDraftToStore();
                      openPsEditor(
                        item.target.kind === 'object'
                          ? { kind: 'object', objectId: item.target.objectId, scriptId: id }
                          : { kind: 'project', scriptId: id },
                      );
                    }}
                  >
                    <PrismIcons.FileCode size={12} />
                    <span className="ps-tab-label">{item.script.name}</span>
                    {hasErr && <span className="ps-err-dot" />}
                    <button
                      type="button"
                      className="ps-tab-close"
                      aria-label={`Fechar aba ${item.script.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenTabIds((prev) => prev.filter((tid) => tid !== id));
                      }}
                    >
                      <PrismIcons.Xmark size={11} />
                    </button>
                  </div>
                );
              })}
            </div>

            {findOpen && (
              <div className="ps-find-bar">
                <input
                  ref={findInputRef}
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  placeholder="Localizar..."
                  aria-label="Texto para localizar"
                />
                <button
                  type="button"
                  className={`ps-tool-btn is-icon${findCaseSensitive ? ' is-active' : ''}`}
                  title="Diferenciar maiúsculas/minúsculas"
                  onClick={() => setFindCaseSensitive((v) => !v)}
                >
                  Aa
                </button>
                <span className="ps-find-count">
                  {matches.length > 0 ? `${activeMatchIdx + 1}/${matches.length}` : '0'}
                </span>
                <button
                  type="button"
                  className="ps-tool-btn is-icon"
                  onClick={() => {
                    if (matches.length === 0) return;
                    const idx = (activeMatchIdx - 1 + matches.length) % matches.length;
                    setActiveMatchIdx(idx);
                    const m = matches[idx];
                    textareaRef.current?.setSelectionRange(m.start, m.end);
                  }}
                >
                  <PrismIcons.ChevronUp size={13} />
                </button>
                <button
                  type="button"
                  className="ps-tool-btn is-icon"
                  onClick={() => {
                    if (matches.length === 0) return;
                    const idx = (activeMatchIdx + 1) % matches.length;
                    setActiveMatchIdx(idx);
                    const m = matches[idx];
                    textareaRef.current?.setSelectionRange(m.start, m.end);
                  }}
                >
                  <PrismIcons.ChevronDown size={13} />
                </button>
                <button type="button" className="ps-tool-btn is-icon" onClick={() => setFindOpen(false)}>
                  <PrismIcons.Xmark size={13} />
                </button>
              </div>
            )}

            {/* Code Editor Surface */}
            {!activeScript ? (
              <div className="ps-empty-workspace">
                <PrismIcons.Code size={28} />
                <p>Nenhum arquivo .ps aberto no editor.</p>
                <div className="row" style={{ gap: 8 }}>
                  <button
                    type="button"
                    className="ps-tool-btn is-play"
                    onClick={() => handleCreateScript('shared', selectedFolder, false)}
                  >
                    <PrismIcons.FilePlus size={12} />
                    <span>Criar arquivo .ps</span>
                  </button>
                  <button
                    type="button"
                    className="ps-tool-btn"
                    onClick={() => {
                      setSidebarOpen(true);
                      setExplorerMode('files');
                      setCreateInline({ kind: 'folder', folder: selectedFolder, value: '' });
                    }}
                  >
                    <PrismIcons.FolderPlus size={12} />
                    <span>Criar pasta</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="ps-editor-wrap">
                <div ref={gutterRef} className="ps-gutter" aria-hidden="true">
                  {lines.map((_, idx) => {
                    const lineNum = idx + 1;
                    const hasBp = activeBreakpoints.has(lineNum);
                    const isErr = errorLineSet.has(lineNum);
                    const isBpLine = activeBreakpointLine === lineNum;
                    return (
                      <div
                        key={lineNum}
                        className={`ps-gutter-line${isErr ? ' is-error' : ''}${isBpLine ? ' is-bp-active' : ''}`}
                        onClick={() => handleToggleBreakpoint(lineNum)}
                        title="Clique para alternar breakpoint"
                      >
                        <span className={`ps-bp-dot${hasBp ? ' is-on' : ''}`} />
                        <span className="ps-line-num">{lineNum}</span>
                      </div>
                    );
                  })}
                </div>

                <div className="ps-code-stage">
                  <pre
                    ref={preRef}
                    className={`ps-highlight-layer${wordWrap ? ' is-wrap' : ''}`}
                    aria-hidden="true"
                  >
                    {tokenizedLines.map((toks, idx) => {
                      const lineNum = idx + 1;
                      const isErr = errorLineSet.has(lineNum);
                      const isBpLine = activeBreakpointLine === lineNum;
                      return (
                        <div
                          key={idx}
                          className={`ps-code-line${isErr ? ' is-error-line' : ''}${isBpLine ? ' is-bp-line' : ''}`}
                        >
                          {renderTokenWithMatches(toks, lineStartOffsets[idx], lines[idx].length, matches, activeMatchIdx)}
                        </div>
                      );
                    })}
                  </pre>

                  <textarea
                    ref={textareaRef}
                    className={`ps-textarea${wordWrap ? ' is-wrap' : ''}`}
                    value={draft}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    autoComplete="off"
                    aria-label="Editor de código PRISM Script"
                    onChange={(e) => {
                      const val = e.target.value;
                      applyDraftChange(val, e.target.selectionStart, e.target.selectionEnd, true);
                    }}
                    onKeyDown={handleKeyDown}
                    onScroll={handleEditorScroll}
                    onClick={(e) => {
                      setCursorInfo(computeLineAndCol(draft, e.currentTarget.selectionStart));
                      setAcOpen(false);
                    }}
                    onKeyUp={(e) => {
                      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
                        setCursorInfo(computeLineAndCol(draft, e.currentTarget.selectionStart));
                      }
                    }}
                  />

                  {acOpen && acItems.length > 0 && (
                    <div
                      className="ps-autocomplete"
                      style={{ top: acPos.top, left: acPos.left }}
                      role="listbox"
                    >
                      {acItems.map((item, idx) => (
                        <button
                          key={`${item.kind}-${item.label}`}
                          type="button"
                          className={`ps-ac-item${idx === acIndex ? ' active' : ''}`}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            acceptCompletion(item);
                          }}
                        >
                          <span className={`ps-ac-kind is-${item.kind}`}>{item.kind[0].toUpperCase()}</span>
                          <span className="ps-ac-label">{item.label}</span>
                          {item.signature && <span className="ps-ac-sig">{item.signature}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Bottom Debugger & Output Dock */}
            <section className={`ps-bottom${bottomOpen ? ' is-open' : ''}`}>
              <div className="ps-bottom-bar">
                <div className="ps-bottom-tabs">
                  <button
                    type="button"
                    className={`ps-bottom-tab${bottomTab === 'output' && bottomOpen ? ' active' : ''}`}
                    onClick={() => { setBottomTab('output'); setBottomOpen(true); }}
                  >
                    Saída ({snapshot.logs.length})
                  </button>
                  <button
                    type="button"
                    className={`ps-bottom-tab${bottomTab === 'errors' && bottomOpen ? ' active' : ''}`}
                    onClick={() => { setBottomTab('errors'); setBottomOpen(true); }}
                  >
                    <span>Erros</span>
                    {totalErrorCount > 0 && <span className="ps-tab-count is-err">{totalErrorCount}</span>}
                  </button>
                  <button
                    type="button"
                    className={`ps-bottom-tab${bottomTab === 'debug' && bottomOpen ? ' active' : ''}`}
                    onClick={() => { setBottomTab('debug'); setBottomOpen(true); }}
                  >
                    Debugger
                  </button>
                  <button
                    type="button"
                    className={`ps-bottom-tab${bottomTab === 'bytecode' && bottomOpen ? ' active' : ''}`}
                    onClick={() => { setBottomTab('bytecode'); setBottomOpen(true); }}
                  >
                    Bytecode ({bytecodeStats.ops} ops)
                  </button>
                </div>

                <div className="ps-bottom-actions">
                  <span className="ps-status-chip">
                    Ln {cursorInfo.line}, Col {cursorInfo.col} · {compileMs.toFixed(1)}ms · {bytecodeStats.bytes}B
                  </span>
                  {bottomTab === 'output' && (
                    <button
                      type="button"
                      className="ps-tool-btn is-icon"
                      title="Limpar saída"
                      onClick={() => {
                        getViewportRenderer()?.clearPsLogs?.();
                        setSnapshot((prev) => ({ ...prev, logs: [] }));
                      }}
                    >
                      <PrismIcons.Trash size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="ps-tool-btn is-icon"
                    title={bottomOpen ? 'Recolher painel' : 'Expandir painel'}
                    onClick={() => setBottomOpen((v) => !v)}
                  >
                    {bottomOpen ? <PrismIcons.ChevronDown size={13} /> : <PrismIcons.ChevronUp size={13} />}
                  </button>
                </div>
              </div>

              {bottomOpen && (
                <div className="ps-bottom-content">
                  {bottomTab === 'output' && (
                    <div className="ps-log-list">
                      {snapshot.logs.length === 0 ? (
                        <div className="ps-empty-hint">Nenhuma saída registrada. Use print(...) para depurar.</div>
                      ) : (
                        snapshot.logs.map((entry) => (
                          <div key={entry.id} className={`ps-log-row is-${entry.level}`}>
                            <span className="ps-log-src">[{entry.scriptName}]</span>
                            <span className="ps-log-msg">{entry.message}</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {bottomTab === 'errors' && (
                    <div className="ps-log-list">
                      {liveDiagnostics.length === 0 && runtimeErrorCount === 0 ? (
                        <div className="ps-empty-hint">Nenhum erro detectado no script atual.</div>
                      ) : (
                        <>
                          {liveDiagnostics.map((d, i) => (
                            <button
                              key={`${d.code}-${i}`}
                              type="button"
                              className={`ps-log-row is-${d.severity} ps-err-btn`}
                              onClick={() => jumpToLine(d.line)}
                            >
                              <span className="ps-log-src">[{d.code} · L{d.line}:{d.col}]</span>
                              <span className="ps-log-msg">{d.message}</span>
                            </button>
                          ))}
                          {Object.entries(snapshot.scriptErrors).map(([sid, msg]) => (
                            <div key={sid} className="ps-log-row is-error">
                              <span className="ps-log-src">[RUNTIME]</span>
                              <span className="ps-log-msg">{msg}</span>
                            </div>
                          ))}
                        </>
                      )}
                    </div>
                  )}

                  {bottomTab === 'debug' && (
                    <div className="ps-debug-grid">
                      <div className="ps-debug-controls">
                        <button
                          type="button"
                          className="ps-tool-btn"
                          disabled={!isPlaying}
                          onClick={() => getViewportRenderer()?.setPsPaused?.(!snapshot.paused)}
                        >
                          {snapshot.paused ? <PrismIcons.Play size={11} /> : <PrismIcons.Pause size={11} />}
                          <span>{snapshot.paused ? 'Continuar' : 'Pausar'}</span>
                        </button>
                        <button
                          type="button"
                          className="ps-tool-btn"
                          disabled={!isPlaying || !snapshot.paused}
                          onClick={() => getViewportRenderer()?.stepPsFrame?.()}
                        >
                          <PrismIcons.ArrowRight size={11} />
                          <span>Step Frame</span>
                        </button>
                        <span className="ps-status-chip">
                          {snapshot.activeScriptCount} ativos · {snapshot.frameCount} frames · {snapshot.lastFrameMs.toFixed(2)}ms
                        </span>
                      </div>

                      <div className="ps-debug-cols">
                        <div className="ps-debug-box">
                          <div className="ps-debug-title">Breakpoints ({activeBreakpoints.size})</div>
                          {activeBreakpoints.size === 0 ? (
                            <div className="ps-empty-hint">Clique na numeração de linha para adicionar.</div>
                          ) : (
                            [...activeBreakpoints].sort((a, b) => a - b).map((ln) => (
                              <button key={ln} type="button" className="ps-debug-row" onClick={() => jumpToLine(ln)}>
                                <span className="ps-bp-dot is-on" /> Linha {ln}
                              </button>
                            ))
                          )}
                        </div>

                        <div className="ps-debug-box">
                          <div className="ps-debug-title">Call Stack</div>
                          {snapshot.callStack.length === 0 ? (
                            <div className="ps-empty-hint">{snapshot.paused ? 'Sem pilha ativa.' : 'Pause em um breakpoint para inspecionar.'}</div>
                          ) : (
                            snapshot.callStack.slice().reverse().map((fr, i) => (
                              <div key={i} className="ps-debug-row">
                                <strong>{fr.functionName}</strong> — {fr.moduleName}:{fr.line}
                              </div>
                            ))
                          )}
                        </div>

                        <div className="ps-debug-box">
                          <div className="ps-debug-title">Variáveis Locais / Globais</div>
                          {snapshot.breakpointHit && snapshot.breakpointHit.locals.length > 0 ? (
                            snapshot.breakpointHit.locals.map((v, i) => (
                              <div key={i} className="ps-debug-row">
                                <span>{v.name}</span> <em>{v.type}</em> = <code>{v.value}</code>
                              </div>
                            ))
                          ) : (
                            snapshot.scripts
                              .filter((s) => !activeScript || s.id === activeScript.id)
                              .flatMap((s) => s.globals)
                              .slice(0, 20)
                              .map((v, i) => (
                                <div key={i} className="ps-debug-row">
                                  <span>{v.name}</span> <em>{v.type}</em> = <code>{v.value}</code>
                                </div>
                              ))
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {bottomTab === 'bytecode' && (
                    <pre className="ps-bytecode-view">
                      {bytecodeLines.join('\n')}
                    </pre>
                  )}
                </div>
              )}
            </section>
          </main>
        </div>
      </div>

      {/* Custom Native PRISM Context Menu */}
      {ctxMenu && (
        <div
          className="ps-ctx-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {ctxMenu.kind === 'file' && (
            <>
              <button
                type="button"
                className="ps-ctx-item"
                onClick={() => {
                  const p = ctxMenu.path;
                  setCtxMenu(null);
                  flushDraftToStore();
                  void openDiskPsInEditor(p);
                }}
              >
                <PrismIcons.Code size={12} /> Abrir no Editor
              </button>
              <button
                type="button"
                className="ps-ctx-item"
                onClick={() => {
                  const firstObj = selectedIds[0] ?? project?.objects[0]?.id ?? '';
                  setAttachModal({ path: ctxMenu.path, name: ctxMenu.name, objectId: firstObj });
                  setCtxMenu(null);
                }}
              >
                <PrismIcons.Link size={12} /> Anexar a objeto da cena…
              </button>
              {ctxMenu.linked?.target.kind === 'object' && (
                <button
                  type="button"
                  className="ps-ctx-item"
                  onClick={() => {
                    const t = ctxMenu.linked!.target as { kind: 'object'; objectId: ID };
                    detachPsScript(t.objectId, ctxMenu.linked!.script.id);
                    setCtxMenu(null);
                  }}
                >
                  <PrismIcons.LinkSlash size={12} /> Desanexar de &quot;{ctxMenu.linked.ownerLabel}&quot;
                </button>
              )}
              <button
                type="button"
                className="ps-ctx-item"
                onClick={() => {
                  setMoveModal({
                    path: ctxMenu.path,
                    name: ctxMenu.name,
                    dest: parentDirOf(ctxMenu.path),
                    linked: ctxMenu.linked,
                  });
                  setCtxMenu(null);
                }}
              >
                <PrismIcons.FolderArrowUpIn size={12} /> Mover para pasta…
              </button>
              <div className="ps-ctx-sep" />
              <button
                type="button"
                className="ps-ctx-item"
                onClick={() => {
                  setRenameInline({
                    path: ctxMenu.path,
                    kind: 'file',
                    value: ctxMenu.name,
                    linked: ctxMenu.linked,
                  });
                  setCtxMenu(null);
                }}
              >
                <PrismIcons.Pencil size={12} /> Renomear
              </button>
              <button
                type="button"
                className="ps-ctx-item is-danger"
                onClick={() => {
                  setDeleteModal({
                    kind: 'file',
                    path: ctxMenu.path,
                    name: ctxMenu.name,
                    linked: ctxMenu.linked,
                  });
                  setCtxMenu(null);
                }}
              >
                <PrismIcons.Trash size={12} /> Excluir
              </button>
            </>
          )}

          {(ctxMenu.kind === 'folder' || ctxMenu.kind === 'root') && (
            <>
              <button
                type="button"
                className="ps-ctx-item"
                onClick={() => {
                  const f = ctxMenu.path;
                  if (f) setExpandedFolders((prev) => new Set(prev).add(f));
                  setCreateInline({ kind: 'script', folder: f, value: '' });
                  setCtxMenu(null);
                }}
              >
                <PrismIcons.FilePlus size={12} /> Novo Script (.ps) aqui
              </button>
              <button
                type="button"
                className="ps-ctx-item"
                onClick={() => {
                  const f = ctxMenu.path;
                  if (f) setExpandedFolders((prev) => new Set(prev).add(f));
                  setCreateInline({ kind: 'folder', folder: f, value: '' });
                  setCtxMenu(null);
                }}
              >
                <PrismIcons.FolderPlus size={12} /> Nova Pasta aqui
              </button>
              {ctxMenu.kind === 'folder' && (
                <>
                  <div className="ps-ctx-sep" />
                  <button
                    type="button"
                    className="ps-ctx-item"
                    onClick={() => {
                      setRenameInline({
                        path: ctxMenu.path,
                        kind: 'folder',
                        value: ctxMenu.name,
                      });
                      setCtxMenu(null);
                    }}
                  >
                    <PrismIcons.Pencil size={12} /> Renomear pasta
                  </button>
                  <button
                    type="button"
                    className="ps-ctx-item is-danger"
                    onClick={() => {
                      setDeleteModal({
                        kind: 'folder',
                        path: ctxMenu.path,
                        name: ctxMenu.name,
                      });
                      setCtxMenu(null);
                    }}
                  >
                    <PrismIcons.Trash size={12} /> Excluir pasta
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* Move .ps to folder Modal */}
      {moveModal && (
        <Modal
          title={`Mover ${moveModal.name}`}
          maxWidth="380px"
          onClose={() => setMoveModal(null)}
          footer={
            <>
              <button type="button" className="btn small" onClick={() => setMoveModal(null)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn small primary"
                onClick={() => {
                  const m = moveModal;
                  setMoveModal(null);
                  void performMovePsToFolder(m.path, m.dest, m.linked);
                }}
              >
                Mover
              </button>
            </>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
              Origem: res://{moveModal.path}
            </div>
            <SelectField
              size="sm"
              searchable={fsFolders.length > 5}
              value={moveModal.dest}
              options={[
                { value: '', label: 'res:// (Raiz)' },
                ...fsFolders.map((f) => ({ value: f, label: `res://${f}` })),
              ]}
              onChange={(v) => setMoveModal((m) => (m ? { ...m, dest: v } : null))}
            />
          </div>
        </Modal>
      )}

      {/* Attach .ps to Scene Object Modal */}
      {attachModal && (
        <Modal
          title={`Anexar ${attachModal.name}`}
          maxWidth="380px"
          onClose={() => setAttachModal(null)}
          footer={
            <>
              <button type="button" className="btn small" onClick={() => setAttachModal(null)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn small primary"
                disabled={!attachModal.objectId}
                onClick={() => {
                  const a = attachModal;
                  setAttachModal(null);
                  if (a.objectId) void attachDiskPsToObject(a.path, a.objectId);
                }}
              >
                Anexar ao Objeto
              </button>
            </>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
              Arquivo: res://{attachModal.path}
            </div>
            {(project?.objects.length ?? 0) === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                Nenhum objeto disponível na cena atual. Crie um objeto na Hierarquia primeiro.
              </div>
            ) : (
              <SelectField
                size="sm"
                searchable={(project?.objects.length ?? 0) > 5}
                value={attachModal.objectId}
                options={(project?.objects ?? []).map((o) => ({
                  value: o.id,
                  label: o.name,
                  hint: o.kind,
                }))}
                onChange={(v) => setAttachModal((a) => (a ? { ...a, objectId: v } : null))}
              />
            )}
          </div>
        </Modal>
      )}

      {/* Delete confirmation Modal */}
      {deleteModal && (
        <Modal
          title={deleteModal.kind === 'folder' ? 'Excluir Pasta' : 'Excluir Script (.ps)'}
          maxWidth="380px"
          onClose={() => setDeleteModal(null)}
          footer={
            <>
              <button type="button" className="btn small" onClick={() => setDeleteModal(null)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn small danger"
                onClick={() => void confirmDeleteEntry()}
              >
                Excluir
              </button>
            </>
          }
        >
          <div style={{ fontSize: 12, color: 'var(--text-2)', lineHeight: 1.5 }}>
            Confirmar exclusão permanente de <strong className="mono">res://{deleteModal.path}</strong>?
            {deleteModal.kind === 'file'
              ? ' O arquivo será removido do disco e desanexado da cena.'
              : ' Todos os arquivos e scripts dentro desta pasta também serão removidos.'}
          </div>
        </Modal>
      )}
    </div>
  );
}
