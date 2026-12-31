import * as THREE from 'three';
import type { MaterialData, MaterialStyleData, ProjectStyleSettings } from '../../types';
import { normalizeMaterialStyle } from './animationStyle';

export interface StylizedUniforms {
  [uniform: string]: THREE.IUniform<any>;
  uBaseColor: THREE.IUniform<THREE.Color>;
  uEmissive: THREE.IUniform<THREE.Color>;
  uEmissiveIntensity: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
  uAlphaTest: THREE.IUniform<number>;
  uMap: THREE.IUniform<THREE.Texture | null>;
  uHasMap: THREE.IUniform<number>;
  uUseVertexColors: THREE.IUniform<number>;
  uFlatShading: THREE.IUniform<number>;
  uShaderMode: THREE.IUniform<number>; // 1 = cel/toon, 2 = flat2d
  uLightDir: THREE.IUniform<THREE.Vector3>;
  uLightColor: THREE.IUniform<THREE.Color>;
  uLightIntensity: THREE.IUniform<number>;
  uAmbientColor: THREE.IUniform<THREE.Color>;
  uAmbientLift: THREE.IUniform<number>;
  uToonBands: THREE.IUniform<number>;
  uToonThreshold: THREE.IUniform<number>;
  uToonSoftness: THREE.IUniform<number>;
  uLightWrap: THREE.IUniform<number>;
  uShadowColor: THREE.IUniform<THREE.Color>;
  uShadowStrength: THREE.IUniform<number>;
  uMidtoneColor: THREE.IUniform<THREE.Color>;
  uMidtoneStrength: THREE.IUniform<number>;
  uLightTint: THREE.IUniform<THREE.Color>;
  uSpecularStrength: THREE.IUniform<number>;
  uSpecularThreshold: THREE.IUniform<number>;
  uSpecularSoftness: THREE.IUniform<number>;
  uSpecularColor: THREE.IUniform<THREE.Color>;
  uRimStrength: THREE.IUniform<number>;
  uRimThreshold: THREE.IUniform<number>;
  uRimSoftness: THREE.IUniform<number>;
  uRimColor: THREE.IUniform<THREE.Color>;
  uHalftoneStrength: THREE.IUniform<number>;
  uHalftoneScale: THREE.IUniform<number>;
  uHalftoneAngle: THREE.IUniform<number>;
  uHalftoneThreshold: THREE.IUniform<number>;
  uHalftoneColor: THREE.IUniform<THREE.Color>;
  uHatchStrength: THREE.IUniform<number>;
  uHatchScale: THREE.IUniform<number>;
  uHatchAngle: THREE.IUniform<number>;
  uHatchCross: THREE.IUniform<number>;
  uHatchColor: THREE.IUniform<THREE.Color>;
  uGrainStrength: THREE.IUniform<number>;
  uGrainScale: THREE.IUniform<number>;
  uColorSteps: THREE.IUniform<number>;
  uBoilAmount: THREE.IUniform<number>;
  uBoilSeed: THREE.IUniform<number>;
  uSmearAmount: THREE.IUniform<number>;
  uSmearDir: THREE.IUniform<THREE.Vector2>;
  uHighlightColor: THREE.IUniform<THREE.Color>;
  uHighlightStrength: THREE.IUniform<number>;
}

const STYLIZED_VERT = /* glsl */ `
  uniform float uBoilAmount;
  uniform float uBoilSeed;
  uniform float uSmearAmount;
  uniform vec2 uSmearDir;
  uniform float uUseVertexColors;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vViewPos;
  varying vec3 vColor;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  void main() {
    vUv = uv;
    #ifdef USE_COLOR
      vColor = color;
    #else
      vColor = vec3(1.0);
    #endif

    vec3 pos = position;
    vec3 norm = normalize(normal);

    if (uBoilAmount > 0.0001) {
      float n1 = hash31(floor(pos * 18.0) + uBoilSeed * 1.7) * 2.0 - 1.0;
      float n2 = hash31(floor(pos * 18.0) + uBoilSeed * 2.9 + 11.3) * 2.0 - 1.0;
      float n3 = hash31(floor(pos * 18.0) + uBoilSeed * 4.1 + 27.7) * 2.0 - 1.0;
      pos += vec3(n1, n2, n3) * uBoilAmount;
    }

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vec3 worldNormal = normalize(mat3(modelMatrix) * norm);

    if (uSmearAmount > 0.0001) {
      vec2 dir = normalize(uSmearDir + vec2(1e-5, 0.0));
      float proj = dot(worldPos.xy, dir);
      worldPos.xy += dir * max(0.0, proj) * uSmearAmount * 0.35;
    }

    vec4 mvPos = viewMatrix * worldPos;
    vWorldPos = worldPos.xyz;
    vWorldNormal = worldNormal;
    vViewPos = -mvPos.xyz;

    gl_Position = projectionMatrix * mvPos;
  }
`;

const STYLIZED_FRAG = /* glsl */ `
  uniform vec3 uBaseColor;
  uniform vec3 uEmissive;
  uniform float uEmissiveIntensity;
  uniform float uOpacity;
  uniform float uAlphaTest;
  uniform sampler2D uMap;
  uniform float uHasMap;
  uniform float uUseVertexColors;
  uniform float uFlatShading;
  uniform float uShaderMode;

  uniform vec3 uLightDir;
  uniform vec3 uLightColor;
  uniform float uLightIntensity;
  uniform vec3 uAmbientColor;
  uniform float uAmbientLift;

  uniform float uToonBands;
  uniform float uToonThreshold;
  uniform float uToonSoftness;
  uniform float uLightWrap;
  uniform vec3 uShadowColor;
  uniform float uShadowStrength;
  uniform vec3 uMidtoneColor;
  uniform float uMidtoneStrength;
  uniform vec3 uLightTint;

  uniform float uSpecularStrength;
  uniform float uSpecularThreshold;
  uniform float uSpecularSoftness;
  uniform vec3 uSpecularColor;

  uniform float uRimStrength;
  uniform float uRimThreshold;
  uniform float uRimSoftness;
  uniform vec3 uRimColor;

  uniform float uHalftoneStrength;
  uniform float uHalftoneScale;
  uniform float uHalftoneAngle;
  uniform float uHalftoneThreshold;
  uniform vec3 uHalftoneColor;

  uniform float uHatchStrength;
  uniform float uHatchScale;
  uniform float uHatchAngle;
  uniform float uHatchCross;
  uniform vec3 uHatchColor;

  uniform float uGrainStrength;
  uniform float uGrainScale;
  uniform float uColorSteps;
  uniform float uBoilSeed;

  uniform vec3 uHighlightColor;
  uniform float uHighlightStrength;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vViewPos;
  varying vec3 vColor;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  vec2 rot2d(vec2 p, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  }

  void main() {
    vec4 tex = uHasMap > 0.5 ? texture2D(uMap, vUv) : vec4(1.0);
    float outAlpha = uOpacity * tex.a;
    if (uAlphaTest > 0.0 && tex.a < uAlphaTest) discard;
    if (outAlpha < 0.005) discard;
    vec3 albedo = uBaseColor * tex.rgb;
    if (uUseVertexColors > 0.5) albedo *= vColor;

    vec3 N = normalize(vWorldNormal);
    if (uFlatShading > 0.5) {
      vec3 dx = dFdx(vWorldPos);
      vec3 dy = dFdy(vWorldPos);
      N = normalize(cross(dx, dy));
    }
    if (!gl_FrontFacing) N = -N;

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uLightDir);

    float ndl = dot(N, L);
    float wrapped = clamp((ndl + uLightWrap) / (1.0 + uLightWrap), 0.0, 1.0);
    float lum = wrapped;
    vec3 color = albedo;

    if (uShaderMode < 1.5) {
      // Cel / Toon / Anime / Cartoon manual shading
      float soft = max(0.004, uToonSoftness);
      float bands = max(2.0, floor(uToonBands + 0.5));
      float primary = smoothstep(uToonThreshold - soft, uToonThreshold + soft, wrapped);

      float stepVal = wrapped * (bands - 1.0);
      float idx = floor(stepVal);
      float frac = fract(stepVal);
      float banded = (idx + smoothstep(0.5 - soft, 0.5 + soft, frac)) / (bands - 1.0);

      float shade = mix(banded, primary, clamp(1.0 - (bands - 2.0) * 0.25, 0.0, 1.0) * 0.55);
      lum = shade;

      vec3 shadowed = mix(albedo * 0.35, albedo * uShadowColor + uShadowColor * 0.12, uShadowStrength);
      vec3 midtoned = mix(albedo, mix(albedo, uMidtoneColor, 0.55), uMidtoneStrength);
      vec3 lit = albedo * uLightTint * mix(vec3(1.0), uLightColor, 0.42) * clamp(0.65 + uLightIntensity * 0.32, 0.3, 1.85);
      lit = mix(lit, lit * uHighlightColor + uHighlightColor * 0.08, uHighlightStrength * smoothstep(0.75, 1.0, shade));

      if (shade < 0.5) {
        color = mix(shadowed, midtoned, smoothstep(0.0, 0.5, shade));
      } else {
        color = mix(midtoned, lit, smoothstep(0.5, 1.0, shade));
      }

      // Ambient lift
      color += albedo * uAmbientColor * uAmbientLift * 0.28;

      // Stepped specular highlight (anime/cartoon)
      if (uSpecularStrength > 0.001) {
        vec3 H = normalize(L + V);
        float ndh = max(0.0, dot(N, H));
        float specSoft = max(0.004, uSpecularSoftness);
        float spec = smoothstep(uSpecularThreshold - specSoft, uSpecularThreshold + specSoft, ndh);
        color += uSpecularColor * spec * uSpecularStrength * (0.25 + 0.75 * primary);
      }

      // Stepped Fresnel rim light
      if (uRimStrength > 0.001) {
        float fresnel = 1.0 - max(0.0, dot(N, V));
        float rimSoft = max(0.004, uRimSoftness);
        float rim = smoothstep(uRimThreshold - rimSoft, uRimThreshold + rimSoft, fresnel);
        color += uRimColor * rim * uRimStrength;
      }
    } else {
      // Flat 2D unlit illustration mode
      color = albedo * uLightTint;
      if (uShadowStrength > 0.001) {
        float soft = max(0.004, uToonSoftness);
        float flatCut = smoothstep(uToonThreshold - soft, uToonThreshold + soft, wrapped);
        vec3 shadowed = mix(color, color * uShadowColor, uShadowStrength * 0.65);
        color = mix(shadowed, color, flatCut);
        lum = flatCut;
      } else {
        lum = 1.0;
      }
      if (uRimStrength > 0.001) {
        float fresnel = 1.0 - max(0.0, dot(N, V));
        float rim = smoothstep(uRimThreshold - max(0.004, uRimSoftness), uRimThreshold + max(0.004, uRimSoftness), fresnel);
        color += uRimColor * rim * uRimStrength;
      }
    }

    // Halftone Ben-Day dots masked to shadows/midtones (Spider-Verse / comic style)
    if (uHalftoneStrength > 0.001) {
      float scale = max(4.0, uHalftoneScale);
      vec2 sp = rot2d(gl_FragCoord.xy / scale, radians(uHalftoneAngle));
      vec2 cell = fract(sp) - 0.5;
      float shadowMask = smoothstep(uHalftoneThreshold + 0.12, uHalftoneThreshold - 0.28, lum);
      float dotRadius = 0.44 * shadowMask;
      float dist = length(cell);
      float dotMask = 1.0 - smoothstep(dotRadius - 0.07, dotRadius + 0.04, dist);
      color = mix(color, uHalftoneColor, dotMask * shadowMask * uHalftoneStrength);
    }

    // Angled ink hatching / cross-hatching in shadows
    if (uHatchStrength > 0.001) {
      float hScale = max(4.0, uHatchScale);
      vec2 hp1 = rot2d(gl_FragCoord.xy / hScale, radians(uHatchAngle));
      float line1 = 1.0 - smoothstep(0.08, 0.22, abs(fract(hp1.x) - 0.5));
      float hMask1 = smoothstep(0.55, 0.15, lum);
      float hatch = line1 * hMask1;
      if (uHatchCross > 0.5) {
        vec2 hp2 = rot2d(gl_FragCoord.xy / hScale, radians(uHatchAngle + 90.0));
        float line2 = 1.0 - smoothstep(0.08, 0.22, abs(fract(hp2.x) - 0.5));
        float hMask2 = smoothstep(0.28, 0.02, lum);
        hatch = max(hatch, line2 * hMask2);
      }
      color = mix(color, uHatchColor, hatch * uHatchStrength);
    }

    // Procedural surface paper / brush grain
    if (uGrainStrength > 0.001) {
      float g = hash21(floor(gl_FragCoord.xy / max(0.5, uGrainScale * 0.12)) + uBoilSeed * 3.1) - 0.5;
      color += g * uGrainStrength * 0.28;
    }

    // Manual color posterization
    if (uColorSteps >= 2.0) {
      color = floor(color * uColorSteps + 0.5) / uColorSteps;
    }

    // Emissive
    color += uEmissive * uEmissiveIntensity;

    gl_FragColor = vec4(max(color, vec3(0.0)), outAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface SmoothWeldCache {
  vCount: number;
  groupCount: number;
  groupOfVertex: Int32Array;
  accum: Float32Array;
}

/**
 * Computes and caches position-welded smooth normals (`aSmoothNormal`) on any BufferGeometry.
 * Welds vertices sharing the exact quantized bind/rest XYZ position so hard edges, UV seams,
 * and split vertices on cubes or imported humanoid meshes never split or invert during outline extrusion.
 * Reuses the cached weld table on animated skinned frames for zero-GC performance.
 */
export function ensureSmoothOutlineNormals(geo: THREE.BufferGeometry): void {
  const posAttr = geo.getAttribute('position');
  if (!posAttr) return;
  const vCount = posAttr.count;
  if (vCount === 0) return;

  let normAttr = geo.getAttribute('normal');
  if (!normAttr || normAttr.count !== vCount) {
    geo.computeVertexNormals();
    normAttr = geo.getAttribute('normal');
  }
  if (!normAttr) return;

  let cache = geo.userData.__smoothOutlineWeld as SmoothWeldCache | undefined;
  if (!cache || cache.vCount !== vCount) {
    const map = new Map<string, number>();
    const groupOfVertex = new Int32Array(vCount);
    let groupCount = 0;
    for (let i = 0; i < vCount; i++) {
      const x = Math.round(posAttr.getX(i) * 1e4);
      const y = Math.round(posAttr.getY(i) * 1e4);
      const z = Math.round(posAttr.getZ(i) * 1e4);
      const key = `${x},${y},${z}`;
      let gid = map.get(key);
      if (gid === undefined) {
        gid = groupCount++;
        map.set(key, gid);
      }
      groupOfVertex[i] = gid;
    }
    cache = {
      vCount,
      groupCount,
      groupOfVertex,
      accum: new Float32Array(groupCount * 3),
    };
    geo.userData.__smoothOutlineWeld = cache;
  }

  const { groupOfVertex, accum } = cache;
  accum.fill(0);

  for (let i = 0; i < vCount; i++) {
    const nx = normAttr.getX(i);
    const ny = normAttr.getY(i);
    const nz = normAttr.getZ(i);
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) continue;
    const lenSq = nx * nx + ny * ny + nz * nz;
    if (lenSq < 1e-10) continue;
    const inv = 1 / Math.sqrt(lenSq);
    const g3 = groupOfVertex[i] * 3;
    accum[g3] += nx * inv;
    accum[g3 + 1] += ny * inv;
    accum[g3 + 2] += nz * inv;
  }

  let smoothAttr = geo.getAttribute('aSmoothNormal') as THREE.BufferAttribute | undefined;
  if (!smoothAttr || smoothAttr.count !== vCount) {
    smoothAttr = new THREE.BufferAttribute(new Float32Array(vCount * 3), 3);
    geo.setAttribute('aSmoothNormal', smoothAttr);
  }
  const out = smoothAttr.array as Float32Array;

  for (let i = 0; i < vCount; i++) {
    const g3 = groupOfVertex[i] * 3;
    let sx = accum[g3];
    let sy = accum[g3 + 1];
    let sz = accum[g3 + 2];
    let lenSq = sx * sx + sy * sy + sz * sz;
    if (lenSq < 1e-10 || !Number.isFinite(lenSq)) {
      sx = normAttr.getX(i);
      sy = normAttr.getY(i);
      sz = normAttr.getZ(i);
      lenSq = sx * sx + sy * sy + sz * sz;
    }
    const i3 = i * 3;
    if (lenSq > 1e-10 && Number.isFinite(lenSq)) {
      const inv = 1 / Math.sqrt(lenSq);
      out[i3] = sx * inv;
      out[i3 + 1] = sy * inv;
      out[i3 + 2] = sz * inv;
    } else {
      out[i3] = 0;
      out[i3 + 1] = 1;
      out[i3 + 2] = 0;
    }
  }
  smoothAttr.needsUpdate = true;
}

const OUTLINE_VERT = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  attribute vec3 aSmoothNormal;
  uniform float uWidth;
  uniform float uJitter;
  uniform float uBoilSeed;
  uniform float uSmearAmount;
  uniform vec2 uSmearDir;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  void main() {
    vec3 baseNormal = dot(aSmoothNormal, aSmoothNormal) > 1e-6 ? aSmoothNormal : normal;
    vec3 objectNormal = vec3(baseNormal);
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>

    vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
    if (uSmearAmount > 0.0001) {
      vec2 dir = normalize(uSmearDir + vec2(1e-5, 0.0));
      float proj = dot(worldPos.xy, dir);
      worldPos.xy += dir * max(0.0, proj) * uSmearAmount * 0.35;
    }

    vec4 mvPos = viewMatrix * worldPos;
    float nLen = length(objectNormal);
    vec3 safeLocalN = nLen > 1e-5 ? objectNormal / nLen : vec3(0.0, 1.0, 0.0);
    vec3 viewN = normalMatrix * safeLocalN;
    float viewNLen = length(viewN);
    vec3 vDir = viewNLen > 1e-5 ? viewN / viewNLen : vec3(0.0, 1.0, 0.0);

    float camDist = max(0.35, -mvPos.z);
    float j = 0.0;
    if (uJitter > 0.0001) {
      j = (hash31(floor(worldPos.xyz * 14.0) + uBoilSeed * 2.3) * 2.0 - 1.0) * uJitter;
    }
    float rawWidth = max(0.0, uWidth + j);
    float viewThickness = rawWidth * clamp(camDist * 0.24, 0.20, 1.65);

    // Extrude cleanly in view XY and push slightly deeper (-Z) behind the base mesh
    // so BackSide hull never bleeds in front of thin limbs, fingers, face features, or DoubleSide sheets.
    mvPos.xy += vDir.xy * viewThickness;
    float depthPush = max(viewThickness * 0.45, 0.0025);
    mvPos.z -= depthPush + max(0.0, -vDir.z) * (viewThickness * 0.15);

    gl_Position = projectionMatrix * mvPos;
  }
`;

const OUTLINE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;

  void main() {
    gl_FragColor = vec4(uColor, uOpacity);
    #include <colorspace_fragment>
  }
`;

export function createStylizedMaterial(mat: MaterialData, baseMap: THREE.Texture | null): THREE.ShaderMaterial {
  const s = normalizeMaterialStyle(mat.style);
  const uniforms: StylizedUniforms = {
    uBaseColor: { value: new THREE.Color(baseMap ? '#ffffff' : mat.color) },
    uEmissive: { value: new THREE.Color(mat.emissive) },
    uEmissiveIntensity: { value: mat.emissiveIntensity },
    uOpacity: { value: mat.opacity },
    uAlphaTest: { value: mat.alphaTest ?? (mat.transparent ? 0.01 : 0) },
    uMap: { value: baseMap },
    uHasMap: { value: baseMap ? 1 : 0 },
    uUseVertexColors: { value: mat.vertexColors ? 1 : 0 },
    uFlatShading: { value: mat.flatShading ? 1 : 0 },
    uShaderMode: { value: s.shaderModel === 'flat2d' ? 2 : 1 },
    uLightDir: { value: new THREE.Vector3(0.5, 0.8, 0.55).normalize() },
    uLightColor: { value: new THREE.Color('#fff6ea') },
    uLightIntensity: { value: 1.4 },
    uAmbientColor: { value: new THREE.Color('#9fb4ff') },
    uAmbientLift: { value: 0.25 },
    uToonBands: { value: s.toonBands },
    uToonThreshold: { value: s.toonThreshold },
    uToonSoftness: { value: s.toonSoftness },
    uLightWrap: { value: s.lightWrap },
    uShadowColor: { value: new THREE.Color(s.shadowColor) },
    uShadowStrength: { value: s.shadowStrength },
    uMidtoneColor: { value: new THREE.Color(s.midtoneColor) },
    uMidtoneStrength: { value: s.midtoneStrength },
    uLightTint: { value: new THREE.Color(s.lightTint) },
    uSpecularStrength: { value: s.specularStrength },
    uSpecularThreshold: { value: s.specularThreshold },
    uSpecularSoftness: { value: s.specularSoftness },
    uSpecularColor: { value: new THREE.Color(s.specularColor) },
    uRimStrength: { value: s.rimStrength },
    uRimThreshold: { value: s.rimThreshold },
    uRimSoftness: { value: s.rimSoftness },
    uRimColor: { value: new THREE.Color(s.rimColor) },
    uHalftoneStrength: { value: s.halftoneStrength },
    uHalftoneScale: { value: s.halftoneScale },
    uHalftoneAngle: { value: s.halftoneAngle },
    uHalftoneThreshold: { value: s.halftoneThreshold },
    uHalftoneColor: { value: new THREE.Color(s.halftoneColor) },
    uHatchStrength: { value: s.hatchStrength },
    uHatchScale: { value: s.hatchScale },
    uHatchAngle: { value: s.hatchAngle },
    uHatchCross: { value: s.hatchCross ? 1 : 0 },
    uHatchColor: { value: new THREE.Color(s.hatchColor) },
    uGrainStrength: { value: s.grainStrength },
    uGrainScale: { value: s.grainScale },
    uColorSteps: { value: s.colorSteps },
    uBoilAmount: { value: 0 },
    uBoilSeed: { value: 0 },
    uSmearAmount: { value: 0 },
    uSmearDir: { value: new THREE.Vector2(1, 0) },
    uHighlightColor: { value: new THREE.Color('#fff8ec') },
    uHighlightStrength: { value: 0 },
  };

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: STYLIZED_VERT,
    fragmentShader: STYLIZED_FRAG,
    transparent: mat.transparent || mat.opacity < 1,
    side: mat.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    wireframe: mat.wireframe,
    vertexColors: Boolean(mat.vertexColors),
  });
}

export function createOutlineMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uWidth: { value: 0.018 },
      uJitter: { value: 0 },
      uBoilSeed: { value: 0 },
      uSmearAmount: { value: 0 },
      uSmearDir: { value: new THREE.Vector2(1, 0) },
      uColor: { value: new THREE.Color('#0b0c12') },
      uOpacity: { value: 1 },
    },
    vertexShader: OUTLINE_VERT,
    fragmentShader: OUTLINE_FRAG,
    side: THREE.BackSide,
    transparent: false,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

const SELECTION_OUTLINE_VERT = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  attribute vec3 aSmoothNormal;
  uniform float uThickness;
  uniform float uMaxOffset;
  void main() {
    vec3 baseNormal = dot(aSmoothNormal, aSmoothNormal) > 1e-6 ? aSmoothNormal : normal;
    vec3 objectNormal = vec3(baseNormal);
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    vec4 mvPos = modelViewMatrix * vec4(transformed, 1.0);
    float dist = max(0.35, -mvPos.z);
    float nLen = length(objectNormal);
    vec3 safeLocalN = nLen > 1e-5 ? objectNormal / nLen : vec3(0.0, 1.0, 0.0);
    vec3 viewN = normalMatrix * safeLocalN;
    float viewNLen = length(viewN);
    vec3 vDir = viewNLen > 1e-5 ? viewN / viewNLen : vec3(0.0, 1.0, 0.0);
    float offset = clamp(dist * uThickness, 0.002, uMaxOffset);
    mvPos.xy += vDir.xy * offset;
    mvPos.z -= max(offset * 0.35, 0.002);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SELECTION_OUTLINE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  void main() {
    gl_FragColor = vec4(uColor, uOpacity);
  }
`;

export function createSelectionOutlineMaterial(color = '#35d6c8', opacity = 0.92): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uThickness: { value: 0.0055 },
      uMaxOffset: { value: 0.25 },
    },
    vertexShader: SELECTION_OUTLINE_VERT,
    fragmentShader: SELECTION_OUTLINE_FRAG,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });
}

const _tmpShadowColor = new THREE.Color();

export function syncStylizedMaterial(
  shaderMat: THREE.ShaderMaterial,
  mat: MaterialData,
  style: MaterialStyleData,
  projStyle: ProjectStyleSettings,
  lightDir: THREE.Vector3,
  lightColor: THREE.Color,
  lightIntensity: number,
  effectiveMode: 'cel' | 'flat2d',
  boilAmount: number,
  boilSeed: number,
  smearAmount: number,
  smearAngleDeg: number,
) {
  const u = shaderMat.uniforms as StylizedUniforms;
  const hasMap = Boolean(u.uMap.value);
  if (!hasMap) u.uBaseColor.value.set(mat.color);
  u.uEmissive.value.set(mat.emissive);
  u.uEmissiveIntensity.value = mat.emissiveIntensity;
  u.uOpacity.value = mat.opacity;
  u.uAlphaTest.value = mat.alphaTest ?? (mat.transparent ? 0.01 : 0);
  u.uFlatShading.value = mat.flatShading ? 1 : 0;
  u.uShaderMode.value = effectiveMode === 'flat2d' ? 2 : 1;

  u.uLightDir.value.copy(lightDir);
  u.uLightColor.value.copy(lightColor);
  u.uLightIntensity.value = lightIntensity;
  u.uAmbientColor.value.set(projStyle.ambientColor);
  u.uAmbientLift.value = projStyle.ambientLift;

  u.uToonBands.value = style.toonBands;
  u.uToonThreshold.value = style.toonThreshold;
  u.uToonSoftness.value = style.toonSoftness;
  u.uLightWrap.value = style.lightWrap;

  u.uShadowColor.value.set(style.shadowColor);
  u.uShadowStrength.value = Math.min(1, Math.max(0, style.shadowStrength));
  if (projStyle.shadowStrength > 0.001) {
    _tmpShadowColor.set(projStyle.shadowColor);
    u.uShadowColor.value.lerp(_tmpShadowColor, Math.min(1, projStyle.shadowStrength) * (projStyle.useCustomLight ? 1 : 0.45));
  }

  u.uMidtoneColor.value.set(style.midtoneColor);
  u.uMidtoneStrength.value = style.midtoneStrength;
  u.uLightTint.value.set(style.lightTint);
  u.uHighlightColor.value.set(projStyle.highlightColor);
  u.uHighlightStrength.value = projStyle.highlightStrength;

  u.uSpecularStrength.value = style.specularStrength;
  u.uSpecularThreshold.value = style.specularThreshold;
  u.uSpecularSoftness.value = style.specularSoftness;
  u.uSpecularColor.value.set(style.specularColor);

  u.uRimStrength.value = style.rimStrength;
  u.uRimThreshold.value = style.rimThreshold;
  u.uRimSoftness.value = style.rimSoftness;
  u.uRimColor.value.set(style.rimColor);

  u.uHalftoneStrength.value = style.halftoneStrength;
  u.uHalftoneScale.value = style.halftoneScale;
  u.uHalftoneAngle.value = style.halftoneAngle;
  u.uHalftoneThreshold.value = style.halftoneThreshold;
  u.uHalftoneColor.value.set(style.halftoneColor);

  u.uHatchStrength.value = style.hatchStrength;
  u.uHatchScale.value = style.hatchScale;
  u.uHatchAngle.value = style.hatchAngle;
  u.uHatchCross.value = style.hatchCross ? 1 : 0;
  u.uHatchColor.value.set(style.hatchColor);

  u.uGrainStrength.value = style.grainStrength;
  u.uGrainScale.value = style.grainScale;
  u.uColorSteps.value = style.colorSteps;

  u.uBoilAmount.value = boilAmount;
  u.uBoilSeed.value = boilSeed;
  u.uSmearAmount.value = smearAmount;
  const rad = (smearAngleDeg * Math.PI) / 180;
  u.uSmearDir.value.set(Math.cos(rad), Math.sin(rad));

  shaderMat.transparent = mat.transparent || mat.opacity < 1;
  shaderMat.side = mat.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
  shaderMat.wireframe = mat.wireframe;
}
