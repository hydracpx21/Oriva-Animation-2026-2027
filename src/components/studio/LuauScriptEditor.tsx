import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { usePlayMode } from '../../store/playMode';
import { getViewportRenderer } from '../../engine/render/bridge';
import {
  compileLuauScript,
  normalizeLuauSource,
  parseLuauErrorLine,
  type LuauDebugSnapshot,
} from '../../engine/luau/LuauRuntime';
import {
  LUAU_COMPLETIONS,
  LUAU_TEMPLATES,
  tokenizeLuauSource,
  type LuauCompletionItem,
  type LuauToken,
} from '../../engine/luau/luauLanguage';
import type { ID, LuauScriptAsset, LuauScriptRunContext } from '../../types';
import { usePlatformInput } from '../../lib/uiMode';

type ScriptTarget = { kind: 'object'; objectId: ID } | { kind: 'project' };
type OutputTab = 'output' | 'errors' | 'debug';

interface ListedScript {
  script: LuauScriptAsset;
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

const CONTEXT_META: Record<LuauScriptRunContext, { label: string; short: string; cls: string }> = {
  client: { label: 'Cliente (Isolado)', short: 'CLIENT', cls: 'is-client' },
  server: { label: 'Servidor (Isolado)', short: 'SERVER', cls: 'is-server' },
  shared: { label: 'Compartilhado (Ambos)', short: 'SHARED', cls: 'is-shared' },
};

const EMPTY_SNAPSHOT: LuauDebugSnapshot = {
  running: false,
  ready: false,
  clientVmActive: false,
  serverVmActive: false,
  activeScriptCount: 0,
  errorCount: 0,
  logs: [],
  scriptErrors: {},
};

function parseErrorLine(msg?: string | null): number | null {
  if (!msg) return null;
  const parsed = parseLuauErrorLine(msg);
  return parsed ?? null;
}

function getWordPrefixAtCursor(text: string, caret: number): { prefix: string; start: number } {
  let start = caret;
  while (start > 0 && /[a-zA-Z0-9_.:]/.test(text[start - 1])) {
    start--;
  }
  return { prefix: text.slice(start, caret), start };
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
  const stripped = lineBeforeCaret.replace(/--.*$/, '').trim();
  if (!stripped) return false;
  if (/\b(then|do|else|repeat)\s*$/.test(stripped)) return true;
  if (/[\{\(]\s*$/.test(stripped)) return true;
  if (/\bfunction\b[^)]*\)\s*$/.test(stripped) && !/\bend\b\s*$/.test(stripped)) return true;
  return false;
}

function renderTokenWithMatches(
  tokens: LuauToken[],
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
      <span key={ti} className={`luau-tok-${tok.type}`}>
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
          <span key={`${ti}-a-${pos}`} className={`luau-tok-${tok.type}`}>
            {tok.text.slice(pos - tokStart, m.start - tokStart)}
          </span>,
        );
      }
      const hitStart = Math.max(pos, m.start);
      const hitEnd = Math.min(tokEnd, m.end);
      nodes.push(
        <mark
          key={`${ti}-m-${hitStart}`}
          className={`luau-tok-${tok.type} luau-find-hit${m.isCurrent ? ' is-current' : ''}`}
        >
          {tok.text.slice(hitStart - tokStart, hitEnd - tokStart)}
        </mark>,
      );
      pos = hitEnd;
    }
    if (pos < tokEnd) {
      nodes.push(
        <span key={`${ti}-z-${pos}`} className={`luau-tok-${tok.type}`}>
          {tok.text.slice(pos - tokStart)}
        </span>,
      );
    }
    cursor = tokEnd;
  }
  return nodes;
}

export function LuauScriptEditor() {
  const open = useStudio((s) => s.luauEditorOpen);
  const editorTarget = useStudio((s) => s.luauEditorTarget);
  const project = useStudio((s) => s.project);
  const selectedIds = useStudio((s) => s.selection.objectIds);
  const closeLuauEditor = useStudio((s) => s.closeLuauEditor);
  const openLuauEditor = useStudio((s) => s.openLuauEditor);
  const addLuauScript = useStudio((s) => s.addLuauScript);
  const updateLuauScript = useStudio((s) => s.updateLuauScript);
  const deleteLuauScript = useStudio((s) => s.deleteLuauScript);

  const playStatus = usePlayMode((s) => s.status);
  const play = usePlayMode((s) => s.play);
  const stop = usePlayMode((s) => s.stop);
  const { showKeyboardCommands: showKbd, showMouseCommands: showMouse } = usePlatformInput();

  // Studio layout controls (collapse Explorer by default on compact mobile screens)
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 820 : true,
  );
  const [projectGroupOpen, setProjectGroupOpen] = useState(true);
  const [objectsGroupOpen, setObjectsGroupOpen] = useState(true);
  const [explorerQuery, setExplorerQuery] = useState('');
  const [openTabIds, setOpenTabIds] = useState<ID[]>([]);
  const [outputTab, setOutputTab] = useState<OutputTab>('output');
  const [outputOpen, setOutputOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 820 : true,
  );
  const [outputFilter, setOutputFilter] = useState('');

  // Mobile soft-keyboard / visualViewport tracking
  const [viewportBox, setViewportBox] = useState<{ height: number | null; keyboardOpen: boolean }>({
    height: null,
    keyboardOpen: false,
  });

  // Compile & runtime state
  const [snapshot, setSnapshot] = useState<LuauDebugSnapshot>(EMPTY_SNAPSHOT);
  const [compiling, setCompiling] = useState(false);
  const [compileNotice, setCompileNotice] = useState<string | null>(null);
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [showTemplateMenu, setShowTemplateMenu] = useState(false);
  const [breakpoints, setBreakpoints] = useState<Record<string, number[]>>({});
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });

  // Find bar (Ctrl+F)
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findMatchIdx, setFindMatchIdx] = useState(0);

  // Autocomplete state
  const [acOpen, setAcOpen] = useState(false);
  const [acItems, setAcItems] = useState<LuauCompletionItem[]>([]);
  const [acIndex, setAcIndex] = useState(0);
  const [acReplaceStart, setAcReplaceStart] = useState(0);
  const [acPos, setAcPos] = useState<{ top: number; left: number }>({ top: 36, left: 64 });

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const gutterInnerRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const tplMenuRef = useRef<HTMLDivElement>(null);
  const outputBodyRef = useRef<HTMLDivElement>(null);

  // Local draft buffer + IME + Undo/Redo refs (keeps textarea fast & immune to store structuredClone lag)
  const [draftSource, setDraftSource] = useState('');
  const draftRef = useRef('');
  const activeEntryRef = useRef<ListedScript | null>(null);
  const lastCommittedRef = useRef<{ scriptId: string | null; source: string }>({
    scriptId: null,
    source: '',
  });
  const flushTimerRef = useRef<number | null>(null);
  const compileTimerRef = useRef<number | null>(null);
  const compileSeqRef = useRef(0);
  const isComposingRef = useRef(false);
  const metricsRef = useRef<{ lineHeight: number; charWidth: number }>({
    lineHeight: 20,
    charWidth: 7.5,
  });

  // Per-script undo/redo stacks (stores snapshots for both native & programmatic edits)
  const undoMapRef = useRef<Map<string, { stack: UndoEntry[]; index: number }>>(new Map());

  // Collect all scripts from project & scene objects
  const listed = useMemo<ListedScript[]>(() => {
    if (!project) return [];
    const items: ListedScript[] = [];
    for (const sc of project.luauScripts ?? []) {
      items.push({ script: sc, target: { kind: 'project' }, ownerLabel: 'Projeto Global' });
    }
    for (const obj of project.objects) {
      for (const sc of obj.luauScripts ?? []) {
        items.push({ script: sc, target: { kind: 'object', objectId: obj.id }, ownerLabel: obj.name });
      }
    }
    return items;
  }, [project]);

  const listedMap = useMemo(() => {
    const map = new Map<ID, ListedScript>();
    for (const item of listed) map.set(item.script.id, item);
    return map;
  }, [listed]);

  const filteredListed = useMemo(() => {
    const q = explorerQuery.trim().toLowerCase();
    if (!q) return listed;
    return listed.filter(
      (i) => i.script.name.toLowerCase().includes(q) || i.ownerLabel.toLowerCase().includes(q),
    );
  }, [listed, explorerQuery]);

  const projectItems = useMemo(
    () => filteredListed.filter((i) => i.target.kind === 'project'),
    [filteredListed],
  );
  const objectItems = useMemo(
    () => filteredListed.filter((i) => i.target.kind === 'object'),
    [filteredListed],
  );

  // Resolve active script
  const activeEntry = useMemo<ListedScript | null>(() => {
    if (!editorTarget) return listed[0] ?? null;
    if (editorTarget.scriptId) {
      const exact = listedMap.get(editorTarget.scriptId);
      if (exact) return exact;
    }
    if (editorTarget.kind === 'object') {
      const objMatch = listed.find(
        (i) => i.target.kind === 'object' && i.target.objectId === editorTarget.objectId,
      );
      if (objMatch) return objMatch;
    } else {
      const projMatch = listed.find((i) => i.target.kind === 'project');
      if (projMatch) return projMatch;
    }
    return listed[0] ?? null;
  }, [editorTarget, listed, listedMap]);

  const activeScript = activeEntry?.script ?? null;
  activeEntryRef.current = activeEntry;

  const measureEditorMetrics = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const cs = window.getComputedStyle(ta);
    const lh = parseFloat(cs.lineHeight) || 20;
    let cw = 7.5;
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.font = `${cs.fontSize} ${cs.fontFamily}`;
        const w = ctx.measureText('MMMMMMMMMM').width;
        if (w > 0) cw = w / 10;
      }
    } catch {
      // Fallback to 7.5
    }
    metricsRef.current = { lineHeight: lh, charWidth: cw };
  }, []);

  const syncScroll = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const sl = ta.scrollLeft;
    const st = ta.scrollTop;
    if (highlightRef.current) {
      highlightRef.current.style.transform = `translate3d(${-sl}px, ${-st}px, 0)`;
    }
    if (gutterInnerRef.current) {
      gutterInnerRef.current.style.transform = `translate3d(0px, ${-st}px, 0)`;
    }
  }, []);

  const flushDraftToStore = useCallback(
    (entry: ListedScript | null = activeEntryRef.current) => {
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (!entry) return;
      const curText = draftRef.current;
      if (
        lastCommittedRef.current.scriptId === entry.script.id &&
        lastCommittedRef.current.source === curText
      ) {
        return;
      }
      lastCommittedRef.current = { scriptId: entry.script.id, source: curText };
      updateLuauScript(entry.target, entry.script.id, { source: curText }, true);
    },
    [updateLuauScript],
  );

  const runLiveCompile = useCallback(
    async (
      sourceText: string,
      target: ScriptTarget,
      scriptId: ID,
      scriptName: string,
      showUserNotice: boolean,
    ) => {
      const seq = ++compileSeqRef.current;
      if (showUserNotice) {
        setCompiling(true);
        setCompileNotice(null);
      }
      const res = await compileLuauScript(sourceText, scriptName);
      if (seq !== compileSeqRef.current && !showUserNotice) return res;

      updateLuauScript(
        target,
        scriptId,
        {
          lastCompiledAt: Date.now(),
          compileValid: res.valid,
          compileError: res.valid ? null : (res.error ?? 'Erro de compilação Luau.'),
        },
        false,
      );

      if (showUserNotice) {
        setCompiling(false);
        if (res.valid) {
          setCompileNotice('Compilado sem erros (Luau WASM oficial).');
        } else {
          setCompileNotice(res.error ?? 'Erro de compilação Luau.');
          setOutputOpen(true);
          setOutputTab('errors');
        }
      }
      return res;
    },
    [updateLuauScript],
  );

  const scheduleSourceSyncAndCompile = useCallback(
    (nextText: string, entry: ListedScript) => {
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
      }
      flushTimerRef.current = window.setTimeout(() => {
        flushTimerRef.current = null;
        if (activeEntryRef.current?.script.id === entry.script.id) {
          lastCommittedRef.current = { scriptId: entry.script.id, source: nextText };
          updateLuauScript(entry.target, entry.script.id, { source: nextText }, true);
        }
      }, 220);

      if (compileTimerRef.current !== null) {
        window.clearTimeout(compileTimerRef.current);
      }
      compileTimerRef.current = window.setTimeout(() => {
        compileTimerRef.current = null;
        void runLiveCompile(nextText, entry.target, entry.script.id, entry.script.name, false);
      }, 320);
    },
    [runLiveCompile, updateLuauScript],
  );

  const ensureUndoHistory = useCallback((scriptId: string, initialText: string) => {
    let rec = undoMapRef.current.get(scriptId);
    if (!rec) {
      rec = {
        stack: [{ value: initialText, start: 0, end: 0, ts: 0 }],
        index: 0,
      };
      undoMapRef.current.set(scriptId, rec);
    }
    return rec;
  }, []);

  const recordUndoSnapshot = useCallback(
    (scriptId: string, value: string, start: number, end: number, force = false) => {
      const rec = ensureUndoHistory(scriptId, value);
      const current = rec.stack[rec.index];
      if (current && current.value === value) {
        current.start = start;
        current.end = end;
        return;
      }
      const now = Date.now();
      const canCoalesce =
        !force &&
        rec.index === rec.stack.length - 1 &&
        rec.index > 0 &&
        now - current.ts < 450 &&
        Math.abs(value.length - current.value.length) <= 2 &&
        !value.includes('\n');

      if (canCoalesce) {
        rec.stack[rec.index] = { value, start, end, ts: now };
        return;
      }
      const trimmed = rec.stack.slice(0, rec.index + 1);
      trimmed.push({ value, start, end, ts: now });
      if (trimmed.length > 120) trimmed.shift();
      rec.stack = trimmed;
      rec.index = trimmed.length - 1;
    },
    [ensureUndoHistory],
  );

  // Sync draft when switching scripts or external template updates
  useEffect(() => {
    if (!activeScript || !activeEntry) {
      draftRef.current = '';
      setDraftSource('');
      return;
    }
    const normalized = normalizeLuauSource(activeScript.source);
    const isScriptChanged = lastCommittedRef.current.scriptId !== activeScript.id;
    const isExternalChange =
      !isScriptChanged &&
      normalized !== lastCommittedRef.current.source &&
      normalized !== draftRef.current;

    if (isScriptChanged || isExternalChange) {
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (compileTimerRef.current !== null) {
        window.clearTimeout(compileTimerRef.current);
        compileTimerRef.current = null;
      }
      draftRef.current = normalized;
      setDraftSource(normalized);
      lastCommittedRef.current = { scriptId: activeScript.id, source: normalized };
      ensureUndoHistory(activeScript.id, normalized);
      setCompileNotice(null);
      setAcOpen(false);
      setFindMatchIdx(0);
      setCursorPos({ line: 1, col: 1 });
      requestAnimationFrame(() => {
        measureEditorMetrics();
        if (textareaRef.current) {
          textareaRef.current.scrollTop = 0;
          textareaRef.current.scrollLeft = 0;
          syncScroll();
        }
      });
      // Always validate on open with real Luau compiler so valid scripts never stay falsely marked
      void runLiveCompile(
        normalized,
        activeEntry.target,
        activeScript.id,
        activeScript.name,
        false,
      );
    }
  }, [
    activeScript?.id,
    activeScript?.source,
    activeEntry,
    ensureUndoHistory,
    measureEditorMetrics,
    runLiveCompile,
    syncScroll,
  ]);

  // Flush pending draft on unmount or when editor closes
  useEffect(() => {
    if (!open) {
      flushDraftToStore();
    }
  }, [open, flushDraftToStore]);

  // Track mobile visualViewport height so soft keyboard never crushes code surface
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const vv = window.visualViewport;
    const updateVv = () => {
      measureEditorMetrics();
      if (!vv) return;
      const kbOpen = window.innerHeight - vv.height > 120;
      setViewportBox({ height: Math.round(vv.height), keyboardOpen: kbOpen });
    };
    updateVv();
    vv?.addEventListener('resize', updateVv);
    window.addEventListener('resize', updateVv);
    return () => {
      vv?.removeEventListener('resize', updateVv);
      window.removeEventListener('resize', updateVv);
    };
  }, [open, measureEditorMetrics]);

  // Keep open tabs synced with existing scripts and newly selected script
  useEffect(() => {
    setOpenTabIds((prev) => {
      const valid = prev.filter((id) => listedMap.has(id));
      if (activeScript && !valid.includes(activeScript.id)) {
        return [...valid, activeScript.id];
      }
      return valid.length === prev.length ? prev : valid;
    });
  }, [activeScript?.id, listedMap]);

  const activeLines = useMemo(() => draftSource.split('\n'), [draftSource]);
  const lineOffsets = useMemo(() => {
    const offsets: number[] = [];
    let pos = 0;
    for (const line of activeLines) {
      offsets.push(pos);
      pos += line.length + 1;
    }
    return offsets;
  }, [activeLines]);

  const tokenizedLines = useMemo(() => tokenizeLuauSource(activeLines), [activeLines]);

  const activeBreakpoints = useMemo(
    () => (activeScript ? breakpoints[activeScript.id] ?? [] : []),
    [activeScript, breakpoints],
  );

  const activeCompileErrLine = useMemo(
    () => (activeScript && activeScript.compileValid === false ? parseErrorLine(activeScript.compileError) : null),
    [activeScript],
  );

  const activeRuntimeErr = activeScript ? snapshot.scriptErrors[activeScript.id] : undefined;
  const activeRuntimeErrLine = useMemo(() => parseErrorLine(activeRuntimeErr), [activeRuntimeErr]);
  const errorLine = activeCompileErrLine ?? activeRuntimeErrLine;

  // Search matches inside active script
  const findMatches = useMemo(() => {
    if (!findOpen || !activeScript || !findQuery) return [];
    return findMatchesInSource(draftSource, findQuery, findCaseSensitive);
  }, [findOpen, activeScript?.id, draftSource, findQuery, findCaseSensitive]);

  const clampedMatchIdx = findMatches.length > 0 ? findMatchIdx % findMatches.length : -1;

  // Poll Luau runtime debug snapshot while open
  useEffect(() => {
    if (!open) return;
    const readSnap = () => {
      const r = getViewportRenderer();
      if (r) setSnapshot(r.getLuauDebugSnapshot());
    };
    readSnap();
    const id = window.setInterval(readSnap, 250);
    return () => window.clearInterval(id);
  }, [open]);

  // Auto-scroll output panel when new logs arrive
  useEffect(() => {
    if (outputTab !== 'output' || !outputOpen) return;
    const el = outputBodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [snapshot.logs.length, outputTab, outputOpen]);

  // Close dropdown menus on outside click
  useEffect(() => {
    if (!showNewMenu && !showTemplateMenu) return;
    const onDown = (e: PointerEvent) => {
      if (showNewMenu && newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) {
        setShowNewMenu(false);
      }
      if (showTemplateMenu && tplMenuRef.current && !tplMenuRef.current.contains(e.target as Node)) {
        setShowTemplateMenu(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [showNewMenu, showTemplateMenu]);

  // Global keyboard shortcuts while editor is open (Ctrl+F, Escape)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => findInputRef.current?.focus());
        return;
      }
      if (e.key === 'Escape') {
        if (acOpen) {
          setAcOpen(false);
        } else if (findOpen) {
          setFindOpen(false);
          textareaRef.current?.focus();
        } else if (showNewMenu || showTemplateMenu) {
          setShowNewMenu(false);
          setShowTemplateMenu(false);
        } else {
          flushDraftToStore();
          closeLuauEditor();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, acOpen, findOpen, showNewMenu, showTemplateMenu, closeLuauEditor, flushDraftToStore]);

  // Aggregate compile & runtime errors
  const allErrors = useMemo(() => {
    const list: Array<{
      scriptId: ID;
      scriptName: string;
      kind: 'compile' | 'runtime';
      message: string;
      line: number | null;
    }> = [];
    for (const item of listed) {
      const sourceForCheck =
        activeScript?.id === item.script.id ? draftSource : item.script.source;
      if (
        item.script.compileValid === false &&
        item.script.compileError &&
        sourceForCheck !== undefined
      ) {
        list.push({
          scriptId: item.script.id,
          scriptName: item.script.name,
          kind: 'compile',
          message: item.script.compileError,
          line: parseErrorLine(item.script.compileError),
        });
      }
      const rtErr = snapshot.scriptErrors[item.script.id];
      if (rtErr) {
        list.push({
          scriptId: item.script.id,
          scriptName: item.script.name,
          kind: 'runtime',
          message: rtErr,
          line: parseErrorLine(rtErr),
        });
      }
    }
    return list;
  }, [listed, snapshot.scriptErrors, activeScript?.id, draftSource]);

  const filteredLogs = useMemo(() => {
    const q = outputFilter.trim().toLowerCase();
    if (!q) return snapshot.logs;
    return snapshot.logs.filter(
      (l) => l.message.toLowerCase().includes(q) || l.scriptName.toLowerCase().includes(q),
    );
  }, [snapshot.logs, outputFilter]);

  const totalBreakpoints = Object.values(breakpoints).reduce((acc, arr) => acc + arr.length, 0);

  if (!open || !project) return null;

  const selectScriptEntry = (entry: ListedScript) => {
    flushDraftToStore();
    openLuauEditor(
      entry.target.kind === 'object'
        ? { kind: 'object', objectId: entry.target.objectId, scriptId: entry.script.id }
        : { kind: 'project', scriptId: entry.script.id },
    );
  };

  const closeTab = (scriptId: ID, e: React.MouseEvent) => {
    e.stopPropagation();
    if (activeScript?.id === scriptId) {
      flushDraftToStore();
    }
    setOpenTabIds((prev) => {
      const next = prev.filter((id) => id !== scriptId);
      if (activeScript?.id === scriptId) {
        const fallbackId = next[next.length - 1];
        const fallbackEntry = fallbackId ? listedMap.get(fallbackId) : null;
        if (fallbackEntry) {
          selectScriptEntry(fallbackEntry);
        }
      }
      return next;
    });
  };

  const updateCursorFromTa = (ta: HTMLTextAreaElement) => {
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? start;
    setCursorPos(computeLineAndCol(ta.value, start));
    // Close autocomplete whenever user creates a non-empty selection or moves caret outside prefix range
    if (acOpen && (start !== end || start < acReplaceStart)) {
      setAcOpen(false);
    }
  };

  const computeAcPosition = (ta: HTMLTextAreaElement, caret: number) => {
    const { lineHeight, charWidth } = metricsRef.current;
    const before = ta.value.slice(0, caret);
    const lines = before.split('\n');
    const row = lines.length - 1;
    const col = lines[lines.length - 1].length;
    const rawTop = row * lineHeight + lineHeight + 12 - ta.scrollTop;
    const rawLeft = col * charWidth + 14 - ta.scrollLeft;
    return {
      top: Math.max(16, Math.min(Math.max(40, ta.clientHeight - 48), rawTop)),
      left: Math.max(8, Math.min(Math.max(16, ta.clientWidth - 260), rawLeft)),
    };
  };

  const triggerAutocomplete = (ta: HTMLTextAreaElement, forceOpen = false) => {
    if (isComposingRef.current) {
      setAcOpen(false);
      return;
    }
    const startSel = ta.selectionStart ?? 0;
    const endSel = ta.selectionEnd ?? startSel;
    if (!forceOpen && startSel !== endSel) {
      setAcOpen(false);
      return;
    }
    const { prefix, start } = getWordPrefixAtCursor(ta.value, startSel);
    const trimmed = prefix.trim();
    if (!forceOpen && trimmed.length < 2 && !trimmed.includes(':') && !trimmed.includes('.')) {
      setAcOpen(false);
      return;
    }
    const q = trimmed.toLowerCase();
    const matches = LUAU_COMPLETIONS.filter((item) => {
      if (!q) return true;
      const lbl = item.label.toLowerCase();
      const ins = item.insertText.toLowerCase();
      if (q.startsWith(':')) return lbl.startsWith(q) || ins.startsWith(q);
      return lbl.includes(q) || ins.startsWith(q);
    }).slice(0, 12);

    if (matches.length === 0) {
      setAcOpen(false);
      return;
    }
    setAcItems(matches);
    setAcIndex(0);
    setAcReplaceStart(q.startsWith(':') ? startSel - trimmed.length : start);
    setAcPos(computeAcPosition(ta, startSel));
    setAcOpen(true);
  };

  const commitTextMutation = (
    nextText: string,
    nextSelStart: number,
    nextSelEnd: number,
    recordUndo = true,
  ) => {
    if (!activeEntry || !activeScript) return;
    const ta = textareaRef.current;
    if (recordUndo && ta) {
      recordUndoSnapshot(
        activeScript.id,
        ta.value,
        ta.selectionStart ?? 0,
        ta.selectionEnd ?? 0,
        true,
      );
    }
    draftRef.current = nextText;
    setDraftSource(nextText);
    if (recordUndo) {
      recordUndoSnapshot(activeScript.id, nextText, nextSelStart, nextSelEnd, true);
    }
    scheduleSourceSyncAndCompile(nextText, activeEntry);

    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      if (document.activeElement !== el) el.focus();
      el.setSelectionRange(nextSelStart, nextSelEnd);
      setCursorPos(computeLineAndCol(nextText, nextSelStart));
      syncScroll();
    });
  };

  const applyCompletion = (item: LuauCompletionItem) => {
    if (!activeEntry || !activeScript) return;
    const ta = textareaRef.current;
    if (!ta) return;
    const src = ta.value;
    const caret = ta.selectionStart ?? src.length;
    const endCaret = ta.selectionEnd ?? caret;
    const replaceFrom = Math.max(0, Math.min(acReplaceStart, caret));
    const before = src.slice(0, replaceFrom);
    const after = src.slice(Math.max(caret, endCaret));
    const next = before + item.insertText + after;
    const insideBlockIdx = item.insertText.indexOf('\n\t\nend');
    const nextCaret =
      insideBlockIdx !== -1
        ? before.length + insideBlockIdx + 2
        : before.length + item.insertText.length;

    setAcOpen(false);
    commitTextMutation(next, nextCaret, nextCaret, true);
  };

  const scrollToRange = (start: number, end: number) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const lh = metricsRef.current.lineHeight || 20;
    ta.focus();
    ta.setSelectionRange(start, end);
    const { line, col } = computeLineAndCol(ta.value, start);
    ta.scrollTop = Math.max(0, (line - 4) * lh);
    setCursorPos({ line, col });
    syncScroll();
  };

  const stepFindMatch = (dir: 1 | -1) => {
    if (findMatches.length === 0) return;
    const nextIdx = (clampedMatchIdx + dir + findMatches.length) % findMatches.length;
    setFindMatchIdx(nextIdx);
    const m = findMatches[nextIdx];
    scrollToRange(m.start, m.end);
    requestAnimationFrame(() => findInputRef.current?.focus());
  };

  const runCompileCheck = async (target?: ScriptTarget, script?: LuauScriptAsset) => {
    const entryTarget = target ?? activeEntry?.target;
    const entryScript = script ?? activeScript;
    if (!entryTarget || !entryScript) return;
    const srcToCompile =
      entryScript.id === activeScript?.id ? draftRef.current : normalizeLuauSource(entryScript.source);
    if (entryScript.id === activeScript?.id) {
      flushDraftToStore();
    }
    await runLiveCompile(srcToCompile, entryTarget, entryScript.id, entryScript.name, true);
  };

  const handleTogglePlay = async () => {
    if (playStatus !== 'stopped') {
      stop();
      return;
    }
    flushDraftToStore();
    if (activeEntry && activeScript) {
      await runLiveCompile(
        draftRef.current,
        activeEntry.target,
        activeScript.id,
        activeScript.name,
        false,
      );
    }
    play();
  };

  const jumpToLine = (lineNum: number, scriptId?: ID) => {
    if (scriptId && scriptId !== activeScript?.id) {
      const targetEntry = listedMap.get(scriptId);
      if (targetEntry) selectScriptEntry(targetEntry);
    }
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      const lh = metricsRef.current.lineHeight || 20;
      const lines = ta.value.split('\n');
      const clamped = Math.max(1, Math.min(lines.length, lineNum));
      let offset = 0;
      for (let i = 0; i < clamped - 1; i++) offset += lines[i].length + 1;
      ta.focus();
      ta.setSelectionRange(offset, offset + (lines[clamped - 1]?.length ?? 0));
      ta.scrollTop = Math.max(0, (clamped - 4) * lh);
      setCursorPos({ line: clamped, col: 1 });
      syncScroll();
    });
  };

  const toggleBreakpoint = (lineNum: number) => {
    if (!activeScript) return;
    setBreakpoints((prev) => {
      const cur = prev[activeScript.id] ?? [];
      const next = cur.includes(lineNum)
        ? cur.filter((l) => l !== lineNum)
        : [...cur, lineNum].sort((a, b) => a - b);
      return { ...prev, [activeScript.id]: next };
    });
  };

  const handleUndoRedo = (direction: 'undo' | 'redo') => {
    if (!activeScript || !activeEntry) return;
    const rec = undoMapRef.current.get(activeScript.id);
    if (!rec) return;
    const nextIdx = direction === 'undo' ? rec.index - 1 : rec.index + 1;
    if (nextIdx < 0 || nextIdx >= rec.stack.length) return;
    rec.index = nextIdx;
    const entry = rec.stack[nextIdx];
    setAcOpen(false);
    commitTextMutation(entry.value, entry.start, entry.end, false);
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    const ta = e.currentTarget;

    if (isComposingRef.current || e.nativeEvent.isComposing) {
      return;
    }

    // Undo / Redo (Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y)
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'z') {
        e.preventDefault();
        handleUndoRedo(e.shiftKey ? 'redo' : 'undo');
        return;
      }
      if (k === 'y') {
        e.preventDefault();
        handleUndoRedo('redo');
        return;
      }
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
        applyCompletion(acItems[acIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setAcOpen(false);
        return;
      }
    }

    if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
      e.preventDefault();
      triggerAutocomplete(ta, true);
      return;
    }

    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      void runCompileCheck();
      return;
    }

    // Tab / Shift+Tab indentation (preserves multi-line selection properly)
    if (e.key === 'Tab' && activeEntry && activeScript) {
      e.preventDefault();
      const src = ta.value;
      const start = ta.selectionStart ?? 0;
      const end = ta.selectionEnd ?? start;
      const isMultiLine = src.slice(start, end).includes('\n');

      if (!e.shiftKey && !isMultiLine) {
        const next = src.slice(0, start) + '\t' + src.slice(end);
        commitTextMutation(next, start + 1, start + 1, true);
        return;
      }

      const lineStart = src.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const rawLineEnd = src.indexOf('\n', end);
      const effectiveEnd =
        end > start && src[end - 1] === '\n'
          ? end - 1
          : rawLineEnd === -1
            ? src.length
            : rawLineEnd;

      const selectedBlock = src.slice(lineStart, effectiveEnd);
      const lines = selectedBlock.split('\n');
      let firstDelta = 0;
      let totalDelta = 0;

      const updatedLines = lines.map((line, idx) => {
        if (e.shiftKey) {
          let removed = 0;
          if (line.startsWith('\t')) removed = 1;
          else {
            while (removed < 4 && line[removed] === ' ') removed++;
          }
          if (idx === 0) firstDelta = -removed;
          totalDelta -= removed;
          return line.slice(removed);
        }
        if (idx === 0) firstDelta = 1;
        totalDelta += 1;
        return '\t' + line;
      });

      const next = src.slice(0, lineStart) + updatedLines.join('\n') + src.slice(effectiveEnd);
      const nextStart = Math.max(lineStart, start + firstDelta);
      const nextEnd = Math.max(nextStart, end + totalDelta);
      commitTextMutation(next, nextStart, nextEnd, true);
      return;
    }

    // Smart auto-indentation on Enter
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && activeEntry && activeScript) {
      e.preventDefault();
      const src = ta.value;
      const start = ta.selectionStart ?? 0;
      const end = ta.selectionEnd ?? start;
      const lineStart = src.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const currentLineBefore = src.slice(lineStart, start);
      const baseIndentMatch = currentLineBefore.match(/^[ \t]*/);
      const baseIndent = baseIndentMatch ? baseIndentMatch[0] : '';
      const extraIndent = shouldIncreaseIndentAfterLine(currentLineBefore) ? '\t' : '';
      const inserted = '\n' + baseIndent + extraIndent;
      const next = src.slice(0, start) + inserted + src.slice(end);
      const nextCaret = start + inserted.length;
      commitTextMutation(next, nextCaret, nextCaret, true);
    }
  };

  const handleCreateScript = (templateId: string, forceProject = false) => {
    flushDraftToStore();
    setShowNewMenu(false);
    const preferredObjectId =
      !forceProject && editorTarget?.kind === 'object'
        ? editorTarget.objectId
        : !forceProject && selectedIds[0] && project.objects.some((o) => o.id === selectedIds[0])
          ? selectedIds[0]
          : null;
    const target: ScriptTarget = preferredObjectId
      ? { kind: 'object', objectId: preferredObjectId }
      : { kind: 'project' };
    addLuauScript(target, { templateId });
  };

  const handleApplyTemplate = (templateId: string) => {
    setShowTemplateMenu(false);
    if (!activeEntry || !activeScript) return;
    const tpl = LUAU_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    const normalized = normalizeLuauSource(tpl.source);
    draftRef.current = normalized;
    setDraftSource(normalized);
    lastCommittedRef.current = { scriptId: activeScript.id, source: normalized };
    recordUndoSnapshot(activeScript.id, normalized, 0, 0, true);
    updateLuauScript(
      activeEntry.target,
      activeScript.id,
      { source: normalized, runContext: tpl.runContext, compileValid: undefined, compileError: null },
      false,
    );
    setCompileNotice(`Template “${tpl.name}” aplicado.`);
    void runLiveCompile(normalized, activeEntry.target, activeScript.id, activeScript.name, false);
  };

  const selectedObjName = (() => {
    const id = editorTarget?.kind === 'object' ? editorTarget.objectId : selectedIds[0];
    if (!id) return null;
    return project.objects.find((o) => o.id === id)?.name ?? null;
  })();

  const openTabs = openTabIds.map((id) => listedMap.get(id)).filter((e): e is ListedScript => Boolean(e));

  const windowStyle =
    viewportBox.height !== null
      ? { maxHeight: `${Math.max(240, viewportBox.height - 8)}px` }
      : undefined;

  return (
    <div
      className={`luau-backdrop${viewportBox.keyboardOpen ? ' is-kb-open' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Editor de Scripts Luau"
    >
      <div className="luau-window luau-rbs-shell" style={windowStyle}>
        {/* ── 1. Roblox Studio-style Top Command Ribbon ── */}
        <header className="luau-ribbon">
          <div className="luau-ribbon-group">
            <button
              type="button"
              className="luau-rbs-iconbtn"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? 'Ocultar Explorer' : 'Mostrar Explorer'}
              aria-label="Alternar Explorer"
            >
              {sidebarOpen ? <PrismIcons.PanelLeft size={15} /> : <PrismIcons.PanelLeft size={15} />}
            </button>

            <span className="luau-brand-badge">
              <PrismIcons.Code size={13} />
              <span>Luau</span>
            </span>

            <span className="luau-ribbon-sep" />

            <button
              type="button"
              className={`luau-rbs-btn${playStatus !== 'stopped' ? ' is-danger' : ' is-play'}`}
              onClick={() => void handleTogglePlay()}
              title={playStatus === 'stopped' ? 'Executar jogo com scripts Luau' : 'Parar execução'}
            >
              {playStatus === 'stopped' ? <PrismIcons.Play size={12} /> : <PrismIcons.Square size={11} />}
              <span>{playStatus === 'stopped' ? 'Executar' : 'Parar'}</span>
            </button>

            <button
              type="button"
              className="luau-rbs-btn"
              disabled={!activeScript || compiling}
              onClick={() => void runCompileCheck()}
              title={showKbd ? 'Compilar script usando Luau WASM oficial (Ctrl+S)' : 'Compilar script usando Luau WASM oficial'}
            >
              <PrismIcons.Bolt size={12} />
              <span>{compiling ? 'Compilando…' : 'Compilar'}</span>
            </button>

            <button
              type="button"
              className={`luau-rbs-btn${findOpen ? ' is-active' : ''}`}
              disabled={!activeScript}
              onClick={() => {
                setFindOpen((prev) => {
                  const next = !prev;
                  if (next) requestAnimationFrame(() => findInputRef.current?.focus());
                  return next;
                });
              }}
              title={showKbd ? 'Localizar no script (Ctrl+F)' : 'Localizar no script'}
            >
              <PrismIcons.Search size={12} />
              <span>Localizar</span>
            </button>
          </div>

          <div className="luau-ribbon-spacer" />

          {activeScript && activeEntry && (
            <div className="luau-ribbon-group luau-ribbon-script-controls">
              <input
                className="luau-name-input"
                value={activeScript.name}
                aria-label="Nome do script Luau"
                onChange={(e) =>
                  updateLuauScript(activeEntry.target, activeScript.id, { name: e.target.value }, true)
                }
              />

              <select
                className="select luau-ctx-select"
                value={activeScript.runContext}
                aria-label="Contexto de execução"
                onChange={(e) =>
                  updateLuauScript(
                    activeEntry.target,
                    activeScript.id,
                    { runContext: e.target.value as LuauScriptRunContext },
                    false,
                  )
                }
              >
                <option value="client">CLIENT (Isolado)</option>
                <option value="server">SERVER (Isolado)</option>
                <option value="shared">SHARED (Ambos)</option>
              </select>

              <label className="luau-enable-pill" title="Ativar ou pausar este script no Play Mode">
                <input
                  type="checkbox"
                  checked={activeScript.enabled}
                  onChange={(e) =>
                    updateLuauScript(activeEntry.target, activeScript.id, { enabled: e.target.checked }, false)
                  }
                />
                <span>{activeScript.enabled ? 'Ativo' : 'Pausado'}</span>
              </label>

              <div className="luau-dropdown-anchor" ref={tplMenuRef}>
                <button
                  type="button"
                  className="luau-rbs-btn"
                  onClick={() => setShowTemplateMenu((v) => !v)}
                >
                  <span>Templates</span>
                  <PrismIcons.ChevronDown size={11} />
                </button>
                {showTemplateMenu && (
                  <div className="luau-dropdown-menu align-right">
                    {LUAU_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        className="luau-dropdown-item"
                        onClick={() => handleApplyTemplate(tpl.id)}
                      >
                        <div className="luau-dropdown-item-top">
                          <span>{tpl.name}</span>
                          <span className={`luau-ctx-badge ${CONTEXT_META[tpl.runContext].cls}`}>
                            {CONTEXT_META[tpl.runContext].short}
                          </span>
                        </div>
                        <small>{tpl.description}</small>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="luau-ribbon-group">
            <span className="luau-vm-chip-group">
              <span className={`luau-vm-chip${snapshot.clientVmActive ? ' is-on' : ''}`}>
                <span className="luau-dot" /> C
              </span>
              <span className={`luau-vm-chip${snapshot.serverVmActive ? ' is-on' : ''}`}>
                <span className="luau-dot" /> S
              </span>
            </span>

            <button
              type="button"
              className="luau-rbs-iconbtn"
              onClick={() => {
                flushDraftToStore();
                closeLuauEditor();
              }}
              title="Fechar editor Luau (Esc)"
              aria-label="Fechar editor Luau"
            >
              <PrismIcons.Xmark size={16} />
            </button>
          </div>
        </header>

        {/* ── 2. Main IDE Split (Explorer | Tabs + Code + Output) ── */}
        <div className="luau-body">
          {/* Explorer Sidebar */}
          {sidebarOpen && (
            <aside className="luau-sidebar">
              <div className="luau-sidebar-head">
                <span>Explorer</span>
                <div className="luau-dropdown-anchor" ref={newMenuRef}>
                  <button
                    type="button"
                    className="luau-rbs-iconbtn is-accent"
                    onClick={() => setShowNewMenu((v) => !v)}
                    title="Novo script Luau"
                    aria-label="Novo script Luau"
                  >
                    <PrismIcons.Plus size={14} />
                  </button>
                  {showNewMenu && (
                    <div className="luau-dropdown-menu">
                      <div className="luau-dropdown-label">
                        {selectedObjName ? `Criar em “${selectedObjName}”` : 'Criar no Projeto Global'}
                      </div>
                      {LUAU_TEMPLATES.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          className="luau-dropdown-item"
                          onClick={() => handleCreateScript(tpl.id, false)}
                        >
                          <div className="luau-dropdown-item-top">
                            <span>{tpl.name}</span>
                            <span className={`luau-ctx-badge ${CONTEXT_META[tpl.runContext].cls}`}>
                              {CONTEXT_META[tpl.runContext].short}
                            </span>
                          </div>
                          <small>{tpl.description}</small>
                        </button>
                      ))}
                      {selectedObjName && (
                        <>
                          <div className="luau-dropdown-sep" />
                          <button
                            type="button"
                            className="luau-dropdown-item"
                            onClick={() => handleCreateScript('basic', true)}
                          >
                            <div className="luau-dropdown-item-top">
                              <span>+ Script Global (Projeto)</span>
                              <span className="luau-ctx-badge is-shared">GLOBAL</span>
                            </div>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Explorer Search Input */}
              <div className="luau-explorer-search">
                <PrismIcons.Search size={12} className="luau-explorer-search-ico" />
                <input
                  value={explorerQuery}
                  onChange={(e) => setExplorerQuery(e.target.value)}
                  placeholder="Filtrar scripts..."
                  aria-label="Filtrar scripts no Explorer"
                />
                {explorerQuery && (
                  <button
                    type="button"
                    className="luau-explorer-clear"
                    onClick={() => setExplorerQuery('')}
                    aria-label="Limpar filtro"
                  >
                    <PrismIcons.Xmark size={11} />
                  </button>
                )}
              </div>

              <div className="luau-sidebar-list">
                {/* Projeto Global Tree Node */}
                <button
                  type="button"
                  className="luau-tree-group"
                  onClick={() => setProjectGroupOpen((v) => !v)}
                >
                  {projectGroupOpen ? <PrismIcons.ChevronDown size={12} /> : <PrismIcons.ChevronRight size={12} />}
                  <PrismIcons.Globe size={11} />
                  <span>Server &amp; Projeto</span>
                  <span className="luau-tree-count">{projectItems.length}</span>
                </button>

                {projectGroupOpen && (
                  <div className="luau-tree-children">
                    {projectItems.length === 0 && (
                      <div className="luau-empty-hint">
                        {explorerQuery ? 'Nenhum script encontrado.' : 'Nenhum script global.'}
                      </div>
                    )}
                    {projectItems.map((item) => {
                      const isActive = activeScript?.id === item.script.id;
                      const hasErr =
                        item.script.compileValid === false || Boolean(snapshot.scriptErrors[item.script.id]);
                      return (
                        <div
                          key={item.script.id}
                          className={`luau-script-row${isActive ? ' active' : ''}${!item.script.enabled ? ' is-disabled' : ''}`}
                          onClick={() => selectScriptEntry(item)}
                        >
                          <PrismIcons.FileCode size={13} className={`luau-row-ico ${CONTEXT_META[item.script.runContext].cls}`} />
                          <div className="luau-row-info">
                            <span className="luau-row-name">{item.script.name}</span>
                            <span className="luau-row-sub">
                              <span className={`luau-ctx-badge ${CONTEXT_META[item.script.runContext].cls}`}>
                                {CONTEXT_META[item.script.runContext].short}
                              </span>
                              {hasErr && <span className="luau-err-dot" title="Erro detectado" />}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="luau-row-del"
                            title="Excluir script"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteLuauScript(item.target, item.script.id);
                            }}
                          >
                            <PrismIcons.Trash size={11} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Scene Objects Tree Node */}
                <button
                  type="button"
                  className="luau-tree-group"
                  onClick={() => setObjectsGroupOpen((v) => !v)}
                  style={{ marginTop: 6 }}
                >
                  {objectsGroupOpen ? <PrismIcons.ChevronDown size={12} /> : <PrismIcons.ChevronRight size={12} />}
                  <PrismIcons.Cube size={11} />
                  <span>Workspace (Objetos)</span>
                  <span className="luau-tree-count">{objectItems.length}</span>
                </button>

                {objectsGroupOpen && (
                  <div className="luau-tree-children">
                    {objectItems.length === 0 && (
                      <div className="luau-empty-hint">
                        {explorerQuery ? 'Nenhum script encontrado.' : 'Nenhum script em objetos.'}
                      </div>
                    )}
                    {objectItems.map((item) => {
                      const isActive = activeScript?.id === item.script.id;
                      const hasErr =
                        item.script.compileValid === false || Boolean(snapshot.scriptErrors[item.script.id]);
                      return (
                        <div
                          key={item.script.id}
                          className={`luau-script-row${isActive ? ' active' : ''}${!item.script.enabled ? ' is-disabled' : ''}`}
                          onClick={() => selectScriptEntry(item)}
                        >
                          <PrismIcons.FileCode size={13} className={`luau-row-ico ${CONTEXT_META[item.script.runContext].cls}`} />
                          <div className="luau-row-info">
                            <span className="luau-row-name">{item.script.name}</span>
                            <span className="luau-row-sub">
                              <span className="luau-row-owner">{item.ownerLabel}</span>
                              <span className={`luau-ctx-badge ${CONTEXT_META[item.script.runContext].cls}`}>
                                {CONTEXT_META[item.script.runContext].short}
                              </span>
                              {hasErr && <span className="luau-err-dot" title="Erro detectado" />}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="luau-row-del"
                            title="Excluir script"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteLuauScript(item.target, item.script.id);
                            }}
                          >
                            <PrismIcons.Trash size={11} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </aside>
          )}

          {/* Center Script Tabs + Code Surface + Bottom Output */}
          <div className="luau-main">
            {/* Open Script Tabs Strip (Roblox Studio style) */}
            <div className="luau-tabs-strip" role="tablist" aria-label="Abas de scripts abertos">
              {openTabs.map((entry) => {
                const isActive = activeScript?.id === entry.script.id;
                const hasErr =
                  entry.script.compileValid === false || Boolean(snapshot.scriptErrors[entry.script.id]);
                return (
                  <div
                    key={entry.script.id}
                    role="tab"
                    aria-selected={isActive}
                    className={`luau-doc-tab${isActive ? ' is-active' : ''}`}
                    onClick={() => selectScriptEntry(entry)}
                    title={`${entry.script.name} (${entry.ownerLabel})`}
                  >
                    <span className={`luau-tab-ctx-dot ${CONTEXT_META[entry.script.runContext].cls}`} />
                    <span className="luau-tab-name">{entry.script.name}</span>
                    {hasErr && <span className="luau-err-dot" title="Erro de compilação ou execução" />}
                    <button
                      type="button"
                      className="luau-tab-close"
                      aria-label={`Fechar aba ${entry.script.name}`}
                      onClick={(e) => closeTab(entry.script.id, e)}
                    >
                      <PrismIcons.Xmark size={11} />
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                className="luau-tab-add"
                title="Criar novo script Luau"
                aria-label="Criar novo script Luau"
                onClick={() => handleCreateScript('basic', false)}
              >
                <PrismIcons.Plus size={13} />
              </button>
            </div>

            {activeScript && activeEntry ? (
              <>
                {/* Compile status strip */}
                {(compileNotice || activeScript.compileValid !== undefined) && (
                  <div
                    className={`luau-status-strip${
                      activeScript.compileValid === false ? ' is-error' : ' is-ok'
                    }`}
                  >
                    {activeScript.compileValid === false ? (
                      <PrismIcons.Warning size={12} />
                    ) : (
                      <PrismIcons.CircleCheck size={12} />
                    )}
                    <span className="mono">
                      {compileNotice ??
                        (activeScript.compileValid === false
                          ? activeScript.compileError
                          : 'Compilação Luau válida.')}
                    </span>
                    {errorLine && (
                      <button
                        type="button"
                        className="luau-jump-btn"
                        onClick={() => jumpToLine(errorLine)}
                      >
                        Linha {errorLine}
                      </button>
                    )}
                  </div>
                )}

                {/* Code Editor Area + Floating Find Widget */}
                <div className="luau-code-wrap">
                  {findOpen && (
                    <div className="luau-find-bar" role="search" aria-label="Localizar no código">
                      <PrismIcons.Search size={12} className="luau-find-ico" />
                      <input
                        ref={findInputRef}
                        className="luau-find-input"
                        value={findQuery}
                        placeholder="Localizar..."
                        onChange={(e) => {
                          setFindQuery(e.target.value);
                          setFindMatchIdx(0);
                        }}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            stepFindMatch(e.shiftKey ? -1 : 1);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setFindOpen(false);
                            textareaRef.current?.focus();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className={`luau-find-toggle${findCaseSensitive ? ' is-active' : ''}`}
                        title="Diferenciar maiúsculas/minúsculas"
                        onClick={() => setFindCaseSensitive((v) => !v)}
                      >
                        Aa
                      </button>
                      <span className="luau-find-count mono">
                        {findMatches.length === 0 ? '0/0' : `${clampedMatchIdx + 1}/${findMatches.length}`}
                      </span>
                      <button
                        type="button"
                        className="luau-find-btn"
                        disabled={findMatches.length === 0}
                        onClick={() => stepFindMatch(-1)}
                        title={showKbd ? 'Ocorrência anterior (Shift+Enter)' : 'Ocorrência anterior'}
                        aria-label="Ocorrência anterior"
                      >
                        <PrismIcons.ChevronUp size={13} />
                      </button>
                      <button
                        type="button"
                        className="luau-find-btn"
                        disabled={findMatches.length === 0}
                        onClick={() => stepFindMatch(1)}
                        title={showKbd ? 'Próxima ocorrência (Enter)' : 'Próxima ocorrência'}
                        aria-label="Próxima ocorrência"
                      >
                        <PrismIcons.ChevronDown size={13} />
                      </button>
                      <button
                        type="button"
                        className="luau-find-btn"
                        onClick={() => {
                          setFindOpen(false);
                          textareaRef.current?.focus();
                        }}
                        title={showKbd ? 'Fechar busca (Esc)' : 'Fechar busca'}
                        aria-label="Fechar busca"
                      >
                        <PrismIcons.Xmark size={13} />
                      </button>
                    </div>
                  )}

                  {/* Line-number + Breakpoint Gutter (GPU scroll-synced via translate3d) */}
                  <div className="luau-gutter" aria-hidden="true">
                    <div className="luau-gutter-inner" ref={gutterInnerRef}>
                      {activeLines.map((_, idx) => {
                        const ln = idx + 1;
                        const hasBp = activeBreakpoints.includes(ln);
                        const isErr = errorLine === ln;
                        const isCur = cursorPos.line === ln;
                        return (
                          <button
                            key={ln}
                            type="button"
                            className={`luau-gutter-line${hasBp ? ' has-bp' : ''}${isErr ? ' is-err' : ''}${isCur ? ' is-active' : ''}`}
                            onClick={() => toggleBreakpoint(ln)}
                            title={`Linha ${ln} — ${showMouse ? 'clique' : 'toque'} para ${hasBp ? 'remover' : 'adicionar'} breakpoint`}
                          >
                            <span className="luau-bp-dot" />
                            <span className="luau-ln">{ln}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Syntax Highlight Layer + Native Textarea */}
                  <div className="luau-editor-layer">
                    <div className="luau-highlight-viewport" aria-hidden="true">
                      <pre className="luau-highlight" ref={highlightRef}>
                        {tokenizedLines.map((tokens, idx) => {
                          const ln = idx + 1;
                          const isErr = errorLine === ln;
                          const hasBp = activeBreakpoints.includes(ln);
                          const isCur = cursorPos.line === ln;
                          return (
                            <div
                              key={ln}
                              className={`luau-code-line${isErr ? ' is-err' : ''}${hasBp ? ' has-bp' : ''}${isCur ? ' is-active' : ''}`}
                            >
                              {renderTokenWithMatches(
                                tokens,
                                lineOffsets[idx],
                                activeLines[idx].length,
                                findMatches,
                                clampedMatchIdx,
                              )}
                            </div>
                          );
                        })}
                      </pre>
                    </div>

                    <textarea
                      ref={textareaRef}
                      className="luau-textarea"
                      value={draftSource}
                      spellCheck={false}
                      autoCapitalize="none"
                      autoComplete="off"
                      autoCorrect="off"
                      data-gramm="false"
                      data-enable-grammarly="false"
                      wrap="off"
                      aria-label="Código-fonte Luau"
                      onScroll={syncScroll}
                      onKeyDown={handleEditorKeyDown}
                      onCompositionStart={() => {
                        isComposingRef.current = true;
                        setAcOpen(false);
                      }}
                      onCompositionEnd={(e) => {
                        isComposingRef.current = false;
                        const ta = e.currentTarget;
                        const val = ta.value;
                        draftRef.current = val;
                        setDraftSource(val);
                        recordUndoSnapshot(
                          activeScript.id,
                          val,
                          ta.selectionStart ?? val.length,
                          ta.selectionEnd ?? val.length,
                          true,
                        );
                        scheduleSourceSyncAndCompile(val, activeEntry);
                        updateCursorFromTa(ta);
                        triggerAutocomplete(ta, false);
                        syncScroll();
                      }}
                      onSelect={(e) => updateCursorFromTa(e.currentTarget)}
                      onPointerDown={() => {
                        if (acOpen) setAcOpen(false);
                      }}
                      onClick={(e) => updateCursorFromTa(e.currentTarget)}
                      onKeyUp={(e) => {
                        if (!isComposingRef.current) updateCursorFromTa(e.currentTarget);
                      }}
                      onFocus={() => measureEditorMetrics()}
                      onBlur={() => {
                        flushDraftToStore();
                        window.setTimeout(() => setAcOpen(false), 180);
                      }}
                      onChange={(e) => {
                        const ta = e.currentTarget;
                        const val = ta.value;
                        draftRef.current = val;
                        setDraftSource(val);
                        setCompileNotice(null);

                        if (!isComposingRef.current) {
                          recordUndoSnapshot(
                            activeScript.id,
                            val,
                            ta.selectionStart ?? val.length,
                            ta.selectionEnd ?? val.length,
                            false,
                          );
                          updateCursorFromTa(ta);
                          triggerAutocomplete(ta, false);
                        }
                        scheduleSourceSyncAndCompile(val, activeEntry);
                        syncScroll();
                      }}
                    />

                    {acOpen && acItems.length > 0 && (
                      <div
                        className="luau-ac-popup"
                        style={{ top: acPos.top, left: acPos.left }}
                        role="listbox"
                        aria-label="Autocomplete Luau"
                      >
                        {acItems.map((item, idx) => (
                          <button
                            key={`${item.label}-${idx}`}
                            type="button"
                            className={`luau-ac-item${idx === acIndex ? ' active' : ''}`}
                            onPointerDown={(e) => {
                              e.preventDefault();
                              applyCompletion(item);
                            }}
                          >
                            <span className={`luau-ac-kind kind-${item.kind}`}>{item.kind}</span>
                            <span className="luau-ac-label mono">{item.label}</span>
                            <span className="luau-ac-detail">{item.detail}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="luau-empty-state">
                <PrismIcons.Code size={32} />
                <b>Nenhum script Luau aberto</b>
                <p>
                  Crie um script oficial em Luau ou selecione um script no Explorer à esquerda.
                  O Visual Scripting continua disponível como sistema separado.
                </p>
                <div className="luau-empty-actions">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => handleCreateScript('basic', false)}
                  >
                    <PrismIcons.Plus size={14} /> Novo Script
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => handleCreateScript('player', false)}
                  >
                    Player Controller
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => handleCreateScript('remote_server', true)}
                  >
                    Servidor (RemoteEvent)
                  </button>
                </div>
              </div>
            )}

            {/* ── 3. Bottom Output / Saída Panel ── */}
            <section className={`luau-debugger${outputOpen ? '' : ' is-collapsed'}`}>
              <div className="luau-debug-tabs">
                <button
                  type="button"
                  className={`luau-debug-tab${outputTab === 'output' && outputOpen ? ' active' : ''}`}
                  onClick={() => {
                    setOutputTab('output');
                    setOutputOpen(true);
                  }}
                >
                  <PrismIcons.Terminal size={12} /> Saída ({snapshot.logs.length})
                </button>
                <button
                  type="button"
                  className={`luau-debug-tab${outputTab === 'errors' && outputOpen ? ' active' : ''}`}
                  onClick={() => {
                    setOutputTab('errors');
                    setOutputOpen(true);
                  }}
                >
                  <PrismIcons.Warning size={12} /> Erros ({allErrors.length})
                </button>
                <button
                  type="button"
                  className={`luau-debug-tab${outputTab === 'debug' && outputOpen ? ' active' : ''}`}
                  onClick={() => {
                    setOutputTab('debug');
                    setOutputOpen(true);
                  }}
                >
                  <PrismIcons.Bug size={12} /> Depurador ({totalBreakpoints})
                </button>

                <div className="luau-toolbar-spacer" />

                {activeScript && (
                  <span className="luau-caret-stat mono">
                    Ln {cursorPos.line}, Col {cursorPos.col}
                  </span>
                )}

                {outputOpen && outputTab === 'output' && (
                  <input
                    className="luau-output-filter"
                    value={outputFilter}
                    onChange={(e) => setOutputFilter(e.target.value)}
                    placeholder="Filtrar saída..."
                    aria-label="Filtrar painel de saída"
                  />
                )}

                {outputOpen && outputTab === 'output' && (
                  <button
                    type="button"
                    className="btn tiny ghost"
                    onClick={() => {
                      getViewportRenderer()?.clearLuauLogs();
                      setSnapshot((prev) => ({ ...prev, logs: [] }));
                    }}
                  >
                    Limpar
                  </button>
                )}

                <button
                  type="button"
                  className="luau-rbs-iconbtn"
                  onClick={() => setOutputOpen((v) => !v)}
                  title={outputOpen ? 'Minimizar painel de saída' : 'Expandir painel de saída'}
                  aria-label="Alternar painel de saída"
                >
                  {outputOpen ? <PrismIcons.ChevronDown size={13} /> : <PrismIcons.ChevronUp size={13} />}
                </button>
              </div>

              {outputOpen && (
                <div className="luau-debug-body mono" ref={outputBodyRef}>
                  {outputTab === 'output' && (
                    filteredLogs.length === 0 ? (
                      <div className="luau-debug-empty">
                        {outputFilter
                          ? 'Nenhuma saída corresponde ao filtro.'
                          : 'Saída pronta. Clique em Executar para rodar os scripts Luau na Engine.'}
                      </div>
                    ) : (
                      filteredLogs.map((entry) => (
                        <div key={entry.id} className={`luau-log-row level-${entry.level}`}>
                          <span className={`luau-ctx-badge ${CONTEXT_META[entry.runContext].cls}`}>
                            {CONTEXT_META[entry.runContext].short}
                          </span>
                          <span className="luau-log-src">{entry.scriptName}</span>
                          <span className="luau-log-msg">{entry.message}</span>
                          {entry.line && (
                            <button
                              type="button"
                              className="luau-jump-btn"
                              onClick={() => jumpToLine(entry.line!, entry.scriptId)}
                            >
                              L{entry.line}
                            </button>
                          )}
                        </div>
                      ))
                    )
                  )}

                  {outputTab === 'errors' && (
                    allErrors.length === 0 ? (
                      <div className="luau-debug-empty">Nenhum erro de compilação ou execução.</div>
                    ) : (
                      allErrors.map((err, i) => (
                        <div key={`${err.scriptId}-${err.kind}-${i}`} className="luau-log-row level-error">
                          <span className="luau-ctx-badge is-server">{err.kind.toUpperCase()}</span>
                          <span className="luau-log-src">{err.scriptName}</span>
                          <span className="luau-log-msg">{err.message}</span>
                          {err.line && (
                            <button
                              type="button"
                              className="luau-jump-btn"
                              onClick={() => jumpToLine(err.line!, err.scriptId)}
                            >
                              L{err.line}
                            </button>
                          )}
                        </div>
                      ))
                    )
                  )}

                  {outputTab === 'debug' && (
                    <div className="luau-debug-info">
                      <div className="luau-debug-stats">
                        <span>Status: <b>{snapshot.running ? 'Executando' : 'Parado'}</b></span>
                        <span>Scripts ativos: <b>{snapshot.activeScriptCount}</b></span>
                        <span>VM Cliente: <b>{snapshot.clientVmActive ? 'Ativa' : 'Inativa'}</b></span>
                        <span>VM Servidor: <b>{snapshot.serverVmActive ? 'Ativa' : 'Inativa'}</b></span>
                        <span>Sandbox: <b>Isolada (sem DOM/eval)</b></span>
                      </div>
                      {totalBreakpoints === 0 ? (
                        <div className="luau-debug-empty">
                          {showMouse ? 'Clique' : 'Toque'} nos números das linhas à esquerda do código para adicionar breakpoints.
                        </div>
                      ) : (
                        Object.entries(breakpoints).map(([sid, lines]) => {
                          const s = listedMap.get(sid);
                          if (!s || lines.length === 0) return null;
                          return lines.map((ln) => (
                            <div key={`${sid}-${ln}`} className="luau-log-row">
                              <span className="luau-bp-dot is-inline" />
                              <span className="luau-log-src">{s.script.name}</span>
                              <span className="luau-log-msg">Breakpoint na linha {ln}</span>
                              <button
                                type="button"
                                className="luau-jump-btn"
                                onClick={() => jumpToLine(ln, sid)}
                              >
                                Ir
                              </button>
                              <button
                                type="button"
                                className="luau-jump-btn"
                                onClick={() =>
                                  setBreakpoints((prev) => ({
                                    ...prev,
                                    [sid]: (prev[sid] ?? []).filter((x) => x !== ln),
                                  }))
                                }
                              >
                                Remover
                              </button>
                            </div>
                          ));
                        })
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
