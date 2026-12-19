# blurrify — Implementation Progress

> **Brand:** `blurrify` *(configured in [`src/config/brand.ts`](./src/config/brand.ts))*  
> **Current Status:** Phase 3 Complete — Next: **Phase 4 (Interactive Review Studio)**  
> **Last Updated:** 2026-12-19  
> **Specification:** [`SPEC.md`](./SPEC.md)

---

## Milestone Overview

| Phase | Deliverable | Status | Exit Criteria |
| :--- | :--- | :--- | :--- |
| **Phase 1: Foundation** | Vite + React + TS + Tailwind scaffold, Dark/Light theme, `en.json`, PWA base, Dropzone, `public/_headers`, capability check | ✅ Complete | App builds cleanly, passes PWA install check, displays browser/WebGPU capability status. |
| **Phase 2: Model Cache & Image MVP** | `modelCache.ts` (HF Hub + SHA-256 + Cache API), `ml.worker.ts` (YuNet, Gender, Person Seg, NudeNet), WebGL2 blur compositor, single/batch Image Blur UI | ✅ Complete | All 4 presets blur test images in `<1s`, batch ZIP download works, zero app/tensor errors. |
| **Phase 3: Pass 1 Video Scanner & Tracker** | Mediabunny demux + WebCodecs `VideoDecoder`, scene-cut detector, ByteTrack-lite tracker, bidirectional gender voting, temporal padding | ✅ Complete | Unit tests pass for tracker/voting/padding; 1-min 1080p clip scans cleanly with persistent `trackId`s. |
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

### Phase 3: Pass 1 Video Scanner & Tracker — ✅ Complete
- [x] Integrate Mediabunny (`mediabunny@1.66.8`) demuxing and WebCodecs `VideoDecoder` in [`src/workers/video.worker.ts`](./src/workers/video.worker.ts) (orchestrated with [`src/workers/ml.worker.ts`](./src/workers/ml.worker.ts) via zero-copy `MessageChannel` in [`src/video/videoClient.ts`](./src/video/videoClient.ts) and [`src/ml/mlClient.ts`](./src/ml/mlClient.ts)) with container rotation (`0|90|180|270`), dual backpressure (`decoder.decodeQueueSize >= 8 || inFlightMlFrames >= 2`), and strict synchronous `try/finally` `VideoFrame.close()`.
- [x] Implement adaptive frame sampling (`5–8 fps` Standard / `10–12 fps` High) and `16×16` BT.601 luminance histogram + spatial MAD scene-cut detection ([`src/ml/sceneCut.ts`](./src/ml/sceneCut.ts)) with cooldown and flat-exposure bin-boundary guard (`spatialMad >= 0.08`).
- [x] Implement [`src/ml/tracker.ts`](./src/ml/tracker.ts) (ByteTrack-lite two-stage Kuhn-Munkres/Hungarian assignment, linear centroid velocity prediction, `<= 0.5s` occlusion re-identification, scene-cut track breaking, `awrah_region` label isolation, and `<= 128px` quantized `CompactMask` alpha data).
- [x] Implement [`src/ml/voting.ts`](./src/ml/voting.ts) (portrait-safe upper-`62%` face-to-person association, confidence-weighted bidirectional gender voting across `trackId`s, scene-cut-clamped `±temporalPaddingSec` lead/lag expansion, and temporal interval merging), reused across [`src/ml/imagePipeline.ts`](./src/ml/imagePipeline.ts) and [`src/render/filterTracks.ts`](./src/render/filterTracks.ts).
- [x] Build [`src/components/ScanProgress.tsx`](./src/components/ScanProgress.tsx) (determinate/indeterminate native `<progress>`, live FPS/ETA/frame stats, Cancel button) and [`src/components/VideoScanSummary.tsx`](./src/components/VideoScanSummary.tsx), plus Vitest unit tests ([`tests/sceneCut.test.ts`](./tests/sceneCut.test.ts), [`tests/tracker.test.ts`](./tests/tracker.test.ts), [`tests/voting.test.ts`](./tests/voting.test.ts)).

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
- **Pass 1 Video Pipeline (Mediabunny `1.66.8` + Direct `MessageChannel` Streaming):** [`src/workers/video.worker.ts`](./src/workers/video.worker.ts) demuxes with `Input` / `BlobSource` / `EncodedPacketSink` using Mediabunny `1.66.8`'s async `InputVideoTrack` getters (`getDisplayWidth/Height`, `getRotation`, `getCodec`, `getDecoderConfig`, `computePacketStats`, `computeDuration`), decodes via native WebCodecs `VideoDecoder` (skipping leading delta packets until first keyframe and closing every `VideoFrame` synchronously inside `try/finally`), and transfers sampled `ImageBitmap`s directly to the singleton [`src/workers/ml.worker.ts`](./src/workers/ml.worker.ts) over a dedicated `MessageChannel` with dual backpressure (`decodeQueueSize >= 8 || inFlightMlFrames >= 2`, plus a `50ms` safety wake timer) and `linkedAbort` cancellation.
- **Scene-Cut Detection & Flat-Exposure Guard:** [`src/ml/sceneCut.ts`](./src/ml/sceneCut.ts) evaluates `16×16` BT.601 luminance histograms + spatial MAD between every consecutive decoded frame. Histogram-driven triggers require `spatialMad >= 0.08` so subtle exposure shifts crossing a 16-bin boundary cannot false-trigger, while `spatialMad >= 0.36` still catches equal-luma spatial cuts.
- **ByteTrack-Lite Hungarian Association & Portrait-Safe Face Matching:** [`src/ml/tracker.ts`](./src/ml/tracker.ts) uses Kuhn-Munkres (`solveMaxWeightAssignment`) two-stage association with EMA-smoothed centroid velocity prediction, `<= 0.5s` occlusion re-ID, scene-cut track breaking, `awrah_region` label isolation, and `<= 128px` quantized masks. [`src/ml/voting.ts`](./src/ml/voting.ts) defaults `upperYRatio = 0.62` (tuned from live E2E where close-up portraits with headwear placed the face center around `55–58%` of person box height) while still rejecting lower-body detections.

---

## Latest Verification Snapshot (Phase 3 — 2026-12-19)

- `npm run typecheck`: Passed (`0` errors).
- `npm run lint`: Passed (`0` errors, `0` warnings).
- `npm test`: Passed (`10` test files, `61/61` tests passed — adding `sceneCut.test.ts` `5`, `tracker.test.ts` `9`, and `voting.test.ts` `8` to all 39 Phase 1–2 tests).
- `npm run build`: Passed in `351ms` (`dist/sw.js` with `23` precache entries / `1092.15 KiB`, `0` `.onnx` / `.wasm` precached, `dist/ort/` containing all 4 canonical files `<= 17.09 MiB`, `ml.worker` `41.90 kB`, `video.worker` `371.23 kB`).
- Live Chromium E2E (`http://127.0.0.1:4173/`, WebGPU + MP4 H.264, cached models preserved in `blurrify-models-v1`):
  - **Moving-portrait 1080p clip with scene cut (`6s`, `178` frames, `30 fps`, hard cut at `3.0s`, `women` preset):** Decoded `178 / 178` frames, ML-sampled `30` at `5 fps`, completed in `14.72s` on `WebGPU`. Detected exact scene cut at **`2.97s`** and produced **2** persistent tracks with zero duplicate fallback face tracks: `person-1` (`0.00s → 2.97s`, `Female 100%`, `Silhouette Mask`, `15` keyframes) and `person-2` (`2.97s → 5.93s`, `Female 100%`, `Silhouette Mask`, `15` keyframes).
  - **60-second 1080p benchmark clip (`1800` frames, `30 fps`, hard cuts at `20.0s` & `40.0s`, `all_faces` preset):** Decoded `1800 / 1800` frames, ML-sampled `450` at `8 fps`, completed in **`11.40s`** (`~158 fps`, **`5.26×` faster than real-time**) on `WebGPU`, detecting exact scene cuts at **`20.00s`** and **`40.00s`**.
  - **Cancel flow:** Clicking `Cancel Scan` mid-scan at `47%` aborted cleanly and immediately returned to `Session Configuration`.
  - **Console:** `0` app JS errors, `0` WebCodecs/`VideoFrame`/tensor errors, `0` warnings (only the 2 expected ORT `VerifyEachNodeIsAssignedToAnEp` notices on initial session creation).

---

## Session Log

- **2026-12-19 (Phase 3):** Completed **Phase 3: Pass 1 Video Scanner & Tracker** (`mediabunny@1.66.8` + WebCodecs `VideoDecoder`, zero-copy `MessageChannel` worker pipeline, dual backpressure, `16×16` luminance histogram + spatial MAD scene-cut detector, ByteTrack-lite Hungarian tracker with `<= 128px` masks, bidirectional gender voting + scene-cut-clamped temporal padding with portrait-safe `upperYRatio = 0.62`, `ScanProgress` & `VideoScanSummary` UI, `61/61` unit tests, and live Chromium E2E across both a 6s moving-portrait scene-cut clip and a 60s 1080p benchmark clip plus mid-scan cancellation).
- **2026-12-19 (Phase 2):** Completed **Phase 2: Model Cache & Image MVP** (SHA-256 Cache API storage, slide-over Model Manager Drawer, `onnxruntime-web@1.31.1` JSPI/WASM dynamic worker runtime, YuNet + Adience GoogleNet Gender + RF-DETR-Seg + NudeNet v3 wrappers, WebGL2/Canvas 2D blur compositor, `ImageBatchStudio`, `fflate` batch ZIP export, `39/39` unit tests, and full live Chromium E2E across all 4 presets under `<1s` warm inference).

- **2026-12-19:** Created [`PROGRESS.md`](./PROGRESS.md) capturing Phase 1 completion, remaining Phases 2–6 checklists, architectural decisions, and latest verification snapshot; initialized Git and linked remote repository `https://github.com/saifbinyusuf/blurrify.git`.
- **2026-12-13:** Completed **Phase 1: Foundation** for `blurrify` (brand rename, Vite/React/TS/Tailwind/PWA scaffold, theme & i18n foundation, capability diagnostics, Dropzone/Configurator UI, 21 unit tests, and live preview verification).
