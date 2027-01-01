import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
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
import type { ID, PrismScriptAsset, PrismScriptRunContext } from '../../types';
import { usePlatformInput } from '../../lib/uiMode';

type ScriptTarget = { kind: 'object'; objectId: ID } | { kind: 'project' };
type OutputTab = 'output' | 'errors' | 'debug' | 'bytecode';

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

const CONTEXT_META: Record<PrismScriptRunContext, { label: string; short: string; cls: string }> = {
  client: { label: 'Cliente (Isolado)', short: 'CLIENT', cls: 'is-client' },
  server: { label: 'Servidor (Isolado)', short: 'SERVER', cls: 'is-server' },
  shared: { label: 'Compartilhado (Ambos)', short: 'SHARED', cls: 'is-shared' },
};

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
  const selectedIds = useStudio((s) => s.selection.objectIds);
  const notify = useStudio((s) => s.log);

  const isPlaying = usePlayMode((s) => s.status === 'playing');
  const startPlay = usePlayMode((s) => s.play);
  const stopPlay = usePlayMode((s) => s.stop);
  const { showKeyboardCommands: showKbd } = usePlatformInput();
  const wordWrap = useSettings((s) => s.scriptEditor?.wordWrap ?? false);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [explorerQuery, setExplorerQuery] = useState('');
  const [projectGroupOpen, setProjectGroupOpen] = useState(true);
  const [objectsGroupOpen, setObjectsGroupOpen] = useState(true);
  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const [bottomTab, setBottomTab] = useState<OutputTab>('output');
  const [bottomOpen, setBottomOpen] = useState(true);
  const [snapshot, setSnapshot] = useState<PsDebugSnapshot>(EMPTY_SNAPSHOT);
  const [compileMs, setCompileMs] = useState<number>(0);
  const [bytecodeStats, setBytecodeStats] = useState<{ ops: number; bytes: number }>({ ops: 0, bytes: 0 });
  const [localBreakpoints, setLocalBreakpoints] = useState<Record<string, number[]>>({});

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

  const filteredScripts = useMemo(() => {
    const q = explorerQuery.trim().toLowerCase();
    if (!q) return allScripts;
    return allScripts.filter(
      (i) => i.script.name.toLowerCase().includes(q) || i.ownerLabel.toLowerCase().includes(q),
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
  const activeModuleName = activeScript?.name || 'script.ps';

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
    (runContext: PrismScriptRunContext = 'shared', forceProject = false) => {
      flushDraftToStore();
      const target: ScriptTarget =
        !forceProject && selectedIds.length > 0
          ? { kind: 'object', objectId: selectedIds[0] }
          : { kind: 'project' };
      const id = addPsScript(target, { runContext });
      if (id) {
        setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      }
    },
    [addPsScript, flushDraftToStore, selectedIds],
  );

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
      if (e.key === 'Escape' && !findOpen && !acOpen) {
        flushDraftToStore();
        closePsEditor();
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [psEditorOpen, findOpen, acOpen, flushDraftToStore, closePsEditor]);

  if (!psEditorOpen) return null;

  const targetSelectValue =
    activeEntry?.target.kind === 'object' ? activeEntry.target.objectId : '__project__';
  const liveDiagnostics = liveCheck?.diagnostics ?? [];
  const runtimeErrorCount = Object.keys(snapshot.scriptErrors).length;
  const totalErrorCount = liveDiagnostics.filter((d) => d.severity === 'error').length + runtimeErrorCount;

  const renderScriptRow = (item: ListedScript) => {
    const isActive = activeScript?.id === item.script.id;
    const hasErr =
      item.script.compileValid === false || Boolean(snapshot.scriptErrors[item.script.id]);
    const meta = CONTEXT_META[item.script.runContext];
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
      >
        <PrismIcons.FileCode size={13} className="ps-script-row-ico" />
        <div className="ps-script-row-main">
          <span className="ps-script-row-name">{item.script.name}</span>
          <span className="ps-script-row-sub">
            {item.ownerLabel} · <em className={`ps-ctx-tag ${meta.cls}`}>{meta.short}</em>
          </span>
        </div>
        {hasErr && <span className="ps-err-dot" title="Erro de compilação ou execução" />}
        <button
          type="button"
          className="ps-row-del"
          title="Excluir script"
          aria-label={`Excluir ${item.script.name}`}
          onClick={(e) => {
            e.stopPropagation();
            deletePsScript(item.target, item.script.id);
            setOpenTabIds((prev) => prev.filter((id) => id !== item.script.id));
          }}
        >
          <PrismIcons.Trash size={12} />
        </button>
      </div>
    );
  };

  return (
    <div className="ps-overlay" role="dialog" aria-label="Editor de código PRISM Script">
      <div className="ps-shell">
        {/* Top Ribbon */}
        <header className="ps-ribbon">
          <div className="ps-ribbon-group">
            <button
              type="button"
              className={`ps-rbs-iconbtn${sidebarOpen ? ' is-active' : ''}`}
              onClick={() => setSidebarOpen((v) => !v)}
              title="Alternar explorador de scripts"
              aria-label="Alternar explorador de scripts"
            >
              <PrismIcons.PanelLeft size={15} />
            </button>
            <span className="ps-brand-badge">
              <PrismIcons.Code size={13} />
              PRISM Script (PS)
            </span>
            <button
              type="button"
              className={`ps-rbs-btn${isPlaying ? ' is-stop' : ' is-play'}`}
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
              {isPlaying ? <PrismIcons.Stop size={12} /> : <PrismIcons.Play size={12} />}
              <span>{isPlaying ? 'Parar' : 'Play'}</span>
            </button>
            <button
              type="button"
              className="ps-rbs-btn"
              onClick={handleSaveAndReload}
              disabled={!activeScript}
              title={showKbd ? 'Compilar, salvar e aplicar hot-reload (Ctrl+S)' : 'Compilar e aplicar'}
            >
              <PrismIcons.Refresh size={12} />
              <span>Compilar</span>
            </button>
            <button
              type="button"
              className={`ps-rbs-iconbtn${findOpen ? ' is-active' : ''}`}
              onClick={() => {
                setFindOpen((v) => !v);
                requestAnimationFrame(() => findInputRef.current?.focus());
              }}
              title={showKbd ? 'Localizar no script (Ctrl+F)' : 'Localizar'}
              aria-label="Localizar"
            >
              <PrismIcons.Search size={14} />
            </button>
          </div>

          {activeScript && activeEntry && (
            <div className="ps-ribbon-group ps-ribbon-center">
              <input
                className="ps-name-input"
                value={activeScript.name}
                aria-label="Nome do arquivo .ps"
                onChange={(e) =>
                  updatePsScript(activeEntry.target, activeScript.id, { name: e.target.value }, true)
                }
              />

              <select
                className="select ps-ctx-select"
                value={targetSelectValue}
                aria-label="Objeto anexado ao script"
                onChange={(e) => {
                  const val = e.target.value;
                  flushDraftToStore();
                  reassignPsScript(
                    activeEntry.target,
                    activeScript.id,
                    val === '__project__' ? { kind: 'project' } : { kind: 'object', objectId: val },
                  );
                }}
              >
                <option value="__project__">Projeto Global</option>
                {(project?.objects ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.kind})
                  </option>
                ))}
              </select>

              <select
                className="select ps-ctx-select"
                value={activeScript.runContext}
                aria-label="Contexto de execução"
                onChange={(e) =>
                  updatePsScript(
                    activeEntry.target,
                    activeScript.id,
                    { runContext: e.target.value as PrismScriptRunContext },
                    false,
                  )
                }
              >
                <option value="client">CLIENT (Isolado)</option>
                <option value="server">SERVER (Isolado)</option>
                <option value="shared">SHARED (Ambos)</option>
              </select>

              <label className="ps-enable-pill" title="Ativar ou desativar script no Play Mode">
                <input
                  type="checkbox"
                  checked={activeScript.enabled}
                  onChange={(e) =>
                    updatePsScript(activeEntry.target, activeScript.id, { enabled: e.target.checked }, false)
                  }
                />
                <span>{activeScript.enabled ? 'Ativo' : 'Pausado'}</span>
              </label>
            </div>
          )}

          <div className="ps-ribbon-group">
            <span className="ps-vm-chip-group" title="Estado das VMs PRISM Script (Cliente / Servidor)">
              <span className={`ps-vm-chip${snapshot.clientVmActive ? ' is-on' : ''}`}>
                <span className="ps-dot" /> C
              </span>
              <span className={`ps-vm-chip${snapshot.serverVmActive ? ' is-on' : ''}`}>
                <span className="ps-dot" /> S
              </span>
            </span>
            <button
              type="button"
              className="ps-rbs-iconbtn"
              onClick={() => {
                flushDraftToStore();
                closePsEditor();
              }}
              title={showKbd ? 'Fechar editor PRISM Script (Esc)' : 'Fechar editor PRISM Script'}
              aria-label="Fechar editor PRISM Script"
            >
              <PrismIcons.Xmark size={16} />
            </button>
          </div>
        </header>

        {/* Main IDE Split */}
        <div className="ps-body">
          {sidebarOpen && (
            <aside className="ps-sidebar">
              <div className="ps-sidebar-head">
                <span>Scripts (.ps)</span>
                <button
                  type="button"
                  className="ps-rbs-iconbtn is-accent"
                  onClick={() => handleCreateScript('shared', false)}
                  title="Novo script PRISM Script (.ps)"
                  aria-label="Novo script PRISM Script"
                >
                  <PrismIcons.Plus size={14} />
                </button>
              </div>

              <div className="ps-explorer-search">
                <PrismIcons.Search size={12} className="ps-explorer-search-ico" />
                <input
                  value={explorerQuery}
                  onChange={(e) => setExplorerQuery(e.target.value)}
                  placeholder="Filtrar scripts..."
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

              <div className="ps-sidebar-list">
                <div className="row between" style={{ paddingRight: 6 }}>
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
                    className="ps-rbs-iconbtn"
                    style={{ width: 20, height: 20 }}
                    title="Novo script global"
                    onClick={() => handleCreateScript('shared', true)}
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

                <div className="row between" style={{ paddingRight: 6, marginTop: 8 }}>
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
                    <span>{item.script.name}</span>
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
                  className={`ps-rbs-iconbtn${findCaseSensitive ? ' is-active' : ''}`}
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
                  className="ps-rbs-iconbtn"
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
                  className="ps-rbs-iconbtn"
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
                <button type="button" className="ps-rbs-iconbtn" onClick={() => setFindOpen(false)}>
                  <PrismIcons.Xmark size={13} />
                </button>
              </div>
            )}

            {/* Code Editor Surface */}
            {!activeScript ? (
              <div className="ps-empty-workspace">
                <PrismIcons.Code size={32} />
                <p>Nenhum script PRISM Script aberto.</p>
                <button type="button" className="ps-rbs-btn is-play" onClick={() => handleCreateScript('shared', true)}>
                  <PrismIcons.Plus size={13} />
                  <span>Criar script .ps</span>
                </button>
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
                    Erros {totalErrorCount > 0 && <span className="ps-tab-badge is-err">{totalErrorCount}</span>}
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
                      className="ps-rbs-iconbtn"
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
                    className="ps-rbs-iconbtn"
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
                          className="ps-rbs-btn"
                          disabled={!isPlaying}
                          onClick={() => getViewportRenderer()?.setPsPaused?.(!snapshot.paused)}
                        >
                          {snapshot.paused ? <PrismIcons.Play size={11} /> : <PrismIcons.Pause size={11} />}
                          <span>{snapshot.paused ? 'Continuar' : 'Pausar'}</span>
                        </button>
                        <button
                          type="button"
                          className="ps-rbs-btn"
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
    </div>
  );
}
