import { useMemo, useState } from 'react';
import {
  Camera, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Crosshair, Diamond,
  Film, Focus, Image as ImageIcon, Orbit, RotateCw, Move3d, Scan, ZoomIn, ZoomOut,
} from 'lucide-react';
import type { CameraAspect, CameraGuide, Project, SceneObject } from '../../types';
import { useStudio } from '../../store/studioStore';
import { clock } from '../../store/clock';
import {
  ASPECT_OPTIONS, GUIDE_OPTIONS, aspectValue, effectiveRenderSize, fitAspect, focalToFov,
  fovToFocal, objectWorldCenter, resolveCamera, shutterLabel, type CameraMoveKind,
} from '../../engine/camera/cinematic';
import { getAvailable2DScenes, resolveHudScene, resolveHudSourceObjects } from '../../engine/scene/modeIsolation';
import { Field, NumberField, Section, SelectField, SliderField, ToggleRow, Vec3Field } from '../ui/controls';

const SHUTTERS = [1 / 24, 1 / 30, 1 / 48, 1 / 50, 1 / 60, 1 / 100, 1 / 125, 1 / 250, 1 / 500, 1 / 1000, 1 / 2000];

const MOVES: Array<{ id: CameraMoveKind; label: string; icon: typeof Move3d }> = [
  { id: 'dollyIn', label: 'Dolly in', icon: Move3d },
  { id: 'dollyOut', label: 'Dolly out', icon: Move3d },
  { id: 'trackLeft', label: 'Tracking ←', icon: ChevronLeft },
  { id: 'trackRight', label: 'Tracking →', icon: ChevronRight },
  { id: 'panLeft', label: 'Pan ←', icon: RotateCw },
  { id: 'panRight', label: 'Pan →', icon: RotateCw },
  { id: 'tiltUp', label: 'Tilt ↑', icon: ChevronUp },
  { id: 'tiltDown', label: 'Tilt ↓', icon: ChevronDown },
  { id: 'zoomIn', label: 'Zoom in', icon: ZoomIn },
  { id: 'zoomOut', label: 'Zoom out', icon: ZoomOut },
  { id: 'orbitLeft', label: 'Órbita ←', icon: Orbit },
  { id: 'orbitRight', label: 'Órbita →', icon: Orbit },
];

export function CameraInspector({ obj, project, onRenderImage, onRenderVideo }: {
  obj: SceneObject;
  project: Project;
  onRenderImage: () => void;
  onRenderVideo: () => void;
}) {
  const updateObject = useStudio((s) => s.updateObject);
  const setTransform = useStudio((s) => s.setTransform);
  const setActiveCamera = useStudio((s) => s.setActiveCamera);
  const setCameraView = useStudio((s) => s.setCameraView);
  const cameraView = useStudio((s) => s.cameraView);
  const keyframeObject = useStudio((s) => s.keyframeObject);
  const addCameraMotion = useStudio((s) => s.addCameraMotion);
  const aimCameraAt = useStudio((s) => s.aimCameraAt);
  const updateRender = useStudio((s) => s.updateRender);
  const setHudScene = useStudio((s) => s.setHudScene);
  const setHudEnabled = useStudio((s) => s.setHudEnabled);
  const createNewScene = useStudio((s) => s.createNewScene);
  const switchScene = useStudio((s) => s.switchScene);
  const [duration, setDuration] = useState(48);

  const deg = (r: number) => (r * 180) / Math.PI;
  const rad = (d: number) => (d * Math.PI) / 180;

  const cam = useMemo(() => resolveCamera(obj.camera), [obj.camera]);
  const isActive = project.activeCameraId === obj.id;
  const is2d = project.engineMode === '2d';
  const available2DScenes = useMemo(() => getAvailable2DScenes(project), [project]);
  const linkedHudScene = useMemo(() => resolveHudScene(project), [project]);
  const hudCount = useMemo(
    () => resolveHudSourceObjects(project, { ignoreHudEnabled: true }).objects.length,
    [project],
  );
  const focusTarget = project.objects.find((o) => o.id === cam.focusObjectId) ?? null;
  const viewTargets = project.objects.filter((o) => o.id !== obj.id && o.kind !== 'camera' && !o.ui2d && !o.isSprite2d);
  const renderSize = effectiveRenderSize(project, cam);
  const aspect = aspectValue(cam.aspect);

  const updateCamera = (patch: Partial<typeof cam>, coalesce = true) =>
    updateObject(obj.id, { camera: { ...obj.camera!, ...patch } }, coalesce);

  const setFocal = (mm: number) => updateCamera({ focalLength: mm, fov: focalToFov(mm) });
  const setFov = (fov: number) => updateCamera({ fov, focalLength: fovToFocal(fov) });

  const focusOnTarget = () => {
    if (!focusTarget) return;
    const c = objectWorldCenter(focusTarget);
    const p = obj.transform.position;
    const d = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]);
    updateCamera({ focusDistance: Math.max(0.05, d) });
  };

  const applyAspectToRender = () => {
    if (!aspect) {
      updateRender({ width: project.render.width, height: Math.round(project.render.width * 9 / 16) });
      return;
    }
    const fit = fitAspect(project.render.width, project.render.height, aspect);
    updateRender({ width: fit.width, height: fit.height });
  };

  const keyCamera = () => keyframeObject(obj.id, [
    'position', 'rotation', 'camera.fov', 'camera.focusDistance', 'camera.aperture',
  ]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <div className="cam-hero">
        <div className="cam-hero-icon"><Camera size={16} /></div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <b className="cam-hero-title">{obj.name}</b>
          <span className="cam-hero-meta">
            {cam.focalLength?.toFixed(0)}mm · f/{cam.aperture?.toFixed(1)} · {shutterLabel(cam.shutter ?? 1 / 48)} · ISO {cam.iso}
          </span>
        </div>
        {isActive ? <span className="inspector-kind-label kind-camera">Ativa</span> : (
          <button className="btn tiny" onClick={() => setActiveCamera(obj.id)}>Ativar</button>
        )}
      </div>

      <div className="cam-actions">
        <button className={`btn small${cameraView ? ' active' : ''}`}
          onClick={() => { setActiveCamera(obj.id); setCameraView(!cameraView); }}>
          <Camera size={12} /> {cameraView ? 'Sair da pré-visualização' : 'Pré-visualizar'}
        </button>
        <button className="btn small" onClick={onRenderImage}><ImageIcon size={12} /> Captura</button>
        <button className="btn small" onClick={onRenderVideo}><Film size={12} /> Animação</button>
      </div>

      <Section title="Transformação">
        <Field label="Posição (m)">
          <Vec3Field
            value={obj.transform.position}
            step={0.1}
            precision={2}
            onChange={(v) => setTransform(obj.id, { ...obj.transform, position: v }, true)}
          />
        </Field>
        <Field label="Rotação (°)">
          <Vec3Field
            value={[
              deg(obj.transform.rotation[0]),
              deg(obj.transform.rotation[1]),
              deg(obj.transform.rotation[2]),
            ]}
            step={1}
            precision={1}
            onChange={(v) => setTransform(obj.id, { ...obj.transform, rotation: [rad(v[0]), rad(v[1]), rad(v[2])] }, true)}
          />
        </Field>
      </Section>

      <Section title="Lente e projeção">
        <Field label="Projeção">
          <SelectField value={cam.projection} onChange={(v) => updateCamera({ projection: v as any })}
            options={[
              { value: 'perspective', label: 'Perspective (Perspectiva)' },
              { value: 'orthographic', label: 'Orthogonal (Ortográfica)' },
            ]} />
        </Field>
        {cam.projection === 'perspective' ? (
          <>
            <SliderField label="FOV (Campo de visão)" value={cam.fov} min={5} max={120} step={0.5}
              format={(v) => `${v.toFixed(1)}°`} onChange={setFov} />
            <SliderField label="Distância focal" value={cam.focalLength ?? 50} min={8} max={300} step={1}
              format={(v) => `${v.toFixed(0)} mm`} onChange={setFocal} />
            <Field label="Sensor">
              <SelectField value={String(cam.sensorWidth ?? 36)}
                onChange={(v) => updateCamera({ sensorWidth: Number(v), fov: focalToFov(cam.focalLength ?? 50) })}
                options={[
                  { value: '36', label: 'Full Frame · 36 mm' },
                  { value: '24.89', label: 'Super 35 · 24,9 mm' },
                  { value: '17.3', label: 'Micro 4/3 · 17,3 mm' },
                  { value: '12.7', label: '1" · 12,7 mm' },
                ]} />
            </Field>
          </>
        ) : (
          <SliderField label="Tamanho ortográfico" value={cam.orthoSize} min={0.2} max={120} step={0.1}
            onChange={(v) => updateCamera({ orthoSize: v })} />
        )}
        <Field label="Near Clipping">
          <NumberField value={cam.near} step={0.01} min={0.001} precision={3} onChange={(v) => updateCamera({ near: Math.max(0.001, v) })} />
        </Field>
        <Field label="Far Clipping">
          <NumberField value={cam.far} step={10} min={1} precision={0} onChange={(v) => updateCamera({ far: Math.max(1, v) })} />
        </Field>
        <ToggleRow
          label="Modo Estéreo XR (XRCamera3D)"
          hint="Marca esta câmera como headset VR/AR com frustum estéreo"
          on={Boolean(cam.xrEnabled)}
          onChange={(v) => updateCamera({ xrEnabled: v, ...(v && cam.fov < 70 ? { fov: 90, focalLength: fovToFocal(90) } : {}) })}
        />
        {cam.xrEnabled && (
          <SliderField
            label="Distância interpupilar (IPD)"
            value={cam.ipdMm ?? 63}
            min={50}
            max={78}
            step={0.5}
            format={(v) => `${v.toFixed(1)} mm`}
            onChange={(v) => updateCamera({ ipdMm: v })}
          />
        )}
        <div className="cam-hint">Equivalente Full Frame: {cam.focalLength?.toFixed(0)} mm · sensor {(cam.sensorWidth ?? 36).toFixed(1)} mm</div>
      </Section>

      <Section title="Profundidade de campo" right={
        <button className="iconbtn tiny" title="Keyframe do foco" onClick={() => keyframeObject(obj.id, ['camera.focusDistance'])}><Diamond size={9} /></button>
      }>
        <ToggleRow label="Ativar DOF / bokeh" on={cam.dofEnabled} onChange={(v) => updateCamera({ dofEnabled: v })} />
        <Field label="Foco">
          <SelectField value={cam.focusMode ?? 'manual'}
            onChange={(v) => updateCamera({ focusMode: v as 'manual' | 'auto' })}
            options={[{ value: 'manual', label: 'Manual' }, { value: 'auto', label: 'Automático' }]} />
        </Field>
        {cam.focusMode === 'auto' ? (
          <>
            <Field label="Objeto de foco">
              <SelectField value={cam.focusObjectId ?? ''}
                onChange={(v) => updateCamera({ focusObjectId: v || null })}
                options={[{ value: '', label: 'Centro da imagem (raycast)' }, ...viewTargets.map((o) => ({ value: o.id, label: o.name }))]} />
            </Field>
            <div className="cam-hint">O foco é recalculado a cada frame pela distância real até o objeto ou pelo centro do quadro.</div>
          </>
        ) : (
          <>
            <SliderField label="Distância de foco" value={cam.focusDistance ?? 5} min={0.05} max={100} step={0.05}
              format={(v) => `${v.toFixed(2)} m`} onChange={(v) => updateCamera({ focusDistance: v, dofFocus: v })} />
            <button className="btn small" style={{ width: '100%' }} disabled={!focusTarget} onClick={focusOnTarget}>
              <Crosshair size={12} /> Focar no objeto de foco
            </button>
          </>
        )}
        <SliderField label="Abertura (f-stop)" value={cam.aperture ?? 2.8} min={1} max={22} step={0.1}
          format={(v) => `f/${v.toFixed(1)}`} onChange={(v) => updateCamera({ aperture: v, dofAperture: v })} />
        <div className="cam-hint">
          {cam.dofEnabled
            ? `Bokeh ativo · ${(cam.aperture ?? 2.8) < 4 ? 'desfoque forte' : (cam.aperture ?? 2.8) < 8 ? 'desfoque médio' : 'desfoque suave'}`
            : 'Ative o DOF para desfocar o fundo no viewport e no render.'}
        </div>
      </Section>

      <Section title="Exposição">
        <SliderField label="ISO" value={cam.iso ?? 100} min={50} max={6400} step={50}
          format={(v) => `${v.toFixed(0)}`} onChange={(v) => updateCamera({ iso: v })} />
        <Field label="Obturador">
          <SelectField value={String(cam.shutter ?? 1 / 48)}
            onChange={(v) => updateCamera({ shutter: Number(v) })}
            options={SHUTTERS.map((s) => ({ value: String(s), label: `${shutterLabel(s)} s` }))} />
        </Field>
        <SliderField label="Exposição (EV)" value={cam.exposure ?? 0} min={-4} max={4} step={0.1}
          format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} EV`} onChange={(v) => updateCamera({ exposure: v })} />
        <div className="cam-hint">A exposição altera o preview pela câmera e a imagem/animação renderizada.</div>
      </Section>

      <Section title="Enquadramento">
        <Field label="Proporção">
          <SelectField value={cam.aspect ?? 'auto'} onChange={(v) => updateCamera({ aspect: v as CameraAspect })}
            options={ASPECT_OPTIONS} />
        </Field>
        <Field label="Guias">
          <SelectField value={cam.guides ?? 'thirds'} onChange={(v) => updateCamera({ guides: v as CameraGuide })}
            options={GUIDE_OPTIONS} />
        </Field>
        <button className="btn small" style={{ width: '100%' }} onClick={applyAspectToRender}>
          <Scan size={12} /> Aplicar {cam.aspect === 'auto' ? '16:9' : cam.aspect} ao render
        </button>
        <div className="cam-hint">Render efetivo: {renderSize.width} × {renderSize.height} px</div>
      </Section>

      {!is2d && (
        <Section title="HUD 2D sobre Câmera">
          <ToggleRow
            label="Exibir HUD sobre câmera"
            hint="Renderiza elementos 2D como camada HUD na viewport 3D e Play Mode"
            on={project.hudEnabled !== false}
            onChange={(v) => setHudEnabled(v)}
          />
          <Field label="Cena 2D (HUD)">
            <SelectField
              value={linkedHudScene?.id ?? ''}
              onChange={(v) => setHudScene(v || null)}
              options={[
                { value: '', label: 'Nenhuma cena 2D vinculada' },
                ...available2DScenes.map((sc) => ({ value: sc.id, label: sc.name })),
              ]}
            />
          </Field>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn small"
              style={{ flex: 1 }}
              onClick={() => createNewScene('2d', { name: 'HUD 2D', linkAsHud: true, stayInCurrent: true })}
            >
              + Nova Cena 2D (HUD)
            </button>
            {linkedHudScene && (
              <button
                type="button"
                className="btn small"
                onClick={() => switchScene(linkedHudScene.id)}
              >
                Abrir Cena 2D
              </button>
            )}
          </div>
          <button
            type="button"
            className="btn small primary"
            style={{ width: '100%' }}
            onClick={() => {
              setActiveCamera(obj.id);
              setCameraView(true);
              setHudEnabled(true);
            }}
          >
            <Camera size={12} /> Visualizar Câmera + HUD ({hudCount})
          </button>
        </Section>
      )}

      <Section title="Movimento cinematográfico">
        <div className="row between">
          <span className="cam-hint">Duração</span>
          <div className="row" style={{ gap: 4 }}>
            <NumberField value={duration} step={6} min={2} max={600} precision={0} onChange={setDuration} />
            <span className="dim" style={{ fontSize: 9.5 }}>frames</span>
          </div>
        </div>
        <div className="cam-move-grid">
          {MOVES.map((m) => (
            <button key={m.id} className="btn tiny" title={`Inserir keyframes · ${m.label}`}
              onClick={() => addCameraMotion(m.id, duration)}>
              <m.icon size={11} /> {m.label}
            </button>
          ))}
        </div>
        <div className="row" style={{ gap: 4, marginTop: 4 }}>
          <button className="btn small" style={{ flex: 1 }} onClick={keyCamera}><Diamond size={11} /> Keyframe câmera</button>
          <button className="btn small" style={{ flex: 1 }} disabled={!focusTarget}
            onClick={() => focusTarget && aimCameraAt(obj.id, focusTarget.id)}>
            <Focus size={11} /> Apontar para foco
          </button>
        </div>
        <div className="cam-hint">Os movimentos inserem keyframes na ação ativa a partir do frame {Math.round(clock.frame)}; edite curvas no Graph Editor.</div>
      </Section>
    </div>
  );
}
