import { useStudio } from '../../store/studioStore';
import type { SceneObject, Ui2DAnchorPreset } from '../../types';
import { UI2D_ANCHOR_LABELS, UI2D_CONTAINER_KINDS, UI2D_KIND_LABELS } from './Ui2DOverlay';
import {
  ColorField, Field, NumberField, Section, SelectField, SliderField, TextField, Toggle,
} from '../ui/controls';

export function Ui2DInspectorSection({ obj }: { obj: SceneObject }) {
  const project = useStudio((s) => s.project);
  const updateUi2D = useStudio((s) => s.updateUi2D);
  const d = obj.ui2d;
  if (!project || !d) return null;

  const isContainer = UI2D_CONTAINER_KINDS.has(d.kind);
  const hasText = d.kind === 'label' || d.kind === 'button' || d.kind === 'line_edit' || d.kind === 'check_box';
  const hasRange = d.kind === 'progress_bar' || d.kind === 'slider';

  return (
    <>
      <Section title={`Controle 2D · ${UI2D_KIND_LABELS[d.kind]}`}>
        {hasText && (
          <Field label={d.kind === 'line_edit' ? 'Valor' : 'Texto'}>
            <TextField
              value={d.text ?? ''}
              onChange={(v) => updateUi2D(obj.id, { text: v }, true)}
              placeholder={d.kind === 'line_edit' ? 'Texto inicial…' : 'Texto…'}
            />
          </Field>
        )}
        {d.kind === 'line_edit' && (
          <Field label="Placeholder">
            <TextField
              value={d.placeholder ?? ''}
              onChange={(v) => updateUi2D(obj.id, { placeholder: v }, true)}
            />
          </Field>
        )}
        {d.kind === 'check_box' && (
          <Field label="Marcado">
            <Toggle
              on={Boolean(d.checked)}
              onChange={(v) => updateUi2D(obj.id, { checked: v }, false)}
            />
          </Field>
        )}
        {hasRange && (
          <>
            <Field label="Mínimo">
              <NumberField value={d.min ?? 0} onChange={(v) => updateUi2D(obj.id, { min: v }, true)} />
            </Field>
            <Field label="Máximo">
              <NumberField value={d.max ?? 100} onChange={(v) => updateUi2D(obj.id, { max: v }, true)} />
            </Field>
            <Field label="Valor">
              <SliderField
                value={d.value ?? 50}
                min={d.min ?? 0}
                max={d.max ?? 100}
                step={1}
                onChange={(v) => updateUi2D(obj.id, { value: v }, true)}
              />
            </Field>
            {d.kind === 'progress_bar' && (
              <Field label="Mostrar %">
                <Toggle
                  on={d.showPercentage !== false}
                  onChange={(v) => updateUi2D(obj.id, { showPercentage: v }, false)}
                />
              </Field>
            )}
            <Field label="Cor destaque">
              <ColorField
                value={d.fillColor ?? '#6366f1'}
                onChange={(v) => updateUi2D(obj.id, { fillColor: v }, true)}
              />
            </Field>
          </>
        )}
        {d.kind === 'texture_rect' && (
          <>
            <Field label="Textura">
              <SelectField
                value={d.textureId ?? ''}
                onChange={(v) => updateUi2D(obj.id, { textureId: v || null }, false)}
                options={[
                  { value: '', label: 'Nenhuma' },
                  ...project.textures.map((t) => ({ value: t.id, label: t.name })),
                ]}
              />
            </Field>
            <Field label="Ajuste">
              <SelectField
                value={d.objectFit ?? 'contain'}
                onChange={(v) => updateUi2D(obj.id, { objectFit: v as 'contain' | 'cover' | 'fill' }, false)}
                options={[
                  { value: 'contain', label: 'Manter proporção' },
                  { value: 'cover', label: 'Preencher (cover)' },
                  { value: 'fill', label: 'Esticar' },
                ]}
              />
            </Field>
          </>
        )}
      </Section>

      <Section title="Layout & Âncoras (Godot 4)">
        <Field label="Âncora">
          <SelectField
            value={d.anchor}
            onChange={(v) => updateUi2D(obj.id, { anchor: v as Ui2DAnchorPreset }, false)}
            options={Object.entries(UI2D_ANCHOR_LABELS).map(([value, label]) => ({ value, label }))}
          />
        </Field>
        <Field label="Posição X">
          <NumberField value={d.offsetX} step={1} onChange={(v) => updateUi2D(obj.id, { offsetX: v }, true)} />
        </Field>
        <Field label="Posição Y">
          <NumberField value={d.offsetY} step={1} onChange={(v) => updateUi2D(obj.id, { offsetY: v }, true)} />
        </Field>
        <Field label="Largura">
          <NumberField value={d.width} min={16} step={1} onChange={(v) => updateUi2D(obj.id, { width: Math.max(16, v) }, true)} />
        </Field>
        <Field label="Altura">
          <NumberField value={d.height} min={16} step={1} onChange={(v) => updateUi2D(obj.id, { height: Math.max(16, v) }, true)} />
        </Field>
        <Field label="Z-Index">
          <NumberField value={d.zIndex ?? 1} step={1} onChange={(v) => updateUi2D(obj.id, { zIndex: Math.round(v) }, true)} />
        </Field>
      </Section>

      {isContainer && (
        <Section title="Container">
          {d.kind === 'grid' && (
            <Field label="Colunas">
              <NumberField
                value={d.columns ?? 2}
                min={1}
                max={12}
                step={1}
                onChange={(v) => updateUi2D(obj.id, { columns: Math.max(1, Math.round(v)) }, true)}
              />
            </Field>
          )}
          {(d.kind === 'vbox' || d.kind === 'hbox' || d.kind === 'grid') && (
            <Field label="Separação (px)">
              <NumberField
                value={d.separation ?? 8}
                min={0}
                step={1}
                onChange={(v) => updateUi2D(obj.id, { separation: Math.max(0, v) }, true)}
              />
            </Field>
          )}
          <Field label="Margem (px)">
            <NumberField
              value={d.padding ?? 8}
              min={0}
              step={1}
              onChange={(v) => updateUi2D(obj.id, { padding: Math.max(0, v) }, true)}
            />
          </Field>
          {(d.kind === 'vbox' || d.kind === 'hbox') && (
            <>
              <Field label="Alinhamento">
                <SelectField
                  value={d.alignItems ?? 'stretch'}
                  onChange={(v) => updateUi2D(obj.id, { alignItems: v as 'start' | 'center' | 'end' | 'stretch' }, false)}
                  options={[
                    { value: 'stretch', label: 'Esticar' },
                    { value: 'start', label: 'Início' },
                    { value: 'center', label: 'Centro' },
                    { value: 'end', label: 'Fim' },
                  ]}
                />
              </Field>
              <Field label="Distribuição">
                <SelectField
                  value={d.justifyContent ?? 'start'}
                  onChange={(v) => updateUi2D(obj.id, { justifyContent: v as 'start' | 'center' | 'end' | 'between' }, false)}
                  options={[
                    { value: 'start', label: 'Início' },
                    { value: 'center', label: 'Centro' },
                    { value: 'end', label: 'Fim' },
                    { value: 'between', label: 'Espaçado' },
                  ]}
                />
              </Field>
            </>
          )}
        </Section>
      )}

      <Section title="Tema & Estilo 2D">
        <Field label="Fundo">
          <ColorField
            value={d.bgColor && d.bgColor.startsWith('#') ? d.bgColor : '#0f172a'}
            onChange={(v) => updateUi2D(obj.id, { bgColor: v }, true)}
          />
        </Field>
        {d.bgColor && d.bgColor !== 'transparent' && (
          <Field label="Fundo transp.">
            <Toggle
              on={false}
              onChange={(checked) => {
                if (checked) updateUi2D(obj.id, { bgColor: 'transparent' }, false);
              }}
            />
          </Field>
        )}
        <Field label="Cor texto">
          <ColorField
            value={d.textColor ?? '#f1f5f9'}
            onChange={(v) => updateUi2D(obj.id, { textColor: v }, true)}
          />
        </Field>
        <Field label="Cor borda">
          <ColorField
            value={d.borderColor && d.borderColor.startsWith('#') ? d.borderColor : '#475569'}
            onChange={(v) => updateUi2D(obj.id, { borderColor: v }, true)}
          />
        </Field>
        <Field label="Espessura borda">
          <NumberField value={d.borderWidth ?? 0} min={0} max={24} step={1} onChange={(v) => updateUi2D(obj.id, { borderWidth: Math.max(0, v) }, true)} />
        </Field>
        <Field label="Raio borda">
          <NumberField value={d.borderRadius ?? 0} min={0} max={999} step={1} onChange={(v) => updateUi2D(obj.id, { borderRadius: Math.max(0, v) }, true)} />
        </Field>
        {(hasText || d.kind === 'progress_bar') && (
          <Field label="Fonte (px)">
            <NumberField value={d.fontSize ?? 14} min={8} max={96} step={1} onChange={(v) => updateUi2D(obj.id, { fontSize: Math.max(8, v) }, true)} />
          </Field>
        )}
        {d.kind === 'label' && (
          <Field label="Alinhar texto">
            <SelectField
              value={d.textAlign ?? 'left'}
              onChange={(v) => updateUi2D(obj.id, { textAlign: v as 'left' | 'center' | 'right' }, false)}
              options={[
                { value: 'left', label: 'Esquerda' },
                { value: 'center', label: 'Centro' },
                { value: 'right', label: 'Direita' },
              ]}
            />
          </Field>
        )}
        <Field label="Opacidade">
          <SliderField value={d.opacity ?? 1} min={0} max={1} step={0.02} onChange={(v) => updateUi2D(obj.id, { opacity: v }, true)} />
        </Field>
      </Section>
    </>
  );
}
