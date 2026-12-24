import { useEffect, useMemo, useState } from 'react';
import {
  Bone, Box, Camera, ChevronDown, ChevronUp, Circle, Diamond, Eye, EyeOff,
  Film, Globe, Image as ImageIcon, Layers, Lock, Palette, Plus, RotateCcw,
  Shirt, Sparkles, Sun, Trash2, Unlock, Video, Wind,
} from 'lucide-react';
import type { ExpressionWeights, ModifierData, ObjectKind, SceneObject } from '../../types';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import { deg, rad } from '../../lib/utils';
import { applyHandPose, boneLabel, HAND_POSES } from '../../engine/rig/humanoid';
import { MODIFIER_LABELS } from '../../engine/modifiers/modifiers';
import {
  normalizeMaterialStyle,
  normalizeObjectMotionStyle,
  normalizeProjectStyle,
} from '../../engine/style/animationStyle';
import { CameraInspector } from './CameraInspector';
import { StyleInspector } from './StyleInspector';
import {
  ColorField, Field, NumberField, Section, SelectField, SliderField, Tabs, TextField,
  Toggle, ToggleRow, Vec3Field,
} from '../ui/controls';

type Tab = 'object' | 'camera' | 'material' | 'style' | 'scene' | 'render';

const KIND_LABELS: Record<ObjectKind, string> = {
  mesh: 'Malha',
  light: 'Luz',
  camera: 'Câmera',
  armature: 'Armadura',
  particles: 'Partículas',
  cloth: 'Tecido',
  hair: 'Cabelo',
  group: 'Grupo',
  empty: 'Vazio',
};

const EXPRESSION_LABELS: Array<{ key: keyof ExpressionWeights; label: string }> = [
  { key: 'smile', label: 'Sorriso' },
  { key: 'frown', label: 'Tristeza' },
  { key: 'blink', label: 'Piscar' },
  { key: 'jawOpen', label: 'Abrir boca' },
  { key: 'browRaise', label: 'Sobrancelhas' },
  { key: 'squint', label: 'Semicerrar olhos' },
];

function ObjectGlyph({ kind, size = 15 }: { kind: ObjectKind; size?: number }) {
  switch (kind) {
    case 'mesh': return <Box size={size} />;
    case 'light': return <Sun size={size} />;
    case 'camera': return <Camera size={size} />;
    case 'armature': return <Bone size={size} />;
    case 'particles': return <Sparkles size={size} />;
    case 'cloth': return <Shirt size={size} />;
    case 'hair': return <Wind size={size} />;
    case 'group': return <Layers size={size} />;
    default: return <Circle size={size - 2} />;
  }
}

export function Inspector({ onRenderImage, onRenderVideo }: { onRenderImage: () => void; onRenderVideo: () => void }) {
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const workspace = useStudio((s) => s.workspace);
  const setWorkspace = useStudio((s) => s.setWorkspace);
  const updateObject = useStudio((s) => s.updateObject);
  const setTransform = useStudio((s) => s.setTransform);
  const keyframeObject = useStudio((s) => s.keyframeObject);
  const keyframeBone = useStudio((s) => s.keyframeBone);
  const setBonePose = useStudio((s) => s.setBonePose);
  const resetPose = useStudio((s) => s.resetPose);
  const setBone = useStudio((s) => s.setBone);
  const setExpression = useStudio((s) => s.setExpression);
  const toggleVisible = useStudio((s) => s.toggleVisible);
  const toggleLock = useStudio((s) => s.toggleLock);
  const setObjectPhysics = useStudio((s) => s.setObjectPhysics);
  const addModifier = useStudio((s) => s.addModifier);
  const updateModifier = useStudio((s) => s.updateModifier);
  const removeModifier = useStudio((s) => s.removeModifier);
  const moveModifier = useStudio((s) => s.moveModifier);
  const addMaterial = useStudio((s) => s.addMaterial);
  const updateMaterial = useStudio((s) => s.updateMaterial);
  const deleteMaterial = useStudio((s) => s.deleteMaterial);
  const assignMaterial = useStudio((s) => s.assignMaterial);
  const setActiveMaterial = useStudio((s) => s.setActiveMaterial);
  const activeMaterialId = useStudio((s) => s.activeMaterialId);
  const addCollection = useStudio((s) => s.addCollection);
  const renameCollection = useStudio((s) => s.renameCollection);
  const toggleCollection = useStudio((s) => s.toggleCollection);
  const deleteCollection = useStudio((s) => s.deleteCollection);
  const updateRender = useStudio((s) => s.updateRender);
  const updateEnvironment = useStudio((s) => s.updateEnvironment);
  const updatePhysics = useStudio((s) => s.updatePhysics);
  const updateMaterialStyle = useStudio((s) => s.updateMaterialStyle);
  const updateObjectMotionStyle = useStudio((s) => s.updateObjectMotionStyle);
  const cameraView = useStudio((s) => s.cameraView);
  const setCameraView = useStudio((s) => s.setCameraView);
  const [tab, setTab] = useState<Tab>('object');
  const [handSide, setHandSide] = useState<'L' | 'R'>('L');

  const obj = useMemo(
    () => project?.objects.find((o) => o.id === selection.objectIds[0]) ?? null,
    [project, selection.objectIds],
  );
  const material = useMemo(
    () => project?.materials.find((m) => m.id === (activeMaterialId ?? project.materials[0]?.id)) ?? null,
    [project, activeMaterialId],
  );

  useEffect(() => {
    if (workspace === 'shading' || workspace === 'nodes') setTab('material');
    else if (workspace === 'render') setTab('render');
    else if (workspace === 'fx' || workspace === 'rig' || workspace === 'model' || workspace === 'sculpt' || workspace === 'animate') setTab('object');
  }, [workspace]);

  if (!project) return null;

  const KeyBtn = ({ path, title }: { path: string; title?: string }) => (
    <button
      type="button"
      className="key-diamond-btn"
      title={title ?? `Inserir keyframe · ${path}`}
      onClick={() => obj && keyframeObject(obj.id, [path])}
    >
      <Diamond size={10} />
    </button>
  );

  const setT = (patch: Partial<SceneObject['transform']>) => {
    if (!obj) return;
    setTransform(obj.id, { ...obj.transform, ...patch }, true);
  };

  const addMod = (type: ModifierData['type']) => { if (obj) addModifier(obj.id, type); };

  const modifierOptions = Object.entries(MODIFIER_LABELS)
    .filter(([k]) => k !== 'bevel')
    .map(([value, label]) => ({ value, label }));

  const modifierParams = (mod: ModifierData) => {
    const p = mod.params;
    const set = (patch: Record<string, any>) => obj && updateModifier(obj.id, mod.id, { params: { ...p, ...patch } }, true);
    switch (mod.type) {
      case 'subdivision':
        return (<>
          <Field label="Níveis"><NumberField value={Number(p.levels)} step={1} min={1} max={3} precision={0} onChange={(v) => set({ levels: v })} /></Field>
          <ToggleRow label="Suavizar" on={Boolean(p.smooth)} onChange={(v) => set({ smooth: v })} />
        </>);
      case 'mirror':
        return (<>
          <Field label="Eixo"><SelectField value={String(p.axis)} onChange={(v) => set({ axis: v })} options={[{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }]} /></Field>
          <ToggleRow label="Fundir na emenda" on={Boolean(p.merge)} onChange={(v) => set({ merge: v })} />
        </>);
      case 'array':
        return (<>
          <Field label="Quantidade"><NumberField value={Number(p.count)} step={1} min={1} max={200} precision={0} onChange={(v) => set({ count: v })} /></Field>
          <Field label="Deslocamento"><Vec3Field value={[Number(p.offsetX), Number(p.offsetY), Number(p.offsetZ)]} step={0.1} onChange={(v) => set({ offsetX: v[0], offsetY: v[1], offsetZ: v[2] })} /></Field>
        </>);
      case 'solidify':
        return (<>
          <Field label="Espessura"><NumberField value={Number(p.thickness)} step={0.01} onChange={(v) => set({ thickness: v })} /></Field>
          <Field label="Deslocamento"><NumberField value={Number(p.offset)} step={0.05} onChange={(v) => set({ offset: v })} /></Field>
        </>);
      case 'displace':
        return (<>
          <Field label="Força"><NumberField value={Number(p.strength)} step={0.01} onChange={(v) => set({ strength: v })} /></Field>
          <Field label="Escala"><NumberField value={Number(p.scale)} step={0.05} onChange={(v) => set({ scale: v })} /></Field>
          <Field label="Semente"><NumberField value={Number(p.seed)} step={1} precision={0} onChange={(v) => set({ seed: v })} /></Field>
          <Field label="Oitavas"><NumberField value={Number(p.octaves)} step={1} min={1} max={6} precision={0} onChange={(v) => set({ octaves: v })} /></Field>
        </>);
      case 'smooth':
        return (<>
          <Field label="Fator"><NumberField value={Number(p.factor)} step={0.05} min={0} max={1} onChange={(v) => set({ factor: v })} /></Field>
          <Field label="Iterações"><NumberField value={Number(p.iterations)} step={1} min={1} max={10} precision={0} onChange={(v) => set({ iterations: v })} /></Field>
        </>);
      default: return null;
    }
  };

  const armature = obj?.kind === 'armature' ? obj.armature : null;
  const bones = armature?.bones ?? [];
  const boneDepth = (parentId: string | null): number => {
    let d = 0, cur = parentId;
    while (cur) { d++; cur = bones.find((b) => b.id === cur)?.parentId ?? null; }
    return d;
  };
  const selectedBone = selection.boneId ? bones.find((b) => b.id === selection.boneId) : null;

  const applyPreset = (preset: string) => {
    if (!obj?.armature) return;
    const arm = structuredClone(obj.armature);
    const p = HAND_POSES[preset] ?? HAND_POSES.relaxado;
    const curls: Record<string, number> = {};
    for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
      curls[f] = p.curl !== undefined ? (f === 'thumb' ? (p.thumb ?? p.curl) : p.curl) : (p[f] ?? 0);
    }
    applyHandPose(arm, handSide, curls, p.spread ?? 0.1);
    updateObject(obj.id, { armature: arm }, false);
  };

  return (
    <div className="panel inspector">
      <div className="panel-head inspector-head">
        <span className="panel-head-title">Inspector</span>
        <span className="spacer" />
        {obj && (
          <span className={`inspector-kind-label kind-${obj.kind}`}>
            {KIND_LABELS[obj.kind]}
          </span>
        )}
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: 'object', label: 'Objeto', icon: <Box size={12} /> },
          { value: 'camera', label: 'Câmera', icon: <Camera size={12} /> },
          { value: 'material', label: 'Material', icon: <Palette size={12} /> },
          { value: 'style', label: 'Estilo', icon: <Sparkles size={12} /> },
          { value: 'scene', label: 'Cena', icon: <Globe size={12} /> },
          { value: 'render', label: 'Render', icon: <Film size={12} /> },
        ]}
      />

      <div className="inspector-body">
        {tab === 'style' && <StyleInspector />}

        {tab === 'camera' && (obj?.kind === 'camera' && obj.camera ? (
          <CameraInspector obj={obj} project={project} onRenderImage={onRenderImage} onRenderVideo={onRenderVideo} />
        ) : (
          <div className="empty-note inspector-empty">
            <Camera size={22} className="empty-icon" />
            <p>Selecione uma câmera na cena para editar lente, foco, exposição, enquadramento e movimento.</p>
          </div>
        ))}

        {tab === 'object' && (!obj ? (
          <div className="empty-note inspector-empty">
            <Box size={22} className="empty-icon" />
            <p>
              Nenhum objeto selecionado.<br />
              Selecione na hierarquia ou no viewport. Use <b>Adicionar</b> para criar malhas,
              luzes, câmeras, esqueletos e sistemas de simulação.
            </p>
          </div>
        ) : (
          <>
            <div className="inspector-hero">
              <div className={`inspector-hero-icon kind-${obj.kind}`}>
                <ObjectGlyph kind={obj.kind} size={16} />
              </div>
              <div className="inspector-hero-info">
                <input
                  className="inspector-hero-name"
                  value={obj.name}
                  aria-label="Nome do objeto"
                  onChange={(e) => updateObject(obj.id, { name: e.target.value }, true)}
                />
                <span className="inspector-hero-sub">
                  {KIND_LABELS[obj.kind]}
                  {obj.kind === 'mesh' && obj.mesh && (
                    <>
                      <span aria-hidden="true"> · </span>
                      {Math.round(obj.mesh.positions.length / 3).toLocaleString('pt-BR')} verts
                    </>
                  )}
                </span>
              </div>
              <div className="inspector-hero-actions">
                <button
                  type="button"
                  className={`inspector-action-btn${!obj.visible ? ' is-off' : ''}`}
                  title={obj.visible ? 'Ocultar objeto' : 'Mostrar objeto'}
                  onClick={() => toggleVisible(obj.id)}
                >
                  {obj.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>
                <button
                  type="button"
                  className={`inspector-action-btn${obj.locked ? ' is-locked' : ''}`}
                  title={obj.locked ? 'Desbloquear objeto' : 'Bloquear objeto'}
                  onClick={() => toggleLock(obj.id)}
                >
                  {obj.locked ? <Lock size={13} /> : <Unlock size={13} />}
                </button>
                <button
                  type="button"
                  className="inspector-action-btn"
                  title="Redefinir transformação"
                  onClick={() => setTransform(obj.id, { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, false)}
                >
                  <RotateCcw size={13} />
                </button>
              </div>
            </div>

            <Section title="Relação">
              <Field label="Coleção">
                <SelectField
                  value={obj.collectionId}
                  onChange={(v) => updateObject(obj.id, { collectionId: v })}
                  options={project.collections.map((c) => ({ value: c.id, label: c.name, swatch: c.color }))}
                />
              </Field>
              <Field label="Pai">
                <SelectField
                  value={obj.parentId ?? ''}
                  onChange={(v) => useStudio.getState().setParent(obj.id, v || null)}
                  options={[
                    { value: '', label: 'Nenhum' },
                    ...project.objects
                      .filter((o) => o.id !== obj.id)
                      .map((o) => ({ value: o.id, label: o.name, hint: KIND_LABELS[o.kind] })),
                  ]}
                />
              </Field>
            </Section>

            <Section title="Transformação" right={<KeyBtn path="position" />}>
              <Field label="Posição"><Vec3Field value={obj.transform.position} step={0.05} onChange={(v) => setT({ position: v })} /></Field>
              <Field label="Rotação"><Vec3Field value={[deg(obj.transform.rotation[0]), deg(obj.transform.rotation[1]), deg(obj.transform.rotation[2])]} step={1} precision={1} onChange={(v) => setT({ rotation: [rad(v[0]), rad(v[1]), rad(v[2])] })} /></Field>
              <Field label="Escala"><Vec3Field value={obj.transform.scale} step={0.01} onChange={(v) => setT({ scale: v })} /></Field>
            </Section>

            {!obj.parentId && ['mesh', 'armature', 'empty', 'group'].includes(obj.kind) && (() => {
              const isFloor = obj.kind === 'mesh' && (obj.mesh?.primitive === 'plane' || obj.mesh?.primitive === 'grid');
              const isStatic = Boolean(obj.physics?.isStatic ?? isFloor);
              const gravityOn = obj.physics?.gravity ?? !isStatic;
              const rigidOn = Boolean(obj.physics?.enabled ?? !isStatic);
              const massVal = obj.physics?.mass ?? (isStatic ? 0 : 1);
              return (
                <Section title="Física & Gravidade">
                  <ToggleRow
                    label="Gravidade"
                    hint={isStatic ? 'Desativada em objeto estático' : 'Cai até colidir com uma superfície'}
                    on={gravityOn}
                    onChange={(v) => setObjectPhysics(obj.id, { gravity: v })}
                  />
                  <ToggleRow
                    label="Estático (chão / colisão)"
                    hint="Não cai e serve de superfície"
                    on={isStatic}
                    onChange={(v) => setObjectPhysics(obj.id, { isStatic: v })}
                  />
                  <ToggleRow
                    label="Corpo rígido (física)"
                    hint="Colisão e impulsos"
                    on={rigidOn}
                    onChange={(v) => setObjectPhysics(obj.id, { enabled: v })}
                  />
                  {!isStatic && (
                    <SliderField
                      label="Massa"
                      value={Math.max(0.1, massVal)}
                      min={0.1}
                      max={50}
                      step={0.1}
                      onChange={(v) => setObjectPhysics(obj.id, { mass: v }, true)}
                    />
                  )}
                </Section>
              );
            })()}

            {obj.kind === 'mesh' && obj.mesh && (
              <>
                <Section title="Malha">
                  <div className="inspector-stat-pair">
                    <div className="inspector-stat">
                      <span>Vértices</span>
                      <b>{Math.round(obj.mesh.positions.length / 3).toLocaleString('pt-BR')}</b>
                    </div>
                    <div className="inspector-stat">
                      <span>Faces</span>
                      <b>{obj.mesh.faces.length.toLocaleString('pt-BR')}</b>
                    </div>
                  </div>
                  <Field label="Material">
                    <SelectField
                      value={obj.mesh.materialId ?? ''}
                      onChange={(v) => assignMaterial(obj.id, v)}
                      options={project.materials.map((m) => ({ value: m.id, label: m.name, swatch: m.color }))}
                    />
                  </Field>
                  <div className="row" style={{ gap: 6 }}>
                    <button className="btn small" style={{ flex: 1 }} onClick={() => setWorkspace('model')}>Editar malha</button>
                    <button className="btn small" style={{ flex: 1 }} onClick={() => setWorkspace('sculpt')}>Esculpir</button>
                  </div>
                </Section>

                <Section
                  title={`Modificadores`}
                  right={
                    <SelectField
                      size="xs"
                      align="right"
                      style={{ width: 108 }}
                      value=""
                      placeholder="Adicionar…"
                      onChange={(v) => { if (v) addMod(v as ModifierData['type']); }}
                      options={modifierOptions}
                    />
                  }
                >
                  {(obj.modifiers ?? []).length === 0 ? (
                    <div className="inspector-subtle-note">
                      Nenhum modificador ativo. A pilha é avaliada de cima para baixo.
                    </div>
                  ) : (
                    <div className="mod-stack">
                      {(obj.modifiers ?? []).map((mod) => (
                        <div className={`mod-card${!mod.enabled ? ' disabled' : ''}`} key={mod.id}>
                          <div className="mod-head">
                            <Toggle
                              on={mod.enabled}
                              label={`Ativar ${MODIFIER_LABELS[mod.type]}`}
                              onChange={(v) => updateModifier(obj.id, mod.id, { enabled: v })}
                            />
                            <span className="mod-title">{MODIFIER_LABELS[mod.type]}</span>
                            <button type="button" className="mini" title="Subir" onClick={() => moveModifier(obj.id, mod.id, -1)}><ChevronUp size={12} /></button>
                            <button type="button" className="mini" title="Descer" onClick={() => moveModifier(obj.id, mod.id, 1)}><ChevronDown size={12} /></button>
                            <button type="button" className="mini danger-hover" title="Remover" onClick={() => removeModifier(obj.id, mod.id)}><Trash2 size={12} /></button>
                          </div>
                          <div className="mod-body">{modifierParams(mod)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </Section>

                {obj.skin && (
                  <Section title="Armadura vinculada">
                    <div className="row between">
                      <span className="muted">Esqueleto</span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-2)' }}>
                        {project.objects.find((o) => o.id === obj.skin!.armatureId)?.name ?? '—'}
                      </span>
                    </div>
                    <button className="btn small" onClick={() => {
                      const arm = project.objects.find((o) => o.id === obj.skin!.armatureId);
                      if (arm) { useStudio.getState().setSelection([arm.id]); setWorkspace('rig'); }
                    }}>Selecionar armadura e posar</button>
                  </Section>
                )}
                {obj.skin && (
                  <Section title="Animação facial" defaultOpen={false}>
                    <div className="inspector-subtle-note">
                      Pesos de expressão aplicados à malha. Podem ser animados.
                    </div>
                    {EXPRESSION_LABELS.map((e) => (
                      <div className="inspector-expr-row" key={e.key}>
                        <div className="row between">
                          <span style={{ fontSize: 11, color: 'var(--text-2)' }}>{e.label}</span>
                          <button type="button" className="key-diamond-btn" title="Keyframe de expressão" onClick={() => keyframeObject(obj.id, [`expression.${e.key}`])}><Diamond size={9} /></button>
                        </div>
                        <SliderField value={obj.expressions?.[e.key] ?? 0} min={0} max={1} step={0.01}
                          onChange={(v) => setExpression(obj.id, e.key, v)} />
                      </div>
                    ))}
                  </Section>
                )}

                {(() => {
                  const ms = normalizeObjectMotionStyle(obj.motionStyle);
                  return (
                    <Section title="Movimento & 2D/3D" defaultOpen={false}>
                      <Field label="Passo de frames">
                        <NumberField
                          value={ms.frameStep}
                          min={0}
                          max={12}
                          step={1}
                          precision={0}
                          onChange={(v) => updateObjectMotionStyle(obj.id, { frameStep: Math.max(0, Math.min(12, Math.round(v))) }, false)}
                        />
                      </Field>
                      <div className="inspector-subtle-note">0 = herda o passo global do projeto.</div>
                      <SliderField
                        label="Achatamento 2D (Z)"
                        value={ms.flattenZ}
                        min={0}
                        max={1}
                        step={0.01}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { flattenZ: v })}
                      />
                      <SliderField
                        label="Squash / Stretch"
                        value={ms.squash}
                        min={-0.8}
                        max={0.8}
                        step={0.01}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { squash: v })}
                      />
                      <SliderField
                        label="Arrasto (Smear)"
                        value={ms.smearAmount}
                        min={0}
                        max={1.5}
                        step={0.01}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { smearAmount: v })}
                      />
                      <SliderField
                        label="Ângulo do arrasto"
                        value={ms.smearAngle}
                        min={-180}
                        max={180}
                        step={1}
                        format={(v) => `${Math.round(v)}°`}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { smearAngle: v })}
                      />
                      <SliderField
                        label="Tremor (Boil)"
                        value={ms.boilAmount}
                        min={0}
                        max={0.06}
                        step={0.001}
                        format={(v) => v.toFixed(3)}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { boilAmount: v })}
                      />
                      <SliderField
                        label="Taxa de tremor (FPS)"
                        value={ms.boilRate}
                        min={1}
                        max={24}
                        step={1}
                        format={(v) => `${Math.round(v)} fps`}
                        onChange={(v) => updateObjectMotionStyle(obj.id, { boilRate: Math.round(v) })}
                      />
                    </Section>
                  );
                })()}
              </>
            )}

            {obj.kind === 'light' && obj.light && (
              <Section title="Luz" right={<KeyBtn path="light.intensity" />}>
                <Field label="Tipo">
                  <SelectField
                    value={obj.light.type}
                    onChange={(v) => updateObject(obj.id, { light: { ...obj.light!, type: v as any } })}
                    options={[
                      { value: 'point', label: 'Pontual' },
                      { value: 'directional', label: 'Direcional' },
                      { value: 'spot', label: 'Spot' },
                      { value: 'area', label: 'Área' },
                      { value: 'ambient', label: 'Ambiente' },
                    ]}
                  />
                </Field>
                <Field label="Cor"><ColorField value={obj.light.color} onChange={(v) => updateObject(obj.id, { light: { ...obj.light!, color: v } }, true)} /></Field>
                <SliderField label="Intensidade" value={obj.light.intensity} min={0} max={50} step={0.1}
                  onChange={(v) => updateObject(obj.id, { light: { ...obj.light!, intensity: v } }, true)} />
                {obj.light.type !== 'directional' && obj.light.type !== 'ambient' && (
                  <Field label="Distância"><NumberField value={obj.light.distance} step={0.5} min={0} onChange={(v) => updateObject(obj.id, { light: { ...obj.light!, distance: v } }, true)} /></Field>
                )}
                {obj.light.type === 'spot' && (<>
                  <SliderField label="Ângulo" value={obj.light.angle} min={0.05} max={1.5} step={0.01} onChange={(v) => updateObject(obj.id, { light: { ...obj.light!, angle: v } }, true)} />
                  <SliderField label="Penumbra" value={obj.light.penumbra} min={0} max={1} step={0.01} onChange={(v) => updateObject(obj.id, { light: { ...obj.light!, penumbra: v } }, true)} />
                </>)}
                {obj.light.type === 'area' && (
                  <Field label="Tamanho"><Vec3Field value={[obj.light.width, obj.light.height, 0]} step={0.1} onChange={(v) => updateObject(obj.id, { light: { ...obj.light!, width: v[0], height: v[1] } }, true)} /></Field>
                )}
                <ToggleRow label="Projetar sombras" on={obj.light.castShadow} onChange={(v) => updateObject(obj.id, { light: { ...obj.light!, castShadow: v } })} />
              </Section>
            )}

            {obj.kind === 'camera' && obj.camera && (
              <Section title="Câmera cinematográfica">
                <button className="btn small" style={{ width: '100%' }} onClick={() => setTab('camera')}>
                  <Camera size={12} /> Abrir lente, foco, exposição e movimento
                </button>
                <div className="inspector-subtle-note">
                  A câmera ativa é usada no preview e na renderização. Ajuste a proporção e os guias na aba Câmera.
                </div>
              </Section>
            )}

            {obj.kind === 'armature' && armature && (
              <>
                <Section title="Esqueleto" right={<button className="btn tiny" onClick={() => resetPose(obj.id)}>Redefinir</button>}>
                  <div className="bone-tree">
                    {bones.map((b) => (
                      <div key={b.id} className={`bone-row${selection.boneId === b.id ? ' selected' : ''}`}
                        style={{ paddingLeft: 6 + boneDepth(b.parentId) * 10 }}
                        onClick={() => setBone(b.id)}>
                        <span className="dot" />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{boneLabel(b.name)}</span>
                      </div>
                    ))}
                  </div>
                  {selectedBone && (
                    <div className="bone-inspector-box">
                      <div className="row between" style={{ marginBottom: 6 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text)' }}>{boneLabel(selectedBone.name)}</span>
                        <button className="btn tiny" onClick={() => keyframeBone(obj.id, selectedBone.id)}><Diamond size={9} /> Keyframe</button>
                      </div>
                      <Vec3Field
                        value={[deg(armature.pose[selectedBone.id]?.[0] ?? 0), deg(armature.pose[selectedBone.id]?.[1] ?? 0), deg(armature.pose[selectedBone.id]?.[2] ?? 0)]}
                        step={1} precision={1}
                        onChange={(v) => setBonePose(obj.id, selectedBone.id, [rad(v[0]), rad(v[1]), rad(v[2])], true)} />
                      <div className="row" style={{ marginTop: 7 }}>
                        <button className="btn small" style={{ flex: 1 }} onClick={() => setBonePose(obj.id, selectedBone.id, [0, 0, 0], false)}>Zerar osso</button>
                      </div>
                    </div>
                  )}
                </Section>

                <Section title="Mãos e dedos" defaultOpen>
                  <div className="vp-modes" style={{ marginBottom: 6 }}>
                    <button className={handSide === 'L' ? 'active' : ''} style={{ flex: 1 }} onClick={() => setHandSide('L')}>Esquerda</button>
                    <button className={handSide === 'R' ? 'active' : ''} style={{ flex: 1 }} onClick={() => setHandSide('R')}>Direita</button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                    {Object.keys(HAND_POSES).map((p) => (
                      <button key={p} className="btn small" onClick={() => applyPreset(p)} style={{ textTransform: 'capitalize' }}>{p}</button>
                    ))}
                  </div>
                  <div className="inspector-subtle-note" style={{ marginTop: 4 }}>
                    As poses escrevem rotações nos 15 ossos de cada mão e podem ser keyframadas por osso.
                  </div>
                </Section>
              </>
            )}

            {obj.kind === 'particles' && obj.particles && (
              <Section title="Sistema de partículas">
                <SliderField label="Quantidade" value={obj.particles.count} min={10} max={8000} step={10} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, count: Math.round(v) } }, true)} />
                <SliderField label="Vida" value={obj.particles.lifetime} min={0.2} max={12} step={0.1} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, lifetime: v } }, true)} />
                <SliderField label="Emissão /s" value={obj.particles.rate} min={0} max={2000} step={10} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, rate: v } }, true)} />
                <SliderField label="Velocidade" value={obj.particles.speed} min={0} max={10} step={0.05} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, speed: v } }, true)} />
                <SliderField label="Dispersão" value={obj.particles.spread} min={0} max={2} step={0.01} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, spread: v } }, true)} />
                <SliderField label="Gravidade" value={obj.particles.gravity} min={-5} max={20} step={0.1} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, gravity: v } }, true)} />
                <SliderField label="Tamanho" value={obj.particles.size} min={0.005} max={0.4} step={0.005} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, size: v } }, true)} />
                <SliderField label="Tamanho final" value={obj.particles.sizeEnd} min={0} max={0.4} step={0.005} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, sizeEnd: v } }, true)} />
                <Field label="Emissor">
                  <SelectField
                    value={obj.particles.emitter}
                    onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, emitter: v as any } })}
                    options={[
                      { value: 'point', label: 'Ponto' },
                      { value: 'sphere', label: 'Esfera' },
                      { value: 'box', label: 'Caixa' },
                      { value: 'disc', label: 'Disco' },
                    ]}
                  />
                </Field>
                <Field label="Raio"><NumberField value={obj.particles.radius} step={0.05} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, radius: v } }, true)} /></Field>
                <Field label="Cor inicial"><ColorField value={obj.particles.color} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, color: v } }, true)} /></Field>
                <Field label="Cor final"><ColorField value={obj.particles.colorEnd} onChange={(v) => updateObject(obj.id, { particles: { ...obj.particles!, colorEnd: v } }, true)} /></Field>
              </Section>
            )}

            {obj.kind === 'cloth' && obj.cloth && (
              <Section title="Tecido">
                <SliderField label="Colunas" value={obj.cloth.cols} min={4} max={64} step={1} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, cols: Math.round(v) } })} />
                <SliderField label="Linhas" value={obj.cloth.rows} min={4} max={64} step={1} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, rows: Math.round(v) } })} />
                <Field label="Dimensões"><Vec3Field value={[obj.cloth.width, obj.cloth.height, 0]} step={0.05} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, width: Math.max(0.1, v[0]), height: Math.max(0.1, v[1]) } }, true)} /></Field>
                <SliderField label="Rigidez" value={obj.cloth.stiffness} min={0.1} max={1} step={0.01} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, stiffness: v } }, true)} />
                <SliderField label="Amortecimento" value={obj.cloth.damping} min={0} max={2} step={0.01} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, damping: v } }, true)} />
                <SliderField label="Gravidade" value={obj.cloth.gravity} min={0} max={25} step={0.1} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, gravity: v } }, true)} />
                <SliderField label="Vento" value={obj.cloth.wind} min={0} max={4} step={0.01} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, wind: v } }, true)} />
                <ToggleRow label="Fixar topo" on={obj.cloth.pinTop} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, pinTop: v } })} />
                <ToggleRow label="Fixar cantos" on={obj.cloth.pinCorners} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, pinCorners: v } })} />
                <Field label="Cor"><ColorField value={obj.cloth.color} onChange={(v) => updateObject(obj.id, { cloth: { ...obj.cloth!, color: v } })} /></Field>
              </Section>
            )}

            {obj.kind === 'hair' && obj.hair && (
              <Section title="Cabelo">
                <SliderField label="Fios" value={obj.hair.strands} min={20} max={2000} step={10} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, strands: Math.round(v) } })} />
                <SliderField label="Segmentos" value={obj.hair.segments} min={3} max={24} step={1} format={(v) => String(Math.round(v))} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, segments: Math.round(v) } })} />
                <SliderField label="Comprimento" value={obj.hair.length} min={0.05} max={1.5} step={0.01} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, length: v } }, true)} />
                <SliderField label="Raio do couro" value={obj.hair.radius} min={0.02} max={0.4} step={0.005} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, radius: v } }, true)} />
                <SliderField label="Rigidez" value={obj.hair.stiffness} min={0.05} max={1} step={0.01} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, stiffness: v } }, true)} />
                <SliderField label="Gravidade" value={obj.hair.gravity} min={0} max={5} step={0.05} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, gravity: v } }, true)} />
                <SliderField label="Vento" value={obj.hair.wind} min={0} max={5} step={0.05} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, wind: v } }, true)} />
                <Field label="Cor"><ColorField value={obj.hair.color} onChange={(v) => updateObject(obj.id, { hair: { ...obj.hair!, color: v } })} /></Field>
              </Section>
            )}

            {obj.kind === 'empty' && (
              <Section title="Vazio">
                <div className="inspector-subtle-note">
                  Use vazios como controles de hierarquia. Objetos filhos herdam a transformação.
                </div>
              </Section>
            )}
          </>
        ))}

        {tab === 'material' && (
          <>
            <Section title="Materiais" right={<button className="btn tiny" onClick={addMaterial}><Plus size={10} /> Novo</button>}>
              <div className="material-list">
                {project.materials.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`material-row${material?.id === m.id ? ' active' : ''}`}
                    onClick={() => setActiveMaterial(m.id)}
                  >
                    <span className="material-row-swatch" style={{ background: m.color }} />
                    <span className="material-row-name">{m.name}</span>
                    {project.materials.length > 1 && (
                      <span
                        className="material-row-del"
                        role="button"
                        tabIndex={0}
                        title="Excluir material"
                        onClick={(e) => { e.stopPropagation(); deleteMaterial(m.id); }}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); deleteMaterial(m.id); } }}
                      >
                        <Trash2 size={11} />
                      </span>
                    )}
                  </button>
                ))}
                {project.materials.length === 0 && <div className="inspector-subtle-note">Nenhum material.</div>}
              </div>
            </Section>

            {material && (
              <>
                <Section title="Propriedades PBR">
                  <Field label="Nome"><TextField value={material.name} onChange={(v) => updateMaterial(material.id, { name: v }, true)} /></Field>
                  <Field label="Cor base"><ColorField value={material.color} onChange={(v) => updateMaterial(material.id, { color: v }, true)} /></Field>
                  <SliderField label="Rugosidade" value={material.roughness} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { roughness: v }, true)} />
                  <SliderField label="Metalicidade" value={material.metallic} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { metallic: v }, true)} />
                  <Field label="Emissão"><ColorField value={material.emissive} onChange={(v) => updateMaterial(material.id, { emissive: v }, true)} /></Field>
                  <SliderField label="Força emissiva" value={material.emissiveIntensity} min={0} max={5} step={0.05} onChange={(v) => updateMaterial(material.id, { emissiveIntensity: v }, true)} />
                  <SliderField label="Opacidade" value={material.opacity} min={0} max={1} step={0.01} onChange={(v) => updateMaterial(material.id, { opacity: v, transparent: v < 1 }, true)} />
                  <ToggleRow label="Faces duplas" on={material.doubleSided} onChange={(v) => updateMaterial(material.id, { doubleSided: v })} />
                  <ToggleRow label="Sombreamento plano" on={material.flatShading} onChange={(v) => updateMaterial(material.id, { flatShading: v })} />
                  <ToggleRow label="Arame" on={material.wireframe} onChange={(v) => updateMaterial(material.id, { wireframe: v })} />
                </Section>
                {(() => {
                  const matStyle = normalizeMaterialStyle(material.style);
                  const projStyle = normalizeProjectStyle(project.style);
                  const showStylized = matStyle.shaderModel !== 'pbr' || projStyle.shadingOverride !== 'material';
                  return (
                    <>
                      <Section title="Estilo & Sombreamento">
                        <Field label="Modelo de shader">
                          <SelectField
                            value={matStyle.shaderModel}
                            onChange={(v) => updateMaterialStyle(material.id, { shaderModel: v as 'pbr' | 'cel' | 'flat2d' }, false)}
                            options={[
                              { value: 'pbr', label: 'PBR (Físico)' },
                              { value: 'cel', label: 'Cel / Toon' },
                              { value: 'flat2d', label: '2D Plano' },
                            ]}
                          />
                        </Field>
                        {showStylized && (
                          <>
                            <SliderField
                              label="Bandas toon"
                              value={matStyle.toonBands}
                              min={1}
                              max={8}
                              step={1}
                              format={(v) => String(Math.round(v))}
                              onChange={(v) => updateMaterialStyle(material.id, { toonBands: Math.round(v) })}
                            />
                            <SliderField
                              label="Limiar cel"
                              value={matStyle.toonThreshold}
                              min={0}
                              max={1}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { toonThreshold: v })}
                            />
                            <SliderField
                              label="Suavidade cel"
                              value={matStyle.toonSoftness}
                              min={0.001}
                              max={0.4}
                              step={0.005}
                              format={(v) => v.toFixed(3)}
                              onChange={(v) => updateMaterialStyle(material.id, { toonSoftness: v })}
                            />
                            <SliderField
                              label="Wrap de luz"
                              value={matStyle.lightWrap}
                              min={0}
                              max={1}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { lightWrap: v })}
                            />
                            <Field label="Cor da sombra">
                              <ColorField value={matStyle.shadowColor} onChange={(v) => updateMaterialStyle(material.id, { shadowColor: v })} />
                            </Field>
                            <SliderField
                              label="Força da sombra"
                              value={matStyle.shadowStrength}
                              min={0}
                              max={1}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { shadowStrength: v })}
                            />
                            <Field label="Cor do meio-tom">
                              <ColorField value={matStyle.midtoneColor} onChange={(v) => updateMaterialStyle(material.id, { midtoneColor: v })} />
                            </Field>
                            <SliderField
                              label="Força do meio-tom"
                              value={matStyle.midtoneStrength}
                              min={0}
                              max={1}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { midtoneStrength: v })}
                            />
                            <Field label="Tinta da luz">
                              <ColorField value={matStyle.lightTint} onChange={(v) => updateMaterialStyle(material.id, { lightTint: v })} />
                            </Field>
                            <SliderField
                              label="Brilho especular"
                              value={matStyle.specularStrength}
                              min={0}
                              max={2}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { specularStrength: v })}
                            />
                            <SliderField
                              label="Limiar especular"
                              value={matStyle.specularThreshold}
                              min={0.1}
                              max={0.99}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { specularThreshold: v })}
                            />
                            <SliderField
                              label="Suavidade especular"
                              value={matStyle.specularSoftness}
                              min={0.001}
                              max={0.3}
                              step={0.005}
                              format={(v) => v.toFixed(3)}
                              onChange={(v) => updateMaterialStyle(material.id, { specularSoftness: v })}
                            />
                            <Field label="Cor especular">
                              <ColorField value={matStyle.specularColor} onChange={(v) => updateMaterialStyle(material.id, { specularColor: v })} />
                            </Field>
                            <SliderField
                              label="Contraluz (Rim)"
                              value={matStyle.rimStrength}
                              min={0}
                              max={2}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { rimStrength: v })}
                            />
                            <SliderField
                              label="Limiar rim"
                              value={matStyle.rimThreshold}
                              min={0.1}
                              max={0.99}
                              step={0.01}
                              onChange={(v) => updateMaterialStyle(material.id, { rimThreshold: v })}
                            />
                            <SliderField
                              label="Suavidade rim"
                              value={matStyle.rimSoftness}
                              min={0.001}
                              max={0.4}
                              step={0.005}
                              format={(v) => v.toFixed(3)}
                              onChange={(v) => updateMaterialStyle(material.id, { rimSoftness: v })}
                            />
                            <Field label="Cor rim">
                              <ColorField value={matStyle.rimColor} onChange={(v) => updateMaterialStyle(material.id, { rimColor: v })} />
                            </Field>
                            <SliderField
                              label="Posterização (material)"
                              value={matStyle.colorSteps}
                              min={0}
                              max={24}
                              step={1}
                              format={(v) => (v < 2 ? 'Contínuo' : `${Math.round(v)} níveis`)}
                              onChange={(v) => updateMaterialStyle(material.id, { colorSteps: Math.round(v) })}
                            />
                          </>
                        )}
                      </Section>

                      {showStylized && (
                        <Section title="Halftone, Hachura & Grão" defaultOpen={false}>
                          <SliderField
                            label="Retícula halftone"
                            value={matStyle.halftoneStrength}
                            min={0}
                            max={1}
                            step={0.01}
                            onChange={(v) => updateMaterialStyle(material.id, { halftoneStrength: v })}
                          />
                          <SliderField
                            label="Escala halftone"
                            value={matStyle.halftoneScale}
                            min={6}
                            max={96}
                            step={1}
                            format={(v) => String(Math.round(v))}
                            onChange={(v) => updateMaterialStyle(material.id, { halftoneScale: Math.round(v) })}
                          />
                          <SliderField
                            label="Ângulo halftone"
                            value={matStyle.halftoneAngle}
                            min={-90}
                            max={90}
                            step={1}
                            format={(v) => `${Math.round(v)}°`}
                            onChange={(v) => updateMaterialStyle(material.id, { halftoneAngle: v })}
                          />
                          <SliderField
                            label="Limiar halftone"
                            value={matStyle.halftoneThreshold}
                            min={0}
                            max={1}
                            step={0.01}
                            onChange={(v) => updateMaterialStyle(material.id, { halftoneThreshold: v })}
                          />
                          <Field label="Cor halftone">
                            <ColorField value={matStyle.halftoneColor} onChange={(v) => updateMaterialStyle(material.id, { halftoneColor: v })} />
                          </Field>
                          <SliderField
                            label="Hachura (Ink hatch)"
                            value={matStyle.hatchStrength}
                            min={0}
                            max={1}
                            step={0.01}
                            onChange={(v) => updateMaterialStyle(material.id, { hatchStrength: v })}
                          />
                          <SliderField
                            label="Escala hachura"
                            value={matStyle.hatchScale}
                            min={6}
                            max={96}
                            step={1}
                            format={(v) => String(Math.round(v))}
                            onChange={(v) => updateMaterialStyle(material.id, { hatchScale: Math.round(v) })}
                          />
                          <SliderField
                            label="Ângulo hachura"
                            value={matStyle.hatchAngle}
                            min={-90}
                            max={90}
                            step={1}
                            format={(v) => `${Math.round(v)}°`}
                            onChange={(v) => updateMaterialStyle(material.id, { hatchAngle: v })}
                          />
                          <ToggleRow
                            label="Hachura cruzada"
                            on={matStyle.hatchCross}
                            onChange={(v) => updateMaterialStyle(material.id, { hatchCross: v }, false)}
                          />
                          <Field label="Cor hachura">
                            <ColorField value={matStyle.hatchColor} onChange={(v) => updateMaterialStyle(material.id, { hatchColor: v })} />
                          </Field>
                          <SliderField
                            label="Granulação (material)"
                            value={matStyle.grainStrength}
                            min={0}
                            max={0.5}
                            step={0.01}
                            onChange={(v) => updateMaterialStyle(material.id, { grainStrength: v })}
                          />
                          <SliderField
                            label="Escala do grão"
                            value={matStyle.grainScale}
                            min={4}
                            max={64}
                            step={1}
                            format={(v) => String(Math.round(v))}
                            onChange={(v) => updateMaterialStyle(material.id, { grainScale: Math.round(v) })}
                          />
                        </Section>
                      )}

                      <Section title="Contorno Próprio" defaultOpen={false}>
                        <ToggleRow
                          label="Ativar contorno"
                          on={matStyle.outlineEnabled}
                          onChange={(v) => updateMaterialStyle(material.id, { outlineEnabled: v }, false)}
                        />
                        <Field label="Cor">
                          <ColorField value={matStyle.outlineColor} onChange={(v) => updateMaterialStyle(material.id, { outlineColor: v })} />
                        </Field>
                        <SliderField
                          label="Espessura"
                          value={matStyle.outlineWidth}
                          min={0}
                          max={0.12}
                          step={0.001}
                          format={(v) => v.toFixed(3)}
                          onChange={(v) => updateMaterialStyle(material.id, { outlineWidth: v })}
                        />
                        <SliderField
                          label="Opacidade"
                          value={matStyle.outlineOpacity}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(v) => updateMaterialStyle(material.id, { outlineOpacity: v })}
                        />
                        <SliderField
                          label="Tremor (Jitter)"
                          value={matStyle.outlineJitter}
                          min={0}
                          max={0.04}
                          step={0.001}
                          format={(v) => v.toFixed(3)}
                          onChange={(v) => updateMaterialStyle(material.id, { outlineJitter: v })}
                        />
                      </Section>
                    </>
                  );
                })()}
                <Section title="Textura">
                  <Field label="Imagem">
                    <SelectField
                      value={material.textureId ?? ''}
                      onChange={(v) => updateMaterial(material.id, { textureId: v || null })}
                      options={[{ value: '', label: 'Nenhuma' }, ...project.textures.map((t) => ({ value: t.id, label: t.name }))]}
                    />
                  </Field>
                  {material.textureId && (
                    <>
                      <SliderField label="Escala" value={material.textureScale} min={0.1} max={8} step={0.1} onChange={(v) => updateMaterial(material.id, { textureScale: v }, true)} />
                      <img src={project.textures.find((t) => t.id === material.textureId)?.dataUrl} alt="" style={{ width: '100%', borderRadius: 6, border: '1px solid var(--line)' }} />
                    </>
                  )}
                  <div className="inspector-subtle-note">Texturas são importadas em Arquivos.</div>
                </Section>
                <Section title="Shader">
                  <div className="row between">
                    <span className="muted">Grafo de nós</span>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-2)' }}>
                      {material.nodes ? `${material.nodes.nodes.length} nós` : 'PBR direto'}
                    </span>
                  </div>
                  <button className="btn small" style={{ width: '100%' }} onClick={() => setWorkspace('nodes')}>
                    <Palette size={13} /> Abrir editor de nós
                  </button>
                  {material.nodes && (
                    <button className="btn small" onClick={() => updateMaterial(material.id, { nodes: null })}>Remover grafo e usar PBR</button>
                  )}
                </Section>
                {obj?.kind === 'mesh' && obj.mesh && (
                  <Section title="Atribuição">
                    <button className="btn small" style={{ width: '100%' }} onClick={() => assignMaterial(obj.id, material.id)}>
                      Aplicar ao objeto selecionado
                    </button>
                  </Section>
                )}
              </>
            )}
          </>
        )}

        {tab === 'scene' && (
          <>
            <Section title="Ambiente">
              <Field label="Fundo">
                <SelectField
                  value={project.environment.background}
                  onChange={(v) => updateEnvironment({ background: v as any })}
                  options={[
                    { value: 'gradient', label: 'Gradiente' },
                    { value: 'solid', label: 'Sólido' },
                    { value: 'sky', label: 'Céu' },
                    { value: 'skybox', label: 'Skybox oficial' },
                  ]}
                />
              </Field>
              {project.environment.skybox && (
                <div className="inspector-subtle-note" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="row between">
                    <b style={{ fontSize: 11 }}>{project.environment.skybox.name}</b>
                    <span className="badge mono">{project.environment.skybox.format.toUpperCase()}</span>
                  </div>
                  <SliderField
                    label="Rotação (°)"
                    value={project.environment.skybox.rotation}
                    min={0}
                    max={360}
                    step={1}
                    onChange={(v) => updateEnvironment({ skybox: { ...project.environment.skybox!, rotation: v } }, true)}
                  />
                  <SliderField
                    label="Intensidade"
                    value={project.environment.skybox.intensity}
                    min={0.05}
                    max={3}
                    step={0.05}
                    onChange={(v) => updateEnvironment({ skybox: { ...project.environment.skybox!, intensity: v } }, true)}
                  />
                  {project.environment.skybox.kind === 'model' ? (
                    <SliderField
                      label="Escala do skybox 3D"
                      value={project.environment.skybox.scale || 1}
                      min={0.2}
                      max={5}
                      step={0.05}
                      onChange={(v) => updateEnvironment({ skybox: { ...project.environment.skybox!, scale: v } }, true)}
                    />
                  ) : (
                    <SliderField
                      label="Desfoque"
                      value={project.environment.skybox.blur || 0}
                      min={0}
                      max={1}
                      step={0.02}
                      onChange={(v) => updateEnvironment({ skybox: { ...project.environment.skybox!, blur: v } }, true)}
                    />
                  )}
                  <button
                    type="button"
                    className="btn small danger"
                    onClick={() => updateEnvironment({ background: 'gradient', skybox: null }, false)}
                  >
                    Remover skybox
                  </button>
                </div>
              )}
              <Field label="Cor superior"><ColorField value={project.environment.colorA} onChange={(v) => updateEnvironment({ colorA: v }, true)} /></Field>
              <Field label="Cor inferior"><ColorField value={project.environment.colorB} onChange={(v) => updateEnvironment({ colorB: v }, true)} /></Field>
              <Field label="Luz ambiente"><ColorField value={project.environment.ambientColor} onChange={(v) => updateEnvironment({ ambientColor: v }, true)} /></Field>
              <SliderField label="Intensidade ambiente" value={project.environment.ambientIntensity} min={0} max={2} step={0.01} onChange={(v) => updateEnvironment({ ambientIntensity: v }, true)} />
              <ToggleRow label="Chão" on={project.environment.groundVisible} onChange={(v) => updateEnvironment({ groundVisible: v })} />
              <ToggleRow label="Grade" on={project.environment.gridVisible} onChange={(v) => updateEnvironment({ gridVisible: v })} />
              <Field label="Cor do chão"><ColorField value={project.environment.groundColor} onChange={(v) => updateEnvironment({ groundColor: v }, true)} /></Field>
              <ToggleRow label="Névoa" on={project.environment.fogEnabled} onChange={(v) => updateEnvironment({ fogEnabled: v })} />
              {project.environment.fogEnabled && (<>
                <Field label="Cor da névoa"><ColorField value={project.environment.fogColor} onChange={(v) => updateEnvironment({ fogColor: v }, true)} /></Field>
                <SliderField label="Início" value={project.environment.fogNear} min={0} max={100} step={0.5} onChange={(v) => updateEnvironment({ fogNear: v }, true)} />
                <SliderField label="Fim" value={project.environment.fogFar} min={1} max={300} step={1} onChange={(v) => updateEnvironment({ fogFar: v }, true)} />
              </>)}
            </Section>

            <Section title="Física">
              <ToggleRow label="Simulação ativa" on={project.physics.enabled} onChange={(v) => updatePhysics({ enabled: v })} />
              <SliderField label="Gravidade" value={project.physics.gravity} min={0} max={30} step={0.1} onChange={(v) => updatePhysics({ gravity: v }, true)} />
              <SliderField label="Restituição" value={project.physics.restitution} min={0} max={1} step={0.01} onChange={(v) => updatePhysics({ restitution: v }, true)} />
              <SliderField label="Atrito" value={project.physics.friction} min={0} max={1} step={0.01} onChange={(v) => updatePhysics({ friction: v }, true)} />
              <div className="inspector-subtle-note">Objetos com gravidade caem até colidir com uma superfície real da cena. Sem superfície abaixo, continuam caindo até sair da área.</div>
            </Section>

            <Section title="Coleções" right={<button className="btn tiny" onClick={() => addCollection()}><Plus size={10} /></button>}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {project.collections.map((c) => (
                  <div className="inspector-col-row" key={c.id}>
                    <button
                      type="button"
                      className={`mini${!c.visible ? ' is-off' : ''}`}
                      title={c.visible ? 'Ocultar coleção' : 'Mostrar coleção'}
                      onClick={() => toggleCollection(c.id)}
                    >
                      {c.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                    </button>
                    <span className="col-swatch" style={{ background: c.color }} />
                    <input
                      className="input"
                      style={{ height: 26, flex: 1 }}
                      value={c.name}
                      onChange={(e) => renameCollection(c.id, e.target.value)}
                    />
                    <button
                      type="button"
                      className="mini danger-hover"
                      title="Excluir coleção"
                      onClick={() => deleteCollection(c.id)}
                      disabled={project.collections.length <= 1}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            </Section>
          </>
        )}

        {tab === 'render' && (
          <>
            <Section title="Saída">
              <Field label="Resolução">
                <SelectField
                  value={`${project.render.width}x${project.render.height}`}
                  onChange={(v) => { const [w, h] = v.split('x').map(Number); updateRender({ width: w, height: h }); }}
                  options={[
                    { value: '1920x1080', label: '1920 × 1080', hint: '16:9' },
                    { value: '1280x720', label: '1280 × 720', hint: 'HD' },
                    { value: '3840x2160', label: '3840 × 2160', hint: '4K' },
                    { value: '1080x1920', label: '1080 × 1920', hint: '9:16' },
                    { value: '1080x1080', label: '1080 × 1080', hint: '1:1' },
                  ]}
                />
              </Field>
              <Field label="Taxa de quadros"><NumberField value={project.render.fps} step={1} min={1} max={120} precision={0} onChange={(v) => updateRender({ fps: v })} /></Field>
              <Field label="Intervalo"><Vec3Field value={[project.render.frameStart, project.render.frameEnd, 0]} step={1} precision={0}
                onChange={(v) => updateRender({ frameStart: Math.max(0, v[0]), frameEnd: Math.max(1, v[1]) })} /></Field>
              <ToggleRow label="Fundo transparente" on={project.render.transparent} onChange={(v) => updateRender({ transparent: v })} />
              <Field label="Qualidade">
                <SelectField
                  value={project.render.quality}
                  onChange={(v) => updateRender({ quality: v as any })}
                  options={[
                    { value: 'rascunho', label: 'Rascunho' },
                    { value: 'boa', label: 'Boa' },
                    { value: 'final', label: 'Final' },
                  ]}
                />
              </Field>
            </Section>
            <Section title="Renderizar">
              <button className="btn primary" style={{ width: '100%' }} onClick={onRenderImage}><ImageIcon size={13} /> Imagem PNG</button>
              <button className="btn" style={{ width: '100%' }} onClick={onRenderVideo}><Video size={13} /> Animação WebM</button>
              <div className="inspector-subtle-note">
                A renderização usa a câmera ativa do projeto ou a vista atual, com iluminação,
                materiais, sombras e simulações avaliados no frame.
              </div>
            </Section>
            <Section title="Câmeras">
              {project.objects.filter((o) => o.kind === 'camera').map((c) => (
                <div className="row between" key={c.id}>
                  <span style={{ fontSize: 11.5, color: 'var(--text-2)' }}>{c.name}</span>
                  <button className={`btn tiny${cameraView && selection.objectIds[0] === c.id ? ' active' : ''}`}
                    onClick={() => { useStudio.getState().setSelection([c.id]); setCameraView(true); }}>Ativar</button>
                </div>
              ))}
              {!project.objects.some((o) => o.kind === 'camera') && <div className="inspector-subtle-note">Nenhuma câmera. Adicione em Objeto › Câmera.</div>}
            </Section>
            <Section title="Informações">
              <div className="inspector-stat-pair">
                <div className="inspector-stat"><span>Objetos</span><b>{project.objects.length}</b></div>
                <div className="inspector-stat"><span>Materiais</span><b>{project.materials.length}</b></div>
                <div className="inspector-stat"><span>Ações</span><b>{project.actions.length}</b></div>
                <div className="inspector-stat"><span>Frame atual</span><b>{Math.round(clock.frame)}</b></div>
              </div>
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
