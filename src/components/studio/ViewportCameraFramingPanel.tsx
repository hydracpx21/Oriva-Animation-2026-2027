import { useMemo, useState, type RefObject } from 'react';
import { PrismIcons } from '../ui/PrismIcons';
import type { CameraAspect, CameraGuide, Project } from '../../types';
import type { EditorRenderer } from '../../engine/render/editorRenderer';
import { useStudio } from '../../store/studioStore';
import {
  ASPECT_OPTIONS,
  GUIDE_OPTIONS,
  fovToFocal,
  resolveCamera,
} from '../../engine/camera/cinematic';

interface Props {
  project: Project;
  rendererRef: RefObject<EditorRenderer | null>;
  pipEnabled: boolean;
  onTogglePip: (next: boolean) => void;
}

export function ViewportCameraFramingPanel({ project, rendererRef, pipEnabled, onTogglePip }: Props) {
  const [open, setOpen] = useState(false);

  const cameraView = useStudio((s) => s.cameraView);
  const setCameraView = useStudio((s) => s.setCameraView);
  const setActiveCamera = useStudio((s) => s.setActiveCamera);
  const updateObject = useStudio((s) => s.updateObject);
  const addCamera = useStudio((s) => s.addCamera);
  const alignCameraToTransform = useStudio((s) => s.alignCameraToTransform);
  const selection = useStudio((s) => s.selection);

  const cameras = useMemo(
    () => project.objects.filter((o) => o.kind === 'camera' && !o.ui2d),
    [project.objects],
  );

  const activeCamObj = useMemo(() => {
    if (project.activeCameraId) {
      const hit = cameras.find((c) => c.id === project.activeCameraId);
      if (hit) return hit;
    }
    return cameras[0] ?? null;
  }, [cameras, project.activeCameraId]);

  const camData = useMemo(
    () => (activeCamObj ? resolveCamera(activeCamObj.camera) : null),
    [activeCamObj],
  );

  const updateCam = (patch: Partial<ReturnType<typeof resolveCamera>>, coalesce = true) => {
    if (!activeCamObj || !activeCamObj.camera) return;
    updateObject(activeCamObj.id, { camera: { ...activeCamObj.camera, ...patch } }, coalesce);
  };

  const handleAlignToView = () => {
    if (!activeCamObj) return;
    const pose = rendererRef.current?.getEditorCameraPose();
    if (!pose) return;
    alignCameraToTransform(activeCamObj.id, pose.position, pose.rotation);
  };

  const handleFrameSelection = () => {
    rendererRef.current?.focusSelection();
  };

  return (
    <div
      className={`vp-cam-frame-wrap${open ? ' is-open' : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={`vp-cam-frame-pill${cameraView || pipEnabled ? ' is-active' : ''}`}
        title="Enquadramento e controle da câmera na viewport"
        onClick={() => setOpen((v) => !v)}
      >
        {camData?.xrEnabled ? <PrismIcons.Display size={11} /> : <PrismIcons.Camera size={11} />}
        <span className="vp-cam-frame-label">
          {activeCamObj ? activeCamObj.name : 'Câmera'}
        </span>
        <PrismIcons.ChevronDown size={10} className={`vp-cam-frame-chev${open ? ' rot' : ''}`} />
      </button>

      {open && (
        <div className="vp-cam-frame-panel" role="dialog" aria-label="Enquadramento da câmera">
          <div className="vp-cf-head">
            <span className="vp-cf-title">Enquadramento</span>
            <div className="vp-cf-create">
              <button
                type="button"
                className="vp-cf-mini"
                title="Criar Camera3D"
                onClick={() => addCamera('camera3d')}
              >
                <PrismIcons.Plus size={10} /> Cam3D
              </button>
              <button
                type="button"
                className="vp-cf-mini is-xr"
                title="Criar XRCamera3D estéreo"
                onClick={() => addCamera('xrcamera3d')}
              >
                <PrismIcons.Plus size={10} /> XR3D
              </button>
            </div>
          </div>

          {cameras.length === 0 ? (
            <div className="vp-cf-empty">
              Nenhuma câmera na cena. Crie uma Camera3D ou XRCamera3D acima.
            </div>
          ) : (
            <>
              <div className="vp-cf-row">
                <label className="vp-cf-lbl">Ativa</label>
                <select
                  className="vp-cf-select"
                  value={activeCamObj?.id ?? ''}
                  onChange={(e) => setActiveCamera(e.target.value)}
                >
                  {cameras.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}{c.camera?.xrEnabled ? ' (XR)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="vp-cf-actions">
                <button
                  type="button"
                  className={`vp-cf-btn${cameraView ? ' is-on' : ''}`}
                  title="Visualizar diretamente pela câmera"
                  onClick={() => {
                    if (activeCamObj) setActiveCamera(activeCamObj.id);
                    setCameraView(!cameraView);
                  }}
                >
                  <PrismIcons.Eye size={11} /> {cameraView ? 'Sair' : 'Ver'}
                </button>
                <button
                  type="button"
                  className={`vp-cf-btn${pipEnabled ? ' is-on' : ''}`}
                  disabled={cameraView}
                  title="Mostrar prévia da câmera ao vivo na viewport (PiP)"
                  onClick={() => onTogglePip(!pipEnabled)}
                >
                  <PrismIcons.Layers size={11} /> PiP
                </button>
                <button
                  type="button"
                  className="vp-cf-btn"
                  title="Alinhar câmera ativa à visão atual da viewport"
                  onClick={handleAlignToView}
                >
                  <PrismIcons.Target size={11} /> Alinhar
                </button>
                <button
                  type="button"
                  className="vp-cf-btn"
                  disabled={!selection.objectIds.length}
                  title="Enquadrar objeto selecionado"
                  onClick={handleFrameSelection}
                >
                  <PrismIcons.Expand size={11} /> Focar
                </button>
              </div>

              {camData && (
                <>
                  <div className="vp-cf-row">
                    <label className="vp-cf-lbl">Proporção</label>
                    <select
                      className="vp-cf-select"
                      value={camData.aspect ?? 'auto'}
                      onChange={(e) => updateCam({ aspect: e.target.value as CameraAspect }, false)}
                    >
                      {ASPECT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="vp-cf-row">
                    <label className="vp-cf-lbl">Guias</label>
                    <select
                      className="vp-cf-select"
                      value={camData.guides ?? 'thirds'}
                      onChange={(e) => updateCam({ guides: e.target.value as CameraGuide }, false)}
                    >
                      {GUIDE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>

                  {camData.projection === 'perspective' ? (
                    <div className="vp-cf-slider-block">
                      <div className="vp-cf-slider-head">
                        <span>FOV / Lente</span>
                        <b>{camData.fov.toFixed(0)}° · {(camData.focalLength ?? fovToFocal(camData.fov)).toFixed(0)}mm</b>
                      </div>
                      <input
                        type="range"
                        className="vp-cf-range"
                        min={12}
                        max={120}
                        step={1}
                        value={camData.fov}
                        onChange={(e) => {
                          const nextFov = Number(e.target.value);
                          updateCam({ fov: nextFov, focalLength: fovToFocal(nextFov) }, true);
                        }}
                      />
                    </div>
                  ) : (
                    <div className="vp-cf-slider-block">
                      <div className="vp-cf-slider-head">
                        <span>Tamanho Orto</span>
                        <b>{camData.orthoSize.toFixed(1)}</b>
                      </div>
                      <input
                        type="range"
                        className="vp-cf-range"
                        min={0.5}
                        max={30}
                        step={0.5}
                        value={camData.orthoSize}
                        onChange={(e) => updateCam({ orthoSize: Number(e.target.value) }, true)}
                      />
                    </div>
                  )}

                  <div className="vp-cf-row">
                    <label className="vp-cf-lbl">Near / Far</label>
                    <div className="vp-cf-pair">
                      <input
                        type="number"
                        className="vp-cf-num"
                        step={0.05}
                        min={0.001}
                        value={camData.near}
                        onChange={(e) => updateCam({ near: Math.max(0.001, Number(e.target.value) || 0.05) }, true)}
                      />
                      <input
                        type="number"
                        className="vp-cf-num"
                        step={10}
                        min={1}
                        value={camData.far}
                        onChange={(e) => updateCam({ far: Math.max(1, Number(e.target.value) || 100) }, true)}
                      />
                    </div>
                  </div>

                  <div className="vp-cf-row">
                    <label className="vp-cf-lbl">XR Estéreo</label>
                    <button
                      type="button"
                      className={`vp-cf-xr-toggle${camData.xrEnabled ? ' is-on' : ''}`}
                      onClick={() => updateCam({
                        xrEnabled: !camData.xrEnabled,
                        ...(!camData.xrEnabled && camData.fov < 70 ? { fov: 90, focalLength: fovToFocal(90) } : {}),
                      }, false)}
                    >
                      <PrismIcons.Display size={10} /> {camData.xrEnabled ? `Ativo · ${(camData.ipdMm ?? 63).toFixed(0)}mm` : 'Desativado'}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
