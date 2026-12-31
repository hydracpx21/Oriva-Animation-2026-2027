import { useEffect, useMemo, useRef, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import {
  bindingEquals,
  formatInputBinding,
  getConnectedGamepads,
  getInputActionStrength,
} from '../../engine/input/inputMap';
import { useSettings } from '../../settings/settingsStore';
import { useStudio } from '../../store/studioStore';
import type { InputActionMapEntry, InputBinding } from '../../types';

type Scope = 'project' | 'editor';
type CaptureState = {
  actionName: string;
  mode: 'any' | 'key' | 'mouse' | 'gamepad';
} | null;

function sanitizeActionName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function InputMapTab({ onMarkSaved }: { onMarkSaved: () => void }) {
  const project = useStudio((s) => s.project);
  const mutate = useStudio((s) => s.mutate);
  const defaultInputMap = useSettings((s) => s.defaultInputMap);
  const setDefaultInputMap = useSettings((s) => s.setDefaultInputMap);

  const [scope, setScope] = useState<Scope>(project ? 'project' : 'editor');
  const [filter, setFilter] = useState('');
  const [newActionName, setNewActionName] = useState('');
  const [newActionLabel, setNewActionLabel] = useState('');
  const [capture, setCapture] = useState<CaptureState>(null);
  const [gamepadNames, setGamepadNames] = useState<string[]>([]);
  const [strengths, setStrengths] = useState<Record<string, number>>({});
  const captureBaselineRef = useRef<{ axes: Map<string, number>; buttons: Set<string> }>({
    axes: new Map(),
    buttons: new Set(),
  });

  const activeScope: Scope = project ? scope : 'editor';
  const hasProjectOverride = Array.isArray(project?.inputMap);
  const currentList: InputActionMapEntry[] = useMemo(() => {
    if (activeScope === 'project' && project) {
      return Array.isArray(project.inputMap) ? project.inputMap : defaultInputMap;
    }
    return defaultInputMap;
  }, [activeScope, project, defaultInputMap]);

  const commitList = (next: InputActionMapEntry[]) => {
    const cloned = next.map((e) => ({
      ...e,
      bindings: e.bindings.map((b) => ({ ...b })),
    }));
    if (activeScope === 'project' && project) {
      mutate('Atualizar Input Map do projeto', (p) => {
        p.inputMap = cloned;
      }, true);
    } else {
      setDefaultInputMap(cloned);
    }
    onMarkSaved();
  };

  const addBindingToAction = (actionName: string, binding: InputBinding) => {
    const next = currentList.map((entry) => {
      if (entry.name !== actionName) return entry;
      if (entry.bindings.some((b) => bindingEquals(b, binding))) return entry;
      return { ...entry, bindings: [...entry.bindings, binding] };
    });
    commitList(next);
    setCapture(null);
  };

  const removeBinding = (actionName: string, idx: number) => {
    const next = currentList.map((entry) => {
      if (entry.name !== actionName) return entry;
      return { ...entry, bindings: entry.bindings.filter((_, i) => i !== idx) };
    });
    commitList(next);
  };

  const updateDeadzone = (actionName: string, deadzone: number) => {
    const dz = Math.max(0.02, Math.min(0.9, deadzone));
    const next = currentList.map((entry) => (entry.name === actionName ? { ...entry, deadzone: dz } : entry));
    commitList(next);
  };

  const updateLabel = (actionName: string, label: string) => {
    const next = currentList.map((entry) => (entry.name === actionName ? { ...entry, label } : entry));
    commitList(next);
  };

  const removeAction = (actionName: string) => {
    commitList(currentList.filter((e) => e.name !== actionName));
  };

  const addAction = () => {
    const id = sanitizeActionName(newActionName);
    if (!id) return;
    if (currentList.some((e) => e.name === id)) return;
    commitList([
      ...currentList,
      {
        name: id,
        label: newActionLabel.trim() || id,
        deadzone: 0.2,
        bindings: [],
      },
    ]);
    setNewActionName('');
    setNewActionLabel('');
  };

  // Start capture with snapshot of current gamepad state so resting/held noise doesn't trigger immediately
  const beginCapture = (actionName: string, mode: 'any' | 'key' | 'mouse' | 'gamepad') => {
    const axes = new Map<string, number>();
    const buttons = new Set<string>();
    for (const gp of getConnectedGamepads()) {
      gp.axes.forEach((v, i) => axes.set(`${gp.index}:${i}`, v));
      gp.buttons.forEach((b, i) => {
        if (b.pressed || b.value > 0.5) buttons.add(`${gp.index}:${i}`);
      });
    }
    captureBaselineRef.current = { axes, buttons };
    setCapture({ actionName, mode });
  };

  // Live poll for connected gamepads, action strengths, and gamepad binding capture
  useEffect(() => {
    let raf = 0;
    let lastUiTick = 0;
    const loop = (now: number) => {
      const pads = getConnectedGamepads();
      if (capture && (capture.mode === 'any' || capture.mode === 'gamepad')) {
        for (const gp of pads) {
          for (let i = 0; i < gp.buttons.length; i++) {
            const btn = gp.buttons[i];
            const key = `${gp.index}:${i}`;
            if ((btn.pressed || btn.value > 0.6) && !captureBaselineRef.current.buttons.has(key)) {
              addBindingToAction(capture.actionName, { kind: 'gamepad_button', index: i });
              break;
            }
          }
          for (let i = 0; i < gp.axes.length; i++) {
            const val = gp.axes[i] ?? 0;
            const prev = captureBaselineRef.current.axes.get(`${gp.index}:${i}`) ?? 0;
            if (Math.abs(val) > 0.65 && Math.abs(val - prev) > 0.45) {
              addBindingToAction(capture.actionName, {
                kind: 'gamepad_axis',
                axis: i,
                dir: val < 0 ? -1 : 1,
              });
              break;
            }
          }
        }
      }
      if (now - lastUiTick > 75) {
        lastUiTick = now;
        setGamepadNames(pads.map((p) => p.id || `Controle ${p.index + 1}`));
        const map: Record<string, number> = {};
        for (const entry of currentList) {
          map[entry.name] = getInputActionStrength(entry.name, currentList);
        }
        setStrengths(map);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  });

  // Keyboard & mouse binding capture
  useEffect(() => {
    if (!capture) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setCapture(null);
        return;
      }
      if (capture.mode !== 'any' && capture.mode !== 'key') return;
      if (['Unidentified'].includes(e.code)) return;
      e.preventDefault();
      e.stopPropagation();
      addBindingToAction(capture.actionName, { kind: 'key', code: e.code || e.key });
    };
    const onMouseDown = (e: MouseEvent) => {
      if (capture.mode !== 'any' && capture.mode !== 'mouse') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-capture-ignore="true"]')) return;
      e.preventDefault();
      e.stopPropagation();
      addBindingToAction(capture.actionName, { kind: 'mouse', button: e.button });
    };
    const onWheel = (e: WheelEvent) => {
      if (capture.mode !== 'any' && capture.mode !== 'mouse') return;
      e.preventDefault();
      e.stopPropagation();
      addBindingToAction(capture.actionName, { kind: 'mouse_wheel', dir: e.deltaY < 0 ? -1 : 1 });
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('wheel', onWheel, true);
    };
  });

  const filteredList = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return currentList;
    return currentList.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        (a.label ?? '').toLowerCase().includes(q) ||
        a.bindings.some((b) => formatInputBinding(b).toLowerCase().includes(q)),
    );
  }, [currentList, filter]);

  const clearOrInheritScope = () => {
    if (activeScope === 'project' && project && hasProjectOverride && currentList.length === 0) {
      mutate('Usar Input Map do editor no projeto', (p) => {
        delete p.inputMap;
      }, true);
    } else if (activeScope === 'project' && project) {
      mutate('Limpar Input Map do projeto', (p) => {
        p.inputMap = [];
      }, true);
    } else {
      setDefaultInputMap([]);
    }
    setCapture(null);
    onMarkSaved();
  };

  return (
    <div className="settings-stack">
      <section className="settings-section">
        <div className="settings-section-head">
          <h3>Input Map (Godot 4)</h3>
          <p>
            Configure ações nomeadas para teclado, mouse (botões, roda e eixos) e controles/gamepads.
            As barras mostram a intensidade da entrada em tempo real.
          </p>
        </div>

        <div className="im-toolbar">
          <div className="settings-segment" role="tablist" aria-label="Escopo do Input Map">
            <button
              type="button"
              className={activeScope === 'project' ? 'active' : ''}
              disabled={!project}
              onClick={() => setScope('project')}
            >
              Projeto Atual{hasProjectOverride ? ' *' : ''}
            </button>
            <button
              type="button"
              className={activeScope === 'editor' ? 'active' : ''}
              onClick={() => setScope('editor')}
            >
              Padrão do Editor
            </button>
          </div>

          <span className={`im-gamepad-badge${gamepadNames.length ? ' is-connected' : ''}`}>
            <PrismIcons.Pulse size={12} />
            {gamepadNames.length
              ? `${gamepadNames.length} controle(s): ${gamepadNames[0].slice(0, 26)}`
              : 'Nenhum controle conectado (pressione um botão para detectar)'}
          </span>
        </div>

        {activeScope === 'project' && project && !hasProjectOverride && (
          <div className="im-info-note">
            Este projeto está herdando o <b>Padrão do Editor</b>. Qualquer alteração cria um mapeamento exclusivo para este projeto.
          </div>
        )}

        <div className="im-filter-row">
          <div className="settings-search-box">
            <PrismIcons.Search size={13} />
            <input
              className="input"
              placeholder="Filtrar ações ou teclas..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          {(currentList.length > 0 || (activeScope === 'project' && hasProjectOverride)) && (
            <button type="button" className="btn small ghost" onClick={clearOrInheritScope}>
              <PrismIcons.Trash size={12} />
              {activeScope === 'project' && hasProjectOverride && currentList.length === 0
                ? 'Herdar do Editor'
                : 'Limpar Tudo'}
            </button>
          )}
        </div>
      </section>

      {capture && (
        <div className="im-capture-banner" data-capture-ignore="true">
          <PrismIcons.Keyboard size={14} />
          <span>
            Capturando para <b>{capture.actionName}</b> — pressione uma tecla, botão do mouse, role a roda ou acione um botão/analógico do controle.
            (<b>Esc</b> cancela)
          </span>
          <button type="button" className="btn small" onClick={() => setCapture(null)}>
            Cancelar
          </button>
        </div>
      )}

      <section className="settings-section">
        <div className="im-action-list">
          {filteredList.length === 0 && (
            <div className="im-empty-state">
              <PrismIcons.Compass size={20} />
              <div>
                <b>{currentList.length === 0 ? 'Input Map vazio' : 'Nenhuma ação encontrada'}</b>
                <span>
                  {currentList.length === 0
                    ? 'Crie suas próprias ações abaixo (ex.: pular, correr, interagir) e atribua teclado, mouse ou controle manualmente.'
                    : 'Ajuste o filtro de busca para ver as ações cadastradas.'}
                </span>
              </div>
            </div>
          )}
          {filteredList.map((entry) => {
            const strength = strengths[entry.name] ?? 0;
            const isCapturingThis = capture?.actionName === entry.name;
            return (
              <div key={entry.name} className={`im-action-card${isCapturingThis ? ' is-capturing' : ''}`}>
                <div className="im-action-head">
                  <div className="im-action-id">
                    <code>{entry.name}</code>
                    <input
                      className="im-label-input"
                      value={entry.label ?? ''}
                      placeholder="Rótulo amigável"
                      aria-label={`Rótulo da ação ${entry.name}`}
                      onChange={(e) => updateLabel(entry.name, e.target.value)}
                    />
                  </div>
                  <div className="im-action-controls">
                    <label className="im-deadzone" title="Zona morta para analógicos e gatilhos">
                      <span>Deadzone</span>
                      <input
                        type="range"
                        min={0.05}
                        max={0.6}
                        step={0.01}
                        value={entry.deadzone}
                        onChange={(e) => updateDeadzone(entry.name, Number(e.target.value))}
                      />
                      <span className="im-dz-val">{entry.deadzone.toFixed(2)}</span>
                    </label>
                    <button
                      type="button"
                      className="iconbtn danger"
                      title="Remover ação"
                      aria-label={`Remover ação ${entry.name}`}
                      onClick={() => removeAction(entry.name)}
                    >
                      <PrismIcons.Trash size={12} />
                    </button>
                  </div>
                </div>

                <div className="im-strength-track" aria-hidden="true">
                  <div className="im-strength-fill" style={{ width: `${Math.round(strength * 100)}%` }} />
                </div>

                <div className="im-bindings-wrap">
                  {entry.bindings.map((b, idx) => (
                    <span key={idx} className={`im-binding-chip kind-${b.kind}`}>
                      <span>{formatInputBinding(b)}</span>
                      <button
                        type="button"
                        aria-label={`Remover ${formatInputBinding(b)}`}
                        onClick={() => removeBinding(entry.name, idx)}
                      >
                        <PrismIcons.Xmark size={10} />
                      </button>
                    </span>
                  ))}

                  <div className="im-add-bindings" data-capture-ignore="true">
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => beginCapture(entry.name, 'any')}
                    >
                      <PrismIcons.Plus size={11} /> Capturar
                    </button>
                    <button
                      type="button"
                      className="btn small ghost"
                      title="Adicionar eixo do mouse (olhar/câmera)"
                      onClick={() => addBindingToAction(entry.name, { kind: 'mouse_axis', axis: 'x', dir: 1 })}
                    >
                      + Mouse X+
                    </button>
                    <button
                      type="button"
                      className="btn small ghost"
                      title="Adicionar eixo do mouse (olhar/câmera)"
                      onClick={() => addBindingToAction(entry.name, { kind: 'mouse_axis', axis: 'x', dir: -1 })}
                    >
                      + Mouse X−
                    </button>
                    <button
                      type="button"
                      className="btn small ghost"
                      title="Adicionar eixo Y do mouse"
                      onClick={() => addBindingToAction(entry.name, { kind: 'mouse_axis', axis: 'y', dir: 1 })}
                    >
                      + Mouse Y+
                    </button>
                    <button
                      type="button"
                      className="btn small ghost"
                      title="Adicionar eixo Y do mouse"
                      onClick={() => addBindingToAction(entry.name, { kind: 'mouse_axis', axis: 'y', dir: -1 })}
                    >
                      + Mouse Y−
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-head">
          <h3>Adicionar nova ação</h3>
          <p>Use nomes em snake_case (ex.: <code>dash</code>, <code>aim</code>, <code>camera_zoom_in</code>).</p>
        </div>
        <div className="im-new-action-row">
          <input
            className="input"
            placeholder="nome_da_acao"
            value={newActionName}
            onChange={(e) => setNewActionName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') addAction(); }}
          />
          <input
            className="input"
            placeholder="Rótulo (ex.: Esquivar)"
            value={newActionLabel}
            onChange={(e) => setNewActionLabel(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') addAction(); }}
          />
          <button
            type="button"
            className="btn primary small"
            disabled={!sanitizeActionName(newActionName)}
            onClick={addAction}
          >
            <PrismIcons.Plus size={12} /> Adicionar Ação
          </button>
        </div>
      </section>
    </div>
  );
}
