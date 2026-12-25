import * as THREE from 'three';
import type { AssetLibraryItem, MaterialData, SceneObject } from '../types';
import { toBufferGeometry } from '../engine/geometry/meshData';
import { evaluateModifiers } from '../engine/modifiers/modifiers';

const DB_NAME = 'orvia-asset-library';
const DB_VERSION = 1;
const STORE_ASSETS = 'assets';

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listCustomAssets(): Promise<AssetLibraryItem[]> {
  try {
    const db = await openLibraryDb();
    return await new Promise<AssetLibraryItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readonly');
      const req = tx.objectStore(STORE_ASSETS).getAll();
      req.onsuccess = () => {
        const items = ((req.result ?? []) as AssetLibraryItem[]).sort((a, b) => b.createdAt - a.createdAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveCustomAsset(item: AssetLibraryItem): Promise<void> {
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_ASSETS, 'readwrite');
    tx.objectStore(STORE_ASSETS).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteCustomAsset(id: string): Promise<void> {
  const db = await openLibraryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_ASSETS, 'readwrite');
    tx.objectStore(STORE_ASSETS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

let thumbRenderer: THREE.WebGLRenderer | null = null;

function ensureThumbRenderer(): THREE.WebGLRenderer | null {
  if (thumbRenderer) return thumbRenderer;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 160;
    thumbRenderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    thumbRenderer.setSize(160, 160, false);
    thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
    thumbRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    thumbRenderer.toneMappingExposure = 1.15;
    return thumbRenderer;
  } catch {
    return null;
  }
}

export function renderAssetThumbnail(objects: SceneObject[], materials: MaterialData[]): string | undefined {
  const renderer = ensureThumbRenderer();
  if (!renderer) return undefined;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c1018');
  const ambient = new THREE.HemisphereLight('#dce6ff', '#1a2030', 0.9);
  const key = new THREE.DirectionalLight('#ffffff', 2.0);
  key.position.set(2.4, 3.6, 2.8);
  const rim = new THREE.DirectionalLight('#8b7cff', 1.1);
  rim.position.set(-2.6, 1.5, -2.5);
  scene.add(ambient, key, rim);

  const root = new THREE.Group();
  const matMap = new Map<string, THREE.MeshStandardMaterial>();
  for (const m of materials) {
    matMap.set(
      m.id,
      new THREE.MeshStandardMaterial({
        color: m.color,
        roughness: m.roughness,
        metalness: m.metallic,
        emissive: m.emissive,
        emissiveIntensity: m.emissiveIntensity,
        side: m.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      }),
    );
  }

  const objById = new Map(objects.map((o) => [o.id, o]));
  const disposableGeos: THREE.BufferGeometry[] = [];
  const defaultMat = new THREE.MeshStandardMaterial({ color: '#b8c2d6', roughness: 0.45, metalness: 0.1 });

  const worldMat = (obj: SceneObject): THREE.Matrix4 => {
    const chain: SceneObject[] = [];
    let cur: SceneObject | undefined = obj;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parentId ? objById.get(cur.parentId) : undefined;
    }
    const m = new THREE.Matrix4();
    for (const o of chain) {
      m.multiply(
        new THREE.Matrix4().compose(
          new THREE.Vector3(...o.transform.position),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.transform.rotation, 'XYZ')),
          new THREE.Vector3(...o.transform.scale),
        ),
      );
    }
    return m;
  };

  for (const obj of objects) {
    if (obj.kind !== 'mesh' || !obj.mesh) continue;
    const evaluated = evaluateModifiers(
      { positions: obj.mesh.positions, faces: obj.mesh.faces, uvs: obj.mesh.uvs, normals: obj.mesh.normals },
      obj.modifiers ?? [],
    );
    const geo = toBufferGeometry(evaluated);
    geo.computeVertexNormals();
    disposableGeos.push(geo);
    const mat = (obj.mesh.materialId && matMap.get(obj.mesh.materialId)) || defaultMat;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.applyMatrix4(worldMat(obj));
    root.add(mesh);
  }

  scene.add(root);
  const box = new THREE.Box3().setFromObject(root);
  const camera = new THREE.PerspectiveCamera(36, 1, 0.02, 100);
  if (!box.isEmpty()) {
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.25);
    const dist = (maxDim / 2) / Math.tan((36 * Math.PI) / 360) * 1.65;
    camera.position.set(center.x + dist * 0.62, center.y + dist * 0.34, center.z + dist * 0.78);
    camera.lookAt(center);
  } else {
    camera.position.set(1.8, 1.4, 2.1);
    camera.lookAt(0, 0.4, 0);
  }

  renderer.render(scene, camera);
  const dataUrl = renderer.domElement.toDataURL('image/png');

  disposableGeos.forEach((g) => g.dispose());
  matMap.forEach((m) => m.dispose());
  defaultMat.dispose();
  return dataUrl;
}
