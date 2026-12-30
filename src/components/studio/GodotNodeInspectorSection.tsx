import type { SceneObject } from '../../types';
import { useStudio } from '../../store/studioStore';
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
          <div className="godot-inspector-cat">{meta.category}</div>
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

  return (
    <Section title={`Godot 4 · ${meta.className}`} defaultOpen>
      <div className="godot-inspector-meta">
        <div className="godot-inspector-cat">{meta.category}</div>
        <div className="godot-inspector-inherit">{meta.inheritance.join(' › ')}</div>
        <div className="godot-inspector-desc">{meta.description}</div>
      </div>
      {entries.map(([key, val]) => {
        if (typeof val === 'boolean') {
          return (
            <Field key={key} label={formatPropLabel(key)}>
              <Toggle on={val} onChange={(checked) => setProp(key, checked)} />
            </Field>
          );
        }
        if (typeof val === 'number') {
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
    </Section>
  );
}
