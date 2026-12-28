import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Bug,
  CheckCircle2,
  ChevronDown,
  Code2,
  FileCode2,
  Globe,
  Play,
  Plus,
  Square,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { usePlayMode } from '../../store/playMode';
import { getViewportRenderer } from '../../engine/render/bridge';
import { compileLuauScript, type LuauDebugSnapshot } from '../../engine/luau/LuauRuntime';
import {
  LUAU_COMPLETIONS,
  LUAU_TEMPLATES,
  tokenizeLuauLine,
  type LuauCompletionItem,
} from '../../engine/luau/luauLanguage';
import type { ID, LuauScriptAsset, LuauScriptRunContext } from '../../types';

type ScriptTarget = { kind: 'object'; objectId: ID } | { kind: 'project' };
type DebugTab = 'console' | 'errors' | 'debug';

interface ListedScript {
  script: LuauScriptAsset;
  target: ScriptTarget;
  ownerLabel: string;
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
  const m = msg.match(/:(\d+):/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function getWordPrefixAtCursor(text: string, caret: number): { prefix: string; start: number } {
  let start = caret;
  while (start > 0 && /[a-zA-Z0-9_.:]/.test(text[start - 1])) {
    start--;
  }
  return { prefix: text.slice(start, caret), start };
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

  const [debugTab, setDebugTab] = useState<DebugTab>('console');
  const [snapshot, setSnapshot] = useState<LuauDebugSnapshot>(EMPTY_SNAPSHOT);
  const [compiling, setCompiling] = useState(false);
  const [compileNotice, setCompileNotice] = useState<string | null>(null);
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [showTemplateMenu, setShowTemplateMenu] = useState(false);
  const [breakpoints, setBreakpoints] = useState<Record<string, number[]>>({});

  // Autocomplete state
  const [acOpen, setAcOpen] = useState(false);
  const [acItems, setAcItems] = useState<LuauCompletionItem[]>([]);
  const [acIndex, setAcIndex] = useState(0);
  const [acReplaceStart, setAcReplaceStart] = useState(0);
  const [acPos, setAcPos] = useState<{ top: number; left: number }>({ top: 36, left: 64 });

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const tplMenuRef = useRef<HTMLDivElement>(null);

  // Collect all scripts from project & objects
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

  const projectItems = useMemo(() => listed.filter((i) => i.target.kind === 'project'), [listed]);
  const objectItems = useMemo(() => listed.filter((i) => i.target.kind === 'object'), [listed]);

  // Resolve currently active script
  const activeEntry = useMemo<ListedScript | null>(() => {
    if (!editorTarget) return listed[0] ?? null;
    if (editorTarget.scriptId) {
      const exact = listed.find((i) => i.script.id === editorTarget.scriptId);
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
  }, [editorTarget, listed]);

  const activeScript = activeEntry?.script ?? null;
  const activeLines = useMemo(() => (activeScript?.source ?? '').split('\n'), [activeScript?.source]);
  const tokenizedLines = useMemo(
    () => activeLines.map((line) => tokenizeLuauLine(line)),
    [activeLines],
  );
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

  // Poll Luau runtime debug snapshot while modal is open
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

  // Close dropdowns when clicking outside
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

  // Clear notice when switching scripts
  useEffect(() => {
    setCompileNotice(null);
    setAcOpen(false);
  }, [activeScript?.id]);

  // Close on Escape when autocomplete isn't open
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !acOpen && !showNewMenu && !showTemplateMenu) {
        closeLuauEditor();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, acOpen, showNewMenu, showTemplateMenu, closeLuauEditor]);

  if (!open || !project) return null;

  const syncScroll = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = ta.scrollTop;
      highlightRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  const computeAcPosition = (ta: HTMLTextAreaElement, caret: number) => {
    const before = ta.value.slice(0, caret);
    const lines = before.split('\n');
    const row = lines.length - 1;
    const col = lines[lines.length - 1].length;
    const lineHeight = 19.5;
    const charWidth = 7.4;
    const rawTop = row * lineHeight + 28 - ta.scrollTop;
    const rawLeft = col * charWidth + 58 - ta.scrollLeft;
    return {
      top: Math.max(26, Math.min(ta.clientHeight - 40, rawTop)),
      left: Math.max(52, Math.min(ta.clientWidth - 260, rawLeft)),
    };
  };

  const triggerAutocomplete = (ta: HTMLTextAreaElement, forceOpen = false) => {
    const caret = ta.selectionStart ?? 0;
    const { prefix, start } = getWordPrefixAtCursor(ta.value, caret);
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
    setAcReplaceStart(q.startsWith(':') ? caret - trimmed.length : start);
    setAcPos(computeAcPosition(ta, caret));
    setAcOpen(true);
  };

  const applyCompletion = (item: LuauCompletionItem) => {
    if (!activeEntry || !activeScript) return;
    const ta = textareaRef.current;
    if (!ta) return;
    const caret = ta.selectionStart ?? activeScript.source.length;
    const before = activeScript.source.slice(0, acReplaceStart);
    const after = activeScript.source.slice(caret);
    const next = before + item.insertText + after;
    const nextCaret = before.length + item.insertText.length;
    updateLuauScript(activeEntry.target, activeScript.id, { source: next }, false);
    setAcOpen(false);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(nextCaret, nextCaret);
      syncScroll();
    });
  };

  const runCompileCheck = async (target?: ScriptTarget, script?: LuauScriptAsset) => {
    const entryTarget = target ?? activeEntry?.target;
    const entryScript = script ?? activeScript;
    if (!entryTarget || !entryScript) return;
    setCompiling(true);
    setCompileNotice(null);
    const res = await compileLuauScript(entryScript.source, entryScript.name);
    updateLuauScript(
      entryTarget,
      entryScript.id,
      {
        lastCompiledAt: Date.now(),
        compileValid: res.valid,
        compileError: res.valid ? null : (res.error ?? 'Erro de compilação Luau.'),
      },
      false,
    );
    setCompiling(false);
    if (res.valid) {
      setCompileNotice('Compilado sem erros (Luau WASM oficial).');
    } else {
      setCompileNotice(res.error ?? 'Erro de compilação Luau.');
      setDebugTab('errors');
    }
  };

  const jumpToLine = (lineNum: number, scriptId?: ID) => {
    if (scriptId && scriptId !== activeScript?.id) {
      const targetEntry = listed.find((i) => i.script.id === scriptId);
      if (targetEntry) {
        openLuauEditor(
          targetEntry.target.kind === 'object'
            ? { kind: 'object', objectId: targetEntry.target.objectId, scriptId }
            : { kind: 'project', scriptId },
        );
      }
    }
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      const lines = ta.value.split('\n');
      const clamped = Math.max(1, Math.min(lines.length, lineNum));
      let offset = 0;
      for (let i = 0; i < clamped - 1; i++) offset += lines[i].length + 1;
      ta.focus();
      ta.setSelectionRange(offset, offset + (lines[clamped - 1]?.length ?? 0));
      ta.scrollTop = Math.max(0, (clamped - 4) * 19.5);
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

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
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

    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S' || e.key === 'Enter')) {
      e.preventDefault();
      void runCompileCheck();
      return;
    }

    if (e.key === 'Tab' && activeEntry && activeScript) {
      e.preventDefault();
      const start = ta.selectionStart ?? 0;
      const end = ta.selectionEnd ?? start;
      const next = activeScript.source.slice(0, start) + '\t' + activeScript.source.slice(end);
      updateLuauScript(activeEntry.target, activeScript.id, { source: next }, true);
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + 1;
        syncScroll();
      });
    }
  };

  const handleCreateScript = (templateId: string, forceProject = false) => {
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
    updateLuauScript(
      activeEntry.target,
      activeScript.id,
      { source: tpl.source, runContext: tpl.runContext, compileValid: undefined, compileError: null },
      false,
    );
    setCompileNotice(`Template “${tpl.name}” aplicado.`);
  };

  const selectedObjName = (() => {
    const id = editorTarget?.kind === 'object' ? editorTarget.objectId : selectedIds[0];
    if (!id) return null;
    return project.objects.find((o) => o.id === id)?.name ?? null;
  })();

  const allErrors = useMemo(() => {
    const list: Array<{ scriptId: ID; scriptName: string; kind: 'compile' | 'runtime'; message: string; line: number | null }> = [];
    for (const item of listed) {
      if (item.script.compileValid === false && item.script.compileError) {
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
  }, [listed, snapshot.scriptErrors]);

  const totalBreakpoints = Object.values(breakpoints).reduce((acc, arr) => acc + arr.length, 0);

  return (
    <div className="luau-backdrop" role="dialog" aria-modal="true" aria-label="Editor de Scripts Luau">
      <div className="luau-window">
        {/* Top Header */}
        <div className="luau-header">
          <div className="luau-header-left">
            <span className="luau-brand-badge">
              <Code2 size={14} />
              <span>Luau</span>
            </span>
            <span className="luau-title">Editor de Scripts Oficial</span>
            <span className="luau-vm-chip-group">
              <span className={`luau-vm-chip${snapshot.clientVmActive ? ' is-on' : ''}`}>
                <span className="luau-dot" /> CLIENT
              </span>
              <span className={`luau-vm-chip${snapshot.serverVmActive ? ' is-on' : ''}`}>
                <span className="luau-dot" /> SERVER
              </span>
            </span>
          </div>

          <div className="luau-header-right">
            <button
              type="button"
              className={`btn small${playStatus !== 'stopped' ? ' danger' : ' primary'}`}
              onClick={() => (playStatus === 'stopped' ? play() : stop())}
              title={playStatus === 'stopped' ? 'Executar jogo com scripts Luau' : 'Parar execução'}
            >
              {playStatus === 'stopped' ? <Play size={12} /> : <Square size={11} />}
              {playStatus === 'stopped' ? 'Play' : 'Parar'}
            </button>
            <button
              type="button"
              className="iconbtn"
              onClick={closeLuauEditor}
              title="Fechar editor Luau (Esc)"
              aria-label="Fechar editor Luau"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Main Body */}
        <div className="luau-body">
          {/* Sidebar */}
          <aside className="luau-sidebar">
            <div className="luau-sidebar-head">
              <span>Scripts</span>
              <div className="luau-dropdown-anchor" ref={newMenuRef}>
                <button
                  type="button"
                  className="btn tiny primary"
                  onClick={() => setShowNewMenu((v) => !v)}
                >
                  <Plus size={11} /> Novo <ChevronDown size={10} />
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

            <div className="luau-sidebar-list">
              <div className="luau-group-label">
                <Globe size={11} /> Projeto Global ({projectItems.length})
              </div>
              {projectItems.length === 0 && (
                <div className="luau-empty-hint">Nenhum script global.</div>
              )}
              {projectItems.map((item) => {
                const isActive = activeScript?.id === item.script.id;
                const hasErr = item.script.compileValid === false || Boolean(snapshot.scriptErrors[item.script.id]);
                return (
                  <div
                    key={item.script.id}
                    className={`luau-script-row${isActive ? ' active' : ''}${!item.script.enabled ? ' is-disabled' : ''}`}
                    onClick={() => openLuauEditor({ kind: 'project', scriptId: item.script.id })}
                  >
                    <FileCode2 size={13} className="luau-row-ico" />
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
                      <Trash2 size={11} />
                    </button>
                  </div>
                );
              })}

              <div className="luau-group-label" style={{ marginTop: 10 }}>
                <Box size={11} /> Objetos da Cena ({objectItems.length})
              </div>
              {objectItems.length === 0 && (
                <div className="luau-empty-hint">Nenhum script anexado a objetos.</div>
              )}
              {objectItems.map((item) => {
                const isActive = activeScript?.id === item.script.id;
                const hasErr = item.script.compileValid === false || Boolean(snapshot.scriptErrors[item.script.id]);
                return (
                  <div
                    key={item.script.id}
                    className={`luau-script-row${isActive ? ' active' : ''}${!item.script.enabled ? ' is-disabled' : ''}`}
                    onClick={() =>
                      openLuauEditor({
                        kind: 'object',
                        objectId: (item.target as { kind: 'object'; objectId: ID }).objectId,
                        scriptId: item.script.id,
                      })
                    }
                  >
                    <FileCode2 size={13} className="luau-row-ico" />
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
                      <Trash2 size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Center Editor + Debugger */}
          <div className="luau-main">
            {activeScript && activeEntry ? (
              <>
                {/* Editor Toolbar */}
                <div className="luau-toolbar">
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

                  <label className="luau-enable-pill" title="Ativar ou desativar este script no Play Mode">
                    <input
                      type="checkbox"
                      checked={activeScript.enabled}
                      onChange={(e) =>
                        updateLuauScript(activeEntry.target, activeScript.id, { enabled: e.target.checked }, false)
                      }
                    />
                    <span>{activeScript.enabled ? 'Ativo' : 'Pausado'}</span>
                  </label>

                  <div className="luau-toolbar-spacer" />

                  <div className="luau-dropdown-anchor" ref={tplMenuRef}>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setShowTemplateMenu((v) => !v)}
                    >
                      Templates <ChevronDown size={11} />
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

                  <button
                    type="button"
                    className="btn small primary"
                    disabled={compiling}
                    onClick={() => void runCompileCheck()}
                    title="Compilar usando o compilador oficial Luau WASM (Ctrl+S)"
                  >
                    <Zap size={12} />
                    {compiling ? 'Compilando...' : 'Compilar'}
                  </button>
                </div>

                {/* Inline Compile Status Strip */}
                {(compileNotice || activeScript.compileValid !== undefined) && (
                  <div
                    className={`luau-status-strip${
                      activeScript.compileValid === false ? ' is-error' : ' is-ok'
                    }`}
                  >
                    {activeScript.compileValid === false ? (
                      <AlertTriangle size={12} />
                    ) : (
                      <CheckCircle2 size={12} />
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

                {/* Code Surface */}
                <div className="luau-code-wrap">
                  <div className="luau-gutter" ref={gutterRef} aria-hidden="true">
                    {activeLines.map((_, idx) => {
                      const ln = idx + 1;
                      const hasBp = activeBreakpoints.includes(ln);
                      const isErr = errorLine === ln;
                      return (
                        <button
                          key={ln}
                          type="button"
                          className={`luau-gutter-line${hasBp ? ' has-bp' : ''}${isErr ? ' is-err' : ''}`}
                          onClick={() => toggleBreakpoint(ln)}
                          title={`Linha ${ln} — clique para ${hasBp ? 'remover' : 'adicionar'} breakpoint`}
                        >
                          <span className="luau-bp-dot" />
                          <span className="luau-ln">{ln}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="luau-editor-layer">
                    <pre className="luau-highlight" ref={highlightRef} aria-hidden="true">
                      {tokenizedLines.map((tokens, idx) => {
                        const ln = idx + 1;
                        const isErr = errorLine === ln;
                        const hasBp = activeBreakpoints.includes(ln);
                        return (
                          <div
                            key={ln}
                            className={`luau-code-line${isErr ? ' is-err' : ''}${hasBp ? ' has-bp' : ''}`}
                          >
                            {tokens.length === 0
                              ? ' '
                              : tokens.map((tok, ti) => (
                                  <span key={ti} className={`luau-tok-${tok.type}`}>
                                    {tok.text}
                                  </span>
                                ))}
                          </div>
                        );
                      })}
                    </pre>

                    <textarea
                      ref={textareaRef}
                      className="luau-textarea"
                      value={activeScript.source}
                      spellCheck={false}
                      autoCapitalize="off"
                      autoComplete="off"
                      autoCorrect="off"
                      wrap="off"
                      aria-label="Código-fonte Luau"
                      onScroll={syncScroll}
                      onKeyDown={handleEditorKeyDown}
                      onBlur={() => window.setTimeout(() => setAcOpen(false), 140)}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateLuauScript(
                          activeEntry.target,
                          activeScript.id,
                          { source: val },
                          true,
                        );
                        const ta = e.currentTarget;
                        requestAnimationFrame(() => triggerAutocomplete(ta, false));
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
                            onMouseDown={(e) => {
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
                <Code2 size={34} />
                <b>Nenhum script Luau selecionado</b>
                <p>
                  Crie um script oficial em Luau para Players, NPCs, luzes, câmeras, física, UI ou
                  servidor isolado. O Visual Scripting continua disponível normalmente.
                </p>
                <div className="luau-empty-actions">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => handleCreateScript('basic', false)}
                  >
                    <Plus size={14} /> Novo Script Básico
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => handleCreateScript('player', false)}
                  >
                    Controlador de Player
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

            {/* Bottom Debugger Panel */}
            <div className="luau-debugger">
              <div className="luau-debug-tabs">
                <button
                  type="button"
                  className={`luau-debug-tab${debugTab === 'console' ? ' active' : ''}`}
                  onClick={() => setDebugTab('console')}
                >
                  <Terminal size={12} /> Console ({snapshot.logs.length})
                </button>
                <button
                  type="button"
                  className={`luau-debug-tab${debugTab === 'errors' ? ' active' : ''}`}
                  onClick={() => setDebugTab('errors')}
                >
                  <AlertTriangle size={12} /> Erros ({allErrors.length})
                </button>
                <button
                  type="button"
                  className={`luau-debug-tab${debugTab === 'debug' ? ' active' : ''}`}
                  onClick={() => setDebugTab('debug')}
                >
                  <Bug size={12} /> Depurador ({totalBreakpoints})
                </button>
                <div className="luau-toolbar-spacer" />
                {debugTab === 'console' && (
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
              </div>

              <div className="luau-debug-body mono">
                {debugTab === 'console' && (
                  snapshot.logs.length === 0 ? (
                    <div className="luau-debug-empty">
                      Saída vazia. Clique em Play para executar os scripts Luau em tempo real.
                    </div>
                  ) : (
                    snapshot.logs.map((entry) => (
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

                {debugTab === 'errors' && (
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

                {debugTab === 'debug' && (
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
                        Clique nos números das linhas à esquerda do código para marcar breakpoints.
                      </div>
                    ) : (
                      Object.entries(breakpoints).map(([sid, lines]) => {
                        const s = listed.find((item) => item.script.id === sid);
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
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
