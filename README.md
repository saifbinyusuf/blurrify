# blurrify

[![Live App](https://img.shields.io/badge/Live%20App-blurrify.pages.dev-0d9488?style=flat-square)](https://blurrify.pages.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](./LICENSE)
[![Zero Uploads](https://img.shields.io/badge/Privacy-Zero%20Uploads%20%C2%B7%20Offline%20PWA-10b981?style=flat-square)](https://blurrify.pages.dev/offline-private-video-blur)

![blurrify Offline AI Video & Image Blur Studio](./public/og-image.png)

**100% Local · Zero Uploads · Works Offline** · **Live App:** [https://blurrify.pages.dev/](https://blurrify.pages.dev/)

`blurrify` is a free, zero-signup, zero-watermark, client-side AI video and image modesty/privacy blurring web app and installable Progressive Web App (PWA). Every byte of demuxing, decoding, ONNX inference, tracking, compositing, encoding, and muxing executes locally in your browser using **WebGPU / WASM**, **WebCodecs**, **Mediabunny**, and **WebGL2**—with **zero server compute** and **zero media leaving your device**.

### Direct Offline Workflows & Documentation
- **Blur Studio (All Presets):** [https://blurrify.pages.dev/](https://blurrify.pages.dev/)
- **Blur Women in Video (Face + Full Body Silhouette):** [https://blurrify.pages.dev/blur-women-in-video](https://blurrify.pages.dev/blur-women-in-video)
- **Blur Awrah & NSFW in Video (Hair, Arms, Legs, Face):** [https://blurrify.pages.dev/blur-awrah-nsfw-video](https://blurrify.pages.dev/blur-awrah-nsfw-video)
- **Blur Faces in Video (~227 KB YuNet / SCRFD-10g):** [https://blurrify.pages.dev/blur-faces-in-video](https://blurrify.pages.dev/blur-faces-in-video)
- **Blur Men in Video (Face + Full Body Silhouette):** [https://blurrify.pages.dev/blur-men-in-video](https://blurrify.pages.dev/blur-men-in-video)
- **Batch Blur Photos + Local `.ZIP` Export:** [https://blurrify.pages.dev/blur-faces-in-photos](https://blurrify.pages.dev/blur-faces-in-photos)
- **Compare vs Cloud Editors & Browser Extensions:** [https://blurrify.pages.dev/compare](https://blurrify.pages.dev/compare)
- **5-Step Offline / Zero-Upload Verification:** [https://blurrify.pages.dev/offline-private-video-blur](https://blurrify.pages.dev/offline-private-video-blur)
- **Two-Pass WebGPU / WebCodecs Architecture:** [https://blurrify.pages.dev/how-it-works](https://blurrify.pages.dev/how-it-works)
- **Privacy & Model Licenses:** [https://blurrify.pages.dev/privacy-and-licenses](https://blurrify.pages.dev/privacy-and-licenses) · **LLM Reference:** [`llms.txt`](https://blurrify.pages.dev/llms.txt)

---

## Key Capabilities

- **4 Focused Presets**
  - **Blur Women (Face + Body):** Full-body silhouette segmentation (`RF-DETR-Seg`) + angled/headscarf-capable face detection (`SCRFD`) + demographically balanced gender classification (`FairFace ViT`) + hijabi-aware upper-body disambiguation & same-shot Re-ID (`MobileCLIP2`).
  - **Blur NSFW / Awrah Only:** Localized anatomical/clothing-state detection (`NudeNet v3`) paired with pixel-accurate semantic parsing (`SegFormer-B2-Clothes` for `Hair`, `Arms`, `Legs`, `Face` toggled instantaneously without re-scanning).
  - **Blur Men (Face + Body):** Same two-pass silhouette + dual-stream tracking pipeline targeting male tracks.
  - **Blur All Faces:** Lightweight face-only pipeline (`~227 KB` YuNet in Standard tier) for rapid privacy anonymization.
- **Two-Pass Temporal Stability & Interactive Review Studio**
  - Pass 1 scans with motion-adaptive sampling (`4–12 fps` Standard / `6–16 fps` High), `16×16` luminance histogram + spatial MAD scene-cut detection, ByteTrack-lite Hungarian/GIoU tracking, bidirectional confidence-weighted gender voting, and scene-cut-clamped temporal lead/lag padding (`±0.3s` default).
  - Review Studio scrubs live via `requestVideoFrameCallback`, lets you switch `Gaussian` / `Pixelate` / `Solid Black`, intensity, mask padding, temporal padding, `Balanced` / `Strict`, SegFormer Awrah layers, and per-track `Auto` / `Blur` / `Unblur` overrides **instantaneously with zero re-scanning**.
  - Optional **1-Click Auto-Convert** fast path skips manual review and triggers export/download automatically.
- **Pass 2 Export & Memory Guardrails**
  - WebCodecs `VideoEncoder` codec ladder: `avc1.640028` → `avc1.4d0028` → `avc1.42001f` (MP4 H.264) → `vp09.00.10.08` (WebM VP9 fallback) with automatic `-1px` even-dimension parity.
  - Lossless original audio passthrough (or WebM Opus transcode fallback) + **Mute / Strip Audio** toggle.
  - Optional **720p downscale guardrail** and Chromium **`StreamTarget` direct-to-disk streaming** (`>500 MiB` preflight warning) to keep RAM flat on long exports.
- **Image Batch Studio:** Blur `JPG`, `PNG`, and `WebP` batches with the same models and download individually or as a client-generated `.zip`.
- **Offline PWA & Theme/i18n Ready:** Dark-first theme with Light mode toggle, logical CSS (`ps-*`/`pe-*`/`ms-*`/`me-*`) ready for future RTL locales, installable PWA shell, and built-in **Model Cache & Offline Manager** with exact SHA-256 verification.

---

## Architecture

- **Main Thread (React 19 + Tailwind CSS v4):** State machine, live Review Studio overlay synced with `requestVideoFrameCallback`, Model Cache drawer, and optional privacy-safe telemetry wrapper.
- **ML & Tracking Worker (`src/workers/ml.worker.ts`):** Lazy-loads preset models via `src/storage/modelCache.ts`, runs `onnxruntime-web@1.31.1` (`webgpu` via JSPI with automatic `wasm_mt` / `wasm_st` fallback), executes Phase 1A frame loop then unloads frame-loop sessions before Phase 1B `MobileCLIP2` Re-ID.
- **Video Pipeline Worker (`src/workers/video.worker.ts`):** Uses `mediabunny@1.66.8` + native WebCodecs `VideoDecoder` / `VideoEncoder` with strict `try/finally` `VideoFrame.close()` lifecycle, dual/triple queue backpressure, and direct `MessageChannel` streaming to `ml.worker.ts`.
- **Blur Compositor (`src/render/webglBlur.ts`):** `OffscreenCanvas` WebGL2 separable multi-pass Gaussian, Pixelate, and Solid Black shaders with isotropic 8-direction mask dilation, anti-ghosting union envelopes, `smoothstep(0.16, 0.44, m)` opaque interiors, and automatic Canvas 2D fallback.

---

## Lazy-Loaded Model Matrix

Models are never bundled in the JS build. They download once per preset from Hugging Face Hub (`public/models-manifest.json` `v2.1.0`), verify SHA-256 via `crypto.subtle.digest`, and persist inside `CacheStorage` (`blurrify-models-v1`). WebGPU-capable browsers automatically select native `FP16`/`Q4F16` variants where available, falling back cleanly to `Q8`/`Q4` on WASM or if WebGPU fails.

| Preset | Standard Tier *(Default)* | High Accuracy Tier *(Opt-In)* |
| :--- | :--- | :--- |
| **Blur All Faces** | `yunet-2023mar` (`~227 KB`) | `scrfd-10g` (`~16 MB`) |
| **Blur NSFW / Awrah Only** | `nudenet-320n` + `segformer-clothes-q8` (`~39 MB` WASM) / `segformer-clothes-fp16` (`~65 MB` WebGPU) | `nudenet-640m` + `segformer-clothes-q8` (`~126 MB` WASM) / `segformer-clothes-fp16` (`~152 MB` WebGPU) |
| **Blur Women (Face + Body)** | `person-seg-lite` + `scrfd-2.5g` + `fairface-q4` + `mobileclip2-s0` (`~132 MB` WASM) · or `person-seg-lite-fp16` + `fairface-q4f16` (on `shader-f16`) (`~153 MB` WebGPU) | `person-seg-high` + `scrfd-10g` + `fairface-q8` + `mobileclip2-s2` (`~299 MB` WASM) · or `fairface-fp16` (`~380 MB` WebGPU) |
| **Blur Men (Face + Body)** | `person-seg-lite` + `scrfd-2.5g` + `fairface-q4` + `mobileclip2-s0` (`~132 MB` WASM) · or `person-seg-lite-fp16` + `fairface-q4f16` (on `shader-f16`) (`~153 MB` WebGPU) | `person-seg-high` + `scrfd-10g` + `fairface-q8` + `mobileclip2-s2` (`~299 MB` WASM) · or `fairface-fp16` (`~380 MB` WebGPU) |

See [`MODEL_LICENSES.md`](./MODEL_LICENSES.md) for the complete 16-model SHA-256 manifest and per-model license table (`MIT`, `Apache-2.0`, `AGPL-3.0`, `Research-NC`).

---

## Browser Support

| Browser | Minimum Version | Video Blur | Image Blur | Acceleration |
| :--- | :--- | :--- | :--- | :--- |
| **Chrome / Edge (Desktop)** | 113+ | Full (MP4 H.264) | Full | WebGPU + WASM MT |
| **Firefox (Desktop)** | 130+ | Full (MP4 / WebM) | Full | WASM MT / WebGPU* |
| **Safari (macOS / iOS)** | 26+ | Full (MP4 H.264) | Full | WebGPU / WASM ST |
| **Android Chrome** | 113+ | Full (720p guardrail) | Full | WebGPU / WASM MT |
| **Other Browsers** | — | Compatibility Banner | Full | WASM |

---

## Verify Zero-Upload Offline Operation

1. Open `blurrify` over HTTPS (or `npm run preview` locally).
2. Click **Models** in the header and download the model(s) for your preset (or click **Pre-Download All for Offline Use**). This also warms `blurrify-ort-runtime-v1` with the active `.wasm`/`.mjs` runtime pair.
3. Open DevTools → **Network** → check **Offline** (or turn on Airplane Mode).
4. Reload the page — the header badge switches to **Offline Mode**, served entirely from the Workbox service worker precache with `Cross-Origin-Isolated` enabled.
5. Convert both an image and a video: confirm **0 network bytes transferred**, **0 failed requests**, and valid local download.

---

## Local Development & Verification

```bash
npm install
npm run dev           # Local dev server with COOP/COEP headers
npm run typecheck     # TypeScript strict check
npm run lint          # ESLint check
npm test              # Vitest unit tests
npm run build         # Production build to dist/
npm run verify:pages  # Validate <25 MiB cap, _headers, sw.js precache & 0 bundled .onnx
npm run preview       # Serve production dist/ locally (required to test Service Worker)
```

---

## Optional Privacy-Safe Analytics

Analytics are **completely disabled by default**. To enable cookieless portfolio/usage metrics, copy [`.env.example`](./.env.example) to `.env.local` (or set variables in Cloudflare Pages):

- `VITE_UMAMI_WEBSITE_ID` (plus optional `VITE_UMAMI_SCRIPT_URL`)
- `VITE_CF_BEACON_TOKEN`

Only 4 bucketed events are ever dispatched (`model_loaded`, `scan_completed`, `video_converted`, `image_converted`), enforced by a runtime allowlist sanitizer that strips non-allowlisted keys and path/URL-like strings. **Zero filenames, exact file sizes, thumbnails, hashes, or user identifiers are ever sent.** Analytics scripts are never injected when offline or when Do Not Track (`DNT`) is enabled, and omit `crossOrigin` so they stay compatible with `Cross-Origin-Embedder-Policy: credentialless`.

---

## Deploying to Cloudflare Pages (`$0/month`)

**Production URL:** [https://blurrify.pages.dev/](https://blurrify.pages.dev/)

Every asset in `dist/` is strictly under Cloudflare Pages' **25 MiB** per-file cap (largest file is `ort/ort-wasm-simd-threaded.jspi.wasm` at `~17.1 MiB`), and [`public/_headers`](./public/_headers) automatically configures `COOP: same-origin`, `COEP: credentialless`, security headers, and immutable caching for `/assets/*` and `/ort/*`.

### Option A: Git-Connected Dashboard (Recommended)
1. Push this repository to GitHub and create a **Cloudflare Pages** project connected to it.
2. Build settings:
   - **Framework preset:** Vite
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. Under **Settings → Environment variables**, set **`NODE_VERSION` = `22`** (Vite 8 requires Node `20.19+` or `22.12+`) and optionally add `VITE_UMAMI_WEBSITE_ID` / `VITE_CF_BEACON_TOKEN`.

### Option B: CLI Deploy
```bash
npm run deploy:pages
# Runs: npm run build && npm run verify:pages && npx wrangler pages deploy dist --project-name blurrify
```

---

## License

- **Application Source Code:** [MIT License](./LICENSE) — Copyright © 2026 Saifullah Bin Yusuf
- **ML Model Weights & Third-Party Dependencies:** See [`MODEL_LICENSES.md`](./MODEL_LICENSES.md)
