import type { SceneObject } from '../../types';
import { useStudio } from '../../store/studioStore';
import { Field, NumberField, Section, TextField, Toggle } from '../ui/controls';

function formatPropLabel(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

export function GodotNodeInspectorSection({ obj }: { obj: SceneObject }) {
  const updateObject = useStudio((s) => s.updateObject);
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
