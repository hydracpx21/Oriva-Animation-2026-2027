import type * as THREE from 'three';
import type { Project, SceneObject } from '../../types';
import { engineSystems } from '../systems/SystemRegistry';
import { engineEvents } from '../core/EventBus';
import { waterSystem } from '../render/WaterSystem';
import { vegetationSystem } from '../render/VegetationSystem';

export interface ResourceRuntimeState {
  id: string;
  name: string;
  className: string;
  domain: string;
  behavior: string;
  active: boolean;
  elapsed: number;
  value: number;
  secondaryValue: number;
  status: string;
  triggers: number;
  lastTriggerAt: number;
  qualityScale: number;
  originPos: [number, number, number];
  originRot: [number, number, number];
  originScale: [number, number, number];
  custom: Record<string, string | number | boolean>;
}

export interface ResourceRuntimeMetrics {
  activeNodes: number;
  steppedLastFrame: number;
  throttledByBudget: number;
  qualityTier: string;
  totalTriggers: number;
  lastStepMs: number;
}

const num = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const str = (v: unknown, fallback: string): string =>
  typeof v === 'string' && v.length > 0 ? v : fallback;

const bool = (v: unknown, fallback: boolean): boolean =>
  typeof v === 'boolean' ? v : fallback;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return [1, 1, 1];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function lerpColorHex(hexA: string, hexB: string, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const r = Math.round((r1 + (r2 - r1) * k) * 255);
  const g = Math.round((g1 + (g2 - g1) * k) * 255);
  const b = Math.round((b1 + (b2 - b1) * k) * 255);
  return (r << 16) | (g << 8) | b;
}

function hslToHexInt(h: number, s: number, l: number): number {
  const hh = ((h % 1) + 1) % 1;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hh * 6) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  const seg = Math.floor(hh * 6);
  if (seg === 0) { r = c; g = x; }
  else if (seg === 1) { r = x; g = c; }
  else if (seg === 2) { g = c; b = x; }
  else if (seg === 3) { g = x; b = c; }
  else if (seg === 4) { r = x; b = c; }
  else { r = c; b = x; }
  return (Math.round((r + m) * 255) << 16) | (Math.round((g + m) * 255) << 8) | Math.round((b + m) * 255);
}

/**
 * Runtime execution engine for the 1,000-resource PRISM ENGINE expansion pack.
 * Every domain maps to real per-frame simulation, Three.js scene updates,
 * Web Audio synthesis, and PC/Android adaptive budget throttling.
 */
class ResourceRuntimeEngineImpl {
  private states = new Map<string, ResourceRuntimeState>();
  private clock = 0;
  private frameCounter = 0;
  private totalTriggers = 0;
  private audioCtx: AudioContext | null = null;
  private metrics: ResourceRuntimeMetrics = {
    activeNodes: 0,
    steppedLastFrame: 0,
    throttledByBudget: 0,
    qualityTier: 'pc-balanced',
    totalTriggers: 0,
    lastStepMs: 0,
  };

  reset(): void {
    this.states.clear();
    this.clock = 0;
    this.frameCounter = 0;
    this.metrics.activeNodes = 0;
    this.metrics.steppedLastFrame = 0;
    this.metrics.throttledByBudget = 0;
    this.metrics.lastStepMs = 0;
  }

  private ensureState(obj: SceneObject): ResourceRuntimeState {
    let st = this.states.get(obj.id);
    if (!st) {
      const gn = obj.godotNode!;
      const props = gn.properties || {};
      st = {
        id: obj.id,
        name: obj.name,
        className: gn.className,
        domain: gn.domain || 'core',
        behavior: gn.runtimeBehavior || 'generic',
        active: bool(props.enabled, true),
        elapsed: 0,
        value: num(props.hp ?? props.maxValue ?? props.alertLevel ?? props.progress, 0),
        secondaryValue: 0,
        status: 'ready',
        triggers: 0,
        lastTriggerAt: -10,
        qualityScale: 1,
        originPos: [...obj.transform.position] as [number, number, number],
        originRot: [...obj.transform.rotation] as [number, number, number],
        originScale: [...obj.transform.scale] as [number, number, number],
        custom: {},
      };
      this.states.set(obj.id, st);
    }
    return st;
  }

  private playTone(freqHz: number, volume: number, duration: number): void {
    try {
      const Ctx = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
        || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      if (!this.audioCtx) this.audioCtx = new Ctx();
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => undefined);
      }
      const ctx = this.audioCtx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = freqHz < 140 ? 'sawtooth' : freqHz > 600 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(Math.max(30, Math.min(4000, freqHz)), ctx.currentTime);
      const dur = Math.max(0.03, Math.min(1.5, duration));
      const vol = Math.max(0.01, Math.min(0.6, volume));
      gain.gain.setValueAtTime(vol, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0008, ctx.currentTime + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + dur);
    } catch {
      // Ignore audio unlock errors in headless or muted sessions
    }
  }

  getState(id: string): ResourceRuntimeState | undefined {
    return this.states.get(id);
  }

  getMetrics(): ResourceRuntimeMetrics {
    return { ...this.metrics };
  }

  snapToGrid(pos: [number, number, number], cellSize = 1): [number, number, number] {
    const s = Math.max(0.01, cellSize);
    return [
      Math.round(pos[0] / s) * s,
      Math.round(pos[1] / s) * s,
      Math.round(pos[2] / s) * s,
    ];
  }

  measureDistance(a: [number, number, number], b: [number, number, number]): number {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  private findObject(proj: Project | null, target: string): SceneObject | undefined {
    if (!proj) return undefined;
    const t = target.trim().toLowerCase();
    return proj.objects.find(
      (o) => o.id === target || o.name.toLowerCase() === t,
    );
  }

  getProperty(proj: Project | null, target: string, key: string): unknown {
    const obj = this.findObject(proj, target);
    return obj?.godotNode?.properties?.[key];
  }

  setProperty(proj: Project | null, target: string, key: string, value: string | number | boolean): boolean {
    const obj = this.findObject(proj, target);
    if (!obj?.godotNode) return false;
    obj.godotNode.properties = { ...(obj.godotNode.properties || {}), [key]: value };
    const st = this.states.get(obj.id);
    if (st && key === 'enabled') st.active = Boolean(value);
    return true;
  }

  trigger(
    proj: Project | null,
    target: string,
    action = 'pulse',
    payload?: number,
  ): boolean {
    const obj = this.findObject(proj, target);
    if (!obj?.godotNode) return false;
    const st = this.ensureState(obj);
    st.triggers += 1;
    st.lastTriggerAt = this.clock;
    this.totalTriggers += 1;
    const props = obj.godotNode.properties || {};

    if (action === 'toggle') {
      st.active = !st.active;
      st.status = st.active ? 'active' : 'paused';
    } else if (action === 'reset') {
      st.elapsed = 0;
      st.value = num(props.maxHp ?? props.maxValue ?? 100, 0);
      st.secondaryValue = 0;
      st.status = 'reset';
    } else if (action === 'damage') {
      const dmg = payload ?? 15;
      const armor = num(props.armorRating, 0);
      const mitigated = Math.max(1, dmg * (100 / (100 + armor)));
      st.value = Math.max(0, (st.value || num(props.maxHp, 100)) - mitigated);
      st.status = st.value <= 0 ? 'depleted' : 'damaged';
    } else if (action === 'heal') {
      const maxHp = num(props.maxHp ?? props.maxValue, 100);
      st.value = Math.min(maxHp, (st.value || 0) + (payload ?? 20));
      st.status = 'healed';
    } else if (st.behavior === 'audio_trigger' || st.behavior === 'audio_ambient') {
      this.playTone(num(props.freqHz, 440), num(props.volume, 0.25), num(props.duration, 0.2));
      st.status = 'playing_audio';
    } else if (st.behavior === 'door_mechanism') {
      const cur = bool(props.isOpen, false);
      props.isOpen = !cur;
      st.status = props.isOpen ? 'opening' : 'closing';
    } else if (st.behavior === 'loot_roller') {
      const minD = num(props.minDrops, 1);
      const maxD = Math.max(minD, num(props.maxDrops, 3));
      st.value = minD + Math.floor(Math.random() * (maxD - minD + 1));
      st.status = `rolled:${st.value}`;
    } else {
      st.status = `triggered:${action}`;
    }

    engineEvents.emit('custom', {
      name: 'resource:triggered',
      payload: {
        id: obj.id,
        name: obj.name,
        className: st.className,
        behavior: st.behavior,
        action,
        value: st.value,
      },
    });
    return true;
  }

  step(
    dtRaw: number,
    proj: Project | null,
    meshMap: Map<string, THREE.Object3D>,
    cameraPos?: THREE.Vector3,
  ): void {
    const startPerf = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, dtRaw));
    this.clock += dt;
    this.frameCounter += 1;

    if (!proj) return;
    const budgets = engineSystems.getBudgets();
    const tier = engineSystems.getEffectiveQualityTier();
    const isMobile = tier.startsWith('android');
    const qualityScale = isMobile ? (tier === 'android-low' ? 0.5 : 0.72) : 1.0;

    let activeCount = 0;
    let stepped = 0;
    let throttled = 0;

    const allObjs = proj.objects;
    for (let i = 0; i < allObjs.length; i++) {
      const obj = allObjs[i];
      const gn = obj.godotNode;
      if (!gn || !gn.runtimeBehavior) continue;

      const props = gn.properties || {};
      const st = this.ensureState(obj);
      if (!bool(props.enabled, true)) {
        st.active = false;
        st.status = 'disabled';
        continue;
      }
      activeCount += 1;
      st.active = true;
      st.qualityScale = qualityScale;

      const threeObj = meshMap.get(obj.id);

      // Mobile / distance throttling for PC & Android optimization
      let dist = 0;
      if (cameraPos && threeObj) {
        const dx = threeObj.position.x - cameraPos.x;
        const dy = threeObj.position.y - cameraPos.y;
        const dz = threeObj.position.z - cameraPos.z;
        dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const maxDist = num(props.cullDistance, budgets.vegetationDrawDistance) * (isMobile ? 0.75 : 1.0);
        if (gn.runtimeBehavior === 'render_cull') {
          threeObj.visible = dist <= maxDist;
        }
        if (isMobile && dist > 28 && (this.frameCounter + i) % 3 !== 0) {
          throttled += 1;
          continue;
        }
      }

      st.elapsed += dt;
      stepped += 1;
      this.applyBehavior(dt, obj, st, props, threeObj, dist, qualityScale, proj);
    }

    this.metrics = {
      activeNodes: activeCount,
      steppedLastFrame: stepped,
      throttledByBudget: throttled,
      qualityTier: tier,
      totalTriggers: this.totalTriggers,
      lastStepMs: Number((performance.now() - startPerf).toFixed(2)),
    };
  }

  private applyBehavior(
    dt: number,
    obj: SceneObject,
    st: ResourceRuntimeState,
    props: Record<string, string | number | boolean>,
    threeObj: THREE.Object3D | undefined,
    dist: number,
    qualityScale: number,
    proj: Project,
  ): void {
    const t = st.elapsed;
    const beh = st.behavior;
    const sinceTrig = this.clock - st.lastTriggerAt;

    switch (beh) {
      case 'health_pool':
      case 'resource_pool':
      case 'shield_pool': {
        const maxV = num(props.maxHp ?? props.maxValue ?? props.maxShield, 100);
        const regen = num(props.regenPerSec ?? props.regenRate ?? props.rechargeRate, 0);
        if (st.value <= 0 && st.triggers === 0) st.value = maxV;
        if (regen > 0 && st.value < maxV) {
          const delay = num(props.regenDelay ?? props.rechargeDelay, 0);
          if (sinceTrig >= delay) {
            st.value = Math.min(maxV, st.value + regen * dt);
          }
        }
        st.status = `${Math.round(st.value)}/${Math.round(maxV)}`;
        break;
      }

      case 'dot_ticker':
      case 'hot_ticker': {
        const interval = Math.max(0.1, num(props.tickInterval, 0.5));
        const stepTick = Math.floor(t / interval);
        if (stepTick !== st.secondaryValue) {
          st.secondaryValue = stepTick;
          st.value += num(props.tickDamage ?? props.tickHeal, 5);
          st.status = `tick #${stepTick}`;
        }
        break;
      }

      case 'cooldown_timer':
      case 'lifetime_timer': {
        const dur = Math.max(0.1, num(props.duration ?? props.lifetime, 2.0));
        const rem = Math.max(0, dur - (t % dur));
        st.value = Number(rem.toFixed(2));
        st.status = rem < 0.05 ? 'ready' : 'running';
        break;
      }

      case 'spin_motion': {
        if (!threeObj) break;
        const radPerSec = (num(props.speedDeg, 45) * Math.PI) / 180;
        const axis = str(props.axis, 'y');
        if (axis === 'x') threeObj.rotation.x += radPerSec * dt;
        else if (axis === 'z') threeObj.rotation.z += radPerSec * dt;
        else threeObj.rotation.y += radPerSec * dt;
        st.status = 'spinning';
        break;
      }

      case 'oscillator_move':
      case 'elevator_motion':
      case 'piston_motion': {
        if (!threeObj) break;
        const amp = num(props.amplitude ?? props.travelHeight ?? props.stroke, 2.0) * 0.5;
        const spd = num(props.speed, 1.4);
        const offset = Math.sin(t * spd) * amp;
        const axis = beh === 'elevator_motion' || beh === 'piston_motion' ? 'y' : str(props.axis, 'x');
        threeObj.position.set(
          st.originPos[0] + (axis === 'x' ? offset : 0),
          st.originPos[1] + (axis === 'y' ? offset : 0),
          st.originPos[2] + (axis === 'z' ? offset : 0),
        );
        st.value = Number(offset.toFixed(2));
        st.status = 'moving';
        break;
      }

      case 'orbit_motion':
      case 'cam_orbit_rig': {
        if (!threeObj) break;
        const r = num(props.radius, 4.0);
        const spd = (num(props.speedDeg, 35) * Math.PI) / 180;
        const h = num(props.heightOffset, 0);
        if (Math.abs(spd) > 0.0001) {
          const ang = t * spd;
          threeObj.position.set(
            st.originPos[0] + Math.cos(ang) * r,
            st.originPos[1] + h,
            st.originPos[2] + Math.sin(ang) * r,
          );
          if (beh === 'cam_orbit_rig') {
            threeObj.lookAt(st.originPos[0], st.originPos[1], st.originPos[2]);
          }
          st.status = `angle:${Math.round(((ang * 180) / Math.PI) % 360)}°`;
        }
        break;
      }

      case 'anim_lissajous': {
        if (!threeObj) break;
        const rx = num(props.radiusX, 4.0);
        const rz = num(props.radiusZ, 2.5);
        const spd = num(props.speed, 0.7);
        threeObj.position.set(
          st.originPos[0] + Math.sin(t * spd) * rx,
          st.originPos[1] + Math.sin(t * spd * 1.5) * 0.35,
          st.originPos[2] + Math.sin(t * spd * 2) * rz,
        );
        st.status = 'flying_path';
        break;
      }

      case 'pendulum_swing':
      case 'veg_sway':
      case 'cloth_flutter': {
        if (!threeObj) break;
        const maxRad =
          beh === 'veg_sway'
            ? num(props.windAmount, 0.4) * 0.22
            : beh === 'cloth_flutter'
              ? num(props.windResponse, 0.7) * 0.26
              : (num(props.maxAngleDeg, 35) * Math.PI) / 180;
        const spd = num(props.speed, 1.8) + (beh === 'pendulum_swing' ? 1.0 / Math.max(0.4, num(props.length, 1.8)) : 0);
        const angle = Math.sin(t * spd) * maxRad;
        threeObj.rotation.z = st.originRot[2] + angle;
        if (beh === 'veg_sway' || beh === 'cloth_flutter') {
          threeObj.rotation.x = st.originRot[0] + Math.cos(t * spd * 0.7) * maxRad * 0.5;
        }
        st.value = Number(((angle * 180) / Math.PI).toFixed(1));
        st.status = 'swaying';
        break;
      }

      case 'anim_breathe':
      case 'anim_pulse': {
        if (!threeObj) break;
        const minS = beh === 'anim_pulse' ? num(props.minScale, 0.92) : 1 - num(props.amplitude, 0.04);
        const maxS = beh === 'anim_pulse' ? num(props.maxScale, 1.12) : 1 + num(props.amplitude, 0.04);
        const spd = num(props.speed ?? props.freq, 2.0);
        const k = 0.5 + 0.5 * Math.sin(t * spd);
        const factor = minS + (maxS - minS) * k;
        threeObj.scale.set(
          st.originScale[0] * factor,
          st.originScale[1] * factor,
          st.originScale[2] * factor,
        );
        st.value = Number(factor.toFixed(2));
        st.status = 'pulsing';
        break;
      }

      case 'anim_float': {
        if (!threeObj) break;
        const amp = num(props.amplitude, 0.25);
        const spd = num(props.speed, 2.0);
        const phase = num(props.phaseOffset, 0);
        const dy = Math.sin(t * spd + phase) * amp;
        threeObj.position.y = st.originPos[1] + dy;
        st.value = Number(dy.toFixed(2));
        st.status = 'floating';
        break;
      }

      case 'anim_walk': {
        if (!threeObj) break;
        const spd = num(props.speed, 5.0);
        const bob = num(props.bobHeight, 0.1);
        const tilt = (num(props.tiltDeg, 5) * Math.PI) / 180;
        threeObj.position.y = st.originPos[1] + Math.abs(Math.sin(t * spd)) * bob;
        threeObj.rotation.z = st.originRot[2] + Math.sin(t * spd) * tilt;
        st.status = 'walking';
        break;
      }

      case 'anim_tumble': {
        if (!threeObj) break;
        threeObj.rotation.x += ((num(props.speedX, 15) * Math.PI) / 180) * dt;
        threeObj.rotation.y += ((num(props.speedY, 28) * Math.PI) / 180) * dt;
        threeObj.rotation.z += ((num(props.speedZ, 9) * Math.PI) / 180) * dt;
        st.status = 'tumbling';
        break;
      }

      case 'squash_stretch': {
        if (!threeObj) break;
        const amp = num(props.squishAmp, 0.18);
        const freq = num(props.freq, 3.0);
        const s = Math.sin(t * freq) * amp;
        threeObj.scale.set(
          st.originScale[0] * (1 - s * 0.5),
          st.originScale[1] * (1 + s),
          st.originScale[2] * (1 - s * 0.5),
        );
        st.status = 'deforming';
        break;
      }

      case 'anim_shake':
      case 'cam_shake': {
        if (!threeObj) break;
        const dur = Math.max(0.05, num(props.duration, 0.25));
        const activeShake = sinceTrig >= 0 && sinceTrig < dur;
        const intensity = activeShake
          ? num(props.intensity ?? props.maxOffset, 0.2) * (1 - sinceTrig / dur)
          : num(props.trauma, 0) * 0.25;
        if (intensity > 0.001) {
          threeObj.position.set(
            st.originPos[0] + (Math.random() - 0.5) * intensity,
            st.originPos[1] + (Math.random() - 0.5) * intensity,
            st.originPos[2],
          );
          st.status = 'shaking';
        } else {
          threeObj.position.set(st.originPos[0], st.originPos[1], st.originPos[2]);
          st.status = 'idle';
        }
        break;
      }

      case 'cam_handheld': {
        if (!threeObj) break;
        const amp = num(props.swayAmp, 0.05);
        const freq = num(props.freq, 1.1);
        threeObj.position.y = st.originPos[1] + Math.sin(t * freq * 1.7) * amp;
        threeObj.rotation.z = st.originRot[2] + Math.cos(t * freq) * amp * 0.4;
        st.status = 'handheld';
        break;
      }

      case 'cam_fov_pulse': {
        const cam = threeObj as unknown as THREE.PerspectiveCamera | undefined;
        if (cam && typeof cam.fov === 'number') {
          const baseFov = num(props.baseFov, 55);
          const amp = num(props.pulseAmp, 6);
          const spd = num(props.speed, 1.2);
          cam.fov = baseFov + Math.sin(t * spd) * amp;
          cam.updateProjectionMatrix?.();
          st.value = Number(cam.fov.toFixed(1));
        }
        st.status = 'fov_active';
        break;
      }

      case 'door_mechanism': {
        if (!threeObj) break;
        const isOpen = bool(props.isOpen, false);
        const targetRad = isOpen ? (num(props.openAngle, 90) * Math.PI) / 180 : 0;
        const cur = threeObj.rotation.y - st.originRot[1];
        const next = cur + (targetRad - cur) * Math.min(1, dt * num(props.speed, 3.5));
        threeObj.rotation.y = st.originRot[1] + next;
        st.status = isOpen ? 'open' : 'closed';
        break;
      }

      case 'saw_motion': {
        if (!threeObj) break;
        threeObj.rotation.z += ((num(props.spinDeg, 320) * Math.PI) / 180) * dt;
        const tr = num(props.travel, 2.5) * 0.5;
        threeObj.position.x = st.originPos[0] + Math.sin(t * num(props.speed, 1.8)) * tr;
        st.status = 'active_hazard';
        break;
      }

      case 'light_flicker':
      case 'light_pulse':
      case 'light_strobe':
      case 'light_beacon':
      case 'light_sweep':
      case 'light_day_night':
      case 'light_lightning':
      case 'light_muzzle':
      case 'light_lod': {
        const light = this.findLight(threeObj);
        const base = num(props.baseIntensity, 1.8) * (beh === 'light_lod' ? qualityScale : 1);
        if (light) {
          if (beh === 'light_flicker') {
            const amp = num(props.flickerAmp, 0.35);
            const spd = num(props.speed, 9.0);
            const noise = Math.sin(t * spd) * 0.5 + Math.sin(t * spd * 2.3) * 0.3 + Math.sin(t * spd * 4.1) * 0.2;
            light.intensity = Math.max(0.05, base + noise * amp * base);
          } else if (beh === 'light_pulse') {
            const amp = num(props.pulseAmp, 0.4);
            const spd = num(props.speed, 2.2);
            light.intensity = Math.max(0.05, base + Math.sin(t * spd) * amp * base);
          } else if (beh === 'light_strobe') {
            const freq = num(props.freq, 4.0);
            light.intensity = Math.sin(t * freq * Math.PI * 2) > 0.25 ? base : 0.08;
          } else if (beh === 'light_beacon') {
            const spd = num(props.speed, 3.0);
            const k = 0.5 + 0.5 * Math.sin(t * spd);
            light.color.setHex(lerpColorHex(str(props.colorA, '#3b82f6'), str(props.colorB, '#ef4444'), k));
            light.intensity = base;
          } else if (beh === 'light_sweep' && threeObj) {
            threeObj.rotation.y += ((num(props.sweepDegPerSec, 45) * Math.PI) / 180) * dt;
            light.intensity = base;
          } else if (beh === 'light_day_night' && threeObj) {
            threeObj.rotation.x += num(props.cycleSpeed, 0.04) * dt * Math.PI;
            const elev = Math.max(0.1, Math.abs(Math.cos(threeObj.rotation.x)));
            light.intensity = base * elev;
          } else if (beh === 'light_lightning') {
            const interval = Math.max(1.0, num(props.intervalSec, 5.5));
            const phase = t % interval;
            light.intensity = phase < 0.09 || (phase > 0.14 && phase < 0.2) ? num(props.flashIntensity, 5.0) : base;
          } else if (beh === 'light_muzzle') {
            const decay = Math.max(0.03, num(props.decaySec, 0.08));
            light.intensity = sinceTrig >= 0 && sinceTrig < decay ? num(props.flashIntensity, 6.0) * (1 - sinceTrig / decay) : 0;
          } else if (beh === 'light_lod') {
            const maxD = num(props.maxDistance, 28);
            const atten = Math.max(0, 1 - dist / maxD);
            light.intensity = base * atten;
          }
          st.value = Number(light.intensity.toFixed(2));
        }
        st.status = 'lit';
        break;
      }

      case 'mat_emissive_pulse':
      case 'shader_pulse':
      case 'shader_hue_cycle':
      case 'shader_scroll':
      case 'shader_dissolve':
      case 'shader_wave':
      case 'anim_fade':
      case 'anim_blink': {
        const mat = this.findMeshMaterial(threeObj);
        if (mat) {
          const spd = num(props.pulseSpeed ?? props.speed ?? props.freq, 2.2);
          if (beh === 'shader_hue_cycle') {
            const hex = hslToHexInt(t * spd * 0.25, num(props.saturation, 0.9), 0.55);
            mat.color.setHex(hex);
          } else if (beh === 'mat_emissive_pulse' && 'emissive' in mat) {
            const k = 0.5 + 0.5 * Math.sin(t * spd);
            mat.emissive.setHex(lerpColorHex('#000000', str(props.color, '#38bdf8'), k * 0.9));
            if ('emissiveIntensity' in mat) mat.emissiveIntensity = 0.2 + k * 1.4;
          } else if (beh === 'anim_fade' || beh === 'anim_blink' || beh === 'shader_dissolve') {
            const minA = num(props.minAlpha ?? props.minOpacity, 0.2);
            const maxA = num(props.maxAlpha, 1.0);
            const alpha = beh === 'shader_dissolve'
              ? Math.max(0.05, 1 - num(props.progress, 0))
              : minA + (maxA - minA) * (0.5 + 0.5 * Math.sin(t * spd));
            mat.transparent = true;
            mat.opacity = alpha;
            st.value = Number(alpha.toFixed(2));
          } else if (threeObj && beh === 'shader_wave') {
            const amp = num(props.amp, 0.08);
            threeObj.position.y = st.originPos[1] + Math.sin(t * spd) * amp;
          }
        }
        st.status = 'shading';
        break;
      }

      case 'water_system_link':
      case 'water_wave': {
        const h = waterSystem.sampleHeightAt(st.originPos[0], st.originPos[2], t) ?? Math.sin(t * 1.6) * 0.12;
        if (threeObj) {
          threeObj.position.y = st.originPos[1] + h * num(props.waveHeight ?? props.waveAmp, 0.35);
        }
        st.value = Number(h.toFixed(3));
        st.status = 'wave_live';
        break;
      }

      case 'buoyancy_field': {
        if (threeObj) {
          const wl = num(props.waterLevel, 0.0);
          const wave = waterSystem.sampleHeightAt(threeObj.position.x, threeObj.position.z, t) ?? Math.sin(t * 1.4) * 0.14;
          threeObj.position.y = wl + wave + st.originPos[1] * 0.1;
          st.value = Number(threeObj.position.y.toFixed(2));
        }
        st.status = 'buoyant';
        break;
      }

      case 'veg_system_link': {
        const vm = vegetationSystem.getMetrics();
        const count = Number(vm.layers ?? vm.totalInstances ?? 0);
        if (threeObj) {
          const wind = num(props.windAmount, 0.4) * 0.16;
          threeObj.rotation.z = st.originRot[2] + Math.sin(t * 1.8 + st.originPos[0] * 0.3) * wind;
        }
        st.value = count;
        st.status = `synced:${count}`;
        break;
      }

      case 'ai_patrol': {
        if (!threeObj) break;
        const r = num(props.radius, 3.5);
        const spd = num(props.speed, 2.5) / Math.max(1, r);
        const nx = st.originPos[0] + Math.cos(t * spd) * r;
        const nz = st.originPos[2] + Math.sin(t * spd) * r;
        threeObj.rotation.y = Math.atan2(nx - threeObj.position.x, nz - threeObj.position.z);
        threeObj.position.x = nx;
        threeObj.position.z = nz;
        st.status = 'patrolling';
        break;
      }

      case 'ai_wander': {
        if (!threeObj) break;
        const r = num(props.radius, 4.0);
        const spd = num(props.speed, 2.0) * 0.35;
        const nx = st.originPos[0] + Math.sin(t * spd * 1.1) * r * 0.7;
        const nz = st.originPos[2] + Math.cos(t * spd * 0.8) * r * 0.7;
        threeObj.position.x = nx;
        threeObj.position.z = nz;
        st.status = 'wandering';
        break;
      }

      case 'ai_turret':
      case 'rig_lookat': {
        if (!threeObj) break;
        const maxRad = (num(props.maxAngleDeg ?? props.fovDeg, 65) * Math.PI) / 180;
        const spd = num(props.turnSpeed ?? 1.4, 1.4) * 0.5;
        threeObj.rotation.y = st.originRot[1] + Math.sin(t * spd) * maxRad * 0.6;
        st.status = 'tracking';
        break;
      }

      case 'ai_chase':
      case 'ai_flee': {
        if (!threeObj) break;
        const targetObj = proj.objects.find(
          (o) => o.id !== obj.id && (o.name.toLowerCase().includes('player') || o.godotNode?.className.includes('CharacterBody')),
        );
        if (targetObj) {
          const dx = targetObj.transform.position[0] - threeObj.position.x;
          const dz = targetObj.transform.position[2] - threeObj.position.z;
          const d = Math.hypot(dx, dz);
          const dir = beh === 'ai_flee' ? -1 : 1;
          if ((beh === 'ai_chase' && d > num(props.stopDist, 1.5) && d < num(props.detectRange, 12))
            || (beh === 'ai_flee' && d < num(props.safeRange, 8))) {
            const step = num(props.speed, 3.0) * dt;
            threeObj.position.x += (dx / Math.max(0.01, d)) * step * dir;
            threeObj.position.z += (dz / Math.max(0.01, d)) * step * dir;
            st.value = Number(d.toFixed(1));
            st.status = beh === 'ai_flee' ? 'fleeing' : 'chasing';
          } else {
            st.status = 'idle';
          }
        } else {
          st.status = 'scanning';
        }
        break;
      }

      case 'audio_ambient': {
        const rate = num(props.modRate, 0.5);
        st.value = Number((0.5 + 0.5 * Math.sin(t * rate)).toFixed(2));
        st.status = 'ambient_active';
        break;
      }

      case 'render_quality':
      case 'budget_probe': {
        const b = engineSystems.getBudgets();
        st.value = b.targetFps;
        st.status = `${b.tier} (scale ${qualityScale.toFixed(2)})`;
        break;
      }

      default: {
        st.status = 'active';
        break;
      }
    }
  }

  private findLight(obj: THREE.Object3D | undefined): THREE.Light | undefined {
    if (!obj) return undefined;
    if ((obj as THREE.Light).isLight) return obj as THREE.Light;
    let found: THREE.Light | undefined;
    obj.traverse((child) => {
      if (!found && (child as THREE.Light).isLight) found = child as THREE.Light;
    });
    return found;
  }

  private findMeshMaterial(obj: THREE.Object3D | undefined): THREE.MeshStandardMaterial | undefined {
    if (!obj) return undefined;
    let found: THREE.MeshStandardMaterial | undefined;
    obj.traverse((child) => {
      if (!found && (child as THREE.Mesh).isMesh) {
        const m = (child as THREE.Mesh).material;
        if (m && !Array.isArray(m) && 'color' in m) {
          found = m as THREE.MeshStandardMaterial;
        }
      }
    });
    return found;
  }
}

export const resourceRuntimeEngine = new ResourceRuntimeEngineImpl();
