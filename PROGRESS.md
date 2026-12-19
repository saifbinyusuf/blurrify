# blurrify — Implementation Progress

> **Brand:** `blurrify` *(configured in [`src/config/brand.ts`](./src/config/brand.ts))*  
> **Current Status:** Phase 2 Complete — Next: **Phase 3 (Pass 1 Video Scanner & Tracker)**  
> **Last Updated:** 2026-12-19  
> **Specification:** [`SPEC.md`](./SPEC.md)

---

## Milestone Overview

| Phase | Deliverable | Status | Exit Criteria |
| :--- | :--- | :--- | :--- |
| **Phase 1: Foundation** | Vite + React + TS + Tailwind scaffold, Dark/Light theme, `en.json`, PWA base, Dropzone, `public/_headers`, capability check | ✅ Complete | App builds cleanly, passes PWA install check, displays browser/WebGPU capability status. |
| **Phase 2: Model Cache & Image MVP** | `modelCache.ts` (HF Hub + SHA-256 + Cache API), `ml.worker.ts` (YuNet, Gender, Person Seg, NudeNet), WebGL2 blur compositor, single/batch Image Blur UI | ✅ Complete | All 4 presets blur test images in `<1s`, batch ZIP download works, zero app/tensor errors. |
| **Phase 3: Pass 1 Video Scanner & Tracker** | Mediabunny demux + WebCodecs `VideoDecoder`, scene-cut detector, ByteTrack-lite tracker, bidirectional gender voting, temporal padding | ⬜ Not Started | Unit tests pass for tracker/voting/padding; 1-min 1080p clip scans cleanly with persistent `trackId`s. |
| **Phase 4: Interactive Review Studio** | Scrubbable preview overlay via `requestVideoFrameCallback`, Track Override sidebar (`Auto`/`Blur`/`Unblur`), instant style controls, Auto-Convert fast path | ⬜ Not Started | Toggling style/strictness/overrides updates preview instantaneously without re-running ML. |
| **Phase 5: Pass 2 Video Export & Guardrails** | WebCodecs `VideoEncoder` codec ladder, Mediabunny MP4/WebM muxing, lossless audio passthrough + Mute toggle, mobile 720p downscale guardrail | ⬜ Not Started | 5-min 1080p export completes with flat RAM (`VideoFrame.close()` verified), audio stays synced, H.264/VP9 plays across players. |
| **Phase 6: Offline Audit, Analytics & Launch** | Umami + CF Web Analytics hooks, Airplane-Mode E2E test, Cloudflare Pages deployment, README & MIT/Model license notices | ⬜ Not Started | DevTools confirms 0 network bytes during offline conversion; live URL deployed at `$0/mo`. |

---

## Phase-by-Phase Checklists

### Phase 1: Foundation — ✅ Complete
- [x] Update specification brand from placeholder `ModestFrame` to `blurrify` ([`SPEC.md`](./SPEC.md)) and centralize brand constants ([`src/config/brand.ts`](./src/config/brand.ts)).
- [x] Scaffold Vite 8 + React 19 + TypeScript 6 (`~6.0.3`) + Tailwind CSS v4 (`@tailwindcss/vite`) + ESLint 10 + Vitest 5 ([`package.json`](./package.json), [`vite.config.ts`](./vite.config.ts), [`eslint.config.js`](./eslint.config.js)).
- [x] Configure Dark/Light theme with `<meta name="color-scheme">` FOUC prevention, `light-dark()` semantic tokens, `prefers-color-scheme` fallback, and header toggle ([`index.html`](./index.html), [`src/index.css`](./src/index.css), [`src/lib/theme.ts`](./src/lib/theme.ts), [`src/app/ThemeProvider.tsx`](./src/app/ThemeProvider.tsx)).
- [x] Implement typed i18n dictionary ([`src/i18n/en.json`](./src/i18n/en.json), [`src/i18n/I18nProvider.tsx`](./src/i18n/I18nProvider.tsx)) and enforce logical CSS utilities (`ps-*`, `pe-*`, `ms-*`, `me-*`, `text-start`, `start-*`) across components for future RTL support.
- [x] Configure offline PWA base via `vite-plugin-pwa` (Workbox `autoUpdate`, `**/*.onnx` excluded from precache), generate SVG + RGBA PNG icons (`192×192`, `512×512`, `512×512` maskable, `180×180` Apple touch) via [`scripts/generate-icons.mjs`](./scripts/generate-icons.mjs), and configure `COOP` (`same-origin`) + `COEP` (`credentialless`) headers ([`public/_headers`](./public/_headers), [`src/lib/usePwa.ts`](./src/lib/usePwa.ts)).
- [x] Implement runtime browser diagnostics (`WebGPU`, `WASM MT` / `WASM ST`, SIMD, `SharedArrayBuffer`, `WebCodecs` codec ladder, `OffscreenCanvas` + `WebGL2`, mobile/low-RAM 720p guardrail) and conditional compatibility banner ([`src/lib/capabilities.ts`](./src/lib/capabilities.ts), [`src/components/CapabilitiesDialog.tsx`](./src/components/CapabilitiesDialog.tsx), [`src/components/CompatibilityBanner.tsx`](./src/components/CompatibilityBanner.tsx)).
- [x] Build landing Dropzone (`MP4`/`WebM`/`MOV`/`JPG`/`PNG`/`WebP`), offline in-memory sample image generator, Preset & Session Configurator, Media Summary Card, and Model Registry license dialog ([`src/lib/media.ts`](./src/lib/media.ts), [`src/config/models.ts`](./src/config/models.ts), [`src/components/Dropzone.tsx`](./src/components/Dropzone.tsx), [`src/components/PresetConfigurator.tsx`](./src/components/PresetConfigurator.tsx), [`src/components/MediaSummaryCard.tsx`](./src/components/MediaSummaryCard.tsx), [`src/components/ModelRegistryDialog.tsx`](./src/components/ModelRegistryDialog.tsx)).
- [x] Add core pipeline TypeScript contracts ([`src/types/pipeline.ts`](./src/types/pipeline.ts)), privacy-safe Umami bucket telemetry wrapper ([`src/analytics/telemetry.ts`](./src/analytics/telemetry.ts)), and Vitest unit tests ([`tests/capabilities.test.ts`](./tests/capabilities.test.ts), [`tests/media.test.ts`](./tests/media.test.ts), [`tests/models.test.ts`](./tests/models.test.ts), [`tests/theme.test.ts`](./tests/theme.test.ts)).

### Phase 2: Model Cache & Image MVP — ✅ Complete
- [x] Implement [`src/storage/modelCache.ts`](./src/storage/modelCache.ts) + verified [`public/models-manifest.json`](./public/models-manifest.json) (lazy download from Hugging Face Hub with exact SHA-256 verification via `crypto.subtle.digest` before `CacheStorage` persistence in `blurrify-models-v1`, offline manifest fallback, streaming progress, delete/clear, and `warmOrtRuntimeCache`).
- [x] Build slide-over [`src/components/ModelManagerDrawer.tsx`](./src/components/ModelManagerDrawer.tsx) replacing static `ModelRegistryDialog.tsx` (per-model cached MB indicator, upstream `MIT`/`Apache-2.0`/`AGPL-3.0` license badges, "Pre-Download All for Offline Use", "Clear Model Cache", individual Download/Remove, and header `Models · N/6` counter).
- [x] Implement [`src/ml/runtime.ts`](./src/ml/runtime.ts) (`onnxruntime-web@1.31.1` dynamically selecting `onnxruntime-web/jspi` for WebGPU + WASM or `onnxruntime-web/wasm` fallback, `Float16Array`-safe tensor helpers, WebGPU `device.lost` recovery, automatic WebGPU → WASM session/run fallback, and `disposeTensors` cleanup).
- [x] Implement preprocessing/NMS utilities ([`src/ml/nms.ts`](./src/ml/nms.ts), [`src/ml/preprocess.ts`](./src/ml/preprocess.ts)), image track association ([`src/ml/imagePipeline.ts`](./src/ml/imagePipeline.ts)), and 4 ONNX detector wrappers under `src/ml/detectors/`: [`yunet.ts`](./src/ml/detectors/yunet.ts), [`gender.ts`](./src/ml/detectors/gender.ts), [`rfDetrSeg.ts`](./src/ml/detectors/rfDetrSeg.ts), and [`nudenet.ts`](./src/ml/detectors/nudenet.ts).
- [x] Create dedicated module Web Worker ([`src/workers/ml.worker.ts`](./src/workers/ml.worker.ts)) and typed main-thread client ([`src/ml/mlClient.ts`](./src/ml/mlClient.ts)) with zero-copy `ImageBitmap` transfer, serialized queue, AbortController cancellation, and strict `imageBitmap.close()`.
- [x] Implement track filter ([`src/render/filterTracks.ts`](./src/render/filterTracks.ts)), WebGL2 multi-pass blur compositor with Canvas 2D fallback ([`src/render/webglBlur.ts`](./src/render/webglBlur.ts)), and single/batch store-mode `.zip` exporter ([`src/lib/imageExport.ts`](./src/lib/imageExport.ts)).
- [x] Build [`src/components/ImageBatchStudio.tsx`](./src/components/ImageBatchStudio.tsx) supporting all 4 presets, instant zero-rescan style controls (`Gaussian`/`Pixelate`/`Solid Black`, intensity, mask padding, `Balanced`/`Strict`, `FACE_FEMALE` & extra awrah classes, `Auto`/`Blur`/`Unblur` per-region overrides), Compare Original toggle, 1-Click Auto-Convert, individual download, and client-side `.zip` batch export.
- [x] Verified `<1s` warm inference across all 4 presets in live Chromium (WebGPU + WebGL2), working `.zip` batch export, persistent offline model caching, and zero app/WebGL/tensor errors.

### Phase 3: Pass 1 Video Scanner & Tracker — ⬜ Not Started
- [ ] Integrate Mediabunny demuxing and WebCodecs `VideoDecoder` in `src/workers/video.worker.ts` with `decoder.decodeQueueSize >= 8` backpressure and strict `try/finally` `VideoFrame.close()`.
- [ ] Implement adaptive frame sampling (`5–8 fps` Standard / `10–12 fps` High) and `16×16` luminance histogram scene-cut detection.
- [ ] Implement `src/ml/tracker.ts` (ByteTrack-lite IoU + linear centroid velocity association, compact quantized `128×128`/`160×160` `alphaData` masks).
- [ ] Implement `src/ml/voting.ts` (confidence-weighted bidirectional gender voting across `trackId`s + `±temporalPaddingSec` lead/lag expansion clamped at scene cuts).
- [ ] Add Vitest unit tests for IoU matching, occlusion re-identification, gender voting, scene-cut boundary clamping, and temporal interval merging.

### Phase 4: Interactive Review Studio — ⬜ Not Started
- [ ] Implement `src/render/maskInterpolator.ts` for linear bounding-box and compact mask interpolation between keyframes.
- [ ] Build `src/components/ReviewStudio/VideoPreviewCanvas.tsx` synchronized to `<video>` via `requestVideoFrameCallback` + detection density timeline scrubber.
- [ ] Build `src/components/ReviewStudio/StyleControls.tsx` for instant zero-rescan switching (`Gaussian`/`Pixelate`/`Solid Black`, intensity, mask padding, temporal padding, `Balanced`/`Strict`).
- [ ] Build `src/components/ReviewStudio/TrackOverrideList.tsx` (`Auto` | `Force Blur` | `Force Unblur` per `trackId` with local crop thumbnail, gender badge, and frame span).
- [ ] Wire `1-Click Auto-Convert` fast path (Pass 1 → Pass 2 automatically).

### Phase 5: Pass 2 Video Export & Guardrails — ⬜ Not Started
- [ ] Implement `VideoEncoder` encoding loop in `src/workers/video.worker.ts` using the probed codec ladder (`avc1.640028` → `avc1.4d0028` → `avc1.42001f` → `vp09.00.10.08`) and even-dimension 1px parity adjustment.
- [ ] Integrate Mediabunny `Mp4OutputFormat` / `WebMOutputFormat` muxing with lossless original audio packet passthrough and `Mute / Strip Audio` toggle.
- [ ] Wire mobile/low-RAM 720p downscale guardrail and `showSaveFilePicker` streaming output target for large exports (`>500 MB`).
- [ ] Build `src/components/ExportPanel.tsx` (Pass 2 progress, output size, quick check, Download, Convert Another).
- [ ] Run 5-minute 1080p memory-leak stress test verifying bounded JS heap / GPU memory and A/V sync across Chrome, Edge, Firefox 130+, and Safari 26+.

### Phase 6: Offline Audit, Analytics & Launch — ⬜ Not Started
- [ ] Wire `trackEvent` hooks (`model_loaded`, `scan_completed`, `video_converted`, `image_converted`) in [`src/analytics/telemetry.ts`](./src/analytics/telemetry.ts) and optional Cloudflare Web Analytics / Umami script tags (ensuring zero PII/media metadata).
- [ ] Execute Airplane-Mode / DevTools Offline E2E audit verifying `0` network bytes during image and video conversion.
- [ ] Add `README.md`, `LICENSE` (MIT), and model license attribution notices (`Apache-2.0` / `AGPL-3.0` compliance per `SPEC.md` Section 4.3).
- [ ] Deploy to Cloudflare Pages (`$0/month`) and verify `COOP`/`COEP` headers, third-party analytics compatibility, and Hugging Face Hub model CORS in production.

---

## Architecture & Technical Decisions Log

- **TypeScript Version Pin (`~6.0.3`):** Pinned below `6.1.0` in [`package.json`](./package.json) because `typescript-eslint@8.75.0` peers on `>=4.8.4 <6.1.0`.
- **Cross-Origin Isolation (`COOP`/`COEP`):** Uses `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` (in both [`public/_headers`](./public/_headers) and [`vite.config.ts`](./vite.config.ts)) to enable `SharedArrayBuffer` for multi-threaded WASM without blocking third-party analytics or Hugging Face Hub fetches.
- **Model Caching Boundary:** `.onnx` weights are explicitly excluded from Workbox precaching (`globIgnores: ['**/*.onnx']`) so PWA shell installation remains lightweight and users manage model storage directly via `CacheStorage`.
- **Theme & Accessibility Standard:** Uses `<meta name="color-scheme">` + `light-dark()` tokens with `prefers-color-scheme` fallbacks, native `<dialog>` modals with overscroll containment, `.sr-radio` + `:has(:focus-visible)` segmented pills, custom native `<input type="range">` sliders with `progress()`/`calc()` fallbacks, animated `<details>` disclosures, and logical CSS utilities (`ps-*`, `pe-*`, `ms-*`, `me-*`, `text-start`, `start-*`, `end-*`) for future RTL localization.
- **ONNX Runtime Web & Cloudflare Pages 25 MiB Asset Limit:** `onnxruntime-web@1.31.1`'s `asyncify.wasm` (27.4 MiB) and `jsep.wasm` (28.2 MiB) exceed Cloudflare Pages' 25 MiB per-file cap. Configured `vite.config.ts` to emit ONLY `ort-wasm-simd-threaded.jspi.{wasm,mjs}` (17.09 MiB, full WebGPU + WASM EP) and `ort-wasm-simd-threaded.{wasm,mjs}` (14.16 MiB, universal WASM fallback) under `/ort/`, aliased to the `*.min.mjs` external-wasm builds (preventing 32 MB of duplicate `.wasm` bundling in `dist/assets/`), excluded `ort/*.wasm` and `**/*.onnx` from Workbox precaching, and enabled `CacheFirst` runtime caching (`blurrify-ort-runtime-v1`).
- **Verified Model Registry & Integrity:** Pinned all 6 public Hugging Face Hub ONNX models in [`public/models-manifest.json`](./public/models-manifest.json) and [`src/config/models.ts`](./src/config/models.ts) with exact byte lengths, SHA-256 (`lfs.oid`) digests, and verified upstream licenses (`MIT` for YuNet, `Apache-2.0` for Adience GoogleNet Gender & RF-DETR-Seg, `AGPL-3.0` for NudeNet v3). Corrupted/mismatched downloads are rejected and never persisted in Cache API.
- **WebGL2 Blur Compositor & Store-Mode Batch ZIP:** [`src/render/webglBlur.ts`](./src/render/webglBlur.ts) runs separable multi-pass Gaussian blur, mosaic/pixelate, and solid black shaders with isotropic 8-direction silhouette mask dilation and automatic Canvas 2D fallback on unsupported browsers or context loss. [`src/lib/imageExport.ts`](./src/lib/imageExport.ts) packages multi-image batches using `fflate` store mode (`level: 0`) for instant lossless `.zip` generation.

---

## Latest Verification Snapshot (Phase 2 — 2026-12-19)

- `npm run typecheck`: Passed (`0` errors).
- `npm run lint`: Passed (`0` errors, `0` warnings).
- `npm test`: Passed (`7` test files, `39/39` tests passed — covering capabilities, media, models/SHA-256, theme, modelCache, detectors/NMS/fp16/filtering, and imageExport/ZIP round-trip).
- `npm run build`: Passed in `322ms` (`dist/sw.js` with `22` precache entries / `691.76 KiB`, `0` `.onnx` assets, `blurrify-ort-runtime-v1` runtime caching, `dist/ort/` containing all 4 canonical files `<= 17.09 MiB`, `dist/models-manifest.json` present, `0` duplicate `.wasm` in `dist/assets/`).
- Live Chromium E2E (`http://127.0.0.1:4173/`, WebGPU + WebGL2) on 2 real test portraits (`portrait-woman.jpg` 512×512, `person-man.jpg` 548×342):
  - **Model Cache Manager:** All 6 models + license badges render cleanly; HF Hub downloads passed SHA-256 verification and persisted across page reload (`Models · 1/6` → `3/6` → `4/6`).
  - **`all_faces` (YuNet):** `39 ms` (`1` face at `91%` on `portrait-woman.jpg`; `3` faces on `person-man.jpg`). Verified live `Gaussian Blur` / `Pixelate` / `Solid Black` switching, `Unblur`/`Auto` overrides, single image download (`portrait-woman-blurred.jpg`), and batch ZIP (`blurrify-batch-2.zip` verified via `unzip -l`: `68,639 B` + `57,648 B`).
  - **`women` (RF-DETR-Seg Nano Q8 + YuNet + GoogleNet Gender):** `722 ms` cold (`Face · Female` `91%`, `1` blurred in Balanced) and `488 ms` warm (`17` people segmented including `Person · Male` `96%`; toggling `Strict` jumped instantaneously from `1` → `7` blurred).
  - **`men` (cached models, 0 re-downloads):** `484 ms` warm on `person-man.jpg`, crisp full-body silhouette segmentation mask blur confirmed visually via screenshot.
  - **`nsfw_awrah` (NudeNet v3 `320n`):** `24 ms` (`0` on `person-man.jpg`) and `555 ms` cold (`FACE_FEMALE` `76%` on `portrait-woman.jpg`; toggling `Also blur female faces in NSFW mode` updated instantaneously from `0` → `1` blurred).
  - **Console:** `0` app JS errors, `0` WebGL/tensor errors, `0` warnings. *(Note: ORT Web Emscripten stderr prints 2 harmless `VerifyEachNodeIsAssignedToAnEp` notices on initial session creation when shape ops stay on CPU.)*

---

## Session Log

- **2026-12-19 (Phase 2):** Completed **Phase 2: Model Cache & Image MVP** (SHA-256 Cache API storage, slide-over Model Manager Drawer, `onnxruntime-web@1.31.1` JSPI/WASM dynamic worker runtime, YuNet + Adience GoogleNet Gender + RF-DETR-Seg + NudeNet v3 wrappers, WebGL2/Canvas 2D blur compositor, `ImageBatchStudio`, `fflate` batch ZIP export, `39/39` unit tests, and full live Chromium E2E across all 4 presets under `<1s` warm inference).

- **2026-12-19:** Created [`PROGRESS.md`](./PROGRESS.md) capturing Phase 1 completion, remaining Phases 2–6 checklists, architectural decisions, and latest verification snapshot; initialized Git and linked remote repository `https://github.com/saifbinyusuf/blurrify.git`.
- **2026-12-13:** Completed **Phase 1: Foundation** for `blurrify` (brand rename, Vite/React/TS/Tailwind/PWA scaffold, theme & i18n foundation, capability diagnostics, Dropzone/Configurator UI, 21 unit tests, and live preview verification).
