# blurrify — Technical Specification & Build Plan

> **Brand Name:** `blurrify` *(centrally configurable via `src/config/brand.ts`)*  
> **Version:** 1.1 Specification *(includes Phase 4.5 ML, Motion & Awrah Upgrade)*  
> **Status:** Locked-in Architecture & Build Plan  
> **License:** MIT *(application source code — see [Section 4.3](#43-licensing-analysis--compliance-strategy) for ML weight licensing)*

---

## 1. Executive Summary & Product Overview

### 1.1 Vision
**blurrify** is a free, zero-signup, 100% client-side AI video and image modesty/privacy blurring web application and offline-capable Progressive Web App (PWA). Users drop a video or image into their browser, scan and preview detections locally, optionally override individual detected people, and export a permanently blurred file—with **zero bytes of user media ever leaving their device** and **\$0/month server compute cost**.

### 1.2 Market Gap & Competitive Differentiation
| Capability | Real-Time Extensions (e.g., HaramBlur) | Freemium Web Editors (e.g., BlurMe) | blurrify (This Project) |
| :--- | :--- | :--- | :--- |
| **Upload & Convert Video File** | No (live browser DOM only) | Yes | **Yes** |
| **Free Export Limits / Watermark** | N/A | 10s limit + watermark on free tier | **Unlimited length, 0 watermarks, \$0** |
| **Signup / Account Required** | No (waitlist for HaramBlur Studio) | For paid / cloud features | **None** |
| **Modesty-Specific Presets** | Yes (core extension) | Generic faces / plates / objects | **Yes (4 focused modesty & privacy presets)** |
| **Two-Pass Temporal Stability** | No (real-time single-frame flashes) | Partial | **Yes (bidirectional track voting + ±0.3s pad)** |
| **Body Silhouette Masking** | Coarse boxes / whole-element blur | Mostly boxes | **Silhouette segmentation masks + feathered boxes** |
| **100% Offline / Zero Upload** | Yes (older open-source extension) | Cloud-processed | **Yes (WebCodecs + WebGPU/WASM + PWA)** |

---

## 2. Locked-In Product Requirements (v1 Scope)

### 2.1 Supported Input & Output Media
- **Video:** `MP4`, `WebM`, `MOV` (client-side demux, decode, composite, re-encode, and mux via Mediabunny + WebCodecs).
  - Primary output container: `MP4` (H.264 video + lossless original audio passthrough), falling back to `WebM` (VP9 + Opus/passthrough) if the browser lacks an H.264 hardware/software `VideoEncoder`.
- **Images:** `JPG`, `PNG`, `WebP` (single upload or batch queue).
  - Reuses the exact same ONNX models and canvas blur renderer for sub-second accuracy testing, downloading individually or as a client-generated `.zip` archive for batches.

### 2.2 Blurring Presets (4 Modes)
1. **`Blur Women (Face + Body)`**
   - Uses person instance segmentation + face detection + face-gender classification + bidirectional track consensus (with optional NSFW/Awrah region assist in High Accuracy or Strict mode).
   - Blurs full-body silhouettes of matched female tracks (plus fallback face boxes if segmentation misses distant/partial figures).
2. **`Blur NSFW / Awrah Only`**
   - Uses localized anatomical/clothing-state object detection (NudeNet v3 classes: exposed/covered breasts, genitalia, buttocks, exposed belly, optional `FACE_FEMALE` toggle).
   - Blurs only detected regions with feathered rounded boxes while leaving fully clothed people unblurred.
3. **`Blur Men (Face + Body)`**
   - Same two-pass person segmentation + face-gender tracking pipeline as Mode 1, targeting male tracks.
4. **`Blur All Faces`**
   - Lightweight face-detector-only pipeline (~350 KB model download). Blurs all detected faces regardless of gender; ideal for rapid privacy anonymization.

### 2.3 Ambiguous-Person Policy (Two-Pass Tracking + Strictness Toggle)
In `Blur Women` and `Blur Men` modes, a person's back may face the camera for part or all of a clip:
- **Two-Pass Track Propagation:** Every detected person is linked across sampled frames into a persistent `trackId`. If the person's face is visible and classified in *any* frame(s) of that track, confidence-weighted votes resolve the track's gender and propagate that label backward and forward across the entire track.
- **User-Facing Strictness Toggle:**
  - **`Balanced` (Default):** Blur only tracks whose consensus label matches the target gender.
  - **`Strict` (Modesty-First):** Blur confirmed target-gender tracks **plus** any person track whose gender remained `unknown` across the entire clip (e.g., back turned or face occluded throughout).

### 2.4 Masking Geometry & Visual Styles
- **Mask Geometry:**
  - Full-body person detections use soft-feathered **silhouette segmentation masks**.
  - Faces and NSFW/Awrah detections use **feathered rounded bounding boxes**.
- **Visual Blur Styles:**
  - `Gaussian Blur` (smooth multi-pass/shader blur)
  - `Pixelate / Mosaic` (blocky mosaic grid inside the feathered mask)
  - `Solid Black` (opaque censor fill with subtle edge feathering)
- **Tuning Controls:**
  - **Intensity** (`1`–`100%`, controls blur radius / pixel block size)
  - **Mask Padding / Expansion** (`0`–`40 px` dilation around silhouettes/boxes to prevent edge leaks)
  - **Temporal Lead/Lag Padding** (default `±0.3s`, adjustable `0.0s`–`1.0s` to prevent scene-cut flashes)
  - **Confidence Threshold** (tucked inside an *Advanced* drawer, default preset-tuned)

### 2.5 Audio Handling
- **Default:** **Lossless original audio passthrough** (encoded audio packets are copied directly from the input container into the output MP4/WebM via Mediabunny without decoding or re-encoding). This avoids quality loss and bypasses browser-specific AAC `AudioEncoder` gaps (e.g., on Linux Firefox).
- **Optional Toggle:** **Mute / Strip Audio** (drops all audio tracks during muxing; zero extra compute).
- *Out of scope for v1:* AI music/instrumental removal (deferred to v2).

### 2.6 User Workflow
- **Primary Studio Flow:**
  `Drop Media` → `Configure Preset & Settings` → `Pass 1: Scan & Track` → `Interactive Review Studio` → `Pass 2: Render & Export`
  - **Interactive Review Studio:** Plays/scrubs the original video with real-time interpolated blur rendered live onto an overlay `<canvas>`. Users can:
    - Switch **Blur Style**, **Intensity**, **Mask Padding**, **Temporal Padding**, and **Balanced / Strict** mode *instantly* with zero re-scanning.
    - Inspect detected person tracks in a sidebar (showing crop thumbnail, consensus gender badge, frame span) and click to toggle **`Auto` / `Force Blur` / `Force Unblur`**.
- **Fast Path:** Optional **`1-Click Auto-Convert`** switch before scanning that runs Pass 1 → Pass 2 automatically and prompts/triggers download upon completion.

### 2.7 Theme, i18n & Offline PWA Trust UX
- **Theme:** Dark-first studio UI with a clean Light mode toggle (persisted in `localStorage`).
- **Localization:** English in v1; all UI copy lives in typed `src/i18n/en.json`, and layout/Tailwind styles exclusively use logical CSS properties (`ps-*`, `pe-*`, `ms-*`, `me-*`, `text-start`, `dir="ltr" | "rtl"` ready) so Arabic (RTL) and other languages drop in cleanly in v1.1.
- **Offline PWA & Privacy Proof:**
  - Installable offline-capable PWA (`vite-plugin-pwa`).
  - Persistent **"100% Local · Works Offline"** status badge in the header.
  - Built-in **Model Cache Manager** showing cached model MBs, a **"Download for Offline Use"** action, and **"Clear Cache"**—letting skeptical users turn on airplane mode after caching models and verify zero network traffic.

---

## 3. System Architecture

```mermaid
flowchart TD
    UI["Main Thread (React + Tailwind UI)"]
    IDB["Browser Cache API (models-v1)"]
    HF["Hugging Face Hub (Public ONNX Repo)"]

    subgraph Workers["Dedicated Web Workers"]
        VW["Video Pipeline Worker (Mediabunny + WebCodecs)"]
        ML["ML Inference & Tracker Worker (onnxruntime-web)"]
        GFX["OffscreenCanvas / WebGL2 Blur Compositor"]
    end

    UI -->|"File / Blob + Options"| VW
    UI -->|"Track Overrides + Live Style Tweaks"| GFX
    HF -->|"Lazy Download + SHA-256 Verify"| IDB
    IDB -->|"Cached .onnx Weights"| ML
    VW -->|"Sampled VideoFrame / ImageBitmap"| ML
    ML -->|"ScanResult (Tracks, Keyframes, Masks)"| UI
    ML -->|"ScanResult"| VW
    VW -->|"Decoded VideoFrame + Interpolated Masks"| GFX
    GFX -->|"Composited VideoFrame"| VW
    VW -->|"Encoded Video + Passthrough Audio (MP4/WebM)"| UI
```

### 3.1 Thread Responsibilities
1. **Main UI Thread (`React`)**
   - Manages application state (`idle`, `configuring`, `downloading_models`, `scanning`, `reviewing`, `exporting`, `done`, `error`).
   - Renders the live Interactive Review overlay canvas synchronized to `<video>` via `requestVideoFrameCallback`.
   - Dispatches anonymous bucketed telemetry events to Umami (when online and consented/unblocked).
2. **ML Inference & Tracking Worker (`ml.worker.ts`)**
   - Initializes `onnxruntime-web` preferring `webgpu`, falling back cleanly to `wasm` (multi-threaded SIMD when `self.crossOriginIsolated === true`, else single-threaded).
   - Lazy-loads only the models required for the active preset & quality tier from Cache API / Hugging Face Hub.
   - Executes inference, NMS, segmentation mask decoding, ByteTrack-lite association, and bidirectional gender voting.
3. **Video Pipeline Worker (`video.worker.ts`)**
   - Orchestrates **Mediabunny** (`Input`, `Output`, `BlobSource`, `Mp4OutputFormat` / `WebMOutputFormat`) and **WebCodecs** (`VideoDecoder`, `VideoEncoder`).
   - Owns backpressure queues and strict `VideoFrame.close()` lifecycle management.
   - Delegates pixel compositing to an `OffscreenCanvas` WebGL2 shader pipeline (with 2D Canvas filter fallback if WebGL2 is unavailable).

---

## 4. ML Model Registry, Quality Tiers & Licensing

### 4.1 Lazy-Loading Matrix (Per Preset & Tier)
Models are never bundled inside the main JS build. Each preset downloads only what it needs on first use:

| Preset Mode | Standard Tier *(Default)* | High Accuracy Tier *(Opt-In, WebGPU Recommended)* |
| :--- | :--- | :--- |
| **`Blur All Faces`** | YuNet (`~227 KB`) | SCRFD 10G (`~16 MB`) + higher sample rate |
| **`Blur NSFW / Awrah Only`** | NudeNet v3 `320n` (`~11.6 MB`) + SegFormer-B2-Clothes Q8 (`~27.5 MB`) (`~39 MB` total) | NudeNet v3 `640m` (`~98.7 MB`) + SegFormer-B2-Clothes Q8 (`~27.5 MB`) (`~126 MB` total) |
| **`Blur Women (Face + Body)`** | RF-DETR-Seg Nano Q8 (`~31.1 MB`) + SCRFD 2.5G (`~3.1 MB`) + FairFace ViT Q4 (`~54.1 MB`) + MobileCLIP2-S0 (`~43.4 MB`) (`~132 MB` total) | RF-DETR-Seg Medium FP16 (`~62.8 MB`) + SCRFD 10G (`~16.1 MB`) + FairFace ViT Q8 (`~83.3 MB`) + MobileCLIP2-S2 (`~136.4 MB`) (`~299 MB` total) |
| **`Blur Men (Face + Body)`** | RF-DETR-Seg Nano Q8 (`~31.1 MB`) + SCRFD 2.5G (`~3.1 MB`) + FairFace ViT Q4 (`~54.1 MB`) + MobileCLIP2-S0 (`~43.4 MB`) (`~132 MB` total) | RF-DETR-Seg Medium FP16 (`~62.8 MB`) + SCRFD 10G (`~16.1 MB`) + FairFace ViT Q8 (`~83.3 MB`) + MobileCLIP2-S2 (`~136.4 MB`) (`~299 MB` total) |

### 4.2 Verified 12-Model Registry
| Model ID | Model (ONNX) | Role | Approx Size | Input Shape | Upstream License | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `yunet-2023mar` | OpenCV Zoo `face_detection_yunet_2023mar.onnx` | Face Detection (Fast) | `~227 KB` | `640×640` BGR | **MIT** | Ultra-fast face detector for `All Faces` (Standard). |
| `scrfd-2.5g` | SCRFD 2.5G (`2.5g_bnkps.onnx`) | Face Detection (Standard) | `~3.1 MB` | `640×640` RGB | **Research-NC** *(see 4.3)* | Angled, occluded, and headscarf-framed faces with 5-pt landmarks. |
| `scrfd-10g` | SCRFD 10G (`10g_bnkps.onnx`) | Face Detection (High) | `~16.1 MB` | `640×640` RGB | **Research-NC** *(see 4.3)* | High-accuracy face & landmark detector for motion blur and crowds. |
| `fairface-q4` | FairFace ViT Gender (`model_q4.onnx`) | Face Gender — Stream A (Standard) | `~54.1 MB` | `224×224` RGB | **Apache-2.0** | Demographically balanced ViT (`0=Female, 1=Male`) on aligned face crops. |
| `fairface-q8` | FairFace ViT Gender (`model_quantized.onnx`) | Face Gender — Stream A (High) | `~83.3 MB` | `224×224` RGB | **Apache-2.0** | Higher-precision 8-bit ViT for diverse faces and difficult lighting. |
| `mobileclip2-s0` | MobileCLIP2-S0 Vision (`vision_model.onnx`) | Hijab / Body Classifier & Re-ID (Standard) | `~43.4 MB` | `256×256` RGB | **Research-NC** *(see 4.3)* | Zero-shot hijab/abaya recognition and same-shot Re-ID (3–5× per track). |
| `mobileclip2-s2` | MobileCLIP2-S2 Vision (`vision_model.onnx`) | Hijab / Body Classifier & Re-ID (High) | `~136.4 MB` | `256×256` RGB | **Research-NC** *(see 4.3)* | High-accuracy modest-wear disambiguation and Re-ID embeddings. |
| `person-seg-lite` | RF-DETR-Seg Nano Q8 (`model_q8.onnx`) | Person Segmentation (Standard) | `~31.1 MB` | `312×312` RGB | **Apache-2.0** | Dynamic-int8 silhouette segmentation (`preferWasm: true`). |
| `person-seg-high` | RF-DETR-Seg Medium FP16 (`model_fp16.onnx`) | Person Segmentation (High) | `~62.8 MB` | `432×432` RGB | **Apache-2.0** | Cleaner limb and modest clothing boundaries in dense scenes. |
| `nudenet-320n` | NudeNet v3 `320n.onnx` | NSFW / Awrah (Standard) | `~11.6 MB` | `320×320` RGB | **AGPL-3.0** *(see 4.3)* | 18 granular anatomical and clothing-state classes. |
| `nudenet-640m` | NudeNet v3 `640m.onnx` | NSFW / Awrah (High) | `~98.7 MB` | `640×640` RGB | **AGPL-3.0** *(see 4.3)* | Higher recall on distant or partially occluded subjects. |
| `segformer-clothes-q8` | SegFormer-B2-Clothes Q8 (`model_quantized.onnx`) | Pixel-Accurate Awrah Masks | `~27.5 MB` | `512×512` RGB | **MIT** | 18-class semantic human parsing (`Hair`, `Arms`, `Legs`, `Face`). |

#### NudeNet v3 Granular Class Mapping (`Blur NSFW / Awrah Only`)
- **Always Blur (Exposed Awrah):** `FEMALE_BREAST_EXPOSED`, `FEMALE_GENITALIA_EXPOSED`, `MALE_GENITALIA_EXPOSED`, `BUTTOCKS_EXPOSED`, `ANUS_EXPOSED`, `BELLY_EXPOSED`.
- **Configurable Modesty Toggles:** `FEMALE_BREAST_COVERED`, `FEMALE_GENITALIA_COVERED`, `BUTTOCKS_COVERED`, `BELLY_COVERED`, `ARMPITS_EXPOSED`, `FEET_EXPOSED`, `FACE_FEMALE`, `MALE_BREAST_EXPOSED`.

#### SegFormer-B2-Clothes Pixel-Accurate Awrah Classes
- **Semantic Parsing Layers (toggleable instantaneously without re-scanning):** `AWRAH_HAIR`, `AWRAH_ARMS`, `AWRAH_LEGS`, `AWRAH_FACE`. On video, runs every 2nd sampled frame to keep Pass 1 fast.

### 4.3 Licensing Analysis & Compliance Strategy
> [!IMPORTANT]
> **Model License Classes:** The blurrify application codebase is **MIT**, while the decoupled 12-model registry spans four upstream weight licenses:
> - **`MIT`:** OpenCV Zoo `YuNet`, `SegFormer-B2-Clothes` Q8.
> - **`Apache-2.0`:** `FairFace ViT` (Q4/Q8), `RF-DETR-Seg` (Nano Q8 / Medium FP16).
> - **`AGPL-3.0`:** `notAI-tech/NudeNet` v3 (`320n` / `640m`).
> - **`Research-NC` (Non-Commercial):** InsightFace `SCRFD` (`2.5G` / `10G`), Apple `MobileCLIP2` (`S0` / `S2`).
>
> **Compliance Strategy:** `blurrify` is strictly non-commercial. Application code stays strictly decoupled from ML weights via lazy Hugging Face Hub downloads defined in `public/models-manifest.json`, and `ModelManagerDrawer` displays transparent per-model license badges (with amber badges for `Research-NC`/`CC-BY-NC-4.0` weights) and upstream attribution. If the project ever shifts to commercial distribution, replace `Research-NC` and `AGPL-3.0` weights with permissive (`MIT` / `Apache-2.0`) equivalents.

### 4.4 Model Integrity & Caching (`models-manifest.json`)
Hosted in `public/models-manifest.json` (with offline manifest fallback in Cache API):
```json
{
  "version": "2.0.0",
  "models": {
    "yunet-2023mar": {
      "url": "https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx",
      "bytes": 232589,
      "sha256": "<hex-digest>",
      "license": "MIT"
    }
  }
}
```
Every downloaded `.onnx` file is verified against its `sha256` checksum (using `crypto.subtle.digest`) before being persisted in Cache API (`blurrify-models-v1`).

---

## 5. Two-Pass Video Pipeline & Core Data Contracts

```mermaid
sequenceDiagram
    participant U as "User / Main UI"
    participant V as "Video Worker (Mediabunny + WebCodecs)"
    participant M as "ML Worker (ONNX + Tracker)"
    participant C as "WebGL2 / OffscreenCanvas"

    U->>V: Start Pass 1 (File + Preset + Tier)
    loop Sampled Frames (5-12 fps + Scene Cuts)
        V->>V: Demux & Decode VideoFrame
        V->>M: Transfer ImageBitmap / Tensor Crop
        V->>V: VideoFrame.close()
        M-->>U: Progress % + FPS + ETA
    end
    M->>M: Bidirectional Track Gender Consensus + Temporal Pad
    M-->>U: ScanResult (Tracks + Keyframes + RLE Masks)

    Note over U: Interactive Review Studio (Instant Tweaks & Track Overrides)

    U->>V: Start Pass 2 (ScanResult + ExportOptions)
    loop Every Video Frame
        V->>V: Decode VideoFrame
        V->>C: Interpolate Boxes/Masks + Apply Blur Shader
        C-->>V: Composited VideoFrame
        V->>V: VideoEncoder.encode() & VideoFrame.close()
        V-->>U: Export Progress %
    end
    V->>V: Mux Video + Passthrough Audio (or Muted) via Mediabunny
    V-->>U: Final MP4 / WebM Blob URL
```

### 5.1 Core Algorithms
1. **Motion-Adaptive Frame Sampling & Scene-Cut Detection**
   - Dynamically ramp sampling rate via `spatialMad` (`4–12 fps` Standard / `6–16 fps` High) so static shots stay fast while moving subjects are sampled tightly.
   - Compute a fast `16×16` BT.601 luminance histogram + spatial MAD delta between consecutive decoded frames during Pass 1 (with `spatialMad >= 0.08` flat-exposure guard); hard scene cuts force an immediate extra ML sample on the new shot and break active tracker associations across the cut.
2. **ByteTrack-Lite GIoU Association, Headwear Mask Union & Anti-Ghosting Interpolation**
   - Match person detections between sampled timestamps using two-stage Hungarian assignment with GIoU-assisted scoring and centroid velocity prediction, tolerating occlusions up to `1.2s`.
   - Expand matched face boxes for headwear (`+22%` X, `+28%` top, `+16%` bottom) and union them directly into person `CompactMask`s before tracking.
   - During Preview & Pass 2, interpolate bounding boxes and quantized (`<= 128px`) alpha masks between bracketing keyframes (`t0`, `t1`). On fast motion (`motionDelta > 0.012`), apply a union/envelope mask boost + `motionBoostPx` dynamic padding (up to `+16px`), composited with opaque-interior `smoothstep(0.16, 0.44, m)` shaders so moving faces never ghost or bleed.
3. **Dual-Stream Modesty-Safe Gender Consensus & Same-Shot Re-ID**
   - **Stream A (Face):** Run 2-stage `SCRFD` detection (full frame + native-resolution upper-body crop for up to 4 unmatched persons/frame) with 5-point eye-roll affine alignment (`1.15×` crop) feeding `FairFace ViT` (`0=Female, 1=Male`), matching faces inside `upperYRatio = 0.65` (`topToleranceRatio = 0.22`, `xToleranceRatio = 0.10`).
   - **Stream B (Body / Hijab):** After Pass 1A finishes, unload frame-loop sessions (`RF-DETR-Seg`, `SCRFD`, `FairFace`) and run Phase 1B `MobileCLIP2` (`S0` / `S2`, precomputed L2-normalized text embeddings in `src/ml/prompts/mobileclip2Prompts.json`) over a bounded `TrackCropReservoir` (`<= 5` crops/track, `<= 24` tracks).
   - **Fusion & Re-ID:** Apply asymmetric modesty-safe weighting (75% body / 25% face when `meanHijabProb >= 0.62`, body-only fallback when 0 faces), and propagate confident consensus votes across same-shot visual Re-ID matches (`cosine >= 0.82`, `gap <= 2.5s`, blocked across scene cuts).
4. **Temporal Lead/Lag Padding**
   - Expand every blurred track's active `[startTimeSec, endTimeSec]` by `±temporalPaddingSec` (default `0.3s`, clamped at scene cuts and `[0, durationSec]`) so subjects are already blurred on frame 1 of an entrance/cut.

### 5.2 TypeScript Data Contracts (`src/types/pipeline.ts`)
```typescript
export type PresetMode = 'women' | 'nsfw_awrah' | 'men' | 'all_faces';
export type QualityTier = 'standard' | 'high';
export type StrictnessLevel = 'balanced' | 'strict';
export type BlurStyle = 'gaussian' | 'pixelate' | 'solid_black';
export type ExecutionBackend = 'webgpu' | 'wasm_mt' | 'wasm_st';
export type TrackGender = 'female' | 'male' | 'unknown';
export type TrackOverride = 'auto' | 'force_blur' | 'force_unblur';

export interface BlurRenderConfig {
  style: BlurStyle;
  intensity: number;          // 1..100
  maskPaddingPx: number;      // 0..40
  temporalPaddingSec: number; // 0..1.0 (default 0.3)
  strictness: StrictnessLevel;
  confidenceThreshold: number;
  blurFemaleFaceInNsfwMode: boolean;
}

export interface CompactMask {
  width: number;
  height: number;
  /** Quantized 0..255 alpha mask within bbox */
  alphaData: Uint8Array;
}

export interface DetectionKeyframe {
  timestampSec: number;
  /** Normalized 0..1 coordinates relative to frame width/height */
  bbox: [x: number, y: number, w: number, h: number];
  confidence: number;
  mask?: CompactMask;
  regionLabel?: string; // e.g., 'FACE_FEMALE', 'FEMALE_BREAST_EXPOSED'
}

export interface PersonTrack {
  trackId: string;
  kind: 'person' | 'face' | 'awrah_region';
  consensusGender: TrackGender;
  genderConfidence: number;
  startSec: number;
  endSec: number;
  thumbnailDataUrl?: string; // Local memory only, never persisted or sent
  override: TrackOverride;
  keyframes: DetectionKeyframe[];
}

export interface ScanResult {
  mediaId: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  preset: PresetMode;
  tier: QualityTier;
  backend: ExecutionBackend;
  sceneCutTimestampsSec: number[];
  tracks: PersonTrack[];
}

export interface ExportOptions {
  renderConfig: BlurRenderConfig;
  muteAudio: boolean;
  maxHeight?: 720 | 1080 | null; // Optional mobile downscale guardrail
  targetBitrateBps?: number;
}

export interface WorkerProgressEvent {
  phase: 'downloading' | 'scanning' | 'exporting';
  percent: number;       // 0..100
  processedFrames?: number;
  totalFrames?: number;
  fps?: number;
  etaSec?: number;
  detail?: string;
}
```

---

## 6. WebCodecs + Mediabunny Engineering & Compatibility

### 6.1 Video Encoding Codec Ladder
Before starting Pass 2, probe `VideoEncoder.isConfigSupported()` in order:
1. `avc1.640028` (H.264 High Profile, MP4 container)
2. `avc1.4d0028` (H.264 Main Profile, MP4 container)
3. `avc1.42001f` (H.264 Baseline Profile, MP4 container)
4. `vp09.00.10.08` (VP9, WebM container — fallback when OS/browser lacks H.264 encoder, e.g., some Linux Firefox setups)

**Dimension Parity Rule:** H.264 encoders require even pixel dimensions (`width % 2 === 0 && height % 2 === 0`). Automatically pad or crop 1px if an uploaded video has odd dimensions.

### 6.2 Memory & Backpressure Guardrails
- **Zero-Leak `VideoFrame` Policy:** Every decoded `VideoFrame` and intermediate `ImageBitmap` **must** call `.close()` inside a `try/finally` block immediately after sampling or compositing.
- **Queue Backpressure:** Pause demuxing/reading whenever `decoder.decodeQueueSize >= 8` or `encoder.encodeQueueSize >= 8` to keep memory usage bounded on 1080p/4K files.
- **Tensor Cleanup:** Wrap every `ort.Tensor` lifecycle in `try/finally` calling `tensor.dispose()`, and handle WebGPU `device.lost` events by re-initializing on WASM automatically.
- **Large File Output:** Use Mediabunny streaming targets; on Chromium browsers supporting `showSaveFilePicker`, optionally stream output directly to disk for long videos (>500 MB) rather than holding the full MP4 in a `BufferTarget`.

### 6.3 Browser Support Matrix & Mobile Guardrails
| Browser | Minimum Version | Video Blur | Image Blur | Acceleration | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Chrome / Edge (Desktop)** | 113+ | Full (MP4 H.264) | Full | WebGPU + WASM MT | Best performance tier. |
| **Firefox (Desktop)** | 130+ | Full (MP4/WebM) | Full | WASM MT / WebGPU* | Audio passthrough avoids AAC encode limits. |
| **Safari (macOS / iOS)** | 26+ | Full (MP4 H.264) | Full | WebGPU / WASM ST | Older Safari (<26) lacks full WebCodecs audio/encode. |
| **Android Chrome** | 113+ | Full (soft-limited) | Full | WebGPU / WASM MT | Recommend Standard tier & 720p export cap. |
| **Unsupported Browsers** | — | Compatibility Banner | **Full** | WASM | Image blur still works via standard Canvas + WASM. |

**Mobile / Low-RAM Soft Limits:** Inspect `navigator.deviceMemory` and mobile user-agent/viewport. If a mobile user drops a video `>1080p` or `>5 min`, display a non-blocking warning offering a 1-click **"Downscale Export to 720p"** and recommending `Standard` tier.

---

## 7. UI/UX Specification & Repository Structure

### 7.1 Key Screens & Components
1. **Landing & Dropzone View**
   - Privacy hero banner (`"100% Local · Zero Uploads · Works Offline"`), drag-and-drop zone for Videos (`MP4/WebM/MOV`) and Images (`JPG/PNG/WebP`), quick preset selector cards, and a "Try a Sample Image" or local image test CTA.
   - Browser compatibility notice (only shown if `VideoDecoder` or `VideoEncoder` is missing).
2. **Pre-Scan Configuration Bar**
   - Preset (`Blur Women`, `NSFW / Awrah`, `Blur Men`, `All Faces`), Strictness (`Balanced` / `Strict`), Quality Tier (`Standard` / `High Accuracy`), `Mute Audio`, `Auto-Convert (Skip Review)`.
3. **Scanning Progress HUD**
   - Model download progress bar (only on uncached first run, showing exact MBs), Pass 1 progress %, processing FPS, ETA, active backend badge (`WebGPU` / `WASM`), and Cancel button.
4. **Interactive Review Studio**
   - **Center Viewport:** Original `<video>` with synchronized transparent overlay `<canvas>` drawing live interpolated blurs, plus timeline scrubber marked with detection density indicators.
   - **Right Inspector Sidebar:**
     - Live Style Controls (`Gaussian` / `Pixelate` / `Solid Black`, Intensity, Mask Padding, Temporal Padding, Strictness) — updates canvas instantly.
     - **Detected Tracks List:** Small local face/body crop thumbnail, gender/class pill, duration span, and 3-state segmented override (`Auto` | `Blur` | `Unblur`).
   - **Primary CTA:** `Export Video (MP4)` button.
5. **Export & Download Card**
   - Pass 2 progress bar, final output size, side-by-side quick check, `Download` button, and `Convert Another` reset.
6. **Model Cache & Offline Drawer**
   - Lists each cached model, size, license attribution, `"Pre-Download All for Offline Use"`, and `"Clear Model Cache"`.

### 7.2 Proposed Repository Structure
```text
blurrify/
├── public/
│   ├── _headers                  # Cloudflare Pages COOP/COEP + cache headers
│   └── icons/                    # PWA manifest icons
├── src/
│   ├── app/                      # App shell, state machine, theme & i18n providers
│   ├── config/
│   │   ├── brand.ts              # Centralized brand name, URLs, repo links
│   │   └── models.ts             # HF Hub manifest URL + model metadata & licenses
│   ├── i18n/
│   │   └── en.json               # Typed UI copy (structured for future RTL locales)
│   ├── components/
│   │   ├── Dropzone.tsx
│   │   ├── PresetConfigurator.tsx
│   │   ├── ScanProgress.tsx
│   │   ├── ReviewStudio/
│   │   │   ├── VideoPreviewCanvas.tsx
│   │   │   ├── TrackOverrideList.tsx
│   │   │   └── StyleControls.tsx
│   │   ├── ImageBatchStudio.tsx
│   │   ├── ExportPanel.tsx
│   │   └── ModelManagerDrawer.tsx
│   ├── workers/
│   │   ├── ml.worker.ts          # ONNX Runtime Web + preprocessing + tracker
│   │   └── video.worker.ts       # Mediabunny + WebCodecs Pass 1 & Pass 2
│   ├── ml/
│   │   ├── runtime.ts            # WebGPU / WASM EP initialization
│   │   ├── detectors/            # YuNet, Gender, PersonSeg, NudeNet wrappers
│   │   ├── tracker.ts            # ByteTrack-lite IoU + velocity association
│   │   └── voting.ts             # Bidirectional gender consensus + temporal pad
│   ├── render/
│   │   ├── webglBlur.ts          # WebGL2 Gaussian / Pixelate / Solid mask shaders
│   │   └── maskInterpolator.ts   # Box & compact mask linear interpolation
│   ├── storage/
│   │   └── modelCache.ts         # Cache API fetch + SHA-256 verification
│   ├── analytics/
│   │   └── telemetry.ts          # Safe Umami wrapper (no-ops offline/blocked)
│   └── types/
│       └── pipeline.ts
├── tests/                        # Vitest unit tests (tracker, voting, math)
├── vite.config.ts                # Vite + Tailwind + vite-plugin-pwa
└── package.json
```

---

## 8. Hosting, COOP/COEP Headers, PWA & Privacy Analytics

### 8.1 Zero-Cost Infrastructure
- **Web App Hosting:** **Cloudflare Pages** (`$0/month`, unlimited static bandwidth, automatic Git deployments, 25 MiB max per asset—easily respected since all `.onnx` weights live externally).
- **Model CDN:** **Hugging Face Hub** public model repository (`$0` forever, no credit card required, global CDN with CORS).

### 8.2 Cross-Origin Isolation (`COOP` / `COEP`) & Third-Party Analytics
Multi-threaded WASM (`SharedArrayBuffer`) requires cross-origin isolation, while third-party scripts (Umami Cloud, Cloudflare Web Analytics) and Hugging Face Hub fetches must not be blocked by overly strict embedder policies:
- Configure `public/_headers` for Cloudflare Pages:
  ```text
  /*
    Cross-Origin-Opener-Policy: same-origin
    Cross-Origin-Embedder-Policy: credentialless
  ```
- **Why `credentialless` over `require-corp`:** `require-corp` blocks third-party analytics scripts that lack `Cross-Origin-Resource-Policy: cross-origin` headers. `credentialless` enables `SharedArrayBuffer` on Chromium/Firefox while allowing no-credential cross-origin loads.
- **Safety Fallback:** Always inspect `self.crossOriginIsolated` at runtime; if `false` (e.g., older Safari or restricted embed), gracefully use **WebGPU** or single-threaded WASM (`ort.env.wasm.numThreads = 1`) without crashing. Verify Umami + HF Hub loads in production preview builds before launch.

### 8.3 PWA Caching Strategy (`vite-plugin-pwa`)
- **Workbox Precache:** Precaches only the app shell (HTML, JS, CSS, icons, `en.json`) and `onnxruntime-web` `.wasm` files (~2–4 MB total) so PWA installation is near-instant.
- **Runtime / Manual Model Cache:** `.onnx` model weights are excluded from Workbox precaching and managed explicitly by `src/storage/modelCache.ts` inside `CacheStorage ('models-v1')`, giving users exact MB visibility and manual clear/pre-download controls.

### 8.4 Privacy-Safe CV Analytics (Umami Cloud + Cloudflare Web Analytics)
- **Cloudflare Web Analytics:** Unlimited free pageviews and unique visitor counts.
- **Umami Cloud (Hobby Free Tier — 100k events/mo):** Cookieless custom event tracking for portfolio/CV impact metrics.
- **Strict Privacy Invariant:** **Never** transmit filenames, file sizes in exact bytes, video hashes, thumbnails, detected person counts linked to content, or any user identifier. All telemetry silently no-ops when offline or blocked by an ad-blocker.

| Event Name | Trigger | Anonymous Payload Properties |
| :--- | :--- | :--- |
| `model_loaded` | First load of a model tier | `{ model_group, tier, cached: boolean, backend }` |
| `scan_completed` | Pass 1 finishes | `{ media_type: "video"\|"image", mode, tier, duration_bucket, backend }` |
| `video_converted` | Pass 2 export succeeds | `{ mode, strictness, blur_style, duration_bucket, resolution_bucket, audio_muted, realtime_ratio_bucket }` |
| `image_converted` | Single/batch image export | `{ mode, blur_style, batch_size_bucket }` |

*(Example buckets: `duration_bucket`: `<30s` \| `30s-2m` \| `2m-5m` \| `>5m`; `resolution_bucket`: `<=720p` \| `1080p` \| `>1080p`.)*

---

## 9. Phased Implementation Roadmap & Verification Strategy

### 9.1 Milestones
| Phase | Deliverable | Exit Criteria / Verification |
| :--- | :--- | :--- |
| **Phase 1: Foundation** | Vite + React + TS + Tailwind scaffold, Dark/Light theme, `en.json`, PWA base, Dropzone, `public/_headers`, capability check | App builds cleanly, passes PWA install check, displays browser/WebGPU capability status. |
| **Phase 2: Model Cache & Image MVP** | `modelCache.ts` (HF Hub + SHA-256 + Cache API), `ml.worker.ts` (YuNet, Gender, Person Seg, NudeNet), WebGL2 blur compositor, single/batch Image Blur UI | All 4 presets blur test images in `<1s`, batch ZIP download works, zero console/tensor errors. |
| **Phase 3: Pass 1 Video Scanner & Tracker** | Mediabunny demux + WebCodecs `VideoDecoder`, scene-cut detector, ByteTrack-lite tracker, bidirectional gender voting, temporal padding | Unit tests pass for tracker/voting/padding; 1-min 1080p clip scans cleanly with persistent `trackId`s. |
| **Phase 4: Interactive Review Studio** | Scrubbable preview overlay via `requestVideoFrameCallback`, Track Override sidebar (`Auto`/`Blur`/`Unblur`), instant style controls, Auto-Convert fast path | Toggling style/strictness/overrides updates preview instantaneously without re-running ML. |
| **Phase 4.5: Hijabi, Motion & Pixel-Accurate Awrah Upgrade** | `SCRFD` (`2.5G`/`10G`) + 5-pt alignment + 2-stage crop, `FairFace ViT` (`Q4`/`Q8`), `MobileCLIP2` (`S0`/`S2`) hijab-aware prompts + Re-ID, `SegFormer-B2-Clothes`, anti-ghosting motion interpolation & motion-adaptive sampling | Hijabi portraits & moving MP4s track cleanly with `Headwear` badge, zero ghosting, and zero-rescan `SegFormer` Awrah masks. |
| **Phase 5: Pass 2 Video Export & Guardrails** | WebCodecs `VideoEncoder` codec ladder, Mediabunny MP4/WebM muxing, lossless audio passthrough + Mute toggle, mobile 720p downscale guardrail | 5-min 1080p export completes with flat RAM (`VideoFrame.close()` verified), audio stays synced, H.264/VP9 plays across players. |
| **Phase 6: Offline Audit, Analytics & Launch** | Umami + CF Web Analytics hooks, Airplane-Mode E2E test, Cloudflare Pages deployment, README & MIT/Model license notices | DevTools confirms 0 network bytes during offline conversion; live URL deployed at `$0/mo`. |

### 9.2 Verification & Stress-Test Checklist
- **Unit Tests (Vitest):** IoU matching, occlusion re-identification, confidence-weighted gender voting, scene-cut boundary clamping, temporal interval merging, and normalized bbox/mask interpolation.
- **Memory-Leak Stress Test:** Convert a 5-minute 1080p clip in Chrome DevTools Performance/Memory monitor and verify JS heap + GPU memory remain bounded (no unclosed `VideoFrame` or `ort.Tensor` leaks).
- **Cross-Browser Matrix:** Verify end-to-end video + audio export on Chrome (Win/macOS/Android), Edge, Firefox 130+, and Safari 26+ (macOS/iOS).
- **Zero-Upload Proof Test:** Load cached models, enable browser Offline mode, convert both an image and a video, and verify 0 failed media requests and successful MP4 export.

### 9.3 Explicitly Deferred to v2
- **Arabic (RTL) & Multi-Language Packs** (UI architecture ready in v1 via `en.json` + logical CSS).
- **Local AI Music / Instrumental Removal** (e.g., WebGPU/ONNX vocal isolation preserving speech while removing background music).
- **Manual Timeline Tools** (drawing custom keyframed blur boxes and non-destructive clip trimming).
- **Animated GIF** decode/encode pipeline.
- **Fully Permissive (`Apache-2.0`) Fine-Tuned Modesty/Awrah Detector** replacing AGPL-3.0 NudeNet weights.
