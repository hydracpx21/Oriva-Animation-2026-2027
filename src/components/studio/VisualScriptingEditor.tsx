import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import { ColorWheelPicker } from '../ui/ColorWheelPicker';
import { usePlayMode } from '../../store/playMode';
import { useToastStore } from '../../store/toastStore';
import { executeSave } from '../../storage/saveCoordinator';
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
  type BlueprintPinDef,
} from '../../engine/blueprint/blueprintNodes';
import type { BlueprintDebugSnapshot } from '../../engine/blueprint/BlueprintRunner';
import { engineEvents } from '../../engine/core/EventBus';
import { getViewportRenderer } from '../../engine/render/bridge';
import { uid } from '../../lib/utils';
import { usePlatformInput } from '../../lib/uiMode';
import type {
  BlueprintGraph,
  BlueprintNode,
  BlueprintPinType,
  BlueprintVariable,
  BlueprintVariableType,
  Vec3,
} from '../../types';

const HEADER_H = 32; // 3px accent + 29px header
const BODY_PAD_TOP = 7;
const PIN_ROW_H = 24;
const PIN_ROW_GAP = 4;
const DND_MIME = 'application/x-prism-vs-node';

const KEY_OPTIONS = [
  { value: 'KeyW', label: 'W' },
  { value: 'KeyA', label: 'A' },
  { value: 'KeyS', label: 'S' },
  { value: 'KeyD', label: 'D' },
  { value: 'KeyE', label: 'E' },
  { value: 'KeyQ', label: 'Q' },
  { value: 'KeyR', label: 'R' },
  { value: 'KeyF', label: 'F' },
  { value: 'Space', label: 'Espaço' },
  { value: 'ShiftLeft', label: 'Shift' },
  { value: 'ControlLeft', label: 'Ctrl' },
  { value: 'Enter', label: 'Enter' },
  { value: 'ArrowUp', label: 'Seta ↑' },
  { value: 'ArrowDown', label: 'Seta ↓' },
  { value: 'ArrowLeft', label: 'Seta ←' },
  { value: 'ArrowRight', label: 'Seta →' },
];

const MATH_OPS = [
  { value: 'add', label: '+ Somar' },
  { value: 'sub', label: '− Subtrair' },
  { value: 'mul', label: '× Multiplicar' },
  { value: 'div', label: '÷ Dividir' },
  { value: 'mod', label: '% Módulo' },
  { value: 'min', label: 'Mínimo' },
  { value: 'max', label: 'Máximo' },
  { value: 'pow', label: 'Potência' },
];

const CMP_OPS = [
  { value: '>', label: '>' },
  { value: '>=', label: '>=' },
  { value: '<', label: '<' },
  { value: '<=', label: '<=' },
  { value: '==', label: '==' },
  { value: '!=', label: '!=' },
];

const LOGIC_OPS = [
  { value: 'and', label: 'AND (E)' },
  { value: 'or', label: 'OR (OU)' },
  { value: 'not', label: 'NOT (NÃO)' },
  { value: 'xor', label: 'XOR' },
];

const AI_STATES = ['idle', 'patrol', 'chase', 'attack', 'flee'];
const EXPRESSIONS = [
  { value: 'smile', label: 'Sorriso' },
  { value: 'frown', label: 'Tristeza' },
  { value: 'blink', label: 'Piscar' },
  { value: 'jawOpen', label: 'Boca Aberta' },
  { value: 'browRaise', label: 'Sobrancelha' },
  { value: 'squint', label: 'Semifechar Olhos' },
];

const VAR_TYPES: BlueprintVariableType[] = ['number', 'boolean', 'string', 'vec3', 'object'];

interface PendingWire {
  nodeId: string;
  pinKey: string;
  dir: 'in' | 'out';
  pinType: BlueprintPinType;
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

interface PaletteState {
  screenX: number;
  screenY: number;
  worldX: number;
  worldY: number;
  autoConnect?: { nodeId: string; pinKey: string; dir: 'in' | 'out'; pinType: BlueprintPinType };
}

interface LogItem {
  id: string;
  ts: string;
  source: string;
  message: string;
  level: 'info' | 'warn' | 'error';
}

function pinOffsetY(rowIndex: number): number {
  return HEADER_H + BODY_PAD_TOP + rowIndex * (PIN_ROW_H + PIN_ROW_GAP) + PIN_ROW_H / 2;
}

function computePinAnchor(graph: BlueprintGraph, node: BlueprintNode, pinKey: string, dir: 'in' | 'out'): { x: number; y: number } {
  const def = BLUEPRINT_NODE_DEFS[node.type];
  const width = def?.width ?? 210;
  const list = dir === 'in' ? def?.inputs ?? [] : def?.outputs ?? [];
  const idx = Math.max(0, list.findIndex((p) => p.key === pinKey));
  return {
    x: node.x + (dir === 'out' ? width : 0),
    y: node.y + pinOffsetY(idx),
  };
}

function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.abs(x2 - x1);
  const bend = Math.max(46, Math.min(180, dx * 0.5));
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
}

function toVec3(v: unknown, fallback: Vec3 = [0, 0, 0]): Vec3 {
  if (Array.isArray(v) && v.length >= 3) {
    return [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0];
  }
  return [...fallback];
}

function formatWatch(v: unknown): string {
  if (v === undefined || v === null) return '—';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2);
  if (Array.isArray(v)) return `(${v.map((n) => (typeof n === 'number' ? n.toFixed(1) : n)).join(', ')})`;
  return String(v);
}

function resolveNodeTitle(graph: BlueprintGraph, node: BlueprintNode): string {
  if (node.title) return node.title;
  const def = BLUEPRINT_NODE_DEFS[node.type];
  if (node.type === 'var_get') {
    const v = graph.variables.find((x) => x.id === node.params.varId);
    return v ? `Ler: ${v.name}` : 'Ler Variável';
  }
  if (node.type === 'var_set') {
    const v = graph.variables.find((x) => x.id === node.params.varId);
    return v ? `Definir: ${v.name}` : 'Definir Variável';
  }
  if (node.type === 'func_entry') {
    const f = graph.functions.find((x) => x.id === node.params.funcId);
    return f ? `Função: ${f.name}` : 'Início de Função';
  }
  if (node.type === 'func_call') {
    const f = graph.functions.find((x) => x.id === node.params.funcId);
    return f ? `Chamar: ${f.name}` : 'Chamar Função';
  }
  return def?.title ?? node.type;
}

export function VisualScriptingEditor() {
  const { showKeyboardCommands: showKbd, showMouseCommands: showMouse } = usePlatformInput();
  const open = useStudio((s) => s.blueprintWorkspaceOpen);
  const project = useStudio((s) => s.project);
  const target = useStudio((s) => s.blueprintTarget);
  const dirty = useStudio((s) => s.dirty);
  const canUndo = useStudio((s) => s.past.length > 0);
  const canRedo = useStudio((s) => s.future.length > 0);
  const closeWorkspace = useStudio((s) => s.closeBlueprintWorkspace);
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

  const notify = useToastStore((s) => s.push);

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<'inspector' | 'console'>('inspector');

  const [pan, setPan] = useState({ x: 80, y: 60 });
  const [zoom, setZoom] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);
  const [hoveredLinkId, setHoveredLinkId] = useState<string | null>(null);
  const [pendingWire, setPendingWire] = useState<PendingWire | null>(null);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [palette, setPalette] = useState<PaletteState | null>(null);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [debugSnap, setDebugSnap] = useState<BlueprintDebugSnapshot>({
    variables: {},
    recentNodeIds: [],
    recentLinkIds: [],
    activeDelayCount: 0,
  });

  const [newVarName, setNewVarName] = useState('');
  const [newVarType, setNewVarType] = useState<BlueprintVariableType>('number');
  const [newFuncName, setNewFuncName] = useState('');

  const canvasRef = useRef<HTMLDivElement>(null);
  const paletteInputRef = useRef<HTMLInputElement>(null);
  const dragNodeRef = useRef<{
    ids: string[];
    startMouseX: number;
    startMouseY: number;
    origins: Map<string, { x: number; y: number }>;
  } | null>(null);
  const panRef = useRef<{ startMouseX: number; startMouseY: number; originX: number; originY: number } | null>(null);
  const marqueeRef = useRef<{ x1: number; y1: number } | null>(null);
  const spaceDownRef = useRef(false);

  const activeGraph: BlueprintGraph | null = useMemo(() => {
    if (!project || !target) return null;
    if (target.kind === 'project') {
      return project.blueprints?.find((b) => b.id === target.blueprintId) ?? null;
    }
    return project.objects.find((o) => o.id === target.objectId)?.blueprint ?? null;
  }, [project, target]);

  const ownerObjectName = useMemo(() => {
    if (!project || !target || target.kind !== 'object') return null;
    return project.objects.find((o) => o.id === target.objectId)?.name ?? null;
  }, [project, target]);

  const mutateGraph = useCallback(
    (updater: (bp: BlueprintGraph) => void, coalesce = true) => {
      if (!target) return;
      if (target.kind === 'project') updateProjectBlueprint(target.blueprintId, updater, coalesce);
      else updateObjectBlueprint(target.objectId, updater, coalesce);
    },
    [target, updateProjectBlueprint, updateObjectBlueprint],
  );

  const compileResult = useMemo(
    () => (activeGraph ? compileBlueprint(activeGraph) : null),
    [activeGraph],
  );

  const errorNodeIds = useMemo(() => {
    const s = new Set<string>();
    compileResult?.diagnostics.forEach((d) => {
      if (d.severity === 'error' && d.nodeId) s.add(d.nodeId);
    });
    return s;
  }, [compileResult]);

  const allBlueprintOptions = useMemo(() => {
    if (!project) return [];
    const items: Array<{ key: string; label: string; kind: 'project' | 'object'; id: string; enabled: boolean }> = [];
    for (const bp of project.blueprints ?? []) {
      items.push({ key: `p:${bp.id}`, label: bp.name, kind: 'project', id: bp.id, enabled: bp.enabled });
    }
    for (const obj of project.objects) {
      if (obj.blueprint) {
        items.push({
          key: `o:${obj.id}`,
          label: `${obj.blueprint.name} (${obj.name})`,
          kind: 'object',
          id: obj.id,
          enabled: obj.blueprint.enabled,
        });
      }
    }
    return items;
  }, [project]);

  // Listen to engine runtime Blueprint logs
  useEffect(() => {
    if (!open) return;
    const fmt = () => {
      const d = new Date();
      return d.toLocaleTimeString('pt-BR', { hour12: false });
    };
    const u1 = engineEvents.on('blueprint:log', (ev) => {
      setLogs((prev) => [
        ...prev.slice(-149),
        { id: uid('log_'), ts: fmt(), source: ev.source, message: ev.message, level: ev.level },
      ]);
    });
    const u2 = engineEvents.on('blueprint:error', (ev) => {
      setLogs((prev) => [
        ...prev.slice(-149),
        { id: uid('log_'), ts: fmt(), source: ev.source, message: ev.error, level: 'error' },
      ]);
    });
    return () => { u1(); u2(); };
  }, [open]);

  // Poll live execution snapshot while Play Mode is running
  useEffect(() => {
    if (!open || !activeGraph || playStatus === 'stopped') {
      setDebugSnap({ variables: {}, recentNodeIds: [], recentLinkIds: [], activeDelayCount: 0 });
      return;
    }
    const id = window.setInterval(() => {
      const snap = getViewportRenderer()?.getBlueprintDebugSnapshot(activeGraph.id, activeGraph);
      if (snap) setDebugSnap(snap);
    }, 90);
    return () => window.clearInterval(id);
  }, [open, activeGraph, playStatus]);

  // Reset selection when switching Blueprints
  useEffect(() => {
    setSelectedIds([]);
    setSelectedLinkId(null);
    setPendingWire(null);
    setPalette(null);
  }, [target?.kind, target?.kind === 'project' ? target.blueprintId : target?.objectId]);

  useEffect(() => {
    if (palette) {
      window.setTimeout(() => paletteInputRef.current?.focus(), 0);
    }
  }, [palette]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan, zoom],
  );

  const fitView = useCallback(() => {
    if (!activeGraph || !canvasRef.current || activeGraph.nodes.length === 0) {
      setPan({ x: 80, y: 60 });
      setZoom(1);
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of activeGraph.nodes) {
      const def = BLUEPRINT_NODE_DEFS[n.type];
      const w = def?.width ?? 220;
      const rows = Math.max(def?.inputs.length ?? 0, def?.outputs.length ?? 0, 1);
      const h = HEADER_H + BODY_PAD_TOP + rows * (PIN_ROW_H + PIN_ROW_GAP) + 40;
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + w);
      maxY = Math.max(maxY, n.y + h);
    }
    const rect = canvasRef.current.getBoundingClientRect();
    const pad = 70;
    const gw = Math.max(200, maxX - minX);
    const gh = Math.max(150, maxY - minY);
    const nextZoom = Math.max(0.35, Math.min(1.2, Math.min((rect.width - pad * 2) / gw, (rect.height - pad * 2) / gh)));
    setZoom(nextZoom);
    setPan({
      x: rect.width / 2 - (minX + gw / 2) * nextZoom,
      y: rect.height / 2 - (minY + gh / 2) * nextZoom,
    });
  }, [activeGraph]);

  const focusNode = useCallback(
    (nodeId: string) => {
      if (!activeGraph || !canvasRef.current) return;
      const node = activeGraph.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const rect = canvasRef.current.getBoundingClientRect();
      const w = BLUEPRINT_NODE_DEFS[node.type]?.width ?? 220;
      setSelectedIds([node.id]);
      setSelectedLinkId(null);
      setRightTab('inspector');
      setRightOpen(true);
      setPan({
        x: rect.width / 2 - (node.x + w / 2) * zoom,
        y: rect.height / 2 - (node.y + 60) * zoom,
      });
    },
    [activeGraph, zoom],
  );

  const handleSave = useCallback(async (all = false) => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await executeSave({ all });
      if (!res.ok) {
        notify(res.error ?? 'Falha ao salvar projeto.', { title: 'Erro ao salvar', variant: 'error' });
        return;
      }
      notify(
        all ? 'Projeto, Blueprints, arquivos e configurações salvos no disco.' : 'Blueprint e projeto salvos no disco.',
        { title: all ? 'Tudo salvo' : 'Salvo', variant: 'success' },
      );
    } finally {
      setSaving(false);
    }
  }, [saving, notify]);

  const spawnNode = useCallback(
    (
      type: string,
      worldX: number,
      worldY: number,
      overrideParams?: Record<string, any>,
      autoConnect?: PaletteState['autoConnect'],
    ) => {
      if (!activeGraph) return;
      const created = createBlueprintNode(type, worldX, worldY, overrideParams);
      mutateGraph((bp) => {
        bp.nodes.push(created);
        if (autoConnect) {
          const def = BLUEPRINT_NODE_DEFS[type];
          if (def) {
            if (autoConnect.dir === 'out') {
              const matchIn = def.inputs.find((p) => arePinTypesCompatible(autoConnect.pinType, p.type));
              if (matchIn) {
                bp.links = bp.links.filter((l) => !(l.toNodeId === created.id && l.toPin === matchIn.key && matchIn.type !== 'exec'));
                bp.links.push({
                  id: uid('bpl_'),
                  fromNodeId: autoConnect.nodeId,
                  fromPin: autoConnect.pinKey,
                  toNodeId: created.id,
                  toPin: matchIn.key,
                });
              }
            } else {
              const matchOut = def.outputs.find((p) => arePinTypesCompatible(p.type, autoConnect.pinType));
              if (matchOut) {
                bp.links = bp.links.filter((l) => !(l.toNodeId === autoConnect.nodeId && l.toPin === autoConnect.pinKey && autoConnect.pinType !== 'exec'));
                bp.links.push({
                  id: uid('bpl_'),
                  fromNodeId: created.id,
                  fromPin: matchOut.key,
                  toNodeId: autoConnect.nodeId,
                  toPin: autoConnect.pinKey,
                });
              }
            }
          }
        }
      }, false);
      setSelectedIds([created.id]);
      setSelectedLinkId(null);
      setPalette(null);
    },
    [activeGraph, mutateGraph],
  );

  const deleteSelection = useCallback(() => {
    if (!activeGraph) return;
    if (selectedLinkId) {
      mutateGraph((bp) => {
        bp.links = bp.links.filter((l) => l.id !== selectedLinkId);
      }, false);
      setSelectedLinkId(null);
      return;
    }
    if (selectedIds.length === 0) return;
    const delSet = new Set(selectedIds);
    mutateGraph((bp) => {
      bp.nodes = bp.nodes.filter((n) => !delSet.has(n.id));
      bp.links = bp.links.filter((l) => !delSet.has(l.fromNodeId) && !delSet.has(l.toNodeId));
    }, false);
    setSelectedIds([]);
  }, [activeGraph, selectedIds, selectedLinkId, mutateGraph]);

  const duplicateSelection = useCallback(() => {
    if (!activeGraph || selectedIds.length === 0) return;
    const selSet = new Set(selectedIds);
    const idMap = new Map<string, string>();
    const clones: BlueprintNode[] = [];
    for (const n of activeGraph.nodes) {
      if (!selSet.has(n.id)) continue;
      const newId = uid('bpn_');
      idMap.set(n.id, newId);
      clones.push({ ...structuredClone(n), id: newId, x: n.x + 32, y: n.y + 32 });
    }
    const linkClones = activeGraph.links
      .filter((l) => idMap.has(l.fromNodeId) && idMap.has(l.toNodeId))
      .map((l) => ({
        ...l,
        id: uid('bpl_'),
        fromNodeId: idMap.get(l.fromNodeId)!,
        toNodeId: idMap.get(l.toNodeId)!,
      }));
    mutateGraph((bp) => {
      bp.nodes.push(...clones);
      bp.links.push(...linkClones);
    }, false);
    setSelectedIds(clones.map((c) => c.id));
  }, [activeGraph, selectedIds, mutateGraph]);

  const connectPins = useCallback(
    (
      srcNodeId: string,
      srcPin: string,
      srcDir: 'in' | 'out',
      dstNodeId: string,
      dstPin: string,
      dstDir: 'in' | 'out',
    ) => {
      if (!activeGraph || srcNodeId === dstNodeId || srcDir === dstDir) return;
      const fromNodeId = srcDir === 'out' ? srcNodeId : dstNodeId;
      const fromPin = srcDir === 'out' ? srcPin : dstPin;
      const toNodeId = srcDir === 'in' ? srcNodeId : dstNodeId;
      const toPin = srcDir === 'in' ? srcPin : dstPin;

      const fromNode = activeGraph.nodes.find((n) => n.id === fromNodeId);
      const toNode = activeGraph.nodes.find((n) => n.id === toNodeId);
      if (!fromNode || !toNode) return;

      const outType = resolvePinType(activeGraph, fromNode, fromPin, 'out');
      const inType = resolvePinType(activeGraph, toNode, toPin, 'in');
      if (!arePinTypesCompatible(outType, inType)) {
        notify(`Tipos incompatíveis: ${PIN_TYPE_LABELS[outType]} → ${PIN_TYPE_LABELS[inType]}`, {
          variant: 'warning',
        });
        return;
      }

      mutateGraph((bp) => {
        const dup = bp.links.some(
          (l) => l.fromNodeId === fromNodeId && l.fromPin === fromPin && l.toNodeId === toNodeId && l.toPin === toPin,
        );
        if (dup) return;
        // Data inputs accept 1 wire; exec inputs can fan-in
        if (inType !== 'exec') {
          bp.links = bp.links.filter((l) => !(l.toNodeId === toNodeId && l.toPin === toPin));
        }
        // Exec outputs accept 1 wire cleanly (like Unreal)
        if (outType === 'exec') {
          bp.links = bp.links.filter((l) => !(l.fromNodeId === fromNodeId && l.fromPin === fromPin));
        }
        bp.links.push({ id: uid('bpl_'), fromNodeId, fromPin, toNodeId, toPin });
      }, false);
    },
    [activeGraph, mutateGraph, notify],
  );

  const disconnectPin = useCallback(
    (nodeId: string, pinKey: string, dir: 'in' | 'out') => {
      mutateGraph((bp) => {
        bp.links = bp.links.filter((l) =>
          dir === 'in' ? !(l.toNodeId === nodeId && l.toPin === pinKey) : !(l.fromNodeId === nodeId && l.fromPin === pinKey),
        );
      }, false);
    },
    [mutateGraph],
  );

  const removeLink = useCallback(
    (linkId: string) => {
      mutateGraph((bp) => {
        bp.links = bp.links.filter((l) => l.id !== linkId);
      }, false);
      if (selectedLinkId === linkId) setSelectedLinkId(null);
    },
    [mutateGraph, selectedLinkId],
  );

  // Filtered palette items
  const paletteItems = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    return Object.values(BLUEPRINT_NODE_DEFS).filter((d) => {
      if (palette?.autoConnect) {
        const ac = palette.autoConnect;
        const ok = ac.dir === 'out'
          ? d.inputs.some((p) => arePinTypesCompatible(ac.pinType, p.type))
          : d.outputs.some((p) => arePinTypesCompatible(p.type, ac.pinType));
        if (!ok) return false;
      }
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        CATEGORY_META[d.category].label.toLowerCase().includes(q)
      );
    });
  }, [paletteQuery, palette]);

  useEffect(() => {
    setPaletteIndex(0);
  }, [paletteQuery, palette]);

  // Keyboard shortcuts inside Visual Scripting
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = Boolean(el && (/INPUT|TEXTAREA|SELECT/.test(el.tagName) || el.isContentEditable));
      if (e.code === 'Space' && !typing) {
        spaceDownRef.current = true;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave(e.shiftKey);
        return;
      }
      if (e.key === 'Escape') {
        if (palette) { setPalette(null); return; }
        if (pendingWire) { setPendingWire(null); return; }
        if (!typing) closeWorkspace();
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
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelection();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.length > 0 || selectedLinkId) {
          e.preventDefault();
          deleteSelection();
        }
        return;
      }
      if ((e.shiftKey && e.key.toLowerCase() === 'a') || e.key === 'Tab') {
        if (activeGraph && canvasRef.current) {
          e.preventDefault();
          const rect = canvasRef.current.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const w = screenToWorld(cx, cy);
          setPaletteQuery('');
          setPalette({ screenX: cx, screenY: cy, worldX: w.x, worldY: w.y });
        }
        return;
      }
      if (e.key.toLowerCase() === 'f') {
        fitView();
        return;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceDownRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    open, palette, pendingWire, selectedIds, selectedLinkId, activeGraph,
    closeWorkspace, handleSave, undo, redo, duplicateSelection, deleteSelection, fitView, screenToWorld,
  ]);

  if (!open || !project) return null;

  const selectedNode = selectedIds.length === 1 && activeGraph
    ? activeGraph.nodes.find((n) => n.id === selectedIds[0]) ?? null
    : null;

  const handleCanvasWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const nextZoom = Math.max(0.25, Math.min(2, zoom * factor));
    const worldX = (mx - pan.x) / zoom;
    const worldY = (my - pan.y) / zoom;
    setZoom(nextZoom);
    setPan({ x: mx - worldX * nextZoom, y: my - worldY * nextZoom });
  };

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (palette) setPalette(null);
    if (e.button === 2) return;
    const onCanvas = e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('ovs-world');
    if (!onCanvas) return;

    if (e.shiftKey && e.button === 0) {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      marqueeRef.current = { x1: e.clientX - rect.left, y1: e.clientY - rect.top };
      setMarquee({ x1: marqueeRef.current.x1, y1: marqueeRef.current.y1, x2: marqueeRef.current.x1, y2: marqueeRef.current.y1 });
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (e.button === 0 || e.button === 1 || spaceDownRef.current) {
      setSelectedIds([]);
      setSelectedLinkId(null);
      panRef.current = { startMouseX: e.clientX, startMouseY: e.clientY, originX: pan.x, originY: pan.y };
      setIsPanning(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handleCanvasPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pendingWire) {
      const w = screenToWorld(e.clientX, e.clientY);
      setPendingWire((prev) => (prev ? { ...prev, curX: w.x, curY: w.y } : null));
      return;
    }
    if (dragNodeRef.current && activeGraph) {
      const d = dragNodeRef.current;
      const dx = (e.clientX - d.startMouseX) / zoom;
      const dy = (e.clientY - d.startMouseY) / zoom;
      mutateGraph((bp) => {
        for (const id of d.ids) {
          const orig = d.origins.get(id);
          const n = bp.nodes.find((x) => x.id === id);
          if (orig && n) {
            n.x = Math.round(orig.x + dx);
            n.y = Math.round(orig.y + dy);
          }
        }
      }, true);
      return;
    }
    if (marqueeRef.current && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      setMarquee({
        x1: marqueeRef.current.x1,
        y1: marqueeRef.current.y1,
        x2: e.clientX - rect.left,
        y2: e.clientY - rect.top,
      });
      return;
    }
    if (panRef.current) {
      setPan({
        x: panRef.current.originX + (e.clientX - panRef.current.startMouseX),
        y: panRef.current.originY + (e.clientY - panRef.current.startMouseY),
      });
    }
  };

  const handleCanvasPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pendingWire) {
      // If released on empty canvas, offer contextual quick-add palette
      const targetEl = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const socketEl = targetEl?.closest('[data-ovs-socket="1"]') as HTMLElement | null;
      if (socketEl) {
        const dstNodeId = socketEl.dataset.nodeId!;
        const dstPin = socketEl.dataset.pinKey!;
        const dstDir = socketEl.dataset.dir as 'in' | 'out';
        connectPins(pendingWire.nodeId, pendingWire.pinKey, pendingWire.dir, dstNodeId, dstPin, dstDir);
        setPendingWire(null);
        return;
      }
      const w = screenToWorld(e.clientX, e.clientY);
      setPaletteQuery('');
      setPalette({
        screenX: e.clientX,
        screenY: e.clientY,
        worldX: w.x,
        worldY: w.y,
        autoConnect: {
          nodeId: pendingWire.nodeId,
          pinKey: pendingWire.pinKey,
          dir: pendingWire.dir,
          pinType: pendingWire.pinType,
        },
      });
      setPendingWire(null);
      return;
    }
    if (dragNodeRef.current) {
      dragNodeRef.current = null;
    }
    if (marqueeRef.current && marquee && activeGraph) {
      const minSx = Math.min(marquee.x1, marquee.x2);
      const maxSx = Math.max(marquee.x1, marquee.x2);
      const minSy = Math.min(marquee.y1, marquee.y2);
      const maxSy = Math.max(marquee.y1, marquee.y2);
      const wx1 = (minSx - pan.x) / zoom;
      const wy1 = (minSy - pan.y) / zoom;
      const wx2 = (maxSx - pan.x) / zoom;
      const wy2 = (maxSy - pan.y) / zoom;
      const hits = activeGraph.nodes
        .filter((n) => {
          const nw = BLUEPRINT_NODE_DEFS[n.type]?.width ?? 220;
          return n.x + nw >= wx1 && n.x <= wx2 && n.y + 80 >= wy1 && n.y <= wy2;
        })
        .map((n) => n.id);
      setSelectedIds(hits);
      setSelectedLinkId(null);
      marqueeRef.current = null;
      setMarquee(null);
    }
    if (panRef.current) {
      panRef.current = null;
      setIsPanning(false);
    }
  };

  const handleCanvasContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!activeGraph) return;
    e.preventDefault();
    const w = screenToWorld(e.clientX, e.clientY);
    setPaletteQuery('');
    setPalette({ screenX: e.clientX, screenY: e.clientY, worldX: w.x, worldY: w.y });
  };

  const handleDropOnCanvas = (e: ReactDragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!activeGraph) return;
    const raw = e.dataTransfer.getData(DND_MIME);
    if (!raw) return;
    try {
      const payload = JSON.parse(raw) as { type: string; params?: Record<string, any> };
      const w = screenToWorld(e.clientX, e.clientY);
      spawnNode(payload.type, w.x - 100, w.y - 20, payload.params);
    } catch { /* ignore */ }
  };

  const updateNodeParam = (nodeId: string, key: string, value: any, coalesce = true) => {
    mutateGraph((bp) => {
      const n = bp.nodes.find((x) => x.id === nodeId);
      if (n) n.params[key] = value;
    }, coalesce);
  };

  const renderObjectOptions = (filterKind?: 'camera' | 'light' | 'particles' | 'ui2d') => {
    const objs = project.objects.filter((o) => {
      if (filterKind === 'camera') return o.kind === 'camera';
      if (filterKind === 'light') return o.kind === 'light';
      if (filterKind === 'particles') return Boolean(o.particles);
      if (filterKind === 'ui2d') return Boolean(o.ui2d);
      return true;
    });
    return objs.map((o) => (
      <option key={o.id} value={o.id}>{o.name}</option>
    ));
  };

  const addVariable = () => {
    if (!activeGraph) return;
    const name = newVarName.trim().replace(/\s+/g, '_');
    if (!name) return;
    const newVar: BlueprintVariable = {
      id: uid('bpv_'),
      name,
      type: newVarType,
      defaultValue: defaultValueForVarType(newVarType),
    };
    mutateGraph((bp) => { bp.variables.push(newVar); }, false);
    setNewVarName('');
  };

  const addFunction = () => {
    if (!activeGraph) return;
    const name = newFuncName.trim().replace(/\s+/g, '_');
    if (!name) return;
    const fnId = uid('bpf_');
    mutateGraph((bp) => {
      bp.functions.push({ id: fnId, name });
    }, false);
    setNewFuncName('');
  };

  const centerSpawn = (type: string, params?: Record<string, any>) => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const w = screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const jitter = ((activeGraph?.nodes.length ?? 0) % 6) * 22;
    spawnNode(type, w.x - 100 + jitter, w.y - 30 + jitter, params);
  };

  const renderInlineControls = (node: BlueprintNode) => {
    if (!activeGraph) return null;
    const p = node.params ?? {};
    const rows: React.ReactNode[] = [];

    if (node.type === 'event_key_input' || node.type === 'event_key_pressed' || node.type === 'event_key_released' || node.type === 'pure_is_key_down') {
      rows.push(
        <div className="ovs-inline-row" key="key">
          <span className="ovs-inline-lbl">Tecla</span>
          <select
            className="ovs-inline-select"
            value={String(p.key ?? 'Space')}
            onChange={(e) => updateNodeParam(node.id, 'key', e.target.value, false)}
          >
            {KEY_OPTIONS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </div>,
      );
    } else if (node.type === 'pure_input_axis') {
      rows.push(
        <div className="ovs-inline-row" key="axis">
          <span className="ovs-inline-lbl">Eixo</span>
          <select
            className="ovs-inline-select"
            value={String(p.axis ?? 'horizontal')}
            onChange={(e) => updateNodeParam(node.id, 'axis', e.target.value, false)}
          >
            <option value="horizontal">Horizontal (A/D · Joystick X)</option>
            <option value="vertical">Vertical (W/S · Joystick Y)</option>
            <option value="vertical_y">Subir / Descer (Eixo Y)</option>
            <option value="axis_z">Profundidade (Eixo Z)</option>
          </select>
        </div>,
      );
    } else if (node.type === 'event_custom' || node.type === 'func_trigger_event') {
      rows.push(
        <div className="ovs-inline-row" key="ev">
          <span className="ovs-inline-lbl">Evento</span>
          <input
            className="ovs-inline-input"
            value={String(p.eventName ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'eventName', e.target.value)}
          />
        </div>,
      );
    } else if (node.type === 'pure_math') {
      rows.push(
        <div className="ovs-inline-row" key="op">
          <span className="ovs-inline-lbl">Operação</span>
          <select
            className="ovs-inline-select"
            value={String(p.op ?? 'add')}
            onChange={(e) => updateNodeParam(node.id, 'op', e.target.value, false)}
          >
            {MATH_OPS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>,
      );
    } else if (node.type === 'pure_compare') {
      rows.push(
        <div className="ovs-inline-row" key="cmp">
          <span className="ovs-inline-lbl">Operador</span>
          <select
            className="ovs-inline-select"
            value={String(p.op ?? '>')}
            onChange={(e) => updateNodeParam(node.id, 'op', e.target.value, false)}
          >
            {CMP_OPS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>,
      );
    } else if (node.type === 'pure_logic') {
      rows.push(
        <div className="ovs-inline-row" key="logic">
          <span className="ovs-inline-lbl">Lógica</span>
          <select
            className="ovs-inline-select"
            value={String(p.op ?? 'and')}
            onChange={(e) => updateNodeParam(node.id, 'op', e.target.value, false)}
          >
            {LOGIC_OPS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>,
      );
    } else if (node.type === 'const_number') {
      rows.push(
        <div className="ovs-inline-row" key="num">
          <span className="ovs-inline-lbl">Valor</span>
          <input
            type="number"
            step="0.1"
            className="ovs-inline-input"
            value={Number(p.value ?? 0)}
            onChange={(e) => updateNodeParam(node.id, 'value', Number(e.target.value))}
          />
        </div>,
      );
    } else if (node.type === 'const_boolean') {
      rows.push(
        <div className="ovs-inline-row" key="bool">
          <span className="ovs-inline-lbl">Valor</span>
          <button
            type="button"
            className={`ovs-toggle${p.value ? ' on' : ''}`}
            onClick={() => updateNodeParam(node.id, 'value', !p.value, false)}
          />
          <span className="mono" style={{ fontSize: 10, color: p.value ? 'var(--ok)' : 'var(--danger)' }}>
            {p.value ? 'true' : 'false'}
          </span>
        </div>,
      );
    } else if (node.type === 'const_string' || node.type === 'fn_print_string') {
      const k = node.type === 'const_string' ? 'value' : 'message';
      rows.push(
        <div className="ovs-inline-row" key={k}>
          <span className="ovs-inline-lbl">Texto</span>
          <input
            className="ovs-inline-input"
            value={String(p[k] ?? '')}
            placeholder="Mensagem..."
            onChange={(e) => updateNodeParam(node.id, k, e.target.value)}
          />
        </div>,
      );
    } else if (node.type === 'const_vec3') {
      rows.push(
        <div className="ovs-inline-vec3" key="v3">
          {(['x', 'y', 'z'] as const).map((ax) => (
            <input
              key={ax}
              type="number"
              step="0.1"
              className="ovs-inline-input"
              title={ax.toUpperCase()}
              value={Number(p[ax] ?? 0)}
              onChange={(e) => updateNodeParam(node.id, ax, Number(e.target.value))}
            />
          ))}
        </div>,
      );
    } else if (node.type === 'pure_get_object') {
      rows.push(
        <div className="ovs-inline-row" key="obj">
          <span className="ovs-inline-lbl">Objeto</span>
          <select
            className="ovs-inline-select"
            value={String(p.objectId ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'objectId', e.target.value, false)}
          >
            <option value="">— Selecionar —</option>
            {renderObjectOptions()}
          </select>
        </div>,
      );
    } else if (node.type === 'fn_set_active_camera' || node.type === 'fn_set_camera_fov' || node.type === 'fn_camera_look_at') {
      rows.push(
        <div className="ovs-inline-row" key="cam">
          <span className="ovs-inline-lbl">Câmera</span>
          <select
            className="ovs-inline-select"
            value={String(p.cameraId ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'cameraId', e.target.value, false)}
          >
            <option value="">(Ativa)</option>
            {renderObjectOptions('camera')}
          </select>
        </div>,
      );
    } else if (node.type === 'fn_play_animation' || node.type === 'fn_set_animation_frame') {
      rows.push(
        <div className="ovs-inline-row" key="act">
          <span className="ovs-inline-lbl">Animação</span>
          <select
            className="ovs-inline-select"
            value={String(p.actionId ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'actionId', e.target.value, false)}
          >
            <option value="">— Selecionar —</option>
            {project.actions.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>,
      );
    } else if (node.type === 'fn_play_sound' || node.type === 'fn_stop_sound') {
      rows.push(
        <div className="ovs-inline-row" key="clip">
          <span className="ovs-inline-lbl">Áudio</span>
          <select
            className="ovs-inline-select"
            value={String(p.clipId ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'clipId', e.target.value, false)}
          >
            <option value="">— Selecionar —</option>
            {(project.audioClips ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>,
      );
    } else if (node.type === 'fn_set_material_color' || node.type === 'fn_set_light' || node.type === 'fn_vfx_particles' || node.type === 'fn_set_fog') {
      rows.push(
        <div className="ovs-inline-row" key="col">
          <span className="ovs-inline-lbl">Cor</span>
          <ColorWheelPicker
            variant="swatch"
            size="sm"
            label="Cor"
            value={String(p.color ?? '#35d6c8')}
            onChange={(hex) => updateNodeParam(node.id, 'color', hex)}
          />
          <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>{String(p.color ?? '#35d6c8').toUpperCase()}</span>
        </div>,
      );
    } else if (node.type === 'fn_set_post_fx') {
      rows.push(
        <div className="ovs-inline-row" key="tm">
          <span className="ovs-inline-lbl">Tone Map</span>
          <select
            className="ovs-inline-select"
            value={String(p.toneMapping ?? 'agx')}
            onChange={(e) => updateNodeParam(node.id, 'toneMapping', e.target.value, false)}
          >
            <option value="agx">AgX Cinematográfico</option>
            <option value="aces">ACES Filmic</option>
            <option value="reinhard">Reinhard</option>
            <option value="linear">Linear</option>
          </select>
        </div>,
      );
    }

    if (rows.length === 0) return null;
    return (
      <div className="ovs-node-inline" onPointerDown={(e) => e.stopPropagation()}>
        {rows}
      </div>
    );
  };

  const renderInspectorFields = (node: BlueprintNode) => {
    const def = BLUEPRINT_NODE_DEFS[node.type];
    if (!def || !activeGraph) return null;
    const p = node.params ?? {};
    const fields: React.ReactNode[] = [];

    const hasTarget = Object.prototype.hasOwnProperty.call(def.defaults, 'targetId');
    if (hasTarget) {
      const filterKind = node.type === 'fn_set_light'
        ? 'light'
        : node.type === 'fn_vfx_particles'
          ? 'particles'
          : (
              node.type === 'event_ui_button' ||
              node.type === 'fn_set_ui_text' ||
              node.type === 'fn_set_ui_value' ||
              node.type === 'fn_set_ui_visible' ||
              node.type === 'pure_get_ui_value' ||
              node.type === 'pure_get_ui_text'
            )
            ? 'ui2d'
            : undefined;
      fields.push(
        <div className="ovs-field" key="targetId">
          <span className="ovs-field-lbl">Objeto Alvo</span>
          <select
            className="ovs-select"
            value={String(p.targetId ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'targetId', e.target.value, false)}
          >
            <option value="">(Usar alvo do Blueprint)</option>
            {renderObjectOptions(filterKind)}
          </select>
        </div>,
      );
    }

    if (node.type === 'var_get' || node.type === 'var_set') {
      fields.push(
        <div className="ovs-field" key="varId">
          <span className="ovs-field-lbl">Variável</span>
          <select
            className="ovs-select"
            value={String(p.varId ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'varId', e.target.value, false)}
          >
            <option value="">— Selecionar —</option>
            {activeGraph.variables.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.type})</option>)}
          </select>
        </div>,
      );
    }

    if (node.type === 'func_entry' || node.type === 'func_call') {
      fields.push(
        <div className="ovs-field" key="funcId">
          <span className="ovs-field-lbl">Função</span>
          <select
            className="ovs-select"
            value={String(p.funcId ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'funcId', e.target.value, false)}
          >
            <option value="">— Selecionar —</option>
            {activeGraph.functions.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </div>,
      );
    }

    if (node.type === 'pure_find_object') {
      fields.push(
        <div className="ovs-field" key="findMode">
          <span className="ovs-field-lbl">Buscar por</span>
          <select
            className="ovs-select"
            value={String(p.findMode ?? 'name')}
            onChange={(e) => updateNodeParam(node.id, 'findMode', e.target.value, false)}
          >
            <option value="name">Nome do Objeto</option>
            <option value="tag">Tag</option>
          </select>
        </div>,
        <div className="ovs-field" key="query">
          <span className="ovs-field-lbl">Consulta</span>
          <input
            className="ovs-input"
            value={String(p.query ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'query', e.target.value)}
          />
        </div>,
      );
    }

    if (node.type === 'fn_set_expression') {
      fields.push(
        <div className="ovs-field" key="expression">
          <span className="ovs-field-lbl">Expressão</span>
          <select
            className="ovs-select"
            value={String(p.expression ?? 'smile')}
            onChange={(e) => updateNodeParam(node.id, 'expression', e.target.value, false)}
          >
            {EXPRESSIONS.map((ex) => <option key={ex.value} value={ex.value}>{ex.label}</option>)}
          </select>
        </div>,
      );
    }

    if (node.type === 'fn_set_ai_state') {
      fields.push(
        <div className="ovs-field" key="state">
          <span className="ovs-field-lbl">Estado IA</span>
          <select
            className="ovs-select"
            value={String(p.state ?? 'chase')}
            onChange={(e) => updateNodeParam(node.id, 'state', e.target.value, false)}
          >
            {AI_STATES.map((st) => <option key={st} value={st}>{st}</option>)}
          </select>
        </div>,
      );
    }

    if (node.type === 'fn_spawn_object') {
      fields.push(
        <div className="ovs-field" key="templateId">
          <span className="ovs-field-lbl">Objeto Molde</span>
          <select
            className="ovs-select"
            value={String(p.templateId ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'templateId', e.target.value, false)}
          >
            <option value="">(Alvo do Blueprint)</option>
            {renderObjectOptions()}
          </select>
        </div>,
      );
    }

    if (node.type === 'fn_set_ai_target') {
      fields.push(
        <div className="ovs-field" key="chaseTargetId">
          <span className="ovs-field-lbl">Alvo da Perseguição</span>
          <select
            className="ovs-select"
            value={String(p.chaseTargetId ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'chaseTargetId', e.target.value, false)}
          >
            <option value="">— Nenhum —</option>
            {renderObjectOptions()}
          </select>
        </div>,
      );
    }

    if (Object.prototype.hasOwnProperty.call(def.defaults, 'otherId')) {
      fields.push(
        <div className="ovs-field" key="otherId">
          <span className="ovs-field-lbl">Outro Objeto (Opcional)</span>
          <select
            className="ovs-select"
            value={String(p.otherId ?? '')}
            onChange={(e) => updateNodeParam(node.id, 'otherId', e.target.value, false)}
          >
            <option value="">(Qualquer colisor)</option>
            {renderObjectOptions()}
          </select>
        </div>,
      );
    }

    if (Object.prototype.hasOwnProperty.call(def.defaults, 'useDeltaTime')) {
      fields.push(
        <div className="ovs-field-row" key="useDeltaTime">
          <span className="ovs-field-lbl">Usar Delta Time</span>
          <button
            type="button"
            className={`ovs-toggle${p.useDeltaTime !== false ? ' on' : ''}`}
            onClick={() => updateNodeParam(node.id, 'useDeltaTime', p.useDeltaTime === false, false)}
          />
        </div>,
      );
    }

    // Generic pin defaults for unconnected editable inputs
    const handledKeys = new Set([
      'targetId', 'otherId', 'varId', 'funcId', 'query', 'findMode', 'expression', 'state',
      'templateId', 'chaseTargetId', 'useDeltaTime', 'objectId', 'cameraId', 'actionId', 'clipId',
      'key', 'axis', 'eventName', 'op', 'x', 'y', 'z',
    ]);

    for (const [k, defVal] of Object.entries(def.defaults)) {
      if (handledKeys.has(k)) continue;
      if (typeof defVal === 'boolean') {
        fields.push(
          <div className="ovs-field-row" key={k}>
            <span className="ovs-field-lbl">{k}</span>
            <button
              type="button"
              className={`ovs-toggle${Boolean(p[k]) ? ' on' : ''}`}
              onClick={() => updateNodeParam(node.id, k, !p[k], false)}
            />
          </div>,
        );
      } else if (typeof defVal === 'number') {
        fields.push(
          <div className="ovs-field" key={k}>
            <span className="ovs-field-lbl">{k}</span>
            <input
              type="number"
              step="0.1"
              className="ovs-input"
              value={Number(p[k] ?? defVal)}
              onChange={(e) => updateNodeParam(node.id, k, Number(e.target.value))}
            />
          </div>,
        );
      } else if (typeof defVal === 'string' && defVal.startsWith('#')) {
        fields.push(
          <div className="ovs-field" key={k}>
            <span className="ovs-field-lbl">{k}</span>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <ColorWheelPicker
                variant="swatch"
                label={k}
                value={String(p[k] ?? defVal)}
                onChange={(hex) => updateNodeParam(node.id, k, hex)}
              />
              <input
                className="ovs-input"
                value={String(p[k] ?? defVal)}
                onChange={(e) => updateNodeParam(node.id, k, e.target.value)}
              />
            </div>
          </div>,
        );
      } else if (typeof defVal === 'string') {
        fields.push(
          <div className="ovs-field" key={k}>
            <span className="ovs-field-lbl">{k}</span>
            <input
              className="ovs-input"
              value={String(p[k] ?? defVal)}
              onChange={(e) => updateNodeParam(node.id, k, e.target.value)}
            />
          </div>,
        );
      } else if (Array.isArray(defVal) && defVal.length === 3) {
        const vec = toVec3(p[k], defVal as Vec3);
        const colors = ['#f87171', '#4ade80', '#60a5fa'];
        fields.push(
          <div className="ovs-field" key={k}>
            <span className="ovs-field-lbl">{k}</span>
            <div className="ovs-vec3-grid">
              {(['X', 'Y', 'Z'] as const).map((lbl, idx) => (
                <div className="ovs-vec3-cell" key={lbl}>
                  <span style={{ color: colors[idx] }}>{lbl}</span>
                  <input
                    type="number"
                    step="0.1"
                    value={vec[idx]}
                    onChange={(e) => {
                      const next: Vec3 = [...vec];
                      next[idx] = Number(e.target.value) || 0;
                      updateNodeParam(node.id, k, next);
                    }}
                  />
                </div>
              ))}
            </div>
          </div>,
        );
      }
    }

    return fields;
  };

  return (
    <div className="ovs-root" role="dialog" aria-label="Blueprint">
      {/* ── Focused 3-Pane Workspace (No Bloated Top Bar, Blueprint Only) ── */}
      <div className="ovs-body">
        {/* 1. Left Essential Panel: Blueprint */}
        {leftOpen && (
          <aside className="ovs-sidebar">
            <div className="ovs-sidebar-head">
              <button type="button" className="ovs-btn ghost sm" onClick={closeWorkspace} title="Voltar ao estúdio">
                <PrismIcons.ArrowLeft size={13} /> Estúdio
              </button>
              <span className="ovs-sidebar-title">Blueprint</span>
              <button
                type="button"
                className="ovs-btn icon ghost sm"
                onClick={() => setLeftOpen(false)}
                title="Recolher painel"
              >
                <PrismIcons.PanelLeft size={13} />
              </button>
            </div>

            <div className="ovs-side-scroll">
              <div className="ovs-section">
                <div className="ovs-section-head">
                  <span>Blueprints ({allBlueprintOptions.length})</span>
                  <button
                    type="button"
                    className="ovs-btn xs primary"
                    title="Criar novo Blueprint vazio"
                    onClick={() => addProjectBlueprint('Blueprint')}
                  >
                    <PrismIcons.Plus size={11} /> Novo
                  </button>
                </div>

                {allBlueprintOptions.map((item) => {
                  const isAct = target && (
                    (item.kind === 'project' && target.kind === 'project' && target.blueprintId === item.id) ||
                    (item.kind === 'object' && target.kind === 'object' && target.objectId === item.id)
                  );
                  return (
                    <div
                      key={item.key}
                      className={`ovs-list-row${isAct ? ' active' : ''}`}
                      onClick={() => openBlueprintEditor(
                        item.kind === 'project'
                          ? { kind: 'project', blueprintId: item.id }
                          : { kind: 'object', objectId: item.id },
                      )}
                    >
                      <PrismIcons.NodesRight
                        size={12}
                        style={{ color: item.enabled ? 'var(--accent-2)' : 'var(--dim)', flex: 'none' }}
                      />
                      <span className="ovs-row-name">{item.label}</span>
                      <span className="ovs-row-tag">{item.kind === 'project' ? 'Global' : 'Obj'}</span>
                    </div>
                  );
                })}
                {allBlueprintOptions.length === 0 && (
                  <div className="ovs-muted-note">Nenhum Blueprint criado.</div>
                )}
              </div>

              {activeGraph && (
                <>
                  <div className="ovs-section">
                    <div className="ovs-field-row">
                      <span className="ovs-field-lbl">Ativo em execução</span>
                      <button
                        type="button"
                        className={`ovs-toggle${activeGraph.enabled ? ' on' : ''}`}
                        title={activeGraph.enabled ? 'Blueprint ativo' : 'Blueprint desativado'}
                        onClick={() => mutateGraph((bp) => { bp.enabled = !bp.enabled; }, false)}
                      />
                    </div>
                  </div>

                  <div className="ovs-section">
                    <div className="ovs-section-head">
                      <span>Variáveis ({activeGraph.variables.length})</span>
                    </div>
                    <div className="ovs-inline-create">
                      <input
                        className="ovs-input"
                        style={{ height: 26 }}
                        placeholder="Nome…"
                        value={newVarName}
                        onChange={(e) => setNewVarName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') addVariable(); }}
                      />
                      <select
                        className="ovs-select"
                        style={{ width: 80, height: 26 }}
                        value={newVarType}
                        onChange={(e) => setNewVarType(e.target.value as BlueprintVariableType)}
                      >
                        {VAR_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                      <button type="button" className="ovs-btn icon sm primary" onClick={addVariable} title="Adicionar variável">
                        <PrismIcons.Plus size={12} />
                      </button>
                    </div>
                    {activeGraph.variables.map((v) => {
                      const liveVal = playStatus !== 'stopped' ? debugSnap.variables[v.name] : undefined;
                      return (
                        <div className="ovs-var-row" key={v.id}>
                          <div className="ovs-var-top">
                            <span className="ovs-var-dot" style={{ background: PIN_TYPE_COLORS[v.type] }} />
                            <span className="ovs-row-name" style={{ fontSize: 11.5 }}>{v.name}</span>
                            {liveVal !== undefined && (
                              <span className="ovs-watch-val">{formatWatch(liveVal)}</span>
                            )}
                            <button
                              type="button"
                              className="ovs-btn xs ghost"
                              onClick={() => mutateGraph((bp) => {
                                bp.variables = bp.variables.filter((x) => x.id !== v.id);
                              }, false)}
                              title="Excluir variável"
                            >
                              <PrismIcons.Trash size={11} />
                            </button>
                          </div>
                          <div className="ovs-var-controls">
                            <button
                              type="button"
                              className="ovs-btn xs"
                              style={{ flex: 1 }}
                              onClick={() => centerSpawn('var_get', { varId: v.id })}
                            >
                              Ler (Get)
                            </button>
                            <button
                              type="button"
                              className="ovs-btn xs"
                              style={{ flex: 1 }}
                              onClick={() => centerSpawn('var_set', { varId: v.id })}
                            >
                              Definir (Set)
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="ovs-section">
                    <div className="ovs-section-head">
                      <span>Funções ({activeGraph.functions.length})</span>
                    </div>
                    <div className="ovs-inline-create">
                      <input
                        className="ovs-input"
                        style={{ height: 26 }}
                        placeholder="Nome da função…"
                        value={newFuncName}
                        onChange={(e) => setNewFuncName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') addFunction(); }}
                      />
                      <button type="button" className="ovs-btn icon sm primary" onClick={addFunction} title="Adicionar função">
                        <PrismIcons.Plus size={12} />
                      </button>
                    </div>
                    {activeGraph.functions.map((fn) => (
                      <div className="ovs-var-row" key={fn.id}>
                        <div className="ovs-var-top">
                          <span className="ovs-row-name" style={{ fontSize: 11.5 }}>{fn.name}</span>
                          <button
                            type="button"
                            className="ovs-btn xs ghost"
                            onClick={() => mutateGraph((bp) => {
                              bp.functions = bp.functions.filter((x) => x.id !== fn.id);
                            }, false)}
                            title="Excluir função"
                          >
                            <PrismIcons.Trash size={11} />
                          </button>
                        </div>
                        <div className="ovs-var-controls">
                          <button
                            type="button"
                            className="ovs-btn xs"
                            style={{ flex: 1 }}
                            onClick={() => centerSpawn('func_entry', { funcId: fn.id })}
                          >
                            Entrada
                          </button>
                          <button
                            type="button"
                            className="ovs-btn xs"
                            style={{ flex: 1 }}
                            onClick={() => centerSpawn('func_call', { funcId: fn.id })}
                          >
                            Chamar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="ovs-sidebar-foot">
              <div className="ovs-foot-row">
                {playStatus !== 'playing' ? (
                  <button type="button" className="ovs-btn play sm" style={{ flex: 1 }} onClick={startPlay} title="Executar na Engine">
                    <PrismIcons.Play size={12} /> Executar
                  </button>
                ) : (
                  <button type="button" className="ovs-btn active sm" style={{ flex: 1 }} onClick={pausePlay} title="Pausar execução">
                    <PrismIcons.Pause size={12} /> Pausar
                  </button>
                )}
                {playStatus !== 'stopped' && (
                  <button type="button" className="ovs-btn danger icon sm" onClick={stopPlay} title="Parar execução">
                    <PrismIcons.Square size={11} />
                  </button>
                )}
              </div>
              <div className="ovs-foot-row">
                <button
                  type="button"
                  className="ovs-btn sm"
                  style={{ flex: 1 }}
                  disabled={saving}
                  onClick={() => void handleSave()}
                  title={showKbd ? 'Salvar projeto e Blueprints (Ctrl+S)' : 'Salvar projeto e Blueprints'}
                >
                  {dirty && <span className="ovs-save-dot" />}
                  <PrismIcons.Save size={12} /> {saving ? 'Salvando…' : 'Salvar'}
                </button>
                <button type="button" className="ovs-btn icon sm ghost" disabled={!canUndo} onClick={undo} title={showKbd ? 'Desfazer (Ctrl+Z)' : 'Desfazer'}>
                  <PrismIcons.Undo size={13} />
                </button>
                <button type="button" className="ovs-btn icon sm ghost" disabled={!canRedo} onClick={redo} title={showKbd ? 'Refazer (Ctrl+Y)' : 'Refazer'}>
                  <PrismIcons.Redo size={13} />
                </button>
              </div>
            </div>
          </aside>
        )}

        {/* 2. Center Full-Space Graph Canvas */}
        <main
          ref={canvasRef}
          className={`ovs-canvas-wrap${isPanning ? ' is-panning' : ''}${pendingWire ? ' is-connecting' : ''}`}
          style={{
            backgroundSize: `${24 * zoom}px ${24 * zoom}px, ${120 * zoom}px ${120 * zoom}px, ${120 * zoom}px ${120 * zoom}px`,
            backgroundPosition: `${pan.x}px ${pan.y}px`,
          }}
          onWheel={handleCanvasWheel}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onContextMenu={handleCanvasContextMenu}
          onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
          onDrop={handleDropOnCanvas}
        >
          {activeGraph ? (
            <>
              <div
                className="ovs-world"
                style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
              >
                {/* SVG Wire Layer */}
                <svg className="ovs-wires-svg" width="1" height="1">
                  {activeGraph.links.map((link) => {
                    const fromNode = activeGraph.nodes.find((n) => n.id === link.fromNodeId);
                    const toNode = activeGraph.nodes.find((n) => n.id === link.toNodeId);
                    if (!fromNode || !toNode) return null;
                    const p1 = computePinAnchor(activeGraph, fromNode, link.fromPin, 'out');
                    const p2 = computePinAnchor(activeGraph, toNode, link.toPin, 'in');
                    const pinType = resolvePinType(activeGraph, fromNode, link.fromPin, 'out');
                    const color = PIN_TYPE_COLORS[pinType];
                    const d = bezierPath(p1.x, p1.y, p2.x, p2.y);
                    const isSel = selectedLinkId === link.id;
                    const isHov = hoveredLinkId === link.id;
                    const isPulse = playStatus === 'playing' && debugSnap.recentLinkIds.includes(link.id);
                    return (
                      <g key={link.id}>
                        <path
                          d={d}
                          className={`ovs-wire-path${pinType === 'exec' ? ' is-exec' : ''}${isSel ? ' is-selected' : ''}${isHov ? ' is-hovered' : ''}${isPulse ? ' is-pulse' : ''}`}
                          style={{ stroke: isPulse ? 'var(--accent-2)' : color, color }}
                        />
                        <path
                          d={d}
                          className="ovs-wire-hit"
                          onPointerEnter={() => setHoveredLinkId(link.id)}
                          onPointerLeave={() => setHoveredLinkId((cur) => (cur === link.id ? null : cur))}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setSelectedLinkId(link.id);
                            setSelectedIds([]);
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            removeLink(link.id);
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            removeLink(link.id);
                          }}
                        />
                      </g>
                    );
                  })}

                  {pendingWire && (
                    <path
                      d={pendingWire.dir === 'out'
                        ? bezierPath(pendingWire.startX, pendingWire.startY, pendingWire.curX, pendingWire.curY)
                        : bezierPath(pendingWire.curX, pendingWire.curY, pendingWire.startX, pendingWire.startY)}
                      className="ovs-wire-path"
                      style={{ stroke: PIN_TYPE_COLORS[pendingWire.pinType], strokeDasharray: '6 4' }}
                    />
                  )}
                </svg>

                {/* Delete pill on selected wire */}
                {selectedLinkId && (() => {
                  const link = activeGraph.links.find((l) => l.id === selectedLinkId);
                  if (!link) return null;
                  const fn = activeGraph.nodes.find((n) => n.id === link.fromNodeId);
                  const tn = activeGraph.nodes.find((n) => n.id === link.toNodeId);
                  if (!fn || !tn) return null;
                  const p1 = computePinAnchor(activeGraph, fn, link.fromPin, 'out');
                  const p2 = computePinAnchor(activeGraph, tn, link.toPin, 'in');
                  return (
                    <button
                      type="button"
                      className="ovs-wire-del-btn"
                      style={{ left: (p1.x + p2.x) / 2, top: (p1.y + p2.y) / 2 }}
                      onClick={(e) => { e.stopPropagation(); removeLink(link.id); }}
                      title="Remover conexão"
                    >
                      <PrismIcons.Xmark size={10} />
                    </button>
                  );
                })()}

                {/* Nodes */}
                {activeGraph.nodes.map((node) => {
                  const def = BLUEPRINT_NODE_DEFS[node.type];
                  const meta = CATEGORY_META[def?.category ?? 'logic'];
                  const width = def?.width ?? 215;
                  const inputs = def?.inputs ?? [];
                  const outputs = def?.outputs ?? [];
                  const rowCount = Math.max(inputs.length, outputs.length);
                  const isSel = selectedIds.includes(node.id);
                  const isErr = errorNodeIds.has(node.id);
                  const isExec = playStatus === 'playing' && debugSnap.recentNodeIds.includes(node.id);

                  return (
                    <div
                      key={node.id}
                      className={`ovs-node${isSel ? ' is-selected' : ''}${isErr ? ' is-error' : ''}${isExec ? ' is-executing' : ''}`}
                      style={{ left: node.x, top: node.y, width }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (e.shiftKey) {
                          setSelectedIds((prev) =>
                            prev.includes(node.id) ? prev.filter((id) => id !== node.id) : [...prev, node.id],
                          );
                        } else if (!selectedIds.includes(node.id)) {
                          setSelectedIds([node.id]);
                        }
                        setSelectedLinkId(null);
                      }}
                    >
                      <div className="ovs-node-accent" style={{ background: meta.accent }} />
                      <div
                        className="ovs-node-head"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          const nextIds = e.shiftKey
                            ? (selectedIds.includes(node.id) ? selectedIds : [...selectedIds, node.id])
                            : (selectedIds.includes(node.id) ? selectedIds : [node.id]);
                          setSelectedIds(nextIds);
                          setSelectedLinkId(null);
                          const origins = new Map<string, { x: number; y: number }>();
                          for (const id of nextIds) {
                            const found = activeGraph.nodes.find((n) => n.id === id);
                            if (found) origins.set(id, { x: found.x, y: found.y });
                          }
                          dragNodeRef.current = {
                            ids: nextIds,
                            startMouseX: e.clientX,
                            startMouseY: e.clientY,
                            origins,
                          };
                        }}
                      >
                        <span className="ovs-node-title">{resolveNodeTitle(activeGraph, node)}</span>
                        {def?.pure && <span className="ovs-node-badge">puro</span>}
                      </div>

                      <div className="ovs-node-body">
                        {Array.from({ length: rowCount }).map((_, idx) => {
                          const inPin: BlueprintPinDef | undefined = inputs[idx];
                          const outPin: BlueprintPinDef | undefined = outputs[idx];
                          const inType = inPin ? resolvePinType(activeGraph, node, inPin.key, 'in') : null;
                          const outType = outPin ? resolvePinType(activeGraph, node, outPin.key, 'out') : null;
                          const inConnected = inPin
                            ? activeGraph.links.some((l) => l.toNodeId === node.id && l.toPin === inPin.key)
                            : false;
                          const outConnected = outPin
                            ? activeGraph.links.some((l) => l.fromNodeId === node.id && l.fromPin === outPin.key)
                            : false;

                          const inCompat = Boolean(
                            pendingWire &&
                            inPin &&
                            inType &&
                            pendingWire.dir === 'out' &&
                            pendingWire.nodeId !== node.id &&
                            arePinTypesCompatible(pendingWire.pinType, inType),
                          );
                          const inDim = Boolean(pendingWire && inPin && !inCompat && pendingWire.nodeId !== node.id);

                          const outCompat = Boolean(
                            pendingWire &&
                            outPin &&
                            outType &&
                            pendingWire.dir === 'in' &&
                            pendingWire.nodeId !== node.id &&
                            arePinTypesCompatible(outType, pendingWire.pinType),
                          );
                          const outDim = Boolean(pendingWire && outPin && !outCompat && pendingWire.nodeId !== node.id);

                          return (
                            <div className="ovs-pin-row" key={idx}>
                              {inPin && inType && (
                                <>
                                  <span
                                    className={`ovs-socket in${inCompat ? ' is-compat' : ''}${inDim ? ' is-dim' : ''}`}
                                    data-ovs-socket="1"
                                    data-node-id={node.id}
                                    data-pin-key={inPin.key}
                                    data-dir="in"
                                    style={{ color: PIN_TYPE_COLORS[inType] }}
                                    title={showKbd && showMouse ? `${inPin.label} (${PIN_TYPE_LABELS[inType]}) — Alt+clique desconecta` : `${inPin.label} (${PIN_TYPE_LABELS[inType]})`}
                                    onPointerDown={(e) => {
                                      e.stopPropagation();
                                      if (e.altKey) {
                                        disconnectPin(node.id, inPin.key, 'in');
                                        return;
                                      }
                                      const anchor = computePinAnchor(activeGraph, node, inPin.key, 'in');
                                      setPendingWire({
                                        nodeId: node.id,
                                        pinKey: inPin.key,
                                        dir: 'in',
                                        pinType: inType,
                                        startX: anchor.x,
                                        startY: anchor.y,
                                        curX: anchor.x,
                                        curY: anchor.y,
                                      });
                                    }}
                                  >
                                    <span className={`ovs-socket-dot${inType === 'exec' ? ' exec' : inConnected ? ' filled' : ''}`} />
                                  </span>
                                  <span className={`ovs-pin-label${inType === 'exec' ? ' is-exec' : ''}`}>
                                    {inPin.label}
                                  </span>
                                </>
                              )}

                              {outPin && outType && (
                                <div className="ovs-pin-side out">
                                  <span className={`ovs-pin-label${outType === 'exec' ? ' is-exec' : ''}`}>
                                    {outPin.label}
                                  </span>
                                  <span
                                    className={`ovs-socket out${outCompat ? ' is-compat' : ''}${outDim ? ' is-dim' : ''}`}
                                    data-ovs-socket="1"
                                    data-node-id={node.id}
                                    data-pin-key={outPin.key}
                                    data-dir="out"
                                    style={{ color: PIN_TYPE_COLORS[outType] }}
                                    title={showKbd && showMouse ? `${outPin.label} (${PIN_TYPE_LABELS[outType]}) — Alt+clique desconecta` : `${outPin.label} (${PIN_TYPE_LABELS[outType]})`}
                                    onPointerDown={(e) => {
                                      e.stopPropagation();
                                      if (e.altKey) {
                                        disconnectPin(node.id, outPin.key, 'out');
                                        return;
                                      }
                                      const anchor = computePinAnchor(activeGraph, node, outPin.key, 'out');
                                      setPendingWire({
                                        nodeId: node.id,
                                        pinKey: outPin.key,
                                        dir: 'out',
                                        pinType: outType,
                                        startX: anchor.x,
                                        startY: anchor.y,
                                        curX: anchor.x,
                                        curY: anchor.y,
                                      });
                                    }}
                                  >
                                    <span className={`ovs-socket-dot${outType === 'exec' ? ' exec' : outConnected ? ' filled' : ''}`} />
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {renderInlineControls(node)}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Marquee Box */}
              {marquee && (
                <div
                  className="ovs-marquee"
                  style={{
                    left: Math.min(marquee.x1, marquee.x2),
                    top: Math.min(marquee.y1, marquee.y2),
                    width: Math.abs(marquee.x2 - marquee.x1),
                    height: Math.abs(marquee.y2 - marquee.y1),
                  }}
                />
              )}

              {/* Empty Graph Hint — STRICTLY zero pre-created blocks */}
              {activeGraph.nodes.length === 0 && (
                <div className="ovs-empty-hint">
                  <div className="ovs-empty-card">
                    <PrismIcons.NodesRight size={24} style={{ color: 'var(--accent-2)' }} />
                    <div className="ovs-empty-title">Gráfico vazio</div>
                    <div className="ovs-empty-desc">
                      {showMouse && showKbd ? (
                        <>Clique com o botão direito ou pressione <strong>Shift+A</strong> para adicionar nós.</>
                      ) : showMouse ? (
                        <>Clique com o botão direito para adicionar nós.</>
                      ) : (
                        <>Segure no painel ou toque em <strong>+ Nó</strong> para adicionar nós.</>
                      )}
                    </div>
                    <button
                      type="button"
                      className="ovs-btn primary sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = canvasRef.current?.getBoundingClientRect();
                        const cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
                        const cy = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
                        const w = screenToWorld(cx, cy);
                        setPaletteQuery('');
                        setPalette({ screenX: cx, screenY: cy, worldX: w.x, worldY: w.y });
                      }}
                    >
                      <PrismIcons.Plus size={13} /> Adicionar Nó
                    </button>
                  </div>
                </div>
              )}

              {/* Canvas Floating Essential Controls */}
              <div className="ovs-canvas-hud" onPointerDown={(e) => e.stopPropagation()}>
                {!leftOpen && (
                  <>
                    <button
                      type="button"
                      className="ovs-btn icon xs ghost"
                      onClick={() => setLeftOpen(true)}
                      title="Abrir painel Blueprint"
                    >
                      <PrismIcons.PanelLeft size={13} />
                    </button>
                    <span className="ovs-hud-sep" />
                  </>
                )}
                <button
                  type="button"
                  className="ovs-btn primary xs"
                  onClick={() => {
                    const rect = canvasRef.current?.getBoundingClientRect();
                    const cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
                    const cy = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
                    const w = screenToWorld(cx, cy);
                    setPaletteQuery('');
                    setPalette({ screenX: cx, screenY: cy, worldX: w.x, worldY: w.y });
                  }}
                  title={showKbd ? 'Adicionar nó (Shift+A)' : 'Adicionar nó'}
                >
                  <PrismIcons.Plus size={12} /> Nó
                </button>
                <span className="ovs-hud-sep" />
                <button
                  type="button"
                  className="ovs-btn icon xs ghost"
                  onClick={() => setZoom((z) => Math.max(0.25, z / 1.15))}
                  title="Diminuir zoom"
                >
                  <PrismIcons.ZoomOut size={13} />
                </button>
                <span className="ovs-zoom-readout">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  className="ovs-btn icon xs ghost"
                  onClick={() => setZoom((z) => Math.min(2, z * 1.15))}
                  title="Aumentar zoom"
                >
                  <PrismIcons.ZoomIn size={13} />
                </button>
                <button
                  type="button"
                  className="ovs-btn icon xs ghost"
                  onClick={fitView}
                  title={showKbd ? 'Enquadrar gráfico (F)' : 'Enquadrar gráfico'}
                >
                  <PrismIcons.Maximize size={13} />
                </button>
                {!rightOpen && (
                  <>
                    <span className="ovs-hud-sep" />
                    <button
                      type="button"
                      className="ovs-btn icon xs ghost"
                      onClick={() => setRightOpen(true)}
                      title="Abrir inspetor e console"
                    >
                      <PrismIcons.PanelRight size={13} />
                    </button>
                  </>
                )}
              </div>
            </>
          ) : (
            <div className="ovs-empty-hint">
              <div className="ovs-empty-card">
                <PrismIcons.NodesRight size={26} style={{ color: 'var(--accent-2)' }} />
                <div className="ovs-empty-title">Nenhum Blueprint selecionado</div>
                <div className="ovs-empty-desc">
                  Crie um Blueprint global vazio ou vincule diretamente a um objeto da cena.
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button type="button" className="ovs-btn primary" onClick={() => addProjectBlueprint('Blueprint')}>
                    <PrismIcons.Plus size={13} /> Criar Blueprint
                  </button>
                  {project.objects[0] && (
                    <button
                      type="button"
                      className="ovs-btn"
                      onClick={() => attachBlueprintToObject(project.objects[0].id)}
                    >
                      Vincular a {project.objects[0].name}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </main>

        {/* 3. Right Essential Panel: Contextual Inspector & Console */}
        {rightOpen && (
          <aside className="ovs-sidebar right">
            <div className="ovs-tabs">
              <button
                type="button"
                className={`ovs-tab${rightTab === 'inspector' ? ' active' : ''}`}
                onClick={() => setRightTab('inspector')}
              >
                Inspetor
              </button>
              <button
                type="button"
                className={`ovs-tab${rightTab === 'console' ? ' active' : ''}`}
                onClick={() => setRightTab('console')}
              >
                Console
                {compileResult && compileResult.errorCount > 0 && (
                  <span className="ovs-tab-badge">{compileResult.errorCount}</span>
                )}
              </button>
              <button
                type="button"
                className="ovs-btn icon ghost xs"
                style={{ marginRight: 6, alignSelf: 'center', flex: 'none' }}
                onClick={() => setRightOpen(false)}
                title="Recolher inspetor"
              >
                <PrismIcons.PanelRight size={13} />
              </button>
            </div>

            {rightTab === 'inspector' ? (
              <div className="ovs-side-scroll">
                {selectedNode && activeGraph ? (
                  <>
                    <div className="ovs-section">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          className="ovs-cat-dot"
                          style={{ background: CATEGORY_META[BLUEPRINT_NODE_DEFS[selectedNode.type]?.category ?? 'logic'].accent }}
                        />
                        <strong style={{ fontSize: 12.5 }}>{resolveNodeTitle(activeGraph, selectedNode)}</strong>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--muted)', lineHeight: 1.45 }}>
                        {BLUEPRINT_NODE_DEFS[selectedNode.type]?.description}
                      </div>
                      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                        <button type="button" className="ovs-btn sm" style={{ flex: 1 }} onClick={duplicateSelection}>
                          <PrismIcons.Copy size={12} /> Duplicar
                        </button>
                        <button type="button" className="ovs-btn sm danger" style={{ flex: 1 }} onClick={deleteSelection}>
                          <PrismIcons.Trash size={12} /> Excluir
                        </button>
                      </div>
                    </div>

                    <div className="ovs-section">
                      <div className="ovs-section-head">Propriedades</div>
                      {renderInspectorFields(selectedNode)}
                    </div>

                    <div className="ovs-section">
                      <div className="ovs-section-head">Conexões</div>
                      {activeGraph.links
                        .filter((l) => l.fromNodeId === selectedNode.id || l.toNodeId === selectedNode.id)
                        .map((l) => {
                          const isOut = l.fromNodeId === selectedNode.id;
                          const other = activeGraph.nodes.find((n) => n.id === (isOut ? l.toNodeId : l.fromNodeId));
                          return (
                            <div className="ovs-conn-item" key={l.id}>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {isOut ? `${l.fromPin} → ${other ? resolveNodeTitle(activeGraph, other) : '?'}` : `${other ? resolveNodeTitle(activeGraph, other) : '?'} → ${l.toPin}`}
                              </span>
                              <button type="button" className="ovs-btn xs ghost" onClick={() => removeLink(l.id)} title="Desconectar">
                                <PrismIcons.LinkSlash size={11} />
                              </button>
                            </div>
                          );
                        })}
                      {!activeGraph.links.some((l) => l.fromNodeId === selectedNode.id || l.toNodeId === selectedNode.id) && (
                        <div className="ovs-muted-note">Sem conexões.</div>
                      )}
                    </div>
                  </>
                ) : activeGraph ? (
                  <>
                    <div className="ovs-section">
                      <div className="ovs-section-head">Configurações do Blueprint</div>
                      <div className="ovs-field">
                        <span className="ovs-field-lbl">Nome</span>
                        <input
                          className="ovs-input"
                          value={activeGraph.name}
                          onChange={(e) => mutateGraph((bp) => { bp.name = e.target.value; })}
                        />
                      </div>
                      <div className="ovs-field-row">
                        <span className="ovs-field-lbl">Ativo em Execução</span>
                        <button
                          type="button"
                          className={`ovs-toggle${activeGraph.enabled ? ' on' : ''}`}
                          onClick={() => mutateGraph((bp) => { bp.enabled = !bp.enabled; }, false)}
                        />
                      </div>
                      <div className="ovs-field">
                        <span className="ovs-field-lbl">
                          {ownerObjectName ? `Vinculado a: ${ownerObjectName}` : 'Objeto Alvo Padrão'}
                        </span>
                        <select
                          className="ovs-select"
                          value={activeGraph.targetObjectId ?? ''}
                          onChange={(e) => mutateGraph((bp) => { bp.targetObjectId = e.target.value || null; }, false)}
                        >
                          <option value="">(Nenhum)</option>
                          {renderObjectOptions()}
                        </select>
                      </div>
                      <button
                        type="button"
                        className="ovs-btn sm danger"
                        style={{ marginTop: 4 }}
                        onClick={() => {
                          if (target?.kind === 'project') deleteProjectBlueprint(target.blueprintId);
                          else if (target?.kind === 'object') removeObjectBlueprint(target.objectId);
                        }}
                      >
                        <PrismIcons.Trash size={12} /> Excluir Blueprint
                      </button>
                    </div>

                    {selectedIds.length > 1 && (
                      <div className="ovs-section">
                        <div className="ovs-section-head">Seleção Múltipla ({selectedIds.length})</div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="ovs-btn sm" style={{ flex: 1 }} onClick={duplicateSelection}>
                            <PrismIcons.Copy size={12} /> Duplicar
                          </button>
                          <button type="button" className="ovs-btn sm danger" style={{ flex: 1 }} onClick={deleteSelection}>
                            <PrismIcons.Trash size={12} /> Excluir
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="ovs-muted-note" style={{ padding: 8 }}>
                    Selecione ou crie um Blueprint para inspecionar suas propriedades.
                  </div>
                )}
              </div>
            ) : (
              <div className="ovs-side-scroll">
                <div className="ovs-section">
                  <div className="ovs-section-head">Diagnósticos</div>
                  {compileResult?.diagnostics.map((d, i) => (
                    <button
                      key={i}
                      type="button"
                      className="ovs-diag-item"
                      onClick={() => d.nodeId && focusNode(d.nodeId)}
                    >
                      {d.severity === 'error' ? (
                        <PrismIcons.CircleXmark size={13} style={{ color: 'var(--danger)', flex: 'none', marginTop: 1 }} />
                      ) : d.severity === 'warning' ? (
                        <PrismIcons.Warning size={13} style={{ color: 'var(--warn)', flex: 'none', marginTop: 1 }} />
                      ) : (
                        <PrismIcons.CircleCheck size={13} style={{ color: 'var(--ok)', flex: 'none', marginTop: 1 }} />
                      )}
                      <span>{d.message}</span>
                    </button>
                  ))}
                  {!compileResult && <div className="ovs-muted-note">Nenhum gráfico ativo.</div>}
                </div>

                <div className="ovs-section">
                  <div className="ovs-section-head">
                    <span>Log de Execução ({logs.length})</span>
                    {logs.length > 0 && (
                      <button type="button" className="ovs-btn xs ghost" onClick={() => setLogs([])}>
                        Limpar
                      </button>
                    )}
                  </div>
                  {logs.map((entry) => (
                    <div className={`ovs-log-entry ${entry.level}`} key={entry.id}>
                      <span style={{ color: 'var(--dim)' }}>[{entry.ts}] {entry.source}: </span>
                      {entry.message}
                    </div>
                  ))}
                  {logs.length === 0 && (
                    <div className="ovs-muted-note">
                      Nenhuma saída registrada ainda. Use o nó “Imprimir Log” durante o Play.
                    </div>
                  )}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Quick-Add Search Palette (Right-Click / Shift+A / Wire Drop) */}
      {palette && (
        <div
          className="ovs-palette"
          style={{
            left: Math.max(8, Math.min(window.innerWidth - 300, palette.screenX)),
            top: Math.max(8, Math.min(window.innerHeight - 400, palette.screenY)),
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="ovs-palette-head">
            <div className="ovs-search">
              <PrismIcons.Search size={13} className="ovs-search-ico" />
              <input
                ref={paletteInputRef}
                className="ovs-input"
                placeholder="Adicionar nó…"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setPaletteIndex((i) => Math.min(paletteItems.length - 1, i + 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setPaletteIndex((i) => Math.max(0, i - 1));
                  } else if (e.key === 'Enter' && paletteItems[paletteIndex]) {
                    e.preventDefault();
                    spawnNode(paletteItems[paletteIndex].type, palette.worldX, palette.worldY, undefined, palette.autoConnect);
                  } else if (e.key === 'Escape') {
                    setPalette(null);
                  }
                }}
              />
            </div>
          </div>
          <div className="ovs-palette-list">
            {paletteItems.map((def, idx) => (
              <button
                key={def.type}
                type="button"
                className={`ovs-palette-item${idx === paletteIndex ? ' active' : ''}`}
                onMouseEnter={() => setPaletteIndex(idx)}
                onClick={() => spawnNode(def.type, palette.worldX, palette.worldY, undefined, palette.autoConnect)}
              >
                <span className="ovs-lib-bar" style={{ background: CATEGORY_META[def.category].accent }} />
                <span className="ovs-lib-meta">
                  <span className="ovs-lib-title">{def.title}</span>
                  <span className="ovs-lib-sub">{CATEGORY_META[def.category].label} — {def.description}</span>
                </span>
              </button>
            ))}
            {paletteItems.length === 0 && (
              <div className="ovs-muted-note" style={{ padding: 14, textAlign: 'center' }}>
                Nenhum nó compatível encontrado.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
