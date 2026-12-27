import { getStorageFolderName, listProjects } from '../../storage/projectStorage';
import { cinematicAudio } from '../../audio/cinematicAudio';
import { useAuthStore } from '../../store/authStore';

const OFFICIAL_ASSETS = [
  '/assets/orvia-logo.png',
  '/assets/orvia-crest.png',
];

function decodeImage(src: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => undefined).finally(resolve);
      } else {
        resolve();
      }
    };
    img.onerror = () => resolve();
    img.src = src;
  });
}

async function waitForFonts(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  await Promise.race([
    document.fonts.ready.then(() => undefined).catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, 2200)),
  ]);
}

async function probeThreeAndWebGL(): Promise<void> {
  try {
    await import('three');
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_lose_context');
      ext?.loseContext();
    }
  } catch {
    // Non-fatal fallback handled by Viewport
  }
}

function nextPaintFrames(count = 2): Promise<void> {
  return new Promise((resolve) => {
    let remaining = count;
    const step = () => {
      remaining -= 1;
      if (remaining <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

export async function runBootTasks(signal?: AbortSignal): Promise<void> {
  await Promise.all([
    Promise.all(OFFICIAL_ASSETS.map(decodeImage)),
    waitForFonts(),
    listProjects().catch(() => []),
    useAuthStore.getState().fetchMe().catch(() => null),
    probeThreeAndWebGL(),
  ]);
  if (signal?.aborted) return;
  await nextPaintFrames(1);
}

export async function runRevealTasks(signal?: AbortSignal): Promise<void> {
  await Promise.all([
    Promise.all(OFFICIAL_ASSETS.map(decodeImage)),
    listProjects().catch(() => []),
    getStorageFolderName().catch(() => null),
    import('three').catch(() => undefined),
  ]);
  cinematicAudio.prime();
  if (signal?.aborted) return;
  await nextPaintFrames(2);
}

export async function runTransitionTasks(
  mode: 'open' | 'close' | 'logout' | 'shutdown',
  signal?: AbortSignal,
): Promise<void> {
  const tasks: Promise<unknown>[] = [
    waitForFonts(),
    Promise.all(OFFICIAL_ASSETS.map(decodeImage)),
  ];
  if (mode === 'open') {
    tasks.push(
      probeThreeAndWebGL(),
      listProjects().catch(() => []),
      getStorageFolderName().catch(() => null),
    );
  } else if (mode === 'close') {
    tasks.push(
      listProjects().catch(() => []),
      getStorageFolderName().catch(() => null),
    );
  } else if (mode === 'logout') {
    tasks.push(useAuthStore.getState().logout().catch(() => undefined));
  }
  await Promise.all(tasks);
  cinematicAudio.prime();
  if (signal?.aborted) return;
  await nextPaintFrames(2);
}
