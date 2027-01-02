import JSZip from 'jszip';
import type { ExportPlatform, ExportPreset, Project } from '../../types';
import { downloadBlob, safeFileName, uid } from '../../lib/utils';
import { isMobileOnlyUiKind } from '../../lib/uiMode';
import {
  buildHudHierarchyLookup,
  filterObjectsForMode,
  resolveEngineMode,
  resolveHudSourceObjects,
} from '../scene/modeIsolation';
import { resolveInputMap } from '../input/inputMap';
import { compilePrismSource } from '../prismscript/compiler';
import { buildStandalonePrismScriptVmSource } from '../prismscript/standaloneVmBundle';

export const ANDROID_PERMISSIONS = [
  { id: 'android.permission.INTERNET', label: 'Internet (rede e multiplayer)' },
  { id: 'android.permission.ACCESS_NETWORK_STATE', label: 'Estado da rede' },
  { id: 'android.permission.VIBRATE', label: 'Vibração (feedback tátil)' },
  { id: 'android.permission.WRITE_EXTERNAL_STORAGE', label: 'Armazenamento externo' },
  { id: 'android.permission.CAMERA', label: 'Câmera' },
  { id: 'android.permission.RECORD_AUDIO', label: 'Microfone / Áudio' },
] as const;

export const PLATFORM_META: Record<
  ExportPlatform,
  { label: string; subtitle: string; badge: string; outputExt: string }
> = {
  windows: {
    label: 'Windows',
    subtitle: 'Executável Desktop (.exe) via Electron / Tauri',
    badge: '.EXE',
    outputExt: '.zip',
  },
  linux: {
    label: 'Linux',
    subtitle: 'Executável AppImage / .deb / tar.gz via Electron',
    badge: '.AppImage',
    outputExt: '.zip',
  },
  android: {
    label: 'Android',
    subtitle: 'APK instalável e AAB para Google Play Store',
    badge: 'APK / AAB',
    outputExt: '.zip',
  },
  ios: {
    label: 'iOS',
    subtitle: 'Pacote Xcode para App Store (.ipa)',
    badge: 'APP STORE',
    outputExt: '.zip',
  },
  macos: {
    label: 'macOS',
    subtitle: 'Bundle Desktop (.app / .dmg)',
    badge: '.DMG',
    outputExt: '.zip',
  },
  web: {
    label: 'Web (HTML5)',
    subtitle: 'Executável direto no navegador (.html / PWA .zip)',
    badge: 'HTML5',
    outputExt: '.html',
  },
};

export const DEFAULT_BUILD_OPTIONS: NonNullable<ExportPreset['build']> = {
  compression: 'balanced',
  includeProjectJson: true,
  includeBuildGuide: true,
  minifyHtml: false,
  showHud: true,
  debugLogs: false,
};

export function getPresetBuildOptions(preset: ExportPreset): NonNullable<ExportPreset['build']> {
  return {
    ...DEFAULT_BUILD_OPTIONS,
    ...(preset.build ?? {}),
  };
}

export interface ExportResult {
  filename: string;
  sizeBytes: number;
  fileCount: number;
  isZip: boolean;
}

export function validatePreset(preset: ExportPreset): string[] {
  const errors: string[] = [];
  if (!preset.appName.trim()) {
    errors.push('Informe o nome do aplicativo.');
  }
  if (!preset.versionName.trim()) {
    errors.push('Informe a versão (ex.: 1.0.0).');
  }
  if (preset.platform === 'windows' && !preset.windows.binaryName.trim()) {
    errors.push('Informe o nome do executável Windows.');
  }
  if (preset.platform === 'linux' && !(preset.linux?.binaryName ?? '').trim()) {
    errors.push('Informe o nome do binário Linux.');
  }
  if (preset.platform === 'android') {
    if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(preset.android.packageName.trim())) {
      errors.push('Package Name Android inválido (ex.: com.empresa.jogo).');
    }
    if (preset.android.minSdk > preset.android.targetSdk) {
      errors.push('Min SDK não pode ser maior que Target SDK.');
    }
  }
  if (preset.platform === 'ios' && !/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(preset.ios.bundleId.trim())) {
    errors.push('Bundle ID iOS inválido (ex.: com.empresa.jogo).');
  }
  if (preset.platform === 'macos' && !/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(preset.macos.bundleId.trim())) {
    errors.push('Bundle ID macOS inválido (ex.: com.empresa.jogo).');
  }
  if (preset.platform === 'web' && preset.web.scaling === 'fixed') {
    if (preset.web.width < 320 || preset.web.height < 200) {
      errors.push('Dimensões fixas mínimas para Web: 320×200 px.');
    }
  }
  return errors;
}

export function getPresetOutputFiles(preset: ExportPreset): string[] {
  const build = getPresetBuildOptions(preset);
  if (preset.platform === 'web' && !preset.web.pwaManifest && !preset.web.offlineCache) {
    return [`${safeFileName(preset.appName || 'projeto')}-web.html`];
  }
  const files: string[] = ['export.preset.json'];
  if (preset.platform === 'web') {
    files.push('index.html');
    if (build.includeProjectJson) files.push('project.json');
    if (preset.web.pwaManifest) files.push('manifest.webmanifest');
    if (preset.web.offlineCache) files.push('sw.js');
    if (preset.iconDataUrl) files.push('icon.png');
    return files;
  }

  files.push('game/index.html');
  if (build.includeProjectJson) files.push('game/project.json');

  if (preset.platform === 'windows') {
    files.push('main.js', 'electron-builder.json', 'package.json');
    if (preset.iconDataUrl) files.push('build/icon.png');
    if (build.includeBuildGuide) files.push('BUILD_WINDOWS.md');
  } else if (preset.platform === 'linux') {
    const bin = (preset.linux?.binaryName || safeFileName(preset.appName || 'meu-jogo')).trim();
    files.push('main.js', 'electron-builder.json', 'package.json', `${bin}.desktop`);
    if (preset.iconDataUrl) files.push('build/icon.png');
    if (build.includeBuildGuide) files.push('BUILD_LINUX.md');
  } else if (preset.platform === 'android') {
    files.push(
      'capacitor.config.json',
      'package.json',
      'android/settings.gradle',
      'android/app/src/main/AndroidManifest.xml',
      'android/app/build.gradle',
      'android/app/src/main/res/values/strings.xml',
      'android/app/src/main/res/values/colors.xml',
    );
    if (preset.iconDataUrl) files.push('android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png');
    if (build.includeBuildGuide) files.push('BUILD_ANDROID.md');
  } else if (preset.platform === 'ios') {
    files.push(
      'capacitor.config.json',
      'ios/App/App/Info.plist',
      'ios/ExportOptions.plist',
      'ios/App/App/Assets.xcassets/AppIcon.appiconset/Contents.json',
    );
    if (preset.iconDataUrl) files.push('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png');
    if (build.includeBuildGuide) files.push('BUILD_IOS.md');
  } else if (preset.platform === 'macos') {
    files.push('main.js', 'electron-builder.json', 'package.json', 'entitlements.mac.plist');
    if (preset.iconDataUrl) files.push('build/icon.png');
    if (build.includeBuildGuide) files.push('BUILD_MACOS.md');
  }
  return files;
}

export function createDefaultPreset(platform: ExportPlatform, project: Project): ExportPreset {
  const slug = safeFileName(project.name || 'meu-jogo').replace(/[^a-z0-9]/g, '') || 'meujogo';
  const pkgId = `com.prism.${slug}`;
  const is2d = project.engineMode === '2d';
  return {
    id: uid('exp_'),
    name: `${PLATFORM_META[platform].label}${platform === 'android' ? ' (APK)' : ''}`,
    platform,
    appName: project.name || 'Meu Jogo',
    versionName: '1.0.0',
    versionCode: 1,
    description: `${project.name} — construído na PRISM ENGINE (${is2d ? '2D' : '3D'}).`,
    author: 'PRISM Developer',
    copyright: `© ${new Date().getFullYear()}`,
    iconDataUrl: null,
    orientation: is2d ? 'landscape' : 'any',
    fullscreen: false,
    windows: {
      binaryName: `${safeFileName(project.name || 'meu-jogo')}.exe`,
      arch: 'x64',
      packaging: 'nsis',
      subsystem: 'gui',
    },
    linux: {
      binaryName: safeFileName(project.name || 'meu-jogo'),
      arch: 'x64',
      packaging: 'AppImage',
      category: 'Game',
    },
    android: {
      packageName: pkgId,
      format: 'apk',
      minSdk: 24,
      targetSdk: 34,
      permissions: ['android.permission.INTERNET', 'android.permission.VIBRATE'],
      adaptiveIconBg: '#0b0f17',
      keystorePath: 'keystore/release.jks',
      keystoreAlias: 'release',
    },
    ios: {
      bundleId: pkgId,
      teamId: '',
      minIosVersion: '14.0',
      category: 'public.app-category.games',
      cameraUsage: 'Usado apenas se o jogo utilizar recursos de câmera.',
      microphoneUsage: 'Usado apenas se o jogo utilizar recursos de áudio.',
      requiresFullScreen: true,
    },
    macos: {
      bundleId: pkgId,
      minMacVersion: '12.0',
      arch: 'universal',
      category: 'public.app-category.games',
      hardenedRuntime: true,
    },
    web: {
      title: project.name || 'Meu Jogo',
      scaling: 'responsive',
      width: project.render.width || 1280,
      height: project.render.height || 720,
      backgroundColor: '#0b0f17',
      pwaManifest: false,
      offlineCache: false,
      fullscreenButton: true,
      touchControls: true,
    },
    build: { ...DEFAULT_BUILD_OPTIONS },
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function dataUrlToBytes(dataUrl: string): Uint8Array | null {
  try {
    const parts = dataUrl.split(',');
    if (parts.length < 2) return null;
    const bin = atob(parts[1]);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function buildRuntimeSceneSummary(project: Project) {
  const matColor = new Map<string, string>();
  const matById = new Map(project.materials.map((m) => [m.id, m]));
  for (const m of project.materials) matColor.set(m.id, m.color);
  const engineMode = resolveEngineMode(project);
  const modeObjects = filterObjectsForMode(project.objects, engineMode);
  const objects = modeObjects
    .filter((o) => o.visible !== false && ((o.kind === 'mesh' && o.mesh) || (o.kind === 'terrain' && o.terrain)))
    .map((o) => {
      if (o.kind === 'terrain' && o.terrain) {
        const t = o.terrain;
        const sx = Math.min(28, t.segmentsX);
        const sz = Math.min(28, t.segmentsZ);
        const positions: number[][] = [];
        const faces: number[][] = [];
        const sampleH = (nx: number, nz: number) => {
          const gx = Math.max(0, Math.min(t.segmentsX, Math.round(nx * t.segmentsX)));
          const gz = Math.max(0, Math.min(t.segmentsZ, Math.round(nz * t.segmentsZ)));
          return t.heights[gz * (t.segmentsX + 1) + gx] ?? 0;
        };
        for (let z = 0; z <= sz; z++) {
          for (let x = 0; x <= sx; x++) {
            const nx = x / sx;
            const nz = z / sz;
            positions.push([(nx - 0.5) * t.width, sampleH(nx, nz), (nz - 0.5) * t.depth]);
          }
        }
        const stride = sx + 1;
        for (let z = 0; z < sz; z++) {
          for (let x = 0; x < sx; x++) {
            const i = z * stride + x;
            faces.push([i, i + stride, i + stride + 1, i + 1]);
          }
        }
        return {
          id: o.id,
          name: o.name,
          tags: o.tags ?? [],
          kind: 'terrain' as const,
          visible: true,
          position: [...o.transform.position],
          rotation: [...o.transform.rotation],
          scale: [...o.transform.scale],
          color: t.colors?.mid || '#4d7c4f',
          positions,
          faces,
          terrain: {
            width: t.width,
            depth: t.depth,
            segmentsX: t.segmentsX,
            segmentsZ: t.segmentsZ,
            heights: t.heights,
          },
          physics: { enabled: false, gravity: false, isStatic: true, mass: 0 },
          aiAgent: null,
        };
      }
      const mat = o.mesh?.materialId ? matById.get(o.mesh.materialId) : undefined;
      return {
        id: o.id,
        name: o.name,
        tags: o.tags ?? [],
        kind: 'mesh' as const,
        visible: true,
        position: [...o.transform.position],
        rotation: [...o.transform.rotation],
        scale: [...o.transform.scale],
        color: (o.mesh?.materialId && matColor.get(o.mesh.materialId)) || '#94a3b8',
        pbr: {
          roughness: mat?.roughness ?? 0.52,
          metallic: mat?.metallic ?? 0.06,
          emissive: mat?.emissive ?? '#000000',
          emissiveIntensity: mat?.emissiveIntensity ?? 0,
          clearcoat: mat?.clearcoat ?? 0,
          transmission: mat?.transmission ?? 0,
          opacity: mat?.opacity ?? 1,
        },
        positions: o.mesh!.positions,
        faces: o.mesh!.faces,
        terrain: null,
        physics: o.physics ?? null,
        aiAgent: o.aiAgent?.enabled ? o.aiAgent : null,
      };
    });

  const cameras = modeObjects
    .filter((o) => o.kind === 'camera')
    .map((o) => ({
      id: o.id,
      name: o.name,
      position: [...o.transform.position],
      rotation: [...o.transform.rotation],
      fov: o.camera?.fov ?? 50,
    }));

  const lights = modeObjects
    .filter((o) => o.kind === 'light')
    .map((o) => ({
      id: o.id,
      name: o.name,
      color: o.light?.color ?? '#ffffff',
      intensity: o.light?.intensity ?? 2,
    }));

  const particles = modeObjects
    .filter((o) => o.kind === 'particles')
    .map((o) => ({
      id: o.id,
      name: o.name,
      position: [...o.transform.position],
      color: o.particles?.color ?? '#35d6c8',
      rate: o.particles?.rate ?? 30,
      active: true,
    }));

  const vfxEffects = modeObjects
    .filter((o) => o.kind === 'vfx' && o.vfx)
    .map((o) => ({
      id: o.id,
      name: o.name,
      position: [...o.transform.position],
      rotation: [...o.transform.rotation],
      scale: [...o.transform.scale],
      vfx: o.vfx,
    }));
  void vfxEffects;

  const playerObj = modeObjects.find((o) =>
    o.tags?.includes('player') || /player|jogador|hero|char/i.test(o.name),
  ) ?? modeObjects.find((o) => o.physics?.enabled && !o.physics?.isStatic);

  const hudData = resolveHudSourceObjects(project, { ignoreHudEnabled: true });
  const hudOnlyObjects = hudData.objects.filter((ho) => !modeObjects.some((mo) => mo.id === ho.id));
  const scriptOwners = [...modeObjects, ...hudOnlyObjects];

  const blueprints = [
    ...(project.blueprints ?? []).filter((b) => b?.enabled),
    ...scriptOwners
      .filter((o) => o.visible !== false && o.blueprint?.enabled)
      .map((o) => ({ ...o.blueprint!, targetObjectId: o.blueprint!.targetObjectId || o.id })),
  ];

  const prismScripts = [
    ...(project.prismScripts ?? []).filter((s) => s?.enabled).map((s) => {
      const mod = compilePrismSource(s.source || '', s.name || `${s.id}.ps`);
      return {
        id: s.id,
        name: s.name,
        runContext: s.runContext,
        targetObjectId: s.targetObjectId,
        bytecode: mod.valid ? mod : null,
        compileError: mod.valid ? null : (mod.diagnostics.find((d) => d.severity === 'error')?.message ?? 'Erro de compilação PS'),
      };
    }),
    ...scriptOwners.flatMap((o) =>
      o.visible === false
        ? []
        : (o.prismScripts ?? [])
            .filter((s) => s?.enabled)
            .map((s) => {
              const mod = compilePrismSource(s.source || '', s.name || `${s.id}.ps`);
              return {
                id: s.id,
                name: s.name,
                runContext: s.runContext,
                targetObjectId: s.targetObjectId || o.id,
                bytecode: mod.valid ? mod : null,
                compileError: mod.valid ? null : (mod.diagnostics.find((d) => d.severity === 'error')?.message ?? 'Erro de compilação PS'),
              };
            }),
    ),
  ];

  const hudLookup = buildHudHierarchyLookup(project, hudData.objects);
  const uiNodes = hudData.objects
    .filter((o) => Boolean(o.ui2d) && !isMobileOnlyUiKind(o.ui2d?.kind) && (hudData.collectionVisibility.get(o.collectionId) ?? true))
    .map((o) => {
      // Check non-UI ancestors / collection visibility so hidden groups/collections never leak children
      let hiddenByExternal = false;
      const visited = new Set<string>([o.id]);
      let curParentId = o.parentId ?? null;
      while (curParentId && !visited.has(curParentId)) {
        visited.add(curParentId);
        const parent = hudLookup.get(curParentId);
        if (!parent) break;
        if (!(hudData.collectionVisibility.get(parent.collectionId) ?? true)) {
          hiddenByExternal = true;
          break;
        }
        if (!parent.ui2d && parent.visible === false) {
          hiddenByExternal = true;
          break;
        }
        curParentId = parent.parentId ?? null;
      }
      return {
        id: o.id,
        name: o.name,
        parentId: o.parentId ?? null,
        visible: !hiddenByExternal && o.visible !== false,
        rotationZ: o.transform.rotation?.[2] ?? 0,
        scaleX: o.transform.scale?.[0] ?? 1,
        scaleY: o.transform.scale?.[1] ?? 1,
        ui2d: { ...o.ui2d! },
      };
    });
  const usedTexIds = new Set(uiNodes.map((n) => n.ui2d.textureId).filter((x): x is string => Boolean(x)));
  const uiTextures = project.textures
    .filter((t) => usedTexIds.has(t.id))
    .map((t) => ({ id: t.id, dataUrl: t.dataUrl }));

  const armatures = modeObjects
    .filter((o) => o.visible !== false && o.kind === 'armature' && o.armature)
    .map((o) => ({
      id: o.id,
      name: o.name,
      parentId: o.parentId ?? null,
      tags: o.tags ?? [],
      position: [...o.transform.position],
      rotation: [...o.transform.rotation],
      scale: [...o.transform.scale],
      bones: (o.armature!.bones ?? []).map((b) => ({
        id: b.id,
        name: b.name,
        parentId: b.parentId ?? null,
        head: [...b.head],
        tail: [...b.tail],
        rest: [...b.rest],
        ...(b.restLocalPos ? { restLocalPos: [...b.restLocalPos] } : {}),
        ...(b.restLocalQuat ? { restLocalQuat: [...b.restLocalQuat] } : {}),
        ...(b.restLocalScale ? { restLocalScale: [...b.restLocalScale] } : {}),
      })),
      pose: o.armature!.pose ?? {},
      posePos: o.armature!.posePos ?? {},
      poseScale: o.armature!.poseScale ?? {},
      avatar: o.armature!.avatar ?? null,
      rigging: o.armature!.rigging ?? null,
      animator: o.armature!.animator ?? null,
    }));

  const actions = (project.actions ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    frameStart: a.frameStart,
    frameEnd: a.frameEnd,
    loop: a.loop !== false,
    tracks: a.tracks.map((t) => ({
      targetId: t.targetId,
      path: t.path,
      keys: t.keys.map((k) => ({ frame: k.frame, value: k.value })),
    })),
  }));

  return {
    name: project.name,
    engineMode: project.engineMode === '2d' ? '2d' : '3d',
    fps: Math.max(1, project.render?.fps || 30),
    activeCameraId: project.activeCameraId ?? null,
    playerTargetId: playerObj?.id ?? null,
    physics: project.physics,
    environment: {
      background: project.environment?.background ?? 'gradient',
      colorA: project.environment?.colorA ?? '#131722',
      colorB: project.environment?.colorB ?? '#090b10',
      ambientColor: project.environment?.ambientColor ?? '#b8c4d8',
      ambientIntensity: project.environment?.ambientIntensity ?? 0.45,
      giEnabled: project.environment?.giEnabled ?? true,
      giIntensity: project.environment?.giIntensity ?? 0.65,
      giGroundColor: project.environment?.giGroundColor ?? '#3d414a',
      fogEnabled: project.environment?.fogEnabled ?? false,
      fogColor: project.environment?.fogColor ?? '#9eb4cc',
      fogNear: project.environment?.fogNear ?? 18,
      fogFar: project.environment?.fogFar ?? 160,
      exposure: project.environment?.exposure ?? 1.05,
      shadowsEnabled: project.environment?.shadowsEnabled ?? true,
      gridVisible: project.environment?.gridVisible ?? true,
      groundVisible: false,
      skybox: project.environment?.skybox && (project.environment.skybox.bakedDataUrl || (project.environment.skybox.kind !== 'model' && project.environment.skybox.dataUrl))
        ? {
            kind: project.environment.skybox.kind,
            name: project.environment.skybox.name,
            format: project.environment.skybox.format,
            rotation: project.environment.skybox.rotation ?? 0,
            intensity: project.environment.skybox.intensity ?? 1,
            blur: project.environment.skybox.blur ?? 0,
            dataUrl: project.environment.skybox.bakedDataUrl || project.environment.skybox.dataUrl,
          }
        : null,
      weather: project.environment?.weather?.enabled
        ? {
            enabled: true,
            dayNightEnabled: project.environment.weather.dayNightEnabled ?? true,
            timeOfDay: project.environment.weather.timeOfDay ?? 13.5,
            cycleSpeed: project.environment.weather.cycleSpeed ?? 0.75,
            autoWeather: project.environment.weather.autoWeather ?? true,
            currentWeather: project.environment.weather.currentWeather ?? 'clear',
            frequency: project.environment.weather.frequency ?? 'normal',
            customIntervalSec: project.environment.weather.customIntervalSec ?? 40,
            transitionSpeed: project.environment.weather.transitionSpeed ?? 1,
            cloudsEnabled: project.environment.weather.cloudsEnabled ?? true,
            starsEnabled: project.environment.weather.starsEnabled ?? true,
            particlesEnabled: project.environment.weather.particlesEnabled ?? true,
            lightningEnabled: project.environment.weather.lightningEnabled ?? true,
            windStrength: project.environment.weather.windStrength ?? 0.85,
            nightDarkness: project.environment.weather.nightDarkness ?? 0.94,
          }
        : null,
    },
    postProcessing: project.postProcessing ?? null,
    globalIllumination: project.globalIllumination ?? null,
    waterVolumes: (project.waterVolumes ?? []).filter((w) => w.enabled !== false),
    vegetationLayers: (project.vegetationLayers ?? []).filter((v) => v.enabled !== false),
    worldStreaming: project.worldStreaming ?? null,
    blueprints,
    prismScripts,
    inputMap: resolveInputMap(project.inputMap),
    audioClips: (project.audioClips ?? [])
      .filter((c) => c && c.dataUrl && !c.muted)
      .map((c) => ({
        id: c.id,
        name: c.name,
        dataUrl: c.dataUrl,
        volume: c.volume ?? 1,
        loop: Boolean(c.loop),
      })),
    multiplayer: project.multiplayer ?? null,
    cameras,
    lights,
    particles,
    objects,
    armatures,
    actions,
    uiNodes,
    uiTextures,
  };
}

/**
 * Generates a 100% standalone, offline-runnable HTML5 game player file
 * containing the project's actual mesh geometry, materials, camera mode, and controls.
 */
export function buildPlayableHtml(project: Project, preset: ExportPreset): string {
  const build = getPresetBuildOptions(preset);
  const title = escapeXml(preset.web.title || preset.appName || project.name);
  const bg = preset.web.backgroundColor || '#0b0f17';
  const sceneJson = JSON.stringify(buildRuntimeSceneSummary(project)).replace(/</g, '\\u003c');
  const iconTag = preset.iconDataUrl
    ? `<link rel="icon" href="${preset.iconDataUrl}" />`
    : '';
  const manifestTag = preset.web.pwaManifest
    ? `<link rel="manifest" href="./manifest.webmanifest" />`
    : '';
  const swScript = preset.web.offlineCache
    ? `if ('serviceWorker' in navigator) { navigator.serviceWorker.register('./sw.js').catch(() => {}); }`
    : '';
  const debugScript = build.debugLogs
    ? `console.info('[Prism Runtime]', { name: SCENE.name, mode: SCENE.engineMode, objects: SCENE.objects.length, blueprints: (SCENE.blueprints || []).length });`
    : '';
  const canvasStyle = preset.web.scaling === 'fixed'
    ? `width:${Math.max(320, preset.web.width)}px;height:${Math.max(200, preset.web.height)}px;max-width:100vw;max-height:100vh;`
    : `width:100vw;height:100vh;`;

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
  <meta name="description" content="${escapeXml(preset.description)}" />
  <meta name="theme-color" content="${escapeXml(bg)}" />
  <title>${title}</title>
  ${iconTag}
  ${manifestTag}
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: ${bg}; color: #eef2f6; overflow: hidden; font-family: system-ui, sans-serif; }
    body { display: grid; place-items: center; }
    canvas { display: block; touch-action: none; background: ${bg}; ${canvasStyle} }
    .hud { position: fixed; top: 12px; left: 12px; display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 6px; background: rgba(9,12,18,0.68); border: 1px solid rgba(255,255,255,0.12); font-size: 12px; pointer-events: none; z-index: 12; }
    .fs-btn { position: fixed; top: 12px; right: 12px; height: 32px; padding: 0 11px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.2); background: rgba(9,12,18,0.72); color: #f8fafc; font-size: 11.5px; cursor: pointer; z-index: 15; }
    .touch-hint { position: fixed; bottom: 12px; left: 50%; transform: translateX(-50%); padding: 5px 10px; border-radius: 6px; background: rgba(9,12,18,0.6); font-size: 11px; color: #cbd5e1; pointer-events: none; z-index: 12; }
    #ui2d-layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; z-index: 10; }
    #ui2d-stage { position: absolute; pointer-events: none; overflow: hidden; transform-origin: top left; }
  </style>
</head>
<body>
  <canvas id="game"></canvas>
  <div id="ui2d-layer"><div id="ui2d-stage"></div></div>
  ${build.showHud ? `<div class="hud"><strong>${title}</strong><span>· ${project.engineMode === '2d' ? '2D' : '3D'}</span></div>` : ''}
  ${preset.web.fullscreenButton ? `<button class="fs-btn" id="fs">Tela cheia</button>` : ''}
  ${preset.web.touchControls ? `<div class="touch-hint" id="touch-hint"></div>` : ''}
  <script>
    const SCENE = ${sceneJson};
    ${debugScript}
    ${swScript}
    const canvas = document.getElementById('game');
    const ctx = canvas.getContext('2d');
    const uiLayer = document.getElementById('ui2d-layer');
    const uiStage = document.getElementById('ui2d-stage');
    const touchHintEl = document.getElementById('touch-hint');
    const uiById = new Map((SCENE.uiNodes || []).map((n) => [n.id, n]));
    const uiTexMap = new Map((SCENE.uiTextures || []).map((t) => [t.id, t.dataUrl]));
    const uiButtonEvents = [];
    let uiDirty = true;

    function isMobileDevice() {
      const nav = navigator;
      if (nav.userAgentData && nav.userAgentData.mobile === true) return true;
      const ua = nav.userAgent || '';
      const hasTouch = (nav.maxTouchPoints || 0) > 0;
      const isIpad = /Macintosh/i.test(ua) && hasTouch && (nav.maxTouchPoints || 0) > 1;
      if (isIpad || /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(ua)) return true;
      const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      const hasFineMouse = window.matchMedia && window.matchMedia('(any-hover: hover) and (any-pointer: fine)').matches;
      return Boolean(coarse && hasTouch && !hasFineMouse);
    }
    function queryFineMouse() {
      return Boolean(window.matchMedia && window.matchMedia('(any-hover: hover) and (any-pointer: fine)').matches);
    }
    let hwKeyboard = !isMobileDevice();
    let hwMouse = !isMobileDevice();
    let activeTouchInput = isMobileDevice();
    let prevFineMatch = queryFineMouse();
    function syncPlatformHint() {
      if (!touchHintEl) return;
      if (!isMobileDevice()) {
        touchHintEl.textContent = 'Arraste com mouse para girar/mover · Roda para zoom · WASD para câmera';
      } else if (!activeTouchInput && hwKeyboard && hwMouse) {
        touchHintEl.textContent = 'Teclado + Mouse externos ativos · WASD e Roda do mouse';
      } else if (!activeTouchInput && hwKeyboard) {
        touchHintEl.textContent = 'Teclado externo ativo (WASD) · Toque na tela para câmera';
      } else if (!activeTouchInput && hwMouse) {
        touchHintEl.textContent = 'Mouse externo ativo · Roda para zoom';
      } else {
        touchHintEl.textContent = 'Arraste para girar/mover · Pinça para zoom';
      }
    }
    syncPlatformHint();
    const fineMqExp = window.matchMedia ? window.matchMedia('(any-hover: hover) and (any-pointer: fine)') : null;
    if (fineMqExp && fineMqExp.addEventListener) {
      fineMqExp.addEventListener('change', () => {
        const fine = queryFineMouse();
        const wasFine = prevFineMatch;
        prevFineMatch = fine;
        if (!isMobileDevice()) return;
        if (fine && !wasFine) { hwMouse = true; activeTouchInput = false; }
        else if (!fine && wasFine) { hwMouse = false; if (!hwKeyboard) activeTouchInput = true; }
        syncPlatformHint();
      });
    }
    window.addEventListener('pointerdown', (e) => {
      if (!isMobileDevice()) return;
      if (e.pointerType === 'mouse') { hwMouse = true; activeTouchInput = false; syncPlatformHint(); }
      else if (e.pointerType === 'touch') {
        if (!queryFineMouse()) hwMouse = false;
        activeTouchInput = true;
        syncPlatformHint();
      }
    }, { capture: true, passive: true });
    window.addEventListener('pointermove', (e) => {
      if (!isMobileDevice()) return;
      if (e.pointerType === 'mouse' && (!hwMouse || activeTouchInput)) {
        hwMouse = true; activeTouchInput = false; syncPlatformHint();
      }
    }, { capture: true, passive: true });
    window.addEventListener('keydown', (e) => {
      if (!isMobileDevice()) return;
      if (e.isTrusted && !e.isComposing && e.key !== 'Unidentified' && e.keyCode !== 229) {
        hwKeyboard = true; activeTouchInput = false; syncPlatformHint();
      }
    }, { capture: true });
    if (navigator.hid && navigator.hid.addEventListener) {
      const onHidDisconnect = () => {
        if (!isMobileDevice()) return;
        hwKeyboard = false;
        hwMouse = false;
        activeTouchInput = true;
        prevFineMatch = queryFineMouse();
        syncPlatformHint();
      };
      navigator.hid.addEventListener('disconnect', onHidDisconnect);
    }
    function isMobileOnlyUiKind(k) {
      return k === 'mobile_joystick' || k === 'mobile_axis_pad' || k === 'mobile_vertical';
    }
    function applyGodotDeadzone(rx, ry, dz) {
      const d = Math.max(0, Math.min(0.6, dz ?? 0.12));
      const len = Math.hypot(rx, ry);
      if (len <= d || len < 1e-6) return { x: 0, y: 0 };
      const sc = Math.min(1, (len - d) / Math.max(1e-4, 1 - d));
      const cv = Math.pow(sc, 1.15);
      return { x: (rx / len) * cv, y: (ry / len) * cv };
    }
    const mobileSamples = new Map();
    const mobileInput = { joyX: 0, joyY: 0, axisX: 0, axisY: 0, axisZ: 0, vertical: 0, jumpRequested: false, axisSpace: 'world', rotateToMovement: true, speedScale: 1, targetObjectId: null, active: false };
    let mobileJumpPulse = false;
    function dampMob(cur, tgt, sm, dt) {
      const s = Math.max(0, Math.min(0.95, sm));
      const rate = s <= 0.01 ? 60 : Math.max(6, (1 - s) * 34);
      const next = cur + (tgt - cur) * (1 - Math.exp(-rate * Math.max(0.001, dt)));
      return Math.abs(tgt) < 1e-4 && Math.abs(next) < 0.004 ? 0 : next;
    }
    function stepMobileControls(dt) {
      if (!isMobileDevice() || !activeTouchInput) { mobileSamples.clear(); mobileInput.active = false; return mobileInput; }
      let tJX = 0, tJY = 0, tAX = 0, tAY = 0, tAZ = 0, tV = 0, spd = 1, sm = 0.18, spc = 'world', rot = true, tgt = null, hasAct = false;
      for (const s of mobileSamples.values()) {
        if (s.active) hasAct = true;
        tJX += s.joyX * s.speedScale; tJY += s.joyY * s.speedScale;
        tAX += s.axisX * s.speedScale; tAY += s.axisY * s.speedScale; tAZ += s.axisZ * s.speedScale;
        if (s.verticalMode !== 'jump' || s.vertical < 0) tV += s.vertical * s.speedScale;
        sm = Math.max(sm, s.smoothing ?? 0.18);
        if (s.axisSpace) spc = s.axisSpace;
        if (s.rotateToMovement !== undefined) rot = s.rotateToMovement;
        spd = Math.max(spd, s.speedScale || 1);
        if (s.targetObjectId) tgt = s.targetObjectId;
      }
      mobileInput.joyX = dampMob(mobileInput.joyX, tJX, sm, dt);
      mobileInput.joyY = dampMob(mobileInput.joyY, tJY, sm, dt);
      mobileInput.axisX = dampMob(mobileInput.axisX, Math.max(-1, Math.min(1, tAX)), sm, dt);
      mobileInput.axisY = dampMob(mobileInput.axisY, Math.max(-1, Math.min(1, tAY)), sm, dt);
      mobileInput.axisZ = dampMob(mobileInput.axisZ, Math.max(-1, Math.min(1, tAZ)), sm, dt);
      mobileInput.vertical = dampMob(mobileInput.vertical, Math.max(-1, Math.min(1, tV)), sm, dt);
      mobileInput.axisSpace = spc; mobileInput.rotateToMovement = rot; mobileInput.speedScale = spd; mobileInput.targetObjectId = tgt;
      mobileInput.jumpRequested = mobileJumpPulse; mobileJumpPulse = false;
      mobileInput.active = hasAct || Math.abs(mobileInput.joyX) > 1e-3 || Math.abs(mobileInput.joyY) > 1e-3 || Math.abs(mobileInput.axisX) > 1e-3 || Math.abs(mobileInput.axisY) > 1e-3 || Math.abs(mobileInput.axisZ) > 1e-3 || Math.abs(mobileInput.vertical) > 1e-3;
      return mobileInput;
    }

    const fsBtn = document.getElementById('fs');
    if (fsBtn) fsBtn.addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen?.();
      else document.documentElement.requestFullscreen?.();
    });

    function findUiTarget(idOrName) {
      return uiById.get(idOrName) || (SCENE.uiNodes || []).find((n) => n.name === idOrName) || null;
    }

    function syncUiStageLayout() {
      if (!uiLayer || !uiStage) return;
      const r = canvas.getBoundingClientRect();
      uiLayer.style.left = r.left + 'px';
      uiLayer.style.top = r.top + 'px';
      uiLayer.style.width = r.width + 'px';
      uiLayer.style.height = r.height + 'px';
      const w = Math.max(1, r.width);
      const h = Math.max(1, r.height);
      const scale = Math.max(0.5, Math.min(2.25, Math.min(w / 1024, h / 640)));
      uiStage.style.left = '0px';
      uiStage.style.top = '0px';
      uiStage.style.width = (w / scale) + 'px';
      uiStage.style.height = (h / scale) + 'px';
      uiStage.style.transform = 'scale(' + scale + ')';
    }

    function stopUiWidgetEvents(el, blockKeys) {
      const stop = (ev) => { ev.stopPropagation(); };
      el.addEventListener('pointerdown', stop);
      el.addEventListener('pointermove', stop);
      el.addEventListener('pointerup', stop);
      el.addEventListener('touchstart', stop, { passive: true });
      el.addEventListener('touchmove', stop, { passive: true });
      if (blockKeys) {
        el.addEventListener('keydown', stop);
        el.addEventListener('keyup', stop);
      }
    }

    function renderUiOverlay() {
      if (!uiDirty || !uiStage) return;
      uiDirty = false;
      uiStage.innerHTML = '';
      const isNodeVisibleInTree = (node) => {
        const seen = new Set();
        let cur = node;
        while (cur) {
          if (seen.has(cur.id)) break;
          seen.add(cur.id);
          if (cur.visible === false) return false;
          cur = cur.parentId ? uiById.get(cur.parentId) : null;
        }
        return true;
      };
      const visibleNodes = (SCENE.uiNodes || []).filter((n) => !isMobileOnlyUiKind(n.ui2d?.kind) && isNodeVisibleInTree(n));
      if (!visibleNodes.length) return;
      const idSet = new Set(visibleNodes.map((n) => n.id));
      const byParent = new Map();
      for (const n of visibleNodes) {
        const pk = n.parentId && idSet.has(n.parentId) ? n.parentId : '__root__';
        const arr = byParent.get(pk) || [];
        arr.push(n);
        byParent.set(pk, arr);
      }
      for (const arr of byParent.values()) arr.sort((a, b) => (a.ui2d.zIndex || 0) - (b.ui2d.zIndex || 0));
      const containers = new Set(['panel', 'vbox', 'hbox', 'grid', 'center', 'margin']);
      const cssAlign = (v) => (v === 'start' ? 'flex-start' : v === 'end' ? 'flex-end' : (v || 'stretch'));
      const cssJust = (v) => (v === 'start' ? 'flex-start' : v === 'end' ? 'flex-end' : v === 'between' ? 'space-between' : (v || 'flex-start'));

      const buildNode = (n, inCont, parentKind) => {
        const d = n.ui2d;
        const isFlexChild = inCont && parentKind !== 'panel';
        const wrap = document.createElement('div');
        const interactive = d.kind === 'button' || d.kind === 'line_edit' || d.kind === 'check_box' || d.kind === 'slider';
        wrap.style.boxSizing = 'border-box';
        wrap.style.userSelect = 'none';
        wrap.style.pointerEvents = interactive ? 'auto' : 'none';
        wrap.style.zIndex = String(d.zIndex ?? 1);
        wrap.style.opacity = String(d.opacity ?? 1);
        wrap.style.backgroundColor = d.bgColor || 'transparent';
        const bw = d.borderWidth || 0;
        wrap.style.borderStyle = bw > 0 ? 'solid' : 'none';
        wrap.style.borderWidth = bw + 'px';
        wrap.style.borderColor = d.borderColor || 'transparent';
        wrap.style.borderRadius = (d.borderRadius || 0) + 'px';
        wrap.style.color = d.textColor || '#f1f5f9';
        wrap.style.fontSize = (d.fontSize || 14) + 'px';
        wrap.style.fontWeight = String(d.fontWeight || 500);
        const w = Math.max(16, d.width || 160), h = Math.max(16, d.height || 40);
        const ox = d.offsetX || 0, oy = d.offsetY || 0;
        if (isFlexChild) {
          wrap.style.position = 'relative';
          wrap.style.width = (parentKind === 'grid' || parentKind === 'vbox') ? '100%' : w + 'px';
          wrap.style.height = h + 'px';
          wrap.style.flexShrink = '0';
        } else {
          wrap.style.position = 'absolute';
          if (d.anchor === 'top_right') { wrap.style.right = ox + 'px'; wrap.style.top = oy + 'px'; wrap.style.width = w + 'px'; wrap.style.height = h + 'px'; }
          else if (d.anchor === 'bottom_left') { wrap.style.left = ox + 'px'; wrap.style.bottom = oy + 'px'; wrap.style.width = w + 'px'; wrap.style.height = h + 'px'; }
          else if (d.anchor === 'bottom_right') { wrap.style.right = ox + 'px'; wrap.style.bottom = oy + 'px'; wrap.style.width = w + 'px'; wrap.style.height = h + 'px'; }
          else if (d.anchor === 'center') { wrap.style.left = '50%'; wrap.style.top = '50%'; wrap.style.width = w + 'px'; wrap.style.height = h + 'px'; }
          else if (d.anchor === 'top_wide') { wrap.style.left = ox + 'px'; wrap.style.right = ox + 'px'; wrap.style.top = oy + 'px'; wrap.style.height = h + 'px'; }
          else if (d.anchor === 'bottom_wide') { wrap.style.left = ox + 'px'; wrap.style.right = ox + 'px'; wrap.style.bottom = oy + 'px'; wrap.style.height = h + 'px'; }
          else if (d.anchor === 'full_rect') { wrap.style.left = ox + 'px'; wrap.style.right = ox + 'px'; wrap.style.top = oy + 'px'; wrap.style.bottom = oy + 'px'; }
          else { wrap.style.left = ox + 'px'; wrap.style.top = oy + 'px'; wrap.style.width = w + 'px'; wrap.style.height = h + 'px'; }
        }
        const rzDeg = -(((n.rotationZ || 0) * 180) / Math.PI);
        const sx = n.scaleX ?? 1;
        const sy = n.scaleY ?? 1;
        const hasRotOrScale = Math.abs(rzDeg) > 0.05 || Math.abs(sx - 1) > 0.002 || Math.abs(sy - 1) > 0.002;
        const baseTx = !isFlexChild && d.anchor === 'center'
          ? 'translate(calc(-50% + ' + ox + 'px), calc(-50% + ' + oy + 'px))'
          : '';
        const combinedTx = [
          baseTx,
          hasRotOrScale ? 'rotate(' + rzDeg.toFixed(2) + 'deg) scale(' + sx.toFixed(3) + ', ' + sy.toFixed(3) + ')' : '',
        ].filter(Boolean).join(' ');
        if (combinedTx) {
          wrap.style.transform = combinedTx;
          wrap.style.transformOrigin = 'center center';
        }
        if (containers.has(d.kind)) {
          const pad = Math.max(0, d.padding ?? 8), gap = Math.max(0, d.separation ?? 8);
          wrap.style.padding = pad + 'px'; wrap.style.overflow = 'hidden';
          if (d.kind === 'vbox') { wrap.style.display = 'flex'; wrap.style.flexDirection = 'column'; wrap.style.gap = gap + 'px'; wrap.style.alignItems = cssAlign(d.alignItems); wrap.style.justifyContent = cssJust(d.justifyContent); }
          else if (d.kind === 'hbox') { wrap.style.display = 'flex'; wrap.style.flexDirection = 'row'; wrap.style.gap = gap + 'px'; wrap.style.alignItems = cssAlign(d.alignItems || 'center'); wrap.style.justifyContent = cssJust(d.justifyContent); }
          else if (d.kind === 'grid') { wrap.style.display = 'grid'; wrap.style.gridTemplateColumns = 'repeat(' + Math.max(1, Math.round(d.columns || 2)) + ', minmax(0, 1fr))'; wrap.style.gap = gap + 'px'; }
          else if (d.kind === 'center') { wrap.style.display = 'flex'; wrap.style.alignItems = 'center'; wrap.style.justifyContent = 'center'; }
          else if (d.kind === 'margin') { wrap.style.display = 'flex'; wrap.style.flexDirection = 'column'; }
        }
        const mn = d.min ?? 0, mx = d.max ?? 100, val = d.value ?? 0;
        const pct = mx > mn ? Math.max(0, Math.min(100, ((val - mn) / (mx - mn)) * 100)) : 0;
        if (d.kind === 'label') {
          const el = document.createElement('div');
          el.style.cssText = 'display:flex;align-items:center;width:100%;height:100%;padding:0 4px;white-space:pre-wrap;word-break:break-word;overflow:hidden;';
          el.style.justifyContent = d.textAlign === 'center' ? 'center' : d.textAlign === 'right' ? 'flex-end' : 'flex-start';
          el.style.textAlign = d.textAlign || 'left';
          el.textContent = d.text ?? 'Texto';
          wrap.appendChild(el);
        } else if (d.kind === 'button') {
          const b = document.createElement('button');
          b.type = 'button';
          b.style.cssText = 'width:100%;height:100%;border:none;border-radius:inherit;background:transparent;color:inherit;font:inherit;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;';
          b.textContent = d.text ?? 'Botão';
          stopUiWidgetEvents(b, false);
          b.addEventListener('click', (ev) => { ev.stopPropagation(); uiButtonEvents.push({ id: n.id, name: n.name }); });
          wrap.appendChild(b);
        } else if (d.kind === 'progress_bar') {
          const bar = document.createElement('div');
          bar.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;display:flex;align-items:center;justify-content:center;';
          const fill = document.createElement('div');
          fill.style.cssText = 'position:absolute;left:0;top:0;bottom:0;';
          fill.style.width = pct + '%'; fill.style.backgroundColor = d.fillColor || '#22c55e';
          bar.appendChild(fill);
          if (d.showPercentage !== false) { const sp = document.createElement('span'); sp.style.cssText = 'position:relative;z-index:2;font-weight:700;'; sp.textContent = Math.round(pct) + '%'; bar.appendChild(sp); }
          wrap.appendChild(bar);
        } else if (d.kind === 'texture_rect' && d.textureId && uiTexMap.get(d.textureId)) {
          const img = document.createElement('img');
          img.src = uiTexMap.get(d.textureId); img.alt = n.name; img.draggable = false;
          img.style.cssText = 'width:100%;height:100%;display:block;object-fit:' + (d.objectFit || 'contain') + ';';
          wrap.appendChild(img);
        } else if (d.kind === 'line_edit') {
          const inp = document.createElement('input');
          inp.type = 'text'; inp.value = d.text || ''; inp.placeholder = d.placeholder || 'Digite aqui...';
          inp.style.cssText = 'width:100%;height:100%;border:none;border-radius:inherit;outline:none;background:transparent;color:inherit;font:inherit;touch-action:manipulation;padding:0 ' + (d.padding ?? 10) + 'px;';
          stopUiWidgetEvents(inp, true);
          inp.addEventListener('input', () => { d.text = inp.value; });
          wrap.appendChild(inp);
        } else if (d.kind === 'check_box') {
          const row = document.createElement('div');
          row.setAttribute('role', 'checkbox');
          row.setAttribute('aria-checked', String(Boolean(d.checked)));
          row.tabIndex = 0;
          row.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;height:100%;border-radius:inherit;cursor:pointer;padding:0 4px;touch-action:manipulation;-webkit-tap-highlight-color:transparent;';
          const box = document.createElement('span');
          box.style.cssText = 'width:16px;height:16px;border-radius:4px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:11px;font-weight:800;flex-shrink:0;';
          box.style.border = '1.5px solid ' + (d.checked ? (d.fillColor || '#6366f1') : '#64748b');
          box.style.backgroundColor = d.checked ? (d.fillColor || '#6366f1') : 'rgba(15,23,42,0.75)';
          box.textContent = d.checked ? '✓' : '';
          const txt = document.createElement('span'); txt.textContent = d.text || 'Ativado';
          row.append(box, txt);
          stopUiWidgetEvents(row, false);
          row.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); d.checked = !d.checked; uiDirty = true; }
          });
          row.addEventListener('click', (ev) => { ev.stopPropagation(); d.checked = !d.checked; uiDirty = true; });
          wrap.appendChild(row);
        } else if (d.kind === 'slider') {
          const sbox = document.createElement('div');
          sbox.style.cssText = 'width:100%;height:100%;display:flex;align-items:center;padding:0 6px;';
          const rng = document.createElement('input');
          rng.type = 'range'; rng.min = String(mn); rng.max = String(mx); rng.value = String(val);
          rng.style.cssText = 'width:100%;margin:0;touch-action:none;accent-color:' + (d.fillColor || '#6366f1') + ';';
          stopUiWidgetEvents(rng, false);
          rng.addEventListener('input', () => { d.value = Number(rng.value); });
          sbox.appendChild(rng);
          wrap.appendChild(sbox);
        }
        if (containers.has(d.kind)) {
          for (const ch of (byParent.get(n.id) || [])) wrap.appendChild(buildNode(ch, true, d.kind));
        }
        return wrap;
      };
      for (const root of (byParent.get('__root__') || [])) uiStage.appendChild(buildNode(root, false));
    }

    let dynResScale = 1.0;
    let emaFrameMs = 16.6;
    let lastDynAdjustAt = 0;
    function resize() {
      const hwCores = navigator.hardwareConcurrency || 4;
      const devMem = navigator.deviceMemory || 4;
      const mobile = isMobileDevice();
      const tierCap = mobile ? (hwCores <= 4 || devMem <= 3 ? 1.25 : 1.65) : (hwCores <= 4 ? 1.75 : 2.0);
      const dpr = Math.max(0.65, Math.min(window.devicePixelRatio || 1, tierCap) * dynResScale);
      const r = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      syncUiStageLayout();
    }
    window.addEventListener('resize', resize);
    resize();

    let yaw = SCENE.engineMode === '2d' ? 0 : 0.72;
    let pitch = SCENE.engineMode === '2d' ? 0 : 0.42;
    let zoom = SCENE.engineMode === '2d' ? 88 : 9;
    let panX = 0, panY = 0;
    let drag = null;
    const keys = new Set();
    let skyboxImg = null;
    if (SCENE.environment && SCENE.environment.background === 'skybox' && SCENE.environment.skybox && SCENE.environment.skybox.dataUrl) {
      const img = new Image();
      img.onload = () => { skyboxImg = img; };
      img.src = SCENE.environment.skybox.dataUrl;
    }

    // Dynamic weather runtime state for exported game
    const WCFG = SCENE.environment && SCENE.environment.weather && SCENE.environment.weather.enabled ? SCENE.environment.weather : null;
    const WPRESETS = {
      clear:     { rain: 0, snow: 0, fog: 0, cloud: 0.16, dark: 0.04, wind: 0.25, light: 1.0, bolt: 0, dust: 0, aurora: 0.05 },
      cloudy:    { rain: 0, snow: 0, fog: 0.16, cloud: 0.68, dark: 0.36, wind: 0.5, light: 0.62, bolt: 0, dust: 0, aurora: 0 },
      overcast:  { rain: 0, snow: 0, fog: 0.38, cloud: 0.94, dark: 0.72, wind: 0.75, light: 0.38, bolt: 0.04, dust: 0, aurora: 0 },
      drizzle:   { rain: 0.34, snow: 0, fog: 0.34, cloud: 0.78, dark: 0.52, wind: 0.62, light: 0.5, bolt: 0, dust: 0, aurora: 0 },
      rain:      { rain: 0.78, snow: 0, fog: 0.54, cloud: 0.9, dark: 0.74, wind: 1.05, light: 0.34, bolt: 0.06, dust: 0, aurora: 0 },
      storm:     { rain: 1.0, snow: 0, fog: 0.7, cloud: 0.98, dark: 0.96, wind: 1.9, light: 0.18, bolt: 1.0, dust: 0, aurora: 0 },
      snow:      { rain: 0, snow: 0.76, fog: 0.46, cloud: 0.8, dark: 0.28, wind: 0.55, light: 0.64, bolt: 0, dust: 0, aurora: 0 },
      blizzard:  { rain: 0, snow: 1.0, fog: 0.88, cloud: 0.96, dark: 0.55, wind: 2.15, light: 0.34, bolt: 0, dust: 0, aurora: 0 },
      fog:       { rain: 0, snow: 0, fog: 0.96, cloud: 0.84, dark: 0.44, wind: 0.2, light: 0.42, bolt: 0, dust: 0, aurora: 0 },
      windy:     { rain: 0, snow: 0, fog: 0.2, cloud: 0.54, dark: 0.28, wind: 1.95, light: 0.78, bolt: 0, dust: 0.35, aurora: 0 },
      sandstorm: { rain: 0, snow: 0, fog: 0.86, cloud: 0.88, dark: 0.64, wind: 2.05, light: 0.42, bolt: 0, dust: 1.0, aurora: 0 },
      aurora:    { rain: 0, snow: 0, fog: 0.14, cloud: 0.2, dark: 0.08, wind: 0.32, light: 0.86, bolt: 0, dust: 0, aurora: 1.0 },
    };
    const WKEYS = Object.keys(WPRESETS);
    const WFREQ = { low: [70, 110], normal: [35, 55], high: [16, 28], extreme: [8, 14] };
    function nextWeatherTimer() {
      if (WCFG && WCFG.frequency === 'custom') {
        const b = Math.max(5, Math.min(240, Number(WCFG.customIntervalSec) || 40));
        return b * (0.8 + Math.random() * 0.4);
      }
      const fr = WFREQ[(WCFG && WCFG.frequency) || 'normal'] || WFREQ.normal;
      return fr[0] + Math.random() * (fr[1] - fr[0]);
    }
    let wHour = WCFG ? (WCFG.timeOfDay || 13.5) : 12;
    let wType = WCFG ? (WCFG.currentWeather || 'clear') : 'clear';
    let wCur = Object.assign({}, WPRESETS[wType] || WPRESETS.clear);
    let wTimer = 35;
    let wFlash = 0;
    let wBoltTimer = 5;
    let wStars = [];
    let wDrops = [];
    let wFlakes = [];
    let wDust = [];
    if (WCFG) {
      wTimer = nextWeatherTimer();
      for (let i = 0; i < 110; i++) wStars.push({ u: Math.random(), v: Math.random() * 0.55, r: 0.7 + Math.random() * 1.4, p: Math.random() * 6.28 });
      for (let i = 0; i < 180; i++) wDrops.push({ x: Math.random(), y: Math.random(), s: 0.7 + Math.random() * 0.6 });
      for (let i = 0; i < 150; i++) wFlakes.push({ x: Math.random(), y: Math.random(), r: 1.2 + Math.random() * 2.2, p: Math.random() * 6.28 });
      for (let i = 0; i < 140; i++) wDust.push({ x: Math.random(), y: Math.random(), r: 1 + Math.random() * 2, s: 0.7 + Math.random() * 0.8 });
    }

    canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag = { x: e.clientX, y: e.clientY };
      if (SCENE.engineMode === '2d') { panX += dx; panY += dy; }
      else { yaw -= dx * 0.008; pitch = Math.max(-1.45, Math.min(1.45, pitch + dy * 0.008)); }
    });
    canvas.addEventListener('pointerup', () => { drag = null; });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoom = SCENE.engineMode === '2d'
        ? Math.max(16, Math.min(400, zoom * (e.deltaY > 0 ? 0.92 : 1.08)))
        : Math.max(2, Math.min(45, zoom * (e.deltaY > 0 ? 1.08 : 0.92)));
    }, { passive: false });
    const isUiEditableTarget = (t) => {
      if (!t || !t.tagName) return false;
      const tag = t.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(t.isContentEditable);
    };
    window.addEventListener('keydown', (e) => { if (!isUiEditableTarget(e.target)) keys.add(e.key.toLowerCase()); });
    window.addEventListener('keyup', (e) => { if (!isUiEditableTarget(e.target)) keys.delete(e.key.toLowerCase()); });

    function rotXYZ(p, r) {
      let [x, y, z] = p;
      const [rx, ry, rz] = r;
      let y1 = y * Math.cos(rx) - z * Math.sin(rx), z1 = y * Math.sin(rx) + z * Math.cos(rx); y = y1; z = z1;
      let x2 = x * Math.cos(ry) + z * Math.sin(ry), z2 = -x * Math.sin(ry) + z * Math.cos(ry); x = x2; z = z2;
      let x3 = x * Math.cos(rz) - y * Math.sin(rz), y3 = x * Math.sin(rz) + y * Math.cos(rz); return [x3, y3, z];
    }

    function project(v, w, h) {
      if (SCENE.engineMode === '2d') return [w / 2 + panX + v[0] * zoom, h / 2 + panY - v[1] * zoom, v[2]];
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      const x1 = v[0] * cy - v[2] * sy;
      const z1 = v[0] * sy + v[2] * cy;
      const y2 = v[1] * cp - z1 * sp;
      const z2 = v[1] * sp + z1 * cp + zoom;
      if (z2 <= 0.1) return null;
      const f = Math.min(w, h) * 0.9;
      return [w / 2 + panX + (x1 / z2) * f, h / 2 + panY - (y2 / z2) * f, z2];
    }

    function parseRgb(hex) {
      const h = (hex || '#94a3b8').replace('#', '');
      const full = h.length === 3 ? h[0]+h[0]+h[1]+h[1]+h[2]+h[2] : h;
      const n = parseInt(full, 16) || 0x94a3b8;
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function hexShade(hex, k) {
      const rgb = parseRgb(hex);
      const r = Math.min(255, Math.max(0, Math.round(rgb[0] * k)));
      const g = Math.min(255, Math.max(0, Math.round(rgb[1] * k)));
      const b = Math.min(255, Math.max(0, Math.round(rgb[2] * k)));
      return 'rgb(' + r + ',' + g + ',' + b + ')';
    }
    function pbrShade(hex, pbr, ndl, upDot, specDot, fogRgb, fogAmt, giHemiRgb, lightMult, expBoost) {
      const base = parseRgb(hex);
      const giRgb = parseRgb((SCENE.environment && SCENE.environment.giGroundColor) || '#3d414a');
      const rough = pbr ? Math.max(0.08, Math.min(1, pbr.roughness)) : 0.55;
      const metal = pbr ? Math.max(0, Math.min(1, pbr.metallic)) : 0.05;
      const sunDiff = Math.max(0, ndl) * (1 - metal * 0.45);
      const hemiT = Math.max(0, Math.min(1, upDot * 0.5 + 0.5));
      const skyFill = ((SCENE.environment && SCENE.environment.giIntensity) || 0.65) * 0.42;
      const amb = ((SCENE.environment && SCENE.environment.ambientIntensity) || 0.45) * 0.55;
      const specPow = Math.max(4, (1 - rough) * 44);
      const specInt = (1 - rough) * (0.28 + metal * 0.65) * Math.pow(Math.max(0, specDot), specPow);
      const em = pbr && pbr.emissiveIntensity > 0 ? parseRgb(pbr.emissive) : null;
      const emInt = pbr ? Math.min(2.5, pbr.emissiveIntensity || 0) : 0;

      let r = base[0] * (amb + sunDiff * 0.86 * lightMult) + ((giHemiRgb[0] * hemiT + giRgb[0] * (1 - hemiT)) * skyFill);
      let g = base[1] * (amb + sunDiff * 0.85 * lightMult) + ((giHemiRgb[1] * hemiT + giRgb[1] * (1 - hemiT)) * skyFill);
      let b = base[2] * (amb + sunDiff * 0.83 * lightMult) + ((giHemiRgb[2] * hemiT + giRgb[2] * (1 - hemiT)) * skyFill);

      const specColR = metal > 0.2 ? base[0] : 255;
      const specColG = metal > 0.2 ? base[1] : 250;
      const specColB = metal > 0.2 ? base[2] : 240;
      r += specColR * specInt * lightMult;
      g += specColG * specInt * lightMult;
      b += specColB * specInt * lightMult;

      if (em && emInt > 0) {
        r += em[0] * emInt;
        g += em[1] * emInt;
        b += em[2] * emInt;
      }
      r *= expBoost; g *= expBoost; b *= expBoost;
      if (fogAmt > 0.005 && fogRgb) {
        r = r + (fogRgb[0] - r) * fogAmt;
        g = g + (fogRgb[1] - g) * fogAmt;
        b = b + (fogRgb[2] - b) * fogAmt;
      }
      // Subtle Filmic soft-knee tone curve
      r = Math.min(255, Math.max(0, Math.round((r / (1 + r / 680)))));
      g = Math.min(255, Math.max(0, Math.round((g / (1 + g / 680)))));
      b = Math.min(255, Math.max(0, Math.round((b / (1 + b / 680)))));
      return 'rgb(' + r + ',' + g + ',' + b + ')';
    }

    const velMap = new Map();
    const aiWayIdx = new Map();
    let started = false;
    let lastTime = performance.now();

    function sampleTerrainHeightAt(wx, wz) {
      let best = null;
      for (const o of SCENE.objects) {
        if (!o.terrain) continue;
        const t = o.terrain;
        const lx = wx - o.position[0];
        const lz = wz - o.position[2];
        const hw = (t.width * o.scale[0]) * 0.5;
        const hd = (t.depth * o.scale[2]) * 0.5;
        if (Math.abs(lx) <= hw && Math.abs(lz) <= hd) {
          const nx = (lx / (t.width * o.scale[0]) + 0.5) * t.segmentsX;
          const nz = (lz / (t.depth * o.scale[2]) + 0.5) * t.segmentsZ;
          const x0 = Math.max(0, Math.min(t.segmentsX - 1, Math.floor(nx)));
          const z0 = Math.max(0, Math.min(t.segmentsZ - 1, Math.floor(nz)));
          const h = (t.heights[z0 * (t.segmentsX + 1) + x0] || 0) * o.scale[1] + o.position[1];
          if (best === null || h > best) best = h;
        }
      }
      return best;
    }

    const bpStates = new Map();
    let bpPlayerId = SCENE.playerTargetId || '';
    let bpActiveCameraId = SCENE.activeCameraId || '';
    let bpShakeTime = 0, bpShakeDur = 0, bpShakeInt = 0;
    const matchBpKey = (k) => {
      if (!k) return false;
      const kl = String(k).toLowerCase();
      if (keys.has(kl)) return true;
      if (kl.startsWith('key') && keys.has(kl.slice(3))) return true;
      if (kl === 'space' && keys.has(' ')) return true;
      return false;
    };

    let bpElapsed = 0;
    function stepBlueprints(dt, byId) {
      bpElapsed += dt;
      if (bpShakeTime > 0) bpShakeTime = Math.max(0, bpShakeTime - dt);
      const bps = SCENE.blueprints || [];
      for (const bp of bps) {
        if (!bp || !bp.enabled) continue;
        let st = bpStates.get(bp.id);
        if (!st) {
          const vars = new Map();
          for (const v of bp.variables || []) vars.set(v.id, v.defaultValue);
          st = { started: false, vars, doOnce: new Set(), flip: new Map(), gate: new Map(), delays: [], prevKeys: new Set(), out: new Map() };
          bpStates.set(bp.id, st);
        }
        const nodesById = new Map((bp.nodes || []).map((n) => [n.id, n]));
        const resolveTarget = (node, depth = 0) => {
          const linked = evalInput(node.id, 'target', depth + 1);
          if (typeof linked === 'string' && linked && byId.has(linked)) return byId.get(linked);
          const id = String(node.params?.targetId || bp.targetObjectId || '');
          return (id && byId.get(id)) || SCENE.objects[0] || null;
        };
        const evalInput = (nodeId, pin, depth = 0) => {
          if (depth > 32) return undefined;
          const node = nodesById.get(nodeId);
          if (!node) return undefined;
          const link = (bp.links || []).find((l) => l.toNodeId === nodeId && l.toPin === pin);
          if (!link) return node.params ? node.params[pin] : undefined;
          const src = nodesById.get(link.fromNodeId);
          if (!src) return undefined;
          const cached = st.out.get(src.id);
          if (cached && link.fromPin in cached) return cached[link.fromPin];
          if (src.type === 'var_get') return st.vars.get(String(src.params?.varId || ''));
          if (src.type === 'const_number' || src.type === 'const_boolean' || src.type === 'const_string') return src.params?.value;
          if (src.type === 'const_vec3') return [Number(src.params?.x ?? 0), Number(src.params?.y ?? 0), Number(src.params?.z ?? 0)];
          if (src.type === 'pure_self') return bp.targetObjectId || SCENE.objects[0]?.id || '';
          if (src.type === 'pure_get_player') {
            const pObj = bpPlayerId ? byId.get(bpPlayerId) : null;
            return link.fromPin === 'location' ? (pObj ? [...pObj.position] : [0, 0, 0]) : bpPlayerId;
          }
          if (src.type === 'pure_get_object') return String(src.params?.objectId || '');
          if (src.type === 'pure_find_object') {
            const q = String(src.params?.query || '').trim().toLowerCase();
            const byTag = src.params?.findMode === 'tag';
            const found = q ? SCENE.objects.find((o) => byTag ? (o.tags || []).some((tg) => String(tg).toLowerCase() === q) : (o.name.toLowerCase() === q || o.id === src.params?.query)) : null;
            return link.fromPin === 'found' ? Boolean(found) : (found?.id || '');
          }
          if (src.type === 'pure_get_position') {
            const t = resolveTarget(src, depth + 1);
            const p = t ? t.position : [0, 0, 0];
            if (link.fromPin === 'x') return p[0];
            if (link.fromPin === 'y') return p[1];
            if (link.fromPin === 'z') return p[2];
            return [...p];
          }
          if (src.type === 'pure_get_rotation') {
            const t = resolveTarget(src, depth + 1);
            return t ? [...t.rotation] : [0, 0, 0];
          }
          if (src.type === 'pure_forward_vector') {
            const t = resolveTarget(src, depth + 1);
            return t ? rotXYZ([0, 0, -1], t.rotation) : [0, 0, -1];
          }
          if (src.type === 'pure_get_velocity') {
            const t = resolveTarget(src, depth + 1);
            const v = t ? (velMap.get(t.id) || [0, 0, 0]) : [0, 0, 0];
            return link.fromPin === 'speed' ? Math.hypot(v[0], v[1], v[2]) : [...v];
          }
          if (src.type === 'pure_is_grounded') {
            const t = resolveTarget(src, depth + 1);
            if (!t) return false;
            const fy = sampleTerrainHeightAt(t.position[0], t.position[2]);
            return fy !== null && t.position[1] <= fy + 0.05;
          }
          if (src.type === 'pure_get_ai_state') {
            const t = resolveTarget(src, depth + 1);
            return t?.aiAgent?.state || 'idle';
          }
          if (src.type === 'pure_get_ui_value') {
            const u = findUiTarget(String(evalInput(src.id, 'target', depth + 1) || src.params?.targetId || bp.targetObjectId || ''));
            return u?.ui2d?.value ?? 0;
          }
          if (src.type === 'pure_get_ui_text') {
            const u = findUiTarget(String(evalInput(src.id, 'target', depth + 1) || src.params?.targetId || bp.targetObjectId || ''));
            return u?.ui2d?.text ?? '';
          }
          if (src.type === 'pure_is_key_down') return matchBpKey(src.params?.key);
          if (src.type === 'pure_input_axis') {
            const ax = String(src.params?.axis || 'horizontal');
            if (ax === 'vertical') return Math.max(-1, Math.min(1, (matchBpKey('KeyW') || matchBpKey('ArrowUp') ? 1 : 0) - (matchBpKey('KeyS') || matchBpKey('ArrowDown') ? 1 : 0) + mobileInput.joyY));
            if (ax === 'vertical_y') return Math.max(-1, Math.min(1, mobileInput.vertical + mobileInput.axisY));
            if (ax === 'axis_z') return Math.max(-1, Math.min(1, mobileInput.axisZ));
            return Math.max(-1, Math.min(1, (matchBpKey('KeyD') || matchBpKey('ArrowRight') ? 1 : 0) - (matchBpKey('KeyA') || matchBpKey('ArrowLeft') ? 1 : 0) + mobileInput.joyX + mobileInput.axisX));
          }
          if (src.type === 'pure_mobile_input') {
            if (link.fromPin === 'joyX') return mobileInput.joyX;
            if (link.fromPin === 'joyY') return mobileInput.joyY;
            if (link.fromPin === 'vertical') return mobileInput.vertical;
            if (link.fromPin === 'axisX') return mobileInput.axisX;
            if (link.fromPin === 'axisY') return mobileInput.axisY;
            if (link.fromPin === 'axisZ') return mobileInput.axisZ;
            if (link.fromPin === 'active') return mobileInput.active;
            return 0;
          }
          if (src.type === 'pure_time') return bpElapsed;
          if (src.type === 'pure_wave') {
            const tm = Number(evalInput(src.id, 'time', depth + 1) ?? bpElapsed);
            const fq = Number(evalInput(src.id, 'freq', depth + 1) ?? 2);
            const am = Number(evalInput(src.id, 'amp', depth + 1) ?? 1);
            return Math.sin(tm * fq) * am;
          }
          if (src.type === 'pure_random_range') {
            const lo = Number(evalInput(src.id, 'min', depth + 1) ?? 0);
            const hi = Number(evalInput(src.id, 'max', depth + 1) ?? 10);
            return lo + Math.random() * (hi - lo);
          }
          if (src.type === 'pure_make_vec3') {
            return [Number(evalInput(src.id, 'x', depth + 1) ?? 0), Number(evalInput(src.id, 'y', depth + 1) ?? 0), Number(evalInput(src.id, 'z', depth + 1) ?? 0)];
          }
          if (src.type === 'pure_break_vec3') {
            const v = evalInput(src.id, 'vec', depth + 1) || [0, 0, 0];
            return link.fromPin === 'x' ? v[0] : link.fromPin === 'y' ? v[1] : v[2];
          }
          if (src.type === 'pure_scale_vec3') {
            const v = evalInput(src.id, 'vec', depth + 1) || [1, 0, 0];
            const s = Number(evalInput(src.id, 'scale', depth + 1) ?? 1);
            return [Number(v[0] ?? 0) * s, Number(v[1] ?? 0) * s, Number(v[2] ?? 0) * s];
          }
          if (src.type === 'pure_distance') {
            const a = evalInput(src.id, 'a', depth + 1) || [0, 0, 0];
            const b = evalInput(src.id, 'b', depth + 1) || [0, 0, 0];
            return Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0), (a[2] ?? 0) - (b[2] ?? 0));
          }
          if (src.type === 'pure_math') {
            const a = Number(evalInput(src.id, 'a', depth + 1) ?? 0);
            const b = Number(evalInput(src.id, 'b', depth + 1) ?? 1);
            const op = src.params?.op || 'add';
            if (op === 'sub') return a - b;
            if (op === 'mul') return a * b;
            if (op === 'div') return b === 0 ? 0 : a / b;
            if (op === 'min') return Math.min(a, b);
            if (op === 'max') return Math.max(a, b);
            return a + b;
          }
          if (src.type === 'pure_compare') {
            const a = Number(evalInput(src.id, 'a', depth + 1) ?? 0);
            const b = Number(evalInput(src.id, 'b', depth + 1) ?? 0);
            const op = src.params?.op || '>';
            if (op === '<') return a < b;
            if (op === '>=') return a >= b;
            if (op === '<=') return a <= b;
            if (op === '==' || op === '===') return Math.abs(a - b) < 1e-5;
            if (op === '!=') return Math.abs(a - b) >= 1e-5;
            return a > b;
          }
          if (src.type === 'pure_logic') {
            const a = Boolean(evalInput(src.id, 'a', depth + 1));
            const b = Boolean(evalInput(src.id, 'b', depth + 1));
            const op = src.params?.op || 'and';
            if (op === 'or') return a || b;
            if (op === 'not') return !a;
            if (op === 'xor') return a !== b;
            return a && b;
          }
          return src.params ? src.params[link.fromPin] : undefined;
        };

        let budget = 512;
        const follow = (fromId, outPin, depth = 0) => {
          if (depth > 28 || --budget <= 0) return;
          for (const l of bp.links || []) {
            if (l.fromNodeId !== fromId || l.fromPin !== outPin) continue;
            const n = nodesById.get(l.toNodeId);
            if (!n) continue;
            if (n.type === 'flow_branch') {
              const cond = Boolean(evalInput(n.id, 'condition'));
              follow(n.id, cond ? 'true' : 'false', depth + 1);
            } else if (n.type === 'flow_sequence') {
              follow(n.id, 'then0', depth + 1);
              follow(n.id, 'then1', depth + 1);
              follow(n.id, 'then2', depth + 1);
            } else if (n.type === 'flow_flipflop') {
              const isA = st.flip.get(n.id) ?? true;
              st.flip.set(n.id, !isA);
              st.out.set(n.id, { isA });
              follow(n.id, isA ? 'a' : 'b', depth + 1);
            } else if (n.type === 'flow_do_once') {
              if (l.toPin === 'reset') st.doOnce.delete(n.id);
              else if (!st.doOnce.has(n.id)) { st.doOnce.add(n.id); follow(n.id, 'completed', depth + 1); }
            } else if (n.type === 'flow_gate') {
              if (l.toPin === 'open') st.gate.set(n.id, true);
              else if (l.toPin === 'close') st.gate.set(n.id, false);
              else if (l.toPin === 'toggle') st.gate.set(n.id, !(st.gate.get(n.id) ?? !n.params?.startClosed));
              else if (st.gate.get(n.id) ?? !n.params?.startClosed) follow(n.id, 'exit', depth + 1);
            } else if (n.type === 'flow_for_loop') {
              const fIdx = Math.round(Number(evalInput(n.id, 'firstIndex') ?? 0));
              const lIdx = Math.min(fIdx + 128, Math.round(Number(evalInput(n.id, 'lastIndex') ?? 3)));
              for (let i = fIdx; i <= lIdx; i++) {
                st.out.set(n.id, { index: i });
                follow(n.id, 'loopBody', depth + 1);
              }
              follow(n.id, 'completed', depth + 1);
            } else if (n.type === 'flow_delay') {
              const dur = Math.max(0, Number(evalInput(n.id, 'duration') ?? 1));
              if (dur <= 0) follow(n.id, 'completed', depth + 1);
              else st.delays.push({ rem: dur, nodeId: n.id, pin: 'completed' });
            } else if (n.type === 'var_set') {
              const vId = String(n.params?.varId || '');
              const val = evalInput(n.id, 'value');
              st.vars.set(vId, val);
              st.out.set(n.id, { value: val });
              follow(n.id, 'exec', depth + 1);
            } else if (n.type === 'func_call') {
              const fnId = String(n.params?.funcId || '');
              const entry = (bp.nodes || []).find((x) => x.type === 'func_entry' && x.params?.funcId === fnId);
              if (entry) follow(entry.id, 'exec', depth + 1);
              follow(n.id, 'exec', depth + 1);
            } else {
              const t = resolveTarget(n);
              if (n.type === 'fn_move' && t) {
                const spd = Number(evalInput(n.id, 'speed') ?? 1);
                const d = evalInput(n.id, 'delta') || [0, 0, -2];
                const mult = n.params?.useDeltaTime === false ? spd : spd * dt;
                t.position[0] += Number(d[0] ?? 0) * mult;
                t.position[1] += Number(d[1] ?? 0) * mult;
                t.position[2] += Number(d[2] ?? 0) * mult;
              } else if (n.type === 'fn_set_position' && t) {
                const p = evalInput(n.id, 'location') || [0, 0, 0];
                t.position[0] = Number(p[0] ?? 0); t.position[1] = Number(p[1] ?? 0); t.position[2] = Number(p[2] ?? 0);
              } else if (n.type === 'fn_rotate' && t) {
                const spd = Number(evalInput(n.id, 'speed') ?? 1);
                const d = evalInput(n.id, 'deltaRot') || [0, 1.5, 0];
                const mult = n.params?.useDeltaTime === false ? spd : spd * dt;
                t.rotation[0] += Number(d[0] ?? 0) * mult;
                t.rotation[1] += Number(d[1] ?? 0) * mult;
                t.rotation[2] += Number(d[2] ?? 0) * mult;
              } else if (n.type === 'fn_set_rotation' && t) {
                const r = evalInput(n.id, 'rotation') || [0, 0, 0];
                t.rotation[0] = Number(r[0] ?? 0); t.rotation[1] = Number(r[1] ?? 0); t.rotation[2] = Number(r[2] ?? 0);
              } else if (n.type === 'fn_set_scale' && t) {
                const s = evalInput(n.id, 'scale') || [1, 1, 1];
                t.scale[0] = Number(s[0] ?? 1); t.scale[1] = Number(s[1] ?? 1); t.scale[2] = Number(s[2] ?? 1);
              } else if (n.type === 'fn_apply_impulse' && t) {
                const imp = evalInput(n.id, 'impulse') || [0, 6, 0];
                const v = velMap.get(t.id) || [0, 0, 0];
                v[0] += Number(imp[0] ?? 0); v[1] += Number(imp[1] ?? 0); v[2] += Number(imp[2] ?? 0);
                velMap.set(t.id, v);
              } else if (n.type === 'fn_set_visible') {
                const vis = Boolean(evalInput(n.id, 'visible') ?? true);
                const rawTarget = String(evalInput(n.id, 'target') || n.params?.targetId || bp.targetObjectId || '');
                const uiT = findUiTarget(rawTarget);
                if (uiT) { uiT.visible = vis; uiDirty = true; }
                else if (t) t.visible = vis;
              } else if (n.type === 'fn_set_ui_text') {
                const u = findUiTarget(String(evalInput(n.id, 'target') || n.params?.targetId || bp.targetObjectId || ''));
                if (u) { u.ui2d.text = String(evalInput(n.id, 'text') ?? ''); uiDirty = true; }
              } else if (n.type === 'fn_set_ui_value') {
                const u = findUiTarget(String(evalInput(n.id, 'target') || n.params?.targetId || bp.targetObjectId || ''));
                if (u) { u.ui2d.value = Number(evalInput(n.id, 'value') ?? 0); uiDirty = true; }
              } else if (n.type === 'fn_set_ui_visible') {
                const u = findUiTarget(String(evalInput(n.id, 'target') || n.params?.targetId || bp.targetObjectId || ''));
                if (u) { u.visible = Boolean(evalInput(n.id, 'visible') ?? true); uiDirty = true; }
              } else if (n.type === 'fn_set_ai_state' && t?.aiAgent) {
                t.aiAgent.state = String(evalInput(n.id, 'state') ?? n.params?.state ?? 'chase');
              } else if (n.type === 'fn_set_ai_target' && t?.aiAgent) {
                const chase = String(evalInput(n.id, 'chaseTarget') ?? n.params?.chaseTargetId ?? '');
                const spd = Number(evalInput(n.id, 'speed') ?? n.params?.speed ?? t.aiAgent.speed);
                t.aiAgent.targetObjectId = chase || null;
                if (Number.isFinite(spd) && spd > 0) t.aiAgent.speed = spd;
              } else if (n.type === 'fn_set_player' && t) {
                bpPlayerId = t.id;
              } else if (n.type === 'fn_look_at' && t) {
                const objT = String(evalInput(n.id, 'lookAtObj') || '');
                const targetObj = objT ? byId.get(objT) : null;
                const p = targetObj ? targetObj.position : (evalInput(n.id, 'lookAtPos') || [0, 0, 0]);
                const dx = Number(p[0] ?? 0) - t.position[0];
                const dz = Number(p[2] ?? 0) - t.position[2];
                t.rotation[1] = Math.atan2(dx, dz);
              } else if (n.type === 'fn_spawn_object' && SCENE.objects.length < 180) {
                const tplId = String(evalInput(n.id, 'template') ?? n.params?.templateId ?? '');
                const tpl = (tplId && byId.get(tplId)) || t;
                const loc = evalInput(n.id, 'location') || [0, 2, 0];
                let spawnedId = '';
                if (tpl) {
                  spawnedId = 'rt_' + Math.random().toString(36).slice(2, 9);
                  const clone = { ...JSON.parse(JSON.stringify(tpl)), id: spawnedId, visible: true, position: [Number(loc[0] ?? 0), Number(loc[1] ?? 0), Number(loc[2] ?? 0)] };
                  SCENE.objects.push(clone);
                  byId.set(spawnedId, clone);
                }
                st.out.set(n.id, { spawned: spawnedId });
              } else if (n.type === 'fn_destroy_object' && t) {
                t.visible = false;
              } else if (n.type === 'fn_set_velocity' && t) {
                const v = evalInput(n.id, 'velocity') || [0, 0, 0];
                velMap.set(t.id, [Number(v[0] ?? 0), Number(v[1] ?? 0), Number(v[2] ?? 0)]);
              } else if (n.type === 'fn_set_physics' && t && t.physics) {
                t.physics.gravity = Boolean(evalInput(n.id, 'useGravity') ?? true);
                t.physics.isStatic = Boolean(evalInput(n.id, 'isStatic') ?? false);
                t.physics.mass = Math.max(0.05, Number(evalInput(n.id, 'mass') ?? 1));
              } else if (n.type === 'fn_raycast') {
                const origin = evalInput(n.id, 'origin') || [0, 1, 0];
                const dir = evalInput(n.id, 'direction') || [0, 0, -1];
                const dLen = Math.hypot(dir[0] || 0, dir[1] || 0, dir[2] || 0) || 1;
                const dx = (dir[0] || 0) / dLen, dy = (dir[1] || 0) / dLen, dz = (dir[2] || 0) / dLen;
                const maxD = Math.max(0.1, Number(evalInput(n.id, 'maxDistance') ?? 50));
                const ignoreId = String(evalInput(n.id, 'ignore') || '');
                let best = null;
                for (const o of SCENE.objects) {
                  if (!o.visible || o.id === ignoreId || o.terrain) continue;
                  const ocx = o.position[0] - origin[0], ocy = o.position[1] - origin[1], ocz = o.position[2] - origin[2];
                  const tProj = ocx * dx + ocy * dy + ocz * dz;
                  if (tProj < 0 || tProj > maxD) continue;
                  const perp2 = ocx * ocx + ocy * ocy + ocz * ocz - tProj * tProj;
                  const rad = Math.max(0.5, Math.max(o.scale[0] || 1, o.scale[1] || 1, o.scale[2] || 1) * 0.65);
                  if (perp2 <= rad * rad && (!best || tProj < best.distance)) {
                    best = { bodyId: o.id, distance: tProj, point: [origin[0] + dx * tProj, origin[1] + dy * tProj, origin[2] + dz * tProj] };
                  }
                }
                st.out.set(n.id, { hitObject: best?.bodyId || '', hitPoint: best?.point || [0, 0, 0], distance: best?.distance ?? maxD, didHit: Boolean(best) });
                follow(n.id, best ? 'hitExec' : 'missExec', depth + 1);
                continue;
              } else if (n.type === 'fn_vfx_particles') {
                const pId = String(evalInput(n.id, 'target') || n.params?.targetId || '');
                const pt = (SCENE.particles || []).find((p) => p.id === pId);
                if (pt) {
                  pt.active = Boolean(evalInput(n.id, 'active') ?? true);
                  pt.rate = Number(evalInput(n.id, 'rate') ?? pt.rate);
                  pt.color = String(evalInput(n.id, 'color') ?? pt.color);
                }
              } else if (n.type === 'fn_set_light') {
                const lId = String(evalInput(n.id, 'target') || n.params?.targetId || '');
                const lt = (SCENE.lights || []).find((l) => l.id === lId);
                if (lt) {
                  lt.intensity = Number(evalInput(n.id, 'intensity') ?? lt.intensity);
                  lt.color = String(evalInput(n.id, 'color') ?? lt.color);
                }
              } else if (n.type === 'fn_set_active_camera') {
                const cId = String(evalInput(n.id, 'camera') || n.params?.cameraId || '');
                if (cId) bpActiveCameraId = cId;
              } else if (n.type === 'fn_set_camera_fov') {
                const cId = String(evalInput(n.id, 'camera') || n.params?.cameraId || bpActiveCameraId || '');
                const cam = (SCENE.cameras || []).find((c) => c.id === cId);
                if (cam) cam.fov = Math.max(10, Math.min(140, Number(evalInput(n.id, 'fov') ?? 60)));
              } else if (n.type === 'fn_camera_shake') {
                const inten = Math.max(0, Math.min(5, Number(evalInput(n.id, 'intensity') ?? 0.35)));
                const dur = Math.max(0.05, Math.min(10, Number(evalInput(n.id, 'duration') ?? 0.4)));
                bpShakeInt = Math.max(bpShakeInt, inten); bpShakeDur = dur; bpShakeTime = Math.max(bpShakeTime, dur);
              } else if (n.type === 'fn_set_material_color' && t) {
                t.color = String(evalInput(n.id, 'color') ?? '#35d6c8');
              } else if (n.type === 'fn_print_string') {
                console.log('[Blueprint]', evalInput(n.id, 'message'));
              }
              follow(n.id, 'exec', depth + 1);
            }
          }
        };

        if (st.delays.length) {
          const keep = [];
          const ready = [];
          for (const d of st.delays) { d.rem -= dt; if (d.rem <= 1e-6) ready.push(d); else keep.push(d); }
          st.delays = keep;
          for (const d of ready) follow(d.nodeId, d.pin);
        }
        if (!st.started) {
          st.started = true;
          for (const n of bp.nodes || []) if (n.type === 'event_begin_play') follow(n.id, 'exec');
        }
        for (const n of bp.nodes || []) {
          if (n.type === 'event_tick') { st.out.set(n.id, { deltaTime: dt }); follow(n.id, 'exec'); }
          else if (n.type === 'event_key_input') {
            const down = matchBpKey(n.params?.key);
            st.out.set(n.id, { pressed: down });
            if (down) follow(n.id, 'exec');
          } else if (n.type === 'event_key_pressed') {
            const k = String(n.params?.key || 'Space');
            const down = matchBpKey(k);
            if (down && !st.prevKeys.has(k)) follow(n.id, 'exec');
            if (down) st.prevKeys.add(k); else st.prevKeys.delete(k);
          } else if (n.type === 'event_ui_button') {
            const listen = String(n.params?.targetId || bp.targetObjectId || '');
            for (const ev of uiButtonEvents) {
              if (!listen || ev.id === listen || ev.name === listen) {
                st.out.set(n.id, { buttonObject: ev.id });
                follow(n.id, 'exec');
              }
            }
          }
        }
      }
      uiButtonEvents.length = 0;
    }

    const MECANIM = (() => {
      const actionsById = new Map((SCENE.actions || []).map((a) => [a.id, a]));
      const fps = Math.max(1, SCENE.fps || 30);
      const MASK_SLOTS = {
        full_body: null,
        upper_body: new Set(['spine', 'chest', 'upperChest', 'neck', 'head', 'jaw', 'leftEye', 'rightEye', 'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand']),
        lower_body: new Set(['hips', 'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes']),
        left_arm: new Set(['leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand']),
        right_arm: new Set(['rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand']),
        arms_only: new Set(['leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand']),
        head_only: new Set(['neck', 'head', 'jaw', 'leftEye', 'rightEye']),
        hands_only: new Set(['leftHand', 'rightHand', 'leftThumbProximal', 'leftThumbIntermediate', 'leftThumbDistal', 'leftIndexProximal', 'leftIndexIntermediate', 'leftIndexDistal', 'leftMiddleProximal', 'leftMiddleIntermediate', 'leftMiddleDistal', 'leftRingProximal', 'leftRingIntermediate', 'leftRingDistal', 'leftPinkyProximal', 'leftPinkyIntermediate', 'leftPinkyDistal', 'rightThumbProximal', 'rightThumbIntermediate', 'rightThumbDistal', 'rightIndexProximal', 'rightIndexIntermediate', 'rightIndexDistal', 'rightMiddleProximal', 'rightMiddleIntermediate', 'rightMiddleDistal', 'rightRingProximal', 'rightRingIntermediate', 'rightRingDistal', 'rightLittleProximal', 'rightLittleIntermediate', 'rightLittleDistal']),
      };
      const states = new Map();
      for (const arm of SCENE.armatures || []) {
        const boneById = new Map();
        const boneByName = new Map();
        for (const b of arm.bones || []) {
          boneById.set(b.id, b);
          if (b.name) boneByName.set(String(b.name).toLowerCase(), b);
        }
        const slotToBone = new Map();
        if (arm.avatar && arm.avatar.boneMap) {
          for (const [slot, bid] of Object.entries(arm.avatar.boneMap)) {
            if (bid && boneById.has(bid)) slotToBone.set(slot, bid);
          }
        }
        const params = new Map();
        const paramMeta = new Map();
        for (const p of (arm.animator && arm.animator.parameters) || []) {
          params.set(p.name, p.type === 'bool' || p.type === 'trigger' ? Boolean(p.defaultValue) : Number(p.defaultValue) || 0);
          paramMeta.set(p.name, p);
        }
        const blendTreesById = new Map(((arm.animator && arm.animator.blendTrees) || []).map((bt) => [bt.id, bt]));
        const layers = ((arm.animator && arm.animator.layers) || []).map((layer) => {
          const def = (layer.states || []).find((s) => s.isDefault) || (layer.states && layer.states[0]);
          return {
            layer,
            currentStateId: (def && def.id) || '',
            stateTimeSec: 0,
            prevStateId: null,
            prevStateTimeSec: 0,
            blendTimeSec: 0,
            blendDurationSec: 0,
          };
        });
        states.set(arm.id, {
          arm,
          boneById,
          boneByName,
          slotToBone,
          params,
          paramMeta,
          blendTreesById,
          triggers: new Set(),
          layers,
          poseRot: Object.assign({}, arm.pose || {}),
          posePos: Object.assign({}, arm.posePos || {}),
          poseScale: Object.assign({}, arm.poseScale || {}),
          manualPoseRot: {},
          manualPosePos: {},
          manualPoseScale: {},
          ikOverrides: new Map(),
          lookAtOverride: null,
          fingerOverrides: { left: {}, right: {} },
          footOverride: null,
          rootMotionOverride: null,
          prevRootSampled: false,
          prevRootPos: [0, 0, 0],
          prevRootYaw: 0,
        });
      }
      const clipState = { id: null, time: 0, speed: 1, loop: true, playing: false };

      const resolveArm = (q) => {
        if (!q) {
          if (bpPlayerId) {
            const pMatch = resolveArm(bpPlayerId);
            if (pMatch) return pMatch;
          }
          return states.values().next().value || null;
        }
        if (states.has(q)) return states.get(q);
        for (const st of states.values()) {
          if (st.arm.name === q || st.arm.parentId === q) return st;
        }
        const meshObj = (SCENE.objects || []).find((o) => o.id === q || o.name === q);
        if (meshObj) {
          if (meshObj.parentId && states.has(meshObj.parentId)) return states.get(meshObj.parentId);
          for (const st of states.values()) {
            if (st.arm.parentId === meshObj.id) return st;
          }
        }
        return states.size === 1 ? (states.values().next().value || null) : null;
      };

      const resolveBoneId = (st, bq) => {
        if (!st || !bq) return null;
        if (st.boneById.has(bq)) return bq;
        if (st.slotToBone.has(bq)) return st.slotToBone.get(bq);
        const low = String(bq).toLowerCase();
        const byN = st.boneByName.get(low);
        if (byN) return byN.id;
        for (const [k, v] of st.slotToBone.entries()) {
          if (k.toLowerCase() === low) return v;
        }
        return null;
      };

      const sampleTrackAt = (kfs, frame) => {
        if (!kfs || !kfs.length) return null;
        if (kfs.length === 1 || frame <= kfs[0].frame) return [...kfs[0].value];
        if (frame >= kfs[kfs.length - 1].frame) return [...kfs[kfs.length - 1].value];
        for (let i = 0; i < kfs.length - 1; i++) {
          const a = kfs[i], b = kfs[i + 1];
          if (frame >= a.frame && frame <= b.frame) {
            const span = Math.max(1e-5, b.frame - a.frame);
            const t = (frame - a.frame) / span;
            return [
              a.value[0] + (b.value[0] - a.value[0]) * t,
              a.value[1] + (b.value[1] - a.value[1]) * t,
              a.value[2] + (b.value[2] - a.value[2]) * t,
            ];
          }
        }
        return [...kfs[0].value];
      };

      const sampleAction = (actionId, timeSec, armId) => {
        const outRot = {}, outPos = {}, outScale = {};
        const act = actionsById.get(actionId);
        if (!act) return { rot: outRot, pos: outPos, scale: outScale, norm: 0 };
        const fStart = act.frameStart || 0;
        const fEnd = Math.max(fStart + 1, act.frameEnd || 60);
        const fSpan = Math.max(1, fEnd - fStart);
        const dur = fSpan / fps;
        const localT = act.loop ? (((timeSec % dur) + dur) % dur) : Math.min(dur, Math.max(0, timeSec));
        const frame = fStart + localT * fps;
        for (const tr of act.tracks || []) {
          if (tr.targetId && tr.targetId !== armId) continue;
          const m = typeof tr.path === 'string' ? /^bone\.([^.]+)\.(rotation|position|scale)$/.exec(tr.path) : null;
          if (!m) continue;
          const boneId = m[1], ch = m[2];
          const v = sampleTrackAt(tr.keys, frame);
          if (!v) continue;
          if (ch === 'position') outPos[boneId] = v;
          else if (ch === 'scale') outScale[boneId] = v;
          else outRot[boneId] = v;
        }
        return { rot: outRot, pos: outPos, scale: outScale, norm: localT / dur };
      };

      const accumWeightedSample = (dst, src, w) => {
        for (const [k, v] of Object.entries(src)) {
          const cur = dst[k] || [0, 0, 0];
          dst[k] = [cur[0] + v[0] * w, cur[1] + v[1] * w, cur[2] + v[2] * w];
        }
      };

      const sampleStatePose = (state, timeSec, st) => {
        if (!state) return { rot: {}, pos: {}, scale: {}, norm: 0 };
        const bt = state.motionType === 'blend_tree' && state.blendTreeId ? st.blendTreesById.get(state.blendTreeId) : null;
        if (bt && (bt.motions || []).length) {
          const ch = bt.motions;
          let weights = [];
          if (bt.blendType === '1d') {
            const x = Number(st.params.get(bt.paramX) ?? 0);
            const sorted = ch.map((c, idx) => ({ c, idx })).sort((a, b) => (a.c.threshold ?? 0) - (b.c.threshold ?? 0));
            weights = new Array(ch.length).fill(0);
            if (sorted.length === 1 || x <= (sorted[0].c.threshold ?? 0)) weights[sorted[0].idx] = 1;
            else if (x >= (sorted[sorted.length - 1].c.threshold ?? 0)) weights[sorted[sorted.length - 1].idx] = 1;
            else {
              for (let i = 0; i < sorted.length - 1; i++) {
                const t0 = sorted[i].c.threshold ?? 0, t1 = sorted[i + 1].c.threshold ?? 0;
                if (x >= t0 && x <= t1) {
                  const alpha = Math.abs(t1 - t0) < 1e-5 ? 0 : (x - t0) / (t1 - t0);
                  weights[sorted[i].idx] = 1 - alpha;
                  weights[sorted[i + 1].idx] = alpha;
                  break;
                }
              }
            }
          } else {
            const px = Number(st.params.get(bt.paramX) ?? 0);
            const py = Number(st.params.get(bt.paramY || '') ?? 0);
            let sum = 0;
            weights = ch.map((c) => {
              const dx = px - (c.position ? c.position[0] : 0);
              const dy = py - (c.position ? c.position[1] : 0);
              const d2 = dx * dx + dy * dy;
              const w = d2 < 1e-5 ? 1e5 : 1 / d2;
              sum += w;
              return w;
            });
            if (sum > 0) weights = weights.map((w) => w / sum);
          }
          const outRot = {}, outPos = {}, outScale = {};
          let maxW = -1, norm = 0;
          for (let i = 0; i < ch.length; i++) {
            const w = weights[i];
            if (w <= 1e-4 || !ch[i].actionId) continue;
            const s = sampleAction(ch[i].actionId, timeSec * (ch[i].speed || 1), st.arm.id);
            accumWeightedSample(outRot, s.rot, w);
            accumWeightedSample(outPos, s.pos, w);
            accumWeightedSample(outScale, s.scale, w);
            if (w > maxW) { maxW = w; norm = s.norm; }
          }
          return { rot: outRot, pos: outPos, scale: outScale, norm };
        }
        return state.actionId ? sampleAction(state.actionId, timeSec, st.arm.id) : { rot: {}, pos: {}, scale: {}, norm: 0 };
      };

      const blendTwoPoses = (a, b, alpha) => {
        const res = { rot: {}, pos: {}, scale: {} };
        const lerpMap = (ma, mb, def) => {
          const out = {};
          const keys = new Set([...Object.keys(ma || {}), ...Object.keys(mb || {})]);
          for (const k of keys) {
            const va = ma[k] || def, vb = mb[k] || def;
            out[k] = [va[0] + (vb[0] - va[0]) * alpha, va[1] + (vb[1] - va[1]) * alpha, va[2] + (vb[2] - va[2]) * alpha];
          }
          return out;
        };
        res.rot = lerpMap(a.rot, b.rot, [0, 0, 0]);
        res.pos = lerpMap(a.pos, b.pos, [0, 0, 0]);
        res.scale = lerpMap(a.scale, b.scale, [1, 1, 1]);
        return res;
      };

      const condMet = (st, c) => {
        if (c.op === 'triggered') return st.triggers.has(c.param) || Boolean(st.params.get(c.param));
        const val = st.params.get(c.param);
        const num = Number(val ?? 0), cmp = Number(c.value ?? 0);
        if (c.op === '>') return num > cmp;
        if (c.op === '<') return num < cmp;
        if (c.op === '>=') return num >= cmp;
        if (c.op === '<=') return num <= cmp;
        if (c.op === '==') return typeof val === 'boolean' || typeof c.value === 'boolean' ? Boolean(val) === Boolean(c.value) : Math.abs(num - cmp) < 1e-4;
        if (c.op === '!=') return typeof val === 'boolean' || typeof c.value === 'boolean' ? Boolean(val) !== Boolean(c.value) : Math.abs(num - cmp) >= 1e-4;
        return false;
      };

      const addRot = (st, slotOrId, rx, ry, rz, w = 1) => {
        const bid = resolveBoneId(st, slotOrId);
        if (!bid || w <= 1e-4) return;
        const c = st.poseRot[bid] || [0, 0, 0];
        st.poseRot[bid] = [c[0] + rx * w, c[1] + ry * w, c[2] + rz * w];
      };

      const stepMecanim = (dt, byId, mob) => {
        if (clipState.playing) clipState.time += dt * clipState.speed;
        for (const st of states.values()) {
          const arm = st.arm;
          const parentObj = (arm.parentId && byId.get(arm.parentId)) || (bpPlayerId && arm.id === bpPlayerId ? byId.get(bpPlayerId) : null);

          // Auto-feed locomotion parameters when declared
          const hostObj = parentObj || (SCENE.objects || []).find((o) => o.parentId === arm.id) || arm;
          const vel = (hostObj && velMap.get(hostObj.id)) || [0, 0, 0];
          let mx = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0) + (mob ? mob.joyX : 0);
          let mz = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0) + (mob ? mob.joyY : 0);
          const inputMag = Math.hypot(mx, mz);
          const speedVal = Math.max(Math.hypot(vel[0], vel[2]), inputMag * (keys.has('shift') ? 6 : 3.5));
          if (arm.animator && arm.animator.autoFeedMovementParams !== false) {
            if (st.paramMeta.has('Speed')) st.params.set('Speed', speedVal);
            if (st.paramMeta.has('MoveX')) st.params.set('MoveX', mx);
            if (st.paramMeta.has('MoveZ')) st.params.set('MoveZ', mz);
            if (st.paramMeta.has('VerticalSpeed')) st.params.set('VerticalSpeed', vel[1]);
            if (st.paramMeta.has('Grounded')) st.params.set('Grounded', (hostObj.position ? hostObj.position[1] <= 0.05 : true));
            if (st.paramMeta.has('Sprinting')) st.params.set('Sprinting', keys.has('shift'));
          }

          const nextRot = {}, nextPos = {}, nextScale = {};

          if (clipState.playing && clipState.id) {
            const s = sampleAction(clipState.id, clipState.time, arm.id);
            Object.assign(nextRot, s.rot);
            Object.assign(nextPos, s.pos);
            Object.assign(nextScale, s.scale);
          }

          if (arm.animator && arm.animator.enabled) {
            for (const lrt of st.layers) {
              const l = lrt.layer;
              const lw = l.weight == null ? 1 : l.weight;
              if (lw <= 1e-4) continue;
              const curState = (l.states || []).find((s) => s.id === lrt.currentStateId) || (l.states && l.states[0]);
              if (!curState) continue;
              lrt.stateTimeSec += dt * (curState.speed || 1);
              let sampled = sampleStatePose(curState, lrt.stateTimeSec, st);
              const transitions = (l.transitions || []).filter((t) => t.fromStateId === '*' || t.fromStateId === curState.id);
              for (const tr of transitions) {
                if (tr.toStateId === curState.id) continue;
                if (tr.hasExitTime && sampled.norm < (tr.exitTime == null ? 0.9 : tr.exitTime)) continue;
                const ok = (tr.conditions || []).every((c) => condMet(st, c));
                if (ok && ((tr.conditions && tr.conditions.length) || tr.hasExitTime)) {
                  lrt.prevStateId = curState.id;
                  lrt.prevStateTimeSec = lrt.stateTimeSec;
                  lrt.currentStateId = tr.toStateId;
                  lrt.stateTimeSec = 0;
                  lrt.blendDurationSec = Math.max(0, tr.durationSec || 0);
                  lrt.blendTimeSec = 0;
                  break;
                }
              }
              if (lrt.prevStateId && lrt.blendDurationSec > 1e-4) {
                lrt.blendTimeSec += dt;
                lrt.prevStateTimeSec += dt;
                if (lrt.blendTimeSec >= lrt.blendDurationSec) {
                  lrt.prevStateId = null;
                } else {
                  const ps = (l.states || []).find((s) => s.id === lrt.prevStateId);
                  if (ps) {
                    const prevSample = sampleStatePose(ps, lrt.prevStateTimeSec, st);
                    sampled = blendTwoPoses(prevSample, sampled, lrt.blendTimeSec / lrt.blendDurationSec);
                  }
                }
              }
              const maskMode = l.mask || 'full_body';
              const customSet = maskMode === 'custom' ? new Set(l.customBoneIds || []) : null;
              const allowedSlots = maskMode !== 'custom' ? (MASK_SLOTS[maskMode] || null) : null;
              const allowBone = (bid) => {
                if (customSet) return customSet.has(bid);
                if (!allowedSlots) return true;
                for (const [slot, mappedBid] of st.slotToBone.entries()) {
                  if (mappedBid === bid && allowedSlots.has(slot)) return true;
                }
                return false;
              };
              for (const [bid, v] of Object.entries(sampled.rot)) {
                if (!allowBone(bid)) continue;
                if (l.blendingMode === 'additive') {
                  const cur = nextRot[bid] || [0, 0, 0];
                  nextRot[bid] = [cur[0] + v[0] * lw, cur[1] + v[1] * lw, cur[2] + v[2] * lw];
                } else {
                  const cur = nextRot[bid] || [0, 0, 0];
                  nextRot[bid] = [cur[0] * (1 - lw) + v[0] * lw, cur[1] * (1 - lw) + v[1] * lw, cur[2] * (1 - lw) + v[2] * lw];
                }
              }
              for (const [bid, v] of Object.entries(sampled.pos)) {
                if (!allowBone(bid)) continue;
                nextPos[bid] = v;
              }
              for (const [bid, v] of Object.entries(sampled.scale)) {
                if (!allowBone(bid)) continue;
                nextScale[bid] = v;
              }
            }
          }

          st.poseRot = Object.assign({}, arm.pose || {}, nextRot);
          st.posePos = Object.assign({}, arm.posePos || {}, nextPos);
          st.poseScale = Object.assign({}, arm.poseScale || {}, nextScale);

          const rig = arm.rigging;
          if (rig && rig.enabled) {
            const bc = rig.bodyControls;
            if (bc && bc.enabled) {
              if (bc.pelvisOffset) {
                const hipBid = resolveBoneId(st, 'hips');
                if (hipBid) {
                  const hp = st.posePos[hipBid] || [0, 0, 0];
                  st.posePos[hipBid] = [hp[0] + bc.pelvisOffset[0], hp[1] + bc.pelvisOffset[1], hp[2] + bc.pelvisOffset[2]];
                }
              }
              if (bc.spineBend) addRot(st, 'spine', bc.spineBend[0], bc.spineBend[1], bc.spineBend[2], 1);
              if (bc.chestBend) addRot(st, 'chest', bc.chestBend[0], bc.chestBend[1], bc.chestBend[2], 1);
              if (bc.headBend) addRot(st, 'head', bc.headBend[0], bc.headBend[1], bc.headBend[2], 1);
            }
            const applyFingers = (side, f) => {
              if (!f) return;
              const ov = st.fingerOverrides[side] || {};
              const eff = Object.assign({}, f, ov);
              if (!eff.enabled) return;
              const p = side === 'left' ? 'left' : 'right';
              const sp = (eff.spread || 0) * 0.28;
              const cThumb = (eff.thumbCurl || 0) * 1.1;
              addRot(st, p + 'ThumbProximal', cThumb * 0.5, 0, -sp, 1);
              addRot(st, p + 'ThumbIntermediate', cThumb * 0.65, 0, 0, 1);
              addRot(st, p + 'ThumbDistal', cThumb * 0.55, 0, 0, 1);
              const fingers = [['Index', eff.indexCurl || 0, -sp], ['Middle', eff.middleCurl || 0, 0], ['Ring', eff.ringCurl || 0, sp * 0.7], ['Pinky', eff.pinkyCurl || 0, sp * 1.3]];
              for (const [fname, curl, spr] of fingers) {
                const rad = curl * 1.35;
                addRot(st, p + fname + 'Proximal', rad * 0.7, 0, spr, 1);
                addRot(st, p + fname + 'Intermediate', rad * 0.85, 0, 0, 1);
                addRot(st, p + fname + 'Distal', rad * 0.65, 0, 0, 1);
              }
            };
            if (rig.fingerRig) {
              applyFingers('left', rig.fingerRig.left);
              applyFingers('right', rig.fingerRig.right);
            }

            const la = st.lookAtOverride || rig.lookAt;
            if (la && la.enabled) {
              const lw = la.weight == null ? 1 : la.weight;
              let tp = la.targetPos || [0, 1.6, 4];
              if (la.targetObjectId) {
                const to = byId.get(la.targetObjectId);
                if (to && to.position) tp = to.position;
              }
              const baseP = (hostObj && hostObj.position) || [0, 0, 0];
              const dx = tp[0] - baseP[0], dy = tp[1] - (baseP[1] + 1.5), dz = tp[2] - baseP[2];
              const baseYaw = (hostObj && hostObj.rotation && hostObj.rotation[1]) || 0;
              const yawT = Math.max(-1.1, Math.min(1.1, Math.atan2(dx, dz) - baseYaw));
              const pitchT = Math.max(-0.7, Math.min(0.7, -Math.atan2(dy, Math.max(0.05, Math.hypot(dx, dz)))));
              addRot(st, 'neck', pitchT * 0.35, yawT * 0.35, 0, lw);
              addRot(st, 'head', pitchT * (la.headWeight || 0.85), yawT * (la.headWeight || 0.85), 0, lw);
            }

            const fg = st.footOverride || rig.footGrounding;
            if (fg && fg.enabled) {
              const baseP = (hostObj && hostObj.position) || [0, 0, 0];
              const fy = sampleTerrainHeightAt(baseP[0], baseP[2]);
              if (fy !== null && hostObj && hostObj.position) {
                hostObj.position[1] = Math.max(hostObj.position[1], fy + (fg.footOffset || 0));
              }
            }

            for (const c of rig.twoBoneIK || []) {
              const ov = st.ikOverrides.get(c.id) || st.ikOverrides.get(c.name) || (c.limbPreset && st.ikOverrides.get(c.limbPreset));
              const en = ov && ov.enabled !== undefined ? ov.enabled : c.enabled;
              const w = (ov && ov.weight !== undefined ? ov.weight : c.weight) ?? 1;
              if (!en || w <= 1e-4) continue;
              const tp = (ov && ov.targetPos) || c.targetPos || [0, 0, 0];
              const rBone = st.boneById.get(c.rootBoneId), mBone = st.boneById.get(c.midBoneId);
              if (rBone && mBone) {
                const l1 = Math.max(0.05, Math.hypot(rBone.tail[0]-rBone.head[0], rBone.tail[1]-rBone.head[1], rBone.tail[2]-rBone.head[2]));
                const l2 = Math.max(0.05, Math.hypot(mBone.tail[0]-mBone.head[0], mBone.tail[1]-mBone.head[1], mBone.tail[2]-mBone.head[2]));
                const bp = (hostObj && hostObj.position) || [0, 0, 0];
                const dx = tp[0] - (bp[0] + rBone.head[0]), dy = tp[1] - (bp[1] + rBone.head[1]), dz = tp[2] - (bp[2] + rBone.head[2]);
                const dist = Math.max(0.01, Math.min(l1 + l2 - 1e-3, Math.hypot(dx, dy, dz)));
                const cosK = Math.max(-1, Math.min(1, (l1 * l1 + l2 * l2 - dist * dist) / (2 * l1 * l2)));
                const bend = Math.PI - Math.acos(cosK);
                addRot(st, c.rootBoneId, Math.atan2(dz, Math.max(1e-3, -dy)) * 0.65 - bend * 0.35, 0, Math.atan2(dx, Math.max(1e-3, Math.hypot(dy, dz))) * 0.5, w);
                addRot(st, c.midBoneId, bend, 0, 0, w);
              }
            }

            const rm = st.rootMotionOverride || rig.rootMotion;
            if (rm && rm.enabled && hostObj && hostObj.position && hostObj.rotation) {
              const hipBid = resolveBoneId(st, rm.rootBoneSlot || 'hips') || (arm.bones && arm.bones[0] && arm.bones[0].id);
              const hp = (hipBid && st.posePos[hipBid]) || [0, 0, 0];
              const hr = (hipBid && st.poseRot[hipBid]) || [0, 0, 0];
              if (!st.prevRootSampled) {
                st.prevRootSampled = true;
                st.prevRootPos = [...hp];
                st.prevRootYaw = hr[1] || 0;
              } else {
                const dx = (hp[0] - st.prevRootPos[0]);
                const dy = (hp[1] - st.prevRootPos[1]);
                const dz = (hp[2] - st.prevRootPos[2]);
                const dyaw = (hr[1] - st.prevRootYaw);
                st.prevRootPos = [...hp];
                st.prevRootYaw = hr[1] || 0;
                const yawH = hostObj.rotation[1] || 0;
                const ch = Math.cos(yawH), sh = Math.sin(yawH);
                if (rm.applyPositionXZ !== false && !rm.bakeIntoPose) {
                  hostObj.position[0] += dx * ch + dz * sh;
                  hostObj.position[2] += -dx * sh + dz * ch;
                }
                if (rm.applyPositionY && !rm.bakeIntoPose) hostObj.position[1] += dy;
                if (rm.applyRotationY !== false && !rm.bakeIntoPose) hostObj.rotation[1] += dyaw;
                if (hipBid && st.posePos[hipBid] && !rm.bakeIntoPose) {
                  st.posePos[hipBid][0] = 0;
                  st.posePos[hipBid][2] = 0;
                }
              }
            }
          }

          // Apply manual script overrides on top
          for (const [bid, v] of Object.entries(st.manualPoseRot)) st.poseRot[bid] = [...v];
          for (const [bid, v] of Object.entries(st.manualPosePos)) st.posePos[bid] = [...v];
          for (const [bid, v] of Object.entries(st.manualPoseScale)) st.poseScale[bid] = [...v];

          st.triggers.clear();
        }
      };

      return {
        states,
        resolveArm,
        resolveBoneId,
        stepMecanim,
        setParam: (q, name, val) => {
          const st = resolveArm(q);
          if (!st) return;
          st.params.set(String(name), val);
        },
        getParam: (q, name) => {
          const st = resolveArm(q);
          return st ? st.params.get(String(name)) : undefined;
        },
        setTrigger: (q, name) => {
          const st = resolveArm(q);
          if (st) st.triggers.add(String(name));
        },
        resetTrigger: (q, name) => {
          const st = resolveArm(q);
          if (st) st.triggers.delete(String(name));
        },
        getState: (q, layerIdx = 0) => {
          const st = resolveArm(q);
          if (!st) return '';
          const l = st.layers[Math.max(0, Math.round(Number(layerIdx) || 0))];
          if (!l) return '';
          const cs = (l.layer.states || []).find((s) => s.id === l.currentStateId);
          return (cs && cs.name) || l.currentStateId || '';
        },
        setBonePose: (q, boneIdOrSlot, patch) => {
          const st = resolveArm(q);
          if (!st) return;
          const bid = resolveBoneId(st, boneIdOrSlot);
          if (!bid) return;
          if (patch.rotation) st.manualPoseRot[bid] = [Number(patch.rotation[0]) || 0, Number(patch.rotation[1]) || 0, Number(patch.rotation[2]) || 0];
          if (patch.position) st.manualPosePos[bid] = [Number(patch.position[0]) || 0, Number(patch.position[1]) || 0, Number(patch.position[2]) || 0];
          if (patch.scale) st.manualPoseScale[bid] = [Number(patch.scale[0]) || 1, Number(patch.scale[1]) || 1, Number(patch.scale[2]) || 1];
        },
        getBonePose: (q, boneIdOrSlot) => {
          const st = resolveArm(q);
          if (!st) return [0, 0, 0];
          const bid = resolveBoneId(st, boneIdOrSlot);
          return (bid && st.poseRot[bid]) || [0, 0, 0];
        },
        setIKTarget: (q, cid, targetPos, weight, enabled) => {
          const st = resolveArm(q);
          if (!st) return;
          const prev = st.ikOverrides.get(cid) || {};
          st.ikOverrides.set(cid, Object.assign({}, prev, targetPos ? { targetPos } : {}, weight !== undefined ? { weight } : {}, enabled !== undefined ? { enabled } : {}));
        },
        setLookAt: (q, cfg) => {
          const st = resolveArm(q);
          if (!st) return;
          st.lookAtOverride = Object.assign({}, (st.arm.rigging && st.arm.rigging.lookAt) || {}, st.lookAtOverride || {}, cfg);
        },
        setFingerPose: (q, side, pose) => {
          const st = resolveArm(q);
          if (!st) return;
          const s = String(side).toLowerCase().startsWith('l') ? 'left' : 'right';
          st.fingerOverrides[s] = Object.assign({}, st.fingerOverrides[s], pose || {});
        },
        setFootGrounding: (q, enabled, weight) => {
          const st = resolveArm(q);
          if (!st) return;
          st.footOverride = Object.assign({}, (st.arm.rigging && st.arm.rigging.footGrounding) || {}, { enabled: Boolean(enabled) }, weight !== undefined ? { weight: Number(weight) } : {});
        },
        setRootMotion: (q, enabled) => {
          const st = resolveArm(q);
          if (!st) return;
          st.rootMotionOverride = Object.assign({}, (st.arm.rigging && st.arm.rigging.rootMotion) || {}, { enabled: Boolean(enabled) });
        },
        playClip: (id, speed = 1, loop = true) => { clipState.id = id; clipState.speed = Number(speed) || 1; clipState.loop = Boolean(loop); clipState.playing = true; clipState.time = 0; },
        stopClip: () => { clipState.playing = false; },
        setFrame: (id, f) => { clipState.id = id; clipState.time = (Number(f) || 0) / fps; },
        getFrame: () => Math.round(clipState.time * fps),
      };
    })();
    window.__PRISM_MECANIM__ = MECANIM;
    const stepMecanim = MECANIM.stepMecanim;

    let lastMobInput = { joyX: 0, joyY: 0, axisX: 0, axisY: 0, axisZ: 0 };
    const collisionQueue = [];
    const triggerQueue = [];
    const activeCollisions = new Set();
    const activeTriggers = new Set();

    function getObjAabb(o) {
      const p = o.position || [0, 0, 0];
      const sc = o.scale || [1, 1, 1];
      let hx = Math.max(0.25, Math.abs(sc[0]) * 0.5);
      let hy = Math.max(0.25, Math.abs(sc[1]) * 0.5);
      let hz = Math.max(0.25, Math.abs(sc[2]) * 0.5);
      if (o.positions && o.positions.length) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
        const step = Math.max(1, Math.floor(o.positions.length / 64));
        for (let i = 0; i < o.positions.length; i += step) {
          const v = o.positions[i];
          if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
          if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
          if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
        }
        if (Number.isFinite(minX)) {
          hx = Math.max(0.15, (maxX - minX) * Math.abs(sc[0]) * 0.5);
          hy = Math.max(0.15, (maxY - minY) * Math.abs(sc[1]) * 0.5);
          hz = Math.max(0.15, (maxZ - minZ) * Math.abs(sc[2]) * 0.5);
        }
      }
      return {
        minX: p[0] - hx, maxX: p[0] + hx,
        minY: p[1] - hy, maxY: p[1] + hy,
        minZ: p[2] - hz, maxZ: p[2] + hz,
        hx, hy, hz,
      };
    }

    function aabbOverlap(a, b) {
      return a.minX <= b.maxX && a.maxX >= b.minX &&
             a.minY <= b.maxY && a.maxY >= b.minY &&
             a.minZ <= b.maxZ && a.maxZ >= b.minZ;
    }

    function isObjTrigger(o) {
      return Boolean(o && o.physics && Array.isArray(o.physics.colliders) && o.physics.colliders.some((c) => c && c.isTrigger));
    }

    function raycastObjects(origin, direction, maxDistance, excludeId) {
      const ox = Number(origin && origin[0]) || 0, oy = Number(origin && origin[1]) || 0, oz = Number(origin && origin[2]) || 0;
      let dx = Number(direction && direction[0]) || 0, dy = Number(direction && direction[1]) || 0, dz = Number(direction && direction[2]) || -1;
      const dl = Math.hypot(dx, dy, dz) || 1;
      dx /= dl; dy /= dl; dz /= dl;
      const maxD = Number(maxDistance) > 0 ? Number(maxDistance) : 100;
      let best = null;
      for (const o of SCENE.objects) {
        if (!o || o.visible === false || o.id === excludeId || o.terrain) continue;
        const b = getObjAabb(o);
        let tmin = -Infinity, tmax = Infinity;
        let hitN = [0, 1, 0];
        const axes = [
          [ox, dx, b.minX, b.maxX, [-1, 0, 0], [1, 0, 0]],
          [oy, dy, b.minY, b.maxY, [0, -1, 0], [0, 1, 0]],
          [oz, dz, b.minZ, b.maxZ, [0, 0, -1], [0, 0, 1]],
        ];
        let miss = false;
        for (const [ro, rd, lo, hi, nLo, nHi] of axes) {
          if (Math.abs(rd) < 1e-8) {
            if (ro < lo || ro > hi) { miss = true; break; }
          } else {
            let t1 = (lo - ro) / rd;
            let t2 = (hi - ro) / rd;
            let n = nLo;
            if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; n = nHi; }
            if (t1 > tmin) { tmin = t1; hitN = n; }
            tmax = Math.min(tmax, t2);
            if (tmin > tmax) { miss = true; break; }
          }
        }
        if (miss || tmin < 0 || tmin > maxD) continue;
        if (!best || tmin < best.distance) {
          best = {
            bodyId: o.id,
            distance: tmin,
            point: [ox + dx * tmin, oy + dy * tmin, oz + dz * tmin],
            normal: hitN,
          };
        }
      }
      return best;
    }

    function stepRuntime(dt) {
      const g = SCENE.physics && SCENE.physics.enabled ? (SCENE.physics.gravity || 9.81) : 0;
      const byId = new Map(SCENE.objects.map((o) => [o.id, o]));
      const mob = stepMobileControls(dt);
      lastMobInput = { joyX: mob.joyX || 0, joyY: mob.joyY || 0, axisX: mob.axisX || 0, axisY: mob.axisY || 0, axisZ: mob.axisZ || 0 };
      let suspendGravId = null;

      if (mob.active) {
        const tgtId = mob.targetObjectId || bpPlayerId;
        const pObj = tgtId ? byId.get(tgtId) : null;
        if (pObj) {
          const pSpeed = 5.5 * Math.max(0.2, mob.speedScale);
          const vIn = Math.max(-1, Math.min(1, mob.vertical + mob.axisY));
          if (SCENE.engineMode === '2d') {
            const dx2 = Math.max(-1, Math.min(1, mob.joyX + mob.axisX)) * pSpeed * dt;
            const dy2 = Math.max(-1, Math.min(1, mob.joyY + vIn)) * pSpeed * dt;
            pObj.position[0] += dx2;
            pObj.position[1] += dy2;
            if (Math.abs(dy2) > 1e-4) {
              suspendGravId = pObj.id;
              const pv = velMap.get(pObj.id);
              if (pv) pv[1] = 0;
            }
          } else {
            const sy = Math.sin(yaw), cy = Math.cos(yaw);
            const fwdX = -sy, fwdZ = -cy, rgtX = cy, rgtZ = -sy;
            let mx = fwdX * mob.joyY + rgtX * mob.joyX;
            let mz = fwdZ * mob.joyY + rgtZ * mob.joyX;
            const jLen = Math.hypot(mx, mz);
            if (jLen > 1) { mx /= jLen; mz /= jLen; }
            if (Math.abs(mob.axisX) > 1e-4 || Math.abs(mob.axisZ) > 1e-4) {
              if (mob.axisSpace === 'camera') {
                mx += rgtX * mob.axisX + fwdX * mob.axisZ;
                mz += rgtZ * mob.axisX + fwdZ * mob.axisZ;
              } else {
                mx += mob.axisX;
                mz += mob.axisZ;
              }
            }
            const cLen = Math.hypot(mx, mz);
            if (cLen > 1) { mx /= cLen; mz /= cLen; }
            pObj.position[0] += mx * pSpeed * dt;
            pObj.position[2] += mz * pSpeed * dt;
            if (Math.abs(vIn) > 1e-4) {
              pObj.position[1] += vIn * pSpeed * dt;
              suspendGravId = pObj.id;
              const pv = velMap.get(pObj.id);
              if (pv) pv[1] = 0;
            } else if (mob.jumpRequested) {
              const pv = velMap.get(pObj.id) || [0, 0, 0];
              pv[1] = Math.max(pv[1], 6.5);
              velMap.set(pObj.id, pv);
            }
            if (mob.rotateToMovement && (Math.abs(mx) > 1e-4 || Math.abs(mz) > 1e-4)) {
              pObj.rotation[1] = Math.atan2(mx, mz);
            }
          }
        }
      }

      stepBlueprints(dt, byId);
      stepMecanim(dt, byId, mob);
      renderUiOverlay();
      started = true;

      // Physics & Gravity + Terrain Height Collision
      const collidable = [];
      for (const o of SCENE.objects) {
        if (o.physics && o.physics.enabled && !o.physics.isStatic && !o.terrain) {
          const v = velMap.get(o.id) || [0, 0, 0];
          if (o.physics.gravity !== false && suspendGravId !== o.id) v[1] -= g * dt;
          o.position[0] += v[0] * dt;
          o.position[1] += v[1] * dt;
          o.position[2] += v[2] * dt;
          const floorY = sampleTerrainHeightAt(o.position[0], o.position[2]);
          if (floorY !== null && o.position[1] <= floorY) {
            o.position[1] = floorY;
            if (v[1] < 0) v[1] = 0;
          }
          v[0] *= Math.max(0, 1 - 2.5 * dt);
          v[2] *= Math.max(0, 1 - 2.5 * dt);
          velMap.set(o.id, v);
        }
        if (o.visible !== false && !o.terrain && o.physics && o.physics.enabled) {
          collidable.push({ o, box: getObjAabb(o), trig: isObjTrigger(o) });
        }

        // AI Agent FSM
        if (o.aiAgent && o.aiAgent.enabled && o.aiAgent.state !== 'idle') {
          const ai = o.aiAgent;
          const targetObj = ai.targetObjectId ? byId.get(ai.targetObjectId) : null;
          let goal = null;
          let invert = false;
          if (targetObj && (ai.state === 'chase' || ai.state === 'patrol')) {
            const dist = Math.hypot(targetObj.position[0] - o.position[0], targetObj.position[2] - o.position[2]);
            if (dist <= ai.detectionRadius) {
              ai.state = dist <= ai.attackRadius ? 'attack' : 'chase';
            }
          }
          if (ai.state === 'chase' && targetObj) goal = targetObj.position;
          else if (ai.state === 'flee' && targetObj) { goal = targetObj.position; invert = true; }
          else if (ai.state === 'patrol' && ai.waypoints && ai.waypoints.length) {
            const idx = aiWayIdx.get(o.id) || 0;
            goal = ai.waypoints[idx % ai.waypoints.length];
            if (Math.hypot(goal[0] - o.position[0], goal[2] - o.position[2]) < 0.5) {
              aiWayIdx.set(o.id, (idx + 1) % ai.waypoints.length);
            }
          }
          if (goal) {
            const dx = (goal[0] - o.position[0]) * (invert ? -1 : 1);
            const dz = (goal[2] - o.position[2]) * (invert ? -1 : 1);
            const len = Math.hypot(dx, dz) || 1;
            const speed = Number(ai.speed) || 3;
            if (invert || len > (ai.stoppingDistance || 0.5)) {
              o.position[0] += (dx / len) * speed * dt;
              o.position[2] += (dz / len) * speed * dt;
              o.rotation[1] = Math.atan2(dx, dz);
            }
          }
        }
      }

      // Pairwise AABB collision & trigger events for scripts
      const nextCols = new Set();
      const nextTrigs = new Set();
      for (let i = 0; i < collidable.length; i++) {
        for (let j = i + 1; j < collidable.length; j++) {
          const A = collidable[i], B = collidable[j];
          if (A.o.physics.isStatic && B.o.physics.isStatic) continue;
          if (!aabbOverlap(A.box, B.box)) continue;
          const pairKey = A.o.id < B.o.id ? A.o.id + '|' + B.o.id : B.o.id + '|' + A.o.id;
          if (A.trig || B.trig) {
            nextTrigs.add(pairKey);
            const evType = activeTriggers.has(pairKey) ? 'stay' : 'enter';
            if (triggerQueue.length < 64) triggerQueue.push({ aId: A.o.id, bId: B.o.id, type: evType });
          } else {
            nextCols.add(pairKey);
            const va = velMap.get(A.o.id) || [0, 0, 0];
            const vb = velMap.get(B.o.id) || [0, 0, 0];
            const imp = Math.hypot(va[0] - vb[0], va[1] - vb[1], va[2] - vb[2]);
            if (!activeCollisions.has(pairKey) && collisionQueue.length < 64) {
              collisionQueue.push({ aId: A.o.id, bId: B.o.id, impulse: imp });
            }
          }
        }
      }
      for (const key of activeTriggers) {
        if (!nextTrigs.has(key)) {
          const [aId, bId] = key.split('|');
          if (triggerQueue.length < 64) triggerQueue.push({ aId, bId, type: 'exit' });
        }
      }
      activeCollisions.clear(); for (const k of nextCols) activeCollisions.add(k);
      activeTriggers.clear(); for (const k of nextTrigs) activeTriggers.add(k);
    }

    function draw(now) {
      const rawMs = Math.max(1, now - lastTime);
      const dt = Math.min(0.05, Math.max(0.001, rawMs / 1000));
      lastTime = now;
      emaFrameMs = emaFrameMs * 0.9 + rawMs * 0.1;
      if (now - lastDynAdjustAt > 900) {
        let nextDyn = dynResScale;
        if (emaFrameMs > 28 && dynResScale > 0.65) nextDyn = Math.max(0.65, dynResScale - 0.1);
        else if (emaFrameMs < 15 && dynResScale < 1.0) nextDyn = Math.min(1.0, dynResScale + 0.08);
        if (Math.abs(nextDyn - dynResScale) > 0.03) {
          dynResScale = nextDyn;
          resize();
        }
        lastDynAdjustAt = now;
      }
      stepRuntime(dt);

      const speed = 3;
      if (keys.has('w')) panY += speed;
      if (keys.has('s')) panY -= speed;
      if (keys.has('a')) panX += speed;
      if (keys.has('d')) panX -= speed;

      const r = canvas.getBoundingClientRect();
      const w = r.width, h = r.height;
      const shakeK = bpShakeTime > 0 && bpShakeDur > 0 ? (bpShakeTime / bpShakeDur) * bpShakeInt * 18 : 0;
      const sx = shakeK ? (Math.sin(now * 0.057) + Math.random() - 0.5) * shakeK : 0;
      const sy = shakeK ? (Math.cos(now * 0.063) + Math.random() - 0.5) * shakeK : 0;
      ctx.save();
      if (shakeK) ctx.translate(sx, sy);
      let wDay = 1;
      let wLight = 1;
      if (WCFG && SCENE.engineMode !== '2d') {
        if (WCFG.dayNightEnabled && WCFG.cycleSpeed > 0) wHour = (wHour + (dt * WCFG.cycleSpeed) / 12) % 24;
        const sunElev = Math.sin(((wHour - 6) / 24) * Math.PI * 2);
        wDay = Math.max(0, Math.min(1, (sunElev + 0.14) / 0.38));
        if (WCFG.autoWeather) {
          wTimer -= dt;
          if (wTimer <= 0) {
            const choices = WKEYS.filter((k) => k !== wType && (k !== 'aurora' || wDay < 0.4));
            wType = choices[Math.floor(Math.random() * choices.length)];
            wTimer = nextWeatherTimer();
          }
        }
        const wt = WPRESETS[wType] || WPRESETS.clear;
        const wk = 1 - Math.exp(-dt * 0.45 * (WCFG.transitionSpeed || 1));
        for (const key of ['rain', 'snow', 'fog', 'cloud', 'dark', 'wind', 'light', 'bolt', 'dust', 'aurora']) wCur[key] += (wt[key] - wCur[key]) * wk;
        if (WCFG.lightningEnabled && wCur.bolt > 0.22) {
          wBoltTimer -= dt;
          if (wBoltTimer <= 0) { wFlash = 1; wBoltTimer = 3 + Math.random() * 6; }
        }
        if (wFlash > 0) wFlash = Math.max(0, wFlash - dt * 4.2);
        const nf = Math.pow(Math.max(0, 1 - (WCFG.nightDarkness || 0.94)), 2.2);
        wLight = (0.025 + nf * 0.18 + wDay * 0.97 * wCur.light) + wFlash * 0.75;
      }

      const grad = ctx.createLinearGradient(0, 0, 0, h);
      if (WCFG && SCENE.engineMode !== '2d') {
        const tr = Math.round(1 + wDay * 36 + wCur.dust * wDay * 55);
        const tg = Math.round(2 + wDay * 92 + wCur.dust * wDay * 35);
        const tb = Math.round(6 + wDay * 164 - wCur.dust * wDay * 65);
        const br = Math.round(3 + wDay * 150 + wCur.dust * wDay * 48);
        const bg = Math.round(6 + wDay * 184 + wCur.dust * wDay * 24);
        const bb = Math.round(14 + wDay * 212 - wCur.dust * wDay * 90);
        grad.addColorStop(0, 'rgb(' + tr + ',' + tg + ',' + tb + ')');
        grad.addColorStop(1, 'rgb(' + br + ',' + bg + ',' + bb + ')');
      } else {
        grad.addColorStop(0, SCENE.environment.colorA || '#1a2232');
        grad.addColorStop(1, SCENE.environment.colorB || '#0b0f17');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(-30, -30, w + 60, h + 60);

      if (skyboxImg && skyboxImg.width > 0 && SCENE.environment.skybox) {
        const sb = SCENE.environment.skybox;
        const rotRad = ((sb.rotation || 0) * Math.PI) / 180;
        const uOffset = (((yaw + rotRad) / (Math.PI * 2)) % 1 + 1) % 1;
        const drawW = Math.max(w * 2, (skyboxImg.width / Math.max(1, skyboxImg.height)) * h * 1.15);
        const drawH = Math.max(h * 1.5, h + Math.abs(pitch) * h * 0.45);
        const shiftX = -uOffset * drawW;
        const pitchNorm = Math.max(-1, Math.min(1, pitch / 1.45));
        const shiftY = -((drawH - h) * 0.5) + pitchNorm * ((drawH - h) * 0.42);
        const prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = 1;
        const prevFilter = ctx.filter;
        const bright = Math.max(0.02, Math.min(2.5, (sb.intensity == null ? 1 : sb.intensity) * wLight));
        const blurPx = Math.max(0, (sb.blur || 0) * 10);
        if (typeof ctx.filter === 'string') {
          ctx.filter = blurPx > 0.1
            ? 'brightness(' + bright.toFixed(2) + ') blur(' + blurPx.toFixed(1) + 'px)'
            : 'brightness(' + bright.toFixed(2) + ')';
        }
        ctx.drawImage(skyboxImg, shiftX, shiftY, drawW, drawH);
        ctx.drawImage(skyboxImg, shiftX + drawW, shiftY, drawW, drawH);
        if (shiftX > 0) ctx.drawImage(skyboxImg, shiftX - drawW, shiftY, drawW, drawH);
        if (typeof ctx.filter === 'string') ctx.filter = prevFilter || 'none';
        ctx.globalAlpha = prevAlpha;
      }

      if (WCFG && SCENE.engineMode !== '2d') {
        if (WCFG.starsEnabled && wDay < 0.65) {
          const sa = (1 - wDay / 0.65) * Math.max(0.05, 1 - wCur.cloud * 0.85);
          for (const st of wStars) {
            const tw = 0.65 + 0.35 * Math.sin(now * 0.002 + st.p);
            ctx.fillStyle = 'rgba(225,236,255,' + (sa * tw).toFixed(2) + ')';
            ctx.fillRect(st.u * w, st.v * h, st.r, st.r);
          }
        }
        if (wCur.aurora > 0.05 && wDay < 0.6) {
          const aa = wCur.aurora * (1 - wDay / 0.6) * 0.38;
          const ag = ctx.createLinearGradient(0, h * 0.04, 0, h * 0.42);
          ag.addColorStop(0, 'rgba(30,235,140,' + aa.toFixed(2) + ')');
          ag.addColorStop(1, 'rgba(85,105,245,0)');
          ctx.fillStyle = ag;
          ctx.fillRect(-30, 0, w + 60, h * 0.45);
        }
        if (wDay < 0.95) {
          ctx.fillStyle = 'rgba(2,4,10,' + ((1 - wDay) * (WCFG.nightDarkness || 0.94) * 0.88).toFixed(2) + ')';
          ctx.fillRect(-30, -30, w + 60, h + 60);
        }
        if (wFlash > 0.05) {
          ctx.fillStyle = 'rgba(210,230,255,' + (wFlash * 0.45).toFixed(2) + ')';
          ctx.fillRect(-30, -30, w + 60, h + 60);
        }
      }

      if (SCENE.environment.gridVisible) {
        ctx.strokeStyle = 'rgba(255,255,255,0.09)';
        ctx.lineWidth = 1;
        for (let i = -8; i <= 8; i++) {
          const a = project(SCENE.engineMode === '2d' ? [i, -8, 0] : [i, 0, -8], w, h);
          const b = project(SCENE.engineMode === '2d' ? [i, 8, 0] : [i, 0, 8], w, h);
          if (a && b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
          const c = project(SCENE.engineMode === '2d' ? [-8, i, 0] : [-8, 0, i], w, h);
          const d = project(SCENE.engineMode === '2d' ? [8, i, 0] : [8, 0, i], w, h);
          if (c && d) { ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.stroke(); }
        }
      }

      const env = SCENE.environment || {};
      const pp = SCENE.postProcessing || {};
      const expBoost = Math.max(0.4, Math.min(2.2, (env.exposure || 1.05) * (pp.exposureBoost || 1) / 1.05));
      const giHemiRgb = parseRgb(env.ambientColor || '#9ec5ff');
      const fogEnabled = Boolean(env.fogEnabled || (WCFG && wCur.fog > 0.12));
      const fogRgb = env.fogEnabled ? parseRgb(env.fogColor || '#9eb4cc') : (WCFG ? [Math.round(6 + wDay * 140), Math.round(10 + wDay * 146), Math.round(18 + wDay * 160)] : null);
      const fogNear = env.fogEnabled ? (env.fogNear || 18) : 14;
      const fogFar = env.fogEnabled ? Math.max(fogNear + 10, env.fogFar || 160) : 120;
      const maxDrawDist = isMobileDevice() ? 140 : 240;

      // Ground contact shadows for non-terrain 3D objects
      if (SCENE.engineMode !== '2d' && env.shadowsEnabled !== false) {
        for (const o of SCENE.objects) {
          if (o.visible === false || o.terrain) continue;
          const distCam = Math.hypot(o.position[0], o.position[1], o.position[2]);
          if (distCam > maxDrawDist * 0.7) continue;
          const fy = sampleTerrainHeightAt(o.position[0], o.position[2]);
          const groundY = fy !== null ? fy + 0.02 : 0.01;
          const alt = Math.max(0, o.position[1] - groundY);
          if (alt > 9) continue;
          const shCenter = project([o.position[0], groundY, o.position[2]], w, h);
          const shEdge = project([o.position[0] + Math.max(0.45, Math.abs(o.scale[0] || 1) * 0.75), groundY, o.position[2]], w, h);
          if (shCenter && shEdge) {
            const rx = Math.max(4, Math.min(90, Math.abs(shEdge[0] - shCenter[0])));
            const alpha = Math.max(0.06, 0.34 * (1 - alt / 9));
            ctx.fillStyle = 'rgba(4,8,16,' + alpha.toFixed(2) + ')';
            ctx.beginPath();
            ctx.ellipse(shCenter[0], shCenter[1], rx, rx * 0.48, 0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Water 3D volumes (multi-wave mesh + sky glint + crest foam)
      const timeSec = now * 0.001;
      const waterList = (SCENE.waterVolumes || []);
      const tris = [];
      for (const wv of waterList) {
        if (SCENE.engineMode === '2d' || wv.enabled === false) continue;
        const c = wv.center || [0, -0.4, 0];
        const seg = isMobileDevice() ? 8 : 14;
        const hw = (wv.width || 80) * 0.5, hd = (wv.depth || 80) * 0.5;
        const grid = [];
        for (let gz = 0; gz <= seg; gz++) {
          const row = [];
          for (let gx = 0; gx <= seg; gx++) {
            const wx = c[0] - hw + (gx / seg) * hw * 2;
            const wz = c[2] - hd + (gz / seg) * hd * 2;
            const wy = c[1] + Math.sin(wx * 0.38 + timeSec * 1.4) * 0.18 + Math.cos(wz * 0.44 - timeSec * 1.1) * 0.12;
            row.push([wx, wy, wz, project([wx, wy, wz], w, h)]);
          }
          grid.push(row);
        }
        for (let gz = 0; gz < seg; gz++) {
          for (let gx = 0; gx < seg; gx++) {
            const p0 = grid[gz][gx], p1 = grid[gz][gx + 1], p2 = grid[gz + 1][gx + 1], p3 = grid[gz + 1][gx];
            if (!p0[3] || !p1[3] || !p2[3] || !p3[3]) continue;
            const crest = Math.max(0, Math.min(1, (p0[1] - c[1] + 0.18) * 2.2));
            const depthZ = (p0[3][2] + p1[3][2] + p2[3][2] + p3[3][2]) * 0.25;
            const fogAmt = fogEnabled ? Math.max(0, Math.min(0.85, (depthZ - fogNear) / Math.max(1, fogFar - fogNear))) : 0;
            const fill = pbrShade(
              crest > 0.72 ? (wv.foamColor || '#dff4ff') : (crest > 0.4 ? (wv.shallowColor || '#1ca3b8') : (wv.deepColor || '#0b2545')),
              { roughness: 0.14, metallic: 0.15, emissive: '#000000', emissiveIntensity: 0 },
              0.65 + crest * 0.25, 0.92, 0.65 + crest * 0.35, fogRgb, fogAmt, giHemiRgb, wLight, expBoost
            );
            tris.push({ proj: [p0[3], p1[3], p2[3], p3[3]], z: depthZ, fill, stroke: false });
          }
        }
      }

      // LOD + Distance Culling + PBR shaded scene geometry
      for (const o of SCENE.objects) {
        if (o.visible === false) continue;
        const pos = o.positions || [];
        const objDist = Math.hypot(o.position[0], o.position[1], o.position[2]);
        if (!o.terrain && objDist > maxDrawDist) continue;
        const world = [];
        for (let i = 0; i < pos.length; i++) {
          const s = [pos[i][0] * o.scale[0], pos[i][1] * o.scale[1], pos[i][2] * o.scale[2]];
          const rot = rotXYZ(s, o.rotation);
          world.push([rot[0] + o.position[0], rot[1] + o.position[1], rot[2] + o.position[2]]);
        }
        const faces = o.faces || [];
        const lodStep = !o.terrain && faces.length > 160 && objDist > 36 ? (objDist > 75 ? 3 : 2) : 1;
        for (let fi = 0; fi < faces.length; fi += lodStep) {
          const f = faces[fi];
          if (f.length < 3) continue;
          const pts = f.map((idx) => world[idx]).filter(Boolean);
          if (pts.length < 3) continue;
          const proj = pts.map((pt) => project(pt, w, h));
          if (proj.some((p) => !p)) continue;
          const z = proj.reduce((a, b) => a + b[2], 0) / proj.length;
          const ux = pts[1][0] - pts[0][0], uy = pts[1][1] - pts[0][1], uz = pts[1][2] - pts[0][2];
          const vx = pts[2][0] - pts[0][0], vy = pts[2][1] - pts[0][1], vz = pts[2][2] - pts[0][2];
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const nl = Math.hypot(nx, ny, nz) || 1;
          const nnx = nx / nl, nny = ny / nl, nnz = nz / nl;
          const ndl = nnx * 0.42 + nny * 0.78 + nnz * 0.46;
          const specDot = nnx * 0.28 + nny * 0.85 + nnz * 0.44;
          const fogAmt = fogEnabled ? Math.max(0, Math.min(0.88, (z - fogNear) / Math.max(1, fogFar - fogNear))) : 0;
          const fill = pbrShade(o.color, o.pbr || null, ndl, nny, specDot, fogRgb, fogAmt, giHemiRgb, wLight, expBoost);
          tris.push({ proj, z, fill, stroke: !o.terrain && lodStep === 1 });
        }
      }
      tris.sort((a, b) => SCENE.engineMode === '2d' ? a.z - b.z : b.z - a.z);
      for (const t of tris) {
        ctx.beginPath();
        ctx.moveTo(t.proj[0][0], t.proj[0][1]);
        for (let i = 1; i < t.proj.length; i++) ctx.lineTo(t.proj[i][0], t.proj[i][1]);
        ctx.closePath();
        ctx.fillStyle = t.fill;
        ctx.fill();
        if (t.stroke) {
          ctx.strokeStyle = 'rgba(0,0,0,0.14)';
          ctx.lineWidth = 0.6;
          ctx.stroke();
        }
      }

      // Post-processing subtle bloom & vignette pass
      if (pp.bloomEnabled) {
        const bAlpha = Math.min(0.18, (pp.bloomStrength || 0.22) * 0.28);
        const bg = ctx.createRadialGradient(w * 0.5, h * 0.35, h * 0.1, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
        bg.addColorStop(0, 'rgba(255,246,225,' + bAlpha.toFixed(3) + ')');
        bg.addColorStop(1, 'rgba(255,246,225,0)');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
      }
      if ((pp.vignetteStrength || 0) > 0.02) {
        const va = Math.min(0.55, pp.vignetteStrength * 0.5);
        const vg = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.32, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(1, 'rgba(4,7,14,' + va.toFixed(3) + ')');
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, w, h);
      }

      if (WCFG && SCENE.engineMode !== '2d') {
        if (wCur.fog > 0.12) {
          const fr = Math.round(6 + wDay * 140 + wCur.dust * wDay * 50);
          const fg = Math.round(10 + wDay * 146 + wCur.dust * wDay * 10);
          const fb = Math.round(18 + wDay * 160 - wCur.dust * wDay * 85);
          ctx.fillStyle = 'rgba(' + fr + ',' + fg + ',' + fb + ',' + Math.min(0.55, wCur.fog * 0.42).toFixed(2) + ')';
          ctx.fillRect(-30, -30, w + 60, h + 60);
        }
        if (WCFG.particlesEnabled && wCur.rain > 0.04) {
          const count = Math.floor(wDrops.length * Math.min(1, wCur.rain));
          const slant = (WCFG.windStrength || 0.85) * wCur.wind * 7;
          ctx.strokeStyle = 'rgba(195,218,245,' + Math.min(0.65, (0.2 + wCur.rain * 0.4) * (0.35 + wDay * 0.65)).toFixed(2) + ')';
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let i = 0; i < count; i++) {
            const d = wDrops[i];
            d.y = (d.y + dt * (1.1 + wCur.rain * 0.9) * d.s) % 1;
            d.x = (d.x + dt * (slant * 0.025) * d.s + 1) % 1;
            const x = d.x * w, y = d.y * h;
            ctx.moveTo(x, y);
            ctx.lineTo(x - slant, y + 14 + wCur.rain * 10);
          }
          ctx.stroke();
        }
        if (WCFG.particlesEnabled && wCur.snow > 0.04) {
          const count = Math.floor(wFlakes.length * Math.min(1, wCur.snow));
          const bright = Math.round(40 + wDay * 210);
          ctx.fillStyle = 'rgba(' + bright + ',' + (bright + 4) + ',' + Math.min(255, bright + 10) + ',' + Math.min(0.85, wCur.snow * 0.8).toFixed(2) + ')';
          for (let i = 0; i < count; i++) {
            const f = wFlakes[i];
            f.y = (f.y + dt * (0.09 + wCur.snow * 0.14 + (f.r * 0.025))) % 1;
            f.x = (f.x + dt * (0.03 * wCur.wind * (WCFG.windStrength || 0.85) + Math.sin(now * 0.001 + f.p) * 0.015) + 1) % 1;
            ctx.beginPath();
            ctx.arc(f.x * w, f.y * h, f.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        if (WCFG.particlesEnabled && wCur.dust > 0.06) {
          const count = Math.floor(wDust.length * Math.min(1, wCur.dust));
          const rD = Math.round(48 + wDay * 165);
          const gD = Math.round(35 + wDay * 125);
          const bD = Math.round(22 + wDay * 75);
          ctx.fillStyle = 'rgba(' + rD + ',' + gD + ',' + bD + ',' + Math.min(0.65, wCur.dust * 0.55).toFixed(2) + ')';
          for (let i = 0; i < count; i++) {
            const g = wDust[i];
            g.x = (g.x + dt * (0.35 + wCur.wind * 0.25) * g.s) % 1;
            g.y = (g.y + dt * 0.05 * Math.sin(now * 0.003 + g.s * 6) + 1) % 1;
            ctx.fillRect(g.x * w, g.y * h, g.r * 1.4, g.r);
          }
        }
      }

      // Render standalone armatures if they have no visible parent/child mesh
      for (const st of MECANIM.states.values()) {
        const arm = st.arm;
        const hasMesh = (SCENE.objects || []).some((o) => o.visible !== false && o.kind === 'mesh' && (o.id === arm.parentId || o.parentId === arm.id));
        if (hasMesh) continue;
        const host = (arm.parentId && SCENE.objects.find((o) => o.id === arm.parentId)) || arm;
        const bx = host.position[0] || 0, by = host.position[1] || 0, bz = host.position[2] || 0;
        const bry = (host.rotation && host.rotation[1]) || 0;
        const cb = Math.cos(bry), sb = Math.sin(bry);
        ctx.strokeStyle = 'rgba(139,124,255,0.85)';
        ctx.fillStyle = 'rgba(53,214,200,0.9)';
        ctx.lineWidth = 2;
        for (const b of arm.bones || []) {
          const r = st.poseRot[b.id] || [0, 0, 0];
          const pOff = st.posePos[b.id] || [0, 0, 0];
          const hLocal = [b.head[0] + pOff[0], b.head[1] + pOff[1], b.head[2] + pOff[2]];
          const dLocal = rotXYZ([b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]], r);
          const tLocal = [hLocal[0] + dLocal[0], hLocal[1] + dLocal[1], hLocal[2] + dLocal[2]];
          const hw = [bx + hLocal[0] * cb + hLocal[2] * sb, by + hLocal[1], bz - hLocal[0] * sb + hLocal[2] * cb];
          const tw = [bx + tLocal[0] * cb + tLocal[2] * sb, by + tLocal[1], bz - tLocal[0] * sb + tLocal[2] * cb];
          const pa = project(hw, w, h), pb = project(tw, w, h);
          if (pa && pb) {
            ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
            ctx.beginPath(); ctx.arc(pa[0], pa[1], 3, 0, Math.PI * 2); ctx.fill();
          }
        }
      }

      if (!SCENE.objects.length && !(SCENE.armatures && SCENE.armatures.length)) {
        ctx.fillStyle = 'rgba(203,213,225,0.65)';
        ctx.font = '13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Cena vazia exportada da PRISM ENGINE', w / 2, h / 2);
      }
      ctx.restore();
      requestAnimationFrame(draw);
    }
    window.__PRISM_EXPORT_KEYS__ = keys;
    window.__PRISM_EXPORT_SCENE__ = SCENE;
    window.__PRISM_RT__ = {
      velMap,
      collisionQueue,
      triggerQueue,
      shake: (intensity, duration) => {
        const dur = Math.max(0.05, Math.min(10, Number(duration) || 0.25));
        const inten = Math.max(0, Math.min(5, Number(intensity) || 0.25));
        bpShakeInt = Math.max(bpShakeInt, inten);
        bpShakeDur = dur;
        bpShakeTime = Math.max(bpShakeTime, dur);
      },
      getTerrainHeight: (x, z) => {
        const h = sampleTerrainHeightAt(Number(x) || 0, Number(z) || 0);
        return h === null ? 0 : h;
      },
      getMobileInput: () => lastMobInput,
      getObjAabb,
      aabbOverlap,
      isObjTrigger,
      raycast: raycastObjects,
      controlParticles: (id, opts) => {
        const list = SCENE.particles || [];
        const pt = list.find((p) => p.id === id || p.name === id);
        if (!pt || !opts || typeof opts !== 'object') return;
        if (typeof opts.active === 'boolean') pt.active = opts.active;
        if (typeof opts.rate === 'number') pt.rate = Math.max(0, opts.rate);
        if (typeof opts.color === 'string') pt.color = opts.color;
        if (typeof opts.burstCount === 'number') pt.burstCount = (pt.burstCount || 0) + Math.max(1, Math.round(opts.burstCount));
      },
    };
    requestAnimationFrame(draw);
  </script>
  <script type="module">
    (() => {
      const SCENE = window.__PRISM_EXPORT_SCENE__;
      const keys = window.__PRISM_EXPORT_KEYS__ || new Set();
      const scripts = (SCENE && SCENE.prismScripts) || [];
      if (!scripts.length) return;

      const showErrBanner = (msg) => {
        console.error('[PRISM Script Export]', msg);
        let el = document.getElementById('prism-ps-err');
        if (!el) {
          el = document.createElement('div');
          el.id = 'prism-ps-err';
          el.style.cssText = 'position:fixed;left:10px;right:10px;bottom:10px;z-index:99999;background:rgba(127,29,29,0.92);color:#fecaca;border:1px solid rgba(248,113,113,0.5);border-radius:8px;padding:8px 12px;font:12px/1.4 monospace;max-height:120px;overflow:auto;pointer-events:auto;';
          document.body.appendChild(el);
        }
        el.textContent = '[PRISM Script] ' + msg;
      };

      try {
        ${buildStandalonePrismScriptVmSource()}

        const inputMap = Array.isArray(SCENE.inputMap) ? SCENE.inputMap : [];
        const mouseButtons = new Set();
        let mouseDx = 0, mouseDy = 0;
        const pendingDown = [], pendingUp = [];
        const prevActions = new Set();
        const customHandlers = new Map(), customQueue = [];
        const srvHandlers = new Map(), cliHandlers = new Map();
        const toServer = [], toClient = [];
        const rt = window.__PRISM_RT__ || {};
        const velMap = rt.velMap || new Map();
        const collisionQueue = rt.collisionQueue || [];
        const triggerQueue = rt.triggerQueue || [];

        // Real Web Audio API clip playback for exported HTML5 builds
        let audioCtx = null;
        let masterGain = null;
        const audioBuffers = new Map();
        const activeAudioSources = new Map();
        const ensureAudio = () => {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return null;
          if (!audioCtx) {
            audioCtx = new AC();
            masterGain = audioCtx.createGain();
            masterGain.gain.value = 0.85;
            masterGain.connect(audioCtx.destination);
          }
          if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
          return audioCtx;
        };
        const unlockAudio = () => { ensureAudio(); };
        window.addEventListener('pointerdown', unlockAudio, { once: true });
        window.addEventListener('keydown', unlockAudio, { once: true });
        const playAudioClip = (clipId, opts) => {
          const clips = Array.isArray(SCENE.audioClips) ? SCENE.audioClips : [];
          const clip = clips.find((c) => c.id === clipId || c.name === clipId);
          if (!clip || !clip.dataUrl) return;
          const ctxA = ensureAudio();
          if (!ctxA || !masterGain) return;
          const startBuf = (buf) => {
            try {
              const prev = activeAudioSources.get(clip.id);
              if (prev) { try { prev.stop(); } catch {} activeAudioSources.delete(clip.id); }
              const src = ctxA.createBufferSource();
              src.buffer = buf;
              src.loop = opts && typeof opts.loop === 'boolean' ? opts.loop : Boolean(clip.loop);
              if (opts && typeof opts.rate === 'number') src.playbackRate.value = Math.max(0.25, Math.min(4, opts.rate));
              const gNode = ctxA.createGain();
              gNode.gain.value = Math.max(0, Math.min(2, (opts && typeof opts.volume === 'number' ? opts.volume : clip.volume) ?? 1));
              src.connect(gNode);
              gNode.connect(masterGain);
              src.onended = () => { if (activeAudioSources.get(clip.id) === src) activeAudioSources.delete(clip.id); };
              activeAudioSources.set(clip.id, src);
              src.start(0);
            } catch {}
          };
          const cached = audioBuffers.get(clip.id);
          if (cached) { startBuf(cached); return; }
          fetch(clip.dataUrl)
            .then((r) => r.arrayBuffer())
            .then((ab) => ctxA.decodeAudioData(ab))
            .then((buf) => { audioBuffers.set(clip.id, buf); startBuf(buf); })
            .catch(() => {});
        };
        const stopAudioClip = (clipId) => {
          const clips = Array.isArray(SCENE.audioClips) ? SCENE.audioClips : [];
          const clip = clips.find((c) => c.id === clipId || c.name === clipId);
          const key = clip ? clip.id : String(clipId);
          const src = activeAudioSources.get(key);
          if (src) { try { src.stop(); } catch {} activeAudioSources.delete(key); }
        };

        // Real Multiplayer Client (fetch + EventSource SSE)
        const mpBase = (SCENE.multiplayer && SCENE.multiplayer.serverUrl ? String(SCENE.multiplayer.serverUrl).replace(/\\/+$/, '') : '/api/mp');
        const mpState = {
          roomCode: '', roomName: '', playerId: '', connected: false,
          players: new Map(), entities: new Map(), handlers: new Map(),
          es: null,
        };
        const mpJson = async (path, init) => {
          const res = await fetch(mpBase + path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, init || {}));
          const data = await res.json();
          if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
          return data;
        };
        const mpOpenStream = (code) => {
          if (mpState.es) { try { mpState.es.close(); } catch {} mpState.es = null; }
          if (typeof EventSource !== 'function') return;
          const es = new EventSource(mpBase + '/rooms/' + encodeURIComponent(code) + '/stream');
          es.addEventListener('init', (e) => {
            try {
              const room = JSON.parse(e.data);
              mpState.players.clear();
              for (const p of (room.players || [])) mpState.players.set(p.id, p);
              mpState.entities.clear();
              for (const ent of (room.entities || [])) if (ent && ent.id) mpState.entities.set(ent.id, ent);
            } catch {}
          });
          es.addEventListener('player:joined', (e) => { try { const d = JSON.parse(e.data); if (d.player) mpState.players.set(d.player.id, d.player); } catch {} });
          es.addEventListener('player:state', (e) => { try { const d = JSON.parse(e.data); if (d.player) mpState.players.set(d.player.id, d.player); } catch {} });
          es.addEventListener('player:left', (e) => { try { const d = JSON.parse(e.data); if (d.playerId) mpState.players.delete(d.playerId); } catch {} });
          es.addEventListener('player:event', (e) => {
            try {
              const ev = JSON.parse(e.data);
              if (ev.type === 'entity:sync' && ev.payload && ev.payload.id) mpState.entities.set(ev.payload.id, ev.payload);
              const list = mpState.handlers.get(ev.type) || [];
              for (const fn of list) { try { fn(ev.fromPlayerId, ev.payload, mpState.roomCode); } catch {} }
            } catch {}
          });
          mpState.es = es;
        };
        const mpLeave = () => {
          if (mpState.es) { try { mpState.es.close(); } catch {} mpState.es = null; }
          if (mpState.roomCode && mpState.playerId) {
            fetch(mpBase + '/rooms/' + encodeURIComponent(mpState.roomCode) + '/leave', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ playerId: mpState.playerId }), keepalive: true,
            }).catch(() => {});
          }
          mpState.roomCode = ''; mpState.roomName = ''; mpState.playerId = ''; mpState.connected = false;
          mpState.players.clear(); mpState.entities.clear();
        };
        window.addEventListener('beforeunload', mpLeave);

        const timeTable = { deltaTime: 0.016, elapsed: 0, frame: 0, fps: 60 };
        const modulesByName = new Map();
        for (const sc of scripts) {
          if (sc.bytecode) modulesByName.set(sc.name, sc.bytecode);
        }

        window.addEventListener('keydown', (e) => {
          const code = e.code || e.key;
          if (!code) return;
          if (!keys.has(code)) pendingDown.push(code);
          keys.add(code);
          if (e.key) keys.add(e.key.toLowerCase());
        });
        window.addEventListener('keyup', (e) => {
          const code = e.code || e.key;
          if (code) { keys.delete(code); pendingUp.push(code); }
          if (e.key) keys.delete(e.key.toLowerCase());
        });
        window.addEventListener('mousedown', (e) => mouseButtons.add(e.button));
        window.addEventListener('mouseup', (e) => mouseButtons.delete(e.button));
        window.addEventListener('mousemove', (e) => { mouseDx += e.movementX || 0; mouseDy += e.movementY || 0; });
        window.addEventListener('blur', () => { keys.clear(); mouseButtons.clear(); });

        const getActionStrength = (name) => {
          const entry = inputMap.find((a) => a.name === name || a.action === name);
          if (!entry) return 0;
          const dz = Math.max(0.02, Math.min(0.9, entry.deadzone || 0.15));
          const gps = typeof navigator.getGamepads === 'function' ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
          let best = 0;
          for (const b of entry.bindings || []) {
            if (b.kind === 'key') {
              if (keys.has(b.code) || keys.has(String(b.code).replace(/^Key/, '').toLowerCase())) return 1;
            } else if (b.kind === 'mouse') {
              if (mouseButtons.has(b.button)) return 1;
            } else if (b.kind === 'gamepad_button') {
              for (const gp of gps) {
                const btn = gp.buttons && gp.buttons[b.index];
                if (btn && (btn.pressed || btn.value > dz)) best = Math.max(best, btn.value || 1);
              }
            } else if (b.kind === 'gamepad_axis') {
              for (const gp of gps) {
                const val = (gp.axes && gp.axes[b.axis]) || 0;
                if (b.dir < 0 && val < -dz) best = Math.max(best, Math.min(1, (-val - dz) / Math.max(1e-4, 1 - dz)));
                if (b.dir > 0 && val > dz) best = Math.max(best, Math.min(1, (val - dz) / Math.max(1e-4, 1 - dz)));
              }
            }
          }
          return best;
        };
        const isActionPressed = (n) => getActionStrength(n) > 0.1;
        const getAxis = (neg, pos) => Math.max(-1, Math.min(1, getActionStrength(pos) - getActionStrength(neg)));
        const getVector = (nx, px, ny, py) => {
          let x = getAxis(nx, px), y = getAxis(ny, py);
          const l = Math.hypot(x, y);
          if (l > 1) { x /= l; y /= l; }
          return { x, y };
        };

        const readC = (o, k) => Number(o && o[k]) || 0;
        const makeVec2 = (x = 0, y = 0) => {
          const vx = Number(x)||0, vy = Number(y)||0, mag = Math.hypot(vx, vy);
          return {
            x: vx, y: vy, magnitude: mag,
            normalized: () => (mag > 1e-6 ? makeVec2(vx / mag, vy / mag) : makeVec2(0, 0)),
            distance: (o) => Math.hypot(vx - readC(o, 'x'), vy - readC(o, 'y')),
            dot: (o) => vx * readC(o, 'x') + vy * readC(o, 'y'),
            lerp: (o, t) => makeVec2(vx + (readC(o, 'x') - vx) * (Number(t)||0), vy + (readC(o, 'y') - vy) * (Number(t)||0)),
          };
        };
        const makeVec3 = (x = 0, y = 0, z = 0) => {
          const vx = Number(x)||0, vy = Number(y)||0, vz = Number(z)||0, mag = Math.hypot(vx, vy, vz);
          return {
            x: vx, y: vy, z: vz, magnitude: mag,
            normalized: () => (mag > 1e-6 ? makeVec3(vx / mag, vy / mag, vz / mag) : makeVec3(0, 0, 0)),
            distance: (o) => Math.hypot(vx - readC(o, 'x'), vy - readC(o, 'y'), vz - readC(o, 'z')),
            dot: (o) => vx * readC(o, 'x') + vy * readC(o, 'y') + vz * readC(o, 'z'),
            cross: (o) => { const ox = readC(o,'x'), oy = readC(o,'y'), oz = readC(o,'z'); return makeVec3(vy*oz-vz*oy, vz*ox-vx*oz, vx*oy-vy*ox); },
            lerp: (o, t) => { const k = Number(t)||0; return makeVec3(vx+(readC(o,'x')-vx)*k, vy+(readC(o,'y')-vy)*k, vz+(readC(o,'z')-vz)*k); },
          };
        };
        const findObj = (q) => (SCENE.objects || []).find((o) => o.id === q || o.name === q);
        const findUi = (q) => (SCENE.uiNodes || []).find((u) => u.id === q || u.name === q);
        const checkObjColliding = (obj, otherId) => {
          if (!rt.getObjAabb || !rt.aabbOverlap) return false;
          const a = rt.getObjAabb(obj);
          for (const o of (SCENE.objects || [])) {
            if (!o || o.id === obj.id || o.visible === false || o.terrain) continue;
            if (otherId && o.id !== otherId && o.name !== otherId) continue;
            if (rt.aabbOverlap(a, rt.getObjAabb(o))) return true;
          }
          return false;
        };
        const applyFogPatch = (patch) => {
          if (!patch || typeof patch !== 'object') return;
          if (!SCENE.environment) SCENE.environment = {};
          if (typeof patch.enabled === 'boolean') SCENE.environment.fogEnabled = patch.enabled;
          if (typeof patch.color === 'string') SCENE.environment.fogColor = patch.color;
          if (typeof patch.near === 'number') SCENE.environment.fogNear = patch.near;
          if (typeof patch.far === 'number') SCENE.environment.fogFar = patch.far;
        };
        const applyPostPatch = (patch) => {
          if (!patch || typeof patch !== 'object') return;
          if (!SCENE.postProcessing) SCENE.postProcessing = {};
          Object.assign(SCENE.postProcessing, patch);
        };
        const makeHandle = (id) => {
          const obj = findObj(id);
          if (!obj) return null;
          if (!obj.position) obj.position = [0, 0, 0];
          if (!obj.rotation) obj.rotation = [0, 0, 0];
          if (!obj.scale) obj.scale = [1, 1, 1];
          return {
            id: obj.id, name: obj.name, kind: obj.kind || 'mesh',
            GetName: () => obj.name,
            GetKind: () => obj.kind || 'mesh',
            GetParent: () => (obj.parentId ? makeHandle(obj.parentId) : null),
            GetChildren: () => (SCENE.objects || []).filter((o) => o.parentId === obj.id).map((o) => makeHandle(o.id)),
            HasTag: (tag) => Array.isArray(obj.tags) && obj.tags.includes(String(tag)),
            Destroy: () => { const i = SCENE.objects.findIndex((o) => o.id === obj.id); if (i !== -1) SCENE.objects.splice(i, 1); },
            GetPosition: () => makeVec3(obj.position[0], obj.position[1], obj.position[2]),
            SetPosition: (x, y, z) => { obj.position = [Number(x)||0, Number(y)||0, Number(z)||0]; },
            GetPosition2D: () => makeVec2(obj.position[0], obj.position[1]),
            SetPosition2D: (x, y) => { obj.position[0] = Number(x)||0; obj.position[1] = Number(y)||0; },
            Move: (dx, dy, dz = 0) => { obj.position[0] += Number(dx)||0; obj.position[1] += Number(dy)||0; obj.position[2] += Number(dz)||0; },
            GetRotation: () => makeVec3(obj.rotation[0], obj.rotation[1], obj.rotation[2]),
            SetRotation: (rx, ry, rz) => { obj.rotation = [Number(rx)||0, Number(ry)||0, Number(rz)||0]; },
            Rotate: (dx, dy, dz) => { obj.rotation[0] += Number(dx)||0; obj.rotation[1] += Number(dy)||0; obj.rotation[2] += Number(dz)||0; },
            GetScale: () => makeVec3(obj.scale[0], obj.scale[1], obj.scale[2]),
            SetScale: (sx, sy, sz) => { obj.scale = [Number(sx)||1, Number(sy)||1, Number(sz)||1]; },
            GetForward: () => { const ry = obj.rotation[1] || 0; return makeVec3(-Math.sin(ry), 0, -Math.cos(ry)); },
            LookAt: (tx, ty, tz) => { obj.rotation[1] = Math.atan2(-(Number(tx)-obj.position[0]), -(Number(tz)-obj.position[2])); },
            SetVisible: (v) => { obj.visible = Boolean(v); },
            ApplyImpulse: (vx, vy, vz) => { const cur = velMap.get(obj.id) || [0,0,0]; velMap.set(obj.id, [cur[0]+(Number(vx)||0), cur[1]+(Number(vy)||0), cur[2]+(Number(vz)||0)]); },
            SetVelocity: (vx, vy, vz) => { velMap.set(obj.id, [Number(vx)||0, Number(vy)||0, Number(vz)||0]); },
            GetVelocity: () => { const c = velMap.get(obj.id) || [0,0,0]; return makeVec3(c[0], c[1], c[2]); },
            MoveAndCollide: (dx, dy, dz = 0) => {
              const ox = obj.position[0], oy = obj.position[1], oz = obj.position[2];
              let hit = false, otherId = '';
              const tryAxis = (idx, delta) => {
                if (!delta) return;
                obj.position[idx] += delta;
                if (rt.getObjAabb && rt.aabbOverlap) {
                  const a = rt.getObjAabb(obj);
                  for (const o of (SCENE.objects || [])) {
                    if (!o || o.id === obj.id || o.visible === false || o.terrain || !o.physics || !o.physics.enabled) continue;
                    if (rt.isObjTrigger && rt.isObjTrigger(o)) continue;
                    if (rt.aabbOverlap(a, rt.getObjAabb(o))) {
                      obj.position[idx] -= delta;
                      hit = true; otherId = o.id;
                      return;
                    }
                  }
                }
              };
              tryAxis(0, Number(dx)||0);
              tryAxis(2, Number(dz)||0);
              tryAxis(1, Number(dy)||0);
              const floorY = rt.getTerrainHeight ? rt.getTerrainHeight(obj.position[0], obj.position[2]) : 0;
              const grounded = obj.position[1] <= floorY + 0.02;
              if (grounded && obj.position[1] < floorY) { obj.position[1] = floorY; hit = true; }
              return { hit, otherId, grounded, moved: [obj.position[0] - ox, obj.position[1] - oy, obj.position[2] - oz] };
            },
            IsGrounded: () => {
              const floorY = rt.getTerrainHeight ? rt.getTerrainHeight(obj.position[0], obj.position[2]) : 0;
              return obj.position[1] <= floorY + 0.05;
            },
            IsColliding: (otherId) => checkObjColliding(obj, otherId),
            SetColor: (hex) => { obj.color = String(hex); },
            SetLight: (props) => { if (props && typeof props === 'object') { const l = (SCENE.lights || []).find((x) => x.id === obj.id); if (l) { if (typeof props.intensity === 'number') l.intensity = props.intensity; if (typeof props.color === 'string') l.color = props.color; } } },
            SetText: (t) => { const n = findUi(obj.id); if (n && n.ui2d) n.ui2d.text = String(t); },
            GetText: () => { const n = findUi(obj.id); return (n && n.ui2d && n.ui2d.text) || ''; },
            SetValue: (v) => { const n = findUi(obj.id); if (n && n.ui2d) n.ui2d.value = Number(v)||0; },
            GetValue: () => { const n = findUi(obj.id); return (n && n.ui2d && Number(n.ui2d.value)) || 0; },
            SetUIVisible: (v) => { const n = findUi(obj.id); if (n) n.visible = Boolean(v); },
            SetFOV: (fov) => { const c = (SCENE.cameras || []).find((x) => x.id === obj.id); if (c) c.fov = Number(fov)||50; },
            SetActiveCamera: () => { SCENE.activeCameraId = obj.id; },
            PlayAnimation: (id, speed = 1, loop = true) => { window.__PRISM_MECANIM__?.playClip?.(String(id), speed, loop); },
            SetAnimatorFloat: (p, v) => { window.__PRISM_MECANIM__?.setParam?.(obj.id, String(p), Number(v)||0); },
            GetAnimatorFloat: (p) => Number(window.__PRISM_MECANIM__?.getParam?.(obj.id, String(p)) ?? 0),
            SetAnimatorBool: (p, v) => { window.__PRISM_MECANIM__?.setParam?.(obj.id, String(p), Boolean(v)); },
            GetAnimatorBool: (p) => Boolean(window.__PRISM_MECANIM__?.getParam?.(obj.id, String(p))),
            SetAnimatorTrigger: (p) => { window.__PRISM_MECANIM__?.setTrigger?.(obj.id, String(p)); },
            SetBoneRotation: (b, rx, ry, rz) => { window.__PRISM_MECANIM__?.setBonePose?.(obj.id, String(b), { rotation: [Number(rx)||0, Number(ry)||0, Number(rz)||0] }); },
            SetIKTarget: (cid, x, y, z, w = 1) => { window.__PRISM_MECANIM__?.setIKTarget?.(obj.id, String(cid), [Number(x)||0, Number(y)||0, Number(z)||0], Number(w), true); },
            SetLookAt: (x, y, z, w = 1) => { window.__PRISM_MECANIM__?.setLookAt?.(obj.id, { targetPos: [Number(x)||0, Number(y)||0, Number(z)||0], targetObjectId: null, weight: Number(w)||0, enabled: Number(w) > 0 }); },
            SetFootGrounding: (en, w) => { window.__PRISM_MECANIM__?.setFootGrounding?.(obj.id, Boolean(en), w); },
            SetRootMotion: (en) => { window.__PRISM_MECANIM__?.setRootMotion?.(obj.id, Boolean(en)); },
          };
        };

        const makeVm = (runContext) => {
          const vm = createPrismScriptVm({
            resolveModule: (_from, spec) => {
              const clean = String(spec || '').replace(/^\\.\\//, '');
              const cands = [clean, clean.endsWith('.ps') ? clean : clean + '.ps'];
              for (const k of cands) {
                const ex = vm.getModuleExports(k);
                if (ex) return ex;
                const mod = modulesByName.get(k);
                if (mod) return vm.runModule(mod).exports;
              }
              return null;
            },
            onEvent: (name, fn) => {
              const l = customHandlers.get(name) || [];
              l.push({ fn });
              customHandlers.set(name, l);
            },
            emitEvent: (name, args) => { customQueue.push({ n: name, p: args[0] }); },
          });
          vm.defineGlobal('Time', timeTable, true);
          vm.defineGlobal('Vector2', { new: makeVec2, zero: makeVec2(0,0), one: makeVec2(1,1) }, true);
          vm.defineGlobal('Vector3', { new: makeVec3, zero: makeVec3(0,0,0), one: makeVec3(1,1,1), up: makeVec3(0,1,0), forward: makeVec3(0,0,-1) }, true);
          vm.defineGlobal('Math', {
            PI: Math.PI, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan, atan2: Math.atan2,
            sqrt: Math.sqrt, pow: Math.pow, floor: Math.floor, ceil: Math.ceil, round: Math.round,
            min: Math.min, max: Math.max, clamp: (x, lo, hi) => Math.max(lo, Math.min(hi, x)),
            lerp: (a, b, t) => a + (b - a) * t,
            random: (a, b) => a === undefined ? Math.random() : (b === undefined ? Math.random() * a : a + Math.random() * (b - a)),
            deg: (r) => r * 180 / Math.PI, rad: (d) => d * Math.PI / 180,
          }, true);
          vm.defineGlobal('Input', {
            IsKeyDown: (k) => Boolean(keys.has(k) || keys.has(String(k).replace(/^Key/, '').toLowerCase()) || (k === 'Space' && keys.has(' '))),
            IsActionPressed: isActionPressed,
            GetActionStrength: getActionStrength,
            GetAxis: getAxis,
            GetVector: getVector,
            GetMouseDelta: () => { const d = makeVec2(mouseDx, mouseDy); mouseDx = 0; mouseDy = 0; return d; },
            GetGamepadVector: (padIndex = 0, dz = 0.15) => {
              const gps = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
              const gp = gps && gps[Number(padIndex) || 0];
              if (!gp || !gp.axes) return makeVec2(0, 0);
              const d = Math.max(0.02, Math.min(0.9, Number(dz) || 0.15));
              const ax = Math.abs(gp.axes[0] || 0) > d ? gp.axes[0] : 0;
              const ay = Math.abs(gp.axes[1] || 0) > d ? gp.axes[1] : 0;
              return makeVec2(ax, ay);
            },
            GetMobileVector: () => {
              const m = rt.getMobileInput ? rt.getMobileInput() : { joyX: 0, joyY: 0, axisY: 0 };
              return makeVec3(m.joyX || 0, m.axisY || 0, m.joyY || 0);
            },
          }, true);
          vm.defineGlobal('game', {
            GetObject: makeHandle,
            GetObjects: () => (SCENE.objects || []).map((o) => makeHandle(o.id)),
            GetObjectCount: () => (SCENE.objects || []).length,
            GetEngineMode: () => SCENE.engineMode || '3d',
            FindObjectByTag: (t) => { const o = (SCENE.objects || []).find((x) => Array.isArray(x.tags) && x.tags.includes(String(t))); return o ? makeHandle(o.id) : null; },
            GetObjectsByTag: (t) => (SCENE.objects || []).filter((x) => Array.isArray(x.tags) && x.tags.includes(String(t))).map((x) => makeHandle(x.id)),
            GetPlayer: () => (SCENE.playerTargetId ? makeHandle(SCENE.playerTargetId) : null),
            Spawn: (tplId, x = 0, y = 0, z = 0) => {
              const tpl = findObj(tplId); if (!tpl) return null;
              const clone = JSON.parse(JSON.stringify(tpl));
              clone.id = tpl.id + '_c_' + Math.random().toString(36).slice(2, 7);
              clone.position = [Number(x)||0, Number(y)||0, Number(z)||0];
              SCENE.objects.push(clone);
              return makeHandle(clone.id);
            },
            Destroy: (id) => { const i = (SCENE.objects || []).findIndex((o) => o.id === id || o.name === id); if (i !== -1) SCENE.objects.splice(i, 1); },
            EmitEvent: (n, p) => customQueue.push({ n: String(n), p }),
            OnEvent: (n, fn) => { const cb = vm.toJsCallable(fn); if (cb) { const l = customHandlers.get(String(n)) || []; l.push({ fn: cb }); customHandlers.set(String(n), l); } },
          }, true);
          vm.defineGlobal('UI', {
            SetText: (id, t) => { const n = findUi(id); if (n && n.ui2d) n.ui2d.text = String(t); },
            GetText: (id) => { const n = findUi(id); return (n && n.ui2d && n.ui2d.text) || ''; },
            SetValue: (id, v) => { const n = findUi(id); if (n && n.ui2d) n.ui2d.value = Number(v)||0; },
            GetValue: (id) => { const n = findUi(id); return (n && n.ui2d && Number(n.ui2d.value)) || 0; },
            SetVisible: (id, v) => { const n = findUi(id); if (n) n.visible = Boolean(v); },
          }, true);
          vm.defineGlobal('Camera', {
            GetActive: () => SCENE.activeCameraId || '',
            SetActive: (id) => { const c = (SCENE.cameras || []).find((x) => x.id === id || x.name === id); if (c) SCENE.activeCameraId = c.id; },
            SetFOV: (id, fov) => { const c = (SCENE.cameras || []).find((x) => x.id === id || x.name === id); if (c) c.fov = Number(fov)||50; },
            Shake: (intensity = 0.25, duration = 0.25) => { if (rt.shake) rt.shake(intensity, duration); },
          }, true);
          vm.defineGlobal('Physics', {
            Raycast: (origin, dir, maxDist = 100, excludeId) => {
              const oArr = Array.isArray(origin) ? origin : [readC(origin, 'x'), readC(origin, 'y'), readC(origin, 'z')];
              const dArr = Array.isArray(dir) ? dir : [readC(dir, 'x'), readC(dir, 'y'), readC(dir, 'z')];
              return rt.raycast ? rt.raycast(oArr, dArr, maxDist, excludeId) : null;
            },
            GetTerrainHeight: (x, z) => (rt.getTerrainHeight ? rt.getTerrainHeight(x, z) : 0),
            ApplyImpulse: (id,x,y,z) => { const h = makeHandle(id); if (h) h.ApplyImpulse(x,y,z); },
            SetVelocity: (id,x,y,z) => { const h = makeHandle(id); if (h) h.SetVelocity(x,y,z); },
          }, true);
          vm.defineGlobal('AI', {
            SetState: (id, state) => { const o = findObj(id); if (o) { if (!o.aiAgent) o.aiAgent = { enabled: true, state: 'idle', speed: 3, detectionRadius: 12, attackRadius: 2, stoppingDistance: 0.6, waypoints: [] }; o.aiAgent.enabled = true; o.aiAgent.state = String(state); } },
            GetState: (id) => { const o = findObj(id); return (o && o.aiAgent && o.aiAgent.state) || 'idle'; },
            SetTarget: (id, targetId, speed) => { const o = findObj(id); if (o) { if (!o.aiAgent) o.aiAgent = { enabled: true, state: 'chase', speed: 3, detectionRadius: 12, attackRadius: 2, stoppingDistance: 0.6, waypoints: [] }; o.aiAgent.enabled = true; o.aiAgent.targetObjectId = targetId ? String(targetId) : null; if (typeof speed === 'number') o.aiAgent.speed = speed; } },
          }, true);
          vm.defineGlobal('Net', {
            ListRooms: () => mpJson('/rooms'),
            CreateRoom: async (opts) => {
              const o = opts && typeof opts === 'object' ? opts : {};
              const created = await mpJson('/rooms', { method: 'POST', body: JSON.stringify(o) });
              const joined = await mpJson('/rooms/' + encodeURIComponent(created.room.code) + '/join', { method: 'POST', body: JSON.stringify({ name: o.playerName || 'Jogador', team: o.team }) });
              mpState.roomCode = joined.room.code; mpState.roomName = joined.room.name; mpState.playerId = joined.playerId; mpState.connected = true;
              mpState.players.clear(); for (const p of joined.room.players || []) mpState.players.set(p.id, p);
              mpState.entities.clear(); for (const ent of joined.room.entities || []) if (ent && ent.id) mpState.entities.set(ent.id, ent);
              mpOpenStream(mpState.roomCode);
              return joined.room;
            },
            JoinRoom: async (code, opts) => {
              const o = opts && typeof opts === 'object' ? opts : {};
              const joined = await mpJson('/rooms/' + encodeURIComponent(String(code)) + '/join', { method: 'POST', body: JSON.stringify({ name: o.playerName || 'Jogador', playerId: o.playerId, team: o.team, position: o.position }) });
              mpState.roomCode = joined.room.code; mpState.roomName = joined.room.name; mpState.playerId = joined.playerId; mpState.connected = true;
              mpState.players.clear(); for (const p of joined.room.players || []) mpState.players.set(p.id, p);
              mpState.entities.clear(); for (const ent of joined.room.entities || []) if (ent && ent.id) mpState.entities.set(ent.id, ent);
              mpOpenStream(mpState.roomCode);
              return joined.room;
            },
            LeaveRoom: mpLeave,
            GetRoomInfo: () => (mpState.roomCode ? { code: mpState.roomCode, name: mpState.roomName, connected: mpState.connected, playerCount: mpState.players.size } : null),
            GetPlayers: () => Array.from(mpState.players.values()),
            GetRemotePlayers: () => Array.from(mpState.players.values()).filter((p) => p.id !== mpState.playerId),
            GetPlayerId: () => mpState.playerId,
            IsConnected: () => mpState.connected,
            SetLocalState: (patch) => {
              if (!mpState.roomCode || !mpState.playerId || !patch || typeof patch !== 'object') return;
              mpJson('/rooms/' + encodeURIComponent(mpState.roomCode) + '/state', { method: 'POST', body: JSON.stringify(Object.assign({ playerId: mpState.playerId }, patch)) }).catch(() => {});
            },
            SendRpc: (type, payload) => {
              if (!mpState.roomCode || !mpState.playerId) return Promise.resolve(false);
              return mpJson('/rooms/' + encodeURIComponent(mpState.roomCode) + '/event', { method: 'POST', body: JSON.stringify({ playerId: mpState.playerId, type: String(type), payload }) }).then(() => true).catch(() => false);
            },
            SyncEntity: (id, kind, state) => {
              const entity = { id: String(id), ownerId: mpState.playerId || 'local', kind: String(kind), state: state || {}, updatedAt: Date.now() };
              mpState.entities.set(entity.id, entity);
              if (!mpState.roomCode || !mpState.playerId) return Promise.resolve(false);
              return mpJson('/rooms/' + encodeURIComponent(mpState.roomCode) + '/event', { method: 'POST', body: JSON.stringify({ playerId: mpState.playerId, type: 'entity:sync', payload: entity }) }).then(() => true).catch(() => false);
            },
            GetEntities: () => Array.from(mpState.entities.values()),
            OnEvent: (type, fn) => {
              const cb = vm.toJsCallable(fn);
              if (!cb) return () => {};
              const key = String(type);
              const list = mpState.handlers.get(key) || [];
              list.push(cb); mpState.handlers.set(key, list);
              return () => { const cur = mpState.handlers.get(key); if (cur) { const idx = cur.indexOf(cb); if (idx !== -1) cur.splice(idx, 1); } };
            },
          }, true);
          vm.defineGlobal('Animation', {
            Play: (id, s = 1, l = true) => { window.__PRISM_MECANIM__?.playClip?.(String(id), s, l); },
            Stop: () => { window.__PRISM_MECANIM__?.stopClip?.(); },
            SetFloat: (t, p, v) => { window.__PRISM_MECANIM__?.setParam?.(t || SCENE.playerTargetId || '', String(p), Number(v)||0); },
            SetBool: (t, p, v) => { window.__PRISM_MECANIM__?.setParam?.(t || SCENE.playerTargetId || '', String(p), Boolean(v)); },
            SetTrigger: (t, p) => { window.__PRISM_MECANIM__?.setTrigger?.(t || SCENE.playerTargetId || '', String(p)); },
          }, true);
          vm.defineGlobal('Character', {
            GetPlayer: () => (SCENE.playerTargetId ? makeHandle(SCENE.playerTargetId) : null),
            SetExpression: (id, expr, w) => { window.__PRISM_MECANIM__?.setParam?.(id || SCENE.playerTargetId || '', 'expr_' + String(expr), Number(w)||0); },
            SetFootGrounding: (id, en, w) => { window.__PRISM_MECANIM__?.setFootGrounding?.(id || SCENE.playerTargetId || '', Boolean(en), w); },
            SetRootMotion: (id, en) => { window.__PRISM_MECANIM__?.setRootMotion?.(id || SCENE.playerTargetId || '', Boolean(en)); },
          }, true);
          vm.defineGlobal('VFX', {
            Burst: (id, count = 20) => { if (rt.controlParticles) rt.controlParticles(id, { active: true, burstCount: Number(count) || 20 }); },
            SetActive: (id, active) => { if (rt.controlParticles) rt.controlParticles(id, { active: Boolean(active) }); },
            SetRate: (id, rate) => { if (rt.controlParticles) rt.controlParticles(id, { rate: Number(rate) || 0 }); },
            SetColor: (id, color) => { if (rt.controlParticles) rt.controlParticles(id, { color: String(color) }); },
            SetPostFx: applyPostPatch,
            SetBloom: (patch) => applyPostPatch({ bloomEnabled: Boolean(patch && patch.enabled), bloomStrength: patch && typeof patch.strength === 'number' ? patch.strength : undefined }),
            SetFog: applyFogPatch,
          }, true);
          vm.defineGlobal('Audio', {
            Play: (clipId, opts) => playAudioClip(String(clipId), opts),
            Stop: (clipId) => stopAudioClip(String(clipId)),
            SetMasterVolume: (vol) => { ensureAudio(); if (masterGain) masterGain.gain.value = Math.max(0, Math.min(2, Number(vol) || 0)); },
          }, true);
          vm.defineGlobal('World', {
            SetFog: applyFogPatch,
            SetBloom: (patch) => applyPostPatch({ bloomEnabled: Boolean(patch && patch.enabled), bloomStrength: patch && typeof patch.strength === 'number' ? patch.strength : undefined }),
            SetExposure: (val) => { if (!SCENE.environment) SCENE.environment = {}; SCENE.environment.exposure = Math.max(0.05, Math.min(8, Number(val) || 1)); },
          }, true);
          vm.defineGlobal('Prism', {
            RunContext: runContext,
            Remote: {
              FireServer: (n, p) => { if (runContext !== 'server') toServer.push({ n: String(n), p }); },
              OnServerEvent: (n, fn) => { const cb = vm.toJsCallable(fn); if (runContext !== 'client' && cb) { const l = srvHandlers.get(String(n)) || []; l.push({ fn: cb }); srvHandlers.set(String(n), l); } },
              FireClient: (n, p) => { if (runContext !== 'client') toClient.push({ n: String(n), p }); },
              OnClientEvent: (n, fn) => { const cb = vm.toJsCallable(fn); if (runContext !== 'server' && cb) { const l = cliHandlers.get(String(n)) || []; l.push({ fn: cb }); cliHandlers.set(String(n), l); } },
            },
          }, true);
          vm.defineGlobal('print', (...a) => console.log('[PS]', ...a.map((x) => vm.format(x))), true);
          vm.defineGlobal('warn', (...a) => console.warn('[PS]', ...a.map((x) => vm.format(x))), true);
          vm.defineGlobal('error', (...a) => console.error('[PS]', ...a.map((x) => vm.format(x))), true);
          vm.defineGlobal('typeof', vm.typeOf, true);
          vm.defineGlobal('str', vm.format, true);
          vm.defineGlobal('num', (v, fb = 0) => { const n = Number(v); return Number.isFinite(n) ? n : fb; }, true);
          vm.defineGlobal('bool', (v) => Boolean(v), true);
          vm.defineGlobal('len', (v) => v == null ? 0 : (typeof v === 'string' || Array.isArray(v) ? v.length : (typeof v === 'object' ? Object.keys(v).length : 0)), true);
          vm.defineGlobal('parseJson', (t) => JSON.parse(String(t)), true);
          vm.defineGlobal('toJson', (v) => JSON.stringify(v), true);
          return vm;
        };

        const serverVm = makeVm('server');
        const clientVm = makeVm('client');
        const insts = [];

        for (const sc of scripts) {
          const isSrv = sc.runContext === 'server';
          const vm = isSrv ? serverVm : clientVm;
          const inst = { sc, vm, env: new Map(), timers: [], started: false, error: null, hooks: {} };
          inst.env.set('script', { id: sc.id, name: sc.name, runContext: sc.runContext, objectId: sc.targetObjectId, object: sc.targetObjectId ? makeHandle(sc.targetObjectId) : null });
          inst.env.set('print', (...a) => console.log('[PS:' + sc.name + ']', ...a.map((x) => vm.format(x))));
          inst.env.set('warn', (...a) => console.warn('[PS:' + sc.name + ']', ...a.map((x) => vm.format(x))));
          inst.env.set('task', {
            delay: (sec, fn) => {
              const cb = vm.toJsCallable(fn, inst.env);
              if (!cb) return null;
              const entry = { remaining: Math.max(0, Number(sec)||0), cancelled: false, fn: cb };
              inst.timers.push(entry);
              return { cancel: () => { entry.cancelled = true; } };
            },
          });
          if (!sc.bytecode) {
            inst.error = sc.compileError || 'Script inválido.';
            showErrBanner(sc.name + ': ' + inst.error);
          } else {
            try {
              const res = vm.runModule(sc.bytecode, inst.env);
              const pick = (k) => { const v = inst.env.get(k) ?? res.exports[k]; return vm.isClosure(v) ? v : null; };
              inst.hooks = {
                Start: pick('Start'), Update: pick('Update'), FixedUpdate: pick('FixedUpdate'),
                OnKeyDown: pick('OnKeyDown'), OnKeyUp: pick('OnKeyUp'), OnActionPressed: pick('OnActionPressed'),
                OnCollision: pick('OnCollision'), OnTrigger: pick('OnTrigger'),
                OnDestroy: pick('OnDestroy'),
              };
            } catch (err) {
              inst.error = err && err.message ? err.message : String(err);
              showErrBanner(sc.name + ': ' + inst.error);
            }
          }
          insts.push(inst);
        }

        const safeCall = (inst, fn, args) => {
          if (!fn || inst.error) return;
          try { inst.vm.callClosure(fn, args, inst.env); }
          catch (err) {
            inst.error = err && err.message ? err.message : String(err);
            showErrBanner(inst.sc.name + ': ' + inst.error);
          }
        };

        for (const i of insts) { i.started = true; safeCall(i, i.hooks.Start, []); }
        window.addEventListener('beforeunload', () => { for (const i of insts) { if (i.hooks.OnDestroy && !i.error) safeCall(i, i.hooks.OnDestroy, []); } });

        let elapsed = 0, frame = 0, fixedAccum = 0, last = performance.now();
        const loop = () => {
          const now = performance.now();
          const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
          last = now; elapsed += dt; frame++; fixedAccum += dt;
          timeTable.deltaTime = dt; timeTable.elapsed = elapsed; timeTable.frame = frame; timeTable.fps = Math.round(1 / dt);

          while (toServer.length) { const m = toServer.shift(); for (const h of (srvHandlers.get(m.n) || [])) { try { h.fn(m.p); } catch {} } }
          while (toClient.length) { const m = toClient.shift(); for (const h of (cliHandlers.get(m.n) || [])) { try { h.fn(m.p); } catch {} } }
          while (customQueue.length) { const ev = customQueue.shift(); for (const h of (customHandlers.get(ev.n) || [])) { try { h.fn(ev.p); } catch {} } }
          while (collisionQueue.length) {
            const col = collisionQueue.shift();
            for (const i of insts) {
              if (!i.hooks.OnCollision || i.error) continue;
              const tid = i.sc.targetObjectId;
              if (!tid) safeCall(i, i.hooks.OnCollision, [col.aId, col.impulse, col.bId]);
              else if (col.aId === tid) safeCall(i, i.hooks.OnCollision, [col.bId, col.impulse]);
              else if (col.bId === tid) safeCall(i, i.hooks.OnCollision, [col.aId, col.impulse]);
            }
          }
          while (triggerQueue.length) {
            const tr = triggerQueue.shift();
            for (const i of insts) {
              if (!i.hooks.OnTrigger || i.error) continue;
              const tid = i.sc.targetObjectId;
              if (!tid || tr.aId === tid) safeCall(i, i.hooks.OnTrigger, [tr.bId, tr.type]);
              else if (tr.bId === tid) safeCall(i, i.hooks.OnTrigger, [tr.aId, tr.type]);
            }
          }
          while (pendingDown.length) { const k = pendingDown.shift(); for (const i of insts) safeCall(i, i.hooks.OnKeyDown, [k]); }
          while (pendingUp.length) { const k = pendingUp.shift(); for (const i of insts) safeCall(i, i.hooks.OnKeyUp, [k]); }
          for (const entry of inputMap) {
            const name = entry.name || entry.action;
            if (!name) continue;
            const p = isActionPressed(name);
            if (p && !prevActions.has(name)) {
              prevActions.add(name);
              for (const i of insts) safeCall(i, i.hooks.OnActionPressed, [name]);
            } else if (!p && prevActions.has(name)) {
              prevActions.delete(name);
            }
          }
          const runFixed = fixedAccum >= 1 / 60;
          if (runFixed) fixedAccum %= 1 / 60;
          for (const i of insts) {
            for (let t = i.timers.length - 1; t >= 0; t--) {
              if (i.timers[t].cancelled) { i.timers.splice(t, 1); continue; }
              i.timers[t].remaining -= dt;
              if (i.timers[t].remaining <= 0) {
                const fn = i.timers.splice(t, 1)[0].fn;
                try { fn(); } catch (err) { showErrBanner(i.sc.name + ': ' + (err?.message || err)); }
              }
            }
            if (runFixed) safeCall(i, i.hooks.FixedUpdate, [1 / 60]);
            safeCall(i, i.hooks.Update, [dt]);
          }
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      } catch (err) {
        showErrBanner(err && err.message ? err.message : String(err));
      }
    })();
  </script>
</body>
</html>`;

  if (!build.minifyHtml) return html;
  return html
    .replace(/^\s+/gm, '')
    .replace(/\n{2,}/g, '\n');
}

function buildWebManifest(preset: ExportPreset): string {
  return JSON.stringify(
    {
      name: preset.appName,
      short_name: preset.appName.slice(0, 12),
      description: preset.description,
      start_url: './index.html',
      display: preset.fullscreen ? 'fullscreen' : 'standalone',
      orientation: preset.orientation,
      background_color: preset.web.backgroundColor,
      theme_color: preset.web.backgroundColor,
      icons: preset.iconDataUrl ? [{ src: './icon.png', sizes: '512x512', type: 'image/png' }] : [],
    },
    null,
    2,
  );
}

function buildServiceWorker(): string {
  const assets = ['./', './index.html', './project.json'];
  return `const CACHE = 'prism-game-v3';
const ASSETS = ${JSON.stringify(assets)};
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS))));
self.addEventListener('fetch', (e) => e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request))));
`;
}

function addIcon(zip: JSZip, path: string, dataUrl: string | null) {
  if (!dataUrl) return;
  const bytes = dataUrlToBytes(dataUrl);
  if (bytes) zip.file(path, bytes);
}

function addAndroidFiles(zip: JSZip, preset: ExportPreset) {
  const a = preset.android;
  const permsXml = a.permissions
    .map((p) => `    <uses-permission android:name="${escapeXml(p)}" />`)
    .join('\n');
  const orient =
    preset.orientation === 'any' ? 'unspecified' : preset.orientation;

  zip.file(
    'capacitor.config.json',
    JSON.stringify(
      {
        appId: a.packageName,
        appName: preset.appName,
        webDir: 'game',
        bundledWebRuntime: false,
        android: { allowMixedContent: false },
      },
      null,
      2,
    ),
  );

  zip.file(
    'package.json',
    JSON.stringify(
      {
        name: safeFileName(preset.appName),
        version: preset.versionName,
        private: true,
        scripts: {
          'sync:android': 'npx cap sync android',
          'build:apk': 'cd android && ./gradlew assembleRelease',
          'build:aab': 'cd android && ./gradlew bundleRelease',
        },
        dependencies: {
          '@capacitor/core': '^6.0.0',
          '@capacitor/android': '^6.0.0',
        },
        devDependencies: {
          '@capacitor/cli': '^6.0.0',
        },
      },
      null,
      2,
    ),
  );

  zip.file('android/settings.gradle', `rootProject.name = "${escapeXml(preset.appName)}"\ninclude ':app'\n`);
  zip.file(
    'android/app/src/main/AndroidManifest.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${escapeXml(a.packageName)}">
${permsXml}
    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:roundIcon="@mipmap/ic_launcher"
        android:supportsRtl="true"
        android:theme="@android:style/Theme.DeviceDefault.NoActionBar${preset.fullscreen ? '.Fullscreen' : ''}">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:screenOrientation="${orient}"
            android:configChanges="orientation|keyboardHidden|screenSize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`,
  );

  zip.file(
    'android/app/build.gradle',
    `plugins {
    id 'com.android.application'
}

android {
    namespace "${a.packageName}"
    compileSdk ${a.targetSdk}

    defaultConfig {
        applicationId "${a.packageName}"
        minSdk ${a.minSdk}
        targetSdk ${a.targetSdk}
        versionCode ${preset.versionCode}
        versionName "${preset.versionName}"
    }

    signingConfigs {
        release {
            // Defina via variaveis de ambiente ou android/key.properties
            storeFile file(System.getenv("PRISM_KEYSTORE_PATH") ?: "${a.keystorePath}")
            storePassword System.getenv("PRISM_KEYSTORE_PASSWORD") ?: ""
            keyAlias System.getenv("PRISM_KEY_ALIAS") ?: "${a.keystoreAlias}"
            keyPassword System.getenv("PRISM_KEY_PASSWORD") ?: ""
        }
    }

    buildTypes {
        release {
            minifyEnabled false
            signingConfig signingConfigs.release
        }
    }
}
`,
  );

  zip.file(
    'android/app/src/main/res/values/strings.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${escapeXml(preset.appName)}</string>
    <string name="package_name">${escapeXml(a.packageName)}</string>
</resources>
`,
  );

  zip.file(
    'android/app/src/main/res/values/colors.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${a.adaptiveIconBg}</color>
</resources>
`,
  );

  addIcon(zip, 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', preset.iconDataUrl);

  if (getPresetBuildOptions(preset).includeBuildGuide) {
    zip.file(
      'BUILD_ANDROID.md',
      `# Compilar Android (${a.format.toUpperCase()}) — ${preset.appName}

Pacote: \`${a.packageName}\`
Versão: \`${preset.versionName} (${preset.versionCode})\`
Formato configurado: **${a.format === 'aab' ? 'AAB (Google Play Store)' : 'APK (Instalação direta)'}**

## Passos para gerar o binário real
1. Instale Node.js 18+, JDK 17+ e Android Studio / Android SDK (${a.targetSdk}).
2. No diretório deste pacote:
   \`\`\`bash
   npm install
   npx cap add android
   npx cap sync android
   \`\`\`
3. Defina as credenciais da sua Keystore via variáveis de ambiente:
   - \`PRISM_KEYSTORE_PATH\` (padrão: \`${a.keystorePath}\`)
   - \`PRISM_KEYSTORE_PASSWORD\`
   - \`PRISM_KEY_ALIAS\` (padrão: \`${a.keystoreAlias}\`)
   - \`PRISM_KEY_PASSWORD\`
4. Gere o arquivo final:
   - **APK:** \`cd android && ./gradlew assembleRelease\`
   - **AAB (Play Store):** \`cd android && ./gradlew bundleRelease\`
`,
    );
  }
}

function addIosFiles(zip: JSZip, preset: ExportPreset) {
  const ios = preset.ios;
  const orientations =
    preset.orientation === 'portrait'
      ? ['UIInterfaceOrientationPortrait']
      : preset.orientation === 'landscape'
        ? ['UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight']
        : ['UIInterfaceOrientationPortrait', 'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight'];

  zip.file(
    'capacitor.config.json',
    JSON.stringify({ appId: ios.bundleId, appName: preset.appName, webDir: 'game' }, null, 2),
  );

  zip.file(
    'ios/App/App/Info.plist',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDisplayName</key><string>${escapeXml(preset.appName)}</string>
  <key>CFBundleIdentifier</key><string>${escapeXml(ios.bundleId)}</string>
  <key>CFBundleShortVersionString</key><string>${escapeXml(preset.versionName)}</string>
  <key>CFBundleVersion</key><string>${preset.versionCode}</string>
  <key>LSApplicationCategoryType</key><string>${escapeXml(ios.category)}</string>
  <key>MinimumOSVersion</key><string>${escapeXml(ios.minIosVersion)}</string>
  <key>UIRequiresFullScreen</key><${ios.requiresFullScreen ? 'true' : 'false'}/>
  <key>NSCameraUsageDescription</key><string>${escapeXml(ios.cameraUsage)}</string>
  <key>NSMicrophoneUsageDescription</key><string>${escapeXml(ios.microphoneUsage)}</string>
  <key>UISupportedInterfaceOrientations</key>
  <array>
${orientations.map((o) => `    <string>${o}</string>`).join('\n')}
  </array>
</dict>
</plist>
`,
  );

  zip.file(
    'ios/ExportOptions.plist',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store</string>
  <key>teamID</key><string>${escapeXml(ios.teamId)}</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
</dict>
</plist>
`,
  );

  zip.file(
    'ios/App/App/Assets.xcassets/AppIcon.appiconset/Contents.json',
    JSON.stringify(
      {
        images: [{ filename: 'AppIcon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
        info: { author: 'xcode', version: 1 },
      },
      null,
      2,
    ),
  );
  addIcon(zip, 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png', preset.iconDataUrl);

  if (getPresetBuildOptions(preset).includeBuildGuide) {
    zip.file(
      'BUILD_IOS.md',
      `# Compilar iOS (App Store / .IPA) — ${preset.appName}

Bundle ID: \`${ios.bundleId}\`
Versão: \`${preset.versionName} (${preset.versionCode})\`
iOS mínimo: \`${ios.minIosVersion}\`

## Passos (requer macOS + Xcode)
1. \`npm install && npx cap add ios && npx cap sync ios\`
2. Abra no Xcode: \`npx cap open ios\`
3. Em **Signing & Capabilities**, confirme seu Team ID${ios.teamId ? ` (\`${ios.teamId}\`)` : ''}.
4. Use **Product > Archive** e envie para o **App Store Connect** usando \`ios/ExportOptions.plist\`.
`,
    );
  }
}

function addDesktopFiles(zip: JSZip, preset: ExportPreset, platform: 'windows' | 'linux' | 'macos') {
  const isWin = platform === 'windows';
  const isLinux = platform === 'linux';
  const linCfg = preset.linux ?? {
    binaryName: safeFileName(preset.appName || 'meu-jogo'),
    arch: 'x64' as const,
    packaging: 'AppImage' as const,
    category: 'Game',
  };
  const buildOpts = getPresetBuildOptions(preset);
  const openConsole = (isWin && preset.windows.subsystem === 'console') || buildOpts.debugLogs;
  const mainJs = `const { app, BrowserWindow } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    title: ${JSON.stringify(preset.appName)},
    width: 1280,
    height: 720,
    fullscreen: ${preset.fullscreen ? 'true' : 'false'},
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, 'game', 'index.html'));${openConsole ? `\n  win.webContents.openDevTools({ mode: 'detach' });` : ''}
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
`;

  const electronBuilder = isWin
    ? {
        appId: `com.prism.${safeFileName(preset.appName)}`,
        productName: preset.appName,
        copyright: preset.copyright,
        files: ['main.js', 'game/**/*', 'build/**/*'],
        win: {
          target: [{ target: preset.windows.packaging, arch: [preset.windows.arch] }],
          icon: 'build/icon.png',
          artifactName: preset.windows.binaryName,
          publisherName: preset.author,
        },
        nsis: { oneClick: false, allowToChangeInstallationDirectory: true },
      }
    : isLinux
      ? {
          appId: `com.prism.${safeFileName(preset.appName)}`,
          productName: preset.appName,
          copyright: preset.copyright,
          files: ['main.js', 'game/**/*', 'build/**/*'],
          linux: {
            target: [{ target: linCfg.packaging, arch: [linCfg.arch] }],
            executableName: linCfg.binaryName,
            icon: 'build/icon.png',
            category: linCfg.category,
          },
        }
      : {
          appId: preset.macos.bundleId,
          productName: preset.appName,
          copyright: preset.copyright,
          files: ['main.js', 'game/**/*', 'build/**/*'],
          mac: {
            target: [{ target: 'dmg', arch: [preset.macos.arch] }],
            icon: 'build/icon.png',
            category: preset.macos.category,
            hardenedRuntime: preset.macos.hardenedRuntime,
            minimumSystemVersion: preset.macos.minMacVersion,
          },
        };

  zip.file('main.js', mainJs);
  zip.file('electron-builder.json', JSON.stringify(electronBuilder, null, 2));
  zip.file(
    'package.json',
    JSON.stringify(
      {
        name: safeFileName(preset.appName),
        version: preset.versionName,
        description: preset.description,
        author: preset.author,
        main: 'main.js',
        private: true,
        scripts: {
          start: 'electron .',
          build: isWin ? 'electron-builder --win' : isLinux ? 'electron-builder --linux' : 'electron-builder --mac',
        },
        devDependencies: {
          electron: '^33.0.0',
          'electron-builder': '^25.0.0',
        },
      },
      null,
      2,
    ),
  );
  addIcon(zip, 'build/icon.png', preset.iconDataUrl);

  if (isWin) {
    if (buildOpts.includeBuildGuide) {
      zip.file(
        'BUILD_WINDOWS.md',
        `# Compilar Windows (.EXE) — ${preset.appName}

Binário configurado: \`${preset.windows.binaryName}\`
Arquitetura: \`${preset.windows.arch}\` | Empacotamento: \`${preset.windows.packaging}\` | Subsistema: \`${preset.windows.subsystem}\`

## Passos para gerar o .exe real
1. Instale Node.js 18+.
2. Execute:
   \`\`\`bash
   npm install
   npm run build
   \`\`\`
3. O executável final será gerado na pasta \`dist/\`.
`,
      );
    }
  } else if (isLinux) {
    zip.file(
      `${linCfg.binaryName}.desktop`,
      `[Desktop Entry]
Name=${preset.appName}
Comment=${preset.description}
Exec=${linCfg.binaryName}
Icon=icon
Terminal=false
Type=Application
Categories=${linCfg.category};
`,
    );
    if (buildOpts.includeBuildGuide) {
      zip.file(
        'BUILD_LINUX.md',
        `# Compilar Linux (${linCfg.packaging}) — ${preset.appName}

Binário configurado: \`${linCfg.binaryName}\`
Arquitetura: \`${linCfg.arch}\` | Formato: \`${linCfg.packaging}\` | Categoria: \`${linCfg.category}\`

## Passos para gerar o pacote Linux real
1. Instale Node.js 18+.
2. Execute:
   \`\`\`bash
   npm install
   npm run build
   \`\`\`
3. O executável (\`AppImage\` / \`.deb\` / \`.tar.gz\`) será gerado na pasta \`dist/\`.
`,
      );
    }
  } else {
    zip.file(
      'entitlements.mac.plist',
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-jit</key><true/>
</dict>
</plist>
`,
    );
    if (buildOpts.includeBuildGuide) {
      zip.file(
        'BUILD_MACOS.md',
        `# Compilar macOS (.APP / .DMG) — ${preset.appName}

Bundle ID: \`${preset.macos.bundleId}\`
Arquitetura: \`${preset.macos.arch}\` | macOS mínimo: \`${preset.macos.minMacVersion}\`

## Passos (em macOS)
1. \`npm install\`
2. \`npm run build\`
3. O instalador \`.dmg\` e o bundle \`.app\` serão gerados na pasta \`dist/\`.
`,
      );
    }
  }
}

export async function runPresetExport(project: Project, preset: ExportPreset): Promise<ExportResult> {
  const build = getPresetBuildOptions(preset);
  const slug = safeFileName(preset.appName || project.name);
  const html = buildPlayableHtml(project, preset);
  if (preset.platform === 'web' && !preset.web.pwaManifest && !preset.web.offlineCache) {
    const filename = `${slug}-web.html`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    downloadBlob(blob, filename);
    return { filename, sizeBytes: blob.size, fileCount: 1, isZip: false };
  }

  const zip = new JSZip();
  zip.file('export.preset.json', JSON.stringify(preset, null, 2));

  if (preset.platform === 'web') {
    zip.file('index.html', html);
    if (build.includeProjectJson) zip.file('project.json', JSON.stringify(project, null, 2));
    if (preset.web.pwaManifest) zip.file('manifest.webmanifest', buildWebManifest(preset));
    if (preset.web.offlineCache) zip.file('sw.js', buildServiceWorker());
    addIcon(zip, 'icon.png', preset.iconDataUrl);
  } else {
    zip.file('game/index.html', html);
    if (build.includeProjectJson) zip.file('game/project.json', JSON.stringify(project, null, 2));
    if (preset.platform === 'android') addAndroidFiles(zip, preset);
    else if (preset.platform === 'ios') addIosFiles(zip, preset);
    else addDesktopFiles(zip, preset, preset.platform);
  }

  const compression = build.compression === 'store' ? 'STORE' : 'DEFLATE';
  const compressionOptions =
    build.compression === 'max' ? { level: 9 } : build.compression === 'balanced' ? { level: 6 } : undefined;
  const blob = await zip.generateAsync({ type: 'blob', compression, compressionOptions });
  const suffix =
    preset.platform === 'android'
      ? `android-${preset.android.format}`
      : preset.platform;
  const filename = `${slug}-${suffix}.zip`;
  const fileCount = Object.values(zip.files).filter((f) => !f.dir).length;
  downloadBlob(blob, filename);
  return { filename, sizeBytes: blob.size, fileCount, isZip: true };
}

export function downloadPresetJson(preset: ExportPreset) {
  const slug = safeFileName(preset.name || preset.appName || 'preset');
  downloadBlob(
    new Blob([JSON.stringify(preset, null, 2)], { type: 'application/json' }),
    `${slug}.export.json`,
  );
}
