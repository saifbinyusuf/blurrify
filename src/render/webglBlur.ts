import type { BlurRenderConfig, CompactMask } from '../types/pipeline';
import type { ActiveBlurRegion } from './filterTracks';
import { interpolateCompactMask } from './maskInterpolator';

export type CompositorCanvas = HTMLCanvasElement | OffscreenCanvas;
export type CompositorSource =
  | ImageBitmap
  | VideoFrame
  | HTMLCanvasElement
  | OffscreenCanvas
  | HTMLImageElement
  | HTMLVideoElement;

export type VideoRotation = 0 | 90 | 180 | 270;

export interface CompositorDimensions {
  width: number;
  height: number;
  /** Original unrotated reference height used to scale maskPaddingPx proportionally when downscaling. */
  referenceHeight?: number;
  /** Optional clockwise container rotation applied directly in WebGL2 shaders (avoids full-res 2D copy). */
  rotation?: VideoRotation;
}

/**
 * Returns the intrinsic pixel dimensions of a supported drawable source.
 */
export function getSourceDimensions(source: CompositorSource): CompositorDimensions {
  if (typeof VideoFrame !== 'undefined' && source instanceof VideoFrame) {
    return {
      width: source.displayWidth || source.codedWidth || 0,
      height: source.displayHeight || source.codedHeight || 0,
    };
  }
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    return {
      width: source.videoWidth || 0,
      height: source.videoHeight || 0,
    };
  }
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    return {
      width: source.naturalWidth || source.width || 0,
      height: source.naturalHeight || source.height || 0,
    };
  }
  if ('displayWidth' in source) {
    return {
      width: source.displayWidth || source.codedWidth || 0,
      height: source.displayHeight || source.codedHeight || 0,
    };
  }
  return {
    width: source.width || 0,
    height: source.height || 0,
  };
}

type Any2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const FULLSCREEN_VERTEX_SRC = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2(3.0, -1.0),
  vec2(-1.0, 3.0)
);
out vec2 v_uv;
void main() {
  vec2 p = POS[gl_VertexID];
  v_uv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

// Region quad vertex shader (top-left display coords -> WebGL NDC)
const MASK_QUAD_VERTEX_SRC = `#version 300 es
precision highp float;
uniform vec4 u_quadRect; // (x, y, w, h) in normalized display coords [0, 1], top-left origin
const vec2 CORNERS[4] = vec2[4](
  vec2(0.0, 0.0),
  vec2(1.0, 0.0),
  vec2(0.0, 1.0),
  vec2(1.0, 1.0)
);
out vec2 v_displayPos;
void main() {
  vec2 c = CORNERS[gl_VertexID];
  vec2 d = u_quadRect.xy + c * u_quadRect.zw;
  v_displayPos = d;
  gl_Position = vec4(d.x * 2.0 - 1.0, 1.0 - d.y * 2.0, 0.0, 1.0);
}
`;

// GPU mask rasterizer: blends keyframe CompactMasks with anti-ghosting motion envelope
// + 8/16-direction isotropic disk dilation OR exact analytical SDF rounded rectangle.
const MASK_QUAD_FRAGMENT_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_maskA;
uniform sampler2D u_maskB;
uniform int u_mode;        // 0 = CompactMask silhouette, 1 = SDF rounded box
uniform int u_hasMaskB;    // 1 when GPU-blending bracketing keyframe masks
uniform float u_alpha;
uniform float u_motionDelta;
uniform vec4 u_bbox;       // normalized display [x, y, w, h]
uniform vec2 u_res;        // display pixel dimensions (width, height)
uniform float u_padPx;     // dilation radius in display pixels
uniform vec2 u_boxCenterPx;
uniform vec2 u_boxHalfSizePx;
uniform float u_cornerRadiusPx;
in vec2 v_displayPos;
out vec4 fragColor;

float sampleBlended(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
  float va = texture(u_maskA, uv).r;
  if (u_hasMaskB == 0) return va;
  float vb = texture(u_maskB, uv).r;
  float lerpVal = mix(va, vb, u_alpha);
  if (u_motionDelta <= 0.012) return lerpVal;
  float envelopeWeight = 0.75 + 0.25 * min(1.0, u_motionDelta * 12.0);
  float envelope = max(va, vb) * envelopeWeight;
  return min(1.0, max(lerpVal, envelope));
}

const vec2 RING8[8] = vec2[8](
  vec2(1.0, 0.0),
  vec2(0.70710678, 0.70710678),
  vec2(0.0, 1.0),
  vec2(-0.70710678, 0.70710678),
  vec2(-1.0, 0.0),
  vec2(-0.70710678, -0.70710678),
  vec2(0.0, -1.0),
  vec2(0.70710678, -0.70710678)
);

const vec2 RING8_MID[8] = vec2[8](
  vec2(0.92387953, 0.38268343),
  vec2(0.38268343, 0.92387953),
  vec2(-0.38268343, 0.92387953),
  vec2(-0.92387953, 0.38268343),
  vec2(-0.92387953, -0.38268343),
  vec2(-0.38268343, -0.92387953),
  vec2(0.38268343, -0.92387953),
  vec2(0.92387953, -0.38268343)
);

void main() {
  if (u_mode == 1) {
    vec2 p = v_displayPos * u_res - u_boxCenterPx;
    vec2 q = abs(p) - (u_boxHalfSizePx - vec2(u_cornerRadiusPx));
    float sdf = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_cornerRadiusPx;
    float a = 1.0 - smoothstep(-0.75, 0.75, sdf);
    fragColor = vec4(a, 0.0, 0.0, 1.0);
    return;
  }

  vec2 invBbox = 1.0 / max(vec2(1e-5), u_bbox.zw);
  vec2 baseUv = (v_displayPos - u_bbox.xy) * invBbox;
  float best = sampleBlended(baseUv);

  if (u_padPx > 0.25 && best < 0.996) {
    vec2 padUv = (u_padPx / max(vec2(1.0), u_res)) * invBbox;
    for (int i = 0; i < 8; i += 1) {
      best = max(best, sampleBlended(baseUv - RING8[i] * padUv));
    }
    if (u_padPx > 12.0 && best < 0.996) {
      vec2 halfPadUv = padUv * 0.5;
      for (int i = 0; i < 8; i += 1) {
        best = max(best, sampleBlended(baseUv - RING8_MID[i] * halfPadUv));
      }
    }
  }

  fragColor = vec4(best, 0.0, 0.0, 1.0);
}
`;

// 4-tap anti-aliased downsample + container rotation into the quarter/half-res blur pyramid
const DOWNSAMPLE_ROTATE_FRAGMENT_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_srcTexelSize;
uniform int u_rotation; // 0, 90, 180, 270 clockwise
in vec2 v_uv;
out vec4 fragColor;

vec2 rotateDisplayToSrc(vec2 d, int rot) {
  if (rot == 90) return vec2(d.y, 1.0 - d.x);
  if (rot == 180) return vec2(1.0 - d.x, 1.0 - d.y);
  if (rot == 270) return vec2(1.0 - d.y, d.x);
  return d;
}

void main() {
  vec2 displayUv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec2 srcUv = rotateDisplayToSrc(displayUv, u_rotation);
  vec2 off = u_srcTexelSize * 1.25;
  vec4 acc = texture(u_tex, clamp(srcUv + vec2(-off.x, -off.y), vec2(0.0), vec2(1.0)));
  acc += texture(u_tex, clamp(srcUv + vec2(off.x, -off.y), vec2(0.0), vec2(1.0)));
  acc += texture(u_tex, clamp(srcUv + vec2(-off.x, off.y), vec2(0.0), vec2(1.0)));
  acc += texture(u_tex, clamp(srcUv + vec2(off.x, off.y), vec2(0.0), vec2(1.0)));
  fragColor = acc * 0.25;
}
`;

// Separable 9-tap Gaussian blur pass (used for both color blur pyramid and R8 mask feather)
const BLUR_FRAGMENT_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_texelSize;
uniform vec2 u_direction;
uniform float u_radius;
in vec2 v_uv;
out vec4 fragColor;

void main() {
  vec2 stepUv = u_direction * u_texelSize * u_radius;
  vec4 acc = texture(u_tex, v_uv) * 0.2270270270;
  acc += texture(u_tex, clamp(v_uv + stepUv * 1.0, vec2(0.0), vec2(1.0))) * 0.1945945946;
  acc += texture(u_tex, clamp(v_uv - stepUv * 1.0, vec2(0.0), vec2(1.0))) * 0.1945945946;
  acc += texture(u_tex, clamp(v_uv + stepUv * 2.0, vec2(0.0), vec2(1.0))) * 0.1216216216;
  acc += texture(u_tex, clamp(v_uv - stepUv * 2.0, vec2(0.0), vec2(1.0))) * 0.1216216216;
  acc += texture(u_tex, clamp(v_uv + stepUv * 3.0, vec2(0.0), vec2(1.0))) * 0.0540540541;
  acc += texture(u_tex, clamp(v_uv - stepUv * 3.0, vec2(0.0), vec2(1.0))) * 0.0540540541;
  acc += texture(u_tex, clamp(v_uv + stepUv * 4.0, vec2(0.0), vec2(1.0))) * 0.0162162162;
  acc += texture(u_tex, clamp(v_uv - stepUv * 4.0, vec2(0.0), vec2(1.0))) * 0.0162162162;
  fragColor = acc;
}
`;

// Composite original with blurred, mosaic/pixelate, or solid black fill via GPU R8 mask
const COMPOSITE_FRAGMENT_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_orig;
uniform sampler2D u_blur;
uniform sampler2D u_mask;
uniform vec2 u_resolution;
uniform int u_style;    // 0 = gaussian, 1 = pixelate, 2 = solid_black
uniform int u_hasMask;  // 0 when regions.length == 0
uniform int u_rotation; // 0, 90, 180, 270 clockwise
uniform float u_blockSize;
in vec2 v_uv;
out vec4 fragColor;

vec2 rotateDisplayToSrc(vec2 d, int rot) {
  if (rot == 90) return vec2(d.y, 1.0 - d.x);
  if (rot == 180) return vec2(1.0 - d.x, 1.0 - d.y);
  if (rot == 270) return vec2(1.0 - d.y, d.x);
  return d;
}

void main() {
  vec2 displayUv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec2 origUv = rotateDisplayToSrc(displayUv, u_rotation);
  vec4 orig = texture(u_orig, origUv);
  if (u_hasMask == 0) {
    fragColor = orig;
    return;
  }

  float m = texture(u_mask, v_uv).r;
  if (m <= 0.002) {
    fragColor = orig;
    return;
  }

  // Smooth outer feather while making interior & moving-edge pixels 100% opaque blur
  float opacity = smoothstep(0.16, 0.44, m);
  if (opacity <= 0.002) {
    fragColor = orig;
    return;
  }

  vec4 effectColor;
  if (u_style == 0) {
    effectColor = texture(u_blur, v_uv);
  } else if (u_style == 1) {
    vec2 cell = max(vec2(1.0), vec2(u_blockSize));
    vec2 snappedDisplay = (floor((displayUv * u_resolution) / cell) + 0.5) * cell / u_resolution;
    vec2 snappedSrc = rotateDisplayToSrc(clamp(snappedDisplay, vec2(0.0), vec2(1.0)), u_rotation);
    effectColor = texture(u_orig, clamp(snappedSrc, vec2(0.0), vec2(1.0)));
  } else {
    effectColor = vec4(0.03, 0.04, 0.06, orig.a);
  }

  fragColor = mix(orig, effectColor, opacity);
}
`;

function createScratchCanvas(width: number, height: number): CompositorCanvas {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function get2DContext(canvas: CompositorCanvas): Any2DContext | null {
  return canvas.getContext('2d') as Any2DContext | null;
}

function drawRotatedSource2D(
  ctx: Any2DContext,
  source: CompositorSource,
  outW: number,
  outH: number,
  rotation: VideoRotation,
): void {
  if (rotation === 0) {
    ctx.drawImage(source, 0, 0, outW, outH);
    return;
  }
  ctx.save();
  if (rotation === 90) {
    ctx.translate(outW, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(source, 0, 0, outH, outW);
  } else if (rotation === 180) {
    ctx.translate(outW, outH);
    ctx.rotate(Math.PI);
    ctx.drawImage(source, 0, 0, outW, outH);
  } else {
    ctx.translate(0, outH);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(source, 0, 0, outH, outW);
  }
  ctx.restore();
}

function drawRoundedRectPath(
  ctx: Any2DContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
  } else {
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }
}

function rasterizeCompactMaskToCanvas(
  mask: CompactMask,
  target: CompositorCanvas,
): void {
  target.width = mask.width;
  target.height = mask.height;
  const ctx = get2DContext(target);
  if (!ctx) return;

  const imgData = ctx.createImageData(mask.width, mask.height);
  const px = imgData.data;
  const alpha = mask.alphaData;
  for (let i = 0; i < alpha.length; i += 1) {
    const o = i * 4;
    px[o] = 255;
    px[o + 1] = 255;
    px[o + 2] = 255;
    px[o + 3] = alpha[i];
  }
  ctx.putImageData(imgData, 0, 0);
}

function resolveRegionMaskForCanvas2D(region: ActiveBlurRegion): CompactMask | undefined {
  if (region.mask && region.mask.alphaData.length === region.mask.width * region.mask.height) {
    return region.mask;
  }
  if (region.gpuMaskBlend) {
    return interpolateCompactMask(
      region.gpuMaskBlend.prevMask,
      region.gpuMaskBlend.nextMask,
      region.gpuMaskBlend.alpha,
      region.gpuMaskBlend.motionDelta,
    );
  }
  return undefined;
}

/**
 * Builds an alpha mask canvas for Canvas 2D fallback mode, returning the dirty
 * bounding box so smoothstep postprocessing skips untouched background pixels.
 */
function buildMaskCanvas2D(
  target: CompositorCanvas,
  width: number,
  height: number,
  regions: readonly ActiveBlurRegion[],
  maskPaddingPx: number,
  auxMaskCanvas: CompositorCanvas,
  dilationCanvas: CompositorCanvas,
  padScale = 1,
): { minX: number; minY: number; maxX: number; maxY: number } {
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;
  const ctx = get2DContext(target);
  if (!ctx) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  ctx.clearRect(0, 0, width, height);

  const basePad = Math.max(0, Math.min(40, maskPaddingPx));
  const feather = Math.max(3, Math.round(Math.min(width, height) * 0.006));

  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;

  for (const region of regions) {
    const x = region.bbox[0] * width;
    const y = region.bbox[1] * height;
    const w = region.bbox[2] * width;
    const h = region.bbox[3] * height;
    if (w <= 0 || h <= 0) continue;

    const motionBoost = Math.max(0, region.motionBoostPx ?? 0) * padScale;
    const pad = Math.min(48, basePad + motionBoost);
    const margin = pad + feather * 3 + 2;
    minX = Math.min(minX, x - margin);
    minY = Math.min(minY, y - margin);
    maxX = Math.max(maxX, x + w + margin);
    maxY = Math.max(maxY, y + h + margin);

    const resolvedMask = resolveRegionMaskForCanvas2D(region);
    if (resolvedMask && resolvedMask.alphaData.length === resolvedMask.width * resolvedMask.height) {
      rasterizeCompactMaskToCanvas(resolvedMask, auxMaskCanvas);

      if (dilationCanvas.width !== width) dilationCanvas.width = width;
      if (dilationCanvas.height !== height) dilationCanvas.height = height;
      const dCtx = get2DContext(dilationCanvas);
      if (dCtx) {
        dCtx.clearRect(0, 0, width, height);
        dCtx.imageSmoothingEnabled = true;
        dCtx.imageSmoothingQuality = 'high';
        if (pad > 0) {
          const steps = 8;
          for (let i = 0; i < steps; i += 1) {
            const angle = (i / steps) * Math.PI * 2;
            const ox = Math.cos(angle) * pad;
            const oy = Math.sin(angle) * pad;
            dCtx.drawImage(auxMaskCanvas, x + ox, y + oy, w, h);
          }
          if (pad > 12) {
            const halfPad = pad * 0.5;
            for (let i = 0; i < steps; i += 1) {
              const angle = ((i + 0.5) / steps) * Math.PI * 2;
              const ox = Math.cos(angle) * halfPad;
              const oy = Math.sin(angle) * halfPad;
              dCtx.drawImage(auxMaskCanvas, x + ox, y + oy, w, h);
            }
          }
        }
        dCtx.drawImage(auxMaskCanvas, x, y, w, h);

        ctx.save();
        try {
          ctx.filter = `blur(${feather}px)`;
        } catch {
          // Filter unsupported
        }
        ctx.drawImage(dilationCanvas, 0, 0);
        ctx.restore();
      }
    } else {
      const rx = x - pad;
      const ry = y - pad;
      const rw = w + pad * 2;
      const rh = h + pad * 2;
      const cornerRadius = Math.min(rw, rh) * 0.18;

      ctx.save();
      ctx.fillStyle = '#ffffff';
      try {
        ctx.filter = `blur(${feather}px)`;
      } catch {
        // Filter unsupported
      }
      drawRoundedRectPath(ctx, rx, ry, rw, rh, cornerRadius);
      ctx.fill();
      ctx.restore();
    }
  }

  return {
    minX: Math.max(0, Math.floor(minX)),
    minY: Math.max(0, Math.floor(minY)),
    maxX: Math.min(width, Math.ceil(maxX)),
    maxY: Math.min(height, Math.ceil(maxY)),
  };
}

function computeBlurParams(width: number, height: number, intensity: number): {
  sigmaPx: number;
  blockSizePx: number;
  pyramidDivisor: 2 | 4;
  radiusPerPassScaled: number;
  passPairs: number;
} {
  const clamped = Math.max(1, Math.min(100, intensity));
  const t = clamped / 100;
  const minDim = Math.max(64, Math.min(width, height));
  const sigmaPx = Math.max(2, t * Math.max(24, minDim * 0.045));
  const blockSizePx = Math.max(4, Math.round(t * Math.max(28, minDim * 0.055)));

  // Use quarter-res pyramid for normal/strong blurs (Nyquist-safe, 16x fewer pixels)
  // and half-res for very light blurs (<18%) so subtle radii stay ultra-crisp.
  const pyramidDivisor: 2 | 4 = clamped < 18 || minDim < 256 ? 2 : 4;
  const passPairs = clamped >= 70 ? 3 : 2;
  const scaledSigma = sigmaPx / pyramidDivisor;
  const radiusPerPassScaled = Math.max(0.75, scaledSigma / (passPairs * 1.35));

  return { sigmaPx, blockSizePx, pyramidDivisor, radiusPerPassScaled, passPairs };
}

/**
 * Pure Canvas 2D fallback renderer used when WebGL2 is unavailable or loses context.
 */
export function renderBlurCanvas2D(
  target: CompositorCanvas,
  source: CompositorSource,
  regions: readonly ActiveBlurRegion[],
  config: BlurRenderConfig,
  scratch?: {
    maskCanvas: CompositorCanvas;
    auxMaskCanvas: CompositorCanvas;
    dilationCanvas: CompositorCanvas;
    effectCanvas: CompositorCanvas;
    pixelCanvas: CompositorCanvas;
  },
  renderDimensions?: CompositorDimensions,
): void {
  const sourceDims = getSourceDimensions(source);
  if (sourceDims.width <= 0 || sourceDims.height <= 0) return;

  const rotation: VideoRotation = renderDimensions?.rotation ?? 0;
  const naturalW =
    rotation === 90 || rotation === 270 ? sourceDims.height : sourceDims.width;
  const naturalH =
    rotation === 90 || rotation === 270 ? sourceDims.width : sourceDims.height;

  const width = Math.max(1, Math.round(renderDimensions?.width ?? naturalW));
  const height = Math.max(1, Math.round(renderDimensions?.height ?? naturalH));
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;

  const ctx = get2DContext(target);
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  drawRotatedSource2D(ctx, source, width, height, rotation);

  if (regions.length === 0) return;

  const refHeight = renderDimensions?.referenceHeight ?? naturalH;
  const padScale = height / Math.max(1, refHeight);
  const scaledPadPx = config.maskPaddingPx * padScale;
  const maskCanvas = scratch?.maskCanvas ?? createScratchCanvas(width, height);
  const auxMaskCanvas = scratch?.auxMaskCanvas ?? createScratchCanvas(16, 16);
  const dilationCanvas = scratch?.dilationCanvas ?? createScratchCanvas(width, height);
  const effectCanvas = scratch?.effectCanvas ?? createScratchCanvas(width, height);
  const pixelCanvas = scratch?.pixelCanvas ?? createScratchCanvas(16, 16);

  const dirty = buildMaskCanvas2D(
    maskCanvas,
    width,
    height,
    regions,
    scaledPadPx,
    auxMaskCanvas,
    dilationCanvas,
    padScale,
  );

  // Mirror WebGL2 smoothstep(0.16, 0.44, a) interior opacity boost — clamped to dirty rect
  const mCtx = get2DContext(maskCanvas);
  const dirtyW = dirty.maxX - dirty.minX;
  const dirtyH = dirty.maxY - dirty.minY;
  if (mCtx && dirtyW > 0 && dirtyH > 0) {
    const img = mCtx.getImageData(dirty.minX, dirty.minY, dirtyW, dirtyH);
    const data = img.data;
    for (let i = 3; i < data.length; i += 4) {
      const a = data[i] / 255;
      if (a <= 0.16) {
        data[i] = 0;
      } else if (a >= 0.44) {
        data[i] = 255;
      } else {
        const t = (a - 0.16) / (0.44 - 0.16);
        data[i] = Math.round(t * t * (3 - 2 * t) * 255);
      }
    }
    mCtx.putImageData(img, dirty.minX, dirty.minY);
  }

  if (effectCanvas.width !== width) effectCanvas.width = width;
  if (effectCanvas.height !== height) effectCanvas.height = height;
  const eCtx = get2DContext(effectCanvas);
  if (!eCtx) return;
  eCtx.clearRect(0, 0, width, height);

  const { sigmaPx, blockSizePx } = computeBlurParams(width, height, config.intensity);

  if (config.style === 'solid_black') {
    eCtx.fillStyle = '#080a0f';
    eCtx.fillRect(0, 0, width, height);
  } else if (config.style === 'pixelate') {
    const pw = Math.max(1, Math.round(width / blockSizePx));
    const ph = Math.max(1, Math.round(height / blockSizePx));
    pixelCanvas.width = pw;
    pixelCanvas.height = ph;
    const pCtx = get2DContext(pixelCanvas);
    if (pCtx) {
      pCtx.imageSmoothingEnabled = true;
      drawRotatedSource2D(pCtx, source, pw, ph, rotation);
      eCtx.imageSmoothingEnabled = false;
      eCtx.drawImage(pixelCanvas, 0, 0, width, height);
      eCtx.imageSmoothingEnabled = true;
    }
  } else {
    eCtx.save();
    try {
      eCtx.filter = `blur(${Math.round(sigmaPx)}px)`;
    } catch {
      eCtx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      eCtx.fillRect(0, 0, width, height);
    }
    drawRotatedSource2D(eCtx, source, width, height, rotation);
    eCtx.restore();
  }

  eCtx.globalCompositeOperation = 'destination-in';
  eCtx.drawImage(maskCanvas, 0, 0, width, height);
  eCtx.globalCompositeOperation = 'source-over';

  ctx.drawImage(effectCanvas, 0, 0, width, height);
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Failed to create WebGL2 shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? 'unknown shader error';
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader compile failed: ${info}`);
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vertexSrc: string,
  fragmentSrc: string,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error('Failed to create WebGL2 program');
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) ?? 'unknown link error';
    gl.deleteProgram(program);
    throw new Error(`WebGL2 program link failed: ${info}`);
  }
  return program;
}

function createTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Failed to allocate WebGL2 texture');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

interface MaskQuadUniforms {
  quadRect: WebGLUniformLocation | null;
  maskA: WebGLUniformLocation | null;
  maskB: WebGLUniformLocation | null;
  mode: WebGLUniformLocation | null;
  hasMaskB: WebGLUniformLocation | null;
  alpha: WebGLUniformLocation | null;
  motionDelta: WebGLUniformLocation | null;
  bbox: WebGLUniformLocation | null;
  res: WebGLUniformLocation | null;
  padPx: WebGLUniformLocation | null;
  boxCenterPx: WebGLUniformLocation | null;
  boxHalfSizePx: WebGLUniformLocation | null;
  cornerRadiusPx: WebGLUniformLocation | null;
}

interface DownsampleUniforms {
  tex: WebGLUniformLocation | null;
  srcTexelSize: WebGLUniformLocation | null;
  rotation: WebGLUniformLocation | null;
}

interface BlurUniforms {
  tex: WebGLUniformLocation | null;
  texelSize: WebGLUniformLocation | null;
  direction: WebGLUniformLocation | null;
  radius: WebGLUniformLocation | null;
}

interface CompositeUniforms {
  orig: WebGLUniformLocation | null;
  blur: WebGLUniformLocation | null;
  mask: WebGLUniformLocation | null;
  resolution: WebGLUniformLocation | null;
  style: WebGLUniformLocation | null;
  hasMask: WebGLUniformLocation | null;
  rotation: WebGLUniformLocation | null;
  blockSize: WebGLUniformLocation | null;
}

interface CachedCompactMaskTex {
  tex: WebGLTexture;
  width: number;
  height: number;
}

const MAX_COMPACT_MASK_TEXTURES = 32;

interface GlResources {
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  maskQuadProg: WebGLProgram;
  maskQuadLocs: MaskQuadUniforms;
  downsampleProg: WebGLProgram;
  downsampleLocs: DownsampleUniforms;
  blurProg: WebGLProgram;
  blurLocs: BlurUniforms;
  compositeProg: WebGLProgram;
  compositeLocs: CompositeUniforms;

  origTex: WebGLTexture;
  origW: number;
  origH: number;

  // Quarter/half-res color blur pyramid FBOs
  blurPingTex: WebGLTexture;
  blurPongTex: WebGLTexture;
  blurPingFbo: WebGLFramebuffer;
  blurPongFbo: WebGLFramebuffer;
  blurW: number;
  blurH: number;

  // Half-res R8 (or RGBA8 fallback) mask FBOs
  maskTexA: WebGLTexture;
  maskTexB: WebGLTexture;
  maskFboA: WebGLFramebuffer;
  maskFboB: WebGLFramebuffer;
  maskW: number;
  maskH: number;
  useR8MaskFbo: boolean;

  // Cached per-keyframe CompactMask GPU textures (evicted LRU to bound VRAM)
  compactMaskCache: Map<CompactMask, CachedCompactMaskTex>;
  freeMaskTextures: WebGLTexture[];
}

/**
 * Reusable pure-GPU WebGL2 blur compositor (Gaussian / Pixelate / Solid Black)
 * featuring GPU-only keyframe mask blending/dilation/feathering, quarter-res
 * Gaussian blur pyramid, scissor-rect culling, shader UV rotation, cached uniform
 * locations, and automatic Canvas 2D fallback on unsupported browsers or context loss.
 */
export class BlurCompositor {
  private readonly canvas: CompositorCanvas;
  private fallback2dCanvas: CompositorCanvas | null = null;
  private acquiredWebGL2 = false;
  private glRes: GlResources | null = null;
  private useFallback2d = false;
  private contextLostListener: ((event: Event) => void) | null = null;

  // Lazy-allocated only if Canvas 2D fallback is ever needed
  private scratch2d: {
    maskCanvas: CompositorCanvas;
    auxMaskCanvas: CompositorCanvas;
    dilationCanvas: CompositorCanvas;
    effectCanvas: CompositorCanvas;
    pixelCanvas: CompositorCanvas;
  } | null = null;

  constructor(canvas: CompositorCanvas) {
    this.canvas = canvas;
    this.initWebGL2();
  }

  /**
   * Returns true when the active backend is WebGL2 (allowing callers to skip CPU mask blending).
   */
  get isWebGL2Active(): boolean {
    return !this.useFallback2d && this.glRes !== null;
  }

  /**
   * Returns the active canvas holding the latest rendered frame (switches to an
   * internal 2D scratch canvas if WebGL2 context loss occurs after initialization).
   */
  get outputCanvas(): CompositorCanvas {
    return this.useFallback2d && this.fallback2dCanvas
      ? this.fallback2dCanvas
      : this.canvas;
  }

  private getScratch2D() {
    if (!this.scratch2d) {
      this.scratch2d = {
        maskCanvas: createScratchCanvas(16, 16),
        auxMaskCanvas: createScratchCanvas(16, 16),
        dilationCanvas: createScratchCanvas(16, 16),
        effectCanvas: createScratchCanvas(16, 16),
        pixelCanvas: createScratchCanvas(16, 16),
      };
    }
    return this.scratch2d;
  }

  private getFallback2dTarget(width: number, height: number): CompositorCanvas {
    if (!this.acquiredWebGL2) {
      return this.canvas;
    }
    if (!this.fallback2dCanvas) {
      this.fallback2dCanvas = createScratchCanvas(width, height);
    }
    return this.fallback2dCanvas;
  }

  private initWebGL2(): void {
    try {
      const gl = this.canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      }) as WebGL2RenderingContext | null;
      if (!gl) {
        this.useFallback2d = true;
        return;
      }
      this.acquiredWebGL2 = true;

      const listener = (event: Event) => {
        event.preventDefault();
        this.useFallback2d = true;
        this.glRes = null;
      };
      this.contextLostListener = listener;
      if ('addEventListener' in this.canvas) {
        this.canvas.addEventListener('webglcontextlost', listener);
      }

      const vao = gl.createVertexArray();
      if (!vao) {
        this.useFallback2d = true;
        return;
      }

      const maskQuadProg = createProgram(gl, MASK_QUAD_VERTEX_SRC, MASK_QUAD_FRAGMENT_SRC);
      const downsampleProg = createProgram(
        gl,
        FULLSCREEN_VERTEX_SRC,
        DOWNSAMPLE_ROTATE_FRAGMENT_SRC,
      );
      const blurProg = createProgram(gl, FULLSCREEN_VERTEX_SRC, BLUR_FRAGMENT_SRC);
      const compositeProg = createProgram(gl, FULLSCREEN_VERTEX_SRC, COMPOSITE_FRAGMENT_SRC);

      const maskQuadLocs: MaskQuadUniforms = {
        quadRect: gl.getUniformLocation(maskQuadProg, 'u_quadRect'),
        maskA: gl.getUniformLocation(maskQuadProg, 'u_maskA'),
        maskB: gl.getUniformLocation(maskQuadProg, 'u_maskB'),
        mode: gl.getUniformLocation(maskQuadProg, 'u_mode'),
        hasMaskB: gl.getUniformLocation(maskQuadProg, 'u_hasMaskB'),
        alpha: gl.getUniformLocation(maskQuadProg, 'u_alpha'),
        motionDelta: gl.getUniformLocation(maskQuadProg, 'u_motionDelta'),
        bbox: gl.getUniformLocation(maskQuadProg, 'u_bbox'),
        res: gl.getUniformLocation(maskQuadProg, 'u_res'),
        padPx: gl.getUniformLocation(maskQuadProg, 'u_padPx'),
        boxCenterPx: gl.getUniformLocation(maskQuadProg, 'u_boxCenterPx'),
        boxHalfSizePx: gl.getUniformLocation(maskQuadProg, 'u_boxHalfSizePx'),
        cornerRadiusPx: gl.getUniformLocation(maskQuadProg, 'u_cornerRadiusPx'),
      };

      const downsampleLocs: DownsampleUniforms = {
        tex: gl.getUniformLocation(downsampleProg, 'u_tex'),
        srcTexelSize: gl.getUniformLocation(downsampleProg, 'u_srcTexelSize'),
        rotation: gl.getUniformLocation(downsampleProg, 'u_rotation'),
      };

      const blurLocs: BlurUniforms = {
        tex: gl.getUniformLocation(blurProg, 'u_tex'),
        texelSize: gl.getUniformLocation(blurProg, 'u_texelSize'),
        direction: gl.getUniformLocation(blurProg, 'u_direction'),
        radius: gl.getUniformLocation(blurProg, 'u_radius'),
      };

      const compositeLocs: CompositeUniforms = {
        orig: gl.getUniformLocation(compositeProg, 'u_orig'),
        blur: gl.getUniformLocation(compositeProg, 'u_blur'),
        mask: gl.getUniformLocation(compositeProg, 'u_mask'),
        resolution: gl.getUniformLocation(compositeProg, 'u_resolution'),
        style: gl.getUniformLocation(compositeProg, 'u_style'),
        hasMask: gl.getUniformLocation(compositeProg, 'u_hasMask'),
        rotation: gl.getUniformLocation(compositeProg, 'u_rotation'),
        blockSize: gl.getUniformLocation(compositeProg, 'u_blockSize'),
      };

      // Bind static sampler units once per program
      gl.useProgram(maskQuadProg);
      gl.uniform1i(maskQuadLocs.maskA, 0);
      gl.uniform1i(maskQuadLocs.maskB, 1);

      gl.useProgram(downsampleProg);
      gl.uniform1i(downsampleLocs.tex, 0);

      gl.useProgram(blurProg);
      gl.uniform1i(blurLocs.tex, 0);

      gl.useProgram(compositeProg);
      gl.uniform1i(compositeLocs.orig, 0);
      gl.uniform1i(compositeLocs.blur, 1);
      gl.uniform1i(compositeLocs.mask, 2);

      const origTex = createTexture(gl);
      const blurPingTex = createTexture(gl);
      const blurPongTex = createTexture(gl);
      const maskTexA = createTexture(gl);
      const maskTexB = createTexture(gl);
      const blurPingFbo = gl.createFramebuffer();
      const blurPongFbo = gl.createFramebuffer();
      const maskFboA = gl.createFramebuffer();
      const maskFboB = gl.createFramebuffer();
      if (!blurPingFbo || !blurPongFbo || !maskFboA || !maskFboB) {
        this.useFallback2d = true;
        return;
      }

      this.glRes = {
        gl,
        vao,
        maskQuadProg,
        maskQuadLocs,
        downsampleProg,
        downsampleLocs,
        blurProg,
        blurLocs,
        compositeProg,
        compositeLocs,
        origTex,
        origW: 0,
        origH: 0,
        blurPingTex,
        blurPongTex,
        blurPingFbo,
        blurPongFbo,
        blurW: 0,
        blurH: 0,
        maskTexA,
        maskTexB,
        maskFboA,
        maskFboB,
        maskW: 0,
        maskH: 0,
        useR8MaskFbo: true,
        compactMaskCache: new Map(),
        freeMaskTextures: [],
      };
    } catch {
      this.useFallback2d = true;
      this.glRes = null;
    }
  }

  private ensureBlurFboSize(res: GlResources, width: number, height: number): void {
    if (res.blurW === width && res.blurH === height) return;
    const { gl } = res;

    gl.bindTexture(gl.TEXTURE_2D, res.blurPingTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.blurPingFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, res.blurPingTex, 0);

    gl.bindTexture(gl.TEXTURE_2D, res.blurPongTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.blurPongFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, res.blurPongTex, 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    res.blurW = width;
    res.blurH = height;
  }

  private ensureMaskFboSize(res: GlResources, width: number, height: number): void {
    if (res.maskW === width && res.maskH === height) return;
    const { gl } = res;

    const allocate = (internalFormat: number, format: number): boolean => {
      gl.bindTexture(gl.TEXTURE_2D, res.maskTexA);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, res.maskFboA);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, res.maskTexA, 0);
      const statusA = gl.checkFramebufferStatus(gl.FRAMEBUFFER);

      gl.bindTexture(gl.TEXTURE_2D, res.maskTexB);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, res.maskFboB);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, res.maskTexB, 0);
      const statusB = gl.checkFramebufferStatus(gl.FRAMEBUFFER);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return statusA === gl.FRAMEBUFFER_COMPLETE && statusB === gl.FRAMEBUFFER_COMPLETE;
    };

    if (res.useR8MaskFbo && !allocate(gl.R8, gl.RED)) {
      res.useR8MaskFbo = false;
      allocate(gl.RGBA8, gl.RGBA);
    } else if (!res.useR8MaskFbo) {
      allocate(gl.RGBA8, gl.RGBA);
    }

    res.maskW = width;
    res.maskH = height;
  }

  private getOrUploadCompactMaskTexture(
    res: GlResources,
    mask: CompactMask,
  ): WebGLTexture {
    const existing = res.compactMaskCache.get(mask);
    if (existing) {
      // Refresh LRU order
      res.compactMaskCache.delete(mask);
      res.compactMaskCache.set(mask, existing);
      return existing.tex;
    }

    const { gl } = res;
    let tex: WebGLTexture;
    let reusedWidth = 0;
    let reusedHeight = 0;

    if (res.freeMaskTextures.length > 0) {
      tex = res.freeMaskTextures.pop()!;
    } else if (res.compactMaskCache.size >= MAX_COMPACT_MASK_TEXTURES) {
      const oldestKey = res.compactMaskCache.keys().next().value;
      if (oldestKey !== undefined) {
        const oldest = res.compactMaskCache.get(oldestKey)!;
        res.compactMaskCache.delete(oldestKey);
        tex = oldest.tex;
        reusedWidth = oldest.width;
        reusedHeight = oldest.height;
      } else {
        tex = createTexture(gl);
      }
    } else {
      tex = createTexture(gl);
    }

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (reusedWidth === mask.width && reusedHeight === mask.height) {
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        mask.width,
        mask.height,
        gl.RED,
        gl.UNSIGNED_BYTE,
        mask.alphaData,
      );
    } else {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R8,
        mask.width,
        mask.height,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        mask.alphaData,
      );
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);

    res.compactMaskCache.set(mask, {
      tex,
      width: mask.width,
      height: mask.height,
    });
    return tex;
  }

  private applyScissorNormalized(
    gl: WebGL2RenderingContext,
    fbW: number,
    fbH: number,
    uMinX: number,
    uMinY: number,
    uMaxX: number,
    uMaxY: number,
  ): void {
    const x0 = Math.max(0, Math.floor(uMinX * fbW));
    const x1 = Math.min(fbW, Math.ceil(uMaxX * fbW));
    const yTop = Math.max(0, Math.floor(uMinY * fbH));
    const yBot = Math.min(fbH, Math.ceil(uMaxY * fbH));
    const sw = Math.max(1, x1 - x0);
    const sh = Math.max(1, yBot - yTop);
    const sy = Math.max(0, fbH - yBot);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x0, sy, sw, sh);
  }

  render(
    source: CompositorSource,
    regions: readonly ActiveBlurRegion[],
    config: BlurRenderConfig,
    renderDimensions?: CompositorDimensions,
  ): 'webgl2' | 'canvas2d' {
    const sourceDims = getSourceDimensions(source);
    if (sourceDims.width <= 0 || sourceDims.height <= 0) {
      return this.useFallback2d || !this.glRes ? 'canvas2d' : 'webgl2';
    }

    const rotation: VideoRotation = renderDimensions?.rotation ?? 0;
    const naturalW =
      rotation === 90 || rotation === 270 ? sourceDims.height : sourceDims.width;
    const naturalH =
      rotation === 90 || rotation === 270 ? sourceDims.width : sourceDims.height;
    const width = Math.max(1, Math.round(renderDimensions?.width ?? naturalW));
    const height = Math.max(1, Math.round(renderDimensions?.height ?? naturalH));

    if (this.useFallback2d || !this.glRes) {
      renderBlurCanvas2D(
        this.getFallback2dTarget(width, height),
        source,
        regions,
        config,
        this.getScratch2D(),
        renderDimensions,
      );
      return 'canvas2d';
    }

    const res = this.glRes;
    const { gl } = res;
    if (gl.isContextLost()) {
      this.useFallback2d = true;
      this.glRes = null;
      return this.render(source, regions, config, renderDimensions);
    }

    const refHeight = renderDimensions?.referenceHeight ?? naturalH;
    const padScale = height / Math.max(1, refHeight);
    const scaledPadPx = Math.max(0, Math.min(40, config.maskPaddingPx * padScale));

    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;

    try {
      // Upload source texture (steady-state texSubImage2D avoids GPU reallocation)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, res.origTex);
      if (res.origW === sourceDims.width && res.origH === sourceDims.height) {
        try {
          gl.texSubImage2D(
            gl.TEXTURE_2D,
            0,
            0,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            source as TexImageSource,
          );
        } catch {
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            source as TexImageSource,
          );
        }
      } else {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          source as TexImageSource,
        );
        res.origW = sourceDims.width;
        res.origH = sourceDims.height;
      }

      gl.bindVertexArray(res.vao);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);

      const hasRegions = regions.length > 0;
      const {
        sigmaPx,
        blockSizePx,
        pyramidDivisor,
        radiusPerPassScaled,
        passPairs,
      } = computeBlurParams(width, height, config.intensity);

      if (hasRegions) {
        const featherPx = Math.max(3, Math.round(Math.min(width, height) * 0.006));
        const maskW = Math.max(64, Math.ceil(width / 2));
        const maskH = Math.max(64, Math.ceil(height / 2));
        this.ensureMaskFboSize(res, maskW, maskH);

        // Compute tight normalized union bounding box of all active regions for scissor culling
        let uMinX = 1;
        let uMinY = 1;
        let uMaxX = 0;
        let uMaxY = 0;
        let maxPadPx = scaledPadPx;

        for (let i = 0; i < regions.length; i += 1) {
          const r = regions[i];
          if (r.bbox[2] <= 0 || r.bbox[3] <= 0) continue;
          const motionBoost = Math.max(0, r.motionBoostPx ?? 0) * padScale;
          const pad = Math.min(48, scaledPadPx + motionBoost);
          if (pad > maxPadPx) maxPadPx = pad;
          const padNormX = (pad + featherPx * 2.5) / width;
          const padNormY = (pad + featherPx * 2.5) / height;
          uMinX = Math.min(uMinX, r.bbox[0] - padNormX);
          uMinY = Math.min(uMinY, r.bbox[1] - padNormY);
          uMaxX = Math.max(uMaxX, r.bbox[0] + r.bbox[2] + padNormX);
          uMaxY = Math.max(uMaxY, r.bbox[1] + r.bbox[3] + padNormY);
        }

        uMinX = Math.max(0, uMinX);
        uMinY = Math.max(0, uMinY);
        uMaxX = Math.min(1, uMaxX);
        uMaxY = Math.min(1, uMaxY);

        // Pass M1: Rasterize all region masks directly on GPU into half-res R8 FBO with MAX blending
        gl.bindFramebuffer(gl.FRAMEBUFFER, res.maskFboA);
        gl.viewport(0, 0, maskW, maskH);
        gl.disable(gl.SCISSOR_TEST);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        gl.enable(gl.BLEND);
        gl.blendEquation(gl.MAX);
        gl.blendFunc(gl.ONE, gl.ONE);

        gl.useProgram(res.maskQuadProg);
        const mLoc = res.maskQuadLocs;
        gl.uniform2f(mLoc.res, width, height);

        for (let i = 0; i < regions.length; i += 1) {
          const region = regions[i];
          const [bx, by, bw, bh] = region.bbox;
          if (bw <= 0 || bh <= 0) continue;

          const motionBoost = Math.max(0, region.motionBoostPx ?? 0) * padScale;
          const pad = Math.min(48, scaledPadPx + motionBoost);
          const padNormX = (pad + 2) / width;
          const padNormY = (pad + 2) / height;

          const qx = Math.max(0, bx - padNormX);
          const qy = Math.max(0, by - padNormY);
          const qx2 = Math.min(1, bx + bw + padNormX);
          const qy2 = Math.min(1, by + bh + padNormY);
          if (qx2 <= qx || qy2 <= qy) continue;

          gl.uniform4f(mLoc.quadRect, qx, qy, qx2 - qx, qy2 - qy);
          gl.uniform4f(mLoc.bbox, bx, by, bw, bh);
          gl.uniform1f(mLoc.padPx, pad);

          const blend = region.gpuMaskBlend;
          const directMask =
            !blend &&
            region.mask &&
            region.mask.alphaData.length === region.mask.width * region.mask.height
              ? region.mask
              : undefined;

          if (blend) {
            const texA = this.getOrUploadCompactMaskTexture(res, blend.prevMask);
            const texB = this.getOrUploadCompactMaskTexture(res, blend.nextMask);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, texA);
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, texB);
            gl.uniform1i(mLoc.mode, 0);
            gl.uniform1i(mLoc.hasMaskB, 1);
            gl.uniform1f(mLoc.alpha, blend.alpha);
            gl.uniform1f(mLoc.motionDelta, blend.motionDelta);
          } else if (directMask) {
            const texA = this.getOrUploadCompactMaskTexture(res, directMask);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, texA);
            gl.uniform1i(mLoc.mode, 0);
            gl.uniform1i(mLoc.hasMaskB, 0);
            gl.uniform1f(mLoc.alpha, 0);
            gl.uniform1f(mLoc.motionDelta, 0);
          } else {
            const rw = bw * width + pad * 2;
            const rh = bh * height + pad * 2;
            const cx = (bx + bw * 0.5) * width;
            const cy = (by + bh * 0.5) * height;
            const cornerRadius = Math.min(rw, rh) * 0.18;
            gl.uniform1i(mLoc.mode, 1);
            gl.uniform1i(mLoc.hasMaskB, 0);
            gl.uniform2f(mLoc.boxCenterPx, cx, cy);
            gl.uniform2f(mLoc.boxHalfSizePx, rw * 0.5, rh * 0.5);
            gl.uniform1f(mLoc.cornerRadiusPx, cornerRadius);
          }

          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        gl.disable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);

        // Pass M2: Separable GPU feather on half-res R8 mask FBO (clamped by scissor rect)
        const featherMaskRadius = Math.max(0.75, (featherPx * 0.5) / 1.6);
        const maskTexelX = 1 / maskW;
        const maskTexelY = 1 / maskH;

        gl.bindFramebuffer(gl.FRAMEBUFFER, res.maskFboB);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        this.applyScissorNormalized(gl, maskW, maskH, uMinX, uMinY, uMaxX, uMaxY);
        gl.useProgram(res.blurProg);
        gl.uniform2f(res.blurLocs.texelSize, maskTexelX, maskTexelY);
        gl.uniform1f(res.blurLocs.radius, featherMaskRadius);

        // Horizontal feather: maskTexA -> maskFboB
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, res.maskTexA);
        gl.uniform2f(res.blurLocs.direction, 1, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // Vertical feather: maskTexB -> maskFboA
        gl.bindFramebuffer(gl.FRAMEBUFFER, res.maskFboA);
        gl.bindTexture(gl.TEXTURE_2D, res.maskTexB);
        gl.uniform2f(res.blurLocs.direction, 0, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.SCISSOR_TEST);

        // Pass B: Quarter/half-res Gaussian blur pyramid (only for Gaussian style, scissored to blur region)
        if (config.style === 'gaussian') {
          const blurW = Math.max(64, Math.ceil(width / pyramidDivisor));
          const blurH = Math.max(64, Math.ceil(height / pyramidDivisor));
          this.ensureBlurFboSize(res, blurW, blurH);

          const blurMarginX = (sigmaPx * 3.2 + maxPadPx + featherPx * 2) / width;
          const blurMarginY = (sigmaPx * 3.2 + maxPadPx + featherPx * 2) / height;
          const bMinX = Math.max(0, uMinX - blurMarginX);
          const bMinY = Math.max(0, uMinY - blurMarginY);
          const bMaxX = Math.min(1, uMaxX + blurMarginX);
          const bMaxY = Math.min(1, uMaxY + blurMarginY);

          gl.viewport(0, 0, blurW, blurH);
          this.applyScissorNormalized(gl, blurW, blurH, bMinX, bMinY, bMaxX, bMaxY);

          // Anti-aliased 4-tap downsample + rotation: origTex -> blurPingFbo
          gl.bindFramebuffer(gl.FRAMEBUFFER, res.blurPingFbo);
          gl.useProgram(res.downsampleProg);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, res.origTex);
          gl.uniform2f(
            res.downsampleLocs.srcTexelSize,
            1 / Math.max(1, sourceDims.width),
            1 / Math.max(1, sourceDims.height),
          );
          gl.uniform1i(res.downsampleLocs.rotation, rotation);
          gl.drawArrays(gl.TRIANGLES, 0, 3);

          // Separable Gaussian passes inside scissored quarter/half-res pyramid
          const blurTexelX = 1 / blurW;
          const blurTexelY = 1 / blurH;
          gl.useProgram(res.blurProg);
          gl.uniform2f(res.blurLocs.texelSize, blurTexelX, blurTexelY);
          gl.uniform1f(res.blurLocs.radius, radiusPerPassScaled);

          for (let p = 0; p < passPairs; p += 1) {
            // Horizontal: ping -> pong
            gl.bindFramebuffer(gl.FRAMEBUFFER, res.blurPongFbo);
            gl.bindTexture(gl.TEXTURE_2D, res.blurPingTex);
            gl.uniform2f(res.blurLocs.direction, 1, 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);

            // Vertical: pong -> ping (final output sits in blurPingTex)
            gl.bindFramebuffer(gl.FRAMEBUFFER, res.blurPingFbo);
            gl.bindTexture(gl.TEXTURE_2D, res.blurPongTex);
            gl.uniform2f(res.blurLocs.direction, 0, 1);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          }

          gl.disable(gl.SCISSOR_TEST);
        }
      }

      // Final Composite Pass -> default framebuffer
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.disable(gl.SCISSOR_TEST);
      gl.useProgram(res.compositeProg);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, res.origTex);

      gl.activeTexture(gl.TEXTURE1);
      // Final vertical pass landed in blurPingTex!
      gl.bindTexture(gl.TEXTURE_2D, res.blurPingTex);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, res.maskTexA);

      const styleInt =
        config.style === 'gaussian' ? 0 : config.style === 'pixelate' ? 1 : 2;
      gl.uniform2f(res.compositeLocs.resolution, width, height);
      gl.uniform1i(res.compositeLocs.style, styleInt);
      gl.uniform1i(res.compositeLocs.hasMask, hasRegions ? 1 : 0);
      gl.uniform1i(res.compositeLocs.rotation, rotation);
      gl.uniform1f(res.compositeLocs.blockSize, blockSizePx);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      return 'webgl2';
    } catch {
      this.useFallback2d = true;
      this.dispose();
      renderBlurCanvas2D(
        this.getFallback2dTarget(width, height),
        source,
        regions,
        config,
        this.getScratch2D(),
        renderDimensions,
      );
      return 'canvas2d';
    }
  }

  dispose(): void {
    if (this.contextLostListener && 'removeEventListener' in this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.contextLostListener);
      this.contextLostListener = null;
    }
    const res = this.glRes;
    if (!res) return;
    this.glRes = null;
    const { gl } = res;
    gl.deleteProgram(res.maskQuadProg);
    gl.deleteProgram(res.downsampleProg);
    gl.deleteProgram(res.blurProg);
    gl.deleteProgram(res.compositeProg);
    gl.deleteTexture(res.origTex);
    gl.deleteTexture(res.blurPingTex);
    gl.deleteTexture(res.blurPongTex);
    gl.deleteTexture(res.maskTexA);
    gl.deleteTexture(res.maskTexB);
    for (const entry of res.compactMaskCache.values()) {
      gl.deleteTexture(entry.tex);
    }
    res.compactMaskCache.clear();
    for (const tex of res.freeMaskTextures) {
      gl.deleteTexture(tex);
    }
    res.freeMaskTextures = [];
    gl.deleteFramebuffer(res.blurPingFbo);
    gl.deleteFramebuffer(res.blurPongFbo);
    gl.deleteFramebuffer(res.maskFboA);
    gl.deleteFramebuffer(res.maskFboB);
    gl.deleteVertexArray(res.vao);
  }
}
