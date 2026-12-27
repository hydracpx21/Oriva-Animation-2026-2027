import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Crosshair,
  Database,
  FileCode2,
  FunctionSquare,
  Layers,
  Maximize2,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  Plus,
  Redo2,
  Search,
  Square,
  Terminal,
  Trash2,
  Undo2,
  Unlink,
  Variable,
  Workflow,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useStudio } from '../../store/studioStore';
import { usePlayMode } from '../../store/playMode';
import { compileBlueprint } from '../../engine/blueprint/blueprintCompiler';
import {
  arePinTypesCompatible,
  BLUEPRINT_NODE_DEFS,
  CATEGORY_META,
  createBlueprintNode,
  defaultValueForVarType,
  PIN_TYPE_COLORS,
  PIN_TYPE_LABELS,
  resolvePinType,
  type BlueprintNodeCategory,
} from '../../engine/blueprint/blueprintNodes';
import type { BlueprintDebugSnapshot } from '../../engine/blueprint/BlueprintRunner';
import { engineEvents } from '../../engine/core/EventBus';
import { getViewportRenderer } from '../../engine/render/bridge';
import { filterObjectsForMode, resolveEngineMode } from '../../engine/scene/modeIsolation';
import { uid } from '../../lib/utils';
import type {
  BlueprintCompileResult,
  BlueprintGraph,
  BlueprintNode,
  BlueprintPinType,
  BlueprintVariable,
  BlueprintVariableType,
  Vec3,
} from '../../types';
import { SelectField, ToggleRow } from '../ui/controls';

const HEADER_H = 32;
const BODY_PAD_TOP = 8;
const PIN_ROW_H = 24;
const PIN_GAP = 4;
const DND_NODE_MIME = 'application/x-orvia-blueprint-node';
const EXIT_MS = 250;

const ALL_CATEGORIES: BlueprintNodeCategory[] = [
  'event',
  'flow',
  'action',
  'variable',
  'function',
  'pure',
];

const SHORT_CAT_LABELS: Record<BlueprintNodeCategory, string> = {
  event: 'Eventos',
  flow: 'Fluxo',
  action: 'Ações',
  variable: 'Variáveis',
  function: 'Funções',
  pure: 'Matemática',
};

const STARTER_OPTIONS = [
  { value: 'movement', label: 'Movimento WASD + Pulo', name: 'Movimento_Player' },
  { value: 'trigger', label: 'Colisão + Condição', name: 'Evento_Colisao' },
  { value: 'spin', label: 'Rotação Contínua', name: 'Rotacao_Continua' },
  { value: 'empty', label: 'Blueprint Vazio', name: 'Novo_Blueprint' },
] as const;

const KEY_OPTIONS = [
  { value: 'KeyW', label: 'W' },
  { value: 'KeyA', label: 'A' },
  { value: 'KeyS', label: 'S' },
  { value: 'KeyD', label: 'D' },
  { value: 'Space', label: 'Espaço (Space)' },
  { value: 'ShiftLeft', label: 'Shift' },
  { value: 'KeyE', label: 'E' },
  { value: 'KeyF', label: 'F' },
  { value: 'KeyQ', label: 'Q' },
  { value: 'KeyR', label: 'R' },
  { value: 'Enter', label: 'Enter' },
  { value: 'ArrowUp', label: 'Seta Cima' },
  { value: 'ArrowDown', label: 'Seta Baixo' },
  { value: 'ArrowLeft', label: 'Seta Esquerda' },
  { value: 'ArrowRight', label: 'Seta Direita' },
];

const MATH_OPS = [
  { value: 'add', label: 'Somar (A + B)' },
  { value: 'sub', label: 'Subtrair (A - B)' },
  { value: 'mul', label: 'Multiplicar (A * B)' },
  { value: 'div', label: 'Dividir (A / B)' },
  { value: 'mod', label: 'Resto (A % B)' },
  { value: 'min', label: 'Mínimo (Min)' },
  { value: 'max', label: 'Máximo (Max)' },
];

const COMPARE_OPS = [
  { value: '>', label: 'Maior que (>)' },
  { value: '>=', label: 'Maior ou igual (>=)' },
  { value: '<', label: 'Menor que (<)' },
  { value: '<=', label: 'Menor ou igual (<=)' },
  { value: '==', label: 'Igual (==)' },
  { value: '!=', label: 'Diferente (!=)' },
];

const LOGIC_OPS = [
  { value: 'and', label: 'E (AND)' },
  { value: 'or', label: 'OU (OR)' },
  { value: 'not', label: 'NÃO (NOT A)' },
  { value: 'xor', label: 'OU Exclusivo (XOR)' },
];

const AI_STATES = [
  { value: 'idle', label: 'Parado (Idle)' },
  { value: 'patrol', label: 'Patrulha (Patrol)' },
  { value: 'chase', label: 'Perseguir (Chase)' },
  { value: 'attack', label: 'Atacar (Attack)' },
  { value: 'flee', label: 'Fugir (Flee)' },
];

const VAR_TYPE_OPTIONS: Array<{ value: BlueprintVariableType; label: string }> = [
  { value: 'number', label: 'Número (Float)' },
  { value: 'boolean', label: 'Booleano (Bool)' },
  { value: 'string', label: 'Texto (String)' },
  { value: 'vec3', label: 'Vetor 3D (XYZ)' },
  { value: 'object', label: 'Objeto (Ref)' },
];

function SocketShape({ type, connected }: { type: BlueprintPinType; connected: boolean }) {
  const color = PIN_TYPE_COLORS[type];
  if (type === 'exec') {
    return (
      <svg width="13" height="13" viewBox="0 0 14 14" aria-hidden="true">
        <path
          d="M2.5 2.2 L8.2 2.2 L12.2 7 L8.2 11.8 L2.5 11.8 Z"
          fill={connected ? color : 'rgba(8, 11, 16, 0.85)'}
          stroke={color}
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <circle
        cx="6"
        cy="6"
        r="4.1"
        fill={connected ? color : 'rgba(8, 11, 16, 0.85)'}
        stroke={color}
        strokeWidth="1.6"
      />
    </svg>
  );
}

interface PendingWire {
  fromNodeId: string;
  fromPin: string;
  dir: 'out' | 'in';
  type: BlueprintPinType;
  startedAt: number;
}

interface LogLine {
  id: string;
  time: string;
  source: string;
  message: string;
  level: 'info' | 'warn' | 'error';
}

export function BlueprintWorkspace() {
  const project = useStudio((s) => s.project);
  const open = useStudio((s) => s.blueprintWorkspaceOpen);
  const target = useStudio((s) => s.blueprintTarget);
  const closeBlueprintWorkspace = useStudio((s) => s.closeBlueprintWorkspace);
  const openBlueprintEditor = useStudio((s) => s.openBlueprintEditor);
  const addProjectBlueprint = useStudio((s) => s.addProjectBlueprint);
  const updateProjectBlueprint = useStudio((s) => s.updateProjectBlueprint);
  const deleteProjectBlueprint = useStudio((s) => s.deleteProjectBlueprint);
  const attachBlueprintToObject = useStudio((s) => s.attachBlueprintToObject);
  const updateObjectBlueprint = useStudio((s) => s.updateObjectBlueprint);
  const removeObjectBlueprint = useStudio((s) => s.removeObjectBlueprint);
  const undo = useStudio((s) => s.undo);
  const redo = useStudio((s) => s.redo);

  const playStatus = usePlayMode((s) => s.status);
  const startPlay = usePlayMode((s) => s.play);
  const pausePlay = usePlayMode((s) => s.pause);
  const stopPlay = usePlayMode((s) => s.stop);

  // Smooth open/close mount lifecycle so exit animation always plays before unmount.
  const [rendered, setRendered] = useState(open);
  const [animState, setAnimState] = useState<'entering' | 'open' | 'exiting'>(open ? 'open' : 'entering');

  const [pan, setPan] = useState({ x: 80, y: 60 });
  const [zoom, setZoom] = useState(1);
  const [leftTab, setLeftTab] = useState<'blocks' | 'data'>('blocks');
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteCat, setPaletteCat] = useState<'all' | BlueprintNodeCategory>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedVarId, setSelectedVarId] = useState<string | null>(null);
  const [pendingWire, setPendingWire] = useState<PendingWire | null>(null);
  const [cursorWorld, setCursorWorld] = useState({ x: 0, y: 0 });
  const [ctxMenu, setCtxMenu] = useState<{ sx: number; sy: number; wx: number; wy: number } | null>(null);
  const [ctxQuery, setCtxQuery] = useState('');
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [starterChoice, setStarterChoice] = useState<'movement' | 'trigger' | 'spin' | 'empty'>('movement');
  const [bottomTab, setBottomTab] = useState<'compile' | 'output' | 'watch'>('compile');
  const [bottomOpen, setBottomOpen] = useState(false);
  const [leftOpen, setLeftOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth > 980 : true));
  const [rightOpen, setRightOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth > 980 : true));
  const [compileResult, setCompileResult] = useState<BlueprintCompileResult | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [dropActive, setDropActive] = useState(false);
  const [debugSnap, setDebugSnap] = useState<BlueprintDebugSnapshot>({
    variables: {},
    recentNodeIds: [],
    activeDelayCount: 0,
  });

  const canvasRef = useRef<HTMLDivElement>(null);
  const switcherRef = useRef<HTMLDivElement>(null);
  const dragNodeRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const panDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  const fittedGraphIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setAnimState('entering');
      const raf1 = window.requestAnimationFrame(() => {
        const raf2 = window.requestAnimationFrame(() => setAnimState('open'));
        return () => window.cancelAnimationFrame(raf2);
      });
      return () => window.cancelAnimationFrame(raf1);
    }
    if (rendered) {
      setAnimState('exiting');
      setSwitcherOpen(false);
      setCtxMenu(null);
      const timer = window.setTimeout(() => setRendered(false), EXIT_MS);
      return () => window.clearTimeout(timer);
    }
  }, [open, rendered]);

  useEffect(() => {
    if (!switcherOpen) return;
    const onDown = (e: PointerEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [switcherOpen]);

  const activeGraph: BlueprintGraph | null = useMemo(() => {
    if (!project || !target) return null;
    if (target.kind === 'project') {
      return project.blueprints?.find((b) => b.id === target.blueprintId) ?? null;
    }
    return project.objects.find((o) => o.id === target.objectId)?.blueprint ?? null;
  }, [project, target]);

  const ownerObject = useMemo(() => {
    if (!project || target?.kind !== 'object') return null;
    return project.objects.find((o) => o.id === target.objectId) ?? null;
  }, [project, target]);

  const modeObjects = useMemo(() => {
    if (!project) return [];
    return filterObjectsForMode(project.objects, resolveEngineMode(project));
  }, [project]);

  const groupedPalette = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    const cats = paletteCat === 'all' ? ALL_CATEGORIES : [paletteCat];
    return cats.map((cat) => {
      const items = Object.values(BLUEPRINT_NODE_DEFS).filter(
        (d) =>
          d.category === cat
          && (!q
            || d.title.toLowerCase().includes(q)
            || d.description.toLowerCase().includes(q)
            || (d.subtitle?.toLowerCase().includes(q) ?? false)),
      );
      return { cat, meta: CATEGORY_META[cat], items };
    }).filter((g) => g.items.length > 0);
  }, [paletteQuery, paletteCat]);

  const groupedCatalog = useMemo(() => {
    const q = ctxQuery.trim().toLowerCase();
    return ALL_CATEGORIES.map((cat) => {
      const items = Object.values(BLUEPRINT_NODE_DEFS).filter(
        (d) =>
          d.category === cat
          && (!q
            || d.title.toLowerCase().includes(q)
            || d.description.toLowerCase().includes(q)
            || (d.subtitle?.toLowerCase().includes(q) ?? false)),
      );
      return { cat, meta: CATEGORY_META[cat], items };
    }).filter((g) => g.items.length > 0);
  }, [ctxQuery]);

  const mutateGraph = useCallback((updater: (bp: BlueprintGraph) => void, coalesce = true) => {
    if (!target) return;
    if (target.kind === 'project') {
      updateProjectBlueprint(target.blueprintId, updater, coalesce);
    } else {
      updateObjectBlueprint(target.objectId, updater, coalesce);
    }
  }, [target, updateProjectBlueprint, updateObjectBlueprint]);

  const fitViewForGraph = useCallback((graph: BlueprintGraph | null) => {
    if (!graph || graph.nodes.length === 0 || !canvasRef.current) {
      setPan({ x: 80, y: 60 });
      setZoom(1);
      return;
    }
    const rect = canvasRef.current.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of graph.nodes) {
      const w = BLUEPRINT_NODE_DEFS[n.type]?.width ?? 220;
      const def = BLUEPRINT_NODE_DEFS[n.type];
      const pinRows = Math.max(def?.inputs.length ?? 0, def?.outputs.length ?? 0, 1);
      const h = HEADER_H + BODY_PAD_TOP * 2 + pinRows * (PIN_ROW_H + PIN_GAP) + 12;
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + w);
      maxY = Math.max(maxY, n.y + h);
    }
    const gw = Math.max(320, maxX - minX + 140);
    const gh = Math.max(240, maxY - minY + 140);
    const nextZoom = Math.max(0.45, Math.min(1.05, Math.min(rect.width / gw, rect.height / gh)));
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({
      x: Math.round(rect.width / 2 - ((minX + maxX) / 2) * nextZoom),
      y: Math.round(rect.height / 2 - ((minY + maxY) / 2) * nextZoom),
    });
  }, []);

  useEffect(() => {
    setSelectedNodeId(null);
    setSelectedVarId(null);
    setPendingWire(null);
    setCtxMenu(null);
    setCompileResult(activeGraph ? compileBlueprint(activeGraph) : null);
  }, [activeGraph?.id]);

  useEffect(() => {
    if (!open) {
      fittedGraphIdRef.current = null;
      return;
    }
    if (activeGraph && fittedGraphIdRef.current !== activeGraph.id) {
      fittedGraphIdRef.current = activeGraph.id;
      const id = window.requestAnimationFrame(() => fitViewForGraph(activeGraph));
      return () => window.cancelAnimationFrame(id);
    }
  }, [open, activeGraph, fitViewForGraph]);

  useEffect(() => {
    if (!open) return;
    const unsubLog = engineEvents.on('blueprint:log', (ev) => {
      const now = new Date();
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
      setLogs((prev) => [
        ...prev.slice(-149),
        { id: uid('log_'), time, source: ev.source, message: ev.message, level: ev.level },
      ]);
    });
    const unsubErr = engineEvents.on('blueprint:error', (ev) => {
      const now = new Date();
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
      setLogs((prev) => [
        ...prev.slice(-149),
        { id: uid('log_'), time, source: ev.source, message: ev.error, level: 'error' },
      ]);
    });
    return () => {
      unsubLog();
      unsubErr();
    };
  }, [open]);

  useEffect(() => {
    if (!open || !activeGraph || playStatus === 'stopped') {
      setDebugSnap({ variables: {}, recentNodeIds: [], activeDelayCount: 0 });
      return;
    }
    const timer = window.setInterval(() => {
      const snap = getViewportRenderer()?.getBlueprintDebugSnapshot(activeGraph.id, activeGraph);
      if (snap) setDebugSnap(snap);
    }, 100);
    return () => window.clearInterval(timer);
  }, [open, activeGraph, playStatus]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = Boolean(el && (/INPUT|TEXTAREA|SELECT/.test(el.tagName) || el.isContentEditable));
      if (e.key === 'Escape') {
        if (switcherOpen) setSwitcherOpen(false);
        else if (ctxMenu) setCtxMenu(null);
        else if (pendingWire) setPendingWire(null);
        else if (!typing) closeBlueprintWorkspace();
        return;
      }
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (e.key === 'f' || e.key === 'F') {
        fitViewForGraph(activeGraph);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNodeId) {
        e.preventDefault();
        mutateGraph((bp) => {
          bp.nodes = bp.nodes.filter((n) => n.id !== selectedNodeId);
          bp.links = bp.links.filter((l) => l.fromNodeId !== selectedNodeId && l.toNodeId !== selectedNodeId);
        }, false);
        setSelectedNodeId(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedNodeId && activeGraph) {
        e.preventDefault();
        const orig = activeGraph.nodes.find((n) => n.id === selectedNodeId);
        if (orig) {
          const copy = { ...structuredClone(orig), id: uid('bpn_'), x: orig.x + 32, y: orig.y + 32 };
          mutateGraph((bp) => { bp.nodes.push(copy); }, false);
          setSelectedNodeId(copy.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, switcherOpen, ctxMenu, pendingWire, selectedNodeId, activeGraph, mutateGraph, closeBlueprintWorkspace, undo, redo, fitViewForGraph]);

  if (!rendered || !project) return null;

  const clientToWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 240, y: 180 };
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  };

  const getPinPos = (node: BlueprintNode, pinKey: string, dir: 'in' | 'out') => {
    const def = BLUEPRINT_NODE_DEFS[node.type];
    const width = def?.width ?? 220;
    const list = dir === 'in' ? def?.inputs ?? [] : def?.outputs ?? [];
    const idx = Math.max(0, list.findIndex((p) => p.key === pinKey));
    return {
      x: node.x + (dir === 'out' ? width - 15 : 15),
      y: node.y + HEADER_H + BODY_PAD_TOP + idx * (PIN_ROW_H + PIN_GAP) + PIN_ROW_H / 2,
    };
  };

  const handleValidate = () => {
    if (!activeGraph) return;
    const res = compileBlueprint(activeGraph);
    setCompileResult(res);
    mutateGraph((bp) => {
      bp.compiledAt = res.compiledAt;
      bp.compileValid = res.valid;
    }, false);
    setBottomTab('compile');
    setBottomOpen(true);
  };

  const focusNode = (nodeId: string) => {
    if (!activeGraph || !canvasRef.current) return;
    const node = activeGraph.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const def = BLUEPRINT_NODE_DEFS[node.type];
    setSelectedNodeId(node.id);
    setSelectedVarId(null);
    setRightOpen(true);
    setPan({
      x: rect.width / 2 - (node.x + (def?.width ?? 210) / 2) * zoom,
      y: rect.height / 2 - (node.y + 60) * zoom,
    });
  };

  const ensureActiveGraphAndSpawn = (type: string, wx?: number, wy?: number, overrideParams?: Record<string, any>) => {
    let targetGraph = activeGraph;
    if (!targetGraph) {
      const bpId = addProjectBlueprint('Blueprint_Principal', 'empty');
      const created = useStudio.getState().project?.blueprints?.find((b) => b.id === bpId) ?? null;
      if (!created) return;
      const x = wx ?? 380;
      const y = wy ?? 200;
      const node = createBlueprintNode(type, x, y, overrideParams);
      updateProjectBlueprint(bpId, (bp) => {
        bp.nodes.push(node);
      }, false);
      setSelectedNodeId(node.id);
      setSelectedVarId(null);
      setCtxMenu(null);
      return;
    }

    let x = wx;
    let y = wy;
    if (x === undefined || y === undefined) {
      const rect = canvasRef.current?.getBoundingClientRect();
      const offset = (targetGraph.nodes.length % 5) * 24;
      x = rect ? (rect.width / 2 - pan.x) / zoom - 110 + offset : 280 + offset;
      y = rect ? (rect.height / 2 - pan.y) / zoom - 55 + offset : 200 + offset;
    }
    const node = createBlueprintNode(type, x, y, overrideParams);
    mutateGraph((bp) => {
      bp.nodes.push(node);
    }, false);
    setSelectedNodeId(node.id);
    setSelectedVarId(null);
    setCtxMenu(null);
  };

  const handlePaletteDragStart = (e: DragEvent, type: string) => {
    e.dataTransfer.setData(DND_NODE_MIME, type);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleCanvasDrop = (e: DragEvent) => {
    e.preventDefault();
    setDropActive(false);
    const nodeType = e.dataTransfer.getData(DND_NODE_MIME);
    if (!nodeType || !BLUEPRINT_NODE_DEFS[nodeType]) return;
    const world = clientToWorld(e.clientX, e.clientY);
    const w = BLUEPRINT_NODE_DEFS[nodeType].width ?? 220;
    ensureActiveGraphAndSpawn(nodeType, world.x - w / 2, world.y - 16);
  };

  const completeWire = (targetNodeId: string, targetPin: string, targetDir: 'in' | 'out') => {
    if (!pendingWire || !activeGraph) return;
    if (pendingWire.fromNodeId === targetNodeId || pendingWire.dir === targetDir) {
      setPendingWire(null);
      return;
    }
    const fromNodeId = pendingWire.dir === 'out' ? pendingWire.fromNodeId : targetNodeId;
    const fromPin = pendingWire.dir === 'out' ? pendingWire.fromPin : targetPin;
    const toNodeId = pendingWire.dir === 'in' ? pendingWire.fromNodeId : targetNodeId;
    const toPin = pendingWire.dir === 'in' ? pendingWire.fromPin : targetPin;

    const fromNode = activeGraph.nodes.find((n) => n.id === fromNodeId);
    const toNode = activeGraph.nodes.find((n) => n.id === toNodeId);
    if (!fromNode || !toNode) {
      setPendingWire(null);
      return;
    }

    const outType = resolvePinType(activeGraph, fromNode, fromPin, 'out');
    const inType = resolvePinType(activeGraph, toNode, toPin, 'in');
    if (!arePinTypesCompatible(outType, inType)) {
      setPendingWire(null);
      return;
    }

    mutateGraph((bp) => {
      if (inType !== 'exec') {
        bp.links = bp.links.filter((l) => !(l.toNodeId === toNodeId && l.toPin === toPin));
      } else {
        bp.links = bp.links.filter((l) => !(l.fromNodeId === fromNodeId && l.fromPin === fromPin));
      }
      const exists = bp.links.some(
        (l) => l.fromNodeId === fromNodeId && l.fromPin === fromPin && l.toNodeId === toNodeId && l.toPin === toPin,
      );
      if (!exists) {
        bp.links.push({ id: uid('bpl_'), fromNodeId, fromPin, toNodeId, toPin });
      }
    }, false);
    setPendingWire(null);
  };

  const addVariable = () => {
    if (!activeGraph) return;
    const v: BlueprintVariable = {
      id: uid('var_'),
      name: `Variavel${activeGraph.variables.length + 1}`,
      type: 'number',
      defaultValue: 0,
      category: 'Geral',
    };
    mutateGraph((bp) => { bp.variables.push(v); }, false);
    setSelectedVarId(v.id);
    setSelectedNodeId(null);
    setRightOpen(true);
  };

  const addFunction = () => {
    if (!activeGraph) return;
    const fnId = uid('fn_');
    const fnName = `MinhaFuncao${activeGraph.functions.length + 1}`;
    const entryNode = createBlueprintNode('func_entry', 220 + activeGraph.functions.length * 40, 420, { funcId: fnId });
    mutateGraph((bp) => {
      bp.functions.push({ id: fnId, name: fnName });
      bp.nodes.push(entryNode);
    }, false);
    setSelectedNodeId(entryNode.id);
    setSelectedVarId(null);
    setRightOpen(true);
  };

  const selectedNode = activeGraph?.nodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedVar = activeGraph?.variables.find((v) => v.id === selectedVarId) ?? null;
  const activeSet = new Set(debugSnap.recentNodeIds);
  const projectBlueprints = project.blueprints ?? [];
  const objectBlueprints = modeObjects.filter((o) => Boolean(o.blueprint));

  const renderNodeTitle = (node: BlueprintNode) => {
    if (node.title) return node.title;
    const def = BLUEPRINT_NODE_DEFS[node.type];
    if (!activeGraph) return def?.title ?? node.type;
    if (node.type === 'var_get') {
      const v = activeGraph.variables.find((x) => x.id === node.params.varId);
      return v ? `Get ${v.name}` : 'Get Variável';
    }
    if (node.type === 'var_set') {
      const v = activeGraph.variables.find((x) => x.id === node.params.varId);
      return v ? `Set ${v.name}` : 'Set Variável';
    }
    if (node.type === 'func_entry') {
      const f = activeGraph.functions.find((x) => x.id === node.params.funcId);
      return f ? `Função: ${f.name}` : 'Função (Entrada)';
    }
    if (node.type === 'func_call') {
      const f = activeGraph.functions.find((x) => x.id === node.params.funcId);
      return f ? `Chamar ${f.name}` : 'Chamar Função';
    }
    if (node.type === 'event_custom') {
      return node.params.eventName ? `Evento: ${node.params.eventName}` : 'Custom Event';
    }
    if (node.type === 'event_key_input' || node.type === 'event_key_pressed') {
      const k = KEY_OPTIONS.find((o) => o.value === node.params.key)?.label ?? String(node.params.key ?? 'Space');
      return node.type === 'event_key_input' ? `Tecla ${k} (Loop)` : `Ao Pressionar ${k}`;
    }
    return def?.title ?? node.type;
  };

  const renderInlinePinInput = (node: BlueprintNode, pinKey: string, pinType: BlueprintPinType, defaultVal: any) => {
    const val = node.params[pinKey] !== undefined ? node.params[pinKey] : defaultVal;
    if (pinType === 'boolean') {
      return (
        <input
          type="checkbox"
          className="ovf-pin-check"
          checked={Boolean(val)}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => {
            const next = e.target.checked;
            mutateGraph((bp) => {
              const targetNode = bp.nodes.find((x) => x.id === node.id);
              if (targetNode) targetNode.params[pinKey] = next;
            }, false);
          }}
        />
      );
    }
    if (pinType === 'number') {
      return (
        <input
          type="number"
          className="ovf-pin-inline"
          step="0.5"
          value={Number(val ?? 0)}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => {
            const n = parseFloat(e.target.value);
            mutateGraph((bp) => {
              const targetNode = bp.nodes.find((x) => x.id === node.id);
              if (targetNode) targetNode.params[pinKey] = Number.isFinite(n) ? n : 0;
            }, true);
          }}
        />
      );
    }
    if (pinType === 'string') {
      return (
        <input
          type="text"
          className="ovf-pin-inline"
          value={String(val ?? '')}
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => {
            const s = e.target.value;
            mutateGraph((bp) => {
              const targetNode = bp.nodes.find((x) => x.id === node.id);
              if (targetNode) targetNode.params[pinKey] = s;
            }, true);
          }}
        />
      );
    }
    if (pinType === 'vec3') {
      const vec: Vec3 = Array.isArray(val) && val.length >= 3
        ? [Number(val[0]) || 0, Number(val[1]) || 0, Number(val[2]) || 0]
        : [0, 0, 0];
      return (
        <span className="ovf-pin-vec" title="Edite X Y Z em Propriedades">
          {vec[0].toFixed(1)}, {vec[1].toFixed(1)}, {vec[2].toFixed(1)}
        </span>
      );
    }
    return null;
  };

  const selectedLinks = selectedNode && activeGraph
    ? activeGraph.links.filter((l) => l.fromNodeId === selectedNode.id || l.toNodeId === selectedNode.id)
    : [];

  const compileStatusClass = !compileResult
    ? ''
    : compileResult.errorCount > 0
      ? 'err'
      : compileResult.warningCount > 0
        ? 'warn'
        : 'ok';

  const rootClass = [
    'ovf-root',
    animState === 'open' ? 'is-open' : '',
    animState === 'exiting' ? 'is-exiting' : '',
  ].filter(Boolean).join(' ');

  return (
    <div className={rootClass} role="dialog" aria-modal="true" aria-label="Visual Scripting">
      {/* Single Clean 3-Zone Header */}
      <header className="ovf-bar">
        <div className="ovf-bar-left">
          <button type="button" className="ovf-back" onClick={closeBlueprintWorkspace}>
            <ArrowLeft size={13} />
            <span>Editor</span>
          </button>

          <span className="ovf-sep" />

          <div className="ovf-identity">
            <img src="/assets/orvia-crest.png" alt="Orvia" className="ovf-crest" />
            <span className="ovf-wordmark">Visual Scripting</span>
          </div>

          <div className="ovf-switcher-wrap" ref={switcherRef}>
            <button
              type="button"
              className={`ovf-switcher-btn${switcherOpen ? ' open' : ''}`}
              onClick={() => setSwitcherOpen((v) => !v)}
              aria-expanded={switcherOpen}
            >
              <Workflow size={12} style={{ color: 'var(--accent-2)', flex: 'none' }} />
              <span className="ovf-switcher-name">
                {activeGraph ? activeGraph.name : 'Selecionar Blueprint'}
              </span>
              <ChevronDown size={12} style={{ color: 'var(--muted)', flex: 'none' }} />
            </button>

            {switcherOpen && (
              <div className="ovf-switcher-pop">
                {(projectBlueprints.length > 0 || objectBlueprints.length > 0) && (
                  <>
                    <div className="ovf-pop-label">Blueprints do projeto</div>
                    <div className="ovf-pop-scroll">
                      {projectBlueprints.map((bp) => {
                        const isSel = target?.kind === 'project' && target.blueprintId === bp.id;
                        return (
                          <button
                            key={bp.id}
                            type="button"
                            className={`ovf-pop-item${isSel ? ' active' : ''}`}
                            onClick={() => {
                              openBlueprintEditor({ kind: 'project', blueprintId: bp.id });
                              setSwitcherOpen(false);
                            }}
                          >
                            <Workflow size={12} style={{ color: 'var(--accent-2)', flex: 'none' }} />
                            <span className="ovf-switcher-name">{bp.name}</span>
                            {!bp.enabled && <span className="ovf-pop-meta">inativo</span>}
                          </button>
                        );
                      })}
                      {objectBlueprints.map((obj) => {
                        const isSel = target?.kind === 'object' && target.objectId === obj.id;
                        return (
                          <button
                            key={obj.id}
                            type="button"
                            className={`ovf-pop-item${isSel ? ' active' : ''}`}
                            onClick={() => {
                              openBlueprintEditor({ kind: 'object', objectId: obj.id });
                              setSwitcherOpen(false);
                            }}
                          >
                            <FileCode2 size={12} style={{ color: '#60a5fa', flex: 'none' }} />
                            <span className="ovf-switcher-name">{obj.name}</span>
                            <span className="ovf-pop-meta">objeto</span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="ovf-pop-sep" />
                  </>
                )}

                <div className="ovf-pop-label">Criar novo</div>
                {STARTER_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className="ovf-pop-item"
                    onClick={() => {
                      addProjectBlueprint(opt.name, opt.value);
                      setSwitcherOpen(false);
                    }}
                  >
                    <Plus size={12} style={{ color: 'var(--muted)', flex: 'none' }} />
                    <span>{opt.label}</span>
                  </button>
                ))}

                {modeObjects.length > 0 && (
                  <>
                    <div className="ovf-pop-sep" />
                    <div style={{ padding: '4px 4px 2px' }}>
                      <SelectField
                        size="xs"
                        value=""
                        placeholder="Vincular a objeto…"
                        onChange={(id) => {
                          if (id) {
                            attachBlueprintToObject(id, 'movement');
                            setSwitcherOpen(false);
                          }
                        }}
                        options={modeObjects.map((o) => ({ value: o.id, label: o.name }))}
                      />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="ovf-bar-center">
          <button type="button" className="ovf-icon-btn" onClick={undo} title="Desfazer (Ctrl+Z)" aria-label="Desfazer">
            <Undo2 size={13} />
          </button>
          <button type="button" className="ovf-icon-btn" onClick={redo} title="Refazer (Ctrl+Y)" aria-label="Refazer">
            <Redo2 size={13} />
          </button>
          {activeGraph && (
            <button
              type="button"
              className={`ovf-validate-btn ${compileStatusClass}`}
              onClick={handleValidate}
              title="Validar fluxo, variáveis e conexões"
            >
              {compileResult?.errorCount ? (
                <XCircle size={13} />
              ) : compileResult?.warningCount ? (
                <AlertTriangle size={13} />
              ) : (
                <CheckCircle2 size={13} />
              )}
              <span>Validar</span>
            </button>
          )}
        </div>

        <div className="ovf-bar-right">
          <div className="ovf-sim-group">
            <button
              type="button"
              className={`ovf-sim-btn is-play${playStatus === 'playing' ? ' is-active' : ''}`}
              onClick={startPlay}
            >
              <Play size={11} fill="currentColor" />
              <span>Play</span>
            </button>
            <button
              type="button"
              className={`ovf-sim-btn${playStatus === 'paused' ? ' is-active' : ''}`}
              disabled={playStatus !== 'playing'}
              onClick={pausePlay}
              aria-label="Pausar"
            >
              <Pause size={11} fill="currentColor" />
            </button>
            <button
              type="button"
              className={`ovf-sim-btn is-stop${playStatus !== 'stopped' ? ' is-ready' : ''}`}
              disabled={playStatus === 'stopped'}
              onClick={stopPlay}
              aria-label="Parar"
            >
              <Square size={10} fill="currentColor" />
            </button>
          </div>

          <span className="ovf-sep" />

          <button
            type="button"
            className={`ovf-icon-btn${leftOpen ? ' active' : ''}`}
            onClick={() => setLeftOpen((v) => !v)}
            title="Alternar biblioteca"
            aria-label="Alternar biblioteca"
          >
            <PanelLeft size={14} />
          </button>
          <button
            type="button"
            className={`ovf-icon-btn${rightOpen ? ' active' : ''}`}
            onClick={() => setRightOpen((v) => !v)}
            title="Alternar propriedades"
            aria-label="Alternar propriedades"
          >
            <PanelRight size={14} />
          </button>
        </div>
      </header>

      {/* Main Shell */}
      <div className="ovf-shell">
        {/* Left Dock: Library (Blocks + Data) — NO duplicate graph switcher */}
        <aside className={`ovf-dock left${leftOpen ? '' : ' is-collapsed'}`} aria-label="Biblioteca">
          <div className="ovf-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === 'blocks'}
              className={`ovf-tab${leftTab === 'blocks' ? ' active' : ''}`}
              onClick={() => setLeftTab('blocks')}
            >
              <Layers size={12} />
              <span>Blocos</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === 'data'}
              className={`ovf-tab${leftTab === 'data' ? ' active' : ''}`}
              onClick={() => setLeftTab('data')}
            >
              <Database size={12} />
              <span>Dados</span>
            </button>
          </div>

          {leftTab === 'blocks' ? (
            <div className="ovf-tab-pane" key="blocks">
              <div className="ovf-search">
                <Search size={12} />
                <input
                  type="text"
                  placeholder="Buscar blocos…"
                  value={paletteQuery}
                  onChange={(e) => setPaletteQuery(e.target.value)}
                />
                {paletteQuery && (
                  <button
                    type="button"
                    className="ovf-icon-btn"
                    style={{ width: 18, height: 18 }}
                    onClick={() => setPaletteQuery('')}
                    aria-label="Limpar busca"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>

              <div className="ovf-cats" role="group" aria-label="Categorias">
                <button
                  type="button"
                  className={`ovf-cat-btn${paletteCat === 'all' ? ' active' : ''}`}
                  onClick={() => setPaletteCat('all')}
                >
                  Todos
                </button>
                {ALL_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`ovf-cat-btn${paletteCat === cat ? ' active' : ''}`}
                    onClick={() => setPaletteCat(cat)}
                  >
                    {SHORT_CAT_LABELS[cat]}
                  </button>
                ))}
              </div>

              <div className="ovf-scroll">
                {groupedPalette.map((group) => (
                  <div className="ovf-group" key={group.cat}>
                    <div className="ovf-group-head">
                      <span>{group.meta.label}</span>
                      <span className="ovf-group-count">{group.items.length}</span>
                    </div>
                    {group.items.map((def) => (
                      <button
                        key={def.type}
                        type="button"
                        draggable
                        className="ovf-block-btn"
                        title={`${def.description} — Clique ou arraste para o canvas`}
                        onDragStart={(e) => handlePaletteDragStart(e, def.type)}
                        onClick={() => ensureActiveGraphAndSpawn(def.type)}
                      >
                        <span className="ovf-cat-marker" style={{ background: group.meta.border }} />
                        <span className="ovf-block-meta">
                          <b>{def.title}</b>
                          <span>{def.subtitle || def.description}</span>
                        </span>
                        <Plus size={12} className="ovf-block-plus" />
                      </button>
                    ))}
                  </div>
                ))}
                {groupedPalette.length === 0 && (
                  <div className="ovf-hint" style={{ textAlign: 'center', padding: '18px 8px' }}>
                    Nenhum bloco encontrado para “{paletteQuery}”.
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="ovf-tab-pane" key="data">
              <div className="ovf-scroll">
                {!activeGraph ? (
                  <div className="ovf-hint">
                    Crie ou selecione um Blueprint para gerenciar suas variáveis e funções.
                  </div>
                ) : (
                  <>
                    <div className="ovf-section">
                      <div className="ovf-section-head">
                        <span>Variáveis ({activeGraph.variables.length})</span>
                        <button type="button" className="ovf-mini-btn" onClick={addVariable}>
                          <Plus size={10} /> Nova
                        </button>
                      </div>
                      {activeGraph.variables.length === 0 && (
                        <div className="ovf-hint">Sem variáveis declaradas.</div>
                      )}
                      {activeGraph.variables.map((v) => {
                        const liveVal = debugSnap.variables[v.name];
                        return (
                          <div key={v.id} className={`ovf-data-item${selectedVarId === v.id ? ' active' : ''}`}>
                            <div
                              className="ovf-data-top"
                              onClick={() => {
                                setSelectedVarId(v.id);
                                setSelectedNodeId(null);
                                setRightOpen(true);
                              }}
                            >
                              <span className="ovf-cat-marker" style={{ background: PIN_TYPE_COLORS[v.type] }} />
                              <span className="ovf-data-name">{v.name}</span>
                              {playStatus !== 'stopped' && liveVal !== undefined && (
                                <span className="ovf-data-live">
                                  {Array.isArray(liveVal)
                                    ? `[${liveVal.map((n: number) => Number(n).toFixed(1)).join(',')}]`
                                    : String(liveVal)}
                                </span>
                              )}
                            </div>
                            <div className="ovf-data-actions">
                              <button
                                type="button"
                                className="ovf-mini-btn"
                                onClick={() => ensureActiveGraphAndSpawn('var_get', undefined, undefined, { varId: v.id })}
                              >
                                Get
                              </button>
                              <button
                                type="button"
                                className="ovf-mini-btn"
                                onClick={() => ensureActiveGraphAndSpawn('var_set', undefined, undefined, { varId: v.id, value: v.defaultValue })}
                              >
                                Set
                              </button>
                              <button
                                type="button"
                                className="ovf-mini-btn danger"
                                aria-label="Excluir variável"
                                onClick={() => {
                                  mutateGraph((bp) => {
                                    bp.variables = bp.variables.filter((x) => x.id !== v.id);
                                  }, false);
                                  if (selectedVarId === v.id) setSelectedVarId(null);
                                }}
                              >
                                <Trash2 size={10} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="ovf-section">
                      <div className="ovf-section-head">
                        <span>Funções ({activeGraph.functions.length})</span>
                        <button type="button" className="ovf-mini-btn" onClick={addFunction}>
                          <Plus size={10} /> Nova
                        </button>
                      </div>
                      {activeGraph.functions.length === 0 && (
                        <div className="ovf-hint">Sem funções definidas.</div>
                      )}
                      {activeGraph.functions.map((fn) => (
                        <div key={fn.id} className="ovf-data-item">
                          <div className="ovf-data-top">
                            <FunctionSquare size={12} style={{ color: 'var(--accent-2)', flex: 'none' }} />
                            <span className="ovf-data-name">{fn.name}</span>
                          </div>
                          <div className="ovf-data-actions">
                            <button
                              type="button"
                              className="ovf-mini-btn"
                              onClick={() => ensureActiveGraphAndSpawn('func_call', undefined, undefined, { funcId: fn.id })}
                            >
                              Chamar
                            </button>
                            <button
                              type="button"
                              className="ovf-mini-btn"
                              onClick={() => {
                                const entry = activeGraph.nodes.find((n) => n.type === 'func_entry' && n.params.funcId === fn.id);
                                if (entry) focusNode(entry.id);
                                else ensureActiveGraphAndSpawn('func_entry', undefined, undefined, { funcId: fn.id });
                              }}
                            >
                              Ir
                            </button>
                            <button
                              type="button"
                              className="ovf-mini-btn danger"
                              aria-label="Excluir função"
                              onClick={() => mutateGraph((bp) => {
                                bp.functions = bp.functions.filter((f) => f.id !== fn.id);
                              }, false)}
                            >
                              <Trash2 size={10} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </aside>

        {/* Center Column: Drafting Dot-Grid Canvas + Smooth Console Drawer */}
        <div className="ovf-center">
          <main
            ref={canvasRef}
            className={`ovf-canvas${dropActive ? ' is-drop-target' : ''}`}
            style={{
              backgroundSize: `${Math.max(14, 24 * zoom)}px ${Math.max(14, 24 * zoom)}px`,
              backgroundPosition: `${pan.x}px ${pan.y}px`,
            }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(DND_NODE_MIME)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                setDropActive(true);
              }
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setDropActive(false);
            }}
            onDrop={handleCanvasDrop}
            onWheel={(e) => {
              e.preventDefault();
              const rect = canvasRef.current?.getBoundingClientRect();
              if (!rect) return;
              const factor = e.deltaY < 0 ? 1.09 : 0.92;
              const nextZoom = Math.max(0.35, Math.min(1.65, Number((zoom * factor).toFixed(3))));
              const mx = e.clientX - rect.left;
              const my = e.clientY - rect.top;
              const wx = (mx - pan.x) / zoom;
              const wy = (my - pan.y) / zoom;
              setZoom(nextZoom);
              setPan({ x: mx - wx * nextZoom, y: my - wy * nextZoom });
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              const world = clientToWorld(e.clientX, e.clientY);
              setCtxQuery('');
              setCtxMenu({ sx: e.clientX, sy: e.clientY, wx: world.x, wy: world.y });
            }}
            onPointerDown={(e) => {
              if (ctxMenu) setCtxMenu(null);
              if (e.button === 1 || e.button === 2 || e.button === 0) {
                if (e.button === 0) {
                  setSelectedNodeId(null);
                  setPendingWire(null);
                }
                panDragRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: pan.x,
                  origY: pan.y,
                  moved: false,
                };
              }
            }}
            onPointerMove={(e) => {
              const world = clientToWorld(e.clientX, e.clientY);
              setCursorWorld(world);
              if (dragNodeRef.current) {
                const d = dragNodeRef.current;
                const nx = Math.round(d.origX + (e.clientX - d.startX) / zoom);
                const ny = Math.round(d.origY + (e.clientY - d.startY) / zoom);
                mutateGraph((bp) => {
                  const n = bp.nodes.find((x) => x.id === d.id);
                  if (n) { n.x = nx; n.y = ny; }
                }, true);
                return;
              }
              if (panDragRef.current) {
                const p = panDragRef.current;
                const dx = e.clientX - p.startX;
                const dy = e.clientY - p.startY;
                if (Math.hypot(dx, dy) > 3) p.moved = true;
                setPan({ x: p.origX + dx, y: p.origY + dy });
              }
            }}
            onPointerUp={() => {
              dragNodeRef.current = null;
              panDragRef.current = null;
              if (pendingWire && Date.now() - pendingWire.startedAt > 240) {
                setPendingWire(null);
              }
            }}
          >
            {activeGraph && (
              <div className="ovf-zoom-hud">
                <button
                  type="button"
                  className="ovf-icon-btn"
                  style={{ width: 24, height: 24 }}
                  onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.12).toFixed(2))))}
                  aria-label="Diminuir zoom"
                >
                  <ZoomOut size={12} />
                </button>
                <span className="ovf-zoom-pct">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  className="ovf-icon-btn"
                  style={{ width: 24, height: 24 }}
                  onClick={() => setZoom((z) => Math.min(1.65, Number((z + 0.12).toFixed(2))))}
                  aria-label="Aumentar zoom"
                >
                  <ZoomIn size={12} />
                </button>
                <button
                  type="button"
                  className="ovf-icon-btn"
                  style={{ width: 24, height: 24 }}
                  onClick={() => fitViewForGraph(activeGraph)}
                  title="Enquadrar (F)"
                  aria-label="Enquadrar blocos"
                >
                  <Maximize2 size={12} />
                </button>
              </div>
            )}

            {!activeGraph && (
              <div className="ovf-empty">
                <img src="/assets/orvia-crest.png" alt="" className="ovf-empty-crest" />
                <h2>Nenhum Blueprint aberto</h2>
                <p>
                  Conecte eventos, ações, física e variáveis em um fluxo visual integrado à cena.
                </p>
                <div className="ovf-empty-row">
                  <SelectField
                    size="sm"
                    style={{ width: 210 }}
                    value={starterChoice}
                    onChange={(v) => setStarterChoice(v as typeof starterChoice)}
                    options={STARTER_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                  />
                  <button
                    type="button"
                    className="btn primary small"
                    onClick={() => {
                      const opt = STARTER_OPTIONS.find((o) => o.value === starterChoice) ?? STARTER_OPTIONS[0];
                      addProjectBlueprint(opt.name, opt.value);
                    }}
                  >
                    <Plus size={13} /> Criar
                  </button>
                </div>
              </div>
            )}

            {activeGraph && (
              <div
                className="ovf-world"
                style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
              >
                <svg className="ovf-wires">
                  {activeGraph.links.map((link) => {
                    const fromNode = activeGraph.nodes.find((n) => n.id === link.fromNodeId);
                    const toNode = activeGraph.nodes.find((n) => n.id === link.toNodeId);
                    if (!fromNode || !toNode) return null;
                    const p1 = getPinPos(fromNode, link.fromPin, 'out');
                    const p2 = getPinPos(toNode, link.toPin, 'in');
                    const pinType = resolvePinType(activeGraph, fromNode, link.fromPin, 'out');
                    const color = PIN_TYPE_COLORS[pinType];
                    const dx = Math.max(58, Math.abs(p2.x - p1.x) * 0.5);
                    const d = `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`;
                    const isFlowPulse = playStatus === 'playing' && activeSet.has(fromNode.id) && activeSet.has(toNode.id);
                    return (
                      <g key={link.id}>
                        <path
                          d={d}
                          className="ovf-wire-hit"
                          onClick={(e) => {
                            e.stopPropagation();
                            mutateGraph((bp) => {
                              bp.links = bp.links.filter((x) => x.id !== link.id);
                            }, false);
                          }}
                        />
                        <path
                          d={d}
                          className="ovf-wire-path"
                          stroke={isFlowPulse ? '#4ade80' : color}
                          strokeWidth={pinType === 'exec' ? 2.8 : 2.1}
                          strokeOpacity={pinType === 'exec' ? 0.94 : 0.84}
                        />
                      </g>
                    );
                  })}

                  {pendingWire && (() => {
                    const node = activeGraph.nodes.find((n) => n.id === pendingWire.fromNodeId);
                    if (!node) return null;
                    const p = getPinPos(node, pendingWire.fromPin, pendingWire.dir);
                    const x1 = pendingWire.dir === 'out' ? p.x : cursorWorld.x;
                    const y1 = pendingWire.dir === 'out' ? p.y : cursorWorld.y;
                    const x2 = pendingWire.dir === 'out' ? cursorWorld.x : p.x;
                    const y2 = pendingWire.dir === 'out' ? cursorWorld.y : p.y;
                    const dx = Math.max(52, Math.abs(x2 - x1) * 0.5);
                    return (
                      <path
                        d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
                        fill="none"
                        stroke={PIN_TYPE_COLORS[pendingWire.type]}
                        strokeWidth={pendingWire.type === 'exec' ? 2.8 : 2}
                        strokeDasharray="6 4"
                      />
                    );
                  })()}
                </svg>

                {activeGraph.nodes.map((node) => {
                  const def = BLUEPRINT_NODE_DEFS[node.type];
                  if (!def) return null;
                  const catMeta = CATEGORY_META[def.category];
                  const isSel = selectedNodeId === node.id;
                  const isExecuting = playStatus === 'playing' && activeSet.has(node.id);
                  return (
                    <div
                      key={node.id}
                      className={`ovf-node${isSel ? ' selected' : ''}${isExecuting ? ' is-executing' : ''}`}
                      style={{ left: node.x, top: node.y, width: def.width }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedNodeId(node.id);
                        setSelectedVarId(null);
                      }}
                    >
                      <div
                        className="ovf-node-head"
                        style={{ borderTopColor: catMeta.border }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSelectedNodeId(node.id);
                          setSelectedVarId(null);
                          dragNodeRef.current = {
                            id: node.id,
                            startX: e.clientX,
                            startY: e.clientY,
                            origX: node.x,
                            origY: node.y,
                          };
                        }}
                      >
                        <span className="ovf-cat-marker" style={{ background: catMeta.border }} />
                        <span className="ovf-node-title">{renderNodeTitle(node)}</span>
                        {def.subtitle && <span className="ovf-node-sub">{def.subtitle}</span>}
                      </div>

                      <div className="ovf-node-body">
                        <div className="ovf-pins in">
                          {def.inputs.map((pin) => {
                            const pinType = resolvePinType(activeGraph, node, pin.key, 'in');
                            const connected = activeGraph.links.some((l) => l.toNodeId === node.id && l.toPin === pin.key);
                            return (
                              <div className="ovf-pin in" key={pin.key}>
                                <button
                                  type="button"
                                  className="ovf-socket"
                                  title={`${pin.label} (${PIN_TYPE_LABELS[pinType]}) — Alt+Clique desconecta`}
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    if (e.altKey) {
                                      mutateGraph((bp) => {
                                        bp.links = bp.links.filter((l) => !(l.toNodeId === node.id && l.toPin === pin.key));
                                      }, false);
                                      return;
                                    }
                                    if (pendingWire && pendingWire.fromNodeId !== node.id && pendingWire.dir === 'out') {
                                      completeWire(node.id, pin.key, 'in');
                                      return;
                                    }
                                    setPendingWire({ fromNodeId: node.id, fromPin: pin.key, dir: 'in', type: pinType, startedAt: Date.now() });
                                  }}
                                  onPointerUp={(e) => {
                                    e.stopPropagation();
                                    if (pendingWire && pendingWire.fromNodeId !== node.id) {
                                      completeWire(node.id, pin.key, 'in');
                                    }
                                  }}
                                >
                                  <SocketShape type={pinType} connected={connected} />
                                </button>
                                <span className="ovf-pin-lbl">{pin.label}</span>
                                {!connected && pinType !== 'exec' && pinType !== 'object'
                                  && renderInlinePinInput(node, pin.key, pinType, pin.defaultValue)}
                              </div>
                            );
                          })}
                        </div>

                        <div className="ovf-pins out">
                          {def.outputs.map((pin) => {
                            const pinType = resolvePinType(activeGraph, node, pin.key, 'out');
                            const connected = activeGraph.links.some((l) => l.fromNodeId === node.id && l.fromPin === pin.key);
                            return (
                              <div className="ovf-pin out" key={pin.key}>
                                <button
                                  type="button"
                                  className="ovf-socket"
                                  title={`${pin.label} (${PIN_TYPE_LABELS[pinType]}) — Alt+Clique desconecta`}
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    if (e.altKey) {
                                      mutateGraph((bp) => {
                                        bp.links = bp.links.filter((l) => !(l.fromNodeId === node.id && l.fromPin === pin.key));
                                      }, false);
                                      return;
                                    }
                                    if (pendingWire && pendingWire.fromNodeId !== node.id && pendingWire.dir === 'in') {
                                      completeWire(node.id, pin.key, 'out');
                                      return;
                                    }
                                    setPendingWire({ fromNodeId: node.id, fromPin: pin.key, dir: 'out', type: pinType, startedAt: Date.now() });
                                  }}
                                  onPointerUp={(e) => {
                                    e.stopPropagation();
                                    if (pendingWire && pendingWire.fromNodeId !== node.id) {
                                      completeWire(node.id, pin.key, 'out');
                                    }
                                  }}
                                >
                                  <SocketShape type={pinType} connected={connected} />
                                </button>
                                <span className="ovf-pin-lbl">{pin.label}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </main>

          {/* Bottom Collapsible Drawer */}
          <section className="ovf-drawer" aria-label="Diagnóstico e saída">
            <div className="ovf-drawer-bar">
              <button
                type="button"
                className={`ovf-drawer-tab${bottomTab === 'compile' && bottomOpen ? ' active' : ''}`}
                onClick={() => { setBottomTab('compile'); setBottomOpen(true); }}
              >
                Diagnóstico ({compileResult?.diagnostics.length ?? 0})
              </button>
              <button
                type="button"
                className={`ovf-drawer-tab${bottomTab === 'output' && bottomOpen ? ' active' : ''}`}
                onClick={() => { setBottomTab('output'); setBottomOpen(true); }}
              >
                <Terminal size={11} />
                Saída ({logs.length})
              </button>
              <button
                type="button"
                className={`ovf-drawer-tab${bottomTab === 'watch' && bottomOpen ? ' active' : ''}`}
                onClick={() => { setBottomTab('watch'); setBottomOpen(true); }}
              >
                Ao vivo
              </button>
              <span style={{ flex: 1 }} />
              {bottomOpen && bottomTab === 'output' && logs.length > 0 && (
                <button type="button" className="ovf-mini-btn" onClick={() => setLogs([])}>
                  Limpar
                </button>
              )}
              <button
                type="button"
                className="ovf-icon-btn"
                style={{ width: 24, height: 24 }}
                onClick={() => setBottomOpen((v) => !v)}
                aria-label={bottomOpen ? 'Recolher painel inferior' : 'Expandir painel inferior'}
              >
                {bottomOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
              </button>
            </div>

            {bottomOpen && (
              <div className="ovf-drawer-content" key={bottomTab}>
                {bottomTab === 'compile' && (
                  <>
                    {(!compileResult || compileResult.diagnostics.length === 0) && (
                      <div className="ovf-hint">Clique em Validar para verificar o Blueprint atual.</div>
                    )}
                    {compileResult?.diagnostics.map((d, idx) => (
                      <div
                        key={idx}
                        className={`ovf-diag-row ${d.severity}`}
                        onClick={() => { if (d.nodeId) focusNode(d.nodeId); }}
                      >
                        {d.severity === 'error' ? <XCircle size={12} /> : d.severity === 'warning' ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
                        <span>{d.message}</span>
                        {d.nodeId && (
                          <span className="ovf-diag-focus">
                            <Crosshair size={10} /> focar
                          </span>
                        )}
                      </div>
                    ))}
                  </>
                )}

                {bottomTab === 'output' && (
                  <>
                    {logs.length === 0 && (
                      <div className="ovf-hint">Nenhuma saída registrada. Execute Play para visualizar logs.</div>
                    )}
                    {logs.map((l) => (
                      <div key={l.id} className={l.level === 'error' ? 'ovf-log-err' : 'ovf-log-line'}>
                        <span className="muted">[{l.time}]</span>{' '}
                        <span className="ovf-log-src">{l.source}:</span> {l.message}
                      </div>
                    ))}
                  </>
                )}

                {bottomTab === 'watch' && (
                  <>
                    {!activeGraph || activeGraph.variables.length === 0 ? (
                      <div className="ovf-hint">Nenhuma variável declarada neste Blueprint.</div>
                    ) : (
                      activeGraph.variables.map((v) => {
                        const cur = playStatus !== 'stopped' && v.name in debugSnap.variables
                          ? debugSnap.variables[v.name]
                          : v.defaultValue;
                        return (
                          <div key={v.id} className="ovf-watch-row">
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                              <span className="ovf-cat-marker" style={{ background: PIN_TYPE_COLORS[v.type] }} />
                              {v.name} <span className="muted">({v.type})</span>
                            </span>
                            <span className={playStatus !== 'stopped' ? 'ovf-watch-live' : 'muted'}>
                              {Array.isArray(cur) ? `[${cur.map((n: number) => Number(n).toFixed(2)).join(', ')}]` : String(cur)}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Right Dock: Single Contextual Inspector */}
        <aside className={`ovf-dock right${rightOpen ? '' : ' is-collapsed'}`} aria-label="Propriedades">
          <div className="ovf-dock-head">
            <span>Propriedades</span>
            <span className="ovf-dock-sub">
              {selectedNode ? 'Bloco' : selectedVar ? 'Variável' : activeGraph ? 'Blueprint' : ''}
            </span>
          </div>

          <div className="ovf-scroll">
            {selectedNode && activeGraph ? (
              <div className="ovf-section">
                <div className="ovf-detail-head">
                  <div style={{ minWidth: 0 }}>
                    <b className="ovf-detail-title">{renderNodeTitle(selectedNode)}</b>
                    <span className="ovf-detail-type">{SHORT_CAT_LABELS[BLUEPRINT_NODE_DEFS[selectedNode.type]?.category ?? 'action']} · {selectedNode.type}</span>
                  </div>
                  <div className="ovf-data-actions">
                    <button
                      type="button"
                      className="ovf-mini-btn"
                      title="Duplicar bloco (Ctrl+D)"
                      onClick={() => {
                        const copy = { ...structuredClone(selectedNode), id: uid('bpn_'), x: selectedNode.x + 30, y: selectedNode.y + 30 };
                        mutateGraph((bp) => { bp.nodes.push(copy); }, false);
                        setSelectedNodeId(copy.id);
                      }}
                    >
                      <Copy size={11} />
                    </button>
                    <button
                      type="button"
                      className="ovf-mini-btn danger"
                      title="Excluir bloco (Del)"
                      onClick={() => {
                        mutateGraph((bp) => {
                          bp.nodes = bp.nodes.filter((n) => n.id !== selectedNode.id);
                          bp.links = bp.links.filter((l) => l.fromNodeId !== selectedNode.id && l.toNodeId !== selectedNode.id);
                        }, false);
                        setSelectedNodeId(null);
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>

                <p className="ovf-detail-desc">
                  {BLUEPRINT_NODE_DEFS[selectedNode.type]?.description}
                </p>

                <div className="ovf-field">
                  <span className="ovf-field-lbl">Título personalizado</span>
                  <input
                    className="input"
                    value={selectedNode.title ?? ''}
                    placeholder={BLUEPRINT_NODE_DEFS[selectedNode.type]?.title}
                    onChange={(e) => mutateGraph((bp) => {
                      const n = bp.nodes.find((x) => x.id === selectedNode.id);
                      if (n) n.title = e.target.value || undefined;
                    }, true)}
                  />
                </div>

                {'targetId' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Objeto alvo</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.targetId ?? '')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.targetId = v;
                      }, false)}
                      options={[
                        { value: '', label: ownerObject ? `Self (${ownerObject.name})` : '(Alvo do Blueprint)' },
                        ...modeObjects.map((o) => ({ value: o.id, label: o.name })),
                      ]}
                    />
                  </div>
                )}

                {'objectId' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Objeto da cena</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.objectId ?? '')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.objectId = v;
                      }, false)}
                      options={[
                        { value: '', label: 'Selecionar objeto…' },
                        ...modeObjects.map((o) => ({ value: o.id, label: o.name })),
                      ]}
                    />
                  </div>
                )}

                {'key' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Tecla</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.key ?? 'Space')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.key = v;
                      }, false)}
                      options={KEY_OPTIONS}
                    />
                  </div>
                )}

                {'varId' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Variável vinculada</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.varId ?? '')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.varId = v;
                      }, false)}
                      options={[
                        { value: '', label: 'Escolher variável…' },
                        ...activeGraph.variables.map((v) => ({ value: v.id, label: `${v.name} (${v.type})` })),
                      ]}
                    />
                  </div>
                )}

                {'funcId' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Função vinculada</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.funcId ?? '')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.funcId = v;
                      }, false)}
                      options={[
                        { value: '', label: 'Escolher função…' },
                        ...activeGraph.functions.map((f) => ({ value: f.id, label: f.name })),
                      ]}
                    />
                  </div>
                )}

                {'op' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Operação</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.op ?? '')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.op = v;
                      }, false)}
                      options={
                        selectedNode.type === 'pure_compare' ? COMPARE_OPS
                          : selectedNode.type === 'pure_logic' ? LOGIC_OPS
                            : MATH_OPS
                      }
                    />
                  </div>
                )}

                {'state' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Estado de IA</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.state ?? 'chase')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.state = v;
                      }, false)}
                      options={AI_STATES}
                    />
                  </div>
                )}

                {'eventName' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Nome do evento</span>
                    <input
                      className="input"
                      value={String(selectedNode.params.eventName ?? '')}
                      onChange={(e) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.eventName = e.target.value;
                      }, true)}
                    />
                  </div>
                )}

                {'clipId' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Clipe de áudio</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.clipId ?? '')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.clipId = v;
                      }, false)}
                      options={[
                        { value: '', label: 'Selecionar áudio…' },
                        ...(project.audioClips ?? []).map((a) => ({ value: a.id, label: a.name })),
                      ]}
                    />
                  </div>
                )}

                {'actionId' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Animação</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.actionId ?? '')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.actionId = v;
                      }, false)}
                      options={[
                        { value: '', label: 'Selecionar animação…' },
                        ...project.actions.map((a) => ({ value: a.id, label: a.name })),
                      ]}
                    />
                  </div>
                )}

                {'templateId' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Objeto modelo</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.templateId ?? '')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.templateId = v;
                      }, false)}
                      options={[
                        { value: '', label: ownerObject ? `Self (${ownerObject.name})` : 'Selecionar modelo…' },
                        ...modeObjects.map((o) => ({ value: o.id, label: o.name })),
                      ]}
                    />
                  </div>
                )}

                {'chaseTargetId' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Alvo da perseguição</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.chaseTargetId ?? '')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.chaseTargetId = v;
                      }, false)}
                      options={[
                        { value: '', label: 'Nenhum / usar pino' },
                        ...modeObjects.map((o) => ({ value: o.id, label: o.name })),
                      ]}
                    />
                  </div>
                )}

                {'cameraId' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Câmera da cena</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.cameraId ?? '')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.cameraId = v;
                      }, false)}
                      options={[
                        { value: '', label: 'Selecionar câmera…' },
                        ...modeObjects.filter((o) => o.kind === 'camera').map((o) => ({ value: o.id, label: o.name })),
                      ]}
                    />
                  </div>
                )}

                {'expression' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Expressão facial</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.expression ?? 'smile')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.expression = v;
                      }, false)}
                      options={[
                        { value: 'smile', label: 'Sorriso' },
                        { value: 'frown', label: 'Bravo / Triste' },
                        { value: 'blink', label: 'Piscar' },
                        { value: 'jawOpen', label: 'Boca Aberta' },
                        { value: 'browRaise', label: 'Sobrancelha' },
                        { value: 'squint', label: 'Semicerrar' },
                      ]}
                    />
                  </div>
                )}

                {'findMode' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Buscar por</span>
                    <SelectField
                      size="sm"
                      value={String(selectedNode.params.findMode ?? 'name')}
                      onChange={(v) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.findMode = v;
                      }, false)}
                      options={[
                        { value: 'name', label: 'Nome do objeto' },
                        { value: 'tag', label: 'Tag do objeto' },
                      ]}
                    />
                  </div>
                )}

                {'query' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Nome ou tag</span>
                    <input
                      className="input"
                      value={String(selectedNode.params.query ?? '')}
                      placeholder="Ex: Player, moeda"
                      onChange={(e) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.query = e.target.value;
                      }, true)}
                    />
                  </div>
                )}

                {'useDeltaTime' in selectedNode.params && (
                  <ToggleRow
                    on={selectedNode.params.useDeltaTime !== false}
                    label="Usar Delta Time"
                    hint="Movimento independente de FPS"
                    onChange={(v) => mutateGraph((bp) => {
                      const n = bp.nodes.find((x) => x.id === selectedNode.id);
                      if (n) n.params.useDeltaTime = v;
                    }, false)}
                  />
                )}

                {BLUEPRINT_NODE_DEFS[selectedNode.type]?.inputs
                  .filter((p) => {
                    const t = resolvePinType(activeGraph, selectedNode, p.key, 'in');
                    const linked = activeGraph.links.some((l) => l.toNodeId === selectedNode.id && l.toPin === p.key);
                    return !linked && (t === 'number' || t === 'string' || t === 'boolean');
                  })
                  .map((pin) => {
                    const t = resolvePinType(activeGraph, selectedNode, pin.key, 'in');
                    const cur = selectedNode.params[pin.key] !== undefined ? selectedNode.params[pin.key] : pin.defaultValue;
                    if (t === 'boolean') {
                      return (
                        <ToggleRow
                          key={pin.key}
                          on={Boolean(cur)}
                          label={pin.label}
                          onChange={(val) => mutateGraph((bp) => {
                            const n = bp.nodes.find((x) => x.id === selectedNode.id);
                            if (n) n.params[pin.key] = val;
                          }, false)}
                        />
                      );
                    }
                    if (t === 'number') {
                      return (
                        <div className="ovf-field" key={pin.key}>
                          <span className="ovf-field-lbl">{pin.label}</span>
                          <input
                            type="number"
                            step="0.25"
                            className="input mono"
                            value={Number(cur ?? 0)}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value);
                              mutateGraph((bp) => {
                                const n = bp.nodes.find((x) => x.id === selectedNode.id);
                                if (n) n.params[pin.key] = Number.isFinite(val) ? val : 0;
                              }, true);
                            }}
                          />
                        </div>
                      );
                    }
                    return (
                      <div className="ovf-field" key={pin.key}>
                        <span className="ovf-field-lbl">{pin.label}</span>
                        <input
                          type="text"
                          className="input"
                          value={String(cur ?? '')}
                          onChange={(e) => mutateGraph((bp) => {
                            const n = bp.nodes.find((x) => x.id === selectedNode.id);
                            if (n) n.params[pin.key] = e.target.value;
                          }, true)}
                        />
                      </div>
                    );
                  })}

                {BLUEPRINT_NODE_DEFS[selectedNode.type]?.inputs
                  .filter((p) => resolvePinType(activeGraph, selectedNode, p.key, 'in') === 'vec3')
                  .map((pin) => {
                    const cur = Array.isArray(selectedNode.params[pin.key])
                      ? selectedNode.params[pin.key]
                      : (pin.defaultValue as Vec3) ?? [0, 0, 0];
                    return (
                      <div className="ovf-field" key={pin.key}>
                        <span className="ovf-field-lbl">{pin.label} (X / Y / Z)</span>
                        <div className="ovf-vec3">
                          {[0, 1, 2].map((axis) => (
                            <input
                              key={axis}
                              type="number"
                              step="0.25"
                              className="input mono"
                              value={Number(cur[axis] ?? 0)}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                mutateGraph((bp) => {
                                  const n = bp.nodes.find((x) => x.id === selectedNode.id);
                                  if (!n) return;
                                  const next: Vec3 = Array.isArray(n.params[pin.key])
                                    ? [Number(n.params[pin.key][0]) || 0, Number(n.params[pin.key][1]) || 0, Number(n.params[pin.key][2]) || 0]
                                    : [...((pin.defaultValue as Vec3) ?? [0, 0, 0])];
                                  next[axis] = Number.isFinite(val) ? val : 0;
                                  n.params[pin.key] = next;
                                }, true);
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })}

                {selectedNode.type === 'const_vec3' && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Vetor (X / Y / Z)</span>
                    <div className="ovf-vec3">
                      {(['x', 'y', 'z'] as const).map((axis) => (
                        <input
                          key={axis}
                          type="number"
                          step="0.25"
                          className="input mono"
                          value={Number(selectedNode.params[axis] ?? 0)}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            mutateGraph((bp) => {
                              const n = bp.nodes.find((x) => x.id === selectedNode.id);
                              if (n) n.params[axis] = Number.isFinite(val) ? val : 0;
                            }, true);
                          }}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {'color' in selectedNode.params && (
                  <div className="ovf-field">
                    <span className="ovf-field-lbl">Cor</span>
                    <input
                      type="color"
                      className="ovf-color"
                      value={String(selectedNode.params.color ?? '#35d6c8')}
                      onChange={(e) => mutateGraph((bp) => {
                        const n = bp.nodes.find((x) => x.id === selectedNode.id);
                        if (n) n.params.color = e.target.value;
                      }, false)}
                    />
                  </div>
                )}

                {selectedLinks.length > 0 && (
                  <div className="ovf-section" style={{ paddingTop: 10 }}>
                    <span className="ovf-field-lbl">Conexões ({selectedLinks.length})</span>
                    {selectedLinks.map((lnk) => {
                      const isOut = lnk.fromNodeId === selectedNode.id;
                      const other = activeGraph.nodes.find((n) => n.id === (isOut ? lnk.toNodeId : lnk.fromNodeId));
                      return (
                        <div className="ovf-conn-item" key={lnk.id}>
                          <span>
                            {isOut ? `${lnk.fromPin} → ` : `← ${lnk.toPin} `}
                            <b>{other ? renderNodeTitle(other) : 'Bloco'}</b>
                          </span>
                          <button
                            type="button"
                            className="ovf-mini-btn danger"
                            title="Desconectar"
                            onClick={() => mutateGraph((bp) => {
                              bp.links = bp.links.filter((x) => x.id !== lnk.id);
                            }, false)}
                          >
                            <Unlink size={10} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : selectedVar && activeGraph ? (
              <div className="ovf-section">
                <div className="ovf-detail-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Variable size={14} style={{ color: PIN_TYPE_COLORS[selectedVar.type] }} />
                    <b className="ovf-detail-title">{selectedVar.name}</b>
                  </div>
                </div>
                <div className="ovf-field">
                  <span className="ovf-field-lbl">Nome</span>
                  <input
                    className="input"
                    value={selectedVar.name}
                    onChange={(e) => mutateGraph((bp) => {
                      const v = bp.variables.find((x) => x.id === selectedVar.id);
                      if (v) v.name = e.target.value;
                    }, true)}
                  />
                </div>
                <div className="ovf-field">
                  <span className="ovf-field-lbl">Tipo</span>
                  <SelectField
                    size="sm"
                    value={selectedVar.type}
                    onChange={(nextType) => mutateGraph((bp) => {
                      const v = bp.variables.find((x) => x.id === selectedVar.id);
                      if (v) {
                        v.type = nextType as BlueprintVariableType;
                        v.defaultValue = defaultValueForVarType(v.type);
                      }
                    }, false)}
                    options={VAR_TYPE_OPTIONS}
                  />
                </div>
                <div className="ovf-field">
                  <span className="ovf-field-lbl">Valor inicial</span>
                  {selectedVar.type === 'boolean' ? (
                    <ToggleRow
                      on={Boolean(selectedVar.defaultValue)}
                      label={selectedVar.defaultValue ? 'Verdadeiro' : 'Falso'}
                      onChange={(val) => mutateGraph((bp) => {
                        const v = bp.variables.find((x) => x.id === selectedVar.id);
                        if (v) v.defaultValue = val;
                      }, false)}
                    />
                  ) : selectedVar.type === 'number' ? (
                    <input
                      type="number"
                      className="input mono"
                      step="0.5"
                      value={Number(selectedVar.defaultValue ?? 0)}
                      onChange={(e) => {
                        const n = parseFloat(e.target.value);
                        mutateGraph((bp) => {
                          const v = bp.variables.find((x) => x.id === selectedVar.id);
                          if (v) v.defaultValue = Number.isFinite(n) ? n : 0;
                        }, true);
                      }}
                    />
                  ) : selectedVar.type === 'vec3' ? (
                    <div className="ovf-vec3">
                      {[0, 1, 2].map((axis) => {
                        const vec = Array.isArray(selectedVar.defaultValue) ? selectedVar.defaultValue : [0, 0, 0];
                        return (
                          <input
                            key={axis}
                            type="number"
                            step="0.25"
                            className="input mono"
                            value={Number(vec[axis] ?? 0)}
                            onChange={(e) => {
                              const n = parseFloat(e.target.value);
                              mutateGraph((bp) => {
                                const v = bp.variables.find((x) => x.id === selectedVar.id);
                                if (!v) return;
                                const next: Vec3 = Array.isArray(v.defaultValue) ? [...v.defaultValue] as Vec3 : [0, 0, 0];
                                next[axis] = Number.isFinite(n) ? n : 0;
                                v.defaultValue = next;
                              }, true);
                            }}
                          />
                        );
                      })}
                    </div>
                  ) : selectedVar.type === 'object' ? (
                    <SelectField
                      size="sm"
                      value={String(selectedVar.defaultValue ?? '')}
                      onChange={(val) => mutateGraph((bp) => {
                        const v = bp.variables.find((x) => x.id === selectedVar.id);
                        if (v) v.defaultValue = val;
                      }, false)}
                      options={[
                        { value: '', label: '(Nenhum objeto)' },
                        ...modeObjects.map((o) => ({ value: o.id, label: o.name })),
                      ]}
                    />
                  ) : (
                    <input
                      className="input"
                      value={String(selectedVar.defaultValue ?? '')}
                      onChange={(e) => mutateGraph((bp) => {
                        const v = bp.variables.find((x) => x.id === selectedVar.id);
                        if (v) v.defaultValue = e.target.value;
                      }, true)}
                    />
                  )}
                </div>
              </div>
            ) : activeGraph ? (
              <div className="ovf-section">
                <div className="ovf-field">
                  <span className="ovf-field-lbl">Nome do Blueprint</span>
                  <input
                    className="input"
                    value={activeGraph.name}
                    onChange={(e) => mutateGraph((bp) => { bp.name = e.target.value; }, true)}
                  />
                </div>
                <div className="ovf-field">
                  <span className="ovf-field-lbl">Objeto alvo padrão</span>
                  <SelectField
                    size="sm"
                    value={activeGraph.targetObjectId ?? ''}
                    onChange={(v) => mutateGraph((bp) => { bp.targetObjectId = v || null; }, false)}
                    options={[
                      { value: '', label: ownerObject ? ownerObject.name : '(Cena)' },
                      ...modeObjects.map((o) => ({ value: o.id, label: o.name })),
                    ]}
                  />
                </div>
                <ToggleRow
                  on={activeGraph.enabled}
                  label="Ativo no Play Mode"
                  onChange={(v) => mutateGraph((bp) => { bp.enabled = v; }, false)}
                />
                <div className="ovf-metrics">
                  <div className="ovf-metric"><span>Blocos</span><b>{activeGraph.nodes.length}</b></div>
                  <div className="ovf-metric"><span>Conexões</span><b>{activeGraph.links.length}</b></div>
                  <div className="ovf-metric"><span>Variáveis</span><b>{activeGraph.variables.length}</b></div>
                  <div className="ovf-metric"><span>Funções</span><b>{activeGraph.functions.length}</b></div>
                </div>
                <button
                  type="button"
                  className="btn small danger"
                  onClick={() => {
                    if (target?.kind === 'project') deleteProjectBlueprint(target.blueprintId);
                    else if (target?.kind === 'object') removeObjectBlueprint(target.objectId);
                  }}
                >
                  <Trash2 size={12} /> Excluir Blueprint
                </button>
              </div>
            ) : (
              <div className="ovf-hint">
                Selecione um bloco, variável ou Blueprint para inspecionar suas propriedades.
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Right-click Quick Spawn Menu */}
      {ctxMenu && (
        <div
          className="ovf-ctx"
          style={{
            left: Math.max(8, Math.min(ctxMenu.sx, window.innerWidth - 288)),
            top: Math.max(8, Math.min(ctxMenu.sy, window.innerHeight - 388)),
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="ovf-ctx-search">
            <Search size={13} className="muted" />
            <input
              autoFocus
              placeholder="Adicionar bloco…"
              value={ctxQuery}
              onChange={(e) => setCtxQuery(e.target.value)}
            />
            <button type="button" className="ovf-icon-btn" style={{ width: 22, height: 22 }} onClick={() => setCtxMenu(null)}>
              <X size={12} />
            </button>
          </div>
          <div className="ovf-ctx-list">
            {groupedCatalog.map((group) => (
              <div key={group.cat}>
                <div className="ovf-ctx-cat">{group.meta.label}</div>
                {group.items.map((def) => (
                  <button
                    key={def.type}
                    type="button"
                    className="ovf-ctx-item"
                    onClick={() => ensureActiveGraphAndSpawn(def.type, ctxMenu.wx, ctxMenu.wy)}
                  >
                    <span className="ovf-cat-marker" style={{ background: group.meta.border }} />
                    <span>{def.title}</span>
                    {def.subtitle && <span className="ovf-ctx-sub">{def.subtitle}</span>}
                  </button>
                ))}
              </div>
            ))}
            {groupedCatalog.length === 0 && (
              <div className="ovf-hint" style={{ textAlign: 'center', padding: 14 }}>
                Nenhum bloco encontrado.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
