/**
 * PRISM ENGINE — Physical Destruction & Fracture System.
 * Real 3D mesh fracturing preserving material/color, structural health & stress
 * thresholds, rigid debris physics (gravity, ground bounce, friction, angular spin,
 * sleep, lifetime fade), shockwave chain explosions, debris pool budgeting for
 * Android/PC, and full repair/reset support.
 */

import * as THREE from 'three';
import type { DestructibleConfig } from '../../types';
import {
  QUALITY_PROFILES,
  engineSystems,
  type EngineSystemModule,
  type QualityTier,
  type SystemCapabilityMeta,
} from '../systems/SystemRegistry';

interface DebrisPiece {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  age: number;
  lifetime: number;
  gravity: number;
  sleeping: boolean;
  sourceId: string;
}

interface DestructibleRuntimeState {
  config: DestructibleConfig;
  currentHealth: number;
  fractured: boolean;
  center: THREE.Vector3;
}

export class DestructionSystem implements EngineSystemModule {
  readonly meta: SystemCapabilityMeta = {
    id: 'destruction',
    label: 'Destruição Física',
    category: 'physics',
    version: '1.0.0',
    description: 'Fratura 3D, integridade estrutural, destroços físicos, explosões em cadeia e pooling.',
    extensible: true,
  };

  enabled = true;
  readonly root = new THREE.Group();
  private configs = new Map<string, DestructibleRuntimeState>();
  private debris: DebrisPiece[] = [];
  private hiddenObjects = new Map<string, { obj: THREE.Object3D; prevVisible: boolean }>();
  private maxDebris = QUALITY_PROFILES['pc-balanced'].destructionMaxDebris;
  private qualityTier: Exclude<QualityTier, 'auto'> = 'pc-balanced';
  private groundSampler: ((x: number, z: number) => number) | undefined;
  private totalFracturedCount = 0;

  // Shared fragment base geometries for low draw-overhead / Android perf
  private shardBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  private shardTetraGeo = new THREE.TetrahedronGeometry(0.65, 0);
  private shardOctaGeo = new THREE.OctahedronGeometry(0.6, 0);
  private _tmpBox = new THREE.Box3();
  private _tmpSize = new THREE.Vector3();
  private _tmpCenter = new THREE.Vector3();
  private _tmpVec = new THREE.Vector3();
  private _tmpColor = new THREE.Color();

  constructor() {
    this.root.name = '__prism_destruction_root';
    engineSystems.register(this);
  }

  setGroundSampler(fn: ((x: number, z: number) => number) | undefined): void {
    this.groundSampler = fn;
  }

  attachToScene(scene: THREE.Scene): void {
    if (this.root.parent !== scene) {
      scene.add(this.root);
    }
  }

  applyQualityTier(tier: Exclude<QualityTier, 'auto'>): void {
    this.qualityTier = tier;
    this.maxDebris = QUALITY_PROFILES[tier].destructionMaxDebris;
    this.enforcePoolCap();
  }

  syncConfigs(list: DestructibleConfig[]): void {
    const incoming = new Set<string>();
    for (const cfg of list) {
      incoming.add(cfg.id);
      const existing = this.configs.get(cfg.id);
      if (existing) {
        existing.config = cfg;
        if (!existing.fractured && existing.currentHealth > cfg.health) {
          existing.currentHealth = cfg.health;
        }
      } else {
        this.configs.set(cfg.id, {
          config: cfg,
          currentHealth: cfg.health,
          fractured: Boolean(cfg.fractured),
          center: new THREE.Vector3(),
        });
      }
    }
    for (const id of this.configs.keys()) {
      if (!incoming.has(id)) {
        this.configs.delete(id);
      }
    }
  }

  getStates(): Array<{ id: string; objectId: string; name: string; health: number; maxHealth: number; fractured: boolean }> {
    const out: Array<{ id: string; objectId: string; name: string; health: number; maxHealth: number; fractured: boolean }> = [];
    for (const st of this.configs.values()) {
      out.push({
        id: st.config.id,
        objectId: st.config.objectId,
        name: st.config.name,
        health: Math.max(0, Math.round(st.currentHealth * 10) / 10),
        maxHealth: st.config.health,
        fractured: st.fractured,
      });
    }
    return out;
  }

  applyDamage(
    objectOrConfigId: string,
    amount: number,
    hitPoint: THREE.Vector3 | undefined,
    resolveObject: (id: string) => THREE.Object3D | null | undefined,
  ): boolean {
    if (!this.enabled) return false;
    const st = this.findState(objectOrConfigId);
    if (!st || !st.config.enabled || st.fractured) return false;
    if (amount < st.config.stressThreshold) return false;

    st.currentHealth = Math.max(0, st.currentHealth - amount);
    if (st.currentHealth <= 0) {
      return this.fracture(st.config.id, hitPoint, st.config.explosionForce, resolveObject);
    }
    return false;
  }

  fracture(
    objectOrConfigId: string,
    origin: THREE.Vector3 | undefined,
    forceOverride: number | undefined,
    resolveObject: (id: string) => THREE.Object3D | null | undefined,
  ): boolean {
    if (!this.enabled) return false;
    const st = this.findState(objectOrConfigId);
    const targetObj = st ? resolveObject(st.config.objectId) : resolveObject(objectOrConfigId);
    if (!targetObj) return false;
    if (st && st.fractured) return false;

    targetObj.updateWorldMatrix(true, true);
    this._tmpBox.setFromObject(targetObj);
    if (this._tmpBox.isEmpty()) {
      targetObj.getWorldPosition(this._tmpCenter);
      this._tmpSize.set(1, 1, 1);
    } else {
      this._tmpBox.getCenter(this._tmpCenter);
      this._tmpBox.getSize(this._tmpSize);
    }

    // Sample primary color from target mesh material
    this._tmpColor.setHex(0xb8c0cc);
    let metalness = 0.15;
    let roughness = 0.68;
    targetObj.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const mat = Array.isArray(child.material) ? child.material[0] : child.material;
        if (mat && 'color' in mat && mat.color instanceof THREE.Color) {
          this._tmpColor.copy(mat.color);
        }
        if (mat && 'metalness' in mat && typeof mat.metalness === 'number') metalness = mat.metalness;
        if (mat && 'roughness' in mat && typeof mat.roughness === 'number') roughness = mat.roughness;
      }
    });

    const fragCount = Math.max(4, st?.config.fragmentCount ?? 18);
    const fragScale = Math.max(0.15, st?.config.fragmentScale ?? 1.0);
    const force = forceOverride ?? st?.config.explosionForce ?? 7.5;
    const gravityScale = st?.config.gravityScale ?? 1.0;
    const lifetime = Math.max(1.5, st?.config.debrisLifetimeSec ?? 9);
    const sourceId = st?.config.id ?? objectOrConfigId;

    // Hide intact source object while fractured
    if (!this.hiddenObjects.has(targetObj.uuid)) {
      this.hiddenObjects.set(targetObj.uuid, { obj: targetObj, prevVisible: targetObj.visible });
    }
    targetObj.visible = false;

    if (st) {
      st.fractured = true;
      st.currentHealth = 0;
      st.center.copy(this._tmpCenter);
    }

    this.totalFracturedCount++;

    const epic = origin ? origin.clone() : this._tmpCenter.clone().add(new THREE.Vector3(0, -0.2, 0));
    const geos = [this.shardBoxGeo, this.shardTetraGeo, this.shardOctaGeo];
    const baseVolume = Math.max(0.25, Math.cbrt(this._tmpSize.x * this._tmpSize.y * this._tmpSize.z));

    for (let i = 0; i < fragCount; i++) {
      const geo = geos[i % geos.length];
      const mat = new THREE.MeshStandardMaterial({
        color: this._tmpColor.clone().offsetHSL(
          ((i * 17) % 10 - 5) * 0.005,
          0,
          ((i * 31) % 10 - 5) * 0.015,
        ),
        roughness,
        metalness,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = this.qualityTier !== 'android-low';
      mesh.receiveShadow = this.qualityTier !== 'android-low';

      const sx = (0.16 + Math.random() * 0.24) * Math.max(0.4, this._tmpSize.x * 0.7) * fragScale;
      const sy = (0.16 + Math.random() * 0.24) * Math.max(0.4, this._tmpSize.y * 0.7) * fragScale;
      const sz = (0.16 + Math.random() * 0.24) * Math.max(0.4, this._tmpSize.z * 0.7) * fragScale;
      mesh.scale.set(
        THREE.MathUtils.clamp(sx, 0.08, baseVolume * 0.8),
        THREE.MathUtils.clamp(sy, 0.08, baseVolume * 0.8),
        THREE.MathUtils.clamp(sz, 0.08, baseVolume * 0.8),
      );

      mesh.position.set(
        this._tmpCenter.x + (Math.random() - 0.5) * this._tmpSize.x * 0.85,
        this._tmpCenter.y + (Math.random() - 0.5) * this._tmpSize.y * 0.85,
        this._tmpCenter.z + (Math.random() - 0.5) * this._tmpSize.z * 0.85,
      );
      mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);

      this._tmpVec.subVectors(mesh.position, epic);
      if (this._tmpVec.lengthSq() < 1e-4) {
        this._tmpVec.set(Math.random() - 0.5, 0.6, Math.random() - 0.5);
      }
      this._tmpVec.normalize();

      const speed = force * (0.45 + Math.random() * 0.85);
      const vel = this._tmpVec.clone().multiplyScalar(speed);
      vel.y = Math.max(vel.y, speed * 0.35 + Math.random() * 2.5);

      const angVel = new THREE.Vector3(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
      );

      this.root.add(mesh);
      this.debris.push({
        mesh,
        vel,
        angVel,
        age: 0,
        lifetime: lifetime * (0.75 + Math.random() * 0.5),
        gravity: -9.81 * gravityScale,
        sleeping: false,
        sourceId,
      });
    }

    this.enforcePoolCap();

    // Chain explosion check to nearby destructibles
    if (st && st.config.chainRadius > 0.1) {
      this.applyExplosion(
        this._tmpCenter,
        st.config.chainRadius,
        force * 0.72,
        st.config.health * 0.85,
        resolveObject,
        st.config.id,
      );
    }

    return true;
  }

  applyExplosion(
    origin: THREE.Vector3,
    radius: number,
    force: number,
    damage: number,
    resolveObject: (id: string) => THREE.Object3D | null | undefined,
    excludeId?: string,
  ): number {
    if (!this.enabled) return 0;
    const r = Math.max(0.5, radius);
    let hitCount = 0;

    // Push existing active debris
    for (let i = 0; i < this.debris.length; i++) {
      const piece = this.debris[i];
      this._tmpVec.subVectors(piece.mesh.position, origin);
      const d = this._tmpVec.length();
      if (d < r && d > 1e-4) {
        const falloff = 1 - d / r;
        this._tmpVec.multiplyScalar((force * falloff) / d);
        piece.vel.add(this._tmpVec);
        piece.vel.y += force * falloff * 0.45;
        piece.sleeping = false;
      }
    }

    // Damage destructible targets in blast radius
    for (const st of this.configs.values()) {
      if (!st.config.enabled || st.fractured || st.config.id === excludeId) continue;
      const obj = resolveObject(st.config.objectId);
      if (!obj) continue;
      obj.getWorldPosition(this._tmpCenter);
      const dist = this._tmpCenter.distanceTo(origin);
      if (dist <= r) {
        const falloff = 1 - dist / r;
        const dmg = damage * Math.max(0.25, falloff);
        if (this.applyDamage(st.config.id, dmg, origin, resolveObject)) {
          hitCount++;
        }
      }
    }
    return hitCount;
  }

  update(dt: number): void {
    if (!this.enabled || this.debris.length === 0) return;
    const step = Math.min(0.05, Math.max(0.001, dt));

    for (let i = this.debris.length - 1; i >= 0; i--) {
      const p = this.debris[i];
      p.age += step;

      if (p.age >= p.lifetime) {
        this.disposePiece(i);
        continue;
      }

      if (!p.sleeping) {
        p.vel.y += p.gravity * step;
        p.mesh.position.addScaledVector(p.vel, step);
        p.mesh.rotation.x += p.angVel.x * step;
        p.mesh.rotation.y += p.angVel.y * step;
        p.mesh.rotation.z += p.angVel.z * step;

        const groundY = this.groundSampler
          ? this.groundSampler(p.mesh.position.x, p.mesh.position.z)
          : 0;
        const halfH = Math.max(0.04, p.mesh.scale.y * 0.42);
        if (p.mesh.position.y - halfH < groundY) {
          p.mesh.position.y = groundY + halfH;
          if (Math.abs(p.vel.y) > 0.7) {
            p.vel.y = -p.vel.y * 0.36;
          } else {
            p.vel.y = 0;
          }
          p.vel.x *= 0.78;
          p.vel.z *= 0.78;
          p.angVel.multiplyScalar(0.74);

          if (p.vel.lengthSq() < 0.04 && p.angVel.lengthSq() < 0.08) {
            p.sleeping = true;
          }
        }
      }

      // Smooth fade-out in final 25% of lifetime
      const fadeStart = p.lifetime * 0.75;
      if (p.age > fadeStart) {
        const mat = p.mesh.material as THREE.MeshStandardMaterial;
        mat.opacity = Math.max(0, 1 - (p.age - fadeStart) / Math.max(0.2, p.lifetime - fadeStart));
      }
    }
  }

  repairAll(): void {
    for (const st of this.configs.values()) {
      st.fractured = false;
      st.currentHealth = st.config.health;
    }
    for (const entry of this.hiddenObjects.values()) {
      entry.obj.visible = entry.prevVisible;
    }
    this.hiddenObjects.clear();
    this.clearDebris();
  }

  clearDebris(): void {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      this.disposePiece(i);
    }
  }

  private enforcePoolCap(): void {
    while (this.debris.length > this.maxDebris) {
      this.disposePiece(0);
    }
  }

  private disposePiece(index: number): void {
    const piece = this.debris[index];
    this.root.remove(piece.mesh);
    if (Array.isArray(piece.mesh.material)) {
      for (const m of piece.mesh.material) m.dispose();
    } else {
      piece.mesh.material.dispose();
    }
    this.debris.splice(index, 1);
  }

  private findState(id: string): DestructibleRuntimeState | undefined {
    const direct = this.configs.get(id);
    if (direct) return direct;
    for (const st of this.configs.values()) {
      if (st.config.objectId === id) return st;
    }
    return undefined;
  }

  reset(): void {
    this.repairAll();
    this.totalFracturedCount = 0;
  }

  dispose(): void {
    this.clearDebris();
    this.shardBoxGeo.dispose();
    this.shardTetraGeo.dispose();
    this.shardOctaGeo.dispose();
    this.root.parent?.remove(this.root);
  }

  getMetrics(): Record<string, number | string | boolean> {
    let fractured = 0;
    for (const st of this.configs.values()) {
      if (st.fractured) fractured++;
    }
    return {
      tier: this.qualityTier,
      targets: this.configs.size,
      fractured,
      activeDebris: this.debris.length,
      debrisBudget: this.maxDebris,
      totalEvents: this.totalFracturedCount,
    };
  }
}

export const destructionSystem = new DestructionSystem();
