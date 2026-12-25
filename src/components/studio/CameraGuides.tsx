import { useEffect, useMemo, useRef, useState } from 'react';
import type { CameraGuide, Project } from '../../types';
import { aspectValue, resolveCamera, shutterLabel } from '../../engine/camera/cinematic';

export function CameraGuides({ project, framingOnly = false }: { project: Project; framingOnly?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const camera = useMemo(() => {
    const active = project.activeCameraId ? project.objects.find((o) => o.id === project.activeCameraId) : null;
    return active ?? project.objects.find((o) => o.kind === 'camera') ?? null;
  }, [project]);

  if (!camera?.camera) return <div ref={ref} className="cine-guides" aria-hidden />;
  const data = resolveCamera(camera.camera);
  if (!size.w || !size.h) return <div ref={ref} className="cine-guides" aria-hidden />;
  const ratio = aspectValue(data.aspect);
  const viewAspect = size.w / size.h;
  let left = 0, top = 0, width = size.w, height = size.h;
  if (ratio) {
    if (ratio > viewAspect) {
      width = size.w;
      height = size.w / ratio;
      top = (size.h - height) / 2;
    } else {
      height = size.h;
      width = size.h * ratio;
      left = (size.w - width) / 2;
    }
  }

  const guide = data.guides ?? 'thirds';
  const showThirds = !framingOnly && (guide === 'thirds' || guide === 'all');
  const showCenter = !framingOnly && (guide === 'center' || guide === 'all');
  const showSafe = !framingOnly && (guide === 'safe' || guide === 'all');
  const guideStyle: CameraGuide = guide;
  const line = (style: React.CSSProperties, key: string) => <div key={key} className="cine-guide-line" style={style} />;

  return (
    <div ref={ref} className="cine-guides" aria-hidden>
      {top > 0 && <><div className="cine-bar" style={{ left: 0, right: 0, top: 0, height: top }} /><div className="cine-bar" style={{ left: 0, right: 0, bottom: 0, height: top }} /></>}
      {left > 0 && <><div className="cine-bar" style={{ top: 0, bottom: 0, left: 0, width: left }} /><div className="cine-bar" style={{ top: 0, bottom: 0, right: 0, width: left }} /></>}

      {showThirds && <>
        {line({ left: left + width / 3, top, width: 1, height }, 't1')}
        {line({ left: left + (width * 2) / 3, top, width: 1, height }, 't2')}
        {line({ left, top: top + height / 3, width, height: 1 }, 't3')}
        {line({ left, top: top + (height * 2) / 3, width, height: 1 }, 't4')}
      </>}
      {showCenter && <>
        {line({ left: left + width / 2, top, width: 1, height, opacity: 0.8 }, 'c1')}
        {line({ left, top: top + height / 2, width, height: 1, opacity: 0.8 }, 'c2')}
        <div className="cine-center-dot" style={{ left: left + width / 2, top: top + height / 2 }} />
      </>}
      {showSafe && <>
        <div className="cine-safe" style={{ left: left + width * 0.05, top: top + height * 0.05, width: width * 0.9, height: height * 0.9 }} />
        <div className="cine-safe inner" style={{ left: left + width * 0.1, top: top + height * 0.1, width: width * 0.8, height: height * 0.8 }} />
      </>}

      {!framingOnly && (
        <div className="cine-hud" style={{ left: left + 12, top: top + 46 }}>
          <span className="cine-rec">CAM</span>
          <b>{camera.name}</b>
          <span>{data.focalLength?.toFixed(0)}mm</span>
          <span>f/{data.aperture?.toFixed(1)}</span>
          <span>{shutterLabel(data.shutter ?? 1 / 48)}</span>
          <span>ISO {data.iso}</span>
          <span className={data.dofEnabled ? 'on' : ''}>{data.dofEnabled ? 'DOF' : 'DOF OFF'}</span>
          <span>{data.aspect === 'auto' ? 'AUTO' : data.aspect}</span>
          <span>{data.focusMode === 'auto' ? 'AF' : `Foco ${data.focusDistance?.toFixed(2)}m`}</span>
          <span className="dim">{guideStyle === 'none' ? '' : guideStyle === 'all' ? 'GUIAS' : guideStyle.toUpperCase()}</span>
        </div>
      )}
    </div>
  );
}
