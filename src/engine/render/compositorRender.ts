import type { CompositorState } from '../../types';

export function hasActiveCompositor(comp?: CompositorState | null): boolean {
  if (!comp) return false;
  const g = comp.grade;
  if (
    Math.abs((g.exposure ?? 1) - 1) > 0.01 ||
    Math.abs((g.contrast ?? 1) - 1) > 0.01 ||
    Math.abs((g.saturation ?? 1) - 1) > 0.01 ||
    Math.abs(g.hue ?? 0) > 0.5 ||
    (g.vignette ?? 0) > 0.01
  ) {
    return true;
  }
  const hasOverlayOrCustomBg = comp.layers.some((l) => {
    if (!l.visible) return false;
    if (l.kind === 'image' || l.kind === 'text') return true;
    if (l.kind === 'viewport') {
      return l.opacity < 0.99 || l.x !== 0 || l.y !== 0 || l.scale !== 1 || l.rotation !== 0 || l.blend !== 'source-over';
    }
    return false;
  });
  return hasOverlayOrCustomBg;
}

export async function preloadCompositorImages(
  comp: CompositorState,
  cache: Map<string, HTMLImageElement>,
): Promise<void> {
  const urls = new Set<string>();
  for (const l of comp.layers) {
    if (l.visible && l.kind === 'image' && l.imageUrl) urls.add(l.imageUrl);
  }
  await Promise.all(
    [...urls].map(
      (url) =>
        new Promise<void>((resolve) => {
          const cached = cache.get(url);
          if (cached && cached.complete) {
            resolve();
            return;
          }
          const img = new Image();
          img.onload = () => {
            cache.set(url, img);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = url;
        }),
    ),
  );
}

export function composeFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  viewportSource: HTMLCanvasElement | HTMLImageElement | null,
  comp: CompositorState,
  imageCache: Map<string, HTMLImageElement>,
) {
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.filter = `brightness(${comp.grade.exposure}) contrast(${comp.grade.contrast}) saturate(${comp.grade.saturation}) hue-rotate(${comp.grade.hue}deg)`;

  for (const layer of comp.layers) {
    if (!layer.visible) continue;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
    ctx.globalCompositeOperation = layer.blend;
    ctx.translate(width / 2 + layer.x, height / 2 + layer.y);
    ctx.rotate((layer.rotation * Math.PI) / 180);
    ctx.scale(layer.scale, layer.scale);

    if (layer.kind === 'solid') {
      const grad = ctx.createLinearGradient(0, -height / 2, 0, height / 2);
      grad.addColorStop(0, layer.color ?? '#0b1020');
      grad.addColorStop(1, layer.colorB ?? layer.color ?? '#0b1020');
      ctx.fillStyle = grad;
      ctx.fillRect(-width / 2, -height / 2, width, height);
    } else if (layer.kind === 'viewport' && viewportSource) {
      ctx.drawImage(viewportSource, -width / 2, -height / 2, width, height);
    } else if (layer.kind === 'image' && layer.imageUrl) {
      const img = imageCache.get(layer.imageUrl);
      if (img && img.complete && img.width > 0 && img.height > 0) {
        const s = Math.min(width / img.width, height / img.height);
        ctx.drawImage(img, (-img.width * s) / 2, (-img.height * s) / 2, img.width * s, img.height * s);
      }
    } else if (layer.kind === 'text') {
      ctx.fillStyle = layer.color ?? '#ffffff';
      ctx.font = `700 ${layer.fontSize ?? 42}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(layer.text ?? 'Texto 2D', 0, 0);
    }
    ctx.restore();
  }
  ctx.restore();

  if (comp.grade.vignette > 0.01) {
    const g = ctx.createRadialGradient(width / 2, height / 2, width * 0.2, width / 2, height / 2, width * 0.72);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${Math.min(0.9, comp.grade.vignette)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }
}
