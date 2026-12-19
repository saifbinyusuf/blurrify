# Model Licenses & Third-Party Attribution

The **blurrify** application source code is licensed under the **[MIT License](./LICENSE)**.

To keep the application lightweight, transparent, and strictly decoupled from model weights, **no `.onnx` model weights are bundled in this repository or in the deployed `dist/` bundle**. Instead, each model is lazily downloaded on demand from public Hugging Face Hub repositories defined in [`public/models-manifest.json`](./public/models-manifest.json), verified client-side against its exact SHA-256 digest (`crypto.subtle.digest`), and persisted locally inside the browser's `CacheStorage` (`blurrify-models-v1`).

> **Non-Commercial Compliance Notice:** `blurrify` is strictly non-commercial. While several models carry permissive `MIT` or `Apache-2.0` licenses, the registry also references `Research-NC` (non-commercial) weights (`SCRFD`, `MobileCLIP2`) and `AGPL-3.0` weights (`NudeNet v3`). If you fork or redistribute this project for **commercial use**, you must replace all `Research-NC` and `AGPL-3.0` entries with permissive (`MIT` / `Apache-2.0`) equivalents or comply with the respective upstream licenses.

---

## Verified 16-Model ONNX Registry

All digests and byte lengths match [`src/config/models.ts`](./src/config/models.ts) and [`public/models-manifest.json`](./public/models-manifest.json) (`version: "2.1.0"`). WebGPU-capable browsers automatically prefer native `FP16`/`Q4F16` weights while WASM-only environments use the compact `Q8`/`Q4` weights.

| Model ID | Model Name | Upstream Repository / Source | Bytes | SHA-256 Digest | License |
| :--- | :--- | :--- | ---: | :--- | :--- |
| `yunet-2023mar` | OpenCV Zoo YuNet (2023mar) | [`opencv/face_detection_yunet`](https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx) | `232,589` | `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` | **MIT** |
| `scrfd-2.5g` | SCRFD 2.5G (BN + 5-pt Landmarks) | `deepinsight/insightface` via [`RuteNL/SCRFD-face-detection-ONNX`](https://huggingface.co/RuteNL/SCRFD-face-detection-ONNX/resolve/main/2.5g_bnkps.onnx) | `3,291,737` | `3f1ac54e769cb5fd76eda11ac3c088eed78d1f51a935a839d04d49b0e770219e` | **Research-NC** |
| `scrfd-10g` | SCRFD 10G (BN + 5-pt Landmarks) | `deepinsight/insightface` via [`RuteNL/SCRFD-face-detection-ONNX`](https://huggingface.co/RuteNL/SCRFD-face-detection-ONNX/resolve/main/10g_bnkps.onnx) | `16,923,827` | `5838f7fe053675b1c7a08b633df49e7af5495cee0493c7dcf6697200b85b5b91` | **Research-NC** |
| `fairface-q4` | FairFace ViT Gender (Q4) | `dima806/fairface_gender_image_detection` via [`onnx-community`](https://huggingface.co/onnx-community/fairface_gender_image_detection-ONNX/resolve/main/onnx/model_q4.onnx) | `56,757,898` | `d4f3a3e780b5c6ba4705697577027da1053a73bcec08d02f8bbc34359037c8ae` | **Apache-2.0** |
| `fairface-q4f16` | FairFace ViT Gender (Q4F16 · WebGPU) | `dima806/fairface_gender_image_detection` via [`onnx-community`](https://huggingface.co/onnx-community/fairface_gender_image_detection-ONNX/resolve/main/onnx/model_q4f16.onnx) | `49,718,585` | `c6a0862eaca5a7d354fcfa9ba58091b7374a44425fa2627c9dcc3076cfa16dc9` | **Apache-2.0** |
| `fairface-q8` | FairFace ViT Gender (Q8 · WASM) | `dima806/fairface_gender_image_detection` via [`onnx-community`](https://huggingface.co/onnx-community/fairface_gender_image_detection-ONNX/resolve/main/onnx/model_quantized.onnx) | `87,333,629` | `66c7093cce058fa8722bb452255f63a31c1d507a69b0fc98cb8254a826cf4cf4` | **Apache-2.0** |
| `fairface-fp16` | FairFace ViT Gender (FP16 · WebGPU) | `dima806/fairface_gender_image_detection` via [`onnx-community`](https://huggingface.co/onnx-community/fairface_gender_image_detection-ONNX/resolve/main/onnx/model_fp16.onnx) | `171,801,382` | `62289402926cb478d94a003d239bc48c86a9a2cddc461f2d5cafecf857542a80` | **Apache-2.0** |
| `mobileclip2-s0` | MobileCLIP2-S0 Vision Encoder | `apple/MobileCLIP2-S0` via [`plhery/mobileclip2-onnx`](https://huggingface.co/plhery/mobileclip2-onnx/resolve/main/onnx/s0/vision_model.onnx) | `45,555,784` | `13d20ebfa8a8f63890eb2727fe4dc63009ff970f43e0f7d9d2ed999659f70c8a` | **Research-NC** |
| `mobileclip2-s2` | MobileCLIP2-S2 Vision Encoder | `apple/MobileCLIP2-S2` via [`plhery/mobileclip2-onnx`](https://huggingface.co/plhery/mobileclip2-onnx/resolve/main/onnx/s2/vision_model.onnx) | `143,044,797` | `a841f72c5a5085748bbe271a1d5718aba877822a15cba865bdbd0d37036b849e` | **Research-NC** |
| `person-seg-lite` | RF-DETR-Seg Nano (Q8 · WASM) | [`Younicorn/rf-detr-seg-nano-ONNX`](https://huggingface.co/Younicorn/rf-detr-seg-nano-ONNX/resolve/main/onnx/model_q8.onnx) | `32,630,489` | `8b23cb0a927f369a266bb44aa3c0c1dbbeee2f3e8151493e0c4d7b44af10b724` | **Apache-2.0** |
| `person-seg-lite-fp16` | RF-DETR-Seg Nano (FP16 · WebGPU) | [`Younicorn/rf-detr-seg-nano-ONNX`](https://huggingface.co/Younicorn/rf-detr-seg-nano-ONNX/resolve/main/onnx/model_fp16.onnx) | `62,143,366` | `671a81c90620ca8cd02efa1f6fbf719d806d7f1d3b0caf842423b86355ea3793` | **Apache-2.0** |
| `person-seg-high` | RF-DETR-Seg Medium (FP16) | [`Younicorn/rf-detr-seg-medium-ONNX`](https://huggingface.co/Younicorn/rf-detr-seg-medium-ONNX/resolve/main/onnx/model_fp16.onnx) | `65,887,389` | `581f490d4727755c5c1365fc8eadf1553900818c3e637cb84fc4fa2230844fa3` | **Apache-2.0** |
| `nudenet-320n` | NudeNet v3 320n | `notAI-tech/NudeNet` via [`zhangsongbo365/nudenet_onnx`](https://huggingface.co/zhangsongbo365/nudenet_onnx/resolve/main/320n.onnx) | `12,150,158` | `776773dd37d99aa2ffe63bec9f92a835d82f3e40d627ffb47d9c3455aec600aa` | **AGPL-3.0** |
| `nudenet-640m` | NudeNet v3 640m | `notAI-tech/NudeNet` via [`zhangsongbo365/nudenet_onnx`](https://huggingface.co/zhangsongbo365/nudenet_onnx/resolve/main/640m.onnx) | `103,538,690` | `5fd488c39acfb268efb4a92bce4fbc95967c059bd7ee1c01026fcaf81aec5c9e` | **AGPL-3.0** |
| `segformer-clothes-q8` | SegFormer-B2-Clothes (Q8 · WASM) | `mattmdjaga/segformer_b2_clothes` via [`Xenova/segformer_b2_clothes`](https://huggingface.co/Xenova/segformer_b2_clothes/resolve/main/onnx/model_quantized.onnx) | `28,837,959` | `2b18fbdd196a7ee12702c2fceaa6f812fe70d1154573a43bd62667b9157ee48d` | **MIT** |
| `segformer-clothes-fp16` | SegFormer-B2-Clothes (FP16 · WebGPU) | `mattmdjaga/segformer_b2_clothes` via [`Xenova/segformer_b2_clothes`](https://huggingface.co/Xenova/segformer_b2_clothes/resolve/main/onnx/model_fp16.onnx) | `55,518,097` | `fb26597b765a26a3ca30a776b95916bea145c7b1a13b6cb99a27dffba51101ef` | **MIT** |

---

## Precomputed Prompt Embeddings

[`src/ml/prompts/mobileclip2Prompts.json`](./src/ml/prompts/mobileclip2Prompts.json) contains L2-normalized 512-dimensional text prompt vectors generated offline via [`scripts/generate-modesty-prompts.mjs`](./scripts/generate-modesty-prompts.mjs) using the `apple/MobileCLIP2` (`S0` and `S2`) text encoders (`Research-NC`). Storing only the resulting prompt vectors avoids downloading any text encoder weights at runtime.

---

## Major Application Dependencies

| Package | Version | License | Role |
| :--- | :--- | :--- | :--- |
| `onnxruntime-web` | `^1.31.1` | MIT | WebGPU & WASM SIMD/threaded ONNX inference runtime |
| `mediabunny` | `^1.66.8` | MPL-2.0 | Pure-TS MP4/WebM/MOV demuxer, muxer, and audio passthrough |
| `fflate` | `^0.8.4` | MIT | Client-side store-mode `.zip` batch image archiver |
| `react` / `react-dom` | `^19.3.1` | MIT | UI library |
| `lucide-react` | `^1.91.0` | ISC | UI iconography |
| `tailwindcss` | `^4.3.5` | MIT | Styling system |
| `vite-plugin-pwa` | `^2.0.0` | MIT | Workbox service worker & PWA manifest generation |
