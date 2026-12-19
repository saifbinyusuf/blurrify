# blurrify — Implementation Progress

> **Brand:** `blurrify` *(configured in [`src/config/brand.ts`](./src/config/brand.ts))*  
> **Current Status:** Phase 1 Complete — Next: **Phase 2 (Model Cache & Image MVP)**  
> **Last Updated:** 2026-12-19  
> **Specification:** [`SPEC.md`](./SPEC.md)

---

## Milestone Overview

| Phase | Deliverable | Status | Exit Criteria |
| :--- | :--- | :--- | :--- |
| **Phase 1: Foundation** | Vite + React + TS + Tailwind scaffold, Dark/Light theme, `en.json`, PWA base, Dropzone, `public/_headers`, capability check | ✅ Complete | App builds cleanly, passes PWA install check, displays browser/WebGPU capability status. |
| **Phase 2: Model Cache & Image MVP** | `modelCache.ts` (HF Hub + SHA-256 + Cache API), `ml.worker.ts` (YuNet, Gender, Person Seg, NudeNet), WebGL2 blur compositor, single/batch Image Blur UI | ⬜ Not Started | All 4 presets blur test images in `<1s`, batch ZIP download works, zero console/tensor errors. |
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

### Phase 2: Model Cache & Image MVP — ⬜ Not Started
- [ ] Implement `src/storage/modelCache.ts` (fetch `models-manifest.json`, lazy-download `.onnx` weights from Hugging Face Hub, verify SHA-256 via `crypto.subtle.digest`, persist in Cache API `blurrify-models-v1`).
- [ ] Build `src/components/ModelManagerDrawer.tsx` (per-model cached MB indicator, upstream license attribution, "Pre-Download All for Offline Use", "Clear Model Cache").
- [ ] Implement `src/ml/runtime.ts` (`onnxruntime-web` preferring `webgpu` with `wasm_mt`/`wasm_st` fallback, tensor `.dispose()` cleanup, WebGPU `device.lost` recovery).
- [ ] Implement detector wrappers under `src/ml/detectors/` (YuNet face detector, Face-Gender classifier, RF-DETR-Seg person segmentation, NudeNet v3 `320n`/`640m`).
- [ ] Create `src/workers/ml.worker.ts` for image & frame inference.
- [ ] Implement `src/render/webglBlur.ts` (`OffscreenCanvas` WebGL2 Gaussian / Pixelate / Solid Black shader compositor with 2D Canvas fallback).
- [ ] Build `src/components/ImageBatchStudio.tsx` supporting all 4 presets, instant style controls, individual image download, and client-side `.zip` batch export.
- [ ] Verify `<1s` inference on test images across all 4 presets, working ZIP download, and zero console/tensor errors.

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
- **Theme & Accessibility Standard:** Uses `<meta name="color-scheme">` + `light-dark()` tokens with `prefers-color-scheme` fallbacks, native `<dialog>` modals, and logical CSS utilities (`ps-*`, `pe-*`, `ms-*`, `me-*`, `text-start`, `start-*`) for future RTL localization.

---

## Latest Verification Snapshot (Phase 1 — 2026-12-13)

- `npm run typecheck`: Passed (`0` errors).
- `npm run lint`: Passed (`0` errors, `0` warnings).
- `npm test`: Passed (`4` test files, `21/21` tests passed).
- `npm run build`: Passed (`dist/manifest.webmanifest`, `dist/sw.js` with `15` precache entries and `0` `.onnx` assets, `dist/_headers`, `dist/icons/*`).
- Live browser check (`http://127.0.0.1:4173/`): Verified `0` console errors, `0` 404s, HTTP 200 `/manifest.webmanifest`, COOP/COEP + `SharedArrayBuffer` + Service Worker enabled, theme toggle updating `<meta name="color-scheme">`, and `"Try a Sample Image"` → `"Session Configuration"` → `"Phase 1 Foundation Ready"` → `"Change Media"` flow.

---

## Session Log

- **2026-12-19:** Created [`PROGRESS.md`](./PROGRESS.md) capturing Phase 1 completion, remaining Phases 2–6 checklists, architectural decisions, and latest verification snapshot; initialized Git and linked remote repository `https://github.com/saifbinyusuf/blurrify.git`.
- **2026-12-13:** Completed **Phase 1: Foundation** for `blurrify` (brand rename, Vite/React/TS/Tailwind/PWA scaffold, theme & i18n foundation, capability diagnostics, Dropzone/Configurator UI, 21 unit tests, and live preview verification).
