import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  AlertCircle, AlertTriangle, ArrowLeft, BookOpen, Bug, CheckCircle2, ChevronDown,
  ChevronRight, Code2, Copy, Eye, FileCode, FileSearch, FolderOpen, Play, Plus,
  Power, Redo2, Replace, Save, Search, SkipForward, Square, StepForward,
  Terminal, Trash2, Type, Undo2, X,
} from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { usePlayMode } from '../../store/playMode';
import { createLiveOrviaApi, evaluateSceneConsoleCommand } from '../../engine/scripting/sceneScriptRuntime';
import { saveProject } from '../../storage/projectStorage';
import { filterObjectsForMode, resolveEngineMode } from '../../engine/scene/modeIsolation';
import type { ID } from '../../types';

type ScriptTabRef =
  | { kind: 'project'; scriptId: ID }
  | { kind: 'object'; objectId: ID };

type BottomTabId = 'output' | 'debugger' | 'errors' | 'search';
type TopMenuId = 'file' | 'edit' | 'search' | 'script' | 'tools' | 'help' | null;

function tabKey(t: ScriptTabRef): string {
  return t.kind === 'project' ? `p:${t.scriptId}` : `o:${t.objectId}`;
}

interface AutocompleteItem {
  label: string;
  insert: string;
  kind: 'method' | 'hook' | 'prop' | 'key' | 'kw';
  detail: string;
}

const ENGINE_COMPLETIONS: AutocompleteItem[] = [
  { label: 'onStart(orvia, self)', insert: 'function onStart(orvia, self) {\n  \n}', kind: 'hook', detail: 'Chamado ao iniciar o script/Play' },
  { label: 'onUpdate(orvia, self, dt)', insert: 'function onUpdate(orvia, self, dt) {\n  \n}', kind: 'hook', detail: 'Chamado a cada frame (dt em seg.)' },
  { label: 'orvia.find(nameOrId)', insert: 'orvia.find(', kind: 'method', detail: 'Encontra um objeto pelo nome ou ID' },
  { label: 'orvia.selected()', insert: 'orvia.selected()', kind: 'method', detail: 'Retorna o objeto atualmente selecionado' },
  { label: 'orvia.objects()', insert: 'orvia.objects()', kind: 'method', detail: 'Lista todos os objetos da cena' },
  { label: 'orvia.isKeyDown(key)', insert: "orvia.isKeyDown('Space')", kind: 'method', detail: 'Verifica se tecla está pressionada' },
  { label: 'orvia.keys', insert: 'orvia.keys', kind: 'prop', detail: 'Array das teclas atualmente pressionadas' },
  { label: 'orvia.log(...args)', insert: 'orvia.log(', kind: 'method', detail: 'Escreve mensagem na Saída e Depurador' },
  { label: 'orvia.notify(msg)', insert: 'orvia.notify(', kind: 'method', detail: 'Exibe notificação na tela' },
  { label: 'orvia.move(name, dx, dy, dz)', insert: 'orvia.move(', kind: 'method', detail: 'Move objeto relativamente' },
  { label: 'orvia.setPosition(name, x, y, z)', insert: 'orvia.setPosition(', kind: 'method', detail: 'Define posição absoluta [x, y, z]' },
  { label: 'orvia.rotate(name, dx, dy, dz)', insert: 'orvia.rotate(', kind: 'method', detail: 'Rotaciona em radianos' },
  { label: 'orvia.setScale(name, x, y, z)', insert: 'orvia.setScale(', kind: 'method', detail: 'Define escala [x, y, z]' },
  { label: 'orvia.applyImpulse(name, vx, vy, vz)', insert: 'orvia.applyImpulse(', kind: 'method', detail: 'Aplica impulso físico ao objeto' },
  { label: 'orvia.jump(name?)', insert: 'orvia.jump(', kind: 'method', detail: 'Executa pulo físico' },
  { label: 'orvia.setMaterial(name, patch)', insert: "orvia.setMaterial(, { color: '#35d6c8' })", kind: 'method', detail: 'Altera cor, rugosidade, emissivo' },
  { label: 'orvia.setLight(name, patch)', insert: 'orvia.setLight(, { intensity: 2 })', kind: 'method', detail: 'Altera intensidade ou cor da luz' },
  { label: 'orvia.setCamera(name)', insert: 'orvia.setCamera(', kind: 'method', detail: 'Ativa câmera específica no Play' },
  { label: 'orvia.setVisible(name, bool)', insert: 'orvia.setVisible(, true)', kind: 'method', detail: 'Mostra ou oculta objeto' },
  { label: 'orvia.play()', insert: 'orvia.play()', kind: 'method', detail: 'Inicia Play Mode' },
  { label: 'orvia.pause()', insert: 'orvia.pause()', kind: 'method', detail: 'Pausa Play Mode' },
  { label: 'orvia.stop()', insert: 'orvia.stop()', kind: 'method', detail: 'Encerra Play Mode' },
  { label: 'orvia.time', insert: 'orvia.time', kind: 'prop', detail: 'Tempo decorrido em segundos' },
  { label: 'orvia.frame', insert: 'orvia.frame', kind: 'prop', detail: 'Quadro atual' },
  { label: 'self.move(dx, dy, dz)', insert: 'self.move(', kind: 'method', detail: 'Desloca o objeto dono do script' },
  { label: 'self.rotate(dx, dy, dz)', insert: 'self.rotate(', kind: 'method', detail: 'Gira o objeto dono do script' },
  { label: 'self.getPosition()', insert: 'self.getPosition()', kind: 'method', detail: 'Lê posição [x, y, z]' },
  { label: 'self.setPosition(x, y, z)', insert: 'self.setPosition(', kind: 'method', detail: 'Define posição [x, y, z]' },
  { label: 'self.getRotation()', insert: 'self.getRotation()', kind: 'method', detail: 'Lê rotação [x, y, z]' },
  { label: 'self.setRotation(x, y, z)', insert: 'self.setRotation(', kind: 'method', detail: 'Define rotação [x, y, z]' },
  { label: 'self.setScale(x, y, z)', insert: 'self.setScale(', kind: 'method', detail: 'Define escala [x, y, z]' },
  { label: 'self.applyImpulse(vx, vy, vz)', insert: 'self.applyImpulse(', kind: 'method', detail: 'Aplica impulso físico em self' },
  { label: 'self.setVisible(bool)', insert: 'self.setVisible(', kind: 'method', detail: 'Alterna visibilidade de self' },
  { label: "'Space'", insert: "'Space'", kind: 'key', detail: 'Tecla Espaço' },
  { label: "'KeyW'", insert: "'KeyW'", kind: 'key', detail: 'Tecla W' },
  { label: "'KeyA'", insert: "'KeyA'", kind: 'key', detail: 'Tecla A' },
  { label: "'KeyS'", insert: "'KeyS'", kind: 'key', detail: 'Tecla S' },
  { label: "'KeyD'", insert: "'KeyD'", kind: 'key', detail: 'Tecla D' },
  { label: "'ArrowUp'", insert: "'ArrowUp'", kind: 'key', detail: 'Seta Cima' },
  { label: "'ArrowDown'", insert: "'ArrowDown'", kind: 'key', detail: 'Seta Baixo' },
  { label: "'ArrowLeft'", insert: "'ArrowLeft'", kind: 'key', detail: 'Seta Esquerda' },
  { label: "'ArrowRight'", insert: "'ArrowRight'", kind: 'key', detail: 'Seta Direita' },
  { label: 'Math.sin(x)', insert: 'Math.sin(', kind: 'method', detail: 'Seno em radianos' },
  { label: 'Math.cos(x)', insert: 'Math.cos(', kind: 'method', detail: 'Cosseno em radianos' },
];

const SNIPPETS: Array<{ label: string; code: string }> = [
  {
    label: 'Mover (WASD/Setas)',
    code: `function onStart(orvia, self) {\n  orvia.log('Controle ativo em ' + (self ? self.name : 'cena'));\n}\n\nfunction onUpdate(orvia, self, dt) {\n  if (!self) return;\n  const speed = 3.2;\n  if (orvia.isKeyDown('ArrowRight') || orvia.isKeyDown('KeyD')) self.move(speed * dt, 0, 0);\n  if (orvia.isKeyDown('ArrowLeft') || orvia.isKeyDown('KeyA')) self.move(-speed * dt, 0, 0);\n  if (orvia.isKeyDown('ArrowUp') || orvia.isKeyDown('KeyW')) self.move(0, speed * dt, 0);\n  if (orvia.isKeyDown('ArrowDown') || orvia.isKeyDown('KeyS')) self.move(0, -speed * dt, 0);\n}\n`,
  },
  {
    label: 'Girar Contínuo',
    code: `function onUpdate(orvia, self, dt) {\n  if (!self) return;\n  self.rotate(0, dt * 1.8, 0);\n}\n`,
  },
  {
    label: 'Pulo (Espaço)',
    code: `function onUpdate(orvia, self, dt) {\n  if (!self) return;\n  if (orvia.isKeyDown('Space')) {\n    self.applyImpulse(0, 6.5, 0);\n  }\n}\n`,
  },
  {
    label: 'Pulsar Escala',
    code: `let t = 0;\nfunction onUpdate(orvia, self, dt) {\n  if (!self) return;\n  t += dt * 4;\n  const s = 1 + Math.sin(t) * 0.18;\n  self.setScale(s, s, s);\n}\n`,
  },
  {
    label: 'Cor Dinâmica',
    code: `let t = 0;\nfunction onUpdate(orvia, self, dt) {\n  if (!self) return;\n  t += dt * 2;\n  const hex = Math.sin(t) > 0 ? '#35d6c8' : '#8b7cff';\n  orvia.setMaterial(self.name, { color: hex });\n}\n`,
  },
  {
    label: 'Log / Debug',
    code: `function onStart(orvia, self) {\n  orvia.log('Iniciou!', self ? self.name : orvia.objects().length + ' objetos');\n  orvia.notify('Script executado!');\n}\n`,
  },
];

const JS_KEYWORDS = new Set([
  'function', 'const', 'let', 'var', 'if', 'else', 'for', 'while', 'do', 'switch',
  'case', 'break', 'continue', 'return', 'true', 'false', 'null', 'undefined', 'new',
  'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'in', 'of', 'this',
  'class', 'extends', 'export', 'import', 'default', 'async', 'await', 'void',
]);
const ENGINE_GLOBALS = new Set(['orvia', 'self', 'dt', 'THREE', 'Math', 'console', 'onStart', 'onUpdate']);

const TOKEN_RE = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b|[{}()[\].,:;+\-*/=<>!&|?]+|\s+|.)/g;

function renderHighlightedLine(line: string, lineIdx: number) {
  if (!line) return '\n';
  const tokens = line.match(TOKEN_RE) ?? [line];
  return (
    <>
      {tokens.map((tok, i) => {
        if (tok.startsWith('//') || tok.startsWith('/*')) {
          return <span key={`${lineIdx}-${i}`} className="tok-com">{tok}</span>;
        }
        if (tok.startsWith("'") || tok.startsWith('"') || tok.startsWith('`')) {
          return <span key={`${lineIdx}-${i}`} className="tok-str">{tok}</span>;
        }
        if (/^\d/.test(tok)) {
          return <span key={`${lineIdx}-${i}`} className="tok-num">{tok}</span>;
        }
        if (JS_KEYWORDS.has(tok)) {
          return <span key={`${lineIdx}-${i}`} className="tok-kw">{tok}</span>;
        }
        if (ENGINE_GLOBALS.has(tok)) {
          return <span key={`${lineIdx}-${i}`} className="tok-api">{tok}</span>;
        }
        if (/^[A-Za-z_$]/.test(tok)) {
          const next = tokens[i + 1];
          if (next && next.startsWith('(')) {
            return <span key={`${lineIdx}-${i}`} className="tok-fn">{tok}</span>;
          }
          return <span key={`${lineIdx}-${i}`} className="tok-id">{tok}</span>;
        }
        if (/^[{}()[\].,:;+\-*/=<>!&|?]+$/.test(tok)) {
          return <span key={`${lineIdx}-${i}`} className="tok-op">{tok}</span>;
        }
        return <Fragment key={`${lineIdx}-${i}`}>{tok}</Fragment>;
      })}
      {'\n'}
    </>
  );
}

function validateJsSyntax(code: string): { ok: true } | { ok: false; message: string; line: number | null } {
  try {
    new Function('orvia', 'self', 'dt', 'THREE', code);
    return { ok: true };
  } catch (err: any) {
    const msg = err?.message ? String(err.message) : String(err);
    const lineMatch = /<anonymous>:(\d+)/.exec(err?.stack ?? '') || /line (\d+)/i.exec(msg);
    const line = lineMatch ? Math.max(1, Number(lineMatch[1]) - 2) : null;
    return { ok: false, message: msg, line };
  }
}

export function ScriptWorkspace() {
  const project = useStudio((s) => s.project);
  const revision = useStudio((s) => s.revision);
  const target = useStudio((s) => s.scriptEditorTarget);
  const open = useStudio((s) => s.scriptWorkspaceOpen);
  const openScriptEditor = useStudio((s) => s.openScriptEditor);
  const closeScriptWorkspace = useStudio((s) => s.closeScriptWorkspace);
  const addProjectScript = useStudio((s) => s.addProjectScript);
  const updateProjectScript = useStudio((s) => s.updateProjectScript);
  const deleteProjectScript = useStudio((s) => s.deleteProjectScript);
  const attachScriptToObject = useStudio((s) => s.attachScriptToObject);
  const removeObjectScript = useStudio((s) => s.removeObjectScript);
  const updateObject = useStudio((s) => s.updateObject);
  const undo = useStudio((s) => s.undo);
  const redo = useStudio((s) => s.redo);
  const markSaved = useStudio((s) => s.markSaved);
  const log = useStudio((s) => s.log);
  const consoleLogs = useStudio((s) => s.console);
  const playStatus = usePlayMode((s) => s.status);
  const startPlay = usePlayMode((s) => s.play);
  const stopPlay = usePlayMode((s) => s.stop);

  const [openTabs, setOpenTabs] = useState<ScriptTabRef[]>([]);
  const [nameDraft, setNameDraft] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [cursorLine, setCursorLine] = useState(1);
  const [cursorCol, setCursorCol] = useState(1);
  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceValue, setReplaceValue] = useState('');
  const [globalQuery, setGlobalQuery] = useState('');
  const [replInput, setReplInput] = useState('');
  const [stepCount, setStepCount] = useState(0);
  const [debugTick, setDebugTick] = useState(0);
  const [bottomTab, setBottomTab] = useState<BottomTabId>('output');
  const [bottomOpen, setBottomOpen] = useState(true);
  const [activeMenu, setActiveMenu] = useState<TopMenuId>(null);
  const [fontSize, setFontSize] = useState<12 | 13 | 14 | 15>(13);
  const [helpOpen, setHelpOpen] = useState(false);
  const [breakpoints, setBreakpoints] = useState<Record<string, number[]>>({});
  const [acQuery, setAcQuery] = useState<{ prefix: string; startPos: number; top: number; left: number } | null>(null);
  const [acIndex, setAcIndex] = useState(0);
  const [attachObjId, setAttachObjId] = useState('');

  const editorRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const menubarRef = useRef<HTMLDivElement>(null);
  const pendingJumpLineRef = useRef<number | null>(null);

  const lineHeightPx = Math.round(fontSize * 1.58);

  useEffect(() => {
    if (!target) return;
    setOpenTabs((prev) => {
      const k = tabKey(target);
      if (prev.some((t) => tabKey(t) === k)) return prev;
      return [...prev, target];
    });
  }, [target]);

  useEffect(() => {
    if (!project) return;
    setOpenTabs((prev) =>
      prev.filter((t) =>
        t.kind === 'project'
          ? (project.scripts ?? []).some((s) => s.id === t.scriptId)
          : project.objects.some((o) => o.id === t.objectId && Boolean(o.script)),
      ),
    );
  }, [project, revision]);

  useEffect(() => {
    if (!activeMenu) return;
    const close = (e: MouseEvent) => {
      if (menubarRef.current && !menubarRef.current.contains(e.target as Node)) {
        setActiveMenu(null);
      }
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [activeMenu]);

  const resolved = useMemo(() => {
    if (!project || !target) return null;
    if (target.kind === 'project') {
      const scr = (project.scripts ?? []).find((s) => s.id === target.scriptId);
      if (!scr) return null;
      return {
        key: tabKey(target),
        kind: 'project' as const,
        id: scr.id,
        name: scr.name,
        enabled: scr.enabled,
        code: scr.code,
        path: `res://scripts/${scr.name}`,
        ownerLabel: 'Script do Projeto',
      };
    }
    const obj = project.objects.find((o) => o.id === target.objectId);
    if (!obj?.script) return null;
    const fname = obj.script.name || `${obj.name.toLowerCase().replace(/\s+/g, '_')}.js`;
    return {
      key: tabKey(target),
      kind: 'object' as const,
      id: obj.id,
      name: fname,
      enabled: obj.script.enabled,
      code: obj.script.code,
      path: `res://objetos/${obj.name}/${fname}`,
      ownerLabel: `Objeto: ${obj.name}`,
    };
  }, [project, target, revision]);

  useEffect(() => {
    if (resolved) {
      setNameDraft(resolved.name);
      setEditingName(false);
    }
  }, [resolved?.id, resolved?.kind]);

  useEffect(() => {
    if (!resolved || pendingJumpLineRef.current === null) return;
    const targetLn = pendingJumpLineRef.current;
    pendingJumpLineRef.current = null;
    requestAnimationFrame(() => {
      const el = editorRef.current;
      if (!el) return;
      const lns = resolved.code.split('\n');
      let offset = 0;
      for (let i = 0; i < Math.min(targetLn - 1, lns.length); i++) offset += lns[i].length + 1;
      el.focus();
      el.selectionStart = el.selectionEnd = offset;
      el.scrollTop = Math.max(0, (targetLn - 4) * lineHeightPx);
      if (preRef.current) preRef.current.scrollTop = el.scrollTop;
      if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
      setCursorLine(targetLn);
      setCursorCol(1);
    });
  }, [resolved?.key, resolved?.code, lineHeightPx]);

  const diagnostics = useMemo(
    () => (resolved ? validateJsSyntax(resolved.code) : { ok: true as const }),
    [resolved?.code],
  );

  const symbols = useMemo(() => {
    if (!resolved) return [];
    const list: Array<{ label: string; kind: 'fn' | 'var'; line: number }> = [];
    const lns = resolved.code.split('\n');
    lns.forEach((ln, idx) => {
      const fnM = /^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/.exec(ln);
      if (fnM) list.push({ label: `${fnM[1]}(${fnM[2].trim()})`, kind: 'fn', line: idx + 1 });
      const varM = /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/.exec(ln);
      if (varM) list.push({ label: varM[1], kind: 'var', line: idx + 1 });
    });
    return list;
  }, [resolved?.code]);

  const activeSymbolLabel = useMemo(() => {
    let best = '';
    for (const s of symbols) {
      if (s.line <= cursorLine) best = s.label;
    }
    return best;
  }, [symbols, cursorLine]);

  const acMatches = useMemo(() => {
    if (!acQuery) return [];
    const q = acQuery.prefix.toLowerCase();
    return ENGINE_COMPLETIONS.filter((item) => item.label.toLowerCase().includes(q)).slice(0, 10);
  }, [acQuery]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindOpen(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setFindOpen(true);
        setReplaceOpen(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (project) {
          void saveProject(project).then(() => {
            markSaved();
            log('Scripts salvos no projeto.');
          });
        }
      } else if (e.key === 'Escape') {
        if (acQuery) setAcQuery(null);
        else if (activeMenu) setActiveMenu(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, project, acQuery, activeMenu, markSaved, log]);

  const mode = resolveEngineMode(project);
  const modeObjects = useMemo(
    () => (project ? filterObjectsForMode(project.objects, mode) : []),
    [project, mode],
  );
  const projectScripts = project?.scripts ?? [];
  const objectScripts = useMemo(
    () => modeObjects.filter((o) => Boolean(o.script)),
    [modeObjects],
  );
  const attachableObjects = useMemo(
    () => modeObjects.filter((o) => !o.script),
    [modeObjects],
  );

  const globalMatches = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q || !project) return [];
    const out: Array<{ ref: ScriptTabRef; title: string; line: number; text: string }> = [];
    for (const s of projectScripts) {
      const linesArr = s.code.split('\n');
      linesArr.forEach((lnText, idx) => {
        if (lnText.toLowerCase().includes(q)) {
          out.push({ ref: { kind: 'project', scriptId: s.id }, title: s.name, line: idx + 1, text: lnText.trim() });
        }
      });
    }
    for (const o of objectScripts) {
      const linesArr = (o.script?.code ?? '').split('\n');
      linesArr.forEach((lnText, idx) => {
        if (lnText.toLowerCase().includes(q)) {
          out.push({
            ref: { kind: 'object', objectId: o.id },
            title: o.script?.name || `${o.name}.js`,
            line: idx + 1,
            text: lnText.trim(),
          });
        }
      });
    }
    return out;
  }, [globalQuery, project, projectScripts, objectScripts]);

  if (!open || !project) return null;

  const activeBps = resolved ? (breakpoints[resolved.key] ?? []) : [];
  const totalBreakpoints = Object.values(breakpoints).reduce((sum, arr) => sum + arr.length, 0);

  const resolveTabName = (t: ScriptTabRef): string => {
    if (t.kind === 'project') {
      return projectScripts.find((s) => s.id === t.scriptId)?.name ?? 'script.js';
    }
    const obj = project.objects.find((o) => o.id === t.objectId);
    return obj?.script?.name || `${obj?.name ?? 'objeto'}.js`;
  };

  const closeTab = (t: ScriptTabRef) => {
    const k = tabKey(t);
    const remaining = openTabs.filter((x) => tabKey(x) !== k);
    setOpenTabs(remaining);
    if (target && tabKey(target) === k) {
      openScriptEditor(remaining.length ? remaining[remaining.length - 1] : null);
    }
  };

  const commitName = () => {
    setEditingName(false);
    if (!resolved) return;
    const clean = nameDraft.trim();
    if (!clean) {
      setNameDraft(resolved.name);
      return;
    }
    const finalName = clean.endsWith('.js') ? clean : `${clean}.js`;
    if (resolved.kind === 'project') {
      updateProjectScript(resolved.id, { name: finalName }, false);
    } else {
      const obj = project.objects.find((o) => o.id === resolved.id);
      if (obj?.script) {
        updateObject(obj.id, { script: { ...obj.script, name: finalName } }, false);
      }
    }
    setNameDraft(finalName);
  };

  const setCode = (code: string) => {
    if (!resolved) return;
    if (resolved.kind === 'project') {
      updateProjectScript(resolved.id, { code }, true);
    } else {
      const obj = project.objects.find((o) => o.id === resolved.id);
      if (obj?.script) {
        updateObject(obj.id, { script: { ...obj.script, code } }, true);
      }
    }
  };

  const toggleEnabled = () => {
    if (!resolved) return;
    const next = !resolved.enabled;
    if (resolved.kind === 'project') {
      updateProjectScript(resolved.id, { enabled: next }, false);
    } else {
      const obj = project.objects.find((o) => o.id === resolved.id);
      if (obj?.script) {
        updateObject(obj.id, { script: { ...obj.script, enabled: next } }, false);
      }
    }
  };

  const handleDuplicate = () => {
    if (!resolved) return;
    const base = resolved.name.replace(/\.js$/i, '');
    addProjectScript(`${base}_copia`, resolved.code);
  };

  const handleDelete = () => {
    if (!resolved) return;
    if (resolved.kind === 'project') deleteProjectScript(resolved.id);
    else removeObjectScript(resolved.id);
  };

  const toggleBreakpoint = (lineNum: number) => {
    if (!resolved) return;
    setBreakpoints((prev) => {
      const current = prev[resolved.key] ?? [];
      const next = current.includes(lineNum)
        ? current.filter((n) => n !== lineNum)
        : [...current, lineNum].sort((a, b) => a - b);
      return { ...prev, [resolved.key]: next };
    });
  };

  const toggleCommentLine = () => {
    const el = editorRef.current;
    if (!el || !resolved) return;
    const lns = resolved.code.split('\n');
    const idx = Math.max(0, Math.min(lns.length - 1, cursorLine - 1));
    const ln = lns[idx];
    if (/^\s*\/\//.test(ln)) lns[idx] = ln.replace(/^(\s*)\/\/\s?/, '$1');
    else lns[idx] = ln.replace(/^(\s*)/, '$1// ');
    setCode(lns.join('\n'));
  };

  const saveAllScripts = () => {
    void saveProject(project).then(() => {
      markSaved();
      log(`Projeto salvo (${resolved ? resolved.name : 'scripts'}).`);
    });
  };

  const updateCursorMeta = (el: HTMLTextAreaElement) => {
    const pos = el.selectionStart;
    const before = el.value.slice(0, pos);
    const lns = before.split('\n');
    const ln = lns.length;
    const col = lns[lns.length - 1].length + 1;
    setCursorLine(ln);
    setCursorCol(col);

    const m = /(orvia\.[\w$]*|self\.[\w$]*|Math\.[\w$]*|['"][A-Za-z0-9]*|[A-Za-z_$][\w$]{1,})$/.exec(before);
    if (m) {
      const startPos = pos - m[1].length;
      const top = Math.max(18, Math.min(340, ln * lineHeightPx - el.scrollTop + 26));
      const left = Math.max(48, Math.min(460, col * 7.8));
      setAcQuery({ prefix: m[1], startPos, top, left });
      setAcIndex(0);
    } else {
      setAcQuery(null);
    }
  };

  const applyAutocomplete = (item: AutocompleteItem) => {
    const el = editorRef.current;
    if (!el || !resolved || !acQuery) return;
    const end = el.selectionStart;
    const nextCode = `${resolved.code.slice(0, acQuery.startPos)}${item.insert}${resolved.code.slice(end)}`;
    const nextCaret = acQuery.startPos + item.insert.length;
    setCode(nextCode);
    setAcQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = nextCaret;
      updateCursorMeta(el);
    });
  };

  const jumpToLine = (lineNum: number) => {
    const el = editorRef.current;
    if (!el || !resolved) return;
    const lns = resolved.code.split('\n');
    let offset = 0;
    for (let i = 0; i < Math.min(lineNum - 1, lns.length); i++) {
      offset += lns[i].length + 1;
    }
    el.focus();
    el.selectionStart = el.selectionEnd = offset;
    el.scrollTop = Math.max(0, (lineNum - 4) * lineHeightPx);
    if (preRef.current) preRef.current.scrollTop = el.scrollTop;
    if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
    setCursorLine(lineNum);
    setCursorCol(1);
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (acQuery && acMatches.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAcIndex((i) => (i + 1) % acMatches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAcIndex((i) => (i - 1 + acMatches.length) % acMatches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyAutocomplete(acMatches[acIndex] ?? acMatches[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setAcQuery(null);
        return;
      }
    }

    if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
      e.preventDefault();
      const el = e.currentTarget;
      const pos = el.selectionStart;
      const before = el.value.slice(0, pos);
      const lns = before.split('\n');
      const m = /([\w$.]*)$/.exec(before);
      setAcQuery({
        prefix: m?.[1] ?? '',
        startPos: pos - (m?.[1].length ?? 0),
        top: Math.max(20, lns.length * lineHeightPx - el.scrollTop + 26),
        left: Math.max(54, lns[lns.length - 1].length * 7.8),
      });
      setAcIndex(0);
      return;
    }

    if (e.key === 'Tab' && resolved) {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${resolved.code.slice(0, start)}  ${resolved.code.slice(end)}`;
      setCode(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2;
      });
      return;
    }

    if (e.key === 'Enter' && resolved) {
      const el = e.currentTarget;
      const start = el.selectionStart;
      const before = resolved.code.slice(0, start);
      const curLine = before.split('\n').pop() ?? '';
      const indent = /^\s*/.exec(curLine)?.[0] ?? '';
      const extra = curLine.trimEnd().endsWith('{') ? '  ' : '';
      if (indent || extra) {
        e.preventDefault();
        const insert = `\n${indent}${extra}`;
        const next = `${resolved.code.slice(0, start)}${insert}${resolved.code.slice(el.selectionEnd)}`;
        setCode(next);
        requestAnimationFrame(() => {
          el.selectionStart = el.selectionEnd = start + insert.length;
          updateCursorMeta(el);
        });
      }
    }
  };

  const runSinglePhase = (phase: 'onStart' | 'onUpdate') => {
    if (!resolved) return;
    const check = validateJsSyntax(resolved.code);
    if (!check.ok) {
      log(`[JS:${resolved.name}] Erro de sintaxe: ${check.message}`);
      setBottomTab('errors');
      setBottomOpen(true);
      return;
    }
    try {
      const orvia = createLiveOrviaApi(null);
      const self = resolved.kind === 'object' ? orvia.find(resolved.id) : orvia.selected();
      const runner = new Function(
        'orvia',
        'self',
        'dt',
        'THREE',
        `${resolved.code}
        const __hasHooks = typeof onStart === 'function' || typeof onUpdate === 'function';
        if (${JSON.stringify(phase)} === 'onStart') {
          if (typeof onStart === 'function') return onStart(orvia, self);
        } else {
          if (typeof onUpdate === 'function') return onUpdate(orvia, self, dt);
        }
        return __hasHooks ? undefined : '__INLINE__';`,
      );
      const res = runner(orvia, self, 0.016, THREE);
      setStepCount((c) => c + 1);
      setDebugTick((t) => t + 1);
      log(`[Script] ${resolved.name} -> ${res === '__INLINE__' ? 'executado' : `${phase}()`} concluído sem erros.`);
      setBottomTab('output');
      setBottomOpen(true);
    } catch (err: any) {
      log(`[JS:${resolved.name}] Erro em execução: ${err?.message ?? String(err)}`);
      setBottomTab('errors');
      setBottomOpen(true);
    }
  };

  const submitRepl = () => {
    if (!replInput.trim()) return;
    evaluateSceneConsoleCommand(replInput);
    setReplInput('');
    setDebugTick((t) => t + 1);
  };

  const findNext = () => {
    if (!findQuery.trim() || !resolved || !editorRef.current) return;
    const el = editorRef.current;
    const q = findQuery.toLowerCase();
    const hay = resolved.code.toLowerCase();
    const from = el.selectionEnd;
    let idx = hay.indexOf(q, from);
    if (idx === -1) idx = hay.indexOf(q, 0);
    if (idx >= 0) {
      const ln = resolved.code.slice(0, idx).split('\n').length;
      el.focus();
      el.setSelectionRange(idx, idx + findQuery.length);
      el.scrollTop = Math.max(0, (ln - 4) * lineHeightPx);
      if (preRef.current) preRef.current.scrollTop = el.scrollTop;
      if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
      setCursorLine(ln);
    }
  };

  const replaceCurrent = () => {
    if (!findQuery.trim() || !resolved || !editorRef.current) return;
    const el = editorRef.current;
    const sel = resolved.code.slice(el.selectionStart, el.selectionEnd);
    if (sel.toLowerCase() === findQuery.toLowerCase()) {
      const next = `${resolved.code.slice(0, el.selectionStart)}${replaceValue}${resolved.code.slice(el.selectionEnd)}`;
      const pos = el.selectionStart + replaceValue.length;
      setCode(next);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(pos, pos);
      });
    } else {
      findNext();
    }
  };

  const replaceAll = () => {
    if (!findQuery.trim() || !resolved) return;
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const next = resolved.code.replace(new RegExp(escaped, 'gi'), replaceValue);
    setCode(next);
  };

  const lines = resolved ? resolved.code.split('\n') : [''];
  const hasStartHook = resolved ? /\bfunction\s+onStart\b|\bconst\s+onStart\s*=|\blet\s+onStart\s*=/.test(resolved.code) : false;
  const hasUpdateHook = resolved ? /\bfunction\s+onUpdate\b|\bconst\s+onUpdate\s*=|\blet\s+onUpdate\s*=/.test(resolved.code) : false;
  const attachedObj = resolved?.kind === 'object'
    ? modeObjects.find((o) => o.id === resolved.id) ?? null
    : modeObjects.find((o) => o.id === useStudio.getState().selection.objectIds[0]) ?? null;

  const scriptLogs = consoleLogs.filter((l) =>
    l.includes('[JS') || l.includes('[DEBUG]') || l.includes('Script') || l.includes('> ') || l.includes('Erro'),
  ).slice(0, 50);

  const errorLogs = consoleLogs.filter((l) =>
    l.includes('[JS') || l.includes('Erro') || l.includes('[ERRO]'),
  ).slice(0, 30);

  const errorCount = (diagnostics.ok ? 0 : 1) + errorLogs.length;

  void debugTick;

  return (
    <div className="ide-root" role="dialog" aria-modal="true" aria-label="Editor de Script Orvia">
      {/* Left Explorer + Structure/Methods Sidebar */}
      <aside className="ide-sidebar-left">
        <div className="ide-side-card ide-explorer-card">
          <div className="ide-side-head">
            <span><FolderOpen size={13} /> Explorador de Scripts</span>
            <button
              type="button"
              className="mini"
              title="Novo script no projeto"
              onClick={() => addProjectScript()}
            >
              <Plus size={13} />
            </button>
          </div>

          <div className="ide-attach-row">
            <select
              value={attachObjId}
              onChange={(e) => {
                const id = e.target.value;
                if (id) {
                  attachScriptToObject(id);
                  setAttachObjId('');
                }
              }}
            >
              <option value="">+ Acoplar script em objeto…</option>
              {attachableObjects.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </div>

          <div className="ide-file-list">
            {projectScripts.length === 0 && objectScripts.length === 0 && (
              <div className="ide-side-empty">Nenhum script criado ainda.</div>
            )}
            {projectScripts.map((s) => {
              const active = target?.kind === 'project' && target.scriptId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`ide-file-row${active ? ' active' : ''}`}
                  onClick={() => openScriptEditor({ kind: 'project', scriptId: s.id })}
                >
                  <span className={`ide-file-dot${active ? ' on' : ''}`} />
                  <FileCode size={13} className="ide-ic-proj" />
                  <span className="ide-row-name">{s.name}</span>
                  {!s.enabled && <span className="ide-row-state">off</span>}
                </button>
              );
            })}
            {objectScripts.map((o) => {
              const active = target?.kind === 'object' && target.objectId === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  className={`ide-file-row${active ? ' active' : ''}`}
                  onClick={() => openScriptEditor({ kind: 'object', objectId: o.id })}
                >
                  <span className={`ide-file-dot${active ? ' on' : ''}`} />
                  <Code2 size={13} className="ide-ic-obj" />
                  <span className="ide-row-name">{o.script?.name || `${o.name}.js`}</span>
                  <span className="ide-row-state">{o.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="ide-side-card ide-outline-card">
          <div className="ide-side-head">
            <span><Code2 size={13} /> Estrutura / Métodos</span>
            <span className="ide-side-count">{symbols.length}</span>
          </div>
          <div className="ide-file-list">
            {symbols.length === 0 && (
              <div className="ide-side-empty">Sem funções ou variáveis neste arquivo.</div>
            )}
            {symbols.map((sym, i) => (
              <button
                key={`${sym.label}-${i}`}
                type="button"
                className={`ide-file-row ide-sym-row${sym.line === cursorLine ? ' active' : ''}`}
                onClick={() => jumpToLine(sym.line)}
              >
                <span className={`ide-sym-bullet ${sym.kind}`} />
                <span className="ide-row-name">{sym.kind === 'fn' ? `func ${sym.label}` : `var ${sym.label}`}</span>
                <span className="ide-row-state">L{sym.line}</span>
              </button>
            ))}
          </div>
        </div>
      </aside>

      {/* Main Right Workspace */}
      <div className="ide-main">
        {/* Top Path Breadcrumb Bar */}
        <header className="ide-topbar">
          <div className="ide-breadcrumb">
            <button type="button" className="btn small" onClick={closeScriptWorkspace} title="Voltar ao Editor">
              <ArrowLeft size={13} /> Voltar
            </button>
            <FolderOpen size={13} className="ide-crumb-ico" />
            {resolved ? (
              <>
                {editingName ? (
                  <input
                    autoFocus
                    className="ide-name-input"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onBlur={commitName}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                      if (e.key === 'Escape') {
                        setNameDraft(resolved.name);
                        setEditingName(false);
                      }
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="ide-crumb-path"
                    onClick={() => setEditingName(true)}
                    title="Clique para renomear o arquivo"
                  >
                    {resolved.path}
                  </button>
                )}
                {activeSymbolLabel && (
                  <>
                    <ChevronRight size={12} className="ide-crumb-sep" />
                    <span className="ide-crumb-sym">{activeSymbolLabel}</span>
                  </>
                )}
              </>
            ) : (
              <span className="ide-crumb-path">res://scripts/</span>
            )}
          </div>

          <div className="ide-top-right">
            {resolved && (
              <>
                <span className="ide-owner-text">{resolved.ownerLabel}</span>
                <button
                  type="button"
                  className={`btn small${resolved.enabled ? ' active' : ''}`}
                  onClick={toggleEnabled}
                  title="Ativar ou desativar execução deste script"
                >
                  <Power size={12} /> {resolved.enabled ? 'Ativo' : 'Pausado'}
                </button>
                <button
                  type="button"
                  className="btn small danger"
                  onClick={handleDelete}
                  title="Excluir script selecionado"
                >
                  <Trash2 size={12} />
                </button>
              </>
            )}
            <button type="button" className="iconbtn" onClick={closeScriptWorkspace} title="Fechar tela de Script">
              <X size={15} />
            </button>
          </div>
        </header>

        {/* Menu Bar + Compact Action Icons */}
        <div className="ide-menubar" ref={menubarRef}>
          <nav className="ide-menus">
            {(
              [
                ['file', 'Arquivo'],
                ['edit', 'Editar'],
                ['search', 'Buscar'],
                ['script', 'Script'],
                ['tools', 'Ferramentas'],
                ['help', 'Ajuda'],
              ] as Array<[Exclude<TopMenuId, null>, string]>
            ).map(([id, label]) => (
              <div key={id} className="ide-menu-wrap">
                <button
                  type="button"
                  className={`ide-menu-btn${activeMenu === id ? ' active' : ''}`}
                  onClick={() => setActiveMenu((m) => (m === id ? null : id))}
                >
                  {label}
                </button>

                {activeMenu === id && (
                  <div className="ide-dropdown">
                    {id === 'file' && (
                      <>
                        <button type="button" onClick={() => { addProjectScript(); setActiveMenu(null); }}>
                          <Plus size={12} /> Novo Script
                        </button>
                        {resolved && (
                          <>
                            <button type="button" onClick={() => { handleDuplicate(); setActiveMenu(null); }}>
                              <Copy size={12} /> Duplicar Script
                            </button>
                            <button type="button" onClick={() => { setEditingName(true); setActiveMenu(null); }}>
                              <FileCode size={12} /> Renomear
                            </button>
                            <button type="button" onClick={() => { saveAllScripts(); setActiveMenu(null); }}>
                              <Save size={12} /> Salvar (Ctrl+S)
                            </button>
                            <div className="ide-dd-sep" />
                            <button
                              type="button"
                              onClick={() => {
                                if (target) closeTab(target);
                                setActiveMenu(null);
                              }}
                            >
                              <X size={12} /> Fechar Aba
                            </button>
                          </>
                        )}
                        <button type="button" onClick={() => { setActiveMenu(null); closeScriptWorkspace(); }}>
                          <ArrowLeft size={12} /> Voltar ao Editor
                        </button>
                      </>
                    )}

                    {id === 'edit' && (
                      <>
                        <button type="button" onClick={() => { undo(); setActiveMenu(null); }}>
                          <Undo2 size={12} /> Desfazer
                        </button>
                        <button type="button" onClick={() => { redo(); setActiveMenu(null); }}>
                          <Redo2 size={12} /> Refazer
                        </button>
                        {resolved && (
                          <>
                            <button type="button" onClick={() => { toggleCommentLine(); setActiveMenu(null); }}>
                              <Code2 size={12} /> Comentar / Descomentar Linha
                            </button>
                            <div className="ide-dd-sep" />
                            <div className="ide-dd-lbl">Modelos Prontos</div>
                            {SNIPPETS.map((s) => (
                              <button
                                key={s.label}
                                type="button"
                                onClick={() => { setCode(s.code); setActiveMenu(null); }}
                              >
                                <Code2 size={12} /> {s.label}
                              </button>
                            ))}
                          </>
                        )}
                      </>
                    )}

                    {id === 'search' && (
                      <>
                        <button
                          type="button"
                          onClick={() => { setFindOpen(true); setReplaceOpen(false); setActiveMenu(null); }}
                        >
                          <Search size={12} /> Localizar no Arquivo (Ctrl+F)
                        </button>
                        <button
                          type="button"
                          onClick={() => { setFindOpen(true); setReplaceOpen(true); setActiveMenu(null); }}
                        >
                          <Replace size={12} /> Substituir no Arquivo (Ctrl+H)
                        </button>
                        <button
                          type="button"
                          onClick={() => { setBottomTab('search'); setBottomOpen(true); setActiveMenu(null); }}
                        >
                          <FileSearch size={12} /> Buscar em Todos os Arquivos
                        </button>
                      </>
                    )}

                    {id === 'script' && (
                      <>
                        <button type="button" disabled={!resolved} onClick={() => { toggleEnabled(); setActiveMenu(null); }}>
                          <Power size={12} /> {resolved?.enabled ? 'Desativar Script' : 'Ativar Script'}
                        </button>
                        <button type="button" disabled={!resolved} onClick={() => { runSinglePhase('onStart'); setActiveMenu(null); }}>
                          <SkipForward size={12} /> Executar onStart()
                        </button>
                        <button type="button" disabled={!resolved} onClick={() => { runSinglePhase('onUpdate'); setActiveMenu(null); }}>
                          <StepForward size={12} /> Executar Passo (dt)
                        </button>
                        <div className="ide-dd-sep" />
                        <button type="button" disabled={!resolved} onClick={() => { handleDelete(); setActiveMenu(null); }}>
                          <Trash2 size={12} /> Excluir Script
                        </button>
                      </>
                    )}

                    {id === 'tools' && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            useStudio.setState({ console: [] });
                            setActiveMenu(null);
                          }}
                        >
                          <Terminal size={12} /> Limpar Saída do Console
                        </button>
                        <button
                          type="button"
                          onClick={() => { setBottomTab('debugger'); setBottomOpen(true); setActiveMenu(null); }}
                        >
                          <Bug size={12} /> Abrir Depurador
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFontSize((f) => (f === 12 ? 13 : f === 13 ? 14 : f === 14 ? 15 : 12));
                            setActiveMenu(null);
                          }}
                        >
                          <Type size={12} /> Tamanho da Fonte ({fontSize}px)
                        </button>
                      </>
                    )}

                    {id === 'help' && (
                      <button type="button" onClick={() => { setHelpOpen((h) => !h); setActiveMenu(null); }}>
                        <BookOpen size={12} /> {helpOpen ? 'Ocultar Referência API' : 'Referência Orvia API'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </nav>

          <div className="ide-tool-actions">
            <button type="button" className="iconbtn" onClick={saveAllScripts} title="Salvar (Ctrl+S)">
              <Save size={14} />
            </button>
            <button
              type="button"
              className={`iconbtn${findOpen ? ' active' : ''}`}
              onClick={() => setFindOpen((v) => !v)}
              title="Localizar no código (Ctrl+F)"
            >
              <Search size={14} />
            </button>
            <button
              type="button"
              className={`iconbtn${bottomTab === 'search' && bottomOpen ? ' active' : ''}`}
              onClick={() => { setBottomTab('search'); setBottomOpen(true); }}
              title="Buscar em todos os scripts"
            >
              <FileSearch size={14} />
            </button>
            <button
              type="button"
              className="iconbtn"
              onClick={() => setFontSize((f) => (f === 12 ? 13 : f === 13 ? 14 : f === 14 ? 15 : 12))}
              title={`Tamanho da fonte (${fontSize}px)`}
            >
              <Type size={14} />
            </button>
            <button type="button" className="iconbtn" onClick={undo} title="Desfazer">
              <Undo2 size={14} />
            </button>
            <button type="button" className="iconbtn" onClick={redo} title="Refazer">
              <Redo2 size={14} />
            </button>

            <button
              type="button"
              className={`ide-run-btn${playStatus === 'playing' ? ' is-playing' : ''}`}
              onClick={() => (playStatus === 'playing' ? stopPlay() : startPlay())}
              title="Executar cena e scripts no Play Mode"
            >
              {playStatus === 'playing' ? <Square size={11} fill="currentColor" /> : <Play size={11} fill="currentColor" />}
              <span>{playStatus === 'playing' ? 'Parar' : 'Run Script'}</span>
            </button>
          </div>
        </div>

        {/* Open File Tabs */}
        <div className="ide-tabs-bar">
          {openTabs.map((t) => {
            const k = tabKey(t);
            const isActive = target && tabKey(target) === k;
            return (
              <div
                key={k}
                className={`ide-tab${isActive ? ' active' : ''}`}
                onClick={() => openScriptEditor(t)}
              >
                <FileCode size={12} />
                <span>{resolveTabName(t)}</span>
                <button
                  type="button"
                  className="ide-tab-close"
                  onClick={(e) => { e.stopPropagation(); closeTab(t); }}
                  title="Fechar aba"
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="ide-tab-add"
            title="Novo arquivo de script"
            onClick={() => addProjectScript()}
          >
            <Plus size={13} />
          </button>
        </div>

        {/* Optional Find / Replace Strip */}
        {resolved && findOpen && (
          <div className="ide-find-strip">
            <form className="ide-find-form" onSubmit={(e) => { e.preventDefault(); findNext(); }}>
              <Search size={12} />
              <input
                autoFocus
                placeholder="Localizar no arquivo..."
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
              />
              <button type="submit" className="btn tiny">Próximo</button>
              <button
                type="button"
                className={`btn tiny${replaceOpen ? ' active' : ''}`}
                onClick={() => setReplaceOpen((v) => !v)}
              >
                <Replace size={11} /> Substituir
              </button>
            </form>
            {replaceOpen && (
              <div className="ide-find-form">
                <input
                  placeholder="Substituir por..."
                  value={replaceValue}
                  onChange={(e) => setReplaceValue(e.target.value)}
                />
                <button type="button" className="btn tiny" onClick={replaceCurrent}>Substituir</button>
                <button type="button" className="btn tiny" onClick={replaceAll}>Todos</button>
              </div>
            )}
            <button type="button" className="mini" onClick={() => setFindOpen(false)} title="Fechar busca">
              <X size={12} />
            </button>
          </div>
        )}

        {/* Optional API Quick Reference Bar */}
        {helpOpen && (
          <div className="ide-help-strip">
            <span>
              <b>Hooks:</b> <code>onStart(orvia, self)</code> · <code>onUpdate(orvia, self, dt)</code>
            </span>
            <span>
              <b>Objeto:</b> <code>self.move(x,y,z)</code> · <code>self.rotate(x,y,z)</code> · <code>self.setScale(x,y,z)</code>
            </span>
            <span>
              <b>Cena &amp; Entrada:</b> <code>orvia.find(nome)</code> · <code>orvia.isKeyDown('Space')</code> · <code>orvia.log(...)</code>
            </span>
            <button type="button" className="mini" onClick={() => setHelpOpen(false)}><X size={12} /></button>
          </div>
        )}

        {/* Full-Width Unlimited Code Editor */}
        {!resolved ? (
          <div className="ide-empty-workspace">
            <Code2 size={34} style={{ color: 'var(--accent)' }} />
            <b>Nenhum script aberto</b>
            <span>Selecione um script no Explorador à esquerda ou crie um novo arquivo para começar a programar.</span>
            <button type="button" className="btn small primary" onClick={() => addProjectScript('player')}>
              <Plus size={13} /> Criar primeiro script
            </button>
          </div>
        ) : (
          <div className="ide-editor-wrap" style={{ fontSize, lineHeight: `${lineHeightPx}px` }}>
            <div className="ide-gutter" ref={gutterRef}>
              {lines.map((_, idx) => {
                const ln = idx + 1;
                const isErr = !diagnostics.ok && diagnostics.line === ln;
                const isCur = cursorLine === ln;
                const hasBp = activeBps.includes(ln);
                return (
                  <div
                    key={ln}
                    style={{ height: lineHeightPx, lineHeight: `${lineHeightPx}px` }}
                    className={`ide-gutter-line${isErr ? ' is-err' : ''}${isCur ? ' is-cur' : ''}${hasBp ? ' has-bp' : ''}`}
                    onClick={() => toggleBreakpoint(ln)}
                    title="Clique para alternar breakpoint"
                  >
                    <span className={`ide-bp-dot${hasBp ? ' active' : ''}`} />
                    <span>{ln}</span>
                  </div>
                );
              })}
            </div>

            <div className="ide-code-layer">
              <pre
                className="ide-pre"
                ref={preRef}
                aria-hidden="true"
                style={{ fontSize, lineHeight: `${lineHeightPx}px` }}
              >
                {lines.map((ln, idx) => (
                  <div
                    key={idx}
                    style={{ minHeight: lineHeightPx }}
                    className={`ide-hl-line${!diagnostics.ok && diagnostics.line === idx + 1 ? ' err' : ''}${cursorLine === idx + 1 ? ' cur' : ''}`}
                  >
                    {renderHighlightedLine(ln, idx)}
                  </div>
                ))}
              </pre>

              <textarea
                ref={editorRef}
                className="ide-textarea"
                style={{ fontSize, lineHeight: `${lineHeightPx}px` }}
                wrap="off"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                value={resolved.code}
                onChange={(e) => {
                  setCode(e.target.value);
                  updateCursorMeta(e.currentTarget);
                }}
                onKeyDown={handleEditorKeyDown}
                onClick={(e) => updateCursorMeta(e.currentTarget)}
                onKeyUp={(e) => {
                  if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
                    updateCursorMeta(e.currentTarget);
                  }
                }}
                onScroll={(e) => {
                  if (preRef.current) {
                    preRef.current.scrollTop = e.currentTarget.scrollTop;
                    preRef.current.scrollLeft = e.currentTarget.scrollLeft;
                  }
                  if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                }}
              />

              {acQuery && acMatches.length > 0 && (
                <div className="ide-ac-menu" style={{ top: acQuery.top, left: acQuery.left }}>
                  {acMatches.map((item, idx) => (
                    <button
                      key={item.label}
                      type="button"
                      className={`ide-ac-item${idx === acIndex ? ' active' : ''}`}
                      onMouseDown={(e) => { e.preventDefault(); applyAutocomplete(item); }}
                    >
                      <span className={`ide-ac-badge ${item.kind}`}>{item.kind}</span>
                      <b>{item.label}</b>
                      <span className="ide-ac-detail">{item.detail}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Bottom Dock: Saída | Depurador (n) | Console de Erros | Busca em Arquivos */}
        <section className={`ide-bottom-dock${bottomOpen ? '' : ' collapsed'}`}>
          <div className="ide-bottom-tabs">
            <button
              type="button"
              className={`ide-bottom-tab${bottomTab === 'output' && bottomOpen ? ' active' : ''}`}
              onClick={() => { setBottomTab('output'); setBottomOpen(true); }}
            >
              <Terminal size={12} /> Saída
            </button>
            <button
              type="button"
              className={`ide-bottom-tab${bottomTab === 'debugger' && bottomOpen ? ' active' : ''}`}
              onClick={() => { setBottomTab('debugger'); setBottomOpen(true); }}
            >
              <Bug size={12} /> Depurador ({totalBreakpoints})
            </button>
            <button
              type="button"
              className={`ide-bottom-tab${bottomTab === 'errors' && bottomOpen ? ' active' : ''}`}
              onClick={() => { setBottomTab('errors'); setBottomOpen(true); }}
            >
              <AlertTriangle size={12} /> Console de Erros {errorCount > 0 ? `(${errorCount})` : ''}
            </button>
            <button
              type="button"
              className={`ide-bottom-tab${bottomTab === 'search' && bottomOpen ? ' active' : ''}`}
              onClick={() => { setBottomTab('search'); setBottomOpen(true); }}
            >
              <Search size={12} /> Busca em Arquivos
            </button>

            <span className="spacer" />

            <div className="ide-bottom-meta">
              {resolved && (
                <>
                  <span>Ln {cursorLine}, Col {cursorCol}</span>
                  <span>·</span>
                  <span>{lines.length} linhas</span>
                  <span>·</span>
                  {diagnostics.ok ? (
                    <span className="ide-diag-ok"><CheckCircle2 size={11} /> Válido</span>
                  ) : (
                    <span className="ide-diag-err"><AlertCircle size={11} /> Erro</span>
                  )}
                </>
              )}
              <button
                type="button"
                className="mini"
                onClick={() => setBottomOpen((v) => !v)}
                title={bottomOpen ? 'Recolher painel inferior' : 'Expandir painel inferior'}
              >
                <ChevronDown size={13} style={{ transform: bottomOpen ? 'none' : 'rotate(180deg)' }} />
              </button>
            </div>
          </div>

          {bottomOpen && (
            <div className="ide-bottom-body">
              {bottomTab === 'output' && (
                <div className="ide-output-pane">
                  <div className="ide-output-actions">
                    <button type="button" className="btn tiny" disabled={!resolved} onClick={() => runSinglePhase('onStart')}>
                      <SkipForward size={11} /> Rodar onStart
                    </button>
                    <button type="button" className="btn tiny" disabled={!resolved} onClick={() => runSinglePhase('onUpdate')}>
                      <StepForward size={11} /> Passo (dt)
                    </button>
                    <span className="ide-step-info">Passos: {stepCount}</span>
                    <span className="spacer" />
                    <button type="button" className="btn tiny" onClick={() => useStudio.setState({ console: [] })}>
                      Limpar
                    </button>
                  </div>
                  <div className="ide-console-logs">
                    {scriptLogs.length === 0 ? (
                      <div className="ide-console-empty">
                        Orvia Engine Script pronto. Use <b>Run Script</b>, <b>Rodar onStart</b> ou execute um comando abaixo.
                      </div>
                    ) : (
                      scriptLogs.map((l, idx) => (
                        <div key={idx} className={`ide-log-line${l.includes('Erro') || l.includes('[ERRO]') ? ' err' : ''}`}>
                          {l}
                        </div>
                      ))
                    )}
                  </div>
                  <form className="ide-repl-form" onSubmit={(e) => { e.preventDefault(); submitRepl(); }}>
                    <span className="ide-repl-prompt">&gt;</span>
                    <input
                      placeholder="Executar comando na Engine (ex: orvia.objects().length)"
                      value={replInput}
                      onChange={(e) => setReplInput(e.target.value)}
                    />
                    <button type="submit" className="btn tiny primary">Executar</button>
                  </form>
                </div>
              )}

              {bottomTab === 'debugger' && (
                <div className="ide-debugger-grid">
                  <div className="ide-debug-col">
                    <div className="ide-debug-card-title"><Bug size={11} /> Breakpoints ({activeBps.length})</div>
                    {activeBps.length === 0 ? (
                      <div className="ide-side-empty">Clique em qualquer número de linha para marcar um breakpoint.</div>
                    ) : (
                      <div className="ide-bp-list">
                        {activeBps.map((ln) => (
                          <div key={ln} className="ide-bp-row">
                            <button type="button" className="ide-bp-jump" onClick={() => jumpToLine(ln)}>
                              <span className="ide-bp-dot active" /> Linha {ln}
                            </button>
                            <button type="button" className="mini" onClick={() => toggleBreakpoint(ln)}>
                              <X size={11} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="ide-debug-col">
                    <div className="ide-debug-card-title">Ciclo de Execução</div>
                    <div className="ide-watch-block">
                      <div className="ide-watch-row"><span>onStart(orvia, self)</span><code>{hasStartHook ? 'detectado' : '—'}</code></div>
                      <div className="ide-watch-row"><span>onUpdate(orvia, self, dt)</span><code>{hasUpdateHook ? 'detectado' : '—'}</code></div>
                      <div className="ide-watch-row"><span>Execução</span><code>{hasStartHook || hasUpdateHook ? 'Callbacks' : 'Inline por frame'}</code></div>
                    </div>
                  </div>

                  <div className="ide-debug-col">
                    <div className="ide-debug-card-title"><Eye size={11} /> Estado ao Vivo ({attachedObj ? attachedObj.name : `${modeObjects.length} objetos`})</div>
                    {attachedObj ? (
                      <div className="ide-watch-block">
                        <div className="ide-watch-row"><span>Posição</span><code>{attachedObj.transform.position.map((v) => v.toFixed(2)).join(', ')}</code></div>
                        <div className="ide-watch-row"><span>Rotação</span><code>{attachedObj.transform.rotation.map((v) => v.toFixed(2)).join(', ')}</code></div>
                        <div className="ide-watch-row"><span>Escala</span><code>{attachedObj.transform.scale.map((v) => v.toFixed(2)).join(', ')}</code></div>
                        <div className="ide-watch-row"><span>Visível</span><code>{attachedObj.visible ? 'true' : 'false'}</code></div>
                      </div>
                    ) : (
                      <div className="ide-watch-list">
                        {modeObjects.slice(0, 8).map((o) => (
                          <div key={o.id} className="ide-watch-obj">
                            <span>{o.name}</span>
                            <code>[{o.transform.position.map((n) => n.toFixed(1)).join(', ')}]</code>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {bottomTab === 'errors' && (
                <div className="ide-console-logs">
                  {!diagnostics.ok && (
                    <div
                      className="ide-log-line err"
                      style={{ cursor: diagnostics.line ? 'pointer' : undefined }}
                      onClick={() => { if (diagnostics.line) jumpToLine(diagnostics.line); }}
                    >
                      [Sintaxe] {diagnostics.line ? `Linha ${diagnostics.line}: ` : ''}{diagnostics.message}
                    </div>
                  )}
                  {errorLogs.map((l, idx) => (
                    <div key={idx} className="ide-log-line err">{l}</div>
                  ))}
                  {diagnostics.ok && errorLogs.length === 0 && (
                    <div className="ide-console-empty">Nenhum erro de sintaxe ou execução detectado.</div>
                  )}
                </div>
              )}

              {bottomTab === 'search' && (
                <div className="ide-output-pane">
                  <div className="ide-output-actions">
                    <Search size={12} />
                    <input
                      className="ide-global-search-input"
                      placeholder="Buscar texto em todos os scripts do projeto..."
                      value={globalQuery}
                      onChange={(e) => setGlobalQuery(e.target.value)}
                    />
                    <span className="ide-step-info">{globalMatches.length} resultado(s)</span>
                  </div>
                  <div className="ide-console-logs">
                    {!globalQuery.trim() ? (
                      <div className="ide-console-empty">Digite um termo para pesquisar em todos os arquivos de script.</div>
                    ) : globalMatches.length === 0 ? (
                      <div className="ide-console-empty">Nenhuma ocorrência encontrada para "{globalQuery}".</div>
                    ) : (
                      globalMatches.map((m, idx) => (
                        <button
                          key={`${m.title}-${m.line}-${idx}`}
                          type="button"
                          className="ide-search-hit"
                          onClick={() => {
                            pendingJumpLineRef.current = m.line;
                            openScriptEditor(m.ref);
                          }}
                        >
                          <b>{m.title}:{m.line}</b>
                          <span>{m.text}</span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
