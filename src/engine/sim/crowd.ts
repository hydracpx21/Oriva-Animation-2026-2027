import * as THREE from 'three';
import type { CrowdGroupData } from '../../types';

interface AgentSeed {
  x0: number;
  z0: number;
  yaw0: number;
  scale: number;
  speedMul: number;
  phase: number;
  orbitR: number;
  orbitAng: number;
  color: THREE.Color;
}

interface AgentRig {
  root: THREE.Group;
  body: THREE.Mesh;
  head: THREE.Mesh;
  armL: THREE.Mesh;
  armR: THREE.Mesh;
  legL: THREE.Mesh;
  legR: THREE.Mesh;
  seed: AgentSeed;
}

function seededRand(seed: number): () => number {
  let s = Math.max(1, Math.floor(seed) | 0);
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function varyHex(hex: string, amount: number, rng: () => number): THREE.Color {
  const c = new THREE.Color(hex || '#60a5fa');
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const v = Math.max(0, Math.min(1, amount));
  const h = (hsl.h + (rng() - 0.5) * 0.28 * v + 1) % 1;
  const s = Math.max(0, Math.min(1, hsl.s + (rng() - 0.5) * 0.25 * v));
  const l = Math.max(0.14, Math.min(0.86, hsl.l + (rng() - 0.5) * 0.24 * v));
  return new THREE.Color().setHSL(h, s, l);
}

/**
 * Articulated multi-agent Three.js crowd runtime.
 * Renders real 3D humanoid agents (head, torso, arms, legs) with deterministic placement
 * and live per-frame behavior updates during both scrubbing and Play Mode.
 */
export class CrowdGroupRuntime {
  group = new THREE.Group();
  sig = '';
  data: CrowdGroupData;
  private agents: AgentRig[] = [];
  private sharedGeo: {
    body: THREE.BoxGeometry;
    head: THREE.SphereGeometry;
    arm: THREE.BoxGeometry;
    leg: THREE.BoxGeometry;
  };
  private materials: THREE.Material[] = [];
  private simTime = 0;

  constructor(data: CrowdGroupData) {
    this.data = data;
    this.group.name = `crowd:${data.id}`;
    this.sharedGeo = {
      body: new THREE.BoxGeometry(0.42, 0.58, 0.24),
      head: new THREE.SphereGeometry(0.16, 10, 8),
      arm: new THREE.BoxGeometry(0.12, 0.48, 0.12),
      leg: new THREE.BoxGeometry(0.14, 0.58, 0.14),
    };
    this.sharedGeo.arm.translate(0, -0.22, 0);
    this.sharedGeo.leg.translate(0, -0.28, 0);
    this.rebuild(data);
  }

  private clearAgents() {
    while (this.group.children.length) {
      this.group.remove(this.group.children[0]);
    }
    this.materials.forEach((m) => m.dispose());
    this.materials = [];
    this.agents = [];
  }

  rebuild(data: CrowdGroupData) {
    this.data = data;
    const nextSig = JSON.stringify({
      count: data.count,
      areaWidth: data.areaWidth,
      areaDepth: data.areaDepth,
      scatter: data.scatter,
      scaleMin: data.scaleMin,
      scaleMax: data.scaleMax,
      colorBase: data.colorBase,
      colorVariance: data.colorVariance,
      seed: data.seed,
    });
    if (nextSig !== this.sig) {
      this.sig = nextSig;
      this.clearAgents();

      const count = Math.max(1, Math.min(120, Math.round(data.count || 1)));
      const rng = seededRand(data.seed || 17);
      const cols = Math.max(1, Math.ceil(Math.sqrt(count * Math.max(0.25, data.areaWidth / Math.max(0.5, data.areaDepth)))));
      const rows = Math.max(1, Math.ceil(count / cols));
      const headMat = new THREE.MeshStandardMaterial({ color: '#e2c5a9', roughness: 0.65, metalness: 0.04 });
      const legMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.8, metalness: 0.05 });
      this.materials.push(headMat, legMat);

      for (let i = 0; i < count; i++) {
        const cx = i % cols;
        const cz = Math.floor(i / cols);
        const gx = cols > 1 ? (cx / (cols - 1) - 0.5) * data.areaWidth : 0;
        const gz = rows > 1 ? (cz / (rows - 1) - 0.5) * data.areaDepth : 0;
        const jitterX = (rng() - 0.5) * data.scatter * 2.2;
        const jitterZ = (rng() - 0.5) * data.scatter * 2.2;
        const x0 = gx + jitterX;
        const z0 = gz + jitterZ;
        const scale = data.scaleMin + rng() * Math.max(0, data.scaleMax - data.scaleMin);
        const bodyColor = varyHex(data.colorBase, data.colorVariance, rng);
        const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.55, metalness: 0.08 });
        this.materials.push(bodyMat);

        const root = new THREE.Group();
        root.scale.setScalar(Math.max(0.2, scale));

        const body = new THREE.Mesh(this.sharedGeo.body, bodyMat);
        body.position.set(0, 0.92, 0);
        body.castShadow = true;
        body.receiveShadow = true;

        const head = new THREE.Mesh(this.sharedGeo.head, headMat);
        head.position.set(0, 1.38, 0);
        head.castShadow = true;

        const armL = new THREE.Mesh(this.sharedGeo.arm, bodyMat);
        armL.position.set(-0.29, 1.16, 0);
        armL.castShadow = true;

        const armR = new THREE.Mesh(this.sharedGeo.arm, bodyMat);
        armR.position.set(0.29, 1.16, 0);
        armR.castShadow = true;

        const legL = new THREE.Mesh(this.sharedGeo.leg, legMat);
        legL.position.set(-0.12, 0.62, 0);
        legL.castShadow = true;

        const legR = new THREE.Mesh(this.sharedGeo.leg, legMat);
        legR.position.set(0.12, 0.62, 0);
        legR.castShadow = true;

        root.add(body, head, armL, armR, legL, legR);
        this.group.add(root);

        this.agents.push({
          root,
          body,
          head,
          armL,
          armR,
          legL,
          legR,
          seed: {
            x0,
            z0,
            yaw0: rng() * Math.PI * 2,
            scale,
            speedMul: 0.8 + rng() * 0.45,
            phase: rng() * Math.PI * 2,
            orbitR: Math.max(0.8, Math.hypot(x0, z0)),
            orbitAng: Math.atan2(z0, x0),
            color: bodyColor,
          },
        });
      }
    }

    this.group.visible = data.enabled !== false;
    this.group.position.set(data.origin[0], data.origin[1], data.origin[2]);
    this.applyTime(this.simTime);
  }

  step(dt: number) {
    this.simTime += Math.max(0, dt);
    this.applyTime(this.simTime);
  }

  setFrameTime(sec: number) {
    this.simTime = Math.max(0, sec);
    this.applyTime(this.simTime);
  }

  reset() {
    this.simTime = 0;
    this.applyTime(0);
  }

  applyTime(tSec: number) {
    const d = this.data;
    if (!d.enabled) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    const baseRad = (d.directionDeg * Math.PI) / 180;
    const dirX = Math.sin(baseRad);
    const dirZ = Math.cos(baseRad);
    const halfW = Math.max(1, d.areaWidth * 0.5 + d.scatter);
    const halfD = Math.max(1, d.areaDepth * 0.5 + d.scatter);

    const wrap = (v: number, half: number) => {
      const span = half * 2;
      return ((((v + half) % span) + span) % span) - half;
    };

    for (const a of this.agents) {
      const s = a.seed;
      const spd = Math.max(0, d.speed) * s.speedMul;
      const ph = s.phase + d.phaseOffset;
      let x = s.x0;
      let z = s.z0;
      let yaw = baseRad;
      let swingAmp = d.limbSwing;
      let strideFreq = Math.max(1.2, spd * 2.8);

      if (d.behavior === 'idle') {
        yaw = s.yaw0 + Math.sin(tSec * 0.7 + ph) * 0.14;
        swingAmp *= 0.15;
        strideFreq = 1.4;
      } else if (d.behavior === 'walk') {
        const dist = tSec * spd;
        x = wrap(s.x0 + dirX * dist, halfW);
        z = wrap(s.z0 + dirZ * dist, halfD);
        yaw = baseRad + Math.sin(tSec * 1.1 + ph) * 0.08;
      } else if (d.behavior === 'march') {
        const dist = tSec * d.speed;
        x = wrap(s.x0 + dirX * dist, halfW);
        z = wrap(s.z0 + dirZ * dist, halfD);
        yaw = baseRad;
        strideFreq = Math.max(1.5, d.speed * 3.1);
      } else if (d.behavior === 'orbit') {
        const w = (spd / Math.max(1.2, s.orbitR)) * 0.9;
        const ang = s.orbitAng + tSec * w;
        x = Math.cos(ang) * s.orbitR;
        z = Math.sin(ang) * s.orbitR;
        yaw = -ang;
      } else if (d.behavior === 'scatter') {
        const ax = Math.sin(s.yaw0);
        const az = Math.cos(s.yaw0);
        x = wrap(s.x0 + ax * tSec * spd, halfW);
        z = wrap(s.z0 + az * tSec * spd, halfD);
        yaw = s.yaw0;
      }

      const cycle = d.behavior === 'march' ? tSec * strideFreq + d.phaseOffset : tSec * strideFreq + ph;
      const swing = Math.sin(cycle) * 0.65 * swingAmp;
      const bob = d.behavior === 'idle'
        ? Math.sin(tSec * 2 + ph) * 0.015
        : Math.abs(Math.sin(cycle)) * 0.045 * Math.min(1.5, swingAmp);

      a.root.position.set(x, bob, z);
      a.root.rotation.y = yaw;
      a.armL.rotation.x = swing;
      a.armR.rotation.x = -swing;
      a.legL.rotation.x = -swing * 0.9;
      a.legR.rotation.x = swing * 0.9;
      a.head.rotation.y = d.behavior === 'idle' ? Math.sin(tSec * 0.9 + ph) * 0.25 : 0;
    }
  }

  dispose() {
    this.clearAgents();
    this.sharedGeo.body.dispose();
    this.sharedGeo.head.dispose();
    this.sharedGeo.arm.dispose();
    this.sharedGeo.leg.dispose();
  }
}
