import type {
  MaterialStyleData,
  ObjectMotionStyle,
  ProjectStyleSettings,
} from '../../types';

export function defaultMaterialStyle(): MaterialStyleData {
  return {
    shaderModel: 'pbr',
    toonBands: 3,
    toonThreshold: 0.45,
    toonSoftness: 0.04,
    shadowColor: '#2d2d4a',
    shadowStrength: 0.55,
    midtoneColor: '#8d88a8',
    midtoneStrength: 0,
    lightTint: '#ffffff',
    lightWrap: 0,
    specularStrength: 0.35,
    specularThreshold: 0.78,
    specularSoftness: 0.03,
    specularColor: '#ffffff',
    rimStrength: 0.25,
    rimThreshold: 0.65,
    rimSoftness: 0.08,
    rimColor: '#9fb4ff',
    outlineEnabled: false,
    outlineColor: '#0b0c12',
    outlineWidth: 0.018,
    outlineOpacity: 1,
    outlineJitter: 0,
    halftoneStrength: 0,
    halftoneScale: 28,
    halftoneAngle: 32,
    halftoneThreshold: 0.52,
    halftoneColor: '#12131c',
    hatchStrength: 0,
    hatchScale: 24,
    hatchAngle: 45,
    hatchCross: true,
    hatchColor: '#141520',
    grainStrength: 0,
    grainScale: 18,
    colorSteps: 0,
  };
}

export function normalizeMaterialStyle(raw?: Partial<MaterialStyleData> | null): MaterialStyleData {
  return { ...defaultMaterialStyle(), ...(raw ?? {}) };
}

export function defaultObjectMotionStyle(): ObjectMotionStyle {
  return {
    frameStep: 0,
    flattenZ: 0,
    squash: 0,
    smearAmount: 0,
    smearAngle: 0,
    boilAmount: 0,
    boilRate: 8,
  };
}

export function normalizeObjectMotionStyle(raw?: Partial<ObjectMotionStyle> | null): ObjectMotionStyle {
  return { ...defaultObjectMotionStyle(), ...(raw ?? {}) };
}

export function defaultProjectStyle(): ProjectStyleSettings {
  return {
    dimension: '3d',
    shadingOverride: 'material',
    frameStep: 1,
    motionBoil: 0,
    motionBoilFps: 8,
    outlineEnabled: false,
    outlineColor: '#0b0c12',
    outlineWidth: 0.016,
    outlineOpacity: 1,
    outlineJitter: 0,
    useCustomLight: false,
    lightAzimuth: 38,
    lightElevation: 48,
    shadowColor: '#252640',
    shadowStrength: 0.5,
    highlightColor: '#fff8ec',
    highlightStrength: 0.35,
    ambientColor: '#9fb4ff',
    ambientLift: 0.25,
    posterizeLevels: 0,
    chromaticOffset: 0,
    chromaticAngle: 0,
    halftoneStrength: 0,
    halftoneScale: 96,
    halftoneAngle: 30,
    halftoneColor: '#0d0e16',
    grainStrength: 0,
    grainScale: 1.5,
    vignetteStrength: 0,
    edgeInkStrength: 0,
    edgeInkThreshold: 0.14,
    edgeInkColor: '#090a10',
    scanlineStrength: 0,
    saturation: 1,
    contrast: 1,
    brightness: 0,
    colorTint: '#ffffff',
    colorTintStrength: 0,
  };
}

export function normalizeProjectStyle(raw?: Partial<ProjectStyleSettings> | null): ProjectStyleSettings {
  return { ...defaultProjectStyle(), ...(raw ?? {}) };
}

export function hasActivePostStyle(style: ProjectStyleSettings): boolean {
  return (
    style.posterizeLevels >= 2 ||
    style.chromaticOffset > 0.0001 ||
    style.halftoneStrength > 0.001 ||
    style.grainStrength > 0.001 ||
    style.vignetteStrength > 0.001 ||
    style.edgeInkStrength > 0.001 ||
    style.scanlineStrength > 0.001 ||
    Math.abs(style.saturation - 1) > 0.005 ||
    Math.abs(style.contrast - 1) > 0.005 ||
    Math.abs(style.brightness) > 0.005 ||
    style.colorTintStrength > 0.001
  );
}
