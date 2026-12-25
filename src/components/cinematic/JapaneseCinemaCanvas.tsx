import { useEffect, useRef } from 'react';
import { useSettings } from '../../settings/settingsStore';

interface Mote {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  rot: number;
  vRot: number;
  petal: boolean;
  tint: 'moon' | 'sakura' | 'warm';
}

interface Ripple {
  born: number;
}

function isReducedMotion(settingReduce: boolean): boolean {
  if (settingReduce) return true;
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function JapaneseCinemaCanvas({ mode = 'boot' }: { mode?: 'boot' | 'reveal' }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const settingReduce = useSettings((s) => s.reduceMotion);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = isReducedMotion(settingReduce);
    const count = mode === 'boot' ? 32 : 18;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let startTime = performance.now();
    const ripples: Ripple[] = [{ born: 1.05 }];

    const motes: Mote[] = Array.from({ length: count }, (_, i) => {
      const z = 0.35 + ((i * 23) % 65) / 100;
      const petal = i % 4 === 0;
      const tint: Mote['tint'] = i % 5 === 0 ? 'sakura' : i % 3 === 0 ? 'warm' : 'moon';
      return {
        x: Math.random(),
        y: Math.random(),
        z,
        vx: (0.005 + Math.random() * 0.009) * z,
        vy: (petal ? 0.009 + Math.random() * 0.011 : -(0.002 + Math.random() * 0.006)) * z,
        size: (petal ? 3.0 + Math.random() * 3.4 : 0.9 + Math.random() * 1.6) * (0.65 + z * 0.45),
        alpha: (0.1 + Math.random() * 0.32) * (0.45 + z * 0.55),
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.65,
        petal,
        tint,
      };
    });

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width || window.innerWidth);
      height = Math.max(1, rect.height || window.innerHeight);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawLightAtmosphere = (elapsed: number) => {
      ctx.clearRect(0, 0, width, height);
      const cx = width * 0.5;
      const cy = height * 0.5;
      const maxDim = Math.max(width, height);

      // Soft warm Japanese crimson-amber ambient glow off-axis
      const driftX = reduced ? 0 : Math.sin(elapsed * 0.25) * width * 0.03;
      const warmGlow = ctx.createRadialGradient(
        width * 0.64 + driftX,
        height * 0.4,
        0,
        width * 0.64 + driftX,
        height * 0.4,
        maxDim * 0.44,
      );
      warmGlow.addColorStop(0, 'rgba(218, 56, 72, 0.085)');
      warmGlow.addColorStop(0.55, 'rgba(139, 124, 255, 0.04)');
      warmGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = warmGlow;
      ctx.fillRect(0, 0, width, height);

      // Delicate komorebi diagonal shaft from upper-left
      ctx.save();
      const tilt = reduced ? 0.34 : 0.34 + Math.sin(elapsed * 0.18) * 0.02;
      ctx.translate(width * 0.24, -height * 0.12);
      ctx.rotate(tilt);
      const shaft = ctx.createLinearGradient(0, 0, 0, maxDim * 1.1);
      shaft.addColorStop(0, 'rgba(226, 234, 255, 0.065)');
      shaft.addColorStop(0.5, 'rgba(180, 200, 255, 0.022)');
      shaft.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = shaft;
      ctx.beginPath();
      ctx.moveTo(-width * 0.05, 0);
      ctx.lineTo(width * 0.07, 0);
      ctx.lineTo(width * 0.3, maxDim * 1.1);
      ctx.lineTo(-width * 0.2, maxDim * 1.1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Subtle single optical light ripple expanding cleanly as logo focuses
      if (!reduced && mode === 'boot') {
        for (const r of ripples) {
          const age = elapsed - r.born;
          if (age > 0 && age < 2.6) {
            const p = age / 2.6;
            const eased = 1 - Math.pow(1 - p, 3);
            const radius = maxDim * (0.08 + eased * 0.32);
            const alpha = (1 - p) * 0.11;
            ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }
    };

    const drawMote = (m: Mote, elapsed: number) => {
      const px = m.x * width;
      const py = m.y * height;
      const pulse = 0.7 + 0.3 * Math.sin(elapsed * 1.4 + m.phase);
      const alpha = m.alpha * pulse;
      const rgb = m.tint === 'sakura'
        ? '255, 198, 212'
        : m.tint === 'warm'
          ? '255, 232, 214'
          : '228, 236, 255';

      ctx.save();
      ctx.translate(px, py);

      if (m.petal) {
        ctx.rotate(m.rot + Math.sin(elapsed * 0.8 + m.phase) * 0.3);
        ctx.fillStyle = `rgba(${rgb}, ${alpha * 0.78})`;
        ctx.beginPath();
        ctx.moveTo(0, -m.size);
        ctx.bezierCurveTo(m.size * 0.9, -m.size * 0.36, m.size * 0.76, m.size * 0.7, 0, m.size);
        ctx.bezierCurveTo(-m.size * 0.76, m.size * 0.7, -m.size * 0.9, -m.size * 0.36, 0, -m.size);
        ctx.fill();
      } else {
        const radius = m.size * 3.0;
        const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
        glow.addColorStop(0, `rgba(${rgb}, ${alpha})`);
        glow.addColorStop(0.45, `rgba(${rgb}, ${alpha * 0.25})`);
        glow.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    };

    let prev = performance.now();
    const render = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      const elapsed = (now - startTime) / 1000;

      drawLightAtmosphere(elapsed);

      for (const m of motes) {
        if (!reduced) {
          m.x += (m.vx + Math.sin(elapsed * 0.45 + m.phase) * 0.003) * dt;
          m.y += m.vy * dt;
          m.rot += m.vRot * dt;
          if (m.x > 1.05) m.x = -0.05;
          if (m.x < -0.05) m.x = 1.05;
          if (m.y > 1.05) m.y = -0.05;
          if (m.y < -0.05) m.y = 1.05;
        }
        drawMote(m, elapsed);
      }

      if (!reduced) {
        rafId = requestAnimationFrame(render);
      }
    };

    resize();
    window.addEventListener('resize', resize);
    const onVisibility = () => {
      if (reduced) return;
      if (document.hidden) cancelAnimationFrame(rafId);
      else {
        prev = performance.now();
        rafId = requestAnimationFrame(render);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    startTime = performance.now();
    prev = startTime;
    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [mode, settingReduce]);

  return <canvas ref={canvasRef} className="ci-canvas" aria-hidden="true" />;
}
