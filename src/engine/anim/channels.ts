import type { ExpressionWeights, Project, SceneObject } from '../../types';
import { hexToRgb } from '../../lib/utils';
import { channelLabel } from './anim';
import { resolveCamera } from '../camera/cinematic';

export function objectChannelValue(p: Project, obj: SceneObject, path: string): number[] | null {
  if (path === 'position') return [...obj.transform.position];
  if (path === 'rotation') return [...obj.transform.rotation];
  if (path === 'scale') return [...obj.transform.scale];
  if (path === 'material.color' || path === 'material.roughness' || path === 'material.metallic') {
    const mat = p.materials.find((m) => m.id === obj.mesh?.materialId);
    if (!mat) return null;
    if (path === 'material.color') return hexToRgb(mat.color);
    if (path === 'material.roughness') return [mat.roughness];
    return [mat.metallic];
  }
  if (path === 'light.intensity') return obj.light ? [obj.light.intensity] : null;
  if (path === 'light.color') return obj.light ? hexToRgb(obj.light.color) : null;
  if (path === 'light.distance') return obj.light ? [obj.light.distance] : null;
  if (path === 'light.angle') return obj.light ? [obj.light.angle] : null;
  if (path === 'light.penumbra') return obj.light ? [obj.light.penumbra] : null;
  if (path === 'light.temperature') return obj.light ? [obj.light.temperature ?? 5600] : null;
  if (path === 'camera.fov') return obj.camera ? [obj.camera.fov] : null;
  if (path === 'camera.focusDistance') return obj.camera ? [resolveCamera(obj.camera).focusDistance ?? 5] : null;
  if (path === 'camera.aperture') return obj.camera ? [resolveCamera(obj.camera).aperture ?? 2.8] : null;
  if (path === 'camera.iso') return obj.camera ? [resolveCamera(obj.camera).iso ?? 100] : null;
  if (path === 'camera.shutter') return obj.camera ? [resolveCamera(obj.camera).shutter ?? 1 / 48] : null;
  if (path === 'camera.exposure') return obj.camera ? [resolveCamera(obj.camera).exposure ?? 0] : null;
  if (path.startsWith('bone.')) {
    const boneId = path.split('.')[1];
    return obj.armature ? [...(obj.armature.pose[boneId] ?? [0, 0, 0])] : null;
  }
  if (path.startsWith('expression.')) {
    const key = path.split('.')[1] as keyof ExpressionWeights;
    return [obj.expressions?.[key] ?? 0];
  }
  return null;
}

export function keyframeLabel(target: string, path: string): string {
  return `${target} · ${channelLabel(path)}`;
}
