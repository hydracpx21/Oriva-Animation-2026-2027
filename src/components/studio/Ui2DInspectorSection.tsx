import { useStudio } from '../../store/studioStore';
import { isMobileOnlyUiKind, useIsMobileDevice } from '../../lib/uiMode';
import type { SceneObject, Ui2DAnchorPreset } from '../../types';
import { UI2D_ANCHOR_LABELS, UI2D_CONTAINER_KINDS, UI2D_KIND_LABELS } from './Ui2DOverlay';
import {
  ColorField, Field, NumberField, Section, SelectField, SliderField, TextField, Toggle,
} from '../ui/controls';

export function Ui2DInspectorSection({ obj }: { obj: SceneObject }) {
  const project = useStudio((s) => s.project);
  const updateUi2D = useStudio((s) => s.updateUi2D);
  const addUi2D = useStudio((s) => s.addUi2D);
  const isMobileDev = useIsMobileDevice();
  const d = obj.ui2d;
  if (!project || !d) return null;

  const isContainer = UI2D_CONTAINER_KINDS.has(d.kind);
  const hasText = d.kind === 'label' || d.kind === 'button' || d.kind === 'line_edit' || d.kind === 'check_box';
  const hasRange = d.kind === 'progress_bar' || d.kind === 'slider';
  const isMobileControl = isMobileOnlyUiKind(d.kind);
  const targetCandidates = project.objects.filter((o) => !o.ui2d && o.kind !== 'camera' && o.kind !== 'light');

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
        {isMobileControl && (
          <>
            <Field label="Alvo (Player)">
              <SelectField
                value={d.targetObjectId ?? ''}
                onChange={(v) => updateUi2D(obj.id, { targetObjectId: v || null }, false)}
                options={[
                  { value: '', label: 'Player Ativo (Padrão)' },
                  ...targetCandidates.map((o) => ({ value: o.id, label: o.name })),
                ]}
              />
            </Field>
            {(d.kind === 'mobile_joystick' || d.kind === 'mobile_axis_pad') && (
              <Field label="Deadzone (Godot 4)">
                <SliderField
                  value={d.deadzone ?? 0.12}
                  min={0}
                  max={0.45}
                  step={0.01}
                  onChange={(v) => updateUi2D(obj.id, { deadzone: v }, true)}
                />
              </Field>
            )}
            <Field label="Sensibilidade">
              <SliderField
                value={d.sensitivity ?? 1}
                min={0.2}
                max={3}
                step={0.05}
                onChange={(v) => updateUi2D(obj.id, { sensitivity: v }, true)}
              />
            </Field>
            <Field label="Suavização">
              <SliderField
                value={d.smoothing ?? 0.18}
                min={0}
                max={0.9}
                step={0.02}
                onChange={(v) => updateUi2D(obj.id, { smoothing: v }, true)}
              />
            </Field>
            {d.kind === 'mobile_joystick' && (
              <>
                <Field label="Tamanho Knob">
                  <SliderField
                    value={d.knobScale ?? 0.44}
                    min={0.24}
                    max={0.68}
                    step={0.02}
                    onChange={(v) => updateUi2D(obj.id, { knobScale: v }, true)}
                  />
                </Field>
                <Field label="Cor do Knob">
                  <ColorField
                    value={d.knobColor ?? '#4a4e57'}
                    onChange={(v) => updateUi2D(obj.id, { knobColor: v }, true)}
                  />
                </Field>
                <Field label="Setas direcionais">
                  <Toggle
                    on={d.showDirectionArrows !== false}
                    onChange={(v) => updateUi2D(obj.id, { showDirectionArrows: v }, false)}
                  />
                </Field>
                <Field label="Rotacionar Player">
                  <Toggle
                    on={d.rotateToMovement !== false}
                    onChange={(v) => updateUi2D(obj.id, { rotateToMovement: v }, false)}
                  />
                </Field>
                {isMobileDev && (
                  <div style={{ marginTop: 6 }}>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ width: '100%', fontSize: 11 }}
                      onClick={() => addUi2D('mobile_vertical')}
                    >
                      + Adicionar Botões Subir / Descer
                    </button>
                  </div>
                )}
              </>
            )}
            {d.kind === 'mobile_vertical' && (
              <Field label="Modo Vertical">
                <SelectField
                  value={d.verticalMode ?? 'move'}
                  onChange={(v) => updateUi2D(obj.id, { verticalMode: v as 'move' | 'jump' }, false)}
                  options={[
                    { value: 'move', label: 'Subir / Descer Contínuo (Y)' },
                    { value: 'jump', label: 'Pular ao Subir / Descer (Y)' },
                  ]}
                />
              </Field>
            )}
            {d.kind === 'mobile_axis_pad' && (
              <>
                <Field label="Espaço dos Eixos">
                  <SelectField
                    value={d.axisSpace ?? 'world'}
                    onChange={(v) => updateUi2D(obj.id, { axisSpace: v as 'world' | 'camera' }, false)}
                    options={[
                      { value: 'world', label: 'Eixos do Mundo (XYZ)' },
                      { value: 'camera', label: 'Relativo à Câmera' },
                    ]}
                  />
                </Field>
                <Field label="Rotacionar Player">
                  <Toggle
                    on={Boolean(d.rotateToMovement)}
                    onChange={(v) => updateUi2D(obj.id, { rotateToMovement: v }, false)}
                  />
                </Field>
                <Field label="Inverter Eixo Y">
                  <Toggle
                    on={Boolean(d.invertY)}
                    onChange={(v) => updateUi2D(obj.id, { invertY: v }, false)}
                  />
                </Field>
                <Field label="Inverter Eixo Z">
                  <Toggle
                    on={Boolean(d.invertZ)}
                    onChange={(v) => updateUi2D(obj.id, { invertZ: v }, false)}
                  />
                </Field>
              </>
            )}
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
