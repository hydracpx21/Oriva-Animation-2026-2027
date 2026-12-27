import * as THREE from 'three';
import { engineEvents } from './EventBus';

export type AssetResourceKind = 'geometry' | 'texture' | 'material' | 'audio';

interface ManagedEntry<T> {
  key: string;
  kind: AssetResourceKind;
  resource: T;
  refCount: number;
  bytesEstimate: number;
  lastUsedAt: number;
}

/**
 * Reference-counted Asset & GPU Resource Registry.
 * Deduplicates Texture / BufferGeometry / Material allocations and cleanly disposes unused GPU buffers.
 */
export class EngineAssetManager {
  private entries = new Map<string, ManagedEntry<any>>();

  private makeKey(kind: AssetResourceKind, id: string): string {
    return `${kind}:${id}`;
  }

  has(kind: AssetResourceKind, id: string): boolean {
    return this.entries.has(this.makeKey(kind, id));
  }

  acquireGeometry(id: string, factory: () => THREE.BufferGeometry): THREE.BufferGeometry {
    const key = this.makeKey('geometry', id);
    const hit = this.entries.get(key);
    if (hit) {
      hit.refCount += 1;
      hit.lastUsedAt = Date.now();
      return hit.resource as THREE.BufferGeometry;
    }
    const geo = factory();
    let bytes = 0;
    for (const attr of Object.values(geo.attributes)) {
      bytes += attr?.array?.byteLength ?? 0;
    }
    if (geo.index) bytes += geo.index.array.byteLength;
    this.entries.set(key, {
      key,
      kind: 'geometry',
      resource: geo,
      refCount: 1,
      bytesEstimate: bytes,
      lastUsedAt: Date.now(),
    });
    engineEvents.emit('asset:loaded', { id, kind: 'geometry' });
    return geo;
  }

  acquireTexture(id: string, factory: () => THREE.Texture, width = 256, height = 256): THREE.Texture {
    const key = this.makeKey('texture', id);
    const hit = this.entries.get(key);
    if (hit) {
      hit.refCount += 1;
      hit.lastUsedAt = Date.now();
      return hit.resource as THREE.Texture;
    }
    const tex = factory();
    this.entries.set(key, {
      key,
      kind: 'texture',
      resource: tex,
      refCount: 1,
      bytesEstimate: Math.max(1024, width * height * 4),
      lastUsedAt: Date.now(),
    });
    engineEvents.emit('asset:loaded', { id, kind: 'texture' });
    return tex;
  }

  register(kind: AssetResourceKind, id: string, resource: any, bytesEstimate = 0): void {
    const key = this.makeKey(kind, id);
    const existing = this.entries.get(key);
    if (existing) {
      existing.resource = resource;
      existing.refCount += 1;
      existing.bytesEstimate = bytesEstimate || existing.bytesEstimate;
      existing.lastUsedAt = Date.now();
      return;
    }
    this.entries.set(key, {
      key,
      kind,
      resource,
      refCount: 1,
      bytesEstimate,
      lastUsedAt: Date.now(),
    });
    engineEvents.emit('asset:loaded', { id, kind });
  }

  release(kind: AssetResourceKind, id: string, disposeImmediate = false): void {
    const key = this.makeKey(kind, id);
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.refCount = Math.max(0, entry.refCount - 1);
    if (disposeImmediate && entry.refCount === 0) {
      this.disposeEntry(entry);
      this.entries.delete(key);
    }
  }

  pruneUnused(): number {
    let freed = 0;
    for (const [key, entry] of [...this.entries]) {
      if (entry.refCount <= 0) {
        this.disposeEntry(entry);
        this.entries.delete(key);
        freed += 1;
      }
    }
    return freed;
  }

  disposeAll(): void {
    for (const entry of this.entries.values()) {
      this.disposeEntry(entry);
    }
    this.entries.clear();
  }

  private disposeEntry(entry: ManagedEntry<any>): void {
    try {
      if (entry.resource && typeof entry.resource.dispose === 'function') {
        entry.resource.dispose();
      }
      const [, id] = entry.key.split(':');
      engineEvents.emit('asset:disposed', { id: id ?? entry.key, kind: entry.kind });
    } catch {
      // ignore disposal errors on torn-down GL contexts
    }
  }

  getStats() {
    let totalBytes = 0;
    const byKind: Record<AssetResourceKind, number> = {
      geometry: 0,
      texture: 0,
      material: 0,
      audio: 0,
    };
    for (const e of this.entries.values()) {
      totalBytes += e.bytesEstimate;
      byKind[e.kind] += 1;
    }
    return {
      totalEntries: this.entries.size,
      estimatedVramMb: Math.round((totalBytes / (1024 * 1024)) * 100) / 100,
      byKind,
    };
  }
}

export const assetManager = new EngineAssetManager();
