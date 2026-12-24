class PlaybackClock {
  frame = 0;
  playing = false;
  fps = 30;
  speed = 1;
  start = 0;
  end = 120;
  loop = true;
  version = 0;

  onEnded: (() => void) | null = null;

  private listeners = new Set<() => void>();
  private raf = 0;
  private last = 0;
  private lastFrame = -1;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  getVersion = () => this.version;

  private emit() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  setRange(start: number, end: number) {
    this.start = Math.min(start, end);
    this.end = Math.max(start, end);
    if (this.frame < this.start) this.frame = this.start;
    if (this.frame > this.end) this.frame = this.end;
    this.emit();
  }

  setFps(fps: number) {
    this.fps = Math.max(1, fps);
    this.emit();
  }

  play() {
    if (this.playing) return;
    this.playing = true;
    this.last = performance.now();
    this.lastFrame = Math.floor(this.frame);
    const tick = (now: number) => {
      if (!this.playing) return;
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.frame += dt * this.fps * this.speed;
      if (this.frame > this.end) {
        if (this.loop) {
          this.frame = this.start + ((this.frame - this.start) % Math.max(1, this.end - this.start + 1));
        } else {
          this.frame = this.end;
          this.pause();
          this.onEnded?.();
          return;
        }
      }
      if (Math.floor(this.frame) !== this.lastFrame) {
        this.lastFrame = Math.floor(this.frame);
        this.emit();
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
    this.emit();
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.emit();
  }

  toggle() {
    if (this.playing) this.pause(); else this.play();
  }

  setFrame(frame: number, notify = true) {
    const f = Math.max(this.start, Math.min(this.end, frame));
    if (f === this.frame) return;
    this.frame = f;
    this.lastFrame = Math.floor(f);
    if (notify) this.emit();
  }

  step(delta: number) {
    this.pause();
    this.setFrame(Math.round(this.frame) + delta);
  }

  reset() {
    this.pause();
    this.setFrame(this.start);
  }
}

export const clock = new PlaybackClock();
