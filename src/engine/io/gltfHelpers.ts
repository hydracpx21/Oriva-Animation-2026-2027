import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

interface SpecGlossDef {
  diffuseFactor?: [number, number, number, number];
  diffuseTexture?: { index: number; texCoord?: number; extensions?: Record<string, unknown> };
  specularFactor?: [number, number, number];
  glossinessFactor?: number;
  specularGlossinessTexture?: { index: number; texCoord?: number; extensions?: Record<string, unknown> };
}

/**
 * Registers legacy KHR_materials_pbrSpecularGlossiness support so models from
 * Sketchfab / Orvia Model keep their diffuse color, textures, transparency,
 * and roughness instead of warning and turning white.
 */
export function createConfiguredGLTFLoader(manager?: THREE.LoadingManager): GLTFLoader {
  const loader = new GLTFLoader(manager);
  loader.register((parser) => ({
    name: 'KHR_materials_pbrSpecularGlossiness',
    getMaterialType(materialIndex: number) {
      const def = parser.json?.materials?.[materialIndex];
      if (!def?.extensions?.KHR_materials_pbrSpecularGlossiness) return null;
      return THREE.MeshStandardMaterial;
    },
    extendMaterialParams(materialIndex: number, materialParams: Record<string, unknown>) {
      const def = parser.json?.materials?.[materialIndex];
      const ext = def?.extensions?.KHR_materials_pbrSpecularGlossiness as SpecGlossDef | undefined;
      if (!ext) return Promise.resolve();

      const pending: Promise<unknown>[] = [];

      if (Array.isArray(ext.diffuseFactor)) {
        const [r = 1, g = 1, b = 1, a = 1] = ext.diffuseFactor;
        const color = new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
        materialParams.color = color;
        if (a < 0.999) {
          materialParams.opacity = a;
          materialParams.transparent = true;
        }
      } else {
        materialParams.color = new THREE.Color(0xffffff);
      }

      if (ext.diffuseTexture) {
        pending.push(
          parser
            .assignTexture(materialParams, 'map', ext.diffuseTexture, THREE.SRGBColorSpace)
            .catch(() => undefined),
        );
      }

      const gloss = typeof ext.glossinessFactor === 'number' ? ext.glossinessFactor : 0.5;
      materialParams.roughness = THREE.MathUtils.clamp(1 - gloss, 0.08, 1);

      // Approximate metalness from specular intensity when no metallic map exists
      if (Array.isArray(ext.specularFactor)) {
        const [sr = 0.2, sg = 0.2, sb = 0.2] = ext.specularFactor;
        const peak = Math.max(sr, sg, sb);
        materialParams.metalness = peak > 0.65 ? 0.6 : peak > 0.35 ? 0.25 : 0.05;
      } else {
        materialParams.metalness = 0.05;
      }

      if (ext.specularGlossinessTexture) {
        pending.push(
          parser
            .assignTexture(materialParams, 'roughnessMap', ext.specularGlossinessTexture)
            .catch(() => undefined),
        );
      }

      return Promise.all(pending);
    },
  }));
  return loader;
}

/**
 * Strips known optional/non-fatal legacy extensions from extensionsRequired only
 * when they break parsing in strict loaders without changing geometry.
 */
export function isValidGltfBuffer(buf: ArrayBuffer, ext: string): { ok: boolean; error?: string } {
  if (buf.byteLength < 12) {
    return { ok: false, error: 'Arquivo 3D vazio ou incompleto.' };
  }
  const bytes = new Uint8Array(buf, 0, Math.min(buf.byteLength, 32));
  if (ext === 'glb') {
    const dv = new DataView(buf);
    const magic = dv.getUint32(0, true);
    if (magic === 0x46546c67) return { ok: true };
    // Check if an HTML error page was returned instead of a binary GLB
    const head = new TextDecoder().decode(bytes).trim().toLowerCase();
    if (head.startsWith('<!doctype') || head.startsWith('<html')) {
      return { ok: false, error: 'O servidor remoto retornou uma página HTML em vez do arquivo GLB.' };
    }
    return { ok: false, error: 'Arquivo GLB inválido ou corrompido.' };
  }
  if (ext === 'gltf') {
    const head = new TextDecoder().decode(bytes).trim().toLowerCase();
    if (head.startsWith('<!doctype') || head.startsWith('<html')) {
      return { ok: false, error: 'O servidor remoto retornou uma página HTML em vez do arquivo glTF.' };
    }
    try {
      const parsed = JSON.parse(new TextDecoder().decode(buf));
      if (!parsed || typeof parsed !== 'object' || !parsed.asset) {
        return { ok: false, error: 'Arquivo glTF inválido (campo asset ausente).' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Arquivo glTF incompleto ou com JSON inválido.' };
    }
  }
  return { ok: true };
}
