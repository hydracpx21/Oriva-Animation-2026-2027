import { useMemo, useState } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import { useStudio } from '../../store/studioStore';
import {
  DEFAULT_CUSTOM_FRAGMENT_SHADER,
  DEFAULT_CUSTOM_VERTEX_SHADER,
} from '../../engine/materials/nodegraph';
import { SelectField } from '../ui/controls';

type ShaderStage = 'fragment' | 'vertex';

interface ShaderPreset {
  id: string;
  label: string;
  vertexCode: string;
  fragmentCode: string;
  intensity: number;
}

const SHADER_PRESETS: ShaderPreset[] = [
  {
    id: 'default',
    label: 'Onda + Fresnel (Padrão)',
    vertexCode: DEFAULT_CUSTOM_VERTEX_SHADER,
    fragmentCode: DEFAULT_CUSTOM_FRAGMENT_SHADER,
    intensity: 1.0,
  },
  {
    id: 'hologram',
    label: 'Holograma Scanline',
    vertexCode: DEFAULT_CUSTOM_VERTEX_SHADER,
    fragmentCode: `varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
uniform float uTime;
uniform vec3 uBaseColor;
uniform float uIntensity;
void main() {
  float scan = 0.5 + 0.5 * sin(vWorldPos.y * 28.0 - uTime * 6.0);
  float rim = pow(1.0 - max(0.0, dot(normalize(vNormal), vec3(0.0, 0.25, 1.0))), 2.0);
  vec3 col = uBaseColor * (0.45 + scan * 0.65 + rim * 1.35) * max(0.25, uIntensity);
  float alpha = clamp(0.32 + rim * 0.55 + scan * 0.22, 0.15, 1.0);
  gl_FragColor = vec4(col, alpha);
}`,
    intensity: 1.25,
  },
  {
    id: 'pulse',
    label: 'Pulso de Energia',
    vertexCode: `varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
uniform float uTime;
void main() {
  vUv = uv;
  vNormal = normalize(normalMatrix * normal);
  float disp = sin(position.y * 5.0 + uTime * 3.5) * 0.03;
  vec3 displaced = position + normal * disp;
  vec4 wp = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
    fragmentCode: `varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
uniform float uTime;
uniform vec3 uBaseColor;
uniform float uIntensity;
void main() {
  float pulse = pow(0.5 + 0.5 * sin(uTime * 3.2 - length(vWorldPos) * 2.4), 2.5);
  vec3 lightDir = normalize(vec3(0.4, 0.8, 0.5));
  float ndotl = max(0.18, dot(normalize(vNormal), lightDir));
  vec3 col = uBaseColor * ndotl * (0.75 + pulse * 1.25) * max(0.2, uIntensity);
  gl_FragColor = vec4(col, 1.0);
}`,
    intensity: 1.15,
  },
  {
    id: 'water',
    label: 'Ondulação UV / Água',
    vertexCode: `varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
uniform float uTime;
void main() {
  vUv = uv;
  vNormal = normalize(normalMatrix * normal);
  vec3 p = position;
  p.y += sin(p.x * 4.0 + uTime * 2.5) * 0.035 + cos(p.z * 3.5 + uTime * 2.0) * 0.035;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
    fragmentCode: `varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
uniform float uTime;
uniform vec3 uBaseColor;
uniform float uIntensity;
void main() {
  float r1 = sin(vUv.x * 20.0 + uTime * 2.2) * cos(vUv.y * 20.0 - uTime * 1.8);
  float spec = pow(max(0.0, 0.5 + 0.5 * r1), 4.0);
  vec3 col = mix(uBaseColor * 0.65, uBaseColor * 1.55 + vec3(0.18), spec) * max(0.2, uIntensity);
  gl_FragColor = vec4(col, 0.92);
}`,
    intensity: 1.1,
  },
];

export function ShaderDockPanel() {
  const project = useStudio((s) => s.project);
  const selection = useStudio((s) => s.selection);
  const activeMaterialId = useStudio((s) => s.activeMaterialId);
  const setActiveMaterial = useStudio((s) => s.setActiveMaterial);
  const updateMaterial = useStudio((s) => s.updateMaterial);
  const addMaterial = useStudio((s) => s.addMaterial);
  const setWorkspace = useStudio((s) => s.setWorkspace);
  const [stage, setStage] = useState<ShaderStage>('fragment');

  const selectedObj = useMemo(() => {
    if (!project || !selection.objectIds.length) return null;
    return project.objects.find((o) => o.id === selection.objectIds[0]) ?? null;
  }, [project, selection.objectIds]);

  const material = useMemo(() => {
    if (!project) return null;
    if (selectedObj?.mesh?.materialId) {
      const fromSel = project.materials.find((m) => m.id === selectedObj.mesh!.materialId);
      if (fromSel) return fromSel;
    }
    if (activeMaterialId) {
      const fromActive = project.materials.find((m) => m.id === activeMaterialId);
      if (fromActive) return fromActive;
    }
    if (selectedObj?.kind === 'mesh' && selectedObj.mesh) return null;
    return project.materials[0] ?? null;
  }, [project, selectedObj, activeMaterialId]);

  if (!project) return null;

  const usageCount = material
    ? project.objects.filter((o) => o.mesh?.materialId === material.id).length
    : 0;
  const custom = material?.customShader;
  const isEnabled = Boolean(custom?.enabled);
  const intensity = custom?.intensity ?? 1;
  const vertexCode = custom?.vertexCode ?? DEFAULT_CUSTOM_VERTEX_SHADER;
  const fragmentCode = custom?.fragmentCode ?? DEFAULT_CUSTOM_FRAGMENT_SHADER;

  const ensureCustomPatch = (patch: Partial<NonNullable<typeof custom>>, coalesce = true) => {
    if (!material) return;
    updateMaterial(
      material.id,
      {
        customShader: {
          enabled: custom?.enabled ?? true,
          intensity: custom?.intensity ?? 1,
          vertexCode: custom?.vertexCode ?? DEFAULT_CUSTOM_VERTEX_SHADER,
          fragmentCode: custom?.fragmentCode ?? DEFAULT_CUSTOM_FRAGMENT_SHADER,
          ...patch,
        },
      },
      coalesce,
    );
  };

  const applyPreset = (presetId: string) => {
    const preset = SHADER_PRESETS.find((p) => p.id === presetId);
    if (!preset || !material) return;
    ensureCustomPatch(
      {
        enabled: true,
        intensity: preset.intensity,
        vertexCode: preset.vertexCode,
        fragmentCode: preset.fragmentCode,
      },
      false,
    );
  };

  const createShaderMaterial = () => {
    addMaterial();
    const next = useStudio.getState().project?.materials.at(-1);
    if (!next) return;
    setActiveMaterial(next.id);
    updateMaterial(next.id, {
      name: `Shader ${project.materials.length + 1}`,
      customShader: {
        enabled: true,
        intensity: 1,
        vertexCode: DEFAULT_CUSTOM_VERTEX_SHADER,
        fragmentCode: DEFAULT_CUSTOM_FRAGMENT_SHADER,
      },
    });
  };

  if (!material) {
    return (
      <div className="shader-dock-empty">
        <span>Nenhum material no projeto.</span>
        <button type="button" className="btn small primary" onClick={createShaderMaterial}>
          <PrismIcons.Plus size={12} /> Criar Material Shader
        </button>
      </div>
    );
  }

  return (
    <div className="shader-dock-shell">
      <div className="shader-dock-bar">
        <SelectField
          size="sm"
          style={{ width: 148, flex: 'none' }}
          value={material.id}
          onChange={(v) => setActiveMaterial(v)}
          options={project.materials.map((m) => ({ value: m.id, label: m.name, swatch: m.color }))}
        />

        <button
          type="button"
          className={`shader-dock-toggle${isEnabled ? ' is-on' : ''}`}
          aria-pressed={isEnabled}
          onClick={() => ensureCustomPatch({ enabled: !isEnabled }, false)}
          title={isEnabled ? 'Desativar shader GLSL customizado' : 'Ativar shader GLSL na GPU'}
        >
          <PrismIcons.Droplet size={11} />
          <span>{isEnabled ? 'GLSL Ativo' : 'Ativar GLSL'}</span>
        </button>

        <div className="shader-dock-stages" role="tablist" aria-label="Estágio GLSL">
          <button
            type="button"
            role="tab"
            aria-selected={stage === 'fragment'}
            className={stage === 'fragment' ? 'active' : ''}
            onClick={() => setStage('fragment')}
          >
            Fragment
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={stage === 'vertex'}
            className={stage === 'vertex' ? 'active' : ''}
            onClick={() => setStage('vertex')}
          >
            Vertex
          </button>
        </div>

        <SelectField
          size="sm"
          style={{ width: 138, flex: 'none' }}
          value=""
          placeholder="Presets…"
          onChange={(v) => { if (v) applyPreset(v); }}
          options={SHADER_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
        />

        <label className="shader-dock-intensity" title="Intensidade (uIntensity)">
          <span>Intens.</span>
          <input
            type="range"
            min={0}
            max={3}
            step={0.05}
            value={intensity}
            onChange={(e) => ensureCustomPatch({ enabled: true, intensity: Number(e.target.value) }, true)}
          />
          <span className="mono">{intensity.toFixed(2)}</span>
        </label>

        <div className="shader-dock-actions">
          <span className="shader-dock-meta mono" title="Objetos usando este material">
            {usageCount} obj · uTime / uBaseColor / uIntensity
          </span>
          <button
            type="button"
            className="btn tiny"
            title="Abrir Grafo de Nós completo"
            onClick={() => {
              setActiveMaterial(material.id);
              setWorkspace('nodes');
            }}
          >
            <PrismIcons.NodesRight size={11} /> Nós
          </button>
        </div>
      </div>

      <div className="shader-dock-editor">
        <textarea
          className="shader-dock-code mono"
          spellCheck={false}
          aria-label={stage === 'fragment' ? 'Fragment Shader GLSL' : 'Vertex Shader GLSL'}
          value={stage === 'fragment' ? fragmentCode : vertexCode}
          onChange={(e) =>
            ensureCustomPatch(
              stage === 'fragment'
                ? { enabled: true, fragmentCode: e.target.value }
                : { enabled: true, vertexCode: e.target.value },
              true,
            )
          }
        />
      </div>
    </div>
  );
}
