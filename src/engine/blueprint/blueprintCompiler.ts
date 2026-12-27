import type { BlueprintCompileDiagnostic, BlueprintCompileResult, BlueprintGraph } from '../../types';
import {
  arePinTypesCompatible,
  BLUEPRINT_NODE_DEFS,
  resolvePinType,
} from './blueprintNodes';

/**
 * Real graph compiler & validator for Orvia Visual Scripting Blueprints.
 * Verifies pin compatibility, dangling references, variable/function bindings,
 * reachable execution chains, and cycle safety.
 */
export function compileBlueprint(graph: BlueprintGraph): BlueprintCompileResult {
  const diagnostics: BlueprintCompileDiagnostic[] = [];
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const varSet = new Set(graph.variables.map((v) => v.id));
  const funcSet = new Set(graph.functions.map((f) => f.id));

  let entryEventCount = 0;

  for (const node of graph.nodes) {
    const def = BLUEPRINT_NODE_DEFS[node.type];
    if (!def) {
      diagnostics.push({
        severity: 'error',
        nodeId: node.id,
        message: `Bloco desconhecido: "${node.type}".`,
      });
      continue;
    }

    if (def.category === 'event') entryEventCount++;

    if (node.type === 'var_get' || node.type === 'var_set') {
      const varId = String(node.params.varId ?? '');
      if (!varId || !varSet.has(varId)) {
        diagnostics.push({
          severity: 'error',
          nodeId: node.id,
          message: `Bloco "${def.title}" referencia uma variável inexistente ou removida.`,
        });
      }
    }

    if (node.type === 'func_entry' || node.type === 'func_call') {
      const funcId = String(node.params.funcId ?? '');
      if (!funcId || !funcSet.has(funcId)) {
        diagnostics.push({
          severity: 'error',
          nodeId: node.id,
          message: `Bloco "${def.title}" não está associado a nenhuma função declarada.`,
        });
      }
    }

    if (node.type === 'func_call' && node.params.funcId) {
      const hasEntry = graph.nodes.some(
        (n) => n.type === 'func_entry' && n.params.funcId === node.params.funcId,
      );
      if (!hasEntry) {
        const fnName = graph.functions.find((f) => f.id === node.params.funcId)?.name ?? 'Função';
        diagnostics.push({
          severity: 'warning',
          nodeId: node.id,
          message: `Função "${fnName}" chamada mas não possui bloco de entrada (Function Entry).`,
        });
      }
    }

    if (node.type === 'flow_delay' && Number(node.params.duration ?? 1) < 0) {
      diagnostics.push({
        severity: 'warning',
        nodeId: node.id,
        message: 'Delay com duração negativa será tratado como 0s.',
      });
    }
  }

  for (const link of graph.links) {
    const fromNode = nodeMap.get(link.fromNodeId);
    const toNode = nodeMap.get(link.toNodeId);
    if (!fromNode || !toNode) {
      diagnostics.push({
        severity: 'warning',
        message: 'Conexão órfã ignorada (bloco de origem ou destino ausente).',
      });
      continue;
    }
    const outType = resolvePinType(graph, fromNode, link.fromPin, 'out');
    const inType = resolvePinType(graph, toNode, link.toPin, 'in');
    if (!arePinTypesCompatible(outType, inType)) {
      diagnostics.push({
        severity: 'error',
        nodeId: toNode.id,
        message: `Incompatibilidade de tipo: pino "${link.fromPin}" (${outType}) não pode conectar em "${link.toPin}" (${inType}).`,
      });
    }
  }

  // Detect pure data dependency cycles
  const dataVisiting = new Set<string>();
  const dataVisited = new Set<string>();
  const checkDataCycle = (nodeId: string): boolean => {
    if (dataVisiting.has(nodeId)) return true;
    if (dataVisited.has(nodeId)) return false;
    dataVisiting.add(nodeId);
    for (const l of graph.links) {
      if (l.toNodeId !== nodeId) continue;
      const toNode = nodeMap.get(l.toNodeId);
      if (!toNode) continue;
      const inType = resolvePinType(graph, toNode, l.toPin, 'in');
      if (inType !== 'exec' && checkDataCycle(l.fromNodeId)) {
        return true;
      }
    }
    dataVisiting.delete(nodeId);
    dataVisited.add(nodeId);
    return false;
  };
  for (const node of graph.nodes) {
    if (checkDataCycle(node.id)) {
      diagnostics.push({
        severity: 'error',
        nodeId: node.id,
        message: 'Ciclo infinito detectado em conexões de dados (Pure/Variáveis).',
      });
      break;
    }
  }

  // Check if any action node exists without reachable event/function entry
  const execAdj = new Map<string, string[]>();
  for (const l of graph.links) {
    const fn = nodeMap.get(l.fromNodeId);
    if (!fn) continue;
    if (resolvePinType(graph, fn, l.fromPin, 'out') === 'exec') {
      const list = execAdj.get(l.fromNodeId) ?? [];
      list.push(l.toNodeId);
      execAdj.set(l.fromNodeId, list);
    }
  }
  const reachable = new Set<string>();
  const stack = graph.nodes
    .filter((n) => {
      const cat = BLUEPRINT_NODE_DEFS[n.type]?.category;
      return cat === 'event' || n.type === 'func_entry';
    })
    .map((n) => n.id);
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (reachable.has(cur)) continue;
    reachable.add(cur);
    for (const nxt of execAdj.get(cur) ?? []) stack.push(nxt);
  }
  for (const node of graph.nodes) {
    const def = BLUEPRINT_NODE_DEFS[node.type];
    if (!def) continue;
    const isExecConsumer = def.inputs.some((p) => p.type === 'exec');
    if (isExecConsumer && !reachable.has(node.id)) {
      diagnostics.push({
        severity: 'warning',
        nodeId: node.id,
        message: `Bloco "${def.title}" nunca será executado (sem caminho desde um Evento ou Função).`,
      });
    }
  }

  if (graph.nodes.length === 0) {
    diagnostics.push({
      severity: 'info',
      message: 'Gráfico vazio. Clique com o botão direito ou use Adicionar Nó para começar.',
    });
  } else if (entryEventCount === 0 && graph.functions.length === 0) {
    diagnostics.push({
      severity: 'warning',
      message: 'Nenhum bloco de Evento encontrado neste Blueprint.',
    });
  }

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;
  const valid = errorCount === 0;

  if (diagnostics.length === 0) {
    diagnostics.push({
      severity: 'info',
      message: `Compilado com sucesso: ${graph.nodes.length} bloco(s), ${graph.links.length} conexão(ões).`,
    });
  }

  return {
    valid,
    errorCount,
    warningCount,
    entryEventCount,
    functionCount: graph.functions.length,
    diagnostics,
    compiledAt: Date.now(),
  };
}
