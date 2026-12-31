import * as THREE from 'three';
import type { DynamicWeatherData, WeatherFrequency, WeatherType } from '../../types';

export const WEATHER_LABELS: Record<WeatherType, string> = {
  clear: 'Céu limpo',
  cloudy: 'Nublado',
  overcast: 'Encoberto',
  drizzle: 'Garoa',
  rain: 'Chuva',
  storm: 'Tempestade',
  snow: 'Neve',
  blizzard: 'Nevasca',
  fog: 'Neblina',
  windy: 'Ventania',
  sandstorm: 'Tempestade de areia',
  aurora: 'Aurora boreal',
};

export const WEATHER_FREQUENCY_LABELS: Record<WeatherFrequency, string> = {
  low: 'Baixa (70–110s)',
  normal: 'Normal (35–55s)',
  high: 'Alta (16–28s)',
  extreme: 'Extrema (8–14s)',
  custom: 'Personalizada',
};

export const DEFAULT_DYNAMIC_WEATHER: DynamicWeatherData = {
  enabled: false,
  dayNightEnabled: true,
  timeOfDay: 13.5,
  cycleSpeed: 0.75,
  autoWeather: true,
  currentWeather: 'clear',
  frequency: 'normal',
  customIntervalSec: 40,
  transitionSpeed: 1,
  cloudsEnabled: true,
  starsEnabled: true,
  particlesEnabled: true,
  lightningEnabled: true,
  windStrength: 0.85,
  nightDarkness: 0.94,
};

export function normalizeWeatherData(raw?: Partial<DynamicWeatherData> | null): DynamicWeatherData {
  const validType = raw?.currentWeather && raw.currentWeather in WEATHER_LABELS
    ? raw.currentWeather
    : DEFAULT_DYNAMIC_WEATHER.currentWeather;
  const validFreq = raw?.frequency && raw.frequency in WEATHER_FREQUENCY_LABELS
    ? raw.frequency
    : DEFAULT_DYNAMIC_WEATHER.frequency;
  return {
    ...DEFAULT_DYNAMIC_WEATHER,
    ...(raw ?? {}),
    currentWeather: validType,
    frequency: validFreq,
    customIntervalSec: Number.isFinite(raw?.customIntervalSec)
      ? Math.max(5, Math.min(240, Math.round(raw!.customIntervalSec as number)))
      : DEFAULT_DYNAMIC_WEATHER.customIntervalSec,
    timeOfDay: Number.isFinite(raw?.timeOfDay)
      ? (((raw!.timeOfDay as number) % 24) + 24) % 24
      : DEFAULT_DYNAMIC_WEATHER.timeOfDay,
    cycleSpeed: Number.isFinite(raw?.cycleSpeed)
      ? Math.max(0, Math.min(8, raw!.cycleSpeed as number))
      : DEFAULT_DYNAMIC_WEATHER.cycleSpeed,
    transitionSpeed: Number.isFinite(raw?.transitionSpeed)
      ? Math.max(0.15, Math.min(4, raw!.transitionSpeed as number))
      : DEFAULT_DYNAMIC_WEATHER.transitionSpeed,
    windStrength: Number.isFinite(raw?.windStrength)
      ? Math.max(0, Math.min(2.5, raw!.windStrength as number))
      : DEFAULT_DYNAMIC_WEATHER.windStrength,
    nightDarkness: Number.isFinite(raw?.nightDarkness)
      ? Math.max(0.4, Math.min(1, raw!.nightDarkness as number))
      : DEFAULT_DYNAMIC_WEATHER.nightDarkness,
  };
}

interface WeatherPreset {
  cloudCoverage: number;   // 0..1
  cloudDarkness: number;   // 0..1
  rain: number;            // 0..1
  snow: number;            // 0..1
  fog: number;             // 0..1
  wind: number;            // 0..2.2
  lightDim: number;        // 0.15..1
  lightning: number;       // 0..1
  mistOpacity: number;     // 0..1
  dust: number;            // 0..1
  aurora: number;          // 0..1
}

const WEATHER_PRESETS: Record<WeatherType, WeatherPreset> = {
  clear:     { cloudCoverage: 0.16, cloudDarkness: 0.04, rain: 0,    snow: 0,    fog: 0.00, wind: 0.25, lightDim: 1.00, lightning: 0,    mistOpacity: 0.00, dust: 0.00, aurora: 0.05 },
  cloudy:    { cloudCoverage: 0.68, cloudDarkness: 0.36, rain: 0,    snow: 0,    fog: 0.16, wind: 0.50, lightDim: 0.62, lightning: 0,    mistOpacity: 0.16, dust: 0.00, aurora: 0.00 },
  overcast:  { cloudCoverage: 0.94, cloudDarkness: 0.72, rain: 0,    snow: 0,    fog: 0.38, wind: 0.75, lightDim: 0.38, lightning: 0.04, mistOpacity: 0.34, dust: 0.00, aurora: 0.00 },
  drizzle:   { cloudCoverage: 0.78, cloudDarkness: 0.52, rain: 0.34, snow: 0,    fog: 0.34, wind: 0.62, lightDim: 0.50, lightning: 0,    mistOpacity: 0.32, dust: 0.00, aurora: 0.00 },
  rain:      { cloudCoverage: 0.90, cloudDarkness: 0.74, rain: 0.78, snow: 0,    fog: 0.54, wind: 1.05, lightDim: 0.34, lightning: 0.06, mistOpacity: 0.54, dust: 0.00, aurora: 0.00 },
  storm:     { cloudCoverage: 0.98, cloudDarkness: 0.96, rain: 1.00, snow: 0,    fog: 0.70, wind: 1.90, lightDim: 0.18, lightning: 1.00, mistOpacity: 0.74, dust: 0.00, aurora: 0.00 },
  snow:      { cloudCoverage: 0.80, cloudDarkness: 0.28, rain: 0,    snow: 0.76, fog: 0.46, wind: 0.55, lightDim: 0.64, lightning: 0,    mistOpacity: 0.42, dust: 0.00, aurora: 0.00 },
  blizzard:  { cloudCoverage: 0.96, cloudDarkness: 0.55, rain: 0,    snow: 1.00, fog: 0.88, wind: 2.15, lightDim: 0.34, lightning: 0,    mistOpacity: 0.86, dust: 0.00, aurora: 0.00 },
  fog:       { cloudCoverage: 0.84, cloudDarkness: 0.44, rain: 0,    snow: 0,    fog: 0.96, wind: 0.20, lightDim: 0.42, lightning: 0,    mistOpacity: 0.92, dust: 0.00, aurora: 0.00 },
  windy:     { cloudCoverage: 0.54, cloudDarkness: 0.28, rain: 0,    snow: 0,    fog: 0.20, wind: 1.95, lightDim: 0.78, lightning: 0,    mistOpacity: 0.44, dust: 0.35, aurora: 0.00 },
  sandstorm: { cloudCoverage: 0.88, cloudDarkness: 0.64, rain: 0,    snow: 0,    fog: 0.86, wind: 2.05, lightDim: 0.42, lightning: 0,    mistOpacity: 0.82, dust: 1.00, aurora: 0.00 },
  aurora:    { cloudCoverage: 0.20, cloudDarkness: 0.08, rain: 0,    snow: 0,    fog: 0.14, wind: 0.32, lightDim: 0.86, lightning: 0,    mistOpacity: 0.14, dust: 0.00, aurora: 1.00 },
};

const ALL_WEATHER_TYPES: WeatherType[] = [
  'clear', 'cloudy', 'overcast', 'drizzle', 'rain', 'storm',
  'snow', 'blizzard', 'fog', 'windy', 'sandstorm', 'aurora',
];

const FREQ_RANGES: Record<Exclude<WeatherFrequency, 'custom'>, [number, number]> = {
  low: [70, 110],
  normal: [35, 55],
  high: [16, 28],
  extreme: [8, 14],
};

export interface WeatherLiveSnapshot {
  enabled: boolean;
  timeOfDay: number;
  formattedTime: string;
  phaseLabel: string;
  weather: WeatherType;
  weatherLabel: string;
  nextChangeSec: number;
}

export interface WeatherLightingFrame {
  active: boolean;
  sunDirection: THREE.Vector3;
  moonDirection: THREE.Vector3;
  sunElevation: number;
  dayFactor: number;       // 0 = full night, 1 = full daylight
  twilightFactor: number;  // peak at sunrise / sunset
  keyColor: THREE.Color;
  keyIntensity: number;
  keyPosition: THREE.Vector3;
  fillColor: THREE.Color;
  fillIntensity: number;
  ambientColor: THREE.Color;
  ambientIntensity: number;
  hemiSkyColor: THREE.Color;
  hemiGroundColor: THREE.Color;
  hemiIntensity: number;
  envIntensityMult: number;
  bgIntensityMult: number;
  exposureMult: number;
  sceneSunScale: number;   // Scales user sun/ambient lights so lamps/torches pop at night
  groundLightScale: number;// Scales unlit ground/grid plane brightness
  fogActive: boolean;
  fogStrength: number;
  fogColor: THREE.Color;
  fogNear: number;
  fogFar: number;
  lightningFlash: number;
  cloudDarkness: number;
}

const RAIN_COUNT = 2200;
const SNOW_COUNT = 1800;
const DUST_COUNT = 1400;
const MIST_COUNT = 220;
const BOX_XZ = 46;
const BOX_Y = 26;

function createSoftCircleTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(235,245,255,0.75)');
  g.addColorStop(1, 'rgba(220,235,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createMistTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  g.addColorStop(0, 'rgba(225,232,242,0.44)');
  g.addColorStop(0.5, 'rgba(205,216,232,0.18)');
  g.addColorStop(1, 'rgba(190,204,222,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function formatHour(timeOfDay: number): string {
  const wrapped = ((timeOfDay % 24) + 24) % 24;
  const hh = Math.floor(wrapped);
  const mm = Math.floor((wrapped - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function phaseLabelForHour(timeOfDay: number): string {
  const h = ((timeOfDay % 24) + 24) % 24;
  if (h >= 5.2 && h < 7.2) return 'Amanhecer';
  if (h >= 7.2 && h < 17.0) return 'Dia';
  if (h >= 17.0 && h < 19.3) return 'Entardecer';
  return 'Noite';
}

function pickNextWeather(current: WeatherType, dayFactor: number): WeatherType {
  // Natural meteorological Markov graph weighted by time of day
  const isNight = dayFactor < 0.35;
  const nightAuroraW = isNight ? 2.4 : 0.15;
  const fogBoost = dayFactor < 0.5 ? 1.45 : 0.85;

  const baseWeights: Partial<Record<WeatherType, Array<[WeatherType, number]>>> = {
    clear:     [['cloudy', 2.8], ['windy', 1.7], ['fog', 1.1 * fogBoost], ['drizzle', 0.9], ['snow', 0.8], ['rain', 0.6], ['sandstorm', 0.55], ['aurora', nightAuroraW]],
    cloudy:    [['clear', 1.8], ['overcast', 2.3], ['drizzle', 2.1], ['rain', 1.8], ['fog', 1.5 * fogBoost], ['windy', 1.4], ['snow', 1.1], ['storm', 0.8]],
    overcast:  [['rain', 2.5], ['storm', 1.9], ['drizzle', 2.0], ['cloudy', 1.7], ['fog', 1.5], ['snow', 1.1], ['blizzard', 0.75]],
    drizzle:   [['rain', 2.4], ['cloudy', 2.0], ['overcast', 1.6], ['fog', 1.4 * fogBoost], ['storm', 1.0], ['clear', 0.9], ['snow', 0.7]],
    rain:      [['storm', 2.3], ['overcast', 1.9], ['drizzle', 1.8], ['cloudy', 1.6], ['fog', 1.2], ['windy', 0.9], ['clear', 0.6]],
    storm:     [['rain', 2.8], ['overcast', 2.1], ['windy', 1.5], ['cloudy', 1.5], ['fog', 1.0], ['drizzle', 0.8]],
    snow:      [['blizzard', 1.8], ['cloudy', 2.0], ['overcast', 1.4], ['fog', 1.5], ['clear', 1.4], ['windy', 1.1], ['aurora', nightAuroraW * 0.8]],
    blizzard:  [['snow', 2.8], ['overcast', 1.8], ['windy', 1.6], ['fog', 1.4], ['cloudy', 1.1]],
    fog:       [['cloudy', 2.2], ['clear', 1.6], ['drizzle', 1.6], ['overcast', 1.3], ['rain', 0.9], ['snow', 0.9], ['aurora', nightAuroraW * 0.6]],
    windy:     [['clear', 1.7], ['cloudy', 2.0], ['sandstorm', 1.5], ['storm', 1.4], ['rain', 1.1], ['blizzard', 0.9], ['overcast', 1.1]],
    sandstorm: [['windy', 2.6], ['clear', 1.6], ['fog', 1.2], ['cloudy', 1.2], ['overcast', 0.9]],
    aurora:    [['clear', 2.6], ['cloudy', 1.4], ['snow', 1.0], ['fog', 1.1], ['windy', 0.8]],
  };

  const table = baseWeights[current] ?? ALL_WEATHER_TYPES.filter((w) => w !== current).map((w) => [w, 1]);
  const total = table.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [type, w] of table) {
    r -= w;
    if (r <= 0) return type;
  }
  return table[0][0];
}

// Reusable scratch colors to avoid per-frame allocations
const cDayZenith = new THREE.Color('#235da8');
const cDayHorizon = new THREE.Color('#97bfe8');
const cTwilightZenith = new THREE.Color('#181f46');
const cTwilightHorizon = new THREE.Color('#d86c42');
const cNightZenith = new THREE.Color('#010206');
const cNightHorizon = new THREE.Color('#03060e');
const cOvercastDay = new THREE.Color('#535f6e');
const cOvercastNight = new THREE.Color('#020409');
const cStormDay = new THREE.Color('#1a212b');
const cStormNight = new THREE.Color('#010204');
const cFogDay = new THREE.Color('#9aa6b5');
const cFogNight = new THREE.Color('#050810');
const cSnowDay = new THREE.Color('#b4c4d8');
const cSnowNight = new THREE.Color('#060a14');
const cSandDay = new THREE.Color('#b88958');
const cSandNight = new THREE.Color('#140d07');

const cKeyDay = new THREE.Color('#fff7ea');
const cKeySunset = new THREE.Color('#ff8946');
const cKeyMoon = new THREE.Color('#6b95dc');
const cKeyStorm = new THREE.Color('#869ab8');
const cLightning = new THREE.Color('#d8e8ff');

const cFillDay = new THREE.Color('#cfe0ff');
const cFillTwilight = new THREE.Color('#6d629c');
const cFillNight = new THREE.Color('#0c162b');

const cAmbDay = new THREE.Color('#c5d7ef');
const cAmbTwilight = new THREE.Color('#4a3f68');
const cAmbNight = new THREE.Color('#050a16');

const cHemiGroundDay = new THREE.Color('#3f454f');
const cHemiGroundNight = new THREE.Color('#020306');

/**
 * Unified Dynamic Atmosphere, Day/Night Cycle & Weather Engine.
 * Works inside a SINGLE Skybox (procedural sky dome or layered over an imported 360°/HDR/3D skybox)
 * across both Editor and Runtime.
 */
export class DynamicWeatherSystem {
  readonly group = new THREE.Group();
  private skyDome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private rainLines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private rainSeeds: Float32Array;
  private snowPoints: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private snowSeeds: Float32Array;
  private dustPoints: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private dustSeeds: Float32Array;
  private mistPoints: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private mistSeeds: Float32Array;
  private snowTex: THREE.CanvasTexture;
  private mistTex: THREE.CanvasTexture;
  private boltLine: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private boltPositions: Float32Array;

  private elapsed = 0;
  private config: DynamicWeatherData = { ...DEFAULT_DYNAMIC_WEATHER };
  private lastConfigSig = '';
  private simTimeOfDay = DEFAULT_DYNAMIC_WEATHER.timeOfDay;
  private activeWeather: WeatherType = DEFAULT_DYNAMIC_WEATHER.currentWeather;
  private nextChangeTimer = 38;
  private current: WeatherPreset = { ...WEATHER_PRESETS.clear };

  // Lightning state
  private lightningCooldown = 4;
  private lightningFlash = 0;
  private lightningDoubleStrike = 0;
  private boltLife = 0;
  private boltAnchor = new THREE.Vector3();

  // Public scratch frame output (zero allocation)
  readonly lighting: WeatherLightingFrame = {
    active: false,
    sunDirection: new THREE.Vector3(0.4, 0.7, 0.4).normalize(),
    moonDirection: new THREE.Vector3(-0.4, 0.5, -0.4).normalize(),
    sunElevation: 0.7,
    dayFactor: 1,
    twilightFactor: 0,
    keyColor: new THREE.Color('#fff7ea'),
    keyIntensity: 1.6,
    keyPosition: new THREE.Vector3(8, 12, 8),
    fillColor: new THREE.Color('#d2e2ff'),
    fillIntensity: 0.5,
    ambientColor: new THREE.Color('#c8d9f0'),
    ambientIntensity: 0.35,
    hemiSkyColor: new THREE.Color('#c8d9f0'),
    hemiGroundColor: new THREE.Color('#424852'),
    hemiIntensity: 0.65,
    envIntensityMult: 1,
    bgIntensityMult: 1,
    exposureMult: 1,
    sceneSunScale: 1,
    groundLightScale: 1,
    fogActive: false,
    fogStrength: 0,
    fogColor: new THREE.Color('#9aa6b5'),
    fogNear: 20,
    fogFar: 180,
    lightningFlash: 0,
    cloudDarkness: 0,
  };

  private lastEmitAt = 0;
  private liveListeners = new Set<(snap: WeatherLiveSnapshot) => void>();

  // Scratch vectors/colors
  private tmpZenith = new THREE.Color();
  private tmpHorizon = new THREE.Color();
  private tmpCloudTint = new THREE.Color();
  private tmpCloudLit = new THREE.Color();
  private tmpFog = new THREE.Color();
  private tmpToneA = new THREE.Color();
  private tmpToneB = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.group.name = 'prism-dynamic-weather';
    this.group.visible = false;

    // 1. Atmospheric Sky Dome Shader (Sun, Moon, Stars, Aurora, Sandstorm, Drifting FBM Clouds, Horizon Fog, Lightning, Night Darkness)
    const domeGeo = new THREE.SphereGeometry(280, 48, 32);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      transparent: true,
      fog: false,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 1 },
        uIsOverlay: { value: 0 },
        uNightDarkness: { value: 0.94 },
        uZenith: { value: new THREE.Color('#235da8') },
        uHorizon: { value: new THREE.Color('#97bfe8') },
        uFogColor: { value: new THREE.Color('#97bfe8') },
        uFogStrength: { value: 0 },
        uCloudColor: { value: new THREE.Color('#ffffff') },
        uCloudLitColor: { value: new THREE.Color('#fff5e0') },
        uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.4).normalize() },
        uMoonDir: { value: new THREE.Vector3(-0.4, 0.5, -0.4).normalize() },
        uDayFactor: { value: 1 },
        uTwilightFactor: { value: 0 },
        uCloudCoverage: { value: 0.25 },
        uCloudDarkness: { value: 0.1 },
        uStarsAlpha: { value: 0 },
        uAurora: { value: 0 },
        uSandstorm: { value: 0 },
        uLightning: { value: 0 },
        uWindOffset: { value: new THREE.Vector2(0, 0) },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        varying vec3 vDir;

        uniform float uTime;
        uniform float uOpacity;
        uniform float uIsOverlay;
        uniform float uNightDarkness;
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uFogColor;
        uniform float uFogStrength;
        uniform vec3 uCloudColor;
        uniform vec3 uCloudLitColor;
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        uniform float uDayFactor;
        uniform float uTwilightFactor;
        uniform float uCloudCoverage;
        uniform float uCloudDarkness;
        uniform float uStarsAlpha;
        uniform float uAurora;
        uniform float uSandstorm;
        uniform float uLightning;
        uniform vec2 uWindOffset;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p = rot * p * 2.06 + vec2(13.7, 7.1);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vDir);
          float h = clamp(dir.y, -1.0, 1.0);
          float hUp = max(0.0, h);

          // Base gradient sky
          float gradMix = pow(hUp, 0.56);
          vec3 sky = mix(uHorizon, uZenith, gradMix);

          // Warm sunrise/sunset horizon band near sun azimuth
          float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
          float moonDot = max(0.0, dot(dir, normalize(uMoonDir)));
          float horizonBand = exp(-abs(h) * 5.2);
          sky += vec3(0.95, 0.38, 0.16) * pow(sunDot, 3.0) * horizonBand * uTwilightFactor * 0.85 * (1.0 - uSandstorm * 0.6);

          // Subtle lower hemisphere grounding
          if (h < 0.0) {
            sky = mix(uHorizon, uZenith * 0.22, min(1.0, -h * 3.0));
          }

          // Sun disk & Mie aureole (hidden under thick clouds / sandstorm)
          float cloudBlock = clamp(1.0 - max(uCloudCoverage, uSandstorm) * 0.88, 0.05, 1.0);
          float sunHalo = pow(sunDot, 16.0) * 0.55 + pow(sunDot, 220.0) * 1.4;
          float sunDisk = smoothstep(0.9985, 0.9994, sunDot) * 2.2;
          vec3 sunCol = mix(vec3(1.0, 0.55, 0.28), vec3(1.0, 0.96, 0.88), clamp(uDayFactor, 0.0, 1.0));
          float sunVis = smoothstep(-0.08, 0.14, uSunDir.y) * smoothstep(-0.02, 0.06, h) * cloudBlock;
          sky += sunCol * (sunHalo + sunDisk) * sunVis;

          // Moon disk & crisp cool halo
          float moonHalo = pow(moonDot, 42.0) * 0.28;
          float moonDisk = smoothstep(0.9988, 0.9995, moonDot) * 1.25;
          float moonVis = smoothstep(-0.05, 0.12, uMoonDir.y) * smoothstep(-0.02, 0.08, h) * (1.0 - uDayFactor * 0.88) * cloudBlock;
          sky += vec3(0.72, 0.84, 1.0) * (moonHalo + moonDisk) * moonVis;

          // Twinkling night starfield
          float starAlpha = 0.0;
          if (uStarsAlpha > 0.01 && h > 0.02) {
            vec2 starUv = vec2(atan(dir.z, dir.x) * 44.0, asin(clamp(dir.y, -1.0, 1.0)) * 54.0);
            vec2 cell = floor(starUv);
            vec2 local = fract(starUv) - 0.5;
            float rnd = hash21(cell);
            if (rnd > 0.966) {
              float d = length(local);
              float twinkle = 0.65 + 0.35 * sin(uTime * (2.0 + rnd * 4.5) + rnd * 62.0);
              float star = smoothstep(0.19, 0.02, d) * twinkle * smoothstep(0.02, 0.22, h);
              starAlpha = star * uStarsAlpha * cloudBlock;
              sky += mix(vec3(0.80, 0.88, 1.0), vec3(1.0, 0.92, 0.80), fract(rnd * 17.3)) * starAlpha * 1.35;
            }
          }

          // Shimmering Aurora Borealis ribbons during night / twilight
          float auroraGlow = 0.0;
          if (uAurora > 0.01 && h > 0.05 && uDayFactor < 0.72) {
            vec2 aUv = vec2(atan(dir.z, dir.x) * 1.9 + dir.x * 0.6, h * 3.8);
            float wave = sin(aUv.x * 2.4 + uTime * 0.28 + fbm(aUv * 1.5 + uTime * 0.05) * 3.2);
            float curtain = exp(-pow(wave, 2.0) * 3.4) * smoothstep(0.05, 0.32, h) * smoothstep(0.95, 0.25, h);
            float rays = 0.55 + 0.45 * noise(vec2(aUv.x * 9.0 + uTime * 0.45, aUv.y * 2.5 - uTime * 0.2));
            float nightVis = (1.0 - smoothstep(0.1, 0.72, uDayFactor));
            auroraGlow = curtain * rays * uAurora * nightVis * (0.45 + 0.55 * cloudBlock);
            vec3 aCol = mix(vec3(0.10, 0.92, 0.54), vec3(0.36, 0.42, 0.96), clamp(h * 1.5, 0.0, 1.0));
            sky += aCol * auroraGlow * 0.85;
          }

          // Layered procedural FBM drifting clouds
          float cloudDensity = 0.0;
          if (h > 0.01 && uCloudCoverage > 0.02) {
            vec2 p1 = dir.xz / (h + 0.18) * 1.65 + uWindOffset * 0.32;
            vec2 p2 = dir.xz / (h + 0.26) * 2.85 + uWindOffset * 0.54 + vec2(4.2, -3.1);
            float n1 = fbm(p1);
            float n2 = fbm(p2);
            float combined = n1 * 0.68 + n2 * 0.32;
            float threshold = mix(0.82, 0.16, clamp(uCloudCoverage, 0.0, 1.0));
            cloudDensity = smoothstep(threshold - 0.18, threshold + 0.22, combined);
            cloudDensity *= smoothstep(0.01, 0.20, h);
            float rimLight = pow(max(sunDot, moonDot * 0.55), 3.0) * (1.0 - cloudDensity * 0.55);
            vec3 cCol = mix(uCloudColor, uCloudLitColor, rimLight * (1.0 - uCloudDarkness * 0.55));
            cCol += vec3(0.75, 0.86, 1.0) * uLightning * (0.45 + n2 * 0.95);
            sky = mix(sky, cCol, clamp(cloudDensity * (0.55 + uCloudDarkness * 0.42), 0.0, 0.96));
          }

          // Horizon fog & sandstorm haze integration with scene fog
          float horizonFog = exp(-abs(h) * mix(6.5, 1.85, clamp(max(uFogStrength, uSandstorm), 0.0, 1.0)));
          float fogBlend = clamp(horizonFog * uFogStrength * 0.95 + uSandstorm * 0.48, 0.0, 0.96);
          sky = mix(sky, uFogColor, fogBlend);

          // Ambient lightning sky flash
          sky += vec3(0.55, 0.68, 0.95) * uLightning * 0.55;

          float outAlpha = uOpacity;
          if (uIsOverlay > 0.5) {
            // Over a SINGLE imported 360°/HDR/3D skybox: keep the imported skybox vivid on clear day,
            // smoothly cover with deep night darkness, fog/sandstorm veil, stars, aurora, moon, clouds & lightning!
            float nightVeil = (1.0 - uDayFactor) * (0.85 + 0.135 * uNightDarkness);
            float hazeVeil = max(uCloudDarkness * 0.56, fogBlend);
            float celestialAlpha = max(
              max(sunDisk * sunVis * 0.35, max(moonVis * moonDisk, starAlpha)),
              auroraGlow * 0.85
            );
            outAlpha = clamp(
              max(max(nightVeil, max(hazeVeil, cloudDensity * 0.90)), celestialAlpha) + uLightning * 0.45,
              0.0,
              0.985
            ) * uOpacity;
          }

          gl_FragColor = vec4(sky, outAlpha);
          #include <colorspace_fragment>
        }
      `,
    });
    this.skyDome = new THREE.Mesh(domeGeo, domeMat);
    this.skyDome.renderOrder = -950;
    this.skyDome.frustumCulled = false;
    this.group.add(this.skyDome);

    // 2. 3D Rain / Storm Streaks
    this.rainSeeds = new Float32Array(RAIN_COUNT * 4);
    const rainPos = new Float32Array(RAIN_COUNT * 6);
    for (let i = 0; i < RAIN_COUNT; i++) {
      this.rainSeeds[i * 4] = (Math.random() - 0.5) * BOX_XZ;
      this.rainSeeds[i * 4 + 1] = Math.random() * BOX_Y - BOX_Y * 0.3;
      this.rainSeeds[i * 4 + 2] = (Math.random() - 0.5) * BOX_XZ;
      this.rainSeeds[i * 4 + 3] = 0.8 + Math.random() * 0.5;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: '#b8d0ec',
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      fog: true,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    this.rainLines.renderOrder = 20;
    this.group.add(this.rainLines);

    // 3. 3D Snow / Blizzard Flakes
    this.snowTex = createSoftCircleTexture();
    this.snowSeeds = new Float32Array(SNOW_COUNT * 4);
    const snowPos = new Float32Array(SNOW_COUNT * 3);
    for (let i = 0; i < SNOW_COUNT; i++) {
      this.snowSeeds[i * 4] = (Math.random() - 0.5) * BOX_XZ;
      this.snowSeeds[i * 4 + 1] = Math.random() * BOX_Y - BOX_Y * 0.3;
      this.snowSeeds[i * 4 + 2] = (Math.random() - 0.5) * BOX_XZ;
      this.snowSeeds[i * 4 + 3] = Math.random() * Math.PI * 2;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
    const snowMat = new THREE.PointsMaterial({
      color: '#edf4ff',
      map: this.snowTex,
      size: 0.22,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      fog: true,
    });
    this.snowPoints = new THREE.Points(snowGeo, snowMat);
    this.snowPoints.frustumCulled = false;
    this.snowPoints.visible = false;
    this.snowPoints.renderOrder = 21;
    this.group.add(this.snowPoints);

    // 4. Wind-blown Dust / Sandstorm Grains
    this.dustSeeds = new Float32Array(DUST_COUNT * 4);
    const dustPos = new Float32Array(DUST_COUNT * 3);
    for (let i = 0; i < DUST_COUNT; i++) {
      this.dustSeeds[i * 4] = (Math.random() - 0.5) * BOX_XZ;
      this.dustSeeds[i * 4 + 1] = Math.random() * 14 - 2.0;
      this.dustSeeds[i * 4 + 2] = (Math.random() - 0.5) * BOX_XZ;
      this.dustSeeds[i * 4 + 3] = 0.7 + Math.random() * 0.9;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dustMat = new THREE.PointsMaterial({
      color: '#d4a36a',
      map: this.snowTex,
      size: 0.16,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      fog: true,
    });
    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    this.dustPoints.frustumCulled = false;
    this.dustPoints.visible = false;
    this.dustPoints.renderOrder = 20;
    this.group.add(this.dustPoints);

    // 5. Low-lying Fog / Mist / Sandstorm Wisps
    this.mistTex = createMistTexture();
    this.mistSeeds = new Float32Array(MIST_COUNT * 4);
    const mistPos = new Float32Array(MIST_COUNT * 3);
    for (let i = 0; i < MIST_COUNT; i++) {
      this.mistSeeds[i * 4] = (Math.random() - 0.5) * 58;
      this.mistSeeds[i * 4 + 1] = Math.random() * 7.5 - 1.5;
      this.mistSeeds[i * 4 + 2] = (Math.random() - 0.5) * 58;
      this.mistSeeds[i * 4 + 3] = 0.6 + Math.random() * 0.8;
    }
    const mistGeo = new THREE.BufferGeometry();
    mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPos, 3));
    const mistMat = new THREE.PointsMaterial({
      color: '#cdd8e6',
      map: this.mistTex,
      size: 8.5,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      fog: true,
    });
    this.mistPoints = new THREE.Points(mistGeo, mistMat);
    this.mistPoints.frustumCulled = false;
    this.mistPoints.visible = false;
    this.mistPoints.renderOrder = 19;
    this.group.add(this.mistPoints);

    // 6. Jagged Lightning Bolt
    this.boltPositions = new Float32Array(12 * 3);
    const boltGeo = new THREE.BufferGeometry();
    boltGeo.setAttribute('position', new THREE.BufferAttribute(this.boltPositions, 3));
    const boltMat = new THREE.LineBasicMaterial({
      color: '#e6f2ff',
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      fog: false,
    });
    this.boltLine = new THREE.Line(boltGeo, boltMat);
    this.boltLine.frustumCulled = false;
    this.boltLine.visible = false;
    this.boltLine.renderOrder = 25;
    this.group.add(this.boltLine);

    scene.add(this.group);
    this.scheduleNextChange();
  }

  onSnapshot(listener: (snap: WeatherLiveSnapshot) => void): () => void {
    this.liveListeners.add(listener);
    listener(this.getSnapshot());
    return () => this.liveListeners.delete(listener);
  }

  getSnapshot(): WeatherLiveSnapshot {
    return {
      enabled: this.config.enabled,
      timeOfDay: this.simTimeOfDay,
      formattedTime: formatHour(this.simTimeOfDay),
      phaseLabel: phaseLabelForHour(this.simTimeOfDay),
      weather: this.activeWeather,
      weatherLabel: WEATHER_LABELS[this.activeWeather],
      nextChangeSec: Math.max(0, Math.round(this.nextChangeTimer)),
    };
  }

  private scheduleNextChange() {
    if (this.config.frequency === 'custom') {
      const base = Math.max(5, Math.min(240, this.config.customIntervalSec ?? 40));
      this.nextChangeTimer = base * (0.8 + Math.random() * 0.4);
      return;
    }
    const [lo, hi] = FREQ_RANGES[this.config.frequency] ?? FREQ_RANGES.normal;
    this.nextChangeTimer = lo + Math.random() * (hi - lo);
  }

  syncConfig(raw?: Partial<DynamicWeatherData> | null) {
    const next = normalizeWeatherData(raw);
    const sig = `${next.enabled}|${next.timeOfDay.toFixed(2)}|${next.currentWeather}|${next.frequency}|${next.customIntervalSec}`;
    const prev = this.config;
    this.config = next;

    if (sig !== this.lastConfigSig) {
      if (Math.abs(next.timeOfDay - prev.timeOfDay) > 0.02 || next.enabled !== prev.enabled) {
        this.simTimeOfDay = next.timeOfDay;
      }
      if (next.currentWeather !== prev.currentWeather || (!prev.enabled && next.enabled)) {
        this.activeWeather = next.currentWeather;
        this.scheduleNextChange();
      }
      if (next.frequency !== prev.frequency || next.customIntervalSec !== prev.customIntervalSec) {
        this.scheduleNextChange();
      }
      this.lastConfigSig = sig;
    }

    this.group.visible = next.enabled;
    this.lighting.active = next.enabled;
  }

  triggerWeather(type: WeatherType) {
    this.activeWeather = type;
    this.scheduleNextChange();
    this.emitSnapshot(true);
  }

  randomizeWeather() {
    this.activeWeather = pickNextWeather(this.activeWeather, this.lighting.dayFactor);
    this.scheduleNextChange();
    this.emitSnapshot(true);
  }

  setDomeCenter(pos: THREE.Vector3) {
    this.skyDome.position.copy(pos);
  }

  triggerLightning(cameraPos?: THREE.Vector3) {
    this.lightningFlash = 1.0;
    this.lightningDoubleStrike = Math.random() < 0.45 ? 0.14 : 0;
    this.boltLife = 0.22;
    const angle = Math.random() * Math.PI * 2;
    const dist = 55 + Math.random() * 55;
    const cx = cameraPos?.x ?? 0;
    const cz = cameraPos?.z ?? 0;
    this.boltAnchor.set(cx + Math.cos(angle) * dist, 72, cz + Math.sin(angle) * dist);
    let x = this.boltAnchor.x;
    let z = this.boltAnchor.z;
    const topY = 78;
    for (let i = 0; i < 12; i++) {
      const t = i / 11;
      const y = topY * (1 - t);
      if (i > 0 && i < 11) {
        x += (Math.random() - 0.5) * 9.5;
        z += (Math.random() - 0.5) * 9.5;
      }
      this.boltPositions[i * 3] = x;
      this.boltPositions[i * 3 + 1] = y;
      this.boltPositions[i * 3 + 2] = z;
    }
    this.boltLine.geometry.attributes.position.needsUpdate = true;
    this.boltLine.visible = true;
  }

  private emitSnapshot(force = false) {
    if (!this.liveListeners.size) return;
    const now = performance.now();
    if (!force && now - this.lastEmitAt < 400) return;
    this.lastEmitAt = now;
    const snap = this.getSnapshot();
    this.liveListeners.forEach((fn) => fn(snap));
  }

  step(
    dtRaw: number,
    cameraPos: THREE.Vector3,
    cameraFar: number,
    hasImportedSkybox: boolean,
  ): WeatherLightingFrame {
    const cfg = this.config;
    if (!cfg.enabled) {
      this.group.visible = false;
      this.lighting.active = false;
      return this.lighting;
    }

    const dt = Math.min(0.1, Math.max(0.001, dtRaw));
    this.elapsed += dt;
    this.group.visible = true;
    this.lighting.active = true;

    // 1. Advance automatic day/night clock
    if (cfg.dayNightEnabled && cfg.cycleSpeed > 0) {
      this.simTimeOfDay = (this.simTimeOfDay + (dt * cfg.cycleSpeed) / 12) % 24;
    }

    // 2. Compute sun & moon orbital directions first so weather RNG knows day/night
    const hourAngle = ((this.simTimeOfDay - 6) / 24) * Math.PI * 2;
    const sunElev = Math.sin(hourAngle);
    const sunHoriz = Math.cos(hourAngle);
    this.lighting.sunDirection.set(sunHoriz * 0.85, sunElev, 0.42).normalize();
    this.lighting.moonDirection.copy(this.lighting.sunDirection).negate();
    this.lighting.sunElevation = sunElev;

    const dayFactor = THREE.MathUtils.smoothstep(sunElev, -0.14, 0.24);
    const twilightFactor =
      Math.max(0, 1 - Math.abs(sunElev - 0.03) / 0.24) *
      THREE.MathUtils.smoothstep(sunElev, -0.22, -0.04);

    // 3. Advance random automatic weather event scheduler
    if (cfg.autoWeather) {
      this.nextChangeTimer -= dt;
      if (this.nextChangeTimer <= 0) {
        this.activeWeather = pickNextWeather(this.activeWeather, dayFactor);
        this.scheduleNextChange();
        this.emitSnapshot(true);
      }
    }

    // 4. Smooth natural transition toward target weather preset
    const target = WEATHER_PRESETS[this.activeWeather] ?? WEATHER_PRESETS.clear;
    const k = 1 - Math.exp(-dt * 0.42 * cfg.transitionSpeed);
    const cur = this.current;
    cur.cloudCoverage += (target.cloudCoverage - cur.cloudCoverage) * k;
    cur.cloudDarkness += (target.cloudDarkness - cur.cloudDarkness) * k;
    cur.rain += (target.rain - cur.rain) * k;
    cur.snow += (target.snow - cur.snow) * k;
    cur.fog += (target.fog - cur.fog) * k;
    cur.wind += (target.wind - cur.wind) * k;
    cur.lightDim += (target.lightDim - cur.lightDim) * k;
    cur.lightning += (target.lightning - cur.lightning) * k;
    cur.mistOpacity += (target.mistOpacity - cur.mistOpacity) * k;
    cur.dust += (target.dust - cur.dust) * k;
    cur.aurora += (target.aurora - cur.aurora) * k;

    // 5. Lightning logic during storms / heavy overcast
    if (cfg.lightningEnabled && cur.lightning > 0.22) {
      this.lightningCooldown -= dt;
      if (this.lightningCooldown <= 0) {
        this.triggerLightning(cameraPos);
        this.lightningCooldown = THREE.MathUtils.lerp(11, 2.8, cur.lightning) * (0.6 + Math.random() * 0.9);
      }
    }
    if (this.lightningDoubleStrike > 0) {
      this.lightningDoubleStrike -= dt;
      if (this.lightningDoubleStrike <= 0) {
        this.lightningFlash = Math.max(this.lightningFlash, 0.72);
      }
    }
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - dt * 4.5);
    }
    if (this.boltLife > 0) {
      this.boltLife -= dt;
      this.boltLine.material.opacity = Math.max(0, this.boltLife / 0.22);
      this.boltLine.visible = this.boltLife > 0.01;
    } else {
      this.boltLine.visible = false;
    }

    const darkness = cfg.nightDarkness; // 0.4..1, default 0.94
    // Perceptual gamma-calibrated floor so linear intensities actually look dark in sRGB + ACESFilmic
    const nightFloor = Math.pow(Math.max(0, 1 - darkness), 2.2);

    this.lighting.dayFactor = dayFactor;
    this.lighting.twilightFactor = twilightFactor;
    this.lighting.lightningFlash = this.lightningFlash;
    this.lighting.cloudDarkness = cur.cloudDarkness;

    // 6. Compute Sky Dome colors
    this.tmpZenith.copy(cNightZenith).lerp(cDayZenith, dayFactor);
    this.tmpZenith.lerp(cTwilightZenith, twilightFactor * 0.72);
    this.tmpHorizon.copy(cNightHorizon).lerp(cDayHorizon, dayFactor);
    this.tmpHorizon.lerp(cTwilightHorizon, twilightFactor * 0.88);

    const cloudMix = Math.min(1, cur.cloudDarkness * 0.85);
    const overcastTone = this.tmpToneA.copy(cOvercastNight).lerp(cOvercastDay, dayFactor);
    const stormTone = this.tmpToneB.copy(cStormNight).lerp(cStormDay, dayFactor);
    this.tmpZenith.lerp(overcastTone, cloudMix * 0.65).lerp(stormTone, cur.lightning * 0.68);
    this.tmpHorizon.lerp(overcastTone, cloudMix * 0.72).lerp(stormTone, cur.lightning * 0.58);

    if (cur.snow > 0.02) {
      const snowSky = this.tmpFog.copy(cSnowNight).lerp(cSnowDay, dayFactor);
      this.tmpZenith.lerp(snowSky, cur.snow * 0.55);
      this.tmpHorizon.lerp(snowSky, cur.snow * 0.68);
    }

    if (cur.dust > 0.02) {
      const sandSky = this.tmpFog.copy(cSandNight).lerp(cSandDay, dayFactor);
      this.tmpZenith.lerp(sandSky, cur.dust * 0.72);
      this.tmpHorizon.lerp(sandSky, cur.dust * 0.88);
    }

    // Cloud tint (crisp sunlit white-grey during day, very dark navy-charcoal at night!)
    this.tmpCloudTint
      .copy(cOvercastNight)
      .lerp(this.tmpFog.set('#dbe4f0'), dayFactor * (1 - cur.cloudDarkness * 0.68))
      .lerp(this.tmpToneA.set('#e08a58'), twilightFactor * 0.55)
      .lerp(stormTone, cur.lightning * 0.62);
    if (cur.dust > 0.05) {
      this.tmpCloudTint.lerp(this.tmpFog.copy(cSandNight).lerp(cSandDay, dayFactor), cur.dust * 0.6);
    }

    this.tmpCloudLit
      .copy(cKeyMoon).multiplyScalar(0.18 * (1 - dayFactor))
      .add(this.tmpFog.set('#fff4db').multiplyScalar(dayFactor))
      .lerp(cKeySunset, twilightFactor * 0.7);

    // Fog color & density integrated with sky horizon
    const fogStrength = Math.max(cur.fog, cur.rain * 0.48, cur.snow * 0.48, cur.dust * 0.86);
    this.lighting.fogStrength = fogStrength;
    this.lighting.fogActive = fogStrength > 0.05 || dayFactor < 0.3;
    this.lighting.fogColor.copy(this.tmpHorizon);
    if (cur.fog > 0.2) {
      const fTint = this.tmpFog.copy(cFogNight).lerp(cFogDay, dayFactor);
      this.lighting.fogColor.lerp(fTint, Math.min(1, cur.fog * 0.82));
    }
    if (cur.dust > 0.05) {
      const sTint = this.tmpFog.copy(cSandNight).lerp(cSandDay, dayFactor);
      this.lighting.fogColor.lerp(sTint, Math.min(1, cur.dust * 0.9));
    }
    // Keep night fog deep dark when there isn't bright daylight
    if (dayFactor < 0.25 && fogStrength < 0.35) {
      this.lighting.fogColor.multiplyScalar(0.45 + 0.55 * dayFactor / 0.25);
    }
    this.lighting.fogNear = THREE.MathUtils.lerp(42, 2.8, fogStrength);
    this.lighting.fogFar = THREE.MathUtils.lerp(240, 26, fogStrength);
    if (this.lightningFlash > 0.05) {
      this.lighting.fogColor.lerp(cLightning, this.lightningFlash * 0.45);
    }

    // 7. Position Sky Dome cleanly centered on active camera inside far clip plane
    const safeDomeScale = Math.max(0.15, Math.min(1, (cameraFar * 0.62) / 280));
    this.skyDome.position.copy(cameraPos);
    this.skyDome.scale.setScalar(safeDomeScale);

    const u = this.skyDome.material.uniforms;
    u.uTime.value = this.elapsed;
    u.uIsOverlay.value = hasImportedSkybox ? 1 : 0;
    u.uNightDarkness.value = darkness;
    u.uOpacity.value = 1;
    (u.uZenith.value as THREE.Color).copy(this.tmpZenith);
    (u.uHorizon.value as THREE.Color).copy(this.tmpHorizon);
    (u.uFogColor.value as THREE.Color).copy(this.lighting.fogColor);
    u.uFogStrength.value = fogStrength;
    (u.uCloudColor.value as THREE.Color).copy(this.tmpCloudTint);
    (u.uCloudLitColor.value as THREE.Color).copy(this.tmpCloudLit);
    (u.uSunDir.value as THREE.Vector3).copy(this.lighting.sunDirection);
    (u.uMoonDir.value as THREE.Vector3).copy(this.lighting.moonDirection);
    u.uDayFactor.value = dayFactor;
    u.uTwilightFactor.value = twilightFactor;
    u.uCloudCoverage.value = cfg.cloudsEnabled ? cur.cloudCoverage : 0;
    u.uCloudDarkness.value = cur.cloudDarkness;
    u.uStarsAlpha.value = cfg.starsEnabled ? (1 - dayFactor) * THREE.MathUtils.smoothstep(-sunElev, 0.01, 0.20) : 0;
    u.uAurora.value = cur.aurora;
    u.uSandstorm.value = cur.dust;
    u.uLightning.value = this.lightningFlash;
    const windMult = Math.max(0.08, cfg.windStrength * (0.35 + cur.wind));
    (u.uWindOffset.value as THREE.Vector2).x += dt * 0.028 * windMult;
    (u.uWindOffset.value as THREE.Vector2).y += dt * 0.011 * windMult;

    // 8. Compute TRUE Day/Night + Weather Lighting Frame
    const moonVisible = THREE.MathUtils.smoothstep(this.lighting.moonDirection.y, -0.05, 0.25);

    const activeDir = dayFactor > 0.06 ? this.lighting.sunDirection : this.lighting.moonDirection;
    this.lighting.keyPosition.copy(activeDir).multiplyScalar(22);
    this.lighting.keyPosition.y = Math.max(3.5, this.lighting.keyPosition.y);

    this.lighting.keyColor.copy(cKeyMoon).lerp(cKeyDay, dayFactor).lerp(cKeySunset, twilightFactor * 0.78);
    if (cur.lightning > 0.35 && dayFactor > 0.2) {
      this.lighting.keyColor.lerp(cKeyStorm, cur.lightning * 0.55);
    }
    if (cur.dust > 0.1) {
      this.lighting.keyColor.lerp(cSandDay, cur.dust * 0.55 * dayFactor);
    }

    const dayKey = (0.35 + 1.55 * dayFactor) * cur.lightDim;
    const nightKey = (0.025 + 0.105 * moonVisible) * (0.45 + 0.55 * cur.lightDim) * (0.35 + nightFloor * 2.2);
    this.lighting.keyIntensity = THREE.MathUtils.lerp(nightKey, dayKey, dayFactor) + this.lightningFlash * 2.8;
    if (this.lightningFlash > 0.05) {
      this.lighting.keyColor.lerp(cLightning, Math.min(1, this.lightningFlash * 0.9));
    }

    // Fill light virtually disappears at night
    this.lighting.fillColor.copy(cFillNight).lerp(cFillDay, dayFactor).lerp(cFillTwilight, twilightFactor * 0.65);
    this.lighting.fillIntensity = THREE.MathUtils.lerp(0.004 + nightFloor * 0.04, 0.55 * cur.lightDim, dayFactor) + this.lightningFlash * 0.5;

    // Ambient light drops genuinely low at night so shadows & surfaces are truly dark
    this.lighting.ambientColor.copy(cAmbNight).lerp(cAmbDay, dayFactor).lerp(cAmbTwilight, twilightFactor * 0.5);
    this.lighting.ambientIntensity = THREE.MathUtils.lerp(0.004 + nightFloor * 0.075, 0.38 * (0.65 + 0.35 * cur.lightDim), dayFactor) + this.lightningFlash * 0.55;

    // Hemisphere GI light follows sky/ground
    this.lighting.hemiSkyColor.copy(this.tmpHorizon);
    this.lighting.hemiGroundColor.copy(cHemiGroundNight).lerp(cHemiGroundDay, dayFactor);
    this.lighting.hemiIntensity = THREE.MathUtils.lerp(0.012 + nightFloor * 0.12, 0.68 * (0.6 + 0.4 * cur.lightDim), dayFactor) + this.lightningFlash * 0.5;

    // Crush IBL Environment & imported Skybox at night so NO daytime glow lingers
    this.lighting.envIntensityMult =
      THREE.MathUtils.lerp(Math.max(0.006, 0.008 + nightFloor * 0.16), Math.max(0.24, cur.lightDim), dayFactor) +
      this.lightningFlash * 0.45;
    this.lighting.bgIntensityMult =
      THREE.MathUtils.lerp(Math.max(0.010, 0.012 + nightFloor * 0.22), Math.max(0.28, 0.42 + 0.58 * cur.lightDim), dayFactor) +
      this.lightningFlash * 0.85;
    this.lighting.exposureMult = THREE.MathUtils.lerp(0.68, 1.0, dayFactor) + this.lightningFlash * 0.22;

    // User directional/ambient lights scale down at night (local point/spot/area lights stay 100% bright!)
    this.lighting.sceneSunScale =
      THREE.MathUtils.lerp(0.025 + nightFloor * 0.18, cur.lightDim, dayFactor) + this.lightningFlash * 0.65;
    // Unlit ground/grid shader multiplier
    this.lighting.groundLightScale =
      THREE.MathUtils.lerp(0.055 + nightFloor * 0.18, 0.5 + 0.5 * cur.lightDim, dayFactor) + this.lightningFlash * 0.55;

    // 9. Update 3D Weather Particles wrapped around camera position
    this.updateParticles(dt, cameraPos, cfg, cur, dayFactor);

    this.emitSnapshot(false);
    return this.lighting;
  }

  private updateParticles(
    dt: number,
    cameraPos: THREE.Vector3,
    cfg: DynamicWeatherData,
    cur: WeatherPreset,
    dayFactor: number,
  ) {
    const showRain = cfg.particlesEnabled && cur.rain > 0.03;
    const showSnow = cfg.particlesEnabled && cur.snow > 0.03;
    const showDust = cfg.particlesEnabled && cur.dust > 0.05;
    const showMist = cfg.particlesEnabled && cur.mistOpacity > 0.05;

    this.rainLines.visible = showRain;
    if (showRain) {
      const activeCount = Math.floor(RAIN_COUNT * Math.min(1, cur.rain * 1.1));
      this.rainLines.geometry.setDrawRange(0, activeCount * 2);
      const pos = this.rainLines.geometry.attributes.position.array as Float32Array;
      const fallSpeed = THREE.MathUtils.lerp(18, 34, cur.rain);
      const windX = cfg.windStrength * cur.wind * 5.2;
      const windZ = cfg.windStrength * cur.wind * 1.6;
      const streakLen = THREE.MathUtils.lerp(0.65, 1.45, cur.rain);
      const halfXZ = BOX_XZ * 0.5;

      for (let i = 0; i < activeCount; i++) {
        const s = i * 4;
        const speedMul = this.rainSeeds[s + 3];
        this.rainSeeds[s] += windX * dt * speedMul;
        this.rainSeeds[s + 1] -= fallSpeed * dt * speedMul;
        this.rainSeeds[s + 2] += windZ * dt * speedMul;

        if (this.rainSeeds[s + 1] < -BOX_Y * 0.35) this.rainSeeds[s + 1] += BOX_Y;
        if (this.rainSeeds[s] > halfXZ) this.rainSeeds[s] -= BOX_XZ;
        else if (this.rainSeeds[s] < -halfXZ) this.rainSeeds[s] += BOX_XZ;
        if (this.rainSeeds[s + 2] > halfXZ) this.rainSeeds[s + 2] -= BOX_XZ;
        else if (this.rainSeeds[s + 2] < -halfXZ) this.rainSeeds[s + 2] += BOX_XZ;

        const wx = cameraPos.x + this.rainSeeds[s];
        const wy = cameraPos.y + this.rainSeeds[s + 1];
        const wz = cameraPos.z + this.rainSeeds[s + 2];
        const p = i * 6;
        pos[p] = wx;
        pos[p + 1] = wy;
        pos[p + 2] = wz;
        pos[p + 3] = wx - (windX / fallSpeed) * streakLen;
        pos[p + 4] = wy + streakLen;
        pos[p + 5] = wz - (windZ / fallSpeed) * streakLen;
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;
      const mat = this.rainLines.material;
      mat.opacity = Math.min(0.72, (0.20 + cur.rain * 0.42) * (0.45 + dayFactor * 0.55) + this.lightningFlash * 0.3);
      mat.color.set('#b8d0ec').multiplyScalar(0.18 + dayFactor * 0.82 + this.lightningFlash * 0.85);
    }

    this.snowPoints.visible = showSnow;
    if (showSnow) {
      const activeCount = Math.floor(SNOW_COUNT * Math.min(1, cur.snow * 1.1));
      this.snowPoints.geometry.setDrawRange(0, activeCount);
      const pos = this.snowPoints.geometry.attributes.position.array as Float32Array;
      const windX = cfg.windStrength * cur.wind * (1.8 + cur.snow * 2.4);
      const halfXZ = BOX_XZ * 0.5;

      for (let i = 0; i < activeCount; i++) {
        const s = i * 4;
        const ph = this.snowSeeds[s + 3];
        this.snowSeeds[s] += (windX + Math.sin(this.elapsed * 1.2 + ph) * 0.8) * dt;
        this.snowSeeds[s + 1] -= (1.8 + cur.snow * 2.2 + (ph % 1.4)) * dt;
        this.snowSeeds[s + 2] += Math.cos(this.elapsed * 0.9 + ph) * 0.6 * dt;

        if (this.snowSeeds[s + 1] < -BOX_Y * 0.35) this.snowSeeds[s + 1] += BOX_Y;
        if (this.snowSeeds[s] > halfXZ) this.snowSeeds[s] -= BOX_XZ;
        else if (this.snowSeeds[s] < -halfXZ) this.snowSeeds[s] += BOX_XZ;
        if (this.snowSeeds[s + 2] > halfXZ) this.snowSeeds[s + 2] -= BOX_XZ;
        else if (this.snowSeeds[s + 2] < -halfXZ) this.snowSeeds[s + 2] += BOX_XZ;

        pos[i * 3] = cameraPos.x + this.snowSeeds[s];
        pos[i * 3 + 1] = cameraPos.y + this.snowSeeds[s + 1];
        pos[i * 3 + 2] = cameraPos.z + this.snowSeeds[s + 2];
      }
      this.snowPoints.geometry.attributes.position.needsUpdate = true;
      const mat = this.snowPoints.material;
      mat.opacity = Math.min(0.88, cur.snow * 0.85);
      mat.color.set('#eaf3ff').multiplyScalar(0.10 + dayFactor * 0.90 + this.lightningFlash * 0.65);
    }

    this.dustPoints.visible = showDust;
    if (showDust) {
      const activeCount = Math.floor(DUST_COUNT * Math.min(1, cur.dust * 1.1));
      this.dustPoints.geometry.setDrawRange(0, activeCount);
      const pos = this.dustPoints.geometry.attributes.position.array as Float32Array;
      const speedX = (4.5 + cfg.windStrength * cur.wind * 7.5);
      const halfXZ = BOX_XZ * 0.5;
      for (let i = 0; i < activeCount; i++) {
        const s = i * 4;
        const m = this.dustSeeds[s + 3];
        this.dustSeeds[s] += speedX * m * dt;
        this.dustSeeds[s + 1] += Math.sin(this.elapsed * 2.1 + m * 6) * 0.6 * dt;
        this.dustSeeds[s + 2] += speedX * 0.25 * m * dt;
        if (this.dustSeeds[s] > halfXZ) this.dustSeeds[s] -= BOX_XZ;
        if (this.dustSeeds[s + 2] > halfXZ) this.dustSeeds[s + 2] -= BOX_XZ;
        if (this.dustSeeds[s + 1] > 12) this.dustSeeds[s + 1] = -2;
        else if (this.dustSeeds[s + 1] < -2) this.dustSeeds[s + 1] = 12;

        pos[i * 3] = cameraPos.x + this.dustSeeds[s];
        pos[i * 3 + 1] = Math.max(-1.0, cameraPos.y * 0.35 + this.dustSeeds[s + 1]);
        pos[i * 3 + 2] = cameraPos.z + this.dustSeeds[s + 2];
      }
      this.dustPoints.geometry.attributes.position.needsUpdate = true;
      const mat = this.dustPoints.material;
      mat.opacity = Math.min(0.68, cur.dust * (0.28 + dayFactor * 0.34));
      mat.color.set('#d8a66a').multiplyScalar(0.14 + dayFactor * 0.86);
    }

    this.mistPoints.visible = showMist;
    if (showMist) {
      const pos = this.mistPoints.geometry.attributes.position.array as Float32Array;
      const driftX = (0.4 + cfg.windStrength * cur.wind * 2.8);
      for (let i = 0; i < MIST_COUNT; i++) {
        const s = i * 4;
        this.mistSeeds[s] += driftX * this.mistSeeds[s + 3] * dt;
        if (this.mistSeeds[s] > 29) this.mistSeeds[s] -= 58;
        pos[i * 3] = cameraPos.x + this.mistSeeds[s];
        pos[i * 3 + 1] = Math.max(-1.0, cameraPos.y * 0.25 + this.mistSeeds[s + 1]);
        pos[i * 3 + 2] = cameraPos.z + this.mistSeeds[s + 2];
      }
      this.mistPoints.geometry.attributes.position.needsUpdate = true;
      const mat = this.mistPoints.material;
      mat.opacity = Math.min(0.34, cur.mistOpacity * (0.08 + dayFactor * 0.20));
      mat.color.copy(this.lighting.fogColor).lerp(cLightning, this.lightningFlash * 0.4);
    }
  }

  dispose() {
    this.liveListeners.clear();
    this.skyDome.geometry.dispose();
    this.skyDome.material.dispose();
    this.rainLines.geometry.dispose();
    this.rainLines.material.dispose();
    this.snowPoints.geometry.dispose();
    this.snowPoints.material.dispose();
    this.dustPoints.geometry.dispose();
    this.dustPoints.material.dispose();
    this.snowTex.dispose();
    this.mistPoints.geometry.dispose();
    this.mistPoints.material.dispose();
    this.mistTex.dispose();
    this.boltLine.geometry.dispose();
    this.boltLine.material.dispose();
    this.group.parent?.remove(this.group);
  }
}
