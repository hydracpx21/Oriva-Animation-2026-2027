import JSZip from 'jszip';
import type { ExportPlatform, ExportPreset, Project } from '../../types';
import { downloadBlob, safeFileName, uid } from '../../lib/utils';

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

export function createDefaultPreset(platform: ExportPlatform, project: Project): ExportPreset {
  const slug = safeFileName(project.name || 'meu-jogo').replace(/[^a-z0-9]/g, '') || 'meujogo';
  const pkgId = `com.orvia.${slug}`;
  const is2d = project.engineMode === '2d';
  return {
    id: uid('exp_'),
    name: `${PLATFORM_META[platform].label}${platform === 'android' ? ' (APK)' : ''}`,
    platform,
    appName: project.name || 'Meu Jogo',
    versionName: '1.0.0',
    versionCode: 1,
    description: `${project.name} — construído na Orvia Engine (${is2d ? '2D' : '3D'}).`,
    author: 'Orvia Developer',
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
  for (const m of project.materials) matColor.set(m.id, m.color);
  return {
    name: project.name,
    engineMode: project.engineMode === '2d' ? '2d' : '3d',
    physics: project.physics,
    environment: {
      colorA: project.environment.colorA,
      colorB: project.environment.colorB,
      gridVisible: project.environment.gridVisible,
      groundVisible: project.environment.groundVisible,
    },
    objects: project.objects
      .filter((o) => o.visible !== false && o.kind === 'mesh' && o.mesh)
      .map((o) => ({
        name: o.name,
        position: o.transform.position,
        rotation: o.transform.rotation,
        scale: o.transform.scale,
        color: (o.mesh?.materialId && matColor.get(o.mesh.materialId)) || '#94a3b8',
        positions: o.mesh!.positions,
        faces: o.mesh!.faces,
      })),
  };
}

/**
 * Generates a 100% standalone, offline-runnable HTML5 game player file
 * containing the project's actual mesh geometry, materials, camera mode, and controls.
 */
export function buildPlayableHtml(project: Project, preset: ExportPreset): string {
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
  const canvasStyle = preset.web.scaling === 'fixed'
    ? `width:${Math.max(320, preset.web.width)}px;height:${Math.max(200, preset.web.height)}px;max-width:100vw;max-height:100vh;`
    : `width:100vw;height:100vh;`;

  return `<!doctype html>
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
    .hud { position: fixed; top: 12px; left: 12px; display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 6px; background: rgba(9,12,18,0.68); border: 1px solid rgba(255,255,255,0.12); font-size: 12px; pointer-events: none; }
    .fs-btn { position: fixed; top: 12px; right: 12px; height: 32px; padding: 0 11px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.2); background: rgba(9,12,18,0.72); color: #f8fafc; font-size: 11.5px; cursor: pointer; }
    .touch-hint { position: fixed; bottom: 12px; left: 50%; transform: translateX(-50%); padding: 5px 10px; border-radius: 6px; background: rgba(9,12,18,0.6); font-size: 11px; color: #cbd5e1; pointer-events: none; }
  </style>
</head>
<body>
  <canvas id="game"></canvas>
  <div class="hud"><strong>${title}</strong><span>· ${project.engineMode === '2d' ? '2D' : '3D'}</span></div>
  ${preset.web.fullscreenButton ? `<button class="fs-btn" id="fs">Tela cheia</button>` : ''}
  ${preset.web.touchControls ? `<div class="touch-hint">Arraste para girar/mover · Roda/pinça para zoom · WASD para câmera</div>` : ''}
  <script>
    const SCENE = ${sceneJson};
    ${swScript}
    const canvas = document.getElementById('game');
    const ctx = canvas.getContext('2d');
    const fsBtn = document.getElementById('fs');
    if (fsBtn) fsBtn.addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen?.();
      else document.documentElement.requestFullscreen?.();
    });

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const r = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    window.addEventListener('resize', resize);
    resize();

    let yaw = SCENE.engineMode === '2d' ? 0 : 0.72;
    let pitch = SCENE.engineMode === '2d' ? 0 : 0.42;
    let zoom = SCENE.engineMode === '2d' ? 88 : 9;
    let panX = 0, panY = 0;
    let drag = null;
    const keys = new Set();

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
    window.addEventListener('keydown', (e) => keys.add(e.key.toLowerCase()));
    window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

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

    function hexShade(hex, k) {
      const n = parseInt((hex || '#94a3b8').replace('#', ''), 16);
      const r = Math.min(255, Math.max(0, Math.round(((n >> 16) & 255) * k)));
      const g = Math.min(255, Math.max(0, Math.round(((n >> 8) & 255) * k)));
      const b = Math.min(255, Math.max(0, Math.round((n & 255) * k)));
      return 'rgb(' + r + ',' + g + ',' + b + ')';
    }

    function draw() {
      const speed = 3;
      if (keys.has('w')) panY += speed;
      if (keys.has('s')) panY -= speed;
      if (keys.has('a')) panX += speed;
      if (keys.has('d')) panX -= speed;

      const r = canvas.getBoundingClientRect();
      const w = r.width, h = r.height;
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, SCENE.environment.colorA || '#1a2232');
      grad.addColorStop(1, SCENE.environment.colorB || '#0b0f17');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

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

      const tris = [];
      for (const o of SCENE.objects) {
        const pos = o.positions || [];
        const world = [];
        for (let i = 0; i < pos.length; i++) {
          const s = [pos[i][0] * o.scale[0], pos[i][1] * o.scale[1], pos[i][2] * o.scale[2]];
          const rot = rotXYZ(s, o.rotation);
          world.push([rot[0] + o.position[0], rot[1] + o.position[1], rot[2] + o.position[2]]);
        }
        for (const f of o.faces || []) {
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
          const light = Math.max(0.28, Math.min(1.15, (nx / nl) * 0.35 + (ny / nl) * 0.65 + (nz / nl) * 0.45 + 0.4));
          tris.push({ proj, z, fill: hexShade(o.color, light) });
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
        ctx.strokeStyle = 'rgba(0,0,0,0.22)';
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }

      if (!SCENE.objects.length) {
        ctx.fillStyle = 'rgba(203,213,225,0.65)';
        ctx.font = '13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Cena vazia exportada da Orvia Engine', w / 2, h / 2);
      }
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  </script>
</body>
</html>`;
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
  return `const CACHE = 'orvia-game-v1';
const ASSETS = ['./', './index.html', './project.json'];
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
            storeFile file(System.getenv("ORVIA_KEYSTORE_PATH") ?: "${a.keystorePath}")
            storePassword System.getenv("ORVIA_KEYSTORE_PASSWORD") ?: ""
            keyAlias System.getenv("ORVIA_KEY_ALIAS") ?: "${a.keystoreAlias}"
            keyPassword System.getenv("ORVIA_KEY_PASSWORD") ?: ""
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
   - \`ORVIA_KEYSTORE_PATH\` (padrão: \`${a.keystorePath}\`)
   - \`ORVIA_KEYSTORE_PASSWORD\`
   - \`ORVIA_KEY_ALIAS\` (padrão: \`${a.keystoreAlias}\`)
   - \`ORVIA_KEY_PASSWORD\`
4. Gere o arquivo final:
   - **APK:** \`cd android && ./gradlew assembleRelease\`
   - **AAB (Play Store):** \`cd android && ./gradlew bundleRelease\`
`,
  );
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

function addDesktopFiles(zip: JSZip, preset: ExportPreset, platform: 'windows' | 'macos') {
  const isWin = platform === 'windows';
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
  win.loadFile(path.join(__dirname, 'game', 'index.html'));
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
`;

  const electronBuilder = isWin
    ? {
        appId: `com.orvia.${safeFileName(preset.appName)}`,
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
          build: isWin ? 'electron-builder --win' : 'electron-builder --mac',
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
    zip.file(
      'BUILD_WINDOWS.md',
      `# Compilar Windows (.EXE) — ${preset.appName}

Binário configurado: \`${preset.windows.binaryName}\`
Arquitetura: \`${preset.windows.arch}\` | Empacotamento: \`${preset.windows.packaging}\`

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

export async function runPresetExport(project: Project, preset: ExportPreset): Promise<string> {
  const slug = safeFileName(preset.appName || project.name);
  const html = buildPlayableHtml(project, preset);

  if (preset.platform === 'web' && !preset.web.pwaManifest && !preset.web.offlineCache) {
    const filename = `${slug}-web.html`;
    downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), filename);
    return filename;
  }

  const zip = new JSZip();
  zip.file('export.preset.json', JSON.stringify(preset, null, 2));

  if (preset.platform === 'web') {
    zip.file('index.html', html);
    zip.file('project.json', JSON.stringify(project, null, 2));
    if (preset.web.pwaManifest) zip.file('manifest.webmanifest', buildWebManifest(preset));
    if (preset.web.offlineCache) zip.file('sw.js', buildServiceWorker());
    addIcon(zip, 'icon.png', preset.iconDataUrl);
  } else {
    zip.file('game/index.html', html);
    zip.file('game/project.json', JSON.stringify(project, null, 2));
    if (preset.platform === 'android') addAndroidFiles(zip, preset);
    else if (preset.platform === 'ios') addIosFiles(zip, preset);
    else addDesktopFiles(zip, preset, preset.platform);
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const suffix =
    preset.platform === 'android'
      ? `android-${preset.android.format}`
      : preset.platform;
  const filename = `${slug}-${suffix}.zip`;
  downloadBlob(blob, filename);
  return filename;
}

export function downloadPresetJson(preset: ExportPreset) {
  const slug = safeFileName(preset.name || preset.appName || 'preset');
  downloadBlob(
    new Blob([JSON.stringify(preset, null, 2)], { type: 'application/json' }),
    `${slug}.export.json`,
  );
}
