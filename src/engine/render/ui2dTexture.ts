import type { Project, SceneObject } from '../../types';

const UI2D_CANVAS_DPI = 2;
const UI2D_MAX_TEX_DIM = 1024;
const imageElementCache = new Map<string, { img: HTMLImageElement; loaded: boolean; failed: boolean }>();

function getCachedImage(dataUrl: string, onLoad?: () => void): HTMLImageElement | null {
  if (!dataUrl) return null;
  let entry = imageElementCache.get(dataUrl);
  if (!entry) {
    const img = new Image();
    const next = { img, loaded: false, failed: false };
    img.onload = () => {
      next.loaded = true;
      onLoad?.();
    };
    img.onerror = () => {
      next.failed = true;
    };
    img.src = dataUrl;
    imageElementCache.set(dataUrl, next);
    entry = next;
  }
  return entry.loaded && !entry.failed ? entry.img : null;
}

function drawRoundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  if (radius <= 0.5) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const rawParagraphs = (text ?? '').split(/\r?\n/);
  const lines: string[] = [];
  for (const para of rawParagraphs) {
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!word) continue;
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth || !current) {
        current = test;
      } else {
        lines.push(current);
        current = word;
      }
    }
    lines.push(current);
  }
  return lines.length ? lines : [''];
}

export function getUi2DRenderSignature(
  obj: SceneObject,
  project: Project,
  widthPx: number,
  heightPx: number,
): string {
  const d = obj.ui2d;
  if (!d) return '';
  const tex = d.textureId ? project.textures.find((t) => t.id === d.textureId) : undefined;
  const imgEntry = tex?.dataUrl ? imageElementCache.get(tex.dataUrl) : undefined;
  return JSON.stringify({
    w: Math.round(widthPx),
    h: Math.round(heightPx),
    kind: d.kind,
    text: d.text ?? '',
    placeholder: d.placeholder ?? '',
    value: d.value ?? 0,
    min: d.min ?? 0,
    max: d.max ?? 100,
    showPercentage: d.showPercentage !== false,
    checked: Boolean(d.checked),
    textureId: d.textureId ?? '',
    texLoaded: Boolean(imgEntry?.loaded),
    objectFit: d.objectFit ?? 'contain',
    padding: d.padding ?? 8,
    fontSize: d.fontSize ?? 14,
    fontWeight: d.fontWeight ?? 500,
    textAlign: d.textAlign ?? 'left',
    textColor: d.textColor ?? '#f1f5f9',
    bgColor: d.bgColor ?? 'transparent',
    fillColor: d.fillColor ?? '#6366f1',
    borderColor: d.borderColor ?? 'transparent',
    borderWidth: d.borderWidth ?? 0,
    borderRadius: d.borderRadius ?? 0,
    opacity: d.opacity ?? 1,
  });
}

export function renderUi2DToCanvas(
  canvas: HTMLCanvasElement,
  obj: SceneObject,
  project: Project,
  widthPx: number,
  heightPx: number,
  onAsyncReady?: () => void,
): void {
  const d = obj.ui2d;
  if (!d) return;

  const logicalW = Math.max(16, Math.round(widthPx));
  const logicalH = Math.max(16, Math.round(heightPx));
  const scale = Math.min(
    UI2D_CANVAS_DPI,
    UI2D_MAX_TEX_DIM / Math.max(1, logicalW),
    UI2D_MAX_TEX_DIM / Math.max(1, logicalH),
  );
  const pixelW = Math.max(16, Math.round(logicalW * scale));
  const pixelH = Math.max(16, Math.round(logicalH * scale));

  if (canvas.width !== pixelW || canvas.height !== pixelH) {
    canvas.width = pixelW;
    canvas.height = pixelH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.clearRect(0, 0, pixelW, pixelH);
  ctx.scale(pixelW / logicalW, pixelH / logicalH);

  const w = logicalW;
  const h = logicalH;
  const bw = Math.max(0, d.borderWidth ?? 0);
  const radius = Math.max(0, d.borderRadius ?? 0);
  const inset = bw * 0.5;
  const bg = d.bgColor ?? 'transparent';
  const hasVisibleBg = Boolean(bg && bg !== 'transparent' && bg !== 'rgba(0,0,0,0)');
  const hasVisibleBorder = bw > 0 && d.borderColor && d.borderColor !== 'transparent';

  // Background fill & clipping
  drawRoundedRectPath(ctx, inset, inset, Math.max(1, w - bw), Math.max(1, h - bw), radius);
  if (hasVisibleBg) {
    ctx.fillStyle = bg;
    ctx.fill();
  }

  ctx.save();
  drawRoundedRectPath(ctx, inset, inset, Math.max(1, w - bw), Math.max(1, h - bw), radius);
  ctx.clip();

  const fontSize = Math.max(8, d.fontSize ?? 14);
  const fontWeight = d.fontWeight ?? 500;
  ctx.font = `${fontWeight} ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
  ctx.textBaseline = 'middle';

  const min = d.min ?? 0;
  const max = d.max ?? 100;
  const val = d.value ?? 0;
  const pct = max > min ? Math.max(0, Math.min(1, (val - min) / (max - min))) : 0;

  switch (d.kind) {
    case 'label': {
      ctx.fillStyle = d.textColor ?? '#f1f5f9';
      const padX = 4;
      const lines = wrapLines(ctx, d.text ?? 'Texto', Math.max(16, w - padX * 2));
      const lineH = fontSize * 1.25;
      const startY = h * 0.5 - ((lines.length - 1) * lineH) * 0.5;
      const align = d.textAlign ?? 'left';
      ctx.textAlign = align;
      const tx = align === 'center' ? w * 0.5 : align === 'right' ? w - padX : padX;
      lines.forEach((line, idx) => {
        ctx.fillText(line, tx, startY + idx * lineH);
      });
      break;
    }

    case 'button': {
      ctx.fillStyle = d.textColor ?? '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText(d.text ?? 'Botão', w * 0.5, h * 0.5);
      break;
    }

    case 'progress_bar': {
      const fillW = Math.round(w * pct);
      if (fillW > 0) {
        ctx.fillStyle = d.fillColor ?? '#22c55e';
        ctx.fillRect(0, 0, fillW, h);
      }
      if (d.showPercentage !== false) {
        ctx.fillStyle = d.textColor ?? '#f8fafc';
        ctx.font = `700 ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = 3;
        ctx.fillText(`${Math.round(pct * 100)}%`, w * 0.5, h * 0.5);
        ctx.shadowBlur = 0;
      }
      break;
    }

    case 'texture_rect': {
      const tex = d.textureId ? project.textures.find((t) => t.id === d.textureId) : undefined;
      const img = tex?.dataUrl ? getCachedImage(tex.dataUrl, onAsyncReady) : null;
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        const fit = d.objectFit ?? 'contain';
        if (fit === 'fill') {
          ctx.drawImage(img, 0, 0, w, h);
        } else {
          const s = fit === 'cover' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
          const dw = iw * s;
          const dh = ih * s;
          ctx.drawImage(img, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        }
      } else {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
        ctx.font = '500 11px Inter, ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(tex ? 'Carregando textura…' : 'Selecione uma textura', w * 0.5, h * 0.5);
      }
      break;
    }

    case 'line_edit': {
      const padX = Math.max(4, d.padding ?? 10);
      const hasVal = Boolean(d.text && d.text.length > 0);
      ctx.fillStyle = hasVal ? (d.textColor ?? '#f1f5f9') : 'rgba(148, 163, 184, 0.7)';
      ctx.textAlign = 'left';
      ctx.fillText(hasVal ? (d.text ?? '') : (d.placeholder ?? 'Digite aqui...'), padX, h * 0.5);
      break;
    }

    case 'check_box': {
      const boxSize = Math.min(18, Math.max(12, h - 8));
      const bx = 4;
      const by = (h - boxSize) * 0.5;
      drawRoundedRectPath(ctx, bx, by, boxSize, boxSize, 4);
      ctx.fillStyle = d.checked ? (d.fillColor ?? '#6366f1') : 'rgba(15, 23, 42, 0.75)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = d.checked ? (d.fillColor ?? '#6366f1') : '#64748b';
      ctx.stroke();
      if (d.checked) {
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 11px Inter, ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('✓', bx + boxSize * 0.5, by + boxSize * 0.52);
      }
      ctx.fillStyle = d.textColor ?? '#e2e8f0';
      ctx.font = `${fontWeight} ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText(d.text ?? 'Ativado', bx + boxSize + 8, h * 0.5);
      break;
    }

    case 'slider': {
      const padX = 8;
      const trackW = Math.max(20, w - padX * 2);
      const trackH = 6;
      const ty = (h - trackH) * 0.5;
      drawRoundedRectPath(ctx, padX, ty, trackW, trackH, 3);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.fill();

      const fillW = trackW * pct;
      if (fillW > 0) {
        drawRoundedRectPath(ctx, padX, ty, fillW, trackH, 3);
        ctx.fillStyle = d.fillColor ?? '#6366f1';
        ctx.fill();
      }
      const knobX = padX + fillW;
      const knobY = h * 0.5;
      ctx.beginPath();
      ctx.arc(knobX, knobY, 7, 0, Math.PI * 2);
      ctx.fillStyle = d.fillColor ?? '#6366f1';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      break;
    }

    case 'mobile_joystick': {
      const cx = w * 0.5;
      const cy = h * 0.5;
      const r = Math.max(8, Math.min(w, h) * 0.48);
      ctx.beginPath();
      ctx.arc(cx, cy, r - 4, 0, Math.PI * 2);
      ctx.strokeStyle = d.borderColor ?? '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();

      const kr = r * (d.knobScale ?? 0.44);
      ctx.beginPath();
      ctx.arc(cx, cy, kr, 0, Math.PI * 2);
      ctx.fillStyle = d.knobColor ?? '#4a4e57';
      ctx.fill();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      break;
    }

    case 'mobile_vertical': {
      const cx = w * 0.5;
      const r = Math.max(8, Math.min(w * 0.46, h * 0.22));
      const topY = r + 2;
      const botY = h - r - 2;
      for (const [cy, dir] of [[topY, -1], [botY, 1]] as const) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = d.bgColor ?? 'rgba(24,26,32,0.9)';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.beginPath();
        const s = r * 0.45;
        ctx.moveTo(cx, cy + dir * s);
        ctx.lineTo(cx - s * 0.85, cy - dir * s * 0.65);
        ctx.lineTo(cx + s * 0.85, cy - dir * s * 0.65);
        ctx.closePath();
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
      break;
    }

    case 'mobile_axis_pad': {
      const cx = w * 0.5;
      const cy = h * 0.5;
      const r = Math.min(w, h) * 0.34;
      const pts = [
        { dx: 0, dy: -r, c: '#84cc16', label: 'Y' },
        { dx: r * 0.88, dy: r * 0.4, c: '#ef4444', label: 'X' },
        { dx: -r * 0.88, dy: r * 0.4, c: '#3b82f6', label: 'Z' },
      ];
      for (const p of pts) {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + p.dx, cy + p.dy);
        ctx.strokeStyle = p.c;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx + p.dx, cy + p.dy, Math.max(7, r * 0.28), 0, Math.PI * 2);
        ctx.fillStyle = p.c;
        ctx.fill();
        ctx.fillStyle = '#0b0f17';
        ctx.font = `700 ${Math.max(9, Math.round(r * 0.32))}px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(p.label, cx + p.dx, cy + p.dy);
      }
      break;
    }

    default: {
      // Containers & ColorRect: if completely transparent without border, draw a faint dashed frame so it remains visible in 3D
      if (!hasVisibleBg && !hasVisibleBorder) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(2, 2, Math.max(1, w - 4), Math.max(1, h - 4));
        ctx.setLineDash([]);
      }
      break;
    }
  }

  ctx.restore();

  if (hasVisibleBorder) {
    drawRoundedRectPath(ctx, inset, inset, Math.max(1, w - bw), Math.max(1, h - bw), radius);
    ctx.lineWidth = bw;
    ctx.strokeStyle = d.borderColor!;
    ctx.stroke();
  }

  ctx.restore();
}
