import { useState } from 'react';
import type { SceneObject } from '../../types';
import { useStudio } from '../../store/studioStore';
import { EditorIcon, resolveResourceIconName } from '../ui/EditorIcon';
import { resourceRuntimeEngine } from '../../engine/runtime/ResourceRuntimeEngine';
import { getGodotNodeDef, type GodotNodeGroupKind } from '../../engine/scene/godotNodesCatalog';
import { writeDiskFile } from '../../storage/orviaFsClient';
import {
  ColorField,
  Field,
  NumberField,
  Section,
  SelectField,
  SliderField,
  TextField,
  Toggle,
  ToggleRow,
} from '../ui/controls';

function formatPropLabel(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

export function GodotNodeInspectorSection({ obj }: { obj: SceneObject }) {
  const updateObject = useStudio((s) => s.updateObject);
  const project = useStudio((s) => s.project);
  const [notice, setNotice] = useState<string | null>(null);
  const meta = obj.godotNode;
  if (!meta) return null;

  const props = meta.properties ?? {};
  const entries = Object.entries(props);

  const setProp = (key: string, value: string | number | boolean) => {
    updateObject(
      obj.id,
      {
        godotNode: {
          ...meta,
          properties: {
            ...props,
            [key]: value,
          },
        },
      },
      true,
    );
  };

  if (meta.className === 'Outline3D' || meta.className === 'Outline2D') {
    const enabled = props.enabled !== false;
    const color = typeof props.color === 'string' ? props.color : '#0b0c12';
    const width = typeof props.width === 'number' ? props.width : 0.024;
    const opacity = typeof props.opacity === 'number' ? props.opacity : 1;
    const jitter = typeof props.jitter === 'number' ? props.jitter : 0;
    const targetScope =
      props.targetScope === 'material' || props.targetScope === 'object'
        ? props.targetScope
        : 'global';
    const targetMaterialId = typeof props.targetMaterialId === 'string' ? props.targetMaterialId : '';
    const targetObjectId = typeof props.targetObjectId === 'string' ? props.targetObjectId : '';

    const materials = project?.materials ?? [];
    const meshObjects = (project?.objects ?? []).filter((o) => o.kind === 'mesh');

    return (
      <Section title={`Contorno · ${meta.className}`} defaultOpen>
        <div className="godot-inspector-meta">
          <div className="godot-inspector-cat" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <EditorIcon name={resolveResourceIconName(meta.className)} size={14} />
            <span>{meta.category}</span>
          </div>
          <div className="godot-inspector-desc">{meta.description}</div>
        </div>
        <ToggleRow
          label="Ativar contorno"
          on={enabled}
          onChange={(v) => setProp('enabled', v)}
        />
        <Field label="Aplicar em">
          <SelectField
            value={targetScope}
            onChange={(v) => setProp('targetScope', v)}
            options={[
              { value: 'global', label: 'Global (toda a cena)' },
              { value: 'material', label: 'Material específico' },
              { value: 'object', label: 'Objeto específico' },
            ]}
          />
        </Field>
        {targetScope === 'material' && (
          <Field label="Material">
            <SelectField
              value={targetMaterialId}
              onChange={(v) => setProp('targetMaterialId', v)}
              options={[
                { value: '', label: 'Selecionar material…' },
                ...materials.map((m) => ({ value: m.id, label: m.name })),
              ]}
            />
          </Field>
        )}
        {targetScope === 'object' && (
          <Field label="Objeto">
            <SelectField
              value={targetObjectId}
              onChange={(v) => setProp('targetObjectId', v)}
              options={[
                { value: '', label: 'Selecionar objeto…' },
                ...meshObjects.map((m) => ({ value: m.id, label: m.name })),
              ]}
            />
          </Field>
        )}
        <Field label="Cor do contorno">
          <ColorField value={color} onChange={(v) => setProp('color', v)} />
        </Field>
        <SliderField
          label="Espessura"
          value={width}
          min={0}
          max={0.25}
          step={0.001}
          format={(v) => v.toFixed(3)}
          onChange={(v) => setProp('width', v)}
        />
        <SliderField
          label="Opacidade"
          value={opacity}
          min={0}
          max={1}
          step={0.01}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => setProp('opacity', v)}
        />
        <SliderField
          label="Tremor (Jitter)"
          value={jitter}
          min={0}
          max={0.05}
          step={0.001}
          format={(v) => v.toFixed(3)}
          onChange={(v) => setProp('jitter', v)}
        />
      </Section>
    );
  }

  const runtimeState = resourceRuntimeEngine.getState(obj.id);
  const savePresetToDisk = async () => {
    if (!project) return;
    const safeName = obj.name.replace(/[^a-zA-Z0-9_-]+/g, '_') || meta.className;
    const payload = JSON.stringify(
      {
        version: 1,
        name: obj.name,
        className: meta.className,
        mode: meta.mode,
        category: meta.category,
        domain: meta.domain,
        runtimeBehavior: meta.runtimeBehavior,
        properties: props,
      },
      null,
      2,
    );
    try {
      await writeDiskFile(project.id, `${safeName}.pres`, payload);
      setNotice(`Preset salvo em res://${safeName}.pres`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Falha ao salvar preset.');
    }
  };

  const resetProps = () => {
    const def = getGodotNodeDef(meta.id);
    if (!def?.properties) return;
    updateObject(
      obj.id,
      {
        godotNode: {
          ...meta,
          properties: { ...def.properties },
        },
      },
      true,
    );
    setNotice('Parâmetros restaurados para o padrão.');
  };

  return (
    <Section title={meta.className} defaultOpen>
      <div className="godot-inspector-meta">
        <div className="godot-inspector-cat" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <EditorIcon name={resolveResourceIconName(meta.className, meta.iconKey as GodotNodeGroupKind | undefined, meta.iconName)} size={14} />
          <span>{meta.category}</span>
        </div>
        <div className="godot-inspector-inherit">{meta.inheritance.join(' › ')}</div>
        <div className="godot-inspector-desc">{meta.description}</div>
        {(meta.domain || meta.runtimeBehavior) && (
          <div style={{ fontSize: 10.5, opacity: 0.78, marginTop: 4, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {meta.domain && <span>Domínio: <strong>{meta.domain}</strong></span>}
            {meta.runtimeBehavior && <span>Runtime: <strong>{meta.runtimeBehavior}</strong></span>}
          </div>
        )}
      </div>
      {entries.map(([key, val]) => {
        if (typeof val === 'boolean') {
          return (
            <Field key={key} label={formatPropLabel(key)}>
              <Toggle on={val} onChange={(checked) => setProp(key, checked)} />
            </Field>
          );
        }
        if (typeof val === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(val)) {
          return (
            <Field key={key} label={formatPropLabel(key)}>
              <ColorField value={val} onChange={(hex) => setProp(key, hex)} />
            </Field>
          );
        }
        if (typeof val === 'number') {
          const isUnitFloat =
            /opacity|alpha|weight|density|roughness|metallic|wetness|blend|bias|amount|chance|progress|alert|saturation/i.test(key)
            && val >= 0 && val <= 1;
          if (isUnitFloat) {
            return (
              <SliderField
                key={key}
                label={formatPropLabel(key)}
                value={val}
                min={0}
                max={1}
                step={0.01}
                format={(v) => v.toFixed(2)}
                onChange={(num) => setProp(key, num)}
              />
            );
          }
          return (
            <Field key={key} label={formatPropLabel(key)}>
              <NumberField value={val} step={Math.abs(val) <= 1 ? 0.05 : 1} onChange={(num) => setProp(key, num)} />
            </Field>
          );
        }
        return (
          <Field key={key} label={formatPropLabel(key)}>
            <TextField value={String(val)} onChange={(txt) => setProp(key, txt)} />
          </Field>
        );
      })}
      {meta.runtimeBehavior && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {runtimeState && (
            <div style={{ fontSize: 10.5, opacity: 0.85, display: 'flex', justifyContent: 'space-between' }}>
              <span>Estado ao vivo: <strong>{runtimeState.status}</strong></span>
              <span>Val: {runtimeState.value} · Triggers: {runtimeState.triggers}</span>
            </div>
          )}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-xs"
              onClick={() => {
                resourceRuntimeEngine.trigger(project, obj.id, 'pulse');
                setNotice('Pulso disparado no runtime.');
              }}
            >
              Testar Ação
            </button>
            <button type="button" className="btn-xs" onClick={resetProps}>
              Resetar
            </button>
            <button type="button" className="btn-xs" onClick={() => void savePresetToDisk()}>
              Salvar .pres
            </button>
          </div>
          <div style={{ fontSize: 10, opacity: 0.72, fontFamily: 'monospace' }}>
            API: Resources.Trigger(&quot;{obj.name}&quot;, &quot;pulse&quot;)
          </div>
          {notice && <div style={{ fontSize: 10.5, color: 'var(--accent, #38bdf8)' }}>{notice}</div>}
        </div>
      )}
    </Section>
  );
}
