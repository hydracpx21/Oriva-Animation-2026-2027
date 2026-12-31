import { useMemo, useState } from 'react';
import type {
  ActionData,
  AnimatorCondition,
  AnimatorControllerData,
  AnimatorLayerData,
  AnimatorParameter,
  AnimatorParamType,
  AnimatorStateData,
  AnimatorTransitionData,
  ArmatureData,
  AvatarMaskPreset,
  BlendTreeChild,
  BlendTreeData,
  SceneObject,
} from '../../../types';
import { createDefaultAnimatorController } from '../../../engine/rig/humanoidAvatar';
import { useStudio } from '../../../store/studioStore';
import { uid } from '../../../lib/utils';
import { SelectField } from '../../ui/controls';
import { PrismIcons } from '../../ui/PrismIcons';

interface Props {
  targetObj: SceneObject;
  armature: ArmatureData;
  actions: ActionData[];
}

const MASK_OPTIONS: Array<{ value: AvatarMaskPreset; label: string }> = [
  { value: 'full_body', label: 'Corpo Inteiro' },
  { value: 'upper_body', label: 'Parte Superior (Torso/Braços)' },
  { value: 'lower_body', label: 'Parte Inferior (Pernas/Pelve)' },
  { value: 'left_arm', label: 'Braço Esquerdo' },
  { value: 'right_arm', label: 'Braço Direito' },
  { value: 'hands_only', label: 'Apenas Mãos & Dedos' },
  { value: 'head_only', label: 'Apenas Cabeça & Pescoço' },
  { value: 'custom', label: 'Ossos Personalizados' },
];

export function MecanimAnimatorTab({ targetObj, armature, actions }: Props) {
  const setArmatureAnimator = useStudio((s) => s.setArmatureAnimator);

  const ctrl: AnimatorControllerData = useMemo(
    () => armature.animator ?? createDefaultAnimatorController(actions[0]?.id ?? null),
    [armature.animator, actions],
  );

  const [layerIdx, setLayerIdx] = useState(0);
  const [selectedStateId, setSelectedStateId] = useState<string>('');
  const [newParamName, setNewParamName] = useState('');
  const [newParamType, setNewParamType] = useState<AnimatorParamType>('float');

  const activeLayer: AnimatorLayerData | undefined = ctrl.layers[layerIdx] ?? ctrl.layers[0];
  const selectedState: AnimatorStateData | undefined =
    activeLayer?.states.find((s) => s.id === selectedStateId) ?? activeLayer?.states[0];

  const commit = (next: AnimatorControllerData, coalesce = false) => {
    setArmatureAnimator(targetObj.id, next, coalesce);
  };

  const updateLayer = (patch: Partial<AnimatorLayerData>, coalesce = false) => {
    if (!activeLayer) return;
    commit({
      ...ctrl,
      layers: ctrl.layers.map((l) => (l.id === activeLayer.id ? { ...l, ...patch } : l)),
    }, coalesce);
  };

  const updateState = (stateId: string, patch: Partial<AnimatorStateData>, coalesce = false) => {
    if (!activeLayer) return;
    updateLayer({
      states: activeLayer.states.map((s) => (s.id === stateId ? { ...s, ...patch } : s)),
    }, coalesce);
  };

  const addParameter = () => {
    const clean = newParamName.trim();
    if (!clean || ctrl.parameters.some((p) => p.name === clean)) return;
    const p: AnimatorParameter = {
      id: uid('prm_'),
      name: clean,
      type: newParamType,
      defaultValue: newParamType === 'bool' || newParamType === 'trigger' ? false : 0,
    };
    commit({ ...ctrl, parameters: [...ctrl.parameters, p] });
    setNewParamName('');
  };

  const addLayer = () => {
    const stId = uid('st_');
    const layer: AnimatorLayerData = {
      id: uid('layer_'),
      name: `Camada ${ctrl.layers.length + 1}`,
      weight: 1,
      blendingMode: 'override',
      mask: 'upper_body',
      states: [
        {
          id: stId,
          name: 'Novo Estado',
          motionType: 'clip',
          actionId: actions[0]?.id ?? null,
          blendTreeId: null,
          speed: 1,
          loop: true,
          mirror: false,
          isDefault: true,
          x: 60,
          y: 60,
        },
      ],
      transitions: [],
    };
    commit({ ...ctrl, enabled: true, layers: [...ctrl.layers, layer] });
    setLayerIdx(ctrl.layers.length);
    setSelectedStateId(stId);
  };

  const addState = () => {
    if (!activeLayer) return;
    const stId = uid('st_');
    const count = activeLayer.states.length;
    const st: AnimatorStateData = {
      id: stId,
      name: `Estado ${count + 1}`,
      motionType: 'clip',
      actionId: actions[0]?.id ?? null,
      blendTreeId: null,
      speed: 1,
      loop: true,
      mirror: false,
      isDefault: count === 0,
      x: 40 + (count % 4) * 165,
      y: 36 + Math.floor(count / 4) * 90,
    };
    updateLayer({ states: [...activeLayer.states, st] });
    setSelectedStateId(stId);
  };

  const addTransition = (fromId: string) => {
    if (!activeLayer || activeLayer.states.length < 2) return;
    const fallbackTarget = activeLayer.states.find((s) => s.id !== fromId) ?? activeLayer.states[0];
    const firstParam = ctrl.parameters[0];
    const cond: AnimatorCondition[] = firstParam
      ? [{
          param: firstParam.name,
          op: firstParam.type === 'trigger' ? 'triggered' : firstParam.type === 'bool' ? '==' : '>',
          value: firstParam.type === 'bool' ? true : 0.1,
        }]
      : [];
    const tr: AnimatorTransitionData = {
      id: uid('tr_'),
      fromStateId: fromId,
      toStateId: fallbackTarget.id,
      durationSec: 0.2,
      hasExitTime: false,
      exitTime: 0.9,
      conditions: cond,
    };
    updateLayer({ transitions: [...activeLayer.transitions, tr] });
  };

  const addBlendTree = () => {
    const paramX = ctrl.parameters.find((p) => p.type === 'float' || p.type === 'int')?.name ?? 'Speed';
    const children: BlendTreeChild[] = actions.slice(0, 3).map((a, i) => ({
      id: uid('btc_'),
      actionId: a.id,
      threshold: i * 2.5,
      position: [i * 1.0, 0],
      speed: 1,
    }));
    const bt: BlendTreeData = {
      id: uid('bt_'),
      name: `BlendTree ${ctrl.blendTrees.length + 1}`,
      blendType: '1d',
      paramX,
      paramY: undefined,
      motions: children,
    };
    commit({ ...ctrl, enabled: true, blendTrees: [...ctrl.blendTrees, bt] });
  };

  return (
    <div className="mecanim-workspace">
      <div className="mecanim-toolbar-strip">
        <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={ctrl.enabled}
            onChange={(e) => commit({ ...ctrl, enabled: e.target.checked })}
          />
          <strong>Animator Controller (FSM &amp; Blend Trees)</strong>
        </label>
        <label className="row" style={{ gap: 6, fontSize: 11.5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={ctrl.autoFeedMovementParams}
            onChange={(e) => commit({ ...ctrl, autoFeedMovementParams: e.target.checked })}
          />
          <span>Auto-alimentar Speed / Grounded / Move</span>
        </label>
        <div className="row" style={{ gap: 6, marginLeft: 'auto' }}>
          <button
            type="button"
            className="btn small"
            onClick={() => commit({ ...createDefaultAnimatorController(actions[0]?.id ?? null), enabled: true })}
          >
            <PrismIcons.Refresh size={11} /> Gerar Setup Base
          </button>
          <button type="button" className="btn small" onClick={addLayer}>
            <PrismIcons.Plus size={11} /> Camada
          </button>
          <button type="button" className="btn small primary" onClick={addBlendTree}>
            <PrismIcons.Plus size={11} /> Blend Tree
          </button>
        </div>
      </div>

      <div className="mecanim-grid-3">
        {/* Column 1: Parameters & Layers */}
        <div className="mecanim-col">
          <div className="mecanim-card">
            <div className="mecanim-card-head">
              <strong>Parâmetros</strong>
            </div>
            <div className="row" style={{ gap: 4 }}>
              <input
                className="input"
                style={{ flex: 1, height: 24, fontSize: 11 }}
                placeholder="Nome (ex: Speed, Attack)"
                value={newParamName}
                onChange={(e) => setNewParamName(e.target.value)}
              />
              <SelectField
                size="sm"
                style={{ width: 78 }}
                value={newParamType}
                options={[
                  { value: 'float', label: 'Float' },
                  { value: 'int', label: 'Int' },
                  { value: 'bool', label: 'Bool' },
                  { value: 'trigger', label: 'Trigger' },
                ]}
                onChange={(v) => setNewParamType(v as AnimatorParamType)}
              />
              <button type="button" className="btn small primary icon" onClick={addParameter}>
                <PrismIcons.Plus size={11} />
              </button>
            </div>

            <div className="mecanim-list">
              {ctrl.parameters.map((p, idx) => (
                <div key={p.name} className="mecanim-param-row">
                  <span className="mecanim-param-name">{p.name}</span>
                  <span className="mecanim-param-type">{p.type}</span>
                  {p.type === 'bool' || p.type === 'trigger' ? (
                    <input
                      type="checkbox"
                      checked={Boolean(p.defaultValue)}
                      onChange={(e) => {
                        const next = ctrl.parameters.map((x, i) =>
                          i === idx ? { ...x, defaultValue: e.target.checked } : x,
                        );
                        commit({ ...ctrl, parameters: next });
                      }}
                    />
                  ) : (
                    <input
                      type="number"
                      className="num"
                      style={{ width: 54, height: 20 }}
                      step={p.type === 'int' ? 1 : 0.1}
                      value={Number(p.defaultValue) || 0}
                      onChange={(e) => {
                        const next = ctrl.parameters.map((x, i) =>
                          i === idx ? { ...x, defaultValue: Number(e.target.value) || 0 } : x,
                        );
                        commit({ ...ctrl, parameters: next }, true);
                      }}
                    />
                  )}
                  <button
                    type="button"
                    className="btn tiny icon"
                    onClick={() =>
                      commit({ ...ctrl, parameters: ctrl.parameters.filter((_, i) => i !== idx) })
                    }
                  >
                    <PrismIcons.Trash size={10} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Layer & Avatar Mask Settings */}
          {activeLayer && (
            <div className="mecanim-card">
              <div className="mecanim-card-head">
                <strong>Camadas (Layers)</strong>
                <div className="row" style={{ gap: 4 }}>
                  {ctrl.layers.map((l, i) => (
                    <button
                      key={l.id}
                      type="button"
                      className={`mecanim-pill${i === layerIdx ? ' active' : ''}`}
                      onClick={() => { setLayerIdx(i); setSelectedStateId(l.states[0]?.id ?? ''); }}
                    >
                      {l.name}
                    </button>
                  ))}
                </div>
              </div>

              <label className="mecanim-field">
                <span>Nome da Camada</span>
                <input
                  className="input"
                  value={activeLayer.name}
                  onChange={(e) => updateLayer({ name: e.target.value }, true)}
                />
              </label>

              <div className="mecanim-slider-row">
                <span>Peso</span>
                <input type="range" min={0} max={1} step={0.05} value={activeLayer.weight}
                  onChange={(e) => updateLayer({ weight: Number(e.target.value) }, true)} />
                <span className="mono">{activeLayer.weight.toFixed(2)}</span>
              </div>

              <label className="mecanim-field">
                <span>Blending</span>
                <SelectField
                  size="sm"
                  value={activeLayer.blendingMode}
                  options={[
                    { value: 'override', label: 'Override (Substituir)' },
                    { value: 'additive', label: 'Additive (Somar)' },
                  ]}
                  onChange={(v) => updateLayer({ blendingMode: v as 'override' | 'additive' })}
                />
              </label>

              <label className="mecanim-field">
                <span>Avatar Mask</span>
                <SelectField
                  size="sm"
                  value={activeLayer.mask}
                  options={MASK_OPTIONS}
                  onChange={(v) => updateLayer({ mask: v as AvatarMaskPreset })}
                />
              </label>
            </div>
          )}
        </div>

        {/* Column 2: State Machine States & Transitions */}
        <div className="mecanim-col">
          {activeLayer && (
            <div className="mecanim-card">
              <div className="mecanim-card-head">
                <strong>Estados da Máquina ({activeLayer.name})</strong>
                <div className="row" style={{ gap: 4 }}>
                  <button type="button" className="btn small primary" onClick={addState}>
                    <PrismIcons.Plus size={11} /> Estado
                  </button>
                  <button type="button" className="btn small" title="Transição AnyState" onClick={() => addTransition('*')}>
                    Any →
                  </button>
                </div>
              </div>

              <div className="mecanim-state-grid">
                {activeLayer.states.map((st) => {
                  const isSel = selectedState?.id === st.id;
                  const outCount = activeLayer.transitions.filter((t) => t.fromStateId === st.id).length;
                  return (
                    <div
                      key={st.id}
                      className={`mecanim-state-node${isSel ? ' selected' : ''}${st.isDefault ? ' is-default' : ''}`}
                      onClick={() => setSelectedStateId(st.id)}
                    >
                      <div className="mecanim-state-title">
                        {st.isDefault && <span className="mecanim-default-tag">Entry</span>}
                        <b>{st.name}</b>
                      </div>
                      <div className="mecanim-state-sub">
                        {st.motionType === 'blend_tree'
                          ? `BlendTree · ${ctrl.blendTrees.find((b) => b.id === st.blendTreeId)?.name ?? '—'}`
                          : actions.find((a) => a.id === st.actionId)?.name ?? 'Sem clipe'}
                        {outCount > 0 ? ` · ${outCount} tr.` : ''}
                      </div>
                    </div>
                  );
                })}
              </div>

              {selectedState && (
                <div className="mecanim-subcard">
                  <div className="mecanim-card-head">
                    <strong>Editar Estado: {selectedState.name}</strong>
                    <div className="row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="btn tiny"
                        onClick={() =>
                          updateLayer({
                            states: activeLayer.states.map((s) => ({ ...s, isDefault: s.id === selectedState.id })),
                          })
                        }
                      >
                        Padrão
                      </button>
                      <button
                        type="button"
                        className="btn tiny"
                        onClick={() => addTransition(selectedState.id)}
                      >
                        + Transição
                      </button>
                      {activeLayer.states.length > 1 && (
                        <button
                          type="button"
                          className="btn tiny icon"
                          onClick={() =>
                            updateLayer({
                              states: activeLayer.states.filter((s) => s.id !== selectedState.id),
                              transitions: activeLayer.transitions.filter(
                                (t) => t.fromStateId !== selectedState.id && t.toStateId !== selectedState.id,
                              ),
                            })
                          }
                        >
                          <PrismIcons.Trash size={10} />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mecanim-row-2">
                    <input
                      className="input"
                      value={selectedState.name}
                      onChange={(e) => updateState(selectedState.id, { name: e.target.value }, true)}
                    />
                    <SelectField
                      size="sm"
                      value={selectedState.motionType}
                      options={[
                        { value: 'clip', label: 'Clipe Único' },
                        { value: 'blend_tree', label: 'Blend Tree' },
                      ]}
                      onChange={(v) => updateState(selectedState.id, { motionType: v as 'clip' | 'blend_tree' })}
                    />
                  </div>

                  {selectedState.motionType === 'clip' ? (
                    <SelectField
                      size="sm"
                      value={selectedState.actionId ?? ''}
                      options={[
                        { value: '', label: '— Selecionar Clipe —' },
                        ...actions.map((a) => ({ value: a.id, label: a.name })),
                      ]}
                      onChange={(v) => updateState(selectedState.id, { actionId: v || null })}
                    />
                  ) : (
                    <SelectField
                      size="sm"
                      value={selectedState.blendTreeId ?? ''}
                      options={[
                        { value: '', label: '— Selecionar Blend Tree —' },
                        ...ctrl.blendTrees.map((bt) => ({ value: bt.id, label: bt.name })),
                      ]}
                      onChange={(v) => updateState(selectedState.id, { blendTreeId: v || null })}
                    />
                  )}

                  <div className="mecanim-check-grid" style={{ marginTop: 4 }}>
                    <label>
                      <span>Vel:</span>
                      <input
                        type="number"
                        className="num"
                        style={{ width: 48 }}
                        step={0.1}
                        value={selectedState.speed}
                        onChange={(e) => updateState(selectedState.id, { speed: Number(e.target.value) || 1 }, true)}
                      />
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={selectedState.loop}
                        onChange={(e) => updateState(selectedState.id, { loop: e.target.checked })}
                      />
                      <span>Loop</span>
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={selectedState.mirror}
                        onChange={(e) => updateState(selectedState.id, { mirror: e.target.checked })}
                      />
                      <span>Espelhar</span>
                    </label>
                  </div>
                </div>
              )}

              {/* Transitions list */}
              {activeLayer.transitions.filter((t) => t.fromStateId === selectedState?.id || t.fromStateId === '*').map((tr) => {
                const updateTr = (patch: Partial<AnimatorTransitionData>, coalesce = false) => {
                  updateLayer({
                    transitions: activeLayer.transitions.map((x) => (x.id === tr.id ? { ...x, ...patch } : x)),
                  }, coalesce);
                };
                const cond = tr.conditions[0];
                return (
                  <div key={tr.id} className="mecanim-subcard">
                    <div className="mecanim-card-head">
                      <span style={{ fontSize: 11 }}>
                        <b>{tr.fromStateId === '*' ? 'AnyState' : activeLayer.states.find((s) => s.id === tr.fromStateId)?.name}</b>
                        {' → '}
                      </span>
                      <SelectField
                        size="sm"
                        style={{ width: 110 }}
                        value={tr.toStateId}
                        options={activeLayer.states.map((s) => ({ value: s.id, label: s.name }))}
                        onChange={(v) => updateTr({ toStateId: v })}
                      />
                      <button
                        type="button"
                        className="btn tiny icon"
                        onClick={() => updateLayer({ transitions: activeLayer.transitions.filter((x) => x.id !== tr.id) })}
                      >
                        <PrismIcons.Trash size={10} />
                      </button>
                    </div>
                    <div className="mecanim-row-3">
                      <label className="row" style={{ gap: 4, fontSize: 10.5 }}>
                        <span>Blend(s)</span>
                        <input
                          type="number"
                          className="num"
                          style={{ width: 46 }}
                          step={0.05}
                          value={tr.durationSec}
                          onChange={(e) => updateTr({ durationSec: Math.max(0, Number(e.target.value) || 0) }, true)}
                        />
                      </label>
                      <label className="row" style={{ gap: 4, fontSize: 10.5 }}>
                        <input
                          type="checkbox"
                          checked={tr.hasExitTime}
                          onChange={(e) => updateTr({ hasExitTime: e.target.checked })}
                        />
                        <span>Exit Time</span>
                      </label>
                      <button
                        type="button"
                        className="btn tiny"
                        onClick={() => {
                          const p = ctrl.parameters[0]?.name ?? 'Speed';
                          updateTr({ conditions: [...tr.conditions, { param: p, op: '>', value: 0.1 }] });
                        }}
                      >
                        + Cond.
                      </button>
                    </div>
                    {cond && tr.conditions.map((c, ci) => (
                      <div key={ci} className="mecanim-cond-row">
                        <SelectField
                          size="sm"
                          style={{ flex: 1 }}
                          value={c.param}
                          options={ctrl.parameters.map((p) => ({ value: p.name, label: p.name }))}
                          onChange={(v) => {
                            const next = tr.conditions.map((item, j) => (j === ci ? { ...item, param: v } : item));
                            updateTr({ conditions: next });
                          }}
                        />
                        <SelectField
                          size="sm"
                          style={{ width: 82 }}
                          value={c.op}
                          options={[
                            { value: '>', label: '>' },
                            { value: '<', label: '<' },
                            { value: '>=', label: '>=' },
                            { value: '<=', label: '<=' },
                            { value: '==', label: '==' },
                            { value: '!=', label: '!=' },
                            { value: 'triggered', label: 'Trigger' },
                          ]}
                          onChange={(v) => {
                            const next = tr.conditions.map((item, j) => (j === ci ? { ...item, op: v as AnimatorCondition['op'] } : item));
                            updateTr({ conditions: next });
                          }}
                        />
                        {c.op !== 'triggered' && (
                          typeof c.value === 'boolean' || ctrl.parameters.find((p) => p.name === c.param)?.type === 'bool' ? (
                            <input
                              type="checkbox"
                              checked={Boolean(c.value)}
                              onChange={(e) => {
                                const next = tr.conditions.map((item, j) => (j === ci ? { ...item, value: e.target.checked } : item));
                                updateTr({ conditions: next });
                              }}
                            />
                          ) : (
                            <input
                              type="number"
                              className="num"
                              style={{ width: 48 }}
                              step={0.1}
                              value={Number(c.value) || 0}
                              onChange={(e) => {
                                const next = tr.conditions.map((item, j) => (j === ci ? { ...item, value: Number(e.target.value) || 0 } : item));
                                updateTr({ conditions: next }, true);
                              }}
                            />
                          )
                        )}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Column 3: Blend Trees (1D / 2D) */}
        <div className="mecanim-col">
          {ctrl.blendTrees.length === 0 && (
            <div className="mecanim-card">
              <div className="mecanim-card-head">
                <strong>Blend Trees (1D / 2D)</strong>
              </div>
              <p className="muted" style={{ fontSize: 11.5, margin: '4px 0 8px' }}>
                Crie Blend Trees para misturar suavemente Idle, Walk e Run conforme velocidade ou direção.
              </p>
              <button type="button" className="btn small primary" onClick={addBlendTree}>
                <PrismIcons.Plus size={11} /> Criar Blend Tree
              </button>
            </div>
          )}

          {ctrl.blendTrees.map((bt) => {
            const updateBt = (patch: Partial<BlendTreeData>, coalesce = false) => {
              commit({
                ...ctrl,
                blendTrees: ctrl.blendTrees.map((b) => (b.id === bt.id ? { ...b, ...patch } : b)),
              }, coalesce);
            };
            const numericParams = ctrl.parameters.filter((p) => p.type === 'float' || p.type === 'int');
            return (
              <div key={bt.id} className="mecanim-card">
                <div className="mecanim-card-head">
                  <input
                    className="input"
                    style={{ height: 22, fontSize: 11.5, fontWeight: 600, flex: 1 }}
                    value={bt.name}
                    onChange={(e) => updateBt({ name: e.target.value }, true)}
                  />
                  <button
                    type="button"
                    className="btn tiny icon"
                    onClick={() => commit({ ...ctrl, blendTrees: ctrl.blendTrees.filter((b) => b.id !== bt.id) })}
                  >
                    <PrismIcons.Trash size={10} />
                  </button>
                </div>

                <div className="mecanim-row-2">
                  <SelectField
                    size="sm"
                    value={bt.blendType}
                    options={[
                      { value: '1d', label: 'Blend 1D' },
                      { value: '2d_directional', label: '2D Direcional' },
                      { value: '2d_cartesian', label: '2D Cartesiano' },
                    ]}
                    onChange={(v) => updateBt({ blendType: v as BlendTreeData['blendType'] })}
                  />
                  <SelectField
                    size="sm"
                    value={bt.paramX}
                    options={numericParams.map((p) => ({ value: p.name, label: `X: ${p.name}` }))}
                    onChange={(v) => updateBt({ paramX: v })}
                  />
                </div>

                {bt.blendType !== '1d' && (
                  <SelectField
                    size="sm"
                    value={bt.paramY ?? ''}
                    options={[
                      { value: '', label: 'Parâmetro Y…' },
                      ...numericParams.map((p) => ({ value: p.name, label: `Y: ${p.name}` })),
                    ]}
                    onChange={(v) => updateBt({ paramY: v || undefined })}
                  />
                )}

                <div className="mecanim-list">
                  {bt.motions.map((m, mi) => {
                    const updateChild = (patch: Partial<BlendTreeChild>, coalesce = false) => {
                      updateBt({
                        motions: bt.motions.map((item, j) => (j === mi ? { ...item, ...patch } : item)),
                      }, coalesce);
                    };
                    return (
                      <div key={m.id} className="mecanim-bt-row">
                        <SelectField
                          size="sm"
                          style={{ flex: 1 }}
                          value={m.actionId ?? ''}
                          options={[
                            { value: '', label: '— Selecionar Clipe —' },
                            ...actions.map((a) => ({ value: a.id, label: a.name })),
                          ]}
                          onChange={(v) => updateChild({ actionId: v || null })}
                        />
                        {bt.blendType === '1d' ? (
                          <input
                            type="number"
                            className="num"
                            style={{ width: 52 }}
                            step={0.25}
                            title="Threshold"
                            value={m.threshold}
                            onChange={(e) => updateChild({ threshold: Number(e.target.value) || 0 }, true)}
                          />
                        ) : (
                          <>
                            <input
                              type="number"
                              className="num"
                              style={{ width: 42 }}
                              step={0.2}
                              value={m.position[0]}
                              onChange={(e) => updateChild({ position: [Number(e.target.value) || 0, m.position[1]] }, true)}
                            />
                            <input
                              type="number"
                              className="num"
                              style={{ width: 42 }}
                              step={0.2}
                              value={m.position[1]}
                              onChange={(e) => updateChild({ position: [m.position[0], Number(e.target.value) || 0] }, true)}
                            />
                          </>
                        )}
                        <button
                          type="button"
                          className="btn tiny icon"
                          onClick={() => updateBt({ motions: bt.motions.filter((_, j) => j !== mi) })}
                        >
                          <PrismIcons.Trash size={10} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="btn small"
                  onClick={() =>
                    updateBt({
                      motions: [
                        ...bt.motions,
                        {
                          id: uid('btc_'),
                          actionId: actions[0]?.id ?? '',
                          threshold: bt.motions.length * 2.5,
                          position: [0, 0],
                          speed: 1,
                        },
                      ],
                    })
                  }
                >
                  <PrismIcons.Plus size={11} /> + Clipe ao Blend Tree
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
