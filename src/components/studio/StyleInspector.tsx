import { useStudio } from '../../store/studioStore';
import { normalizeProjectStyle } from '../../engine/style/animationStyle';
import type { ProjectStyleSettings } from '../../types';
import {
  ColorField, Field, NumberField, Section, SelectField, SliderField, ToggleRow,
} from '../ui/controls';

export function StyleInspector() {
  const project = useStudio((s) => s.project);
  const updateProjectStyle = useStudio((s) => s.updateProjectStyle);
  const setOrthographic = useStudio((s) => s.setOrthographic);

  if (!project) return null;
  const style = normalizeProjectStyle(project.style);

  const set = (patch: Partial<ProjectStyleSettings>, coalesce = true) => {
    updateProjectStyle(patch, coalesce);
  };

  return (
    <>
      <div className="inspector-subtle-note" style={{ padding: '10px 12px 2px', margin: 0 }}>
        Todos os controles abaixo são manuais. Ajuste iluminação, sombras, contornos, texturas e tempo diretamente na cena.
      </div>

      <Section title="Renderização 2D / 3D">
        <Field label="Dimensão">
          <SelectField
            value={style.dimension}
            onChange={(v) => {
              const dim = v === '2d' ? '2d' : '3d';
              set({ dimension: dim }, false);
              setOrthographic(dim === '2d');
            }}
            options={[
              { value: '3d', label: '3D (Perspectiva)' },
              { value: '2d', label: '2D (Ortográfica)' },
            ]}
          />
        </Field>
        <Field label="Sombreamento">
          <SelectField
            value={style.shadingOverride}
            onChange={(v) => set({ shadingOverride: v as ProjectStyleSettings['shadingOverride'] }, false)}
            options={[
              { value: 'material', label: 'Por material' },
              { value: 'cel', label: 'Cel / Toon (global)' },
              { value: 'flat2d', label: '2D Plano (global)' },
            ]}
          />
        </Field>
      </Section>

      <Section title="Movimento e Tempo">
        <Field label="Passo de frames">
          <NumberField
            value={style.frameStep}
            min={1}
            max={12}
            step={1}
            precision={0}
            onChange={(v) => set({ frameStep: Math.max(1, Math.min(12, Math.round(v))) }, false)}
          />
        </Field>
        <div className="inspector-subtle-note">
          1 = fluido (em 1s), 2 = alterna a cada 2 frames (em 2s), 3 = em 3s. Objetos podem definir passo próprio.
        </div>
        <SliderField
          label="Ebulição de traço (Boil)"
          value={style.motionBoil}
          min={0}
          max={0.05}
          step={0.001}
          format={(v) => v.toFixed(3)}
          onChange={(v) => set({ motionBoil: v })}
        />
        <SliderField
          label="Taxa de ebulição (FPS)"
          value={style.motionBoilFps}
          min={1}
          max={24}
          step={1}
          format={(v) => `${Math.round(v)} fps`}
          onChange={(v) => set({ motionBoilFps: Math.round(v) })}
        />
      </Section>

      <Section title="Contorno Global (Ink)">
        <ToggleRow
          label="Ativar contorno global"
          hint="Malhas com contorno próprio mantêm seus valores"
          on={style.outlineEnabled}
          onChange={(v) => set({ outlineEnabled: v }, false)}
        />
        <Field label="Cor do traço">
          <ColorField value={style.outlineColor} onChange={(v) => set({ outlineColor: v })} />
        </Field>
        <SliderField
          label="Espessura"
          value={style.outlineWidth}
          min={0}
          max={0.12}
          step={0.001}
          format={(v) => v.toFixed(3)}
          onChange={(v) => set({ outlineWidth: v })}
        />
        <SliderField
          label="Opacidade"
          value={style.outlineOpacity}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => set({ outlineOpacity: v })}
        />
        <SliderField
          label="Tremor manual (Jitter)"
          value={style.outlineJitter}
          min={0}
          max={0.04}
          step={0.001}
          format={(v) => v.toFixed(3)}
          onChange={(v) => set({ outlineJitter: v })}
        />
      </Section>

      <Section title="Iluminação e Sombras">
        <ToggleRow
          label="Direção de luz manual"
          hint="Substitui a direção da luz principal da cena"
          on={style.useCustomLight}
          onChange={(v) => set({ useCustomLight: v }, false)}
        />
        {style.useCustomLight && (
          <>
            <SliderField
              label="Azimute"
              value={style.lightAzimuth}
              min={-180}
              max={180}
              step={1}
              format={(v) => `${Math.round(v)}°`}
              onChange={(v) => set({ lightAzimuth: v })}
            />
            <SliderField
              label="Elevação"
              value={style.lightElevation}
              min={-90}
              max={90}
              step={1}
              format={(v) => `${Math.round(v)}°`}
              onChange={(v) => set({ lightElevation: v })}
            />
          </>
        )}
        <Field label="Cor da sombra">
          <ColorField value={style.shadowColor} onChange={(v) => set({ shadowColor: v })} />
        </Field>
        <SliderField
          label="Força da sombra"
          value={style.shadowStrength}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => set({ shadowStrength: v })}
        />
        <Field label="Cor do destaque">
          <ColorField value={style.highlightColor} onChange={(v) => set({ highlightColor: v })} />
        </Field>
        <SliderField
          label="Força do destaque"
          value={style.highlightStrength}
          min={0}
          max={2}
          step={0.01}
          onChange={(v) => set({ highlightStrength: v })}
        />
        <Field label="Cor ambiente">
          <ColorField value={style.ambientColor} onChange={(v) => set({ ambientColor: v })} />
        </Field>
        <SliderField
          label="Elevação ambiente"
          value={style.ambientLift}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => set({ ambientLift: v })}
        />
      </Section>

      <Section title="Cor e Posterização (Tela)" defaultOpen={false}>
        <SliderField
          label="Posterização de cores"
          value={style.posterizeLevels}
          min={0}
          max={32}
          step={1}
          format={(v) => (v < 2 ? 'Contínuo' : `${Math.round(v)} níveis`)}
          onChange={(v) => set({ posterizeLevels: Math.round(v) })}
        />
        <SliderField
          label="Brilho"
          value={style.brightness}
          min={-0.6}
          max={0.6}
          step={0.01}
          onChange={(v) => set({ brightness: v })}
        />
        <SliderField
          label="Contraste"
          value={style.contrast}
          min={0.2}
          max={2.4}
          step={0.01}
          onChange={(v) => set({ contrast: v })}
        />
        <SliderField
          label="Saturação"
          value={style.saturation}
          min={0}
          max={2.4}
          step={0.01}
          onChange={(v) => set({ saturation: v })}
        />
        <Field label="Tonalização">
          <ColorField value={style.colorTint} onChange={(v) => set({ colorTint: v })} />
        </Field>
        <SliderField
          label="Força da tonalização"
          value={style.colorTintStrength}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => set({ colorTintStrength: v })}
        />
      </Section>

      <Section title="Separação RGB e Retícula" defaultOpen={false}>
        <SliderField
          label="Separação RGB (offset)"
          value={style.chromaticOffset}
          min={0}
          max={0.02}
          step={0.0005}
          format={(v) => v.toFixed(4)}
          onChange={(v) => set({ chromaticOffset: v })}
        />
        <SliderField
          label="Ângulo RGB"
          value={style.chromaticAngle}
          min={-180}
          max={180}
          step={1}
          format={(v) => `${Math.round(v)}°`}
          onChange={(v) => set({ chromaticAngle: v })}
        />
        <SliderField
          label="Retícula halftone"
          value={style.halftoneStrength}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => set({ halftoneStrength: v })}
        />
        <SliderField
          label="Escala halftone"
          value={style.halftoneScale}
          min={16}
          max={240}
          step={1}
          format={(v) => String(Math.round(v))}
          onChange={(v) => set({ halftoneScale: Math.round(v) })}
        />
        <SliderField
          label="Ângulo halftone"
          value={style.halftoneAngle}
          min={-90}
          max={90}
          step={1}
          format={(v) => `${Math.round(v)}°`}
          onChange={(v) => set({ halftoneAngle: v })}
        />
        <Field label="Cor da retícula">
          <ColorField value={style.halftoneColor} onChange={(v) => set({ halftoneColor: v })} />
        </Field>
      </Section>

      <Section title="Contorno de Borda (Sobel)" defaultOpen={false}>
        <SliderField
          label="Força da borda ink"
          value={style.edgeInkStrength}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => set({ edgeInkStrength: v })}
        />
        <SliderField
          label="Limiar da borda"
          value={style.edgeInkThreshold}
          min={0.02}
          max={0.6}
          step={0.01}
          onChange={(v) => set({ edgeInkThreshold: v })}
        />
        <Field label="Cor da borda">
          <ColorField value={style.edgeInkColor} onChange={(v) => set({ edgeInkColor: v })} />
        </Field>
      </Section>

      <Section title="Granulação, Linhas e Vinheta" defaultOpen={false}>
        <SliderField
          label="Granulação / Papel"
          value={style.grainStrength}
          min={0}
          max={0.35}
          step={0.005}
          format={(v) => v.toFixed(3)}
          onChange={(v) => set({ grainStrength: v })}
        />
        <SliderField
          label="Escala do grão"
          value={style.grainScale}
          min={0.5}
          max={6}
          step={0.1}
          onChange={(v) => set({ grainScale: v })}
        />
        <SliderField
          label="Linhas de varredura"
          value={style.scanlineStrength}
          min={0}
          max={0.6}
          step={0.01}
          onChange={(v) => set({ scanlineStrength: v })}
        />
        <SliderField
          label="Vinheta"
          value={style.vignetteStrength}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => set({ vignetteStrength: v })}
        />
      </Section>
    </>
  );
}
