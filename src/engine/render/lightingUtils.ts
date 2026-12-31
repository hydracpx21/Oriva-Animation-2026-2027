import * as THREE from 'three';
import type { LightData, SceneObject, Vec3 } from '../../types';

export interface LightPreset {
  id: string;
  label: string;
  type: LightData['type'];
  patch: Partial<LightData>;
}

export const TEMPERATURE_PRESETS: Array<{ label: string; kelvin: number }> = [
  { label: 'Vela (1900K)', kelvin: 1900 },
  { label: 'Tungstênio (2800K)', kelvin: 2800 },
  { label: 'Halógena (3400K)', kelvin: 3400 },
  { label: 'Luz do dia (5600K)', kelvin: 5600 },
  { label: 'Nublado (7000K)', kelvin: 7000 },
  { label: 'Céu azul (9500K)', kelvin: 9500 },
];

export const LIGHT_PRESETS: LightPreset[] = [
  {
    id: 'sun-warm',
    label: 'Sol dourado',
    type: 'directional',
    patch: {
      type: 'directional',
      useTemperature: true,
      temperature: 4600,
      color: kelvinToHex(4600),
      intensity: 3.2,
      castShadow: true,
      shadowRadius: 2.2,
      shadowRange: 20,
      shadowMapSize: 4096,
    },
  },
  {
    id: 'studio-soft',
    label: 'Estúdio softbox',
    type: 'area',
    patch: {
      type: 'area',
      useTemperature: true,
      temperature: 5600,
      color: kelvinToHex(5600),
      intensity: 14,
      width: 2.6,
      height: 1.6,
      castShadow: false,
    },
  },
  {
    id: 'dramatic-spot',
    label: 'Spot dramático',
    type: 'spot',
    patch: {
      type: 'spot',
      useTemperature: true,
      temperature: 3800,
      color: kelvinToHex(3800),
      intensity: 24,
      distance: 18,
      decay: 2,
      angle: 0.45,
      penumbra: 0.55,
      castShadow: true,
      shadowRadius: 2.6,
      shadowMapSize: 2048,
    },
  },
  {
    id: 'neon-cyan',
    label: 'Neon ciano',
    type: 'point',
    patch: {
      type: 'point',
      useTemperature: false,
      color: '#2be4ff',
      intensity: 16,
      distance: 12,
      decay: 2,
      castShadow: true,
      shadowRadius: 3.0,
      shadowMapSize: 2048,
    },
  },
  {
    id: 'moon-night',
    label: 'Lua noturna',
    type: 'directional',
    patch: {
      type: 'directional',
      useTemperature: true,
      temperature: 8500,
      color: kelvinToHex(8500),
      intensity: 1.45,
      castShadow: true,
      shadowRadius: 3.2,
      shadowRange: 24,
      shadowMapSize: 2048,
    },
  },
];

/**
 * Converts a correlated color temperature in Kelvin (1000K..15000K) to a hex sRGB color
 * using Tanner Helland's blackbody approximation.
 */
export function kelvinToHex(kelvin: number): string {
  const k = Math.max(1000, Math.min(15000, Number.isFinite(kelvin) ? kelvin : 5600)) / 100;
  let r: number;
  let g: number;
  let b: number;

  if (k <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(Math.max(1, k)) - 161.1195681661;
    b = k <= 19 ? 0 : 138.5177312231 * Math.log(Math.max(1, k - 10)) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(Math.max(1, k - 60), -0.1332047592);
    g = 288.1221695283 * Math.pow(Math.max(1, k - 60), -0.0755148492);
    b = 255;
  }

  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const hex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function effectiveLightColorHex(light: Partial<LightData>): string {
  if (light.useTemperature) {
    return kelvinToHex(light.temperature ?? 5600);
  }
  return light.color || '#ffffff';
}

export function normalizeLightData(raw?: Partial<LightData> | null): LightData {
  const type: LightData['type'] = raw?.type ?? 'point';
  const defaultIntensity =
    type === 'ambient' ? 0.55 : type === 'directional' ? 2.6 : type === 'area' ? 12 : type === 'spot' ? 18 : 12;
  const defaultDistance = type === 'point' || type === 'spot' ? 18 : 0;
  const temperature = Number.isFinite(raw?.temperature) ? Number(raw!.temperature) : 5600;
  const useTemperature = Boolean(raw?.useTemperature);
  const color = raw?.color ?? (useTemperature ? kelvinToHex(temperature) : '#ffffff');
  const shadowMapSize: 512 | 1024 | 2048 | 4096 =
    raw?.shadowMapSize === 512 || raw?.shadowMapSize === 1024 || raw?.shadowMapSize === 2048 || raw?.shadowMapSize === 4096
      ? raw.shadowMapSize
      : type === 'directional'
        ? 4096
        : 2048;

  return {
    type,
    color,
    temperature,
    useTemperature,
    intensity: Number.isFinite(raw?.intensity) ? Math.max(0, Number(raw!.intensity)) : defaultIntensity,
    distance: Number.isFinite(raw?.distance) ? Math.max(0, Number(raw!.distance)) : defaultDistance,
    decay: Number.isFinite(raw?.decay) ? Math.max(0, Math.min(4, Number(raw!.decay))) : 2,
    angle: Number.isFinite(raw?.angle) ? Math.max(0.05, Math.min(Math.PI / 2 - 0.02, Number(raw!.angle))) : 0.58,
    penumbra: Number.isFinite(raw?.penumbra) ? Math.max(0, Math.min(1, Number(raw!.penumbra))) : 0.4,
    castShadow: raw?.castShadow !== undefined ? Boolean(raw.castShadow) : type !== 'ambient' && type !== 'area',
    width: Number.isFinite(raw?.width) ? Math.max(0.1, Number(raw!.width)) : 2,
    height: Number.isFinite(raw?.height) ? Math.max(0.1, Number(raw!.height)) : 1.2,
    shadowRadius: Number.isFinite(raw?.shadowRadius) ? Math.max(0, Math.min(16, Number(raw!.shadowRadius))) : 2.0,
    shadowBias: Number.isFinite(raw?.shadowBias) ? Number(raw!.shadowBias) : -0.00025,
    shadowRange: Number.isFinite(raw?.shadowRange) ? Math.max(4, Math.min(80, Number(raw!.shadowRange))) : 20,
    shadowMapSize,
    groundColor: raw?.groundColor ?? '#3d434f',
    showGizmo: raw?.showGizmo !== undefined ? Boolean(raw.showGizmo) : true,
  };
}

const _aimDir = new THREE.Vector3();
const _aimQuat = new THREE.Quaternion();
const _aimEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _forwardZ = new THREE.Vector3(0, 0, -1);

/**
 * Computes an XYZ Euler rotation aligning local -Z (light emission direction)
 * from `fromPos` toward `targetPos`.
 */
export function aimDirectionRotation(fromPos: Vec3, targetPos: Vec3): Vec3 {
  _aimDir.set(targetPos[0] - fromPos[0], targetPos[1] - fromPos[1], targetPos[2] - fromPos[2]);
  if (_aimDir.lengthSq() < 1e-6) {
    return [-Math.PI / 4, Math.PI / 5, 0];
  }
  _aimDir.normalize();
  _aimQuat.setFromUnitVectors(_forwardZ, _aimDir);
  _aimEuler.setFromQuaternion(_aimQuat, 'XYZ');
  return [_aimEuler.x, _aimEuler.y, _aimEuler.z];
}

export function objectCenterForAim(obj: SceneObject): Vec3 {
  return [...obj.transform.position];
}
