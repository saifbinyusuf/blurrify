import type { BlurRenderConfig, CompactMask } from '../types/pipeline';
import type { ActiveBlurRegion } from './filterTracks';

export type CompositorCanvas = HTMLCanvasElement | OffscreenCanvas;
export type CompositorSource =
  | ImageBitmap
  | VideoFrame
  | HTMLCanvasElement
  | OffscreenCanvas
  | HTMLImageElement
  | HTMLVideoElement;

export interface CompositorDimensions {
  width: number;
  height: number;
  /** Original unrotated reference height used to scale maskPaddingPx proportionally when downscaling. */
  referenceHeight?: number;
}

const EMPTY_MASK_PIXEL = new Uint8Array([0, 0, 0, 0]);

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

const VERTEX_SHADER_SRC = `#version 300 es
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

// Separable 9-tap Gaussian blur pass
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

// Composite original with blurred, mosaic/pixelate, or solid black fill via mask alpha
const COMPOSITE_FRAGMENT_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_orig;
uniform sampler2D u_blur;
uniform sampler2D u_mask;
uniform vec2 u_resolution;
uniform int u_style; // 0 = gaussian, 1 = pixelate, 2 = solid_black
uniform float u_blockSize;
in vec2 v_uv;
out vec4 fragColor;

void main() {
  // Flip Y for Canvas/ImageBitmap uploaded without UNPACK_FLIP_Y_WEBGL
  vec2 imgUv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec4 orig = texture(u_orig, imgUv);
  float m = texture(u_mask, imgUv).a;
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
    vec2 snapped = (floor((imgUv * u_resolution) / cell) + 0.5) * cell / u_resolution;
    effectColor = texture(u_orig, clamp(snapped, vec2(0.0), vec2(1.0)));
  } else {
    effectColor = vec4(0.03, 0.04, 0.06, orig.a);
  }

  fragColor = mix(orig, effectColor, opacity);
}
`;

const FLIP_BLUR_FIRST_PASS_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_texelSize;
uniform vec2 u_direction;
uniform float u_radius;
in vec2 v_uv;
out vec4 fragColor;

void main() {
  vec2 baseUv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec2 stepUv = u_direction * u_texelSize * u_radius;
  vec4 acc = texture(u_tex, baseUv) * 0.2270270270;
  acc += texture(u_tex, clamp(baseUv + stepUv * 1.0, vec2(0.0), vec2(1.0))) * 0.1945945946;
  acc += texture(u_tex, clamp(baseUv - stepUv * 1.0, vec2(0.0), vec2(1.0))) * 0.1945945946;
  acc += texture(u_tex, clamp(baseUv + stepUv * 2.0, vec2(0.0), vec2(1.0))) * 0.1216216216;
  acc += texture(u_tex, clamp(baseUv - stepUv * 2.0, vec2(0.0), vec2(1.0))) * 0.1216216216;
  acc += texture(u_tex, clamp(baseUv + stepUv * 3.0, vec2(0.0), vec2(1.0))) * 0.0540540541;
  acc += texture(u_tex, clamp(baseUv - stepUv * 3.0, vec2(0.0), vec2(1.0))) * 0.0540540541;
  acc += texture(u_tex, clamp(baseUv + stepUv * 4.0, vec2(0.0), vec2(1.0))) * 0.0162162162;
  acc += texture(u_tex, clamp(baseUv - stepUv * 4.0, vec2(0.0), vec2(1.0))) * 0.0162162162;
  fragColor = acc;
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

/**
 * Builds an alpha mask canvas for all active blur regions with morphological
 * dilation (`maskPaddingPx`) and subtle feathering so edges do not leak.
 */
function buildMaskCanvas(
  target: CompositorCanvas,
  width: number,
  height: number,
  regions: readonly ActiveBlurRegion[],
  maskPaddingPx: number,
  auxMaskCanvas: CompositorCanvas,
  dilationCanvas: CompositorCanvas,
  padScale = 1,
): void {
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;
  const ctx = get2DContext(target);
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);

  const basePad = Math.max(0, Math.min(40, maskPaddingPx));
  const feather = Math.max(3, Math.round(Math.min(width, height) * 0.006));

  for (const region of regions) {
    const x = region.bbox[0] * width;
    const y = region.bbox[1] * height;
    const w = region.bbox[2] * width;
    const h = region.bbox[3] * height;
    if (w <= 0 || h <= 0) continue;

    const motionBoost = Math.max(0, region.motionBoostPx ?? 0) * padScale;
    const pad = Math.min(48, basePad + motionBoost);

    if (region.mask && region.mask.alphaData.length === region.mask.width * region.mask.height) {
      rasterizeCompactMaskToCanvas(region.mask, auxMaskCanvas);

      if (dilationCanvas.width !== width) dilationCanvas.width = width;
      if (dilationCanvas.height !== height) dilationCanvas.height = height;
      const dCtx = get2DContext(dilationCanvas);
      if (dCtx) {
        dCtx.clearRect(0, 0, width, height);
        dCtx.imageSmoothingEnabled = true;
        dCtx.imageSmoothingQuality = 'high';
        if (pad > 0) {
          // 8-direction ring + center stamp gives clean isotropic silhouette dilation
          const steps = 8;
          for (let i = 0; i < steps; i += 1) {
            const angle = (i / steps) * Math.PI * 2;
            const ox = Math.cos(angle) * pad;
            const oy = Math.sin(angle) * pad;
            dCtx.drawImage(auxMaskCanvas, x + ox, y + oy, w, h);
          }
          // Mid ring prevents gaps at large padding values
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
}

function computeBlurParams(width: number, height: number, intensity: number): {
  sigmaPx: number;
  blockSizePx: number;
  radiusPerPass: number;
  passPairs: number;
} {
  const clamped = Math.max(1, Math.min(100, intensity));
  const t = clamped / 100;
  const minDim = Math.max(64, Math.min(width, height));
  const sigmaPx = Math.max(2, t * Math.max(24, minDim * 0.045));
  const blockSizePx = Math.max(4, Math.round(t * Math.max(28, minDim * 0.055)));

  // Scale separable passes so intensity=100 blurs cleanly even at 4K
  const passPairs = clamped >= 70 ? 4 : clamped >= 35 ? 3 : 2;
  const radiusPerPass = Math.max(1, sigmaPx / (passPairs * 1.45));
  return { sigmaPx, blockSizePx, radiusPerPass, passPairs };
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

  const width = Math.max(1, Math.round(renderDimensions?.width ?? sourceDims.width));
  const height = Math.max(1, Math.round(renderDimensions?.height ?? sourceDims.height));
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;

  const ctx = get2DContext(target);
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);

  if (regions.length === 0) return;

  const refHeight = renderDimensions?.referenceHeight ?? sourceDims.height;
  const padScale = height / Math.max(1, refHeight);
  const scaledPadPx = config.maskPaddingPx * padScale;
  const maskCanvas = scratch?.maskCanvas ?? createScratchCanvas(width, height);
  const auxMaskCanvas = scratch?.auxMaskCanvas ?? createScratchCanvas(16, 16);
  const dilationCanvas = scratch?.dilationCanvas ?? createScratchCanvas(width, height);
  const effectCanvas = scratch?.effectCanvas ?? createScratchCanvas(width, height);
  const pixelCanvas = scratch?.pixelCanvas ?? createScratchCanvas(16, 16);

  buildMaskCanvas(
    maskCanvas,
    width,
    height,
    regions,
    scaledPadPx,
    auxMaskCanvas,
    dilationCanvas,
    padScale,
  );

  // Mirror WebGL2 smoothstep(0.16, 0.44, a) interior opacity boost on Canvas 2D fallback
  const mCtx = get2DContext(maskCanvas);
  if (mCtx) {
    const img = mCtx.getImageData(0, 0, width, height);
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
    mCtx.putImageData(img, 0, 0);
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
      pCtx.drawImage(source, 0, 0, pw, ph);
      eCtx.imageSmoothingEnabled = false;
      eCtx.drawImage(pixelCanvas, 0, 0, width, height);
      eCtx.imageSmoothingEnabled = true;
    }
  } else {
    eCtx.save();
    try {
      eCtx.filter = `blur(${Math.round(sigmaPx)}px)`;
    } catch {
      // Fallback: darken lightly if ctx.filter unavailable
      eCtx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      eCtx.fillRect(0, 0, width, height);
    }
    eCtx.drawImage(source, 0, 0, width, height);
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

interface GlResources {
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  firstBlurProg: WebGLProgram;
  blurProg: WebGLProgram;
  compositeProg: WebGLProgram;
  origTex: WebGLTexture;
  maskTex: WebGLTexture;
  pingTex: WebGLTexture;
  pongTex: WebGLTexture;
  pingFbo: WebGLFramebuffer;
  pongFbo: WebGLFramebuffer;
  texWidth: number;
  texHeight: number;
}

/**
 * Reusable WebGL2 blur compositor (Gaussian / Pixelate / Solid Black) with
 * automatic Canvas 2D fallback on unsupported browsers or WebGL context loss.
 */
export class BlurCompositor {
  private readonly canvas: CompositorCanvas;
  private fallback2dCanvas: CompositorCanvas | null = null;
  private acquiredWebGL2 = false;
  private glRes: GlResources | null = null;
  private useFallback2d = false;
  private contextLostListener: ((event: Event) => void) | null = null;

  private readonly maskCanvas: CompositorCanvas;
  private readonly auxMaskCanvas: CompositorCanvas;
  private readonly dilationCanvas: CompositorCanvas;
  private readonly effectCanvas: CompositorCanvas;
  private readonly pixelCanvas: CompositorCanvas;

  constructor(canvas: CompositorCanvas) {
    this.canvas = canvas;
    this.maskCanvas = createScratchCanvas(16, 16);
    this.auxMaskCanvas = createScratchCanvas(16, 16);
    this.dilationCanvas = createScratchCanvas(16, 16);
    this.effectCanvas = createScratchCanvas(16, 16);
    this.pixelCanvas = createScratchCanvas(16, 16);
    this.initWebGL2();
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
      const firstBlurProg = createProgram(gl, VERTEX_SHADER_SRC, FLIP_BLUR_FIRST_PASS_SRC);
      const blurProg = createProgram(gl, VERTEX_SHADER_SRC, BLUR_FRAGMENT_SRC);
      const compositeProg = createProgram(gl, VERTEX_SHADER_SRC, COMPOSITE_FRAGMENT_SRC);

      const origTex = createTexture(gl);
      const maskTex = createTexture(gl);
      const pingTex = createTexture(gl);
      const pongTex = createTexture(gl);
      const pingFbo = gl.createFramebuffer();
      const pongFbo = gl.createFramebuffer();
      if (!pingFbo || !pongFbo) {
        this.useFallback2d = true;
        return;
      }

      this.glRes = {
        gl,
        vao,
        firstBlurProg,
        blurProg,
        compositeProg,
        origTex,
        maskTex,
        pingTex,
        pongTex,
        pingFbo,
        pongFbo,
        texWidth: 0,
        texHeight: 0,
      };
    } catch {
      this.useFallback2d = true;
      this.glRes = null;
    }
  }

  private ensurePingPongSize(res: GlResources, width: number, height: number): void {
    if (res.texWidth === width && res.texHeight === height) return;
    const { gl } = res;

    gl.bindTexture(gl.TEXTURE_2D, res.pingTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.pingFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, res.pingTex, 0);

    gl.bindTexture(gl.TEXTURE_2D, res.pongTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.pongFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, res.pongTex, 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    res.texWidth = width;
    res.texHeight = height;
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

    if (this.useFallback2d || !this.glRes) {
      const width = Math.max(1, Math.round(renderDimensions?.width ?? sourceDims.width));
      const height = Math.max(1, Math.round(renderDimensions?.height ?? sourceDims.height));
      renderBlurCanvas2D(
        this.getFallback2dTarget(width, height),
        source,
        regions,
        config,
        {
          maskCanvas: this.maskCanvas,
          auxMaskCanvas: this.auxMaskCanvas,
          dilationCanvas: this.dilationCanvas,
          effectCanvas: this.effectCanvas,
          pixelCanvas: this.pixelCanvas,
        },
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

    const width = Math.max(1, Math.round(renderDimensions?.width ?? sourceDims.width));
    const height = Math.max(1, Math.round(renderDimensions?.height ?? sourceDims.height));
    const refHeight = renderDimensions?.referenceHeight ?? sourceDims.height;
    const padScale = height / Math.max(1, refHeight);
    const scaledPadPx = config.maskPaddingPx * padScale;
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;

    try {
      this.ensurePingPongSize(res, width, height);

      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.bindTexture(gl.TEXTURE_2D, res.origTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        source as TexImageSource,
      );

      gl.bindTexture(gl.TEXTURE_2D, res.maskTex);
      if (regions.length === 0) {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          1,
          1,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          EMPTY_MASK_PIXEL,
        );
      } else {
        buildMaskCanvas(
          this.maskCanvas,
          width,
          height,
          regions,
          scaledPadPx,
          this.auxMaskCanvas,
          this.dilationCanvas,
          padScale,
        );
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          this.maskCanvas as TexImageSource,
        );
      }

      gl.bindVertexArray(res.vao);
      gl.viewport(0, 0, width, height);

      const { blockSizePx, radiusPerPass, passPairs } = computeBlurParams(
        width,
        height,
        config.intensity,
      );

      if (regions.length > 0 && config.style === 'gaussian') {
        const texelX = 1 / Math.max(1, width);
        const texelY = 1 / Math.max(1, height);

        // First horizontal pass reads from origTex with Y flip into FBO space
        gl.useProgram(res.firstBlurProg);
        gl.bindFramebuffer(gl.FRAMEBUFFER, res.pingFbo);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, res.origTex);
        gl.uniform1i(gl.getUniformLocation(res.firstBlurProg, 'u_tex'), 0);
        gl.uniform2f(gl.getUniformLocation(res.firstBlurProg, 'u_texelSize'), texelX, texelY);
        gl.uniform2f(gl.getUniformLocation(res.firstBlurProg, 'u_direction'), 1, 0);
        gl.uniform1f(gl.getUniformLocation(res.firstBlurProg, 'u_radius'), radiusPerPass);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // Subsequent vertical & horizontal ping-pong passes
        gl.useProgram(res.blurProg);
        gl.uniform1i(gl.getUniformLocation(res.blurProg, 'u_tex'), 0);
        gl.uniform2f(gl.getUniformLocation(res.blurProg, 'u_texelSize'), texelX, texelY);

        for (let p = 0; p < passPairs; p += 1) {
          // Vertical: ping -> pong
          gl.bindFramebuffer(gl.FRAMEBUFFER, res.pongFbo);
          gl.bindTexture(gl.TEXTURE_2D, res.pingTex);
          gl.uniform2f(gl.getUniformLocation(res.blurProg, 'u_direction'), 0, 1);
          gl.uniform1f(gl.getUniformLocation(res.blurProg, 'u_radius'), radiusPerPass);
          gl.drawArrays(gl.TRIANGLES, 0, 3);

          if (p < passPairs - 1) {
            // Horizontal: pong -> ping
            gl.bindFramebuffer(gl.FRAMEBUFFER, res.pingFbo);
            gl.bindTexture(gl.TEXTURE_2D, res.pongTex);
            gl.uniform2f(gl.getUniformLocation(res.blurProg, 'u_direction'), 1, 0);
            gl.uniform1f(gl.getUniformLocation(res.blurProg, 'u_radius'), radiusPerPass);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          }
        }
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.useProgram(res.compositeProg);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, res.origTex);
      gl.uniform1i(gl.getUniformLocation(res.compositeProg, 'u_orig'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, res.pongTex);
      gl.uniform1i(gl.getUniformLocation(res.compositeProg, 'u_blur'), 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, res.maskTex);
      gl.uniform1i(gl.getUniformLocation(res.compositeProg, 'u_mask'), 2);

      const styleInt =
        config.style === 'gaussian' ? 0 : config.style === 'pixelate' ? 1 : 2;
      gl.uniform2f(gl.getUniformLocation(res.compositeProg, 'u_resolution'), width, height);
      gl.uniform1i(gl.getUniformLocation(res.compositeProg, 'u_style'), styleInt);
      gl.uniform1f(gl.getUniformLocation(res.compositeProg, 'u_blockSize'), blockSizePx);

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
        {
          maskCanvas: this.maskCanvas,
          auxMaskCanvas: this.auxMaskCanvas,
          dilationCanvas: this.dilationCanvas,
          effectCanvas: this.effectCanvas,
          pixelCanvas: this.pixelCanvas,
        },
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
    gl.deleteProgram(res.firstBlurProg);
    gl.deleteProgram(res.blurProg);
    gl.deleteProgram(res.compositeProg);
    gl.deleteTexture(res.origTex);
    gl.deleteTexture(res.maskTex);
    gl.deleteTexture(res.pingTex);
    gl.deleteTexture(res.pongTex);
    gl.deleteFramebuffer(res.pingFbo);
    gl.deleteFramebuffer(res.pongFbo);
    gl.deleteVertexArray(res.vao);
  }
}
