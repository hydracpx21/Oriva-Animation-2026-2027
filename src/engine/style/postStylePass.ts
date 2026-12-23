import * as THREE from 'three';
import type { ProjectStyleSettings } from '../../types';

export const StylizedPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uTime: { value: 0 },
    uPosterizeLevels: { value: 0 },
    uChromaticOffset: { value: 0 },
    uChromaticAngle: { value: 0 },
    uHalftoneStrength: { value: 0 },
    uHalftoneScale: { value: 96 },
    uHalftoneAngle: { value: 30 },
    uHalftoneColor: { value: new THREE.Color('#0d0e16') },
    uGrainStrength: { value: 0 },
    uGrainScale: { value: 1.5 },
    uVignetteStrength: { value: 0 },
    uEdgeInkStrength: { value: 0 },
    uEdgeInkThreshold: { value: 0.14 },
    uEdgeInkColor: { value: new THREE.Color('#090a10') },
    uScanlineStrength: { value: 0 },
    uSaturation: { value: 1 },
    uContrast: { value: 1 },
    uBrightness: { value: 0 },
    uColorTint: { value: new THREE.Color('#ffffff') },
    uColorTintStrength: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uPosterizeLevels;
    uniform float uChromaticOffset;
    uniform float uChromaticAngle;
    uniform float uHalftoneStrength;
    uniform float uHalftoneScale;
    uniform float uHalftoneAngle;
    uniform vec3 uHalftoneColor;
    uniform float uGrainStrength;
    uniform float uGrainScale;
    uniform float uVignetteStrength;
    uniform float uEdgeInkStrength;
    uniform float uEdgeInkThreshold;
    uniform vec3 uEdgeInkColor;
    uniform float uScanlineStrength;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uBrightness;
    uniform vec3 uColorTint;
    uniform float uColorTintStrength;

    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.299, 0.587, 0.114));
    }

    float hash21(vec2 p) {
      p = fract(p * vec2(127.1, 311.7));
      p += dot(p, p + 34.5);
      return fract(p.x * p.y);
    }

    vec2 rot2d(vec2 p, float a) {
      float c = cos(a);
      float s = sin(a);
      return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    }

    void main() {
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec4 centerSample = texture2D(tDiffuse, vUv);
      vec3 col = centerSample.rgb;

      // Chromatic aberration / RGB comic split
      if (uChromaticOffset > 0.0001) {
        float ang = radians(uChromaticAngle);
        vec2 dir = vec2(cos(ang), sin(ang)) * uChromaticOffset;
        float r = texture2D(tDiffuse, clamp(vUv + dir, 0.0, 1.0)).r;
        float g = col.g;
        float b = texture2D(tDiffuse, clamp(vUv - dir, 0.0, 1.0)).b;
        col = vec3(r, g, b);
      }

      // Brightness, Contrast, Saturation
      col += uBrightness;
      col = (col - 0.5) * uContrast + 0.5;
      float gray = luma(col);
      col = mix(vec3(gray), col, uSaturation);

      // Optional manual tint
      if (uColorTintStrength > 0.001) {
        col = mix(col, col * uColorTint, uColorTintStrength);
      }

      // Manual posterization
      if (uPosterizeLevels >= 2.0) {
        col = floor(clamp(col, 0.0, 1.0) * uPosterizeLevels + 0.5) / uPosterizeLevels;
      }

      // Screen-space Ben-Day halftone dots
      if (uHalftoneStrength > 0.001) {
        float aspect = uResolution.x / max(uResolution.y, 1.0);
        vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
        vec2 grid = fract(rot2d(p * uHalftoneScale, radians(uHalftoneAngle))) - 0.5;
        float lum = clamp(luma(col), 0.0, 1.0);
        float radius = (1.0 - lum) * 0.44;
        float dotMask = 1.0 - smoothstep(radius - 0.06, radius + 0.04, length(grid));
        col = mix(col, uHalftoneColor, dotMask * uHalftoneStrength * (1.0 - lum * 0.65));
      }

      // Screen-space Sobel ink edge outlines
      if (uEdgeInkStrength > 0.001) {
        float tl = luma(texture2D(tDiffuse, vUv + texel * vec2(-1.0,  1.0)).rgb);
        float tc = luma(texture2D(tDiffuse, vUv + texel * vec2( 0.0,  1.0)).rgb);
        float tr = luma(texture2D(tDiffuse, vUv + texel * vec2( 1.0,  1.0)).rgb);
        float ml = luma(texture2D(tDiffuse, vUv + texel * vec2(-1.0,  0.0)).rgb);
        float mr = luma(texture2D(tDiffuse, vUv + texel * vec2( 1.0,  0.0)).rgb);
        float bl = luma(texture2D(tDiffuse, vUv + texel * vec2(-1.0, -1.0)).rgb);
        float bc = luma(texture2D(tDiffuse, vUv + texel * vec2( 0.0, -1.0)).rgb);
        float br = luma(texture2D(tDiffuse, vUv + texel * vec2( 1.0, -1.0)).rgb);
        float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
        float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
        float edge = length(vec2(gx, gy));
        float ink = smoothstep(uEdgeInkThreshold, uEdgeInkThreshold + 0.08, edge);
        col = mix(col, uEdgeInkColor, ink * uEdgeInkStrength);
      }

      // Paper / film grain
      if (uGrainStrength > 0.001) {
        vec2 gp = floor((vUv * uResolution) / max(0.5, uGrainScale));
        float n = hash21(gp + floor(uTime * 12.0) * 1.37) - 0.5;
        col += n * uGrainStrength;
      }

      // Scanlines
      if (uScanlineStrength > 0.001) {
        float scan = sin(vUv.y * uResolution.y * 1.25) * 0.5 + 0.5;
        col *= 1.0 - scan * uScanlineStrength;
      }

      // Vignette
      if (uVignetteStrength > 0.001) {
        float dist = distance(vUv, vec2(0.5));
        float vig = smoothstep(0.32, 0.85, dist);
        col *= 1.0 - vig * uVignetteStrength;
      }

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), centerSample.a);
    }
  `,
};

export function syncPostStyleUniforms(
  uniforms: Record<string, THREE.IUniform<any>>,
  style: ProjectStyleSettings,
  width: number,
  height: number,
  time: number,
) {
  (uniforms.uResolution.value as THREE.Vector2).set(width, height);
  uniforms.uTime.value = time;
  uniforms.uPosterizeLevels.value = style.posterizeLevels;
  uniforms.uChromaticOffset.value = style.chromaticOffset;
  uniforms.uChromaticAngle.value = style.chromaticAngle;
  uniforms.uHalftoneStrength.value = style.halftoneStrength;
  uniforms.uHalftoneScale.value = style.halftoneScale;
  uniforms.uHalftoneAngle.value = style.halftoneAngle;
  (uniforms.uHalftoneColor.value as THREE.Color).set(style.halftoneColor);
  uniforms.uGrainStrength.value = style.grainStrength;
  uniforms.uGrainScale.value = style.grainScale;
  uniforms.uVignetteStrength.value = style.vignetteStrength;
  uniforms.uEdgeInkStrength.value = style.edgeInkStrength;
  uniforms.uEdgeInkThreshold.value = style.edgeInkThreshold;
  (uniforms.uEdgeInkColor.value as THREE.Color).set(style.edgeInkColor);
  uniforms.uScanlineStrength.value = style.scanlineStrength;
  uniforms.uSaturation.value = style.saturation;
  uniforms.uContrast.value = style.contrast;
  uniforms.uBrightness.value = style.brightness;
  (uniforms.uColorTint.value as THREE.Color).set(style.colorTint);
  uniforms.uColorTintStrength.value = style.colorTintStrength;
}
