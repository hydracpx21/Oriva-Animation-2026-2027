import * as THREE from 'three';
import type { CameraAspect, CameraData, CameraGuide, ID, Project, SceneObject, Vec3 } from '../../types';
import { bounds } from '../geometry/meshData';
import { isObjectCompatibleWithMode, resolveEngineMode } from '../scene/modeIsolation';

export const SENSOR_WIDTH_MM = 36;
export const ASPECT_VALUES: Record<Exclude<CameraAspect, 'auto'>, number> = {
  '16:9': 16 / 9,
  '2.39:1': 2.39,
  '4:3': 4 / 3,
  '1:1': 1,
  '9:16': 9 / 16,
  '4:5': 4 / 5,
};

export const ASPECT_OPTIONS: Array<{ value: CameraAspect; label: string }> = [
  { value: 'auto', label: 'Automática (viewport)' },
  { value: '16:9', label: '16:9 · widescreen' },
  { value: '2.39:1', label: '2.39:1 · cinemascope' },
  { value: '4:3', label: '4:3 · clássico' },
  { value: '1:1', label: '1:1 · quadrado' },
  { value: '9:16', label: '9:16 · vertical' },
  { value: '4:5', label: '4:5 · retrato' },
];

export const GUIDE_OPTIONS: Array<{ value: CameraGuide; label: string }> = [
  { value: 'none', label: 'Sem guias' },
  { value: 'thirds', label: 'Regra dos terços' },
  { value: 'center', label: 'Centro / cruz' },
  { value: 'safe', label: 'Área segura' },
  { value: 'all', label: 'Todos os guias' },
];

export function resolveCamera(camera?: Partial<CameraData> | null): CameraData {
  const c = camera ?? {};
  const fov = Number.isFinite(c.fov) ? Number(c.fov) : 40;
  const focal = Number.isFinite(c.focalLength) ? Number(c.focalLength) : fovToFocal(fov);
  const aperture = Number.isFinite(c.aperture) ? Number(c.aperture) : (c.dofAperture ?? 2.8);
  return {
    projection: c.projection ?? 'perspective',
    fov,
    near: c.near ?? 0.1,
    far: c.far ?? 500,
    orthoSize: c.orthoSize ?? 4,
    dofEnabled: c.dofEnabled ?? false,
    dofFocus: c.dofFocus ?? c.focusDistance ?? 5,
    dofAperture: c.dofAperture ?? aperture,
    focalLength: focal,
    sensorWidth: c.sensorWidth ?? SENSOR_WIDTH_MM,
    aperture,
    focusMode: c.focusMode ?? 'manual',
    focusObjectId: c.focusObjectId ?? null,
    focusDistance: c.focusDistance ?? c.dofFocus ?? 5,
    iso: c.iso ?? 100,
    shutter: c.shutter ?? 1 / 48,
    exposure: c.exposure ?? 0,
    aspect: c.aspect ?? 'auto',
    guides: c.guides ?? 'thirds',
    xrEnabled: c.xrEnabled ?? false,
    ipdMm: Number.isFinite(c.ipdMm) ? Number(c.ipdMm) : 63,
  };
}

export function aspectValue(aspect?: CameraAspect): number {
  return aspect && aspect !== 'auto' ? ASPECT_VALUES[aspect] : 0;
}

export function horizontalFov(camera: CameraData): number {
  const sensor = camera.sensorWidth ?? SENSOR_WIDTH_MM;
  const focal = Math.max(1, camera.focalLength ?? fovToFocal(camera.fov));
  return (2 * Math.atan(sensor / (2 * focal)) * 180) / Math.PI;
}

export function verticalFov(camera: CameraData, aspect: number): number {
  const h = (horizontalFov(camera) * Math.PI) / 180;
  return (2 * Math.atan(Math.tan(h / 2) / Math.max(0.01, aspect)) * 180) / Math.PI;
}

export function fovToFocal(fovDeg: number, aspect = 16 / 9): number {
  const v = (fovDeg * Math.PI) / 180;
  const hFov = 2 * Math.atan(Math.tan(v / 2) * aspect);
  return SENSOR_WIDTH_MM / (2 * Math.tan(hFov / 2));
}

export function focalToFov(focalMm: number, aspect = 16 / 9): number {
  const hFov = 2 * Math.atan(SENSOR_WIDTH_MM / (2 * Math.max(1, focalMm)));
  return (2 * Math.atan(Math.tan(hFov / 2) / aspect) * 180) / Math.PI;
}

export function exposureFactor(camera: CameraData): number {
  const iso = Math.max(25, camera.iso ?? 100);
  const shutter = Math.max(1 / 8000, Math.min(8, camera.shutter ?? 1 / 48));
  const ev = Math.log2(iso / 100) + Math.log2((1 / shutter) / 48) + (camera.exposure ?? 0);
  return Math.max(0.03, Math.min(24, Math.pow(2, ev)));
}

export function shutterLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '1/48';
  if (seconds >= 1) return `${seconds.toFixed(1)}s`;
  return `1/${Math.round(1 / seconds)}`;
}

/** Blur uniforms in normalized screen space for the bokeh shader. */
export function dofUniforms(camera: CameraData, focusDistance: number) {
  const focus = Math.max(0.02, focusDistance);
  const focalM = Math.max(1, camera.focalLength ?? fovToFocal(camera.fov)) / 1000;
  const sensorM = (camera.sensorWidth ?? SENSOR_WIDTH_MM) / 1000;
  const aperture = Math.max(1, camera.aperture ?? 2.8);
  const physical = (focalM * focalM) / (aperture * Math.max(0.01, focus - focalM) * Math.max(0.01, focus) * sensorM);
  return {
    focus: -focus,
    aperture: Math.max(0.00001, Math.min(0.08, physical)),
    maxblur: 0.018,
  };
}

export function fitAspect(width: number, height: number, ratio: number) {
  if (!ratio) return { width, height };
  if (ratio >= width / Math.max(1, height)) return { width, height: Math.max(2, Math.round(width / ratio)) };
  return { width: Math.max(2, Math.round(height * ratio)), height };
}

export function effectiveRenderSize(project: Project, camera: CameraData): { width: number; height: number } {
  return fitAspect(project.render.width, project.render.height, aspectValue(camera.aspect));
}

export function objectWorldCenter(obj: SceneObject): Vec3 {
  const scale = obj.transform.scale;
  if (obj.mesh) {
    const b = bounds(obj.mesh);
    return [
      obj.transform.position[0] + b.center[0] * scale[0],
      obj.transform.position[1] + b.center[1] * scale[1],
      obj.transform.position[2] + b.center[2] * scale[2],
    ];
  }
  return [...obj.transform.position];
}

export function cameraTargetPoint(project: Project, cameraObj: SceneObject): THREE.Vector3 | null {
  const c = resolveCamera(cameraObj.camera);
  const target = c.focusObjectId ? project.objects.find((o) => o.id === c.focusObjectId) : null;
  if (!target) return null;
  const p = objectWorldCenter(target);
  return new THREE.Vector3(p[0], p[1], p[2]);
}

export type CameraMoveKind =
  | 'dollyIn' | 'dollyOut' | 'trackLeft' | 'trackRight'
  | 'panLeft' | 'panRight' | 'tiltUp' | 'tiltDown'
  | 'zoomIn' | 'zoomOut' | 'orbitLeft' | 'orbitRight';

export interface CameraMoveResult {
  position: Vec3;
  rotation: Vec3;
  fov?: number;
}

/** Deterministic end pose for each cinematic move. */
export function computeCameraMove(cameraObj: SceneObject, kind: CameraMoveKind): CameraMoveResult {
  const p = cameraObj.transform.position;
  const r = cameraObj.transform.rotation;
  const c = resolveCamera(cameraObj.camera);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'XYZ'));
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(q).normalize();
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q).normalize();
  const pos = new THREE.Vector3(p[0], p[1], p[2]);
  const rot: Vec3 = [r[0], r[1], r[2]];
  let fov = c.fov;
  const step = 1.6;

  switch (kind) {
    case 'dollyIn': pos.addScaledVector(forward, step); break;
    case 'dollyOut': pos.addScaledVector(forward, -step); break;
    case 'trackLeft': pos.addScaledVector(right, -step); break;
    case 'trackRight': pos.addScaledVector(right, step); break;
    case 'panLeft': rot[1] += THREE.MathUtils.degToRad(18); break;
    case 'panRight': rot[1] -= THREE.MathUtils.degToRad(18); break;
    case 'tiltUp': rot[0] -= THREE.MathUtils.degToRad(12); break;
    case 'tiltDown': rot[0] += THREE.MathUtils.degToRad(12); break;
    case 'zoomIn': fov = Math.max(8, c.fov * 0.68); break;
    case 'zoomOut': fov = Math.min(120, c.fov / 0.68); break;
    case 'orbitLeft':
    case 'orbitRight': {
      const radius = Math.max(1, c.focusDistance ?? 5);
      const target = pos.clone().addScaledVector(forward, radius);
      const angle = THREE.MathUtils.degToRad(kind === 'orbitLeft' ? 22 : -22);
      const offset = pos.clone().sub(target).applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
      pos.copy(target).add(offset);
      break;
    }
  }

  if (kind === 'orbitLeft' || kind === 'orbitRight') {
    const radius = Math.max(1, c.focusDistance ?? 5);
    const target = cameraObj.transform.position;
    const look = new THREE.Vector3(target[0], target[1], target[2]).add(
      new THREE.Vector3(0, 0, -1)
        .applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'XYZ')))
        .multiplyScalar(radius),
    );
    const dir = look.clone().sub(pos).normalize();
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir);
    const e = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
    rot[0] = e.x; rot[1] = e.y; rot[2] = e.z;
  }

  return { position: [pos.x, pos.y, pos.z], rotation: rot, fov };
}

/** Aim a camera at a scene object's center and returns the resulting rotation. */
export function aimRotationAt(cameraObj: SceneObject, target: SceneObject): Vec3 {
  const p = cameraObj.transform.position;
  const t = objectWorldCenter(target);
  const dir = new THREE.Vector3(t[0] - p[0], t[1] - p[1], t[2] - p[2]).normalize();
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir);
  const e = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
  return [e.x, e.y, e.z];
}

export function isCameraDataValid(camera?: Partial<CameraData> | null): boolean {
  if (!camera) return false;
  const c = resolveCamera(camera);
  if (!Number.isFinite(c.near) || !Number.isFinite(c.far)) return false;
  if (c.projection === 'orthographic') {
    return Number.isFinite(c.orthoSize) && c.orthoSize > 0.001 && c.far > c.near;
  }
  return c.near > 0 && c.far > c.near && Number.isFinite(c.fov) && c.fov > 0.5 && c.fov < 179;
}

export function isObjectHierarchyVisible(project: Project, obj: SceneObject): boolean {
  if (obj.visible === false) return false;
  const col = project.collections.find((c) => c.id === obj.collectionId);
  if (col && col.visible === false) return false;
  let curParentId = obj.parentId;
  const visited = new Set<string>([obj.id]);
  while (curParentId) {
    if (visited.has(curParentId)) break;
    visited.add(curParentId);
    const parent = project.objects.find((o) => o.id === curParentId);
    if (!parent) break;
    if (parent.visible === false) return false;
    const parentCol = project.collections.find((c) => c.id === parent.collectionId);
    if (parentCol && parentCol.visible === false) return false;
    curParentId = parent.parentId;
  }
  return true;
}

/**
 * Resolves the active, valid, visible camera used by Play Mode and Standalone Runtime.
 * Returns null if the scene has no valid configured camera.
 */
export function resolveValidPlayCamera(
  project: Project | null | undefined,
  preferredId?: ID | null,
  overrideId?: ID | null,
): SceneObject | null {
  if (!project) return null;
  const engineMode = resolveEngineMode(project);
  const isEligible = (o: SceneObject | undefined | null): o is SceneObject => {
    if (!o || o.kind !== 'camera' || !o.camera) return false;
    if (!isCameraDataValid(o.camera)) return false;
    if (!isObjectCompatibleWithMode(o, engineMode, project.objects)) return false;
    if (!isObjectHierarchyVisible(project, o)) return false;
    return true;
  };
  if (overrideId) {
    const over = project.objects.find((o) => o.id === overrideId);
    if (isEligible(over)) return over;
  }
  if (preferredId) {
    const pref = project.objects.find((o) => o.id === preferredId);
    if (isEligible(pref)) return pref;
  }
  if (project.activeCameraId && project.activeCameraId !== preferredId) {
    const act = project.objects.find((o) => o.id === project.activeCameraId);
    if (isEligible(act)) return act;
  }
  return project.objects.find((o) => isEligible(o)) ?? null;
}
